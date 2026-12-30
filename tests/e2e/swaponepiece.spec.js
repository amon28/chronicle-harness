import { test, expect } from './helpers.js';

// the speed switch for a new prompt in Anima Turbo: off at first, told to the engine's side at each start and change,
// and still set after the app is started again
test('Settings, Data: Anima Turbo opens one piece again only once it is switched on', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__told = [];
    globalThis.__ocmLocalDream = { addListener: async () => ({ remove() {} }), status: async () => ({ running: false }), swapOnePiece: async (o) => void globalThis.__told.push(o.on) };
  });
  const again = async () => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  };
  await again();
  expect(await app.evaluate(() => globalThis.__told)).toEqual([false]);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary'); // the list is drawn when its box opens
  const box = app.locator('#speed-list input[data-speed="swap-one-piece"]');
  await expect(box).toHaveCount(1);
  await expect(box).not.toBeChecked();
  await box.check();
  expect(await app.evaluate(() => globalThis.__told)).toEqual([false, true]);
  await again();
  expect(await app.evaluate(() => globalThis.__told)).toEqual([true]);
});
