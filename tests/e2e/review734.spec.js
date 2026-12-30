// Review of decision 734: Stop during a long copy, then "go on". Fails: the second import waits for the stopped one and gets its end.
import { test, expect } from './helpers.js';
import { FakeCC, idle, open } from './ccfake.js';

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
        globalThis.__copying = true;
        await new Promise((r) => (globalThis.__go = r)); // (3 GB take their time)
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

test('Stop while a big file is copied, then asked again: the file comes', async ({ app }) => {
  const cc = new FakeCC(23660);
  try {
    await phone(app);
    await open(app, cc);
    const got = [];
    cc.onPrompt = async (sid, text, { gone }) => {
      if (text.includes('link')) await cc.tool(sid, 'phone_folder', { action: 'link' });
      const r = cc.tool(sid, 'phone_import', { path: 'Camera/v.mp4' }).then((x) => got.push(x));
      const why = await Promise.race([r.then(() => ''), gone]);
      if (!why) cc.say(sid, 'done');
    };
    await app.fill('#input', 'link and import it');
    await app.click('#send-btn');
    await app.waitForFunction(() => globalThis.__copying, null, { timeout: 20000 });
    await app.waitForTimeout(600); // (a tap in the moment of Send is not Stop, decision 709)
    await app.click('#send-btn'); // Stop
    await idle(app);
    await app.fill('#input', 'go on');
    await app.click('#send-btn');
    await app.waitForTimeout(1500);
    await app.evaluate(() => globalThis.__go());
    await app.waitForTimeout(500);
    await app.evaluate(() => globalThis.__go()); // (a new copy, when one was started)
    await idle(app);
    expect(got.at(-1).text).toContain('/Camera/v.mp4 (');
    expect(got.at(-1).isError).toBe(false);
  } finally {
    await cc.stop();
  }
});
