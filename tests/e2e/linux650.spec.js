// Decision 650 (the audit, area 10): Linux, Files, the terminal and the error log.
import { test, expect } from './helpers.js';
import { installFakeLinux } from './linuxfiles-fake.js';

test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });

const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const row = (app, name) => app.locator('#wsm-list .wsm-row', { hasText: name }).first();
const openRow = (app, name) => row(app, name).locator('.wsm-open').click();
const openLinux = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.click('#wsm-loc-linux');
  await expect(row(app, 'demogame')).toBeVisible();
};
// every record of every workspace store, as saved (bytes as text)
const saved = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const names = [...r.result.objectStoreNames].filter((n) => /workspace|wsfile/i.test(n));
          const t = r.result.transaction(names, 'readonly');
          const all = names.map((n) => t.objectStore(n).getAll());
          t.oncomplete = () => res(JSON.stringify(all.map((q) => q.result), (k, v) => (v instanceof Uint8Array ? new TextDecoder().decode(v) : v)));
        };
      }),
  );

test('copying from Linux asks before it replaces a file, also for a path that starts with workspace/', async ({ app }) => {
  await app.addInitScript(installFakeLinux);
  await app.addInitScript(() => {
    // demogame/src is renamed to demogame/workspace (any folder of that name in Linux), and a main.js put beside it
    globalThis.__ocmShell.exec({ id: 'seed', cmd: `# ocm-files rename ${btoa('/root/demogame/src')} ${btoa('workspace')}` });
    globalThis.__linuxDisk['/root/demogame/main.js'] = new TextEncoder().encode('MY OWN main.js');
  });
  await ready(app);
  await openLinux(app);
  await openRow(app, 'demogame');
  // first: main.js into the chat
  await openRow(app, 'main.js');
  await app.click('#preview-tochat');
  await app.click('#text-ok');
  await expect(app.locator('#toast')).toContainText('Copied into this chat as main.js');
  await app.click('#preview-sheet [data-close]');
  // then: the folder "workspace" together with README.md, into the top
  await app.click('#wsm-select');
  await row(app, 'workspace').locator('input').check();
  await row(app, 'README.md').locator('input').check();
  await app.click('#wsm-tochat');
  await app.click('#text-ok');
  // correct: it says a file is there already (workspace/main.js is stored as main.js), or at least keeps mine
  await app.waitForTimeout(2500);
  const asked = await app.locator('#choose-title', { hasText: 'already in this chat' }).isVisible();
  if (!asked) await expect(app.locator('#toast')).toContainText('into this chat');
  expect(asked || (await saved(app)).includes('MY OWN main.js'), 'main.js in the chat was written over with no question').toBe(true);
});

test('a file in a folder called workspace opens as itself, and its Delete removes that one', async ({ app }) => {
  await app.evaluate(async () => {
    const put = (store, v) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction(store, 'readwrite'); t.objectStore(store).put(v); t.oncomplete = res; }; });
    const f = (s) => ({ data: new TextEncoder().encode(s), mtime: Date.now() });
    await put('conversations', { id: 'wc1', title: 'Two files', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: 1 }] });
    await put('workspaces', { id: 'wc1', files: { 'a.txt': f('the one beside'), 'workspace/a.txt': f('the one inside') } });
  });
  await ready(app);
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await openRow(app, 'Two files');
  await openRow(app, 'workspace');
  await openRow(app, 'a.txt');
  await expect.soft(app.locator('#preview-body')).toContainText('the one inside', { timeout: 5000 });
  app.on('dialog', (d) => d.accept());
  await app.click('#preview-delete');
  await app.waitForTimeout(2000);
  expect(await saved(app), 'Delete removed the file beside it').toContain('the one beside');
});

test('what a tool said in a temporary chat does not stay in the error log after the chat is gone', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await expect(app.locator('#temp-bar')).toBeVisible();
  await app.fill('#input', 'DOCALLS [["read_file",{"path":"mara-divorce-letter.txt"}]]');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => localStorage.getItem('ocm.errlog') || ''), { timeout: 20000 }).toContain('tool');
  await app.click('#menu-btn');
  await app.click('#drawer-new'); // leave the temporary chat: it is deleted
  await app.waitForTimeout(800);
  expect(await app.evaluate(() => localStorage.getItem('ocm.errlog') || '')).not.toContain('mara-divorce-letter');
});

test('saving a Linux file into the linked phone folder asks before it replaces a file there', async ({ app }) => {
  await app.addInitScript(installFakeLinux);
  await app.addInitScript(() => {
    globalThis.__exports = [];
    const there = (p) => p === 'logo.png';
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Photos' }),
      list: async () => ({ entries: [{ path: 'logo.png', isDir: false, size: 9, mtime: 1 }] }),
      read: async () => ({ base64: btoa('MY PHOTO!') }),
      write: async () => ({ existed: true }),
      exists: async ({ path }) => ({ exists: there(path), isDir: false, size: there(path) ? 9 : 0 }),
      addListener: async () => ({ remove() {} }),
      exportLinuxFile: async (o) => (globalThis.__exports.push(o), { name: o.path || 'x', folder: o.uri ? 'Photos' : 'Download/Chronicle', bytes: 1 }),
    };
  });
  await ready(app);
  await app.click('#files-btn');
  await app.click('#phone-link');
  await app.click('#files-sheet [data-close]');
  await openLinux(app);
  await openRow(app, 'demogame');
  await app.click('#wsm-select');
  await row(app, 'logo.png').locator('input').check();
  let asked = false;
  app.on('dialog', (d) => ((asked = true), d.dismiss()));
  await app.click('#wsm-download');
  await app.locator('#choose-list .menu-item', { hasText: 'Photos' }).click();
  await app.waitForTimeout(1500);
  const sheet = await app.locator('#choose-list').innerText().catch(() => '');
  if (/replace/i.test(sheet)) asked = true;
  const exports = await app.evaluate(() => globalThis.__exports.length);
  expect(asked || exports === 0, 'logo.png in the phone folder was written over with no question').toBe(true);
});

test('the 25 MB limit of a copy into a chat also holds for files picked one by one', async ({ app }) => {
  await app.addInitScript(installFakeLinux);
  await app.addInitScript(() => {
    for (const n of ['big1.bin', 'big2.bin']) globalThis.__linuxDisk['/root/' + n] = new Uint8Array(14 * 1024 * 1024).fill(65);
  });
  await ready(app);
  await openLinux(app);
  await app.click('#wsm-select');
  await row(app, 'big1.bin').locator('input').check();
  await row(app, 'big2.bin').locator('input').check();
  await app.click('#wsm-tochat');
  await app.click('#text-ok');
  await expect(app.locator('#toast')).toContainText('Copied', { timeout: 40000 });
  await expect(app.locator('#toast')).not.toContainText('Copied 2 files', { timeout: 100 });
});

// a shell that sends its output as ShellPlugin.onData does: pieces as they come, then, with the command's end, the whole output
const slowShell = () => {
  const L = {};
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, distro: 'debian' }),
    install: async () => {},
    uninstall: async () => {},
    kill: async () => {},
    addListener: async (n, fn) => ((L[n] = fn), { remove() {} }),
    exec: async ({ id, cmd }) => {
      const pieces = cmd === 'big' ? Array.from({ length: 10 }, (_, i) => `row ${i} `.repeat(1000) + '\n') : ['first-piece\n', 'second-piece\n'];
      for (const p of pieces) L.out?.({ id, data: p });
      const all = pieces.join('') + 'THE-END\n';
      L.out?.({ id, data: all });
      return { output: all, exit: 0 };
    },
  };
};
const openBox = async (app) => {
  await app.addInitScript(slowShell);
  await ready(app);
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.evaluate(() => document.querySelector('#open-terminal').click());
  await expect(app.locator('#term-in')).toBeVisible();
};

test('the command box shows the output of a command once', async ({ app }) => {
  await openBox(app);
  await app.fill('#term-in', 'slow');
  await app.click('#term-run');
  await expect(app.locator('#term-out')).toContainText('THE-END');
  expect((await app.locator('#term-out').textContent()).split('first-piece').length - 1).toBe(1);
});

test('a long output leaves its end in the command box, not an empty box', async ({ app }) => {
  await openBox(app);
  await app.fill('#term-in', 'big');
  await app.click('#term-run');
  await expect(app.locator('#term-run')).toBeEnabled();
  await expect(app.locator('#term-out')).toContainText('THE-END', { timeout: 3000 });
});

// decision 610's stand-in for the phone (from phone610.spec.js)
const phone = () => {
  const l = (globalThis.__lock = { asked: [], chat: [], pass: true, s: { possible: true, on: false, after: 60000, secret: true, locked: false } });
  let onLock = null;
  globalThis.__ocmLock = {
    state: async () => ({ ...l.s }),
    set: async (o) => {
      if ('on' in o && !l.s.possible) throw new Error('This phone has no screen lock.');
      if ('on' in o && !l.pass) throw new Error('cancelled');
      return { ...Object.assign(l.s, o) };
    },
    ask: async (o) => (l.asked.push(o.title), { ok: l.pass, why: l.pass ? '' : 'cancelled' }),
    chat: async (o) => void l.chat.push(o.open),
    addListener: async (n, fn) => ((onLock = fn), { remove() {} }),
  };
  globalThis.__unlockApp = () => ((l.s.locked = false), onLock?.({ locked: false }));
  globalThis.__notes = [];
  globalThis.__works = [];
  globalThis.__ocmKeepAlive = {
    start: async (o) => (globalThis.__works.push(o), { started: true }),
    update: async (o) => (globalThis.__works.push(o), { updated: true }),
    stop: async () => {},
    status: async () => ({ running: true, live: !!globalThis.__live, lastStopAt: 0, startedAt: Date.now(), lastStop: '' }),
    requestPermission: async () => ({ granted: true }),
    notify: async (o) => void globalThis.__notes.push(o),
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async () => ({ remove() {} }),
  };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};
async function openLocked(app, convs = []) {
  await app.addInitScript(phone);
  await app.evaluate(
    (list) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          list.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = resolve;
        };
      }),
    convs,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const chat = (id, title, text, extra = {}) => ({ id, title, createdAt: 1, updatedAt: Date.now(), personaId: 'assistant', messages: [{ role: 'user', content: text }, { role: 'assistant', content: 'I see.', personaId: 'assistant' }], ...extra });
test('after the app was in the background, the file manager no longer shows a locked chat’s files', async ({ app }) => {
  await openLocked(app, [chat('d', 'My diary', 'x', { locked: true, lockName: 'Recipes' })]);
  await app.evaluate(async () => {
    await new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction('workspaces', 'readwrite'); t.objectStore('workspaces').put({ id: 'd', files: { 'clinic-letter.txt': { data: new TextEncoder().encode('the operation is on Monday'), mtime: Date.now() } } }); t.oncomplete = res; }; });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row').first().locator('.wsm-open').click();
  await expect(app.locator('#wsm-list')).toContainText('clinic-letter.txt'); // opened with the fingerprint
  // away and back: every locked chat is shut again
  await app.evaluate(() => { globalThis.__away = true; document.dispatchEvent(new Event('visibilitychange')); });
  await app.evaluate(() => { globalThis.__lock.pass = false; globalThis.__away = false; document.dispatchEvent(new Event('visibilitychange')); });
  await app.waitForTimeout(800);
  await expect(app.locator('#wsm-list')).not.toContainText('clinic-letter.txt', { timeout: 2000 });
});
