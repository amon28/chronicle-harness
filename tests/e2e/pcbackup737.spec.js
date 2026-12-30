import { test, expect } from './helpers.js';

// Automatic backup › “Also copy it to a computer” (decision 737). Phone folder and computer are stand-ins; the deleting, and the
// comparing, are tested with the real pc-files.py in tests/unit/pcbackup737.test.js.
const fake = () => {
  const disk = {};
  const pc = (globalThis.__pc = { write: false, calls: [], thin: [], metered: false });
  const json = (body, status = 200) => ({ status, headers: {}, body: JSON.stringify(body) });
  globalThis.__ocmPcHttp = async (url, o) => {
    const path = new URL(url).pathname;
    pc.calls.push(path);
    const b = o.body ? JSON.parse(o.body) : {};
    if (path === '/health') return json({ app: 'pc-files', version: 13, write: pc.write, host: 'desk', folders: [{ name: 'share' }] });
    if (path === '/put') return (pc.put = b), json({ id: 'a'.repeat(32) });
    if (path === '/put/done') return json({ done: true, size: b.size, sha256: b.sha256, backup: null });
    if (path === '/backups/thin') return pc.thin.push(b), json({ deleted: [], gone: [], kept: [] });
    return json({ error: 'not found' }, 404);
  };
  let at = 0;
  let open = '';
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
    list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: disk[path].length })) }),
    read: async () => ({ base64: '' }),
    write: async ({ path, base64 }) => ((disk[path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: false }),
    remove: async ({ path }) => (delete disk[path], { ok: true }),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: disk[path]?.length || 0 }),
    sendNet: async () => ({ metered: pc.metered }),
    sendOpen: async ({ path }) => ((at = 0), (open = path), { id: 's1', size: disk[path].length }),
    sendNext: async () => (at ? { length: 0, done: true, size: at, sha256: 'e'.repeat(64) } : ((at = disk[open].length), { length: at, done: false, sha256: 'f'.repeat(64) })),
    sendPost: async () => json({ have: at }),
    sendCancel: async () => {},
    sendClose: async () => {},
  };
};
const open = async (app) => {
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await expect(app.locator('#autobackup-box')).toBeVisible();
};

test('without a computer there is no switch', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await open(app);
  await expect(app.locator('#ab-pc-box')).toBeHidden();
});

test.describe('with a computer', () => {
  test.use({ appSettings: { pcFiles: [{ id: 'p1', name: 'Desk', url: 'http://192.168.1.20:8766', secret: 'a-short-one', enabled: true, folders: ['share'], write: false }] } });
  test('off by default; on, it says what the computer refuses, copies a new backup, and waits on mobile data', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await open(app);
    await app.click('#ab-pick');
    await expect(app.locator('#ab-pc')).not.toBeChecked();
    await expect(app.locator('#ab-pc-more')).toBeHidden();
    await expect(app.locator('#ab-pc-box')).toContainText('It is not encrypted, not on its way over the Wi-Fi and not on the computer');
    await app.click('#ab-now');
    await expect(app.locator('#ab-status')).toContainText('Last backup');
    expect(await app.evaluate(() => globalThis.__pc.calls)).toEqual([]); // off is off

    await app.locator('#ab-pc').check();
    await expect(app.locator('#ab-pc-which')).toHaveValue('p1');
    await expect(app.locator('#ab-pc-dir')).toHaveValue('share/Chronicle backups');
    await expect(app.locator('#ab-pc-status')).toContainText('✗ Desk shares its folders read-only. pc-files.py has to be started with --write');

    await app.evaluate(() => (globalThis.__pc.write = true));
    await app.waitForTimeout(300);
    expect(await app.evaluate(() => globalThis.__pc.calls.filter((c) => c !== '/health'))).toEqual([]); // switched on: nothing goes by itself
    await app.click('#ab-pc-now'); // the backup from before the switch
    await expect(app.locator('#ab-pc-status')).toContainText(/Last copy: .* on Desk \(chronicle-backup-.*\.zip, .*, compared\)\.$/);
    await expect(app.locator('#ab-pc-now')).toBeVisible(); // it may be deleted there one day
    const put = await app.evaluate(() => globalThis.__pc.put);
    expect(put.path).toMatch(/^share\/Chronicle backups\/chronicle-backup-[\d-]+\.zip$/);
    expect(put.owner).toMatch(/^[0-9a-f]{32}$/);
    expect(await app.evaluate(() => globalThis.__pc.thin.length)).toBe(1);

    // mobile data: nothing goes out, and it says what it waits for
    await app.evaluate(() => ((globalThis.__pc.metered = true), (globalThis.__pc.calls = [])));
    await app.click('#ab-now');
    await expect(app.locator('#ab-pc-status')).toContainText('is not copied: it waits for Wi-Fi that costs nothing, or for the cable');
    expect(await app.evaluate(() => globalThis.__pc.calls)).toEqual([]);
    // Wi-Fi is back: by itself
    await app.evaluate(() => ((globalThis.__pc.metered = false), window.dispatchEvent(new Event('online'))));
    await expect(app.locator('#ab-pc-status')).toContainText(/compared\)\.$/, { timeout: 8000 });

    // off again: said and done
    await app.locator('#ab-pc').uncheck();
    await expect(app.locator('#ab-pc-more')).toBeHidden();
    await app.evaluate(() => (globalThis.__pc.calls = []));
    await app.click('#ab-now');
    await app.waitForTimeout(500);
    expect(await app.evaluate(() => globalThis.__pc.calls)).toEqual([]);
  });
});
