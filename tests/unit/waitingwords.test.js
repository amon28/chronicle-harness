// Words of yours that were lost between two features: the app's own lines, cut out of engine.js, with a small page round them.
import fs from 'node:fs';
import { test, expect, beforeEach, vi } from 'vitest';
const src = fs.readFileSync(new URL('../../src/app/engine.js', import.meta.url), 'utf8').split('\n');
const line = (s, from = 0) => { const i = src.findIndex((l, k) => k >= from && l.startsWith(s)); if (i < 0) throw new Error('not found: ' + s); return i; };
const cut = (a, b) => src.slice(line(a), line(b, line(a) + 1)).join('\n'); // the app's own lines, as they are
const code = [
  cut('const going = new Map()', '/** The pictures of the elements'),
  cut('function scheduleDrain()', '/** Send one of Claude Code'),
  cut('const leftAside = ', 'hooks.keepAttached = '),
  cut('hooks.leaveChat = ', 'function maybeUpdateStory'),
  cut('let draftTimer = 0;', '// mod.ask (decision 578)'),
].join('\n');

const kv = new Map();
let slow = 0;
const tick = (f, ms = 0) => setTimeout(f, ms);
const fakeIdb = { open: () => { const r = {}; tick(() => { r.result = { transaction: () => { const t = { objectStore: () => ({ put: (v, k) => (kv.set(k, structuredClone(v)), tick(() => t.oncomplete?.())), get: (k) => { const q = {}; tick(() => ((q.result = structuredClone(kv.get(k))), q.onsuccess()), slow); return q; } }) }; return t; } }; r.onsuccess(); }); return r; } };
const makeLs = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const el = () => ({ value: '', className: '', dataset: {}, append() {}, before() {}, remove() {}, setAttribute() {}, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0 }), scrollHeight: 0, scrollTop: 0, clientHeight: 0 });

/** One start of the app: the page's memory is new, the storage stays. */
async function start(convs, extra = {}) {
  vi.resetModules();
  const q = await import('../../src/queuestore.js');
  const c = await import('../../src/chatstate.js');
  const input = el();
  const nodes = { '#input': input };
  const $ = (s) => (nodes[s] ||= el());
  const hooks = { keepAttached() {} };
  const state = { convs, current: { id: 'new' + Math.random(), messages: [] }, queues: new Map(), runs: new Map(), asking: new Map(), stopped: new Set(), pending: [], stream: null };
  const nop = () => {};
  const env = { ...q, ...c, onlyHereBefore: () => [], chatStored: () => true, filesToo: nop, filesSent: () => [], filesDone: nop, chatsHeld: () => false, input, $, hooks, state, el, chatDeleted: () => false, chatById: (id) => convs.find((x) => x.id === id), messagesLoaded: () => true, messagesEl: el(), renderAttachments: nop, renderQueue: nop, autoGrow: nop, toast: nop, attachedIn: new Map(), leftEdits: new Map(), episodesOn: () => false, updateEpisodes: async () => {}, msgNode: () => null, reachMessage: nop, following: () => false, renderMessages: nop, speedSwitch: () => () => true, setStick: nop, editOf: () => null, setEditing: nop, putAsideBack: nop, chatTitle: (x) => x.id, chatShut: () => false, copyText: nop, selectConv: nop, logError: nop, uid: () => 'u', document: { addEventListener: nop, hidden: false }, addEventListener: nop, send: async () => {}, sendBusy: null, waitsFor: nop, findChat: (id) => convs.find((x) => x.id === id), noteOpen: nop, keepFiles: nop, readFiles: nop, sidesBack: () => [], newOneBack: nop, canMove: (l) => l, keepsOwn: (x) => x.messages.some((m) => !m.greeting), ...extra }; // (from waitsFor on: decision 750)
  const used = Object.keys(env).filter((k) => !new RegExp(`^(let|const|function|async function) ${k.replace('$', '\\$')}\\b`, 'm').test(code));
  const f = new Function(...used, 'env', `let draining = null, editing = null, drainTimer = 0;\n${code}\nreturn { sending: () => draining, edit: (e) => (editing = e), boxBack, cleared, scheduleDrain, saveDraft, restoreDraft, takeOut, inChat, keepQueue };`);
  const app = f(...used.map((k) => env[k]), env);
  const open = (conv) => (hooks.leaveChat(state.current), (state.current = conv), hooks.enterChat(conv));
  return { ...app, input, state, hooks, open, env, words: () => ({ box: input.value, stored: ['ocm_draft', 'ocm_chatstate', 'ocm_queues'].map((k) => localStorage.getItem(k)).join(' ') }) };
}
const chat = (id) => ({ id, messages: [{ role: 'user', content: 'hi ' + id, at: 1 }, { role: 'assistant', content: 'yo', at: 2 }] });
beforeEach(() => { kv.clear(); slow = 0; globalThis.localStorage = makeLs(); globalThis.indexedDB = fakeIdb; globalThis.requestAnimationFrame = (f) => setTimeout(f, 0); });


for (const [name, text, message] of [['a queued message', 'plain words', true], ['a queued /guide', '/guide she tells the truth', false]])
  test(name, async () => {
    let end;
    const a = chat('A');
    const app = await start([a], {
      // as send() does: the box is emptied, a message says it is taken, a command that it was one, then the reply runs
      send: async () => {
        app.input.value = '';
        if (message) app.boxBack(app.sending());
        else app.cleared(app.sending());
        await new Promise((r) => (end = r));
      },
    });
    await app.restoreDraft();
    app.open(a);
    app.state.queues.set('A', [{ text, pending: [] }]);
    app.scheduleDrain();
    await wait(450);
    app.input.value = 'my long next thought';
    app.saveDraft();
    const stored = app.words().stored;
    end();
    await wait(20);
    expect([stored.includes('my long next thought'), app.input.value]).toEqual([true, 'my long next thought']);
    if (!message) expect(app.words().stored).not.toContain(text); // out of the queue
  });
test('…and another chat is opened while a command that said nothing runs', async () => {
  const a = chat('A'), b = chat('B');
  let end;
  const app = await start([a, b], { send: async () => { app.input.value = ''; await new Promise((r) => (end = r)); } });
  await app.restoreDraft();
  app.open(a);
  app.state.queues.set('A', [{ text: '/guide x', pending: [] }]);
  app.scheduleDrain();
  await wait(450);
  app.input.value = 'my long next thought';
  app.open(b);
  end();
  await wait(20);
  app.open(a);
  expect(app.input.value).toBe('my long next thought');
});
for (const late of [0, 150])
  test(`chat opened ${late ? 'before' : 'after (control)'} the kept words are read`, async () => {
    const a = chat('A'), b = chat('B');
    const one = await start([a, b]);
    await one.restoreDraft();
    one.open(a);
    one.state.queues.set('A', [{ text: 'queued one', pending: [] }]);
    one.keepQueue(a);
    one.input.value = 'half typed';
    one.open(b);
    await wait(30);
    slow = late;
    const two = await start([a, b]); // killed, started again from the notification
    const back = two.restoreDraft();
    if (!late) await back;
    else await wait(20);
    two.open(a);
    await back;
    const first = two.input.value;
    two.open(b);
    two.open(a);
    expect([first, two.input.value]).toEqual(['queued one\n\nhalf typed', 'queued one\n\nhalf typed']);
  });
test('the first save of the sent message failed, a later one did not', async () => {
  const a = chat('A');
  const one = await start([a]);
  await one.restoreDraft();
  one.open(a);
  const item = { text: 'queued one', pending: [] };
  one.state.queues.set('A', [item]);
  Object.assign(one.takeOut(a, one.state.queues.get('A').shift()), { said: true, saidAt: Date.now() - 1 });
  a.messages.push({ role: 'user', content: 'queued one', at: Date.now() });
  Promise.resolve(false).then((ok) => ok !== false && one.inChat(a, item)); // engine.js 1395 / 5724, with persist() → false
  await wait(5);
  a.messages.push({ role: 'assistant', content: 'answered', at: Date.now() });
  one.hooks.chatSaved(a, Date.now()); // …and the reply's save went well
  await wait(20);
  const two = await start([a]);
  await two.restoreDraft();
  two.open(a);
  expect(two.input.value).toBe('');
});

const share = fs.readFileSync(new URL('../../src/app/share-ui.js', import.meta.url), 'utf8');
const runSrc = share.slice(share.indexOf('async function run(prompt'), share.indexOf('/** Shared straight to a character'));
test('share into a new chat over typed words', async () => {
  const app = await start([]);
  await app.restoreDraft();
  app.state.current = { id: 'n1', messages: [] };
  app.input.value = 'half a long message';
  app.input.dispatchEvent = () => app.saveDraft();
  app.input.focus = () => {};
  const newChat = () => (app.hooks.leaveChat(app.state.current), (app.state.current = { id: 'n2', messages: [] }), app.hooks.startedChat({}));
  const env = { hooks: app.hooks, shared: { text: 'https://example.com/post', files: [] }, openSheet() {}, setMode() {}, newChat, state: app.state, updateToolsChip() {}, isUrl: () => true, withShared: (d, w) => d + w, attachFiles() {}, $: (s) => (s === '#input' ? app.input : { checked: false, click() {} }), document: { body: { classList: { contains: () => false } } } };
  await new Function(...Object.keys(env), runSrc + '; return run;')(...Object.values(env))('Read this page: https://example.com/post', true, true);
  expect(app.input.value).not.toContain('half a long message');
  expect(app.words().stored).toContain('half a long message');
});
test('an edit of your own message, killed', async () => {
  const a = chat('A');
  const app = await start([a]);
  await app.restoreDraft();
  app.open(a);
  app.edit({ conv: a, msg: a.messages[0], aside: { text: '', pending: [] }, index: 0 });
  app.input.value = 'hi A, with many new words';
  app.saveDraft();
  app.keepQueue(a);
  expect(app.words().stored).toContain('many new words');
});

test("a reply that ends in one chat leaves another chat's queued message alone", async () => {
  const ends = [];
  const a = chat('A');
  const b = chat('B');
  let taken = true;
  const app = await start([a, b], {
    send: async () => {
      const d = app.sending();
      if (taken) app.boxBack(d); // A's is in the chat at once, and its reply runs; B's is still being translated
      await new Promise((r) => ends.push(r));
    },
  });
  await app.restoreDraft();
  app.open(a);
  app.state.queues.set('A', [{ text: 'for A', pending: [] }]);
  app.scheduleDrain();
  await wait(400);
  taken = false;
  app.open(b);
  app.state.queues.set('B', [{ text: 'for B', pending: [] }]);
  app.scheduleDrain();
  await wait(400);
  const b2 = app.sending();
  expect(b2?.item.text).toBe('for B');
  ends[0]();
  await wait(20);
  expect(app.sending()).toBe(b2);
  ends[1]();
});

test('you type while the files of a queued command are read: it waits in the queue, what you added is yours', async () => {
  const a = chat('A');
  const app = await start([a], {
    // as sendNow() does with a project command
    send: async () => {
      const typed = app.input.value;
      await wait(50);
      if (app.input.value === typed) app.cleared(app.sending());
    },
  });
  await app.restoreDraft();
  app.open(a);
  app.input.value = 'half typed';
  app.state.queues.set('A', [{ text: '/deploy', pending: [] }]);
  app.scheduleDrain();
  await wait(370);
  expect(app.input.value).toBe('/deploy');
  app.input.value = '/deploy and more';
  await wait(100);
  expect(app.state.queues.get('A').map((q) => q.text)).toEqual(['/deploy']);
  expect(app.input.value).toBe('half typed\n\nand more');
});
test("words typed before the last start's words are read come below the old draft", async () => {
  const a = chat('A');
  const one = await start([a]);
  await one.restoreDraft();
  one.open(a);
  one.input.value = 'long half typed';
  one.saveDraft();
  await wait(30);
  slow = 150;
  const two = await start([a]);
  const back = two.restoreDraft();
  await wait(20);
  two.open(a);
  two.input.value = 'x';
  await back;
  expect(two.input.value).toBe('long half typed\n\nx');
});
