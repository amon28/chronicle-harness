import { test, expect } from './helpers.js';

// The switch that lets the assistant's hidden browser pages rest (src/browserrest.js, BrowserRest.java): off at first
test('Settings › Data has the switch; Android is told when it changes and at the next start', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__rests = [];
    globalThis.__ocmBrowser = { rest: async (o) => globalThis.__rests.push(o.on) };
  });
  const toData = async () => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
    await app.click('#speed-box > summary');
  };
  const box = app.locator('[data-speed="browser-rest"]');
  const told = () => app.evaluate(() => globalThis.__rests);
  await toData();
  await expect(box).not.toBeChecked();
  expect(await told()).toEqual([]);
  await box.check();
  expect(await told()).toEqual([true]);
  await toData();
  await expect(box).toBeChecked();
  expect(await told()).toEqual([true]);
  await box.uncheck();
  expect(await told()).toEqual([true, false]);
});
