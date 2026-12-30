// Decision 734: a big file of the phone folder in a chat of Claude Code, Codex or Antigravity: one copy, where that agent can
// read and delete it; none when there is no room; found in Settings › Storage; and gone with the chat.
import { test, expect } from './helpers.js';
import { FakeCC, idle, open, send } from './ccfake.js';
import { FakeAgent, openAgent } from './agentfake.js';

test.use({ appSettings: { prefs: { tools: true } } });
const GB = 1024 ** 3;
/** The app's shell storage and the phone folder, by size only. */
const phone = (app) =>
  app.addInitScript((GB) => {
    if (window !== window.top) return;
    const files = (globalThis.__disk = new Map(JSON.parse(localStorage.getItem('test.disk') || '[]')));
    const keep = () => localStorage.setItem('test.disk', JSON.stringify([...files]));
    const none = () => {
      throw new Error('ENOENT');
    };
    globalThis.__ocmFiles = {
      mkdir: async () => {},
      getUri: async ({ path }) => ({ uri: 'file:///data/' + path }),
      readdir: async ({ path }) => {
        const out = new Map();
        for (const [p, f] of files) {
          if (!p.startsWith(path + '/')) continue;
          const [name, more] = p.slice(path.length + 1).split('/');
          out.set(name, more ? { name, type: 'directory' } : { name, type: 'file', size: f.size, mtime: f.mtime });
        }
        return { files: [...out.values()] };
      },
      stat: async ({ path }) => files.get(path) || none(),
      readFile: async ({ path }) => ({ data: files.get(path)?.data || '' }),
      writeFile: async ({ path, data }) => (files.set(path, { size: atob(data).length, mtime: Date.now(), data }), keep()),
      appendFile: async () => {},
      rename: async ({ from, to }) => (files.has(from) ? (files.set(to, files.get(from)), files.delete(from), keep()) : none()),
      deleteFile: async ({ path }) => (files.delete(path) ? keep() : none()),
      rmdir: async ({ path }) => ([...files.keys()].filter((p) => p.startsWith(path + '/')).forEach((p) => files.delete(p)), keep()),
    };
    globalThis.__room = 10 * GB;
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://p', name: 'Movies' }),
      list: async ({ path = '' }) => ({ entries: path === 'Camera' ? [{ path: 'Camera/v.mp4', isDir: false, size: 3 * GB, mtime: 5 }] : [] }),
      exists: async ({ path }) => ({ exists: path === 'Camera/v.mp4', isDir: false, size: 3 * GB }),
      localPath: async () => ({}),
      copyIntoShell: async ({ dest }) => {
        if (globalThis.__room < 3 * GB) throw new Error('Could not copy it into Linux: there is not enough room on the phone: the file has 3.0 GB, and 1.0 GB are free (200 MB are left free). Nothing was copied');
        files.set('shell/' + dest, { size: 3 * GB, mtime: Date.now() });
        keep();
        return { bytes: 3 * GB };
      },
    };
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }), temp: async () => ({ bytes: 0, items: [] }), device: async () => ({}), addListener: async () => ({ remove() {} }),
      removeUsage: async ({ area, names }) => (names.forEach((n) => globalThis.__ocmFiles.rmdir({ path: `shell/${area === 'chatWork' ? 'work' : 'phone'}/${n}` })), { freed: 1, kept: [] }),
      usage: async () => {
        const sum = new Map();
        for (const [p, f] of files) {
          const [, side, name] = p.split('/');
          sum.set(`${side}/${name}`, (sum.get(`${side}/${name}`) || 0) + f.size);
        }
        return { total: 20 * GB, free: 5 * GB, linux: { installed: true, system: GB, home: 0, claude: 0, other: 0 }, areas: { models: [], cache: [], claude: [], other: [], chatFolders: [...sum].map(([k, bytes]) => ({ side: k.split('/')[0], name: k.split('/')[1], bytes })) } };
      },
    };
  }, GB);
const big = (app) => app.evaluate(() => [...globalThis.__disk].filter(([, f]) => f.size > 1e9).map(([p]) => p));
const storage = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  return app.locator('.set-page[data-page="storage"]');
};

for (const [name, make, start] of [
  ['Claude Code', () => new FakeCC(23640), open],
  ['Codex', () => new FakeAgent(23641, 'codex'), openAgent],
  ['Antigravity', () => new FakeAgent(23642, 'agy'), openAgent],
])
  test(`${name}: one copy, at a path of its own Linux`, async ({ app }) => {
    const cc = make();
    try {
      await phone(app);
      await start(app, cc);
      const got = [];
      cc.onPrompt = async (sid) => {
        await cc.tool(sid, 'phone_folder', { action: 'link' });
        got.push(cc.sessions.get(sid).cwd, await cc.tool(sid, 'phone_import', { path: 'Camera/v.mp4' }), await cc.tool(sid, 'phone_import', { path: 'Camera/v.mp4' }));
        cc.say(sid, 'done');
      };
      await send(app, cc, 'import it');
      const [cwd, one, two] = got;
      expect(cwd).toMatch(/^\/chats\/[\w-]+$/);
      expect(one).toMatchObject({ isError: false });
      expect(one.text).toContain(`${cwd}/Camera/v.mp4`);
      expect(one.text).not.toContain('/phone');
      expect(two.text).toContain('the copy from before');
      expect(await big(app)).toEqual([`shell/work/${cwd.slice(7)}/Camera/v.mp4`]);
    } finally {
      await cc.stop();
    }
  });

test('no room: said, nothing copied; found and deleted in Settings › Storage; gone with the chat', async ({ app }) => {
  const cc = new FakeCC(23643);
  try {
    await phone(app);
    await open(app, cc);
    const got = [];
    cc.onPrompt = async (sid, text) => {
      if (text.includes('link')) await cc.tool(sid, 'phone_folder', { action: 'link' });
      got.push(await cc.tool(sid, 'phone_import', { path: 'Camera/v.mp4' }));
      cc.say(sid, 'done');
    };
    await app.evaluate(() => (globalThis.__room = 1024 ** 3));
    await send(app, cc, 'link and import it');
    expect(got[0].isError).toBe(true);
    expect(got[0].text).toContain('there is not enough room on the phone: the file has 3.0 GB');
    expect(await big(app)).toEqual([]);
    await app.evaluate(() => (globalThis.__room = 10 * 1024 ** 3));
    await send(app, cc, 'import it now');
    expect(got[1].isError).toBe(false);

    const page = await storage(app);
    const group = page.locator('.storage-group', { hasText: '📥 Copies of phone files in Linux' });
    await expect(group.locator('summary')).toContainText('3', { timeout: 15000 });
    await group.locator('.storage-row', { hasText: 'v.mp4' }).locator('input').check();
    app.once('dialog', (d) => d.accept());
    await app.click('#stg-delete');
    await expect.poll(() => big(app)).toEqual([]);

    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
    await send(app, cc, 'import it again');
    await idle(app);
    expect(await big(app)).toHaveLength(1);
    await app.click('#menu-btn');
    app.once('dialog', (d) => d.accept());
    await app.click('.conv-item.active .conv-more');
    await app.click('#cm-delete');
    await expect.poll(() => big(app)).toEqual([]);
  } finally {
    await cc.stop();
  }
});
