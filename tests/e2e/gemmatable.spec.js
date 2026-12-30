import { test, expect } from './helpers.js';

// the speed switch for Gemma 4's per-layer table on the GPU or NPU: on at first, told to the engine at each start and
// change, and still set after the app is started again
test('Settings, Data: Gemma reads its word table from the file until that is switched off', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__told = [];
    globalThis.__ocmLlama = { addListener: async () => ({ remove() {} }), status: async () => ({ loaded: false }), unload: async () => {}, lazyTable: async (o) => void globalThis.__told.push(o.on) };
  });
  const again = async () => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  };
  await again();
  expect(await app.evaluate(() => globalThis.__told)).toEqual([true]);
  const flip = () =>
    app.evaluate(() => {
      const b = document.querySelector('#speed-list input[data-speed="gemma-table"]');
      b.click();
      return b.checked;
    });
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary'); // the list is drawn when its box opens
  await expect(app.locator('#speed-list input[data-speed="gemma-table"]')).toHaveCount(1);
  expect(await flip()).toBe(false);
  expect(await app.evaluate(() => globalThis.__told)).toEqual([true, false]);
  await again();
  expect(await app.evaluate(() => globalThis.__told)).toEqual([false]);
});
