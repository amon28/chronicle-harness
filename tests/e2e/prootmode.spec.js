import { test, expect } from './helpers.js';

const fakeLinux = () => {
  globalThis.__set = [];
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, abi: 'arm64-v8a', distro: 'debian' }),
    prootMode: async (o) => (globalThis.__set.push(o), { state: o.on ? 'checking' : 'off', why: '', others: 0 }),
    exec: async () => ({ output: '', exit: 0 }),
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
  };
};
const openData = async (app) => {
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary');
};

test("proot's faster way: a speed switch, on at first, that Android is told about and that stays", async ({ app }) => {
  await app.addInitScript(fakeLinux);
  await app.reload();
  await openData(app);
  const box = app.locator('#speed-list input[data-speed="proot-seccomp"]');
  await expect(box).toBeChecked();
  await expect(app.locator('#speed-list')).toContainText('Counts after the app is closed fully');
  await box.uncheck();
  expect(await app.evaluate(() => globalThis.__set.filter((o) => 'on' in o))).toEqual([{ on: false }]);
  await app.reload();
  await openData(app);
  await expect(box).not.toBeChecked();
  await box.check();
  expect(await app.evaluate(() => globalThis.__set.at(-1))).toEqual({ on: true });
});

test('without Linux in the app there is no such switch', async ({ app }) => {
  await openData(app);
  await expect(app.locator('#speed-list input[data-speed="proot-seccomp"]')).toHaveCount(0);
});
