import { test, expect } from './helpers.js';

// Review of decision 737: what the screen does. Phone folder and computers are stand-ins, as in pcbackup737.spec.js. Failed on a4c3e7a.
// Decided since: switching on, or choosing a computer or folder, sends nothing by itself.
const fake = () => {
  const disk = {};
  const pc = (globalThis.__pc = { write: true, hosts: [], calls: [], thin: [], metered: false });
  const json = (body, status = 200) => ({ status, headers: {}, body: JSON.stringify(body) });
  globalThis.__ocmPcHttp = async (url, o) => {
    const path = new URL(url).pathname;
    pc.calls.push(path);
    pc.hosts.push(`${new URL(url).host}${path}`);
    const b = o.body ? JSON.parse(o.body) : {};
    if (path === '/health') return json({ app: 'pc-files', version: 13, write: pc.write, host: 'desk', folders: [{ name: 'share' }] });
    if (path === '/put' && pc.there?.path === b.path) return json({ error: 'there is a file of that name already', same: pc.there }, 409);
    if (path === '/put') return (pc.put = b), json({ id: 'a'.repeat(32) });
    if (path === '/put/done') return (pc.there = { path: pc.put.path, size: b.size, sha256: b.sha256 }), json({ done: true, size: b.size, sha256: b.sha256, backup: null });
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

const two = [{ id: 'p1', name: 'Office', url: 'http://192.168.1.20:8766', secret: 'a-short-one', enabled: true, folders: ['share'], write: true }, { id: 'p2', name: 'Home', url: 'http://192.168.1.30:8766', secret: 'a-short-two', enabled: true, folders: ['share'], write: true }];

test.describe('with two computers', () => {
  test.use({ appSettings: { pcFiles: two } });
  test('switched on, nothing is sent before a computer was chosen', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await open(app);
    await app.click('#ab-pick');
    await app.click('#ab-now');
    await expect(app.locator('#ab-status')).toContainText('Last backup');
    await app.locator('#ab-pc').check();
    await app.waitForTimeout(1500);
    expect(await app.evaluate(() => globalThis.__pc.hosts.filter((h) => /put/.test(h)))).toEqual([]);
    await expect(app.locator('#ab-pc-which')).toHaveValue('');
    await expect(app.locator('#ab-pc-status')).toHaveText('Choose a computer: nothing is copied before that.');
    await expect(app.locator('#ab-pc-now')).toBeHidden();
    await expect(app.locator('#ab-pc-dir')).toBeHidden();
    // a backup made meanwhile goes nowhere either
    await app.click('#ab-now');
    await app.waitForTimeout(500);
    expect(await app.evaluate(() => globalThis.__pc.hosts)).toEqual([]);
    // chosen: still nothing, until "Copy now"; and then only to that one
    await app.selectOption('#ab-pc-which', 'p2');
    await expect(app.locator('#ab-pc-status')).toContainText('The next backup is copied, or tap “Copy now”.');
    await app.waitForTimeout(500);
    expect(await app.evaluate(() => globalThis.__pc.hosts.filter((h) => /put/.test(h)))).toEqual([]);
    await app.click('#ab-pc-now');
    await expect(app.locator('#ab-pc-status')).toContainText('compared)');
    expect(await app.evaluate(() => globalThis.__pc.hosts.filter((h) => !h.startsWith('192.168.1.30:')))).toEqual([]);
  });
  test('off and on again: the backup that is there already is not sent again', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await open(app);
    await app.click('#ab-pick');
    await app.click('#ab-now');
    await expect(app.locator('#ab-status')).toContainText('Last backup');
    await app.locator('#ab-pc').check();
    await app.selectOption('#ab-pc-which', 'p1');
    await app.click('#ab-pc-now');
    await expect(app.locator('#ab-pc-status')).toContainText('compared)');
    await app.locator('#ab-pc').uncheck();
    await app.locator('#ab-pc').check();
    await app.waitForTimeout(1500);
    expect(await app.evaluate(() => globalThis.__pc.calls.filter((c) => c === '/put').length)).toBe(1);
    // asked for by a tap: the computer looks, and it is said
    await app.click('#ab-pc-now');
    await expect(app.locator('#toast')).toContainText('The newest backup is on Office already.');
    expect(await app.evaluate(() => globalThis.__pc.calls.filter((c) => c === '/put/done').length)).toBe(1);
  });
});
