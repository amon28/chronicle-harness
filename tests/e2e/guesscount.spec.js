import { test, expect } from './helpers.js';

// the speed switch "guess only as many tokens ahead as asked for": every request to the engine says it, on at first
test('Settings, Data: the exact number of guesses switched off is told to the engine with the next message', async ({ app }) => {
  await app.addInitScript(() => {
    const on = { store: {}, llama: {} };
    const listen = (bag) => async (name, fn) => ((bag[name] ||= []).push(fn), { remove() {} });
    const files = () => JSON.parse(localStorage.getItem('fake-files') || '[]'); // they outlast a reload
    globalThis.__chats = [];
    globalThis.__ocmModelStore = {
      device: async () => ({ totalMem: 12 * 1024 ** 3, availMem: 6 * 1024 ** 3, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 40 * 1024 ** 3 }),
      addListener: listen(on.store),
      download: async (o) => {
        localStorage.setItem('fake-files', JSON.stringify([...files(), { name: o.name, bytes: o.size }]));
        setTimeout(() => on.store.finished?.forEach((f) => f({ id: o.id, ok: true, path: '/models/' + o.name })), 100);
      },
      list: async () => ({ models: files() }),
    };
    globalThis.__ocmLlama = {
      addListener: listen(on.llama),
      chat: async (o) => {
        globalThis.__chats.push(o.draftExact);
        setTimeout(() => {
          on.llama.token?.forEach((f) => f({ id: o.id, text: 'Hello from here.' }));
          on.llama.done?.forEach((f) => f({ id: o.id, text: 'Hello from here.', backend: 'cpu (llama.cpp)', generated: 3 }));
        }, 20);
      },
      cancel: async () => {},
      unload: async () => {},
    };
  });
  const said = async (text, n) => {
    await app.fill('#input', text);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant')).toHaveCount(n, { timeout: 15000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('Hello from here.', { timeout: 15000 });
    return app.evaluate(() => [...new Set(globalThis.__chats.splice(0))]); // (a title may be asked for as well)
  };
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
  const row = app.locator('#od-gguf-list .od-row[data-id="k2-horizon-3.7b"]');
  await row.locator('.od-acts .ghost-btn').click();
  await expect(row).toContainText('on this phone', { timeout: 5000 });
  await row.locator('.primary-btn').click();
  expect(await said('one', 1)).toEqual([true]);

  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary'); // the list is drawn when its box opens
  const box = app.locator('#speed-list input[data-speed="guess-count"]');
  await expect(box).toHaveCount(1);
  const flipped = await box.evaluate((b) => {
    const was = b.checked;
    b.click();
    return [was, b.checked];
  });
  expect(flipped).toEqual([true, false]);
  await app.reload(); // kept over a new start, which opens a new chat with the same model
  await app.waitForSelector('body[data-ready="1"]');
  expect(await said('two', 1)).toEqual([false]);
});
