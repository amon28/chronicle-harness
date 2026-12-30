// Decision 722 (the audit, area 11): two chats and one phone model.
import { test, expect } from './helpers.js';
import { allTextModels, fileName } from '../../src/ondevice.js';

const gguf = ['k2-horizon-3.7b', 'spark-x2.6-4b'].map((id) => allTextModels().find((m) => m.id === id));
// llama.cpp's plugin as it is: one worker, a Stop of a request that waits is only noted for its turn, one that is being
// loaded for is heard after the load. __E.word: ms a word takes, __E.words: how many, __E.load: ms a load takes
const fakes = ({ files }) => {
  const subs = {};
  const E = (globalThis.__E = { log: [], word: 100, words: 200, load: 50, has: '' });
  const emit = (n, e) => (subs[n] || []).forEach((f) => f(e));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 15 * 1024 ** 3, availMem: 9 * 1024 ** 3, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 80 * 1024 ** 3 }),
    addListener: async () => ({ remove() {} }),
    list: async () => ({ models: files }),
    temp: async () => ({ bytes: 0, items: [] }),
    cancel: async () => {},
    remove: async () => {},
  };
  let line = Promise.resolve();
  const queued = new Set();
  const cancelled = new Set();
  let now = '';
  let stop = false;
  const work = (fn) => (line = line.then(fn));
  globalThis.__ocmLlama = {
    addListener: async (n, fn) => ((subs[n] ||= []).push(fn), { remove() {} }),
    chat: async (o) => {
      queued.add(o.id);
      const said = o.messages.at(-1).content.split('\n').at(-1); // (what you wrote twice in a row comes as one)
      work(async () => {
        const end = (x) => (queued.delete(o.id), cancelled.delete(o.id), (now = ''), emit('done', { id: o.id, backend: 'cpu (llama.cpp)', generated: 3, prompt: 20, ...x }));
        now = o.id;
        if (cancelled.has(o.id)) return end({ stopped: 'cancelled' });
        if (E.has !== o.name) {
          E.log.push(`load ${o.name}`);
          await wait(E.load);
          E.has = o.name;
        }
        stop = false;
        if (cancelled.has(o.id)) return end({ stopped: 'cancelled' });
        E.log.push(`write ${said.slice(0, 12)}`);
        for (let i = 0; i < E.words && !stop; i++) {
          emit('token', { id: o.id, text: `${said.slice(0, 5)}${i} ` });
          await wait(E.word);
        }
        end(stop ? { stopped: 'cancelled' } : {});
      });
    },
    cancel: async ({ id }) => {
      if (queued.has(id)) cancelled.add(id);
      if (now === id) stop = true;
    },
    unload: async () => work(() => ((E.has = ''), E.log.push('unload'))),
    status: async () => ({ loaded: E.has, busy: !!now }),
  };
};
test.use({ appSettings: { model: `local:${gguf[0].id}`, ondevice: { installed: Object.fromEntries(gguf.map((m) => [m.id, { at: 1, bytes: m.size }])) } } });
test.beforeEach(async ({ app }) => {
  await app.addInitScript(fakes, { files: gguf.map((m) => ({ name: fileName(m), bytes: m.size })) });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});
const say = async (app, text) => (await app.fill('#input', text), app.click('#send-btn'));
const log = (app) => app.evaluate(() => globalThis.__E.log);

test('Stop on a chat that waits for the phone model behind another chat ends it at once', async ({ app }) => {
  await say(app, 'alpha tell me');
  await expect(app.locator('.msg.assistant').last()).toContainText('alpha3', { timeout: 10000 });
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await say(app, 'bravo tell me');
  await app.waitForTimeout(500);
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.evaluate(() => document.querySelector('#send-btn').click());
  await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 3000 });
  expect((await log(app)).join()).not.toContain('bravo');
});

test('Stop while the model loads ends the reply at once, and the next message is answered', async ({ app }) => {
  await app.evaluate(() => (globalThis.__E.load = 6000));
  await say(app, 'alpha tell me');
  await expect.poll(() => log(app)).toHaveLength(1);
  await app.waitForTimeout(500); // (a second tap at once is no Stop)
  await app.evaluate(() => document.querySelector('#send-btn').click());
  await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 3000 });
  await app.evaluate(() => (globalThis.__E.words = 3));
  await say(app, 'bravo tell me');
  await expect(app.locator('.msg.assistant').last()).toContainText('bravo2', { timeout: 15000 });
  expect((await log(app)).filter((x) => x.startsWith('load'))).toHaveLength(1);
});
