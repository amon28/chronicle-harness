import { test, expect } from './helpers.js';

// Decision 739: lines on a Settings page that something else changes while the page is open.
const fake = () => {
  const disk = {};
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake' + (globalThis.__second ? '2' : ''), name: globalThis.__second ? 'Second' : 'Backups' }),
    list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: disk[path].length })) }),
    read: async () => ({ base64: '' }),
    write: async ({ path, base64 }) => ((disk[path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: false }),
    remove: async ({ path }) => (delete disk[path], { ok: true }),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
  };
  globalThis.__free = false;
  globalThis.__ocmDevice = { status: async () => ({ batteryFree: globalThis.__free, allFiles: false }) };
};
const start = async (app, page) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click(`.set-item[data-page="${page}"]`);
};
const line = (app) => app.locator('#backup-status');

test('both “Last backup” lines change after “Back up now”', async ({ app }) => {
  await start(app, 'data');
  await expect(line(app)).toContainText('No backup yet');
  await app.click('#ab-pick');
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  await expect(line(app)).toContainText('(automatic, in “Backups”)');
  const at = (t) => /Last backup: (.*?) \(/.exec(t)[1];
  const same = async () => expect(at(await line(app).textContent())).toBe(at(await app.locator('#ab-status').textContent()));
  await same();
  const first = await line(app).textContent();
  await app.waitForTimeout(1100); // the line shows seconds
  await app.click('#ab-now');
  await expect.poll(() => line(app).textContent()).not.toBe(first);
  await same();
  // another folder chosen: that backup is not in it
  await app.evaluate(() => (globalThis.__second = true));
  await app.click('#ab-pick');
  await expect(line(app)).toContainText('(automatic, in the folder you had before)');
});

test('a backup that could not be read back: both lines say that nobody knows whether it is whole (741)', async ({ app }) => {
  await start(app, 'data');
  await app.evaluate(() => (globalThis.__ocmPhoneFolder.checkZip = async () => Promise.reject(new Error('the card does not answer'))));
  await app.click('#ab-pick');
  await app.click('#ab-now');
  for (const l of [line(app), app.locator('#ab-status')]) await expect(l).toContainText('nobody knows whether it is whole');
  await app.evaluate(() => globalThis.__ocmAutoBackup.render());
  await expect(line(app)).toContainText(/^Last backup: .*\(automatic, in “Backups”\) ⚠/);
});

test('what the line says of your own export stays until something newer is there', async ({ app }) => {
  await start(app, 'data');
  await app.click('#ab-pick');
  const [d] = await Promise.all([app.waitForEvent('download'), app.click('#backup-export')]);
  await d.path();
  await expect(line(app)).toContainText(/^Backed up \d+ chats/);
  await app.evaluate(() => globalThis.__ocmAutoBackup.render()); // drawn again for any other reason
  await expect(line(app)).toContainText(/^Backed up \d+ chats/);
  await app.click('#ab-now');
  await expect(line(app)).toContainText('(automatic, in “Backups”)');
});

test('the battery hint goes when you come back from Android’s settings', async ({ app }) => {
  await start(app, 'notify');
  await expect(app.locator('#battery-hint')).toBeVisible();
  await app.evaluate(() => ((globalThis.__free = true), window.dispatchEvent(new Event('focus'))));
  await expect(app.locator('#battery-hint')).toBeHidden();
  await app.evaluate(() => ((globalThis.__free = false), document.dispatchEvent(new Event('visibilitychange'))));
  await expect(app.locator('#battery-hint')).toBeVisible();
});

test.describe('without a key', () => {
  test.use({ appSettings: { apiKey: '' } });
  test('the card says that there is a key once it is typed', async ({ app }) => {
    await app.evaluate(() => document.querySelector('#open-settings').click()); // Settings opens on that page by itself while there is no key
    await expect(app.locator('#ocg-sum')).toContainText('No key yet');
    await app.fill('#api-key', 'sk-made-up-key-for-a-test');
    await expect(app.locator('#ocg-sum')).toContainText('Key saved');
  });
});
