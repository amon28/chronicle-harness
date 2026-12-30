import { test, expect, send } from './helpers.js';

// Decision 717: storage, Linux and logs gone through again
const page = (app, name) => app.evaluate((n) => (document.querySelector('#open-settings').click(), document.querySelector(`.set-item[data-page="${n}"]`).click()), name);
const again = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
/** The app's folders as Android measures them, and a picked folder that takes what is moved out. */
const phone = () => {
  const st = (globalThis.__stg = { removed: [], written: {} });
  globalThis.__ocmModelStore = {
    list: async () => ({ models: [] }),
    temp: async () => ({ bytes: 0, items: [] }),
    device: async () => ({}),
    addListener: async () => ({ remove() {} }),
    usage: async () => ({ total: 1e6, free: 1e6, linux: { installed: false }, areas: { models: [], claude: [], other: [], cache: [{ name: 'proot', bytes: 5e5 }, { name: 'http', bytes: 4e5 }], chatFolders: [] } }),
    // as ModelStorePlugin.removeUsage: what could not be deleted is in kept
    removeUsage: async ({ names }) => ({ freed: 0, kept: names.filter((n) => n === 'proot') }),
  };
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://sdcard', name: 'Card' }),
    write: async ({ path, base64 }) => {
      const same = Object.keys(st.written).find((p) => p.toLowerCase() === path.toLowerCase()); // an SD card does not tell a from A
      st.written[same || path] = atob(base64);
      return { existed: !!same };
    },
    remove: async () => ({}),
  };
};

test('Move keeps every file of a chat, also when two names look the same on the card', async ({ app }) => {
  await app.addInitScript(phone);
  await send(app, 'A chat with files');
  const long = 'a-very-long-file-name-'.repeat(5);
  const files = { 'a:b.txt': '1', 'a_b.txt': '2', 'Notes.md': '3', 'notes.md': '4', [`${long}one.csv`]: '5', [`${long}two.csv`]: '6', 'git-history.zip': '7' };
  await app.evaluate(async (files) => {
    const db = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
    const [c] = await new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result)));
    await new Promise((res) => {
      const t = db.transaction(['workspaces', 'kv'], 'readwrite');
      t.objectStore('workspaces').put({ id: c.id, files: Object.fromEntries(Object.entries(files).map(([p, x]) => [p, { data: new TextEncoder().encode(x), mtime: Date.now() }])) });
      t.objectStore('kv').put({ git: { HEAD: new TextEncoder().encode('ref: refs/heads/main') } }, 'git:' + c.id);
      t.oncomplete = res;
    });
  }, files);
  await again(app);
  await page(app, 'storage');
  const group = app.locator('.storage-group', { hasText: 'Chat files (1 chat)' });
  await group.locator('summary').click();
  await group.locator('.storage-row input').check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-move');
  await expect(app.locator('.storage-group summary', { hasText: 'Chat files (0 chats)' })).toBeVisible();
  const written = await app.evaluate(() => globalThis.__stg.written);
  expect(Object.values(written)).toEqual(expect.arrayContaining(Object.values(files)));
  const names = Object.keys(written).map((p) => p.split('/').pop());
  expect(names).toEqual(expect.arrayContaining(['a_b.txt', 'a_b (2).txt', 'Notes.md', 'notes (2).md', 'git-history.zip']));
  expect(names.filter((n) => n.startsWith('a-very-long') && n.endsWith('.csv'))).toHaveLength(2);
});

for (const when of ['already', 'meanwhile'])
  test(`a chat that is being answered is not moved out without the reply (${when})`, async ({ app }) => {
    await app.addInitScript(phone);
    await app.addInitScript((slow) => {
      if (!slow || window !== top) return;
      const write = globalThis.__ocmPhoneFolder.write;
      globalThis.__ocmPhoneFolder.write = async (o) => (/\.json$/.test(o.path) && (await new Promise((r) => (globalThis.__goOn = r))), write(o));
    }, when === 'meanwhile');
    await again(app);
    await send(app, 'A message worth keeping');
    let answer;
    await app.route('**/chat/completions', (r) => void (answer = r));
    const ask = async () => {
      await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
      await app.fill('#input', 'And now?');
      await app.click('#send-btn');
      await expect.poll(() => !!answer).toBe(true);
    };
    if (when === 'already') await ask();
    await page(app, 'storage');
    const chats = app.locator('.storage-group', { hasText: 'Chats (1)' });
    await chats.locator('summary').click();
    await chats.locator('.storage-row input').first().check();
    app.once('dialog', (d) => d.accept());
    await app.click('#stg-move');
    if (when === 'meanwhile') {
      await expect.poll(() => app.evaluate(() => !!globalThis.__goOn)).toBe(true);
      await ask();
      await app.evaluate(() => globalThis.__goOn());
    }
    await expect(app.locator('body')).toContainText('Moved 0 of 1');
    await answer.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"choices":[{"delta":{"content":"The reply that was on its way."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' });
    await expect(app.locator('#messages')).toContainText('on its way');
    await expect.poll(() => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(JSON.stringify(e.target.result)))))).toContain('on its way');
  });

test('a chat whose messages cannot be read is not moved out as an empty file', async ({ app }) => {
  await app.addInitScript(phone);
  await app.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      if (this.name === 'messages' && sessionStorage.unreadable) throw new DOMException('Internal error reading the record', 'UnknownError');
      return get.call(this, k);
    };
  });
  await again(app);
  await send(app, 'A message worth keeping');
  await app.evaluate(() => (sessionStorage.unreadable = '1'));
  await again(app);
  await page(app, 'storage');
  const chats = app.locator('.storage-group', { hasText: 'Chats (1)' });
  await chats.locator('summary').click();
  await chats.locator('.storage-row input').first().check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-move');
  await expect(app.locator('body')).toContainText('Moved 0 of 1');
  expect(await app.evaluate(() => Object.keys(globalThis.__stg.written))).toEqual([]);
  await app.evaluate(() => delete sessionStorage.unreadable);
  const [chat] = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
  expect(JSON.stringify(chat.messages)).toContain('A message worth keeping');
});

test('Storage says when something could not be deleted', async ({ app }) => {
  await app.addInitScript(phone);
  await again(app);
  await page(app, 'storage');
  const group = app.locator('.storage-group', { hasText: 'Caches' });
  await group.locator('summary').click();
  for (const box of await group.locator('.storage-row input').all()) await box.check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(app.locator('body')).toContainText('Deleted 1 of 2');
  await expect(group.locator('.storage-row', { hasText: 'proot' })).toBeVisible();
  await expect(group.locator('.storage-row', { hasText: 'http' })).toHaveCount(0);
});

test('Export everything leaves no packed home folder behind, when it fails and when the app is closed', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== top) return;
    globalThis.__home = '@@EXIT 2 0\n@@SKIPPED 0\ntar: Wrote only 2048 of 10240 bytes: No space left on device\n';
    const cmds = JSON.parse(sessionStorage.cmds || '[]');
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      exec: async ({ cmd }) => {
        if (/chronicle-move/.test(cmd)) sessionStorage.cmds = JSON.stringify((cmds.push(cmd), cmds));
        if (/@@STARTED/.test(cmd)) return { output: '@@STARTED\n', exitCode: 0 };
        if (/@@OVER/.test(cmd)) return { output: '@@OVER 0\n', exitCode: 0 };
        return { output: /home\.exit/.test(cmd) ? globalThis.__home : '', exitCode: 0 };
      },
      kill: async () => {},
      addListener: async () => ({ remove() {} }),
    };
    globalThis.__ocmPhoneFolder = { exportLinuxFile: async () => ({}), pickIntoLinux: async () => null, addListener: async () => ({ remove() {} }) };
  });
  await again(app);
  const last = () => app.evaluate(() => JSON.parse(sessionStorage.cmds || '[]').at(-1) || '');
  const gone = /rm -rf '\/var\/tmp\/chronicle-move'/;
  app.on('dialog', (d) => d.accept());
  await page(app, 'data');
  await app.click('#move-export');
  await expect(app.locator('#move-status')).toContainText('packing Linux /root failed', { timeout: 20000 });
  await expect.poll(last).toMatch(gone);
  // once more, and closed while it packs
  await app.evaluate(() => (globalThis.__home = '@@RUN 4096\n'));
  await app.click('#move-export');
  await expect(app.locator('#move-status')).toContainText('Packing the Linux home folder… 4.0 KB', { timeout: 20000 });
  await again(app);
  await expect.poll(last, { timeout: 15000 }).toMatch(gone);
  await expect(app.locator('body')).toContainText('What was left of it is deleted');
});

// the tar runs on in Linux when only the page starts anew: it was killed there, with half of /root replaced
for (const [how, exit, says] of [['gets to its end', '0', 'is restored'], ['is cut off', '', 'half replaced']])
  test(`importing the Linux home runs on when the page starts anew, and ${how}`, async ({ app }) => {
    await app.addInitScript(() => {
      if (window !== top) return;
      const add = (cmd) => (sessionStorage.cmds = JSON.stringify([...JSON.parse(sessionStorage.cmds || '[]'), cmd]));
      let asked = 0;
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        exec: async ({ cmd }) => {
          if (/chronicle-move/.test(cmd)) add(cmd);
          if (/@@STARTED/.test(cmd)) return { output: '@@STARTED\n', exitCode: 0 };
          const over = sessionStorage.over;
          if (/@@OVER/.test(cmd)) return { output: over == null ? '@@RUN\n' : `@@OVER ${over}\n`, exitCode: 0 };
          if (/home\.exit/.test(cmd) && ++asked === 1) throw new Error('the shell was restarted');
          return { output: /home\.exit/.test(cmd) ? '@@RUN 4096\n' : '', exitCode: 0 };
        },
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
      globalThis.__ocmPhoneFolder = { exportLinuxFile: async () => ({}), pickIntoLinux: async () => ({ bytes: 4096 }), addListener: async () => ({ remove() {} }) };
    });
    await again(app);
    const cleaned = () => app.evaluate(() => JSON.parse(sessionStorage.cmds || '[]').filter((c) => /rm -rf '\/var\/tmp\/chronicle-move'/.test(c)).length);
    app.on('dialog', (d) => d.accept());
    await page(app, 'data');
    await app.click('#move-linux-import');
    // one question that failed does not end it
    await expect(app.locator('#move-status')).toContainText('Unpacking into /root… 4.0 KB', { timeout: 15000 });
    expect(await cleaned()).toBe(0);
    await again(app);
    await app.waitForTimeout(7000);
    expect(await cleaned()).toBe(0);
    await expect(app.locator('#move-linux-import')).toBeDisabled();
    await app.evaluate((x) => (sessionStorage.over = x), exit);
    await expect(app.locator('#move-status')).toContainText(says, { timeout: 15000 });
    expect(await cleaned()).toBe(1);
    await expect(app.locator('#move-linux-import')).toBeEnabled();
  });

// Chromium throws a damaged database away and begins an empty one: the app only said "No chats yet."
test.describe('the database is found empty', () => {
  const folder = () => {
    if (window !== top) return;
    const b64 = (u8) => btoa(Array.from(u8, (x) => String.fromCharCode(x)).join(''));
    const disk = JSON.parse(localStorage.getItem('__disk') || '{}'); // the folder outlives the app's start
    const keep = () => localStorage.setItem('__disk', JSON.stringify(disk));
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
      list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: atob(disk[path]).length })) }),
      read: async ({ path }) => ({ base64: disk[path] }),
      write: async ({ path, base64, append }) => ((disk[path] = append && disk[path] ? b64(Uint8Array.from(atob(disk[path]) + atob(base64), (c) => c.charCodeAt(0))) : base64), keep(), { existed: append }),
      remove: async ({ path }) => (delete disk[path], keep(), {}),
      exists: async ({ path }) => ({ exists: path in disk }),
    };
  };
  const wiped = async (app) => {
    // as Chromium does it: the database goes while the app is closed, localStorage stays
    await app.goto('/manifest.webmanifest');
    await app.evaluate(() => new Promise((res, rej) => { const r = indexedDB.deleteDatabase('chronicle'); r.onsuccess = res; r.onerror = r.onblocked = rej; }));
    await app.goto('/');
    await app.waitForSelector('body[data-ready="1"]');
  };
  const changeSettings = (app, change) => app.evaluate((change) => new Promise((res) => {
    indexedDB.open('chronicle').onsuccess = (e) => {
      const t = e.target.result.transaction('kv', 'readwrite');
      t.objectStore('kv').get('settings').onsuccess = (x) => {
        const s = x.target.result;
        t.objectStore('kv').put({ ...s, ...change, prefs: { ...s.prefs, ...change.prefs } }, 'settings');
      };
      t.oncomplete = res;
    };
  }), change);
  const mark = (app) => app.evaluate(() => JSON.parse(localStorage.getItem('ocm_hadChats')));
  const setUp = async (app, change) => {
    await app.addInitScript(folder);
    await again(app);
    await send(app, 'A message worth keeping');
    await page(app, 'data');
    await app.click('#ab-pick');
    await expect(app.locator('#ab-folder')).toContainText('Backups');
    if (change) {
      await changeSettings(app, change);
      await again(app);
      await page(app, 'data');
    }
    await app.click('#ab-now');
    await expect(app.locator('#ab-status')).toContainText('Last backup');
    await again(app);
  };
  test('it is said, and the newest automatic backup brings the chats back', async ({ app }) => {
    await setUp(app, { prefs: { compactStyle: 'summary' }, userPersonas: [{ id: 'up_default', name: 'Alex', description: 'A lighthouse keeper' }] });
    const asked = [];
    app.on('dialog', (d) => (asked.push(d.message()), d.accept()));
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBeGreaterThan(1);
    expect(asked[0]).toContain('1 chat');
    expect(asked[0]).toContain('“Backups”');
    expect(asked[0]).toContain('Some API keys');
    expect(asked[1]).toMatch(/Merge “chronicle-backup-.*” \(1 chats/);
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(1, { timeout: 20000 });
    await app.waitForSelector('body[data-ready="1"]');
    const s = await app.evaluate(() => new Promise((r) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => r(x.target.result)))));
    expect(s.autoBackup).toMatchObject({ every: 'weekly', folder: { uri: 'content://fake' } }); // automatic backups go on
    // what a fresh start sets by itself does not win over the backup's
    expect(s.prefs).toMatchObject({ userName: 'Alex', compactStyle: 'summary' });
    expect(s.userPersonas).toEqual([expect.objectContaining({ id: 'up_default', name: 'Alex', description: 'A lighthouse keeper' })]);
    // said once
    await again(app);
    await app.waitForTimeout(4000);
    expect(asked).toHaveLength(2);
  });
  test('closed before what the app still had was saved again (756): it does not say that it was, and the backup’s settings win', async ({ app }) => {
    await setUp(app, { userPersonas: [{ id: 'up_default', name: 'Alex', description: 'A lighthouse keeper' }] });
    const asked = [];
    app.on('dialog', (d) => (asked.push(d.message()), d.accept()));
    await app.evaluate(() => localStorage.setItem('ocm_hadChats', JSON.stringify({ ...JSON.parse(localStorage.getItem('ocm_hadChats')), lost: true, kept: 1 })));
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBeGreaterThan(1);
    expect(asked[0]).not.toContain('could be saved again');
    expect(asked[0]).toContain('1 chat');
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(1, { timeout: 20000 });
    await expect.poll(() => app.evaluate(() => new Promise((r) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => r(x.target.result?.userPersonas?.[0]?.description)))))).toBe('A lighthouse keeper');
  });
  test('with Cancel the good backups stay and can be merged later; nothing is said after Delete all, or on a new phone', async ({ app }) => {
    const asked = [];
    let yes = true;
    app.on('dialog', (d) => (asked.push(d.message()), yes ? d.accept() : d.dismiss()));
    await setUp(app);
    await page(app, 'data');
    await app.click('#clear-all');
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(0);
    asked.length = 0;
    await again(app);
    await app.waitForTimeout(4000);
    expect(asked).toEqual([]);
    yes = false;
    await send(app, 'Another one');
    await again(app);
    await app.waitForTimeout(500);
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBe(1);
    await page(app, 'data');
    await expect(app.locator('#ab-every')).toHaveValue('off'); // no backup of the empty app takes a good one's place
    await expect(app.locator('#ab-sync')).toBeVisible();
    // a new phone, or "Clear data": both are gone
    await app.evaluate(() => localStorage.clear());
    await wiped(app);
    await app.waitForTimeout(4000);
    expect(asked).toHaveLength(1);
  });

  test('yes, but nothing is merged: asked again at the next start, and not once there are chats', async ({ app }) => {
    await setUp(app);
    const asked = [];
    app.on('dialog', (d) => (asked.push(d.message()), /^Merge/.test(d.message()) ? d.dismiss() : d.accept()));
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBe(2);
    await expect(app.locator('body')).toContainText('asks again at its next start', { timeout: 15000 });
    // the backups are not there
    await app.evaluate(() => localStorage.setItem('__disk', '{}'));
    await again(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBe(3);
    expect(asked[2]).toContain('is empty');
    await expect(app.locator('body')).toContainText('No backup found');
    expect(await mark(app)).toMatchObject({ lost: true, n: 1, every: 'weekly' });
    // you went on
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.evaluate(() => new Promise((res) => {
      indexedDB.open('chronicle').onsuccess = (e) => {
        const t = e.target.result.transaction('conversations', 'readwrite');
        t.objectStore('conversations').put({ id: 'new1', title: 'A new one', createdAt: 1, updatedAt: Date.now(), messages: [{ role: 'user', content: 'hi' }] });
        t.oncomplete = res;
      };
    }));
    await again(app);
    await expect(app.locator('body')).toContainText('Automatic backups are off until you turn them on', { timeout: 15000 });
    expect(asked).toHaveLength(3);
    expect((await mark(app))?.lost).toBeFalsy();
  });
  test('automatic backups turned on again before anything was merged: the good backup is still the one offered', async ({ app }) => {
    test.setTimeout(90000);
    await setUp(app, { defaultPersonaId: 'coder' });
    const asked = [];
    let merge = false;
    app.on('dialog', (d) => (asked.push(d.message()), /Merge “/.test(d.message()) && !merge ? d.dismiss() : d.accept()));
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBe(2);
    await page(app, 'data');
    await app.selectOption('#ab-every', 'daily');
    const files = () => app.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('__disk'))).filter((n) => n.endsWith('.zip') || n.endsWith('.json')));
    const good = await files();
    await app.waitForTimeout(20000); // the first look comes some seconds after the start
    expect(await files()).toEqual(good); // none of the empty app by itself
    await app.click('#ab-now'); // by hand it can be made
    await expect.poll(async () => (await files()).length, { timeout: 15000 }).toBe(2);
    merge = true;
    await again(app);
    await expect.poll(() => asked.length, { timeout: 20000 }).toBe(4);
    expect(asked[3]).toContain('(1 chats');
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(1, { timeout: 20000 });
    await app.waitForSelector('body[data-ready="1"]');
    const s = await app.evaluate(() => new Promise((r) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => r(x.target.result)))));
    expect(s.autoBackup.every).toBe('daily'); // what you chose since
    expect(s.defaultPersonaId).toBe('coder');
  });
  test('closed before the chats were read, the app does not note that there are none', async ({ app }) => {
    await app.addInitScript(() => {
      const begin = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (names, ...a) {
        const never = String(names) === 'conversations' && window === top && sessionStorage.slow;
        return never ? { objectStore: () => ({ getAll: () => ({}) }) } : begin.call(this, names, ...a);
      };
    });
    await setUp(app);
    expect((await mark(app)).n).toBe(1);
    await app.evaluate(() => (sessionStorage.slow = '1'));
    await app.reload();
    await app.waitForTimeout(1500);
    expect(await app.evaluate(() => document.body.dataset.ready)).toBeFalsy();
    await app.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect((await mark(app)).n).toBe(1);
  });
  test('the database from before the rename is not copied in again', async ({ app }) => {
    await app.evaluate(async () => {
      const db = await new Promise((res) => {
        const r = indexedDB.open('opencode-mobile', 3);
        r.onupgradeneeded = () => (r.result.createObjectStore('conversations', { keyPath: 'id' }), r.result.createObjectStore('kv'));
        r.onsuccess = () => res(r.result);
      });
      await new Promise((res) => {
        const t = db.transaction(['conversations', 'kv'], 'readwrite');
        t.objectStore('conversations').put({ id: 'ancient', title: 'Ancient', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: 'hi' }] });
        t.objectStore('kv').put({ model: 'glm-5.3', prefs: {} }, 'settings');
        t.oncomplete = res;
      });
      db.close();
      // a phone where it was copied long ago
      const now = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
      await new Promise((res) => {
        const t = now.transaction('kv', 'readwrite');
        t.objectStore('kv').put(1, '__copiedFromOldName');
        t.oncomplete = res;
      });
    });
    await setUp(app);
    const asked = [];
    app.on('dialog', (d) => (asked.push(d.message()), d.dismiss()));
    await wiped(app);
    await expect.poll(() => asked.length, { timeout: 15000 }).toBe(1);
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(0);
  });
});
