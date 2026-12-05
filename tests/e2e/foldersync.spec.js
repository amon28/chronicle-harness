import { test, expect } from './helpers.js';

const fake = () => {
  const disk = {};
  globalThis.__disk = disk;
  const b64 = (u8) => {
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake', name: 'Sync' }),
    list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: disk[path].length })) }),
    read: async ({ path }) => ({ base64: b64(disk[path]) }),
    write: async ({ path, base64 }) => ((disk[path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: false }),
    remove: async ({ path }) => (delete disk[path], { ok: true }),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
  };
};

test('merge the newest backup from the folder', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#ab-pick');
  await expect(app.locator('#ab-sync')).toBeVisible();
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  let asked = '';
  app.once('dialog', (d) => {
    asked = d.message();
    d.accept();
  });
  await app.click('#ab-sync');
  await expect(app.locator('.toast, #toast').filter({ hasText: 'Merged' }).first()).toBeVisible();
  expect(asked).toContain('Newer copies win');
});

// Decision 277: a backup of any size is copied into the app's cache and read a piece at a time – reading it whole
// (read, capped at 500 MB) is never used where the copy exists
test('merge reads the backup in pieces from the cache, never whole; the status line counts the automatic backup', async ({ app }) => {
  await app.addInitScript(fake);
  await app.addInitScript(() => {
    const pf = globalThis.__ocmPhoneFolder;
    globalThis.__pieces = 0;
    globalThis.__dropped = 0;
    let cached = null;
    pf.read = async () => Promise.reject(new Error('That file is too big (511 MB)'));
    pf.copyToCache = async ({ path }) => ((cached = globalThis.__disk[path]), { path: '/cache/import/picked.bin', size: cached.length, name: path });
    pf.readCached = async ({ offset, length }) => {
      globalThis.__pieces++;
      const part = cached.subarray(offset, offset + length);
      let s = '';
      for (let i = 0; i < part.length; i += 0x8000) s += String.fromCharCode.apply(null, part.subarray(i, i + 0x8000));
      return { data: btoa(s) };
    };
    pf.dropCached = async () => void globalThis.__dropped++;
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#ab-pick');
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  let asked = '';
  app.once('dialog', (d) => {
    asked = d.message();
    d.accept();
  });
  await app.click('#ab-sync');
  await expect(app.locator('.toast, #toast').filter({ hasText: 'Merged' }).first()).toBeVisible();
  expect(asked).toContain('Newer copies win');
  expect(await app.evaluate(() => globalThis.__pieces)).toBeGreaterThan(0);
  expect(await app.evaluate(() => globalThis.__dropped)).toBe(1);
  // after the reload: the backup line above says the automatic one, not "No backup yet"
  await app.waitForEvent('load');
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await expect(app.locator('#backup-status')).toContainText('(automatic, in “Sync”)');
});
