import { test, expect } from './helpers.js';

// pc_write from_phone (decision 735): a file of the linked phone folder goes straight to the computer, and its step says how far it is –
// in a chat of Chronicle's own and on the card of a Claude Code chat. Both ends are stand-ins here: the real pc-files.py is in
// tests/unit/pcput735.test.js, Android's side in FileSenderTest.java.
const PORT = 23820;
test.use({ appSettings: { prefs: { tools: true, toolPhone: true, lazyTools: false }, pcFiles: [{ id: 'p1', name: 'Desk', url: 'http://192.168.1.20:8766', secret: 'a-short-one', enabled: true, folders: ['share'], write: true, version: 13 }] } });

const both = () => {
  const SIZE = 3 * 2 ** 30; // 3 GB: not one byte of it passes through the page
  const w = (globalThis.__w = { have: 0, posts: 0, go: null, log: [], read: 0, piece: 0 });
  const json = (body, status = 200) => ({ status, headers: {}, body: JSON.stringify(body) });
  globalThis.__ocmPcHttp = async (url, o) => {
    const path = new URL(url).pathname;
    w.log.push(path);
    if (path === '/health') return json({ app: 'pc-files', version: 13, write: true, host: 'desk', folders: [{ name: 'share' }] });
    if (path === '/stat') return json({ exists: false });
    if (path === '/put') return json({ id: 'a'.repeat(32) });
    if (path === '/put/done') return json({ done: true, size: SIZE, sha256: 'e'.repeat(64), backup: null });
    return json({ error: 'not found' }, 404);
  };
  globalThis.__ocmPhoneFolder = {
    exists: async () => ({ exists: true, isDir: false, size: SIZE }),
    list: async () => ({ entries: [{ path: 'film.mp4', isDir: false, size: SIZE }] }),
    sendOpen: async () => ((w.read = 0), { id: 's1', size: SIZE }),
    sendNext: async () => (w.read >= SIZE ? { length: 0, done: true, size: SIZE, sha256: 'e'.repeat(64) } : ((w.piece = Math.min(SIZE / 2, SIZE - w.read)), (w.read += w.piece), { length: w.piece, done: false, sha256: 'f'.repeat(64) })),
    sendPost: async () => {
      if (++w.posts % 2 === 0) await new Promise((ok) => (w.go = ok)); // the second half waits for the test
      return json({ have: 1 });
    },
    sendCancel: async () => {},
    sendClose: async () => {},
  };
};

/** Review mode, as for every pc_write: asked first, with the size. */
const yes = async (app) => {
  await expect(app.locator('#ask-sheet')).toContainText('Save share/film.mp4 on Desk (film.mp4 from the phone folder “Phone”, 3.22 GB)?', { timeout: 30000 });
  await app.click('#ask-options .menu-item:has-text("Save it")');
};

test('a 3 GB file: how far it is, then where it is', async ({ app }) => {
  await app.addInitScript(both);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => (globalThis.__ocmPhoneFolder.pick = async () => ({ uri: 'content://phone', name: 'Phone' })));
  await app.click('#files-btn');
  await app.click('#phone-link');
  await expect(app.locator('#phone-name')).toHaveText(/Phone · linked/);
  await app.click('#files-sheet [data-close]');
  await app.fill('#input', `DOCALLS ${JSON.stringify([['pc_write', { path: 'share/film.mp4', from_phone: 'film.mp4' }]])}`);
  await app.click('#send-btn');
  await yes(app);
  await expect(app.locator('.msg.assistant').last()).toContainText('sending film.mp4 to Desk: 50 % of 3.22 GB…', { timeout: 15000 });
  await app.evaluate(() => globalThis.__w.go());
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const card = app.locator('.msg.assistant').last();
  await expect(card).toContainText('film.mp4 → share/film.mp4'); // which file left the phone
  await expect(card).not.toContainText('sending film.mp4');
  expect(await card.evaluate((x) => x.textContent)).toContain('size and SHA-256 are the same on both sides');
  expect(await app.evaluate(() => globalThis.__w.log.filter((p) => p.startsWith('/put')))).toEqual(['/put', '/put/done']);
});

test('in a Claude Code chat the card of its call shows it too', async ({ app }) => {
  await app.addInitScript(both);
  await app.addInitScript((port) => {
    const cc = { running: null };
    globalThis.__ocmPhoneFolder.pick = async () => ({ uri: 'content://phone', name: 'Phone' });
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        const head = cmd.split('\n')[0];
        if (head === '# ocm-claude status') return { output: ['@@NODE v22.11.0', '@@PY yes', '@@CLAUDE 2.1.325 (Claude Code)', '@@ACP yes', '@@AUTH yes claude.ai -', cc.running ? `@@RUNNING 4242 ${cc.running}` : '', '@@END'].join('\n'), exit: 0 };
        if (head === '# ocm-claude start') {
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
          cc.running = port;
          return { output: `@@PORT ${port}\n`, exit: 0 };
        }
        if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
        return { output: '', exit: 0 };
      },
    };
  }, PORT);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#files-btn');
  await app.click('#phone-link');
  await expect(app.locator('#phone-name')).toHaveText(/Phone · linked/);
  await app.click('#files-sheet [data-close]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model:has-text("Default – Opus 4.8")', { timeout: 20000 });
  await app.fill('#input', 'mcp pc_write {"path":"share/film.mp4","from_phone":"film.mp4"}');
  await app.click('#send-btn');
  await yes(app);
  const reply = app.locator('.msg.assistant').last();
  await expect(reply).toContainText('sending film.mp4 to Desk: 50 % of 3.22 GB…', { timeout: 30000 });
  await app.evaluate(() => globalThis.__w.go());
  await expect(reply).toContainText('size and SHA-256 are the same on both sides', { timeout: 20000 });
  await expect(reply).not.toContainText('sending film.mp4');
});
