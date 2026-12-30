import { test, expect } from './helpers.js';

// decision 685: what must not load a phone model again. The engine here knows what it holds, as LlamaPlugin does: a
// request for another file is a load, and unload() lets go
const fakes = () => {
  const GB = 1024 ** 3;
  const subs = { store: {}, llama: {} };
  const on = (bag) => async (name, fn) => ((bag[name] ||= []).push(fn), { remove() {} });
  const emit = (bag, name, e) => (bag[name] || []).forEach((fn) => fn(e));
  const files = [];
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 15 * GB, availMem: 9 * GB, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 40 * GB }),
    addListener: on(subs.store),
    download: async (o) => {
      files.push({ name: o.name, bytes: o.size });
      setTimeout(() => emit(subs.store, 'finished', { id: o.id, ok: true, path: '/models/' + o.name }), 50);
    },
    cancel: async () => {},
    remove: async (o) => void files.splice(0, files.length, ...files.filter((f) => f.name !== o.name)),
    list: async () => ({ models: [...files] }),
  };
  const did = (globalThis.__did = []);
  globalThis.__asked = [];
  let has = '';
  globalThis.__ocmLlama = {
    addListener: on(subs.llama),
    chat: async (o) => {
      globalThis.__asked.push(o);
      if (has !== o.name) did.push(`load ${o.name}`);
      has = o.name;
      setTimeout(() => {
        emit(subs.llama, 'token', { id: o.id, text: 'Hello from the phone.' });
        emit(subs.llama, 'done', { id: o.id, text: 'Hello from the phone.', backend: 'cpu (llama.cpp)', generated: 3, threads: o.threads || 4, prompt: 20 });
      }, 20);
    },
    cancel: async () => {},
    unload: async () => {
      if (has) did.push(`let go ${has}`);
      has = '';
    },
    status: async () => ({ loaded: has, busy: false }),
  };
};
const openOnDevice = async (app) => {
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
};
const say = async (app, text, n) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(n, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Hello from the phone.', { timeout: 15000 });
};

test('another thread count, and another model deleted: the model in memory stays; its own file deleted: it goes', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  app.on('dialog', (d) => d.accept());
  await openOnDevice(app);
  const row = (id) => app.locator(`#od-gguf-list .od-row[data-id="${id}"]`);
  for (const id of ['k2-horizon-3.7b', 'spark-x2.6-4b']) {
    await row(id).locator('.od-acts .ghost-btn').click();
    await expect(row(id)).toContainText('on this phone', { timeout: 5000 });
  }
  await row('k2-horizon-3.7b').locator('.primary-btn').click();
  await say(app, 'hi there', 1);
  const did = () => app.evaluate(() => globalThis.__did);
  expect(await did()).toEqual(['load k2-horizon-3.7b.gguf']);
  // the thread count: the next reply asks for it, and nothing was let go
  await openOnDevice(app);
  if (!(await row('k2-horizon-3.7b').locator('.od-set').isVisible())) await row('k2-horizon-3.7b').locator('.od-gear').click();
  await row('k2-horizon-3.7b').locator('.od-set .od-set-row', { hasText: 'CPU threads' }).locator('select').selectOption('6');
  // the other model deleted
  await row('spark-x2.6-4b').locator('.od-acts button[aria-label="Delete"]').click();
  await expect(row('spark-x2.6-4b')).not.toContainText('on this phone', { timeout: 5000 });
  await app.click('#models-sheet [data-close]');
  await say(app, 'again', 2);
  expect(await app.evaluate(() => globalThis.__asked.at(-1).threads)).toBe(6);
  expect(await did()).toEqual(['load k2-horizon-3.7b.gguf']);
  // itself
  await openOnDevice(app);
  await row('k2-horizon-3.7b').locator('.od-acts button[aria-label="Delete"]').click();
  await expect.poll(did).toEqual(['load k2-horizon-3.7b.gguf', 'let go k2-horizon-3.7b.gguf']);
});
