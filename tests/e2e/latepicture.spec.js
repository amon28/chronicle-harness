import { test, expect } from './helpers.js';

// A picture takes minutes on the phone. Swipe to another version or retry meanwhile, and it still belongs to the version
// it was asked for: under that one, and not under the one that happened to be on screen when it was ready.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
test.use({ appSettings: { ondevice: { installed: { 'sd-anythingv5': { at: 1, bytes: 1191044427 } } } } });

const begin = async (app) => {
  await app.addInitScript((png) => {
    const none = async () => ({ remove: async () => {} });
    globalThis.__ocmModelStore = {
      addListener: none,
      device: async () => ({ totalMem: 12e9, availMem: 6e9, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 80e9, opencl: true }),
      list: async () => ({ models: [{ name: 'sd-anythingv5', bytes: 1191044427, folder: true }] }),
      temp: async () => ({ bytes: 0, items: [] }),
    };
    globalThis.__ocmLocalDream = {
      addListener: none,
      status: async () => ({ running: false, model: '' }),
      stop: async () => {},
      embeddings: async () => ({ embeddings: [] }),
      listLoras: async () => ({ loras: [] }),
      // held until the test lets it finish
      generate: (o) => new Promise((res) => (globalThis.__finish = () => res({ png, width: o.width, height: o.height, seed: 42, ms: 1000, backend: 'cpu' }))),
    };
  }, PNG);
  await app.evaluate(
    () =>
      new Promise((res) => {
        const t = Date.now() - 1000;
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const tx = q.result.transaction('conversations', 'readwrite');
          const alts = [{ content: 'first answer', at: t }, { content: 'second answer', at: t }];
          tx.objectStore('conversations').put({ id: 'lp1', title: 'Late', createdAt: t, updatedAt: t, personaId: 'general', messages: [{ role: 'user', content: 'one', at: t }, { role: 'assistant', ...alts[0], alts, altIndex: 0 }] });
          tx.oncomplete = res;
        };
      }),
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Late")');
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(reply(app).locator('.pager-num')).toHaveText('1/2');
  await reply(app).locator('.act-more').click();
  await app.click('#mm-picture');
  await app.waitForFunction(() => globalThis.__finish, null, { timeout: 15000 });
};
const reply = (app) => app.locator('.msg.assistant').last();
const pictures = (app) => reply(app).locator('.shown-images img').count();
const turn = async (app, way, at) => {
  await reply(app).locator('.pager-btn').nth(way).click();
  await expect(reply(app).locator('.pager-num')).toHaveText(at);
};
const finish = async (app) => {
  await app.evaluate(() => globalThis.__finish());
  await expect(app.locator('#toast, .toast').filter({ hasText: 'Drawn' }).first()).toBeVisible({ timeout: 10000 });
};

test('"Picture this", another version swiped to while it is drawn: it is under the version it was asked for', async ({ app }) => {
  await begin(app);
  await turn(app, 1, '2/2');
  await finish(app);
  const second = await pictures(app);
  await turn(app, 0, '1/2');
  const first = await pictures(app);
  console.log(`COUNT late picture, swiped: ${first} under 1/2, ${second} under 2/2`);
  expect.soft(first).toBe(1);
  expect.soft(second).toBe(0);
});

test('"Picture this", retried while it is drawn: it is under the old version', async ({ app }) => {
  await begin(app);
  await reply(app).locator('button[aria-label="Retry"]').click();
  await expect(reply(app).locator('.pager-num')).toHaveText('3/3', { timeout: 15000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await finish(app);
  const third = await pictures(app);
  await turn(app, 0, '2/3');
  await turn(app, 0, '1/3');
  const first = await pictures(app);
  console.log(`COUNT late picture, retried: ${first} under 1/3, ${third} under 3/3`);
  expect.soft(first).toBe(1);
  expect.soft(third).toBe(0);
});
