import { test, expect, send } from './helpers.js';
import { fileURLToPath } from 'node:url';
import { IMAGE_MODELS } from '../../src/ondevice.js';

const openStorage = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
};

test("Storage shows what's using space, and the art picked is deleted", async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url)));
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'A message to make a saved chat');

  await openStorage(app);
  const page = app.locator('.set-page[data-page="storage"]');
  await expect(page.locator('summary', { hasText: 'Chats (1)' })).toBeVisible();
  const artGroup = page.locator('.storage-group', { hasText: 'Character art (1)' });
  await artGroup.locator('summary').click();
  await artGroup.locator('.storage-row', { hasText: 'Seraphina' }).locator('input[type="checkbox"]').check();
  await expect(app.locator('#stg-sel')).toContainText('1 selected');
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(page.locator('summary', { hasText: 'Character art (0)' })).toBeVisible();
  // the avatar is still there
  const p = await app.evaluate(() => new Promise((r) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const g = q.result.transaction('kv').objectStore('kv').get('settings');
      g.onsuccess = () => r(g.result.personas.find((x) => x.name === 'Seraphina'));
    };
  }));
  expect(p.hasArt).toBeFalsy();
  expect(p.avatar.image).toMatch(/^data:image/);
  // Data › "What's using space?" leads here too
  await app.click('#set-back');
  await app.click('.set-item[data-page="data"]');
  await app.click('#storage-show');
  await expect(page).toBeVisible();
});

// decision 514: the app's own folders, as the Android side measures them – a fake of it here
test('the models, Linux, Claude Code sessions and caches, and deleting the ones picked', async ({ app }) => {
  await app.addInitScript(() => {
    const GB = 1024 ** 3;
    const st = (globalThis.__stg = { removed: [], measured: 0 });
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      remove: async ({ name }) => (st.removed.push(['models', name]), {}),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => (st.measured++, {
        total: 30 * GB,
        free: 12 * GB,
        webview: 0.4 * GB,
        codeCache: 0.01 * GB,
        linux: { installed: true, system: 3 * GB, home: 0.2 * GB, claude: 1.5 * GB, other: 0 },
        areas: {
          models: [{ name: 'mystery-model.gguf', bytes: 7 * GB, folder: false }, { name: 'half.gguf.part', bytes: 2 * GB, folder: false }].filter((x) => !st.removed.some((r) => r[1] === x.name)),
          cache: [{ name: 'anima-cache', bytes: 0.6 * GB, folder: true }].filter((x) => !st.removed.some((r) => r[1] === x.name)),
          claude: [{ name: '-chats-gone123', bytes: 0.9 * GB, folder: true }, { name: '-root-proj', bytes: 0.3 * GB, folder: true }].filter((x) => !st.removed.some((r) => r[1] === x.name)),
          chatFolders: [{ name: 'oldchat', side: 'work', bytes: 0.2 * GB, folder: true }],
          other: [{ name: 'databases', bytes: 1024 }],
        },
      }),
      removeUsage: async ({ area, names }) => (names.forEach((n) => st.removed.push([area, n])), { freed: 1, kept: [] }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openStorage(app);
  const page = app.locator('.set-page[data-page="storage"]');
  await expect(app.locator('#stg-total')).toContainText('30 GB');
  await expect(app.locator('#stg-total')).toContainText('12 GB free');
  const linux = page.locator('.storage-group', { hasText: '🐧 Linux, Claude Code' });
  await expect(linux.locator('summary')).toContainText('4.7 GB');
  await expect(linux).toContainText('Claude Code · a deleted chat');
  await expect(linux).toContainText('Claude Code · /root/proj');
  // the system itself has no box: it goes only with "Remove Linux entirely"
  await expect(linux.locator('.storage-row', { hasText: 'The Linux system' }).locator('input')).toHaveCount(0);
  const others = page.locator('.storage-group', { hasText: 'left part of the way' });
  await expect(others).toContainText('half.gguf – a download left part of the way');
  await expect(others).toContainText('mystery-model.gguf');
  // tick: a session of a deleted chat, the half download, a cache, the folder of a deleted chat
  await linux.locator('.storage-row', { hasText: 'a deleted chat' }).locator('input').check();
  await others.locator('.storage-row', { hasText: 'half.gguf' }).locator('input').check();
  const caches = page.locator('.storage-group', { hasText: 'Caches' });
  await caches.locator('summary').click();
  await caches.locator('.storage-row', { hasText: 'anima-cache' }).locator('input').check();
  await page.locator('.storage-row', { hasText: 'deleted chat (oldchat)' }).locator('input').check();
  await expect(app.locator('#stg-sel')).toContainText('4 selected');
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(app.locator('#stg-bar')).toBeHidden();
  const removed = await app.evaluate(() => globalThis.__stg.removed);
  expect(removed).toEqual(expect.arrayContaining([['claude', '-chats-gone123'], ['models', 'half.gguf'], ['cache', 'anima-cache'], ['chatWork', 'oldchat']]));
  await expect(linux).not.toContainText('a deleted chat');
  // not measured again: what went comes off the page (2 + 0.9 + 0.6 + 0.2 GB)
  expect(await app.evaluate(() => globalThis.__stg.measured)).toBe(1);
  await expect(app.locator('#stg-total')).toContainText('26 GB');
  await expect(app.locator('#stg-total')).toContainText('16 GB free');
  await expect(linux.locator('summary')).toContainText('3.8 GB');
  await expect(linux.locator('.storage-row', { hasText: 'own folder' })).toContainText('614.4 MB');
  await expect(others).not.toContainText('half.gguf');
  await expect(others.locator('summary')).toContainText('7.0 GB');
  await expect(caches.locator('summary')).toContainText('0 B');
  await expect(caches).toContainText('Nothing here.');
  expect(await app.evaluate(() => globalThis.__stg.measured)).toBe(1);
  // "Measure again" does
  await app.click('#stg-refresh');
  await expect.poll(() => app.evaluate(() => globalThis.__stg.measured)).toBe(2);
  await expect(page.locator('.storage-group', { hasText: 'Caches' })).toContainText('Nothing here.');
});

// decision 516: picked things moved out to a folder (an SD card's), and a deleted chat's Claude Code folder going with it
test('moving picked things to a folder, and a deleted chat takes its Claude Code folder', async ({ app }) => {
  await app.addInitScript(() => {
    const GB = 1024 ** 3;
    const st = (globalThis.__stg = { removed: [], copied: [], written: [] });
    const gone = (n) => st.removed.some((r) => r[1] === n);
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      remove: async ({ name }) => (st.removed.push(['models', name]), {}),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({
        total: 20 * GB,
        free: 5 * GB,
        linux: { installed: true, system: 2 * GB, home: 0, claude: 1 * GB, other: 0 },
        areas: {
          models: [{ name: 'big-model.gguf', bytes: 6 * GB }, { name: 'stuck.gguf', bytes: 1 * GB }, { name: 'half.gguf.part', bytes: 1 * GB }].filter((x) => !gone(x.name)),
          cache: [],
          claude: [{ name: '-chats-old1', bytes: 0.3 * GB }, { name: '-chats-old2', bytes: 0.2 * GB }, { name: '-root-keep', bytes: 0.1 * GB }].filter((x) => !gone(x.name)),
          chatFolders: [],
          other: [],
        },
      }),
      removeUsage: async ({ area, names }) => (names.forEach((n) => st.removed.push([area, n])), { freed: 1, kept: [] }),
      // the SD card is full for stuck.gguf
      copyOut: async ({ area, names, uri, into }) => {
        st.copied.push({ area, names, uri, into });
        return names.includes('stuck.gguf') ? { copied: [], failed: [{ name: 'stuck.gguf', error: 'No space left' }] } : { copied: names, failed: [] };
      },
    };
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://sdcard/tree/Backup', name: 'Backup' }),
      write: async ({ uri, path, base64, append, size }) => (st.written.push({ uri, path, text: atob(base64), append: !!append, size }), { name: path.split('/').pop() }),
      remove: async () => ({}),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await send(app, 'A message worth keeping');
  await expect(app.locator('.msg.assistant .msg-actions').last()).toBeVisible();
  await send(app, 'Another chat? no, the same one');
  await expect(app.locator('.msg.assistant .msg-actions').last()).toBeVisible();
  const chatId = await app.evaluate(() => document.querySelector('.conv-item.active, .chat-item.active')?.dataset.id || null);

  await openStorage(app);
  const page = app.locator('.set-page[data-page="storage"]');
  const linux = page.locator('.storage-group', { hasText: '🐧 Linux, Claude Code' });
  // the sessions left from chats deleted before, ticked in one go
  await linux.locator('button', { hasText: 'Tick the 2 left from deleted chats' }).click();
  await expect(app.locator('#stg-sel')).toContainText('2 selected');
  await expect(app.locator('#stg-move')).toBeVisible();
  const others = page.locator('.storage-group', { hasText: 'left part of the way' });
  await others.locator('.storage-row', { hasText: 'big-model.gguf' }).locator('input').check();
  await others.locator('.storage-row', { hasText: 'stuck.gguf' }).locator('input').check();
  await others.locator('.storage-row', { hasText: 'half.gguf' }).locator('input').check(); // can only be deleted
  const chats = page.locator('.storage-group', { hasText: 'Chats (1)' });
  await chats.locator('summary').click();
  await chats.locator('.storage-row').first().locator('input').check();
  await expect(app.locator('#stg-sel')).toContainText('6 selected');
  let asked = '';
  app.once('dialog', (d) => ((asked = d.message()), d.accept()));
  await app.click('#stg-move');
  await expect(app.locator('#stg-sel')).toContainText('2 selected'); // stuck.gguf (failed) and the half download stay
  expect(asked).toContain('half.gguf');
  expect(asked).toContain('can only be deleted');
  const st = await app.evaluate(() => globalThis.__stg);
  // copied first, into Chronicle/… in the picked folder, and only then deleted here
  expect(st.copied).toEqual(expect.arrayContaining([
    { area: 'claude', names: ['-chats-old1'], uri: 'content://sdcard/tree/Backup', into: 'Chronicle/Claude Code sessions' },
    { area: 'models', names: ['big-model.gguf'], uri: 'content://sdcard/tree/Backup', into: 'Chronicle/Models' },
  ]));
  expect(st.removed).toEqual(expect.arrayContaining([['claude', '-chats-old1'], ['claude', '-chats-old2'], ['models', 'big-model.gguf']]));
  expect(st.removed.some((r) => r[1] === 'stuck.gguf' || r[1] === 'half.gguf')).toBe(false);
  // the chat, as a Chronicle file that imports back
  const file = st.written.find((w) => /^Chronicle\/Chats\/.+\.chronicle\.json$/.test(w.path));
  expect(file).toBeTruthy();
  expect(file.text).toContain('A message worth keeping');
  expect(file.size).toBe(file.text.length); // half of it, when the app is closed, is known for half
  await expect(page.locator('summary', { hasText: 'Chats (0)' })).toHaveCount(1); // (the open chat is gone: Settings may be shut by now)
  // the chat's own Claude Code folder went with it
  const id = chatId || (await app.evaluate(() => null));
  if (id) expect(st.removed).toContainEqual(['claude', `-chats-${id.replace(/[^a-zA-Z0-9]/g, '-')}`]);
  expect(st.removed.filter((r) => r[0] === 'claude' && r[1].startsWith('-chats-') && !/^-chats-old/.test(r[1])).length).toBe(1);
  await expect(linux).not.toContainText('a deleted chat');
  await expect(linux).toContainText('/root/keep');
});

// decision 559: a chat that works in another workspace keeps its own files; Move copied the other workspace's and deleted
// the chat's own, and a workspace in use was offered as "left from deleted chats"
test.describe('chats that work in a workspace of your own', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('Move copies the files it deletes, a workspace in use is not left over, and Delete all chats keeps it', async ({ app }) => {
    await app.addInitScript(() => {
      const st = (globalThis.__stg = { removed: [], written: [] });
      globalThis.__ocmModelStore = {
        list: async () => ({ models: [] }),
        temp: async () => ({ bytes: 0, items: [] }),
        device: async () => ({}),
        addListener: async () => ({ remove() {} }),
        usage: async () => {
          const ws = globalThis.__wsId;
          return { total: 1e6, free: 1e6, linux: { installed: true, system: 1e5, home: 0, claude: 1e5, other: 0 }, areas: { models: [], cache: [], other: [], claude: [{ name: `-chats-${ws}`, bytes: 5e4 }, { name: '-chats-gone1', bytes: 4e4 }], chatFolders: [{ side: 'work', name: ws, bytes: 3e4 }, { side: 'work', name: 'gone1', bytes: 2e4 }] } };
        },
        removeUsage: async ({ area, names }) => (names.forEach((n) => st.removed.push([area, n])), { freed: 1, kept: [] }),
      };
      globalThis.__ocmPhoneFolder = {
        pick: async () => ({ uri: 'content://sdcard/tree/Backup', name: 'Backup' }),
        write: async ({ path, base64 }) => (st.written.push({ path, text: atob(base64) }), { name: path.split('/').pop() }),
        remove: async () => ({}),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await send(app, 'SLOWTOOL write me a file');
    await expect(app.locator('#files-btn')).toContainText('📁 1');
    await app.click('#files-btn');
    await app.click('#ws-where-change');
    await app.locator('#choose-list .menu-item', { hasText: 'New workspace…' }).click();
    await app.fill('#text-input', 'Website');
    await app.click('#text-ok');
    await expect(app.locator('#ws-where-name')).toHaveText('“Website”');
    await app.click('#files-sheet [data-close]');
    const settings = () => app.evaluate(() => new Promise((r) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (e) => r(e.target.result));
    }));
    const id = (await settings()).workspaces[0].id;
    await app.evaluate((x) => (globalThis.__wsId = x), id);

    await openStorage(app);
    const page = app.locator('.set-page[data-page="storage"]');
    const linux = page.locator('.storage-group', { hasText: '🐧 Linux, Claude Code' });
    await linux.locator('summary').click();
    await expect(linux).toContainText('Claude Code · workspace “Website”');
    await expect(linux.locator('button', { hasText: 'Tick the 1 left from deleted chats' })).toBeVisible();
    const left = page.locator('.storage-group', { hasText: 'Chat folders left from deleted chats' });
    await expect(left.locator('.storage-row')).toHaveCount(1);
    await expect(left).toContainText('gone1');

    // Move the chat's own files: they are what is copied (the workspace it works in now is empty)
    const files = page.locator('.storage-group', { hasText: 'Chat files (1 chat)' });
    await files.locator('summary').click();
    await files.locator('.storage-row input').check();
    app.once('dialog', (d) => d.accept());
    await app.click('#stg-move');
    await expect(page.locator('summary', { hasText: 'Chat files (0 chats)' })).toBeVisible();
    const written = await app.evaluate(() => globalThis.__stg.written);
    expect(written.map((x) => x.path)).toEqual([expect.stringMatching(/^Chronicle\/Chat files\/.*\/slow\.txt$/)]);
    expect(written[0].text).toContain('line 59 of a slowly written file');

    // Delete all chats: the workspace you made stays, with its files, and the question says so
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.click('#menu-btn');
    await app.locator('#conv-list .conv-item').first().locator('.conv-more').click();
    await app.click('#cm-new-here');
    await send(app, 'SLOWTOOL in the workspace');
    await expect(app.locator('#files-btn')).toContainText('📁 1');
    await app.waitForTimeout(600); // the workspace's save
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
    let asked = '';
    app.once('dialog', (d) => ((asked = d.message()), d.accept()));
    await app.click('#clear-all');
    await expect(app.locator('#settings-sheet')).not.toHaveClass(/open/);
    expect(asked).toContain('The workspace you made by name stays, with its files.');
    const ids = await app.evaluate(() => new Promise((r) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => (q.result.transaction('workspaces').objectStore('workspaces').getAllKeys().onsuccess = (e) => r(e.target.result));
    }));
    expect(ids).toContain(id);
  });
});

// it said "Deleted" while the phone's side went on downloading into a file that was gone
test('a model still being downloaded stays, and why is said', async ({ app }) => {
  const DIT = IMAGE_MODELS.find((x) => x.files); // a model of several files: its folder has a row while they come in
  await app.addInitScript((dit) => {
    const GB = 1024 ** 3;
    const st = (globalThis.__stg = { removed: [] });
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      // as ModelStorePlugin.remove does
      remove: async ({ name }) => {
        if (name === 'run.gguf' || name === dit) throw new Error('it is still being downloaded');
        st.removed.push(name);
      },
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({
        total: 30 * GB,
        free: 12 * GB,
        linux: { installed: false },
        areas: { models: [{ name: 'run.gguf.part', bytes: GB }, { name: 'half.gguf.part', bytes: GB }, { name: dit, bytes: GB, folder: true }], cache: [], other: [], claude: [], chatFolders: [] },
      }),
    };
  }, DIT.file || DIT.id);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openStorage(app);
  const line = (text) => app.locator('.set-page[data-page="storage"] .storage-row', { hasText: text });
  await expect(line('run.gguf')).toBeVisible();
  await app.evaluate(() => document.querySelectorAll('.set-page[data-page="storage"] .storage-group').forEach((x) => (x.open = true)));
  for (const n of ['run.gguf', 'half.gguf', DIT.name]) await line(n).locator('input').check();
  app.on('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(app.locator('body')).toContainText('Deleted 1 of 3');
  await expect(app.locator('body')).toContainText('it is still being downloaded');
  await expect(line('half.gguf')).toHaveCount(0);
  await expect(line('run.gguf')).toBeVisible();
  await expect(line(DIT.name)).toBeVisible();
  expect(await app.evaluate(() => globalThis.__stg.removed)).toEqual(['half.gguf']);
});

// decision 625: Antigravity and Codex were counted in "Your files in Linux's home folder"
test('Antigravity and Codex: their folders and saved chats, deleted by their own commands', async ({ app }) => {
  const id = (n) => `0199a213-81a0-7b6c-9a55-3c1d5e7f9a0${n}`;
  await app.addInitScript((ids) => {
    const MB = 1024 ** 2;
    const st = (globalThis.__stg = { cmds: [], fail: true });
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        const head = cmd.split('\n')[0];
        if (!/^# ocm-(agy|codex) (chats|clean|delete)/.test(head)) return { output: '', exit: 0 };
        st.cmds.push(cmd);
        // its list: the chat's helper (…03) is not a chat of its own
        if (head.endsWith('chats')) return { output: `ID  SIZE  MODIFIED  STATUS  TITLE\n${ids[1]}  9 MB  1d  idle  a job\n@@EXIT 0\n`, exit: 0 };
        if (head.startsWith('# ocm-codex') && st.fail) return { output: 'Error: session is open somewhere else\n@@EXIT 1\n', exit: 0 };
        return { output: 'Deleted\n@@EXIT 0\n', exit: 0 };
      },
    };
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({
        total: 900 * MB,
        free: 900 * MB,
        linux: { installed: true, system: 100 * MB, home: 5 * MB, claude: 0, antigravity: 300 * MB, codex: 60 * MB, other: 0 },
        areas: { models: [], cache: [], other: [], claude: [], chatFolders: [], antigravity: [{ name: ids[1], bytes: 9 * MB }, { name: ids[2], bytes: 1 * MB }], codex: [{ name: ids[3], bytes: 20 * MB }] },
      }),
      removeUsage: async () => ({ freed: 1, kept: [] }),
    };
  }, [0, 1, 2, 3].map(id));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openStorage(app);
  const linux = app.locator('.storage-group', { hasText: '🐧 Linux, Claude Code, Antigravity, Codex' });
  await expect(linux.locator('summary')).toContainText('465.0 MB');
  await linux.locator('summary').click();
  const line = (text) => linux.locator('.storage-row', { hasText: text });
  await expect(line('Antigravity’s own folder (~/.gemini)')).toContainText('300.0 MB');
  await expect(line('Codex’s own folder (~/.codex)')).toContainText('60.0 MB');
  await line('Antigravity · 2 saved chats no chat here uses').locator('input').check();
  await line('Codex · 1 saved chat no chat here uses').locator('input').check();
  app.on('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  // Codex said no: its row stays, with its reason; Antigravity's went, off its folder's size too
  await expect(app.locator('body')).toContainText('Codex did not delete them: Error: session is open somewhere else');
  await expect(line('Antigravity · 2 saved chats')).toHaveCount(0);
  await expect(line('Antigravity’s own folder')).toContainText('290.0 MB');
  await expect(line('Codex · 1 saved chat')).toHaveCount(1);
  const cmds = await app.evaluate(() => globalThis.__stg.cmds);
  const clean = cmds.find((c) => c.startsWith('# ocm-agy clean'));
  expect(clean).toContain(`conversations clean --yes ${id(1)} 2>&1`); // only what it lists as a chat
  expect(cmds.find((c) => c.startsWith('# ocm-codex delete'))).toContain(`for i in ${id(3)}; do timeout 30 codex delete --force "$i"`);
});
