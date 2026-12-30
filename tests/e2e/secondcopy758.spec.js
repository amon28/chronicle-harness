import { test, expect, send, closeSheets } from './helpers.js';

// Decision 758: a second copy of the chats beside the database, which Chromium deletes by itself on a nearly full phone. The files are played
// by a list in the test, with the rules of CopyFiles.java; the page's part is the real one.
test.use({ appSettings: { apiKey: 'good-key-758' } });

/** The phone: its files outlive the page. full: no chat can be stored or copied. */
async function phone(app) {
  const p = { files: new Map(), puts: 0, says: [], accept: false, installed: 100, deaf: null, broken: 0 };
  await app.exposeFunction('__copy758', (op, m) => {
    if (op === 'list' && p.broken-- > 0) throw new Error('no answer');
    if (op === 'get' && p.deaf?.(m.name)) throw new Error('not now');
    if (op === 'list') return { files: [...p.files].map(([name, d]) => ({ name, size: Buffer.from(d, 'base64').length })), free: 9e10, total: 1e11, installed: p.installed };
    if (op === 'get') return { data: p.files.get(m.name) };
    if (op === 'put') {
      p.puts++;
      p.files.set(m.name, m.data);
      const key = m.name.slice(0, m.name.lastIndexOf('.') + 1);
      for (const n of [...p.files.keys()]) if (n.startsWith(key) && n !== m.name) p.files.delete(n);
    }
    if (op === 'remove') for (const n of [...p.files.keys()]) if ((m.names || []).includes(n) || (m.keys || []).some((k) => k === n.slice(0, n.lastIndexOf('.')) || k === n.slice(0, n.indexOf('.')))) p.files.delete(n);
    return { free: 9e10, total: 1e11 };
  });
  await app.addInitScript(() => {
    if (window !== top) return;
    globalThis.__ocmCopySoon = 0;
    globalThis.__ocmSecondCopy = Object.fromEntries(['list', 'get', 'put', 'remove'].map((op) => [op, (m) => globalThis.__copy758(op, m)]));
    globalThis.__ocmModelStore = { free: async () => ({ freeBytes: Number(localStorage.getItem('free758')) || 9e10 }) };
  });
  app.on('dialog', (d) => (p.says.push(d.message()), p.accept ? d.accept() : d.dismiss()));
  await start(app);
  return p;
}
const start = async (app) => {
  await app.goto('/');
  await app.waitForSelector('body[data-ready="1"]');
};
/** What Chromium does: all of the database goes, the page's localStorage stays. (Emptied, not deleted: the page before is still held back by the browser, and with it the database) */
async function lose(app) {
  await app.route('**/empty758.html', (r) => r.fulfill({ contentType: 'text/html', body: 'nothing' }));
  await app.goto('/empty758.html');
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const d = e.target.result, t = d.transaction([...d.objectStoreNames], 'readwrite');
    for (const n of d.objectStoreNames) t.objectStore(n).clear();
    t.oncomplete = () => (d.close(), res());
  })));
}
const chats = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
const kv = (app, key) => app.evaluate((k) => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get(k).onsuccess = (x) => (e.target.result.close(), res(x.target.result))))), key);
const inFiles = (p, kind) => [...p.files.keys()].filter((n) => n.startsWith(kind + '.')).length;
const settled = (app, p) => expect.poll(async () => { const n = p.puts; await app.waitForTimeout(600); return p.puts === n; }).toBe(true);
const newChat = (app) => app.evaluate(() => document.querySelector('#drawer-new').click());

test('the database is deleted: chats, settings and the pictures of characters are back at the next start, and at the one after a second loss', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'The lighthouse at Cape Alma');
  await newChat(app);
  await send(app, 'A second chat about ferns');
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => { const t = e.target.result.transaction('kv', 'readwrite'); t.objectStore('kv').put('data:image/png;base64,AAAA', 'art:face'); t.oncomplete = () => (e.target.result.close(), res()); }))); // (as an earlier version left it: without a mark)
  await start(app);
  await expect.poll(() => [inFiles(p, 'c'), inFiles(p, 'a'), inFiles(p, 's')]).toEqual([2, 1, 1]);
  await settled(app, p);
  const before = await chats(app);
  for (let i = 0; i < 2; i++) {
    await lose(app);
    const puts = p.puts;
    p.says = [];
    await start(app);
    await expect.poll(() => p.says.length).toBeGreaterThan(0);
    expect(p.says[0]).toContain('Back from the app’s own second copy: all 2 chats, your settings and your characters.');
    expect(p.says[0]).toContain('Most pictures and files in the chats are not in that copy');
    expect(await chats(app)).toEqual(before);
    expect(await kv(app, 'art:face')).toBe('data:image/png;base64,AAAA');
    await settled(app, p);
    expect(p.puts - puts).toBeLessThanOrEqual(2); // the settings; not the chats once more
  }
  await start(app);
  await app.waitForTimeout(800);
  expect(p.says).toHaveLength(1); // told once
  await expect(app.locator('body')).not.toContainText('Bringing your chats back');
});

test('what you deleted does not come back, and no temporary chat and no key is in the copy', async ({ app }) => {
  const p = await phone(app);
  for (const t of ['Keep this one', 'Throw this one away']) {
    await newChat(app);
    await send(app, t);
  }
  await expect.poll(() => inFiles(p, 'c')).toBe(2);
  await app.click('#chat-more-btn');
  p.accept = true;
  await app.evaluate(() => document.querySelector('#cm-delete').click());
  await expect.poll(() => inFiles(p, 'c')).toBe(1);
  await app.evaluate(() => document.querySelector('#drawer-temp').click());
  await send(app, 'Nobody keeps this');
  await settled(app, p);
  const texts = await app.evaluate(async (l) => Promise.all(l.map(async (b) => new Response(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text())), [...p.files.values()]);
  expect(texts.join('')).toContain('Keep this one');
  expect(texts.join('')).not.toContain('Throw this one away');
  expect(texts.join('')).not.toContain('Nobody keeps this');
  expect(texts.join('')).not.toContain('good-key-758'); // (no Keystore here: the key stands in the database, and in no second place)
  await lose(app);
  await start(app);
  await expect.poll(async () => (await chats(app)).length).toBe(1);
  // all of them
  await app.evaluate(() => document.querySelector('#clear-all').click());
  await expect.poll(() => inFiles(p, 'c')).toBe(0);
  await settled(app, p);
  await lose(app);
  await start(app);
  await app.waitForTimeout(1500);
  expect(await chats(app)).toEqual([]);
  expect(inFiles(p, 's')).toBe(1);
});

test('closed before the copy knew of a change or of a deletion: the next start sees to both', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'The first words');
  await expect.poll(() => inFiles(p, 'c')).toBe(1);
  await settled(app, p);
  // from here on nothing reaches the files, as in the moments before a kill
  await app.evaluate(() => (globalThis.__ocmSecondCopy = { ...globalThis.__ocmSecondCopy, put: () => new Promise(() => {}), remove: () => new Promise(() => {}) }));
  await send(app, 'Words the copy has not');
  await newChat(app);
  await send(app, 'A chat the copy has not');
  const old = [...p.files.keys()].find((n) => n.startsWith('c.'));
  await start(app);
  await expect.poll(() => inFiles(p, 'c')).toBe(2);
  expect(p.files.has(old)).toBe(false);
  await settled(app, p);
  await app.evaluate(() => (globalThis.__ocmSecondCopy = { ...globalThis.__ocmSecondCopy, remove: () => new Promise(() => {}) }));
  p.accept = true;
  await app.evaluate(() => document.querySelector('#clear-all').click());
  await expect.poll(async () => (await chats(app)).length).toBe(0);
  expect(inFiles(p, 'c')).toBe(2);
  await start(app);
  await expect.poll(() => inFiles(p, 'c')).toBe(0);
  expect(await chats(app)).toEqual([]);
});

test('a damaged file costs only itself, and it is said', async ({ app }) => {
  const p = await phone(app);
  for (const t of ['Chat one', 'Chat two', 'Chat three']) {
    await newChat(app);
    await send(app, t);
  }
  await expect.poll(() => inFiles(p, 'c')).toBe(3);
  await settled(app, p);
  const [name] = [...p.files.keys()].filter((n) => n.startsWith('c.'));
  const b = Buffer.from(p.files.get(name), 'base64');
  b[b.length >> 1] ^= 255;
  p.files.set(name, b.toString('base64'));
  await lose(app);
  await start(app);
  await expect.poll(() => p.says.length).toBeGreaterThan(0);
  expect(p.says[0]).toContain('copy: 2 of the 3 chats, your settings');
  expect(p.says[0]).toContain('1 chat could not be read');
  expect(await chats(app)).toHaveLength(2);
});

test('the phone is still too full: the chats stay in the copy over a second start and a second loss, and come once there is room', async ({ app }) => {
  test.setTimeout(150_000); // (it looks again every minute)
  const p = await phone(app);
  await send(app, 'Words for a full phone');
  await expect.poll(() => inFiles(p, 'c')).toBe(1);
  await settled(app, p);
  await app.evaluate(() => localStorage.setItem('free758', String(30 * 1048576)));
  for (let i = 0; i < 2; i++) {
    await lose(app);
    p.says = [];
    await start(app);
    await expect.poll(() => p.says.length).toBeGreaterThan(0);
    expect(p.says[0]).toContain('too full for 1 chat: kept in the copy');
    expect(await chats(app)).toEqual([]);
    await start(app);
    await app.waitForTimeout(1000);
    expect(inFiles(p, 'c')).toBe(1);
  }
  await app.evaluate(() => localStorage.setItem('free758', String(9e10)));
  await expect.poll(async () => (await chats(app)).length, { timeout: 90_000 }).toBe(1);
  await expect(app.locator('.toast')).toContainText('1 chat came back');
  await closeSheets(app);
});

test('closed while the chats come back, with the settings there already: the next start brings the rest and says it once', async ({ app }) => {
  const p = await phone(app);
  for (const t of ['Chat one', 'Chat two', 'Chat three']) {
    await newChat(app);
    await send(app, t);
  }
  await expect.poll(() => inFiles(p, 'c')).toBe(3);
  await settled(app, p);
  // two chats are gone, the settings are not, and what the app noted when it began to bring them back is there
  await app.route('**/empty758.html', (r) => r.fulfill({ contentType: 'text/html', body: 'nothing' }));
  await app.goto('/empty758.html');
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const d = e.target.result, t = d.transaction(['conversations', 'messages', 'kv'], 'readwrite'), q = t.objectStore('conversations').getAllKeys();
    q.onsuccess = () => {
      for (const id of q.result.slice(1)) for (const n of ['conversations', 'messages']) t.objectStore(n).delete(id);
      for (const id of q.result) t.objectStore('kv').delete('cp:chat:' + id);
      t.objectStore('kv').put({ of: 2, chats: 0, bad: 0, waiting: [], settings: true }, 'copynews');
    };
    t.oncomplete = () => (d.close(), res());
  })));
  p.says = [];
  await start(app);
  await expect.poll(() => p.says.length).toBeGreaterThan(0);
  expect(await chats(app)).toHaveLength(3);
  expect(p.says[0]).toContain('copy: all 3 chats, your settings');
  await app.waitForTimeout(2500);
  await start(app);
  await app.waitForTimeout(2500);
  expect(p.says).toHaveLength(1);
});

// ---------- the review ----------
const words = (app, p) => app.evaluate(async (l) => Promise.all(l.map(async (b) => new Response(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text())), [...p.files.values()]);
/** Into the database behind the app's back, from an empty page: [store, value, key?] (value undefined: deleted). */
const into = async (app, list) => {
  await app.route('**/empty758.html', (r) => r.fulfill({ contentType: 'text/html', body: 'nothing' }));
  await app.goto('/empty758.html');
  await app.evaluate((list) => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const d = e.target.result, t = d.transaction([...d.objectStoreNames], 'readwrite');
    for (const [store, value, key] of list) value === undefined || value === null ? t.objectStore(store).delete(key) : t.objectStore(store).put(value.bytes ? { ...value, data: new TextEncoder().encode(value.bytes) } : value, key ?? undefined);
    t.oncomplete = () => (d.close(), res());
  })), list);
};
test('review: an earlier version in between deleted a chat (no mark), then this one again: the chat stays deleted, also after a loss', async ({ app }) => {
  const p = await phone(app);
  for (const t of ['Keep this one', 'Throw this one away']) {
    await newChat(app);
    await send(app, t);
  }
  await expect.poll(() => inFiles(p, 'c')).toBe(2);
  await settled(app, p);
  await start(app);
  await app.waitForTimeout(800);
  const { id } = (await chats(app)).find((c) => c.title.startsWith('Throw'));
  await into(app, [['conversations', null, id], ['messages', null, id]]);
  p.installed = 200;
  await start(app);
  await expect.poll(() => inFiles(p, 'c')).toBe(1);
  await settled(app, p);
  expect(p.says).toEqual([]);
  await lose(app);
  await start(app);
  await expect.poll(async () => (await chats(app)).map((c) => c.title)).toEqual(['Keep this one']);
});
test('review: no kind of key or secret and nothing of a temporary chat is in the copy, on a phone that cannot lock keys away', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'An ordinary chat');
  await settled(app, p);
  const old = await kv(app, 'settings');
  const X = (n) => `HIDDEN-${n}`;
  const top = Object.fromEntries(['apiKey', 'exaKey', 'ghToken', 'microlinkKey', 'githubToken', 'githubRefresh', 'githubSshKey', 'civitaiKey', 'elevenKey', 'localApiKey'].map((k) => [k, X(k)]));
  await into(app, [['kv', { ...old, ...top,
    providers: [{ id: 'pr', name: 'desk', apiKey: X('provider'), adminKey: X('admin') }],
    mcpServers: [{ id: 'm', name: 'desk', url: 'http://localhost:1/', enabled: false, token: X('mcp'), headers: { 'X-Key': X('header') }, oauth: { access: X('access'), refresh: X('refresh') }, bridgeSecret: X('bridge') }],
    acpAgents: [{ id: 'a', name: 'desk', url: 'ws://localhost:1/', secret: X('acp') }], pcFiles: [{ id: 'f', name: 'desk', url: 'http://localhost:1', secret: X('pc') }],
    automation: [{ id: 'au', name: 'x', token: X('automation') }], agentKeys: [{ id: 'k', name: 'KEY_ONE', value: X('agentkey'), hosts: ['example.com'] }],
    ondevice: { ...old.ondevice, lanUse: { code: X('lan') } }, lorebooks: [{ id: 'l', name: 'of a temporary chat', chatId: 'temp1', entries: [{ id: 'e', keys: [], content: X('temp') }] }] }, 'settings'], ['kv', null, 'cp:settings']]);
  await app.evaluate(() => localStorage.setItem('tempChats', '["temp1"]'));
  const puts = p.puts;
  p.installed = 200;
  await start(app);
  await expect.poll(() => p.puts).toBeGreaterThan(puts);
  await settled(app, p);
  const text = (await words(app, p)).join('');
  expect(text).toContain('KEY_ONE'); // (it is these settings)
  expect([...text.matchAll(/HIDDEN-\w+/g)].map((x) => x[0])).toEqual([]);
});
test('review: chats whose character, folder, lorebook, workspace, checkpoints and pictures are gone come back and open', async ({ app }) => {
  const p = await phone(app);
  const at = Date.now();
  const say = (role, more) => ({ role, content: `Words of ${role}`, at, ...more });
  const pic = `ocmpic:${'ab'.repeat(16)}.png`;
  const list = [
    { id: 'x1', title: 'No character', personaId: 'gone', userPersonaId: 'gone', lorebookIds: ['gone'], folder: 'gone', presetId: 'gone' },
    { id: 'x2', title: 'No group', personaId: 'gone', group: { name: 'Two', members: ['gone', 'gone2'] } },
    { id: 'x3', title: 'No files', workspace: 'gone', checkpoints: ['gone'], personaId: 'general' },
  ].map((c, i) => ({ createdAt: at, updatedAt: at - i, split: 1, ...c }));
  await into(app, list.flatMap((c) => [['conversations', c], ['messages', [say('user', { images: [pic], files: [{ name: 'notes.txt', kind: 'text', text: 'notes', path: 'notes.txt' }] }), say('assistant', { images: [{ url: pic }], checkpoint: 'gone', bookmark: { at, name: 'Here' }, personaId: 'gone', content: `Words of ${c.id} ![x](${pic})` })], c.id]]));
  await start(app);
  await expect.poll(() => inFiles(p, 'c')).toBe(3);
  await settled(app, p);
  await lose(app);
  await start(app);
  await expect.poll(() => p.says.length).toBeGreaterThan(0);
  expect(p.says[0]).toContain('all 3 chats');
  for (const c of list) {
    await app.evaluate((t) => [...document.querySelectorAll('#conv-list .conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-open, button, .title, *').click(), c.title);
    await expect(app.locator('.msg.assistant').last()).toContainText('Words of ' + c.id);
  }
});
test('review: no answer from Android at the start: a moment later the settings come, the app starts again once, and nothing went over them', async ({ app }) => {
  const p = await phone(app);
  await send(app, 'The lighthouse at Cape Alma');
  await expect.poll(() => [inFiles(p, 'c'), inFiles(p, 's')]).toEqual([1, 1]);
  await settled(app, p);
  await start(app);
  await app.waitForTimeout(800);
  const key = (await kv(app, 'settings')).model;
  await lose(app);
  let loads = 0;
  app.on('load', () => loads++);
  p.broken = 2;
  p.says = [];
  await start(app);
  await expect.poll(() => p.says.length, { timeout: 20000 }).toBeGreaterThan(0);
  expect(p.says[0]).toContain('your chat, your settings and your characters');
  expect((await kv(app, 'settings')).model).toBe(key);
  expect(await chats(app)).toHaveLength(1);
  await app.waitForTimeout(3000);
  expect(loads).toBe(2);
  expect(p.says).toHaveLength(1);
  expect(await kv(app, 'settings:new')).toBeUndefined();
});
test.describe('with replies', () => {
  test.use({ appSettings: { apiKey: 'good' } });
  test('review: thrown away while the app runs, with a reply being written and three chats: all are back once it has ended, and it is said', async ({ app }) => {
    const p = await phone(app);
    await start(app);
    for (const t of ['Chat one', 'Chat two', 'Chat three']) {
      await newChat(app);
      await send(app, t);
    }
    await expect.poll(() => inFiles(p, 'c')).toBe(3);
    await settled(app, p);
    await app.fill('#input', 'SLOWCODE please');
    await app.click('#send-btn');
    await app.waitForTimeout(300);
    const cdp = await app.context().newCDPSession(app);
    await cdp.send('Storage.clearDataForOrigin', { origin: new URL(app.url()).origin, storageTypes: 'indexeddb' }); // (closes the page's connection too, as when Chromium does it by itself)
    await expect.poll(() => p.says.length, { timeout: 40000 }).toBeGreaterThan(0);
    const all = await chats(app);
    expect(all.map((c) => c.messages[0].content).sort()).toEqual(['Chat one', 'Chat three', 'Chat two']);
    expect(all.find((c) => c.messages[0].content === 'Chat three').messages.map((m) => m.content)).toEqual(['Chat three', expect.any(String), 'SLOWCODE please', expect.stringContaining('The end.')]);
    await settled(app, p);
    expect(inFiles(p, 'c')).toBe(3);
  });
});
test('review: "not now" to the backup after a loss, and merged by its button later: the files of the chats that came back come too', async ({ app }) => {
  const p = await phone(app);
  await app.addInitScript(() => {
    if (window !== top) return;
    const disk = JSON.parse(localStorage.getItem('__disk') || '{}'), keep = () => localStorage.setItem('__disk', JSON.stringify(disk));
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Backups' }),
      list: async () => ({ entries: Object.keys(disk).map((path) => ({ path, name: path, isDir: false, size: atob(disk[path]).length })) }),
      read: async ({ path }) => ({ base64: disk[path] }),
      write: async ({ path, base64, append }) => ((disk[path] = append && disk[path] ? btoa(atob(disk[path]) + atob(base64)) : base64), keep(), { existed: append }),
      remove: async ({ path }) => (delete disk[path], keep(), {}),
      exists: async ({ path }) => ({ exists: path in disk }),
    };
  });
  await start(app);
  await send(app, 'A chat with a file');
  const [{ id }] = await chats(app);
  await into(app, [['workspaces', { id, split: 1 }], ['wsfiles', { bytes: 'kept words', mtime: 5 }, [id, 'notes.txt']]]);
  await start(app);
  const data = () => app.evaluate(() => (document.querySelector('#open-settings').click(), document.querySelector('.set-item[data-page="data"]').click()));
  await data();
  await app.click('#ab-pick');
  await expect(app.locator('#ab-sync')).toBeVisible();
  await app.click('#ab-now');
  await expect(app.locator('#ab-status')).toContainText('Last backup');
  await settled(app, p);
  await lose(app);
  p.says = [];
  await start(app);
  await expect.poll(() => p.says.length).toBeGreaterThan(0);
  expect(p.says[0]).toContain('Bring back what is in the newest automatic backup');
  p.accept = true;
  await app.waitForTimeout(500);
  await data();
  await app.click('#ab-sync');
  await expect.poll(() => app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('wsfiles').objectStore('wsfiles').getAllKeys().onsuccess = (x) => (e.target.result.close(), res(x.target.result.map((k) => k[1])))))).catch(() => null)), { timeout: 15000 }).toEqual(['notes.txt']);
});
