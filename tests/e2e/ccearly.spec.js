import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';
import { FakeCC, idle, last, open, saved, send } from './ccfake.js';

// A new Claude Code chat's session is opened while its first message is typed (speed switch cc-session-early), kept
// beside the chat, used by the send that would have opened the same one, and closed in every other case.
const NOVA = { id: 'p_nova', name: 'Nova', avatar: '🌟', color: '#00aaff', description: '', prompt: 'You answer in rhyme.' };
const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', card: { name: 'Mira', description: 'Mira guards the old library. {{addvar::visits::1}}', first_mes: 'We are closed.' } };
test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), NOVA, MIRA] } });
let port = 22160;
const start = async (app, { on = true, rp = false, idleMs = 0, memory = null, pick = 0, cc = new FakeCC(port++) } = {}) => {
  await app.addInitScript(([on, idleMs, memory]) => {
    if (on && location.origin !== 'null') localStorage.setItem('speed:cc-session-early', '1'); // (not in a sandboxed frame)
    if (idleMs) globalThis.__ocmCcIdleMs = idleMs;
    if (memory) globalThis.__ocmPhone = { status: async () => ({ memory }), addListener: async () => ({ remove() {} }), lastExits: async () => ({}) };
  }, [on, idleMs, memory]);
  await open(app, cc, { pick, rp });
  return cc;
};
const key = async (app, text) => {
  await app.focus('#input');
  await app.keyboard.type(text);
};
// the chats' sessions in the order they were opened, as 1, 2, 3 (the app's own hidden one for the usage stays out)
const mine = (cc) => [...cc.sessions].filter(([, s]) => !/\/cc-[a-z]+$/.test(s.cwd));
const asked = (cc) => cc.of('session/new').map((c) => c.params).filter((p) => !/\/cc-[a-z]+$/.test(p.cwd));
const news = (cc) => asked(cc).length;
const nth = (cc, n) => mine(cc)[n - 1]?.[1];
const openNow = (cc) => mine(cc).flatMap(([, s], i) => (s.open ? [i + 1] : []));
const closed = (cc) => cc.of('session/close').map((c) => mine(cc).findIndex(([sid]) => sid === c.params.sessionId) + 1).filter(Boolean);
/** The chats' folders in the app's storage. */
const folders = (app) => app.evaluate(() => new Promise((res) => {
  const q = indexedDB.open('Disc');
  q.onsuccess = () => (q.result.transaction('FileStorage').objectStore('FileStorage').getAllKeys().onsuccess = (e) => res(e.target.result.filter((k) => /\/shell\/work\/[^/]+$/.test(k)).map((k) => k.split('/').pop())));
}));
/** The last reply came from the chats' nth session. */
const from = async (app, cc, n, timeout = 20000) => {
  await expect(last(app)).toContainText(/Echo of <.*> from s\d/, { timeout });
  expect(await last(app).innerText()).toContain(`from ${mine(cc)[n - 1][0]}`);
};
const newChat = (app) => app.evaluate(() => (document.querySelector('#menu-btn').click(), document.querySelector('#drawer-new').click()));

test('the first key opens the session, the message goes into it: one session, told what a send would tell it', async ({ app }) => {
  // the same message without it first: what the send tells session/new
  const cc = await start(app, { on: false });
  await key(app, 'hello');
  await app.waitForTimeout(600);
  expect(news(cc)).toBe(0); // the old way: nothing before Send
  await app.click('#send-btn');
  await from(app, cc, 1);
  await idle(app);
  await app.evaluate(() => localStorage.setItem('speed:cc-session-early', '1'));
  await newChat(app);
  await key(app, 'h');
  await expect.poll(() => news(cc)).toBe(2);
  await key(app, 'ello again');
  await app.waitForTimeout(500);
  expect((await saved(app)).length).toBe(1); // the chat being written is not saved for it
  await app.click('#send-btn');
  await expect(last(app)).toContainText('Echo of <hello again>', { timeout: 20000 });
  await idle(app);
  expect(news(cc)).toBe(2);
  const [a, b] = asked(cc);
  // (each chat has its own folder, named in the prompt too, and its own handle for Chronicle's tools)
  const same = (p) => JSON.parse(JSON.stringify(p).replaceAll(p.cwd, '/chats/ME').replace(/\/mcp\/\w+/g, '/mcp/ME'));
  expect(same(b)).toEqual(same(a));
  const chat = (await saved(app)).find((c) => c.messages[0].content === 'hello again');
  expect(b.cwd).toBe(`/chats/${chat.id}`);
  expect(cc.sessions.get(chat.acp.sessionId).hist).toHaveLength(1);
  // …and the next message goes on in it
  await send(app, cc, 'more');
  expect(news(cc)).toBe(2);
  expect(cc.sessions.get(chat.acp.sessionId).hist).toHaveLength(2);
  expect(closed(cc)).toEqual([]);
  await cc.stop();
});

test('Send while it is still opening waits for that one', async ({ app }) => {
  const cc = await start(app);
  cc.delay['session/new'] = 2500;
  await key(app, 'quick');
  await expect.poll(() => news(cc)).toBe(1);
  await app.click('#send-btn');
  await from(app, cc, 1);
  expect(news(cc)).toBe(1);
  await cc.stop();
});

test('Stop while it is still opening: it is closed when it is there', async ({ app }) => {
  const cc = await start(app);
  cc.delay['session/new'] = 1500;
  await key(app, 'stopped');
  await expect.poll(() => news(cc)).toBe(1);
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
  await app.click('#send-btn');
  await expect.poll(() => closed(cc), { timeout: 10000 }).toEqual([1]);
  expect(cc.prompts).toEqual([]);
  await cc.stop();
});

test('another setup at Send (a persona picked meanwhile): it is closed, and the send opens its own', async ({ app }) => {
  const cc = await start(app);
  await key(app, 'who are you');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  await app.click('#persona-name-btn');
  await app.click('#chat-persona-current button:has-text("Change")');
  await app.check('#chat-persona-all');
  await app.click('#chat-persona-list .persona-item:has-text("Nova")');
  await expect(app.locator('#chat-persona-current .persona-title')).toHaveText('Nova');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#send-btn');
  await from(app, cc, 2);
  expect(closed(cc)).toEqual([1]);
  expect(nth(cc, 2).sp).toContain('You answer in rhyme.');
  await cc.stop();
});

test('instructions put into the folder after it opened: not used', async ({ app }) => {
  const cc = await start(app);
  await key(app, 'x');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  await app.setInputFiles('#file-input', { name: 'CLAUDE.md', mimeType: 'text/markdown', buffer: Buffer.from('Always answer in French.') });
  await app.waitForTimeout(500);
  await app.click('#send-btn');
  await from(app, cc, 2);
  expect(closed(cc)).toEqual([1]);
  await cc.stop();
});

test('unused for a while it is closed; another chat closes it at once; never two', async ({ app }) => {
  const cc = await start(app, { idleMs: 1500 });
  await key(app, 'a');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  await expect.poll(() => openNow(cc), { timeout: 5000 }).toEqual([]);
  await key(app, 'b'); // written on: a new one
  await expect.poll(() => openNow(cc)).toEqual([2]);
  const folder = nth(cc, 2).cwd.split('/').pop();
  expect(await folders(app)).toContain(folder);
  await newChat(app);
  await expect.poll(() => openNow(cc), { timeout: 1000 }).toEqual([]);
  await expect.poll(() => folders(app)).not.toContain(folder); // nothing was sent in it: its empty folder goes too
  await key(app, 'c');
  await expect.poll(() => openNow(cc)).toEqual([3]);
  await app.click('#send-btn');
  await from(app, cc, 3);
  await idle(app);
  expect(news(cc)).toBe(3);
  await cc.stop();
});

test('nothing is opened for a /command, a !command, a chat with messages, or when memory is low', async ({ app }) => {
  const cc = await start(app, { memory: { availBytes: 900e6, totalBytes: 12e9, low: false } });
  await key(app, 'low on memory');
  await app.waitForTimeout(800);
  expect(news(cc)).toBe(0);
  await app.click('#send-btn'); // the message itself goes as before
  await from(app, cc, 1);
  await idle(app);
  await app.evaluate(() => (globalThis.__ocmPhone.status = async () => ({ memory: { availBytes: 5e9, low: false } })));
  await key(app, 'a second message');
  await app.waitForTimeout(500);
  expect(news(cc)).toBe(1);
  await app.fill('#input', '');
  await newChat(app);
  await key(app, '/usa');
  await app.fill('#input', '');
  await key(app, '!ls');
  await app.waitForTimeout(500);
  expect(news(cc)).toBe(1);
  await cc.stop();
});

test('Claude Code restarted, or its process killed, before Send: the message still goes, in a new session', async ({ app }) => {
  const cc = await start(app, { pick: 1 });
  await key(app, 'first');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  cc.crash(mine(cc)[0][0]); // Android killed that one process; the bridge lives
  await app.click('#send-btn');
  await from(app, cc, 2);
  await idle(app);
  expect(nth(cc, 2).model).toBe('sonnet');
  await send(app, cc, 'second'); // and the chat goes on in it
  expect(nth(cc, 2).hist).toHaveLength(2);
  await newChat(app);
  await key(app, 'third');
  await expect.poll(() => news(cc)).toBe(3);
  cc.restart();
  await app.waitForTimeout(500);
  await app.click('#send-btn');
  await expect(last(app)).toContainText('Echo of <third>', { timeout: 40000 });
  await cc.stop();
});

test('a model of another kind picked meanwhile: it is let go', async ({ app }) => {
  const cc = await start(app);
  await key(app, 'to claude?');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  await app.click('#model-btn');
  await app.locator('#model-list .model-item:not(.cc-model) >> nth=0').click();
  await expect.poll(() => openNow(cc), { timeout: 8000 }).toEqual([]);
  await cc.stop();
});

test('a roleplay opens nothing early: its macros must run once', async ({ app }) => {
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: 1, updatedAt: Date.now(), messages: [{ role: 'assistant', greeting: true, content: 'We are closed.', personaId: 'p_mira' }] });
      t.oncomplete = res;
    };
  }));
  const cc = await start(app, { rp: true });
  await key(app, 'Good evening');
  await app.waitForTimeout(800);
  expect(news(cc)).toBe(0);
  await app.click('#send-btn');
  await from(app, cc, 1);
  await cc.stop();
});

test('a temporary chat has one too, and leaving it closes it', async ({ app }) => {
  const cc = await start(app);
  await app.evaluate(() => (document.querySelector('#menu-btn').click(), document.querySelector('#drawer-temp').click()));
  await key(app, 'secret');
  await expect.poll(() => openNow(cc)).toEqual([1]);
  await newChat(app);
  await expect.poll(() => openNow(cc), { timeout: 8000 }).toEqual([]);
  await cc.stop();
});
