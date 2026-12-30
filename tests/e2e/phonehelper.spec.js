// Idea phone-helper-tools: a helper on a phone model was told about tools, and the request offered it none – so it
// answered as if it had read the file.
import { test, expect, MOCK } from './helpers.js';

const PHONE = 'local:gemma-4-e2b';
const ondevice = { installed: { 'gemma-4-e2b': { at: 1 } } };
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const asked = (app) => app.evaluate(() => globalThis.__asked);

/** The stand-in phone model: answers everything, and what it was asked is kept. */
async function open(app) {
  await app.addInitScript(() => {
    const subs = [];
    const emit = (name, e) => subs.filter((s) => s.name === name).forEach((s) => s.fn(e));
    globalThis.__asked = [];
    globalThis.__ocmLocalLlm = {
      addListener: async (name, fn) => (subs.push({ name, fn }), { remove() {} }),
      chat: async (o) => {
        globalThis.__asked.push(o);
        const text = globalThis.__say || 'The file says all is well.';
        setTimeout(() => (emit('token', { id: o.id, text }), emit('done', { id: o.id, text, backend: 'cpu' })), 30);
      },
      cancel: async () => {},
      unload: async () => {},
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const say = async (app, calls) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify(calls)}`);
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant .msg-actions'), null, { timeout: 30000 });
};
const results = async (request) => (await requests(request)).at(-1).messages.filter((m) => m.role === 'tool').map((m) => String(m.content));

test.describe('a phone model as the helper model', () => {
  test.use({ appSettings: { ondevice, prefs: { tools: true, helperModel: PHONE } } });

  test('with tools it is not started, and the assistant is told what to do instead', async ({ app, request }) => {
    await open(app);
    await say(app, [['delegate', { tools: 'read', task: 'Read notes.txt and answer in one line' }], ['delegate', { tools: 'full', task: 'Write notes.txt and answer in one line' }]]);
    const got = await results(request);
    expect(got).toHaveLength(2);
    for (const r of got) {
      expect(r).toContain('cannot use tools yet');
      expect(r).toContain('Do the job yourself, or call again with tools "none"');
      expect(r).toContain('only if the user asked'); // a cloud model costs money
      expect(r).not.toContain('all is well');
    }
    expect(await asked(app)).toHaveLength(0);
  });

  test('without tools it answers as before', async ({ app, request }) => {
    await open(app);
    await say(app, [['delegate', { task: 'Say how it is, in one line' }]]);
    expect((await results(request))[0]).toContain('all is well');
    expect(await asked(app)).toHaveLength(1);
  });

  test('a cloud model named for the job gets its tools', async ({ app, request }) => {
    await open(app);
    await say(app, [['write_file', { path: 'new.txt', content: 'fresh words\n' }], ['delegate', { tools: 'read', model: 'kimi-k3', task: `HELPER-A SUBCALLS ${JSON.stringify([['read_file', { path: 'new.txt' }]])}` }]]);
    const helper = (await requests(request)).filter((r) => r.model === 'kimi-k3');
    expect(String(helper.at(-1).messages.at(-1).content)).toContain('fresh words');
    expect(await asked(app)).toHaveLength(0);
  });

  test('/review gives it the changes to read, and no tools it does not have', async ({ app }) => {
    await open(app);
    await say(app, [['write_file', { path: 'app.js', content: 'while (true) {}\n' }]]);
    await app.evaluate(() => (globalThis.__say = JSON.stringify({ summary: 'One thing.', findings: [{ file: 'app.js', line: 1, level: 'high', title: 'It never ends', why: 'The loop has no way out.' }] })));
    await app.fill('#input', '/review');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last().locator('.finding')).toContainText('It never ends', { timeout: 30000 });
    const sent = JSON.stringify(await asked(app));
    expect(sent).toContain('while (true) {}');
    expect(sent).not.toContain('read_file');
  });
});

test.describe('a phone model named for one job', () => {
  test.use({ appSettings: { ondevice, prefs: { tools: true } } });
  test('with tools it is not started either', async ({ app, request }) => {
    await open(app);
    await say(app, [['delegate', { tools: 'read', model: PHONE, task: 'Read notes.txt and answer in one line' }]]);
    expect((await results(request))[0]).toContain('cannot use tools yet');
    expect(await asked(app)).toHaveLength(0);
  });
});
