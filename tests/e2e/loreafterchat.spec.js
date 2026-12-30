import { test, expect, send, MOCK, closeSheets } from './helpers.js';

// Switch speed:lore-after-chat (off at first): world info that comes and goes, and a roleplay's story memory, stand after
// the chat, so that the start of the request stays the same for the provider's cache.
const asked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const last = async (request) => (await asked(request)).at(-1).messages;
const set = (app, on) => app.evaluate((v) => localStorage.setItem('speed:lore-after-chat', v), on ? '1' : '0');
const E = (id, keys, content, o = {}) => ({ id, name: id, keys, content, enabled: true, order: 100, position: 'before', ...o });
const BOOK = {
  id: 'lb', name: 'Harbour', scanDepth: 4, recursive: true, budgetTokens: 2048,
  entries: [
    E('city', [], 'ALWAYS the city is called Veldt.', { constant: true, order: 1 }),
    E('law', [], 'ALWAYS2 lanterns are lit at dusk.', { constant: true, position: 'after' }),
    E('lamp', ['lamp'], 'LAMP belongs to the old smithy.', { order: 5 }),
    E('smithy', ['smithy'], 'SMITHY burned down once.', { order: 50 }),
    E('gull', ['gull'], 'GULL steals bread from {{user}}.', { position: 'after', order: 3 }),
    E('rope', ['rope'], 'ROPE holds the ferry.', { sticky: 6 }),
    E('tide', ['tide'], 'TIDE turns at noon.', { cooldown: 3 }),
    E('fog', ['fog'], 'FOG hides the pier.', { position: 'depth', depth: 1, role: 'user' }),
    E('early', ['lamp'], 'EARLY comes only later.', { delay: 90 }),
    E('g1', ['lamp'], 'GROUPED one.', { group: 'w', groupWeight: 1, order: 60 }),
    E('g2', ['lamp'], 'GROUPED two.', { group: 'w', groupWeight: 0, order: 61 }),
  ],
};
const STORY = '- They met on the pier.\n- Mira lost her ring.';
const chatOf = (id, o = {}, texts = ['We walk to the pier.', 'The pier is quiet.', 'We sit down.', 'The bench is cold.']) => ({ id, title: 'Chat ' + id, createdAt: 1, updatedAt: Date.now(), personaId: 'roleplay', lorebookIds: ['lb'], authorsNote: { text: 'Keep it calm.', depth: 2 }, story: { text: STORY, upto: 2, at: 1 }, messages: texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: t, at: i + 1, ...(i % 2 ? { personaId: 'roleplay', model: 'glm-5.3' } : {}) })), ...o });
async function put(app, ...chats) {
  await app.evaluate(
    (cs) =>
      new Promise((done) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          cs.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = done;
        };
      }),
    chats,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
async function open(app, id) {
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("Chat ${id}")`);
}
/** The request preview, as its Copy button gives it. */
async function preview(app) {
  await app.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (globalThis.__clip = t) } });
    globalThis.__clip = '';
    document.querySelector('#chat-more-btn').click();
  });
  await app.click('#cm-more');
  await app.click('#cm-inspect');
  await app.click('#insp-tabs [data-insp="next"]');
  await app.click('#insp-copy');
  await expect.poll(() => app.evaluate(() => globalThis.__clip)).not.toBe('');
  await closeSheets(app);
  return JSON.parse(await app.evaluate(() => globalThis.__clip)).messages;
}
const count = (msgs, word) => JSON.stringify(msgs).split(word).length - 1;
const lateOf = (msgs) => msgs.findLastIndex((m) => m.role !== 'system') + 1;

test.use({ appSettings: { lorebooks: [BOOK], prefs: { mode: 'rp', rpRecall: false, episodes: false, trackerDefault: false, storyMemory: false } } });

test('on: the start stays the same while entries come and go, and each is sent once', async ({ app, request }) => {
  await put(app, chatOf('one'));
  await set(app, true);
  await open(app, 'one');
  await send(app, 'I light the lamp.');
  const a = await last(request);
  await send(app, 'A gull lands, near the rope.');
  const b = await last(request);
  await send(app, 'The tide and the fog come in.');
  const c = await last(request);
  await send(app, 'We wait.');
  const d = await last(request);
  for (const m of [b, c, d]) expect(m[0]).toEqual(a[0]);
  expect(a[0].content).toContain('ALWAYS the city');
  expect(a[0].content).toContain('ALWAYS2 lanterns');
  for (const w of ['LAMP', 'SMITHY', 'GULL', 'ROPE', 'TIDE', 'GROUPED', 'They met on the pier']) expect(a[0].content).not.toContain(w);
  // first after the chat: the world info in its order (recursion: the lamp's text starts the smithy's), then the story
  const late = a[lateOf(a)].content;
  expect(late.startsWith('[World info]\nLAMP belongs to the old smithy.\nSMITHY burned down once.\nGROUPED one.\n\n')).toBe(true);
  expect(late).toContain(`[Story memory – important events so far]\n${STORY}`);
  expect(count(a, 'EARLY')).toBe(0);
  for (const [m, words] of [[a, ['LAMP', 'SMITHY', 'GROUPED']], [b, ['GULL steals bread from Alex', 'ROPE']], [c, ['TIDE', 'FOG', 'ROPE']], [d, ['ROPE']]])
    for (const w of [...words, 'ALWAYS the', 'ALWAYS2', 'They met on the pier']) expect(count(m, w), w).toBe(1);
  // an entry at a depth and the author's note keep their places
  const fog = c.findIndex((m) => m.content === 'FOG hides the pier.');
  expect(c[fog].role).toBe('user');
  expect(c[fog + 1].content).toContain('The tide and the fog come in.');
  for (const m of [a, b, c, d]) {
    const said = m.filter((x) => !x.content.startsWith('FOG'));
    expect(said[lateOf(said) - 3].content).toBe("[Author's note: Keep it calm.]"); // two messages from the end, as set
  }
});

test('off (as at first): entries and story stand in the system prompt, nothing of them after the chat', async ({ app, request }) => {
  await put(app, chatOf('one'));
  await open(app, 'one');
  await send(app, 'I light the lamp.');
  const a = await last(request);
  await send(app, 'A gull lands.');
  const b = await last(request);
  expect(a[0].content).toContain('[World info]\nALWAYS the city is called Veldt.\nLAMP belongs to the old smithy.\nSMITHY burned down once.\nGROUPED one.\n\n');
  expect(a[0].content).toContain(`[Story memory – important events so far]\n${STORY}`);
  expect(b[0].content).not.toBe(a[0].content);
  expect(JSON.stringify(a.slice(1))).not.toContain('[World info]');
});

test('the window keeps the same messages, and the texts are the same', async ({ app, request }) => {
  const texts = Array.from({ length: 60 }, (_, i) => `Message ${i}: ${'the road goes on and on '.repeat(12)}`);
  const long = { ctxLimit: 6000, authorsNote: undefined };
  await put(app, chatOf('old', long, texts), chatOf('new', long, texts));
  await open(app, 'old');
  await set(app, false);
  await send(app, 'The lamp, the gull and the rope.');
  const a = await last(request);
  await open(app, 'new');
  await set(app, true);
  await send(app, 'The lamp, the gull and the rope.');
  const b = await last(request);
  const said = (l) => l.filter((m) => m.role !== 'system');
  expect(said(a).length).toBeLessThan(50); // the window does cut
  expect(said(b)).toEqual(said(a));
  const pieces = (l) => l.filter((m) => m.role === 'system').flatMap((m) => m.content.split('\n')).filter((x) => x.trim() && x !== '[World info]').sort();
  expect(pieces(b)).toEqual(pieces(a));
});

test('preview, /btw, Continue, "write my next message", retry and the parts switched off', async ({ app, request }) => {
  await put(app, chatOf('one'), chatOf('bare', { ctxOff: ['lore', 'story'] }));
  await set(app, true);
  await open(app, 'one');
  await send(app, 'I light the lamp.');
  const sent = await last(request);
  const ok = (m) => {
    expect(m[0].content).toBe(sent[0].content);
    expect(m[lateOf(m)].content.startsWith('[World info]\nLAMP')).toBe(true);
    expect(count(m, 'LAMP belongs')).toBe(1);
  };
  ok(await preview(app));
  await app.locator('.msg.assistant').last().locator('[aria-label="Retry"], [title="Retry"]').first().click();
  await expect.poll(async () => (await asked(request)).length).toBe(2);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  expect(await last(request)).toEqual(sent); // a swipe: the very same request
  await app.locator('.msg.assistant').last().locator('[aria-label="Continue"], [title="Continue"]').first().click();
  await expect.poll(async () => (await asked(request)).length).toBe(3);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  const go = await last(request);
  ok(go);
  expect(go.at(-1).content).toContain('Continue '); // what is asked stays last
  await app.click('#attach-btn');
  await app.click('#cmp-impersonate');
  await expect.poll(async () => (await asked(request)).length).toBe(4);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  const mine = await last(request);
  ok(mine);
  expect(mine.at(-1).content).not.toContain('[World info]');
  await app.fill('#input', '/btw SIDE what is it?');
  await app.click('#send-btn');
  await expect(app.locator('#btw-panel .btw-body')).toContainText('SIDE');
  const side = await last(request);
  expect(side[0].content).toContain(sent[0].content);
  expect(count(side, 'LAMP belongs')).toBe(1);
  await app.evaluate(() => document.querySelector('#btw-panel [aria-label="Close"], #btw-panel [data-close]')?.click());
  await open(app, 'bare');
  await send(app, 'I light the lamp.');
  const bare = await last(request);
  for (const w of ['[World info]', '[Story memory', 'LAMP belongs', 'ALWAYS']) expect(count(bare, w)).toBe(0);
});

test('an ordinary chat: with tools nothing moves, at no step; without tools the entries go after the chat', async ({ app, request }) => {
  await put(app, chatOf('work', { personaId: 'assistant', authorsNote: undefined, tools: true }), chatOf('talk', { personaId: 'assistant', authorsNote: undefined, tools: false }));
  await set(app, true);
  const enter = async (id) => {
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="chat"]')?.click());
    await app.click('#menu-btn');
    await app.click(`.conv-item:has-text("Chat ${id}")`);
  };
  await enter('work');
  await send(app, `lamp ONEBYONE ${JSON.stringify([['write_file', { path: 'a.txt', content: 'one' }], ['read_file', { path: 'a.txt' }]])}`);
  await expect(app.locator('.msg.assistant').last()).toContainText('ONEBYONE done after 2.');
  const steps = (await asked(request)).map((r) => r.messages);
  expect(steps).toHaveLength(3);
  for (const m of steps) {
    expect(m[0].content).toContain('LAMP belongs');
    expect(m[0].content).toBe(steps[0][0].content);
    expect(JSON.stringify(m.slice(1))).not.toContain('[World info]');
  }
  await enter('talk');
  await send(app, 'I light the lamp.');
  const m = await last(request);
  expect(m[0].content).not.toContain('LAMP belongs');
  expect(m[lateOf(m)].content.startsWith('[World info]\nLAMP')).toBe(true);
  expect(m[0].content).toContain('[Story memory'); // only a roleplay's story memory moves
});

test('a group: the start of each member stays the same', async ({ app, request }) => {
  await put(app, chatOf('group', { group: { members: ['roleplay', 'narrator'], mode: 'all', name: '', scenario: '' } }));
  await set(app, true);
  await open(app, 'group');
  await send(app, 'I light the lamp.');
  await expect.poll(async () => (await asked(request)).length).toBe(2);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await send(app, 'A gull lands.');
  await expect.poll(async () => (await asked(request)).length).toBe(4);
  const all = (await asked(request)).map((r) => r.messages);
  expect(all[2][0]).toEqual(all[0][0]);
  expect(all[3][0]).toEqual(all[1][0]);
  expect(all[0][0].content).not.toBe(all[1][0].content);
  for (const m of all.slice(0, 2)) expect(m[lateOf(m)].content.startsWith('[World info]\nLAMP')).toBe(true);
  for (const m of all.slice(2)) expect(count(m, 'GULL steals')).toBe(1);
});

test('a chat another character was called into: the start stays the same for the one who answers', async ({ app, request }) => {
  const chat = chatOf('guest');
  Object.assign(chat.messages[3], { personaId: 'narrator', guest: true });
  await put(app, chat);
  await set(app, true);
  await open(app, 'guest');
  await send(app, 'I light the lamp.');
  const a = await last(request);
  await send(app, 'A gull lands.');
  const b = await last(request);
  expect(a[0].content).toContain('## Other characters');
  expect(b[0]).toEqual(a[0]);
  expect(count(a, 'LAMP belongs')).toBe(1);
  expect(a[lateOf(a)].content.startsWith('[World info]\nLAMP')).toBe(true);
  expect(b[lateOf(b)].content).toContain('GULL steals');
});

test('a long story memory: its first and last points and the fitting ones stand together after the chat', async ({ app, request }) => {
  const points = Array.from({ length: 40 }, (_, k) => `- Event ${k}: ${k === 17 ? 'Mira hid the silver key under the chapel floor' : 'the party walked on through rain and fog for another day'} ${'·'.repeat(30)}`);
  await put(app, chatOf('long', { story: { text: `## Key events\n${points.join('\n')}`, upto: 2, at: 1 } }));
  await set(app, true);
  await open(app, 'long');
  await send(app, 'I ask Mira where the silver key is.');
  const m = await last(request);
  expect(m[0].content).not.toContain('Event ');
  const late = m[lateOf(m)].content;
  expect(late).toMatch(/comes next\)\]\n[\s\S]*Event 0:[\s\S]*Event 39:[\s\S]*picked for this moment\][\s\S]*silver key/);
  for (const w of ['Event 0:', 'Event 39:', 'Event 17:']) expect(count(m, w)).toBe(1);
});

test.describe('Continue in a chat whose own model is on the phone', () => {
  test.use({ appSettings: { model: 'local:gemma-4-e2b', ondevice: { installed: { 'gemma-4-e2b': { at: 1 } }, settings: { 'gemma-4-e2b': { ctx: 8192 } } }, lorebooks: [BOOK], prefs: { mode: 'rp', rpRecall: false, episodes: false, storyMemory: false } } });
  test('the request is made for the model that wrote the reply, here one in the cloud', async ({ app, request }) => {
    const c = chatOf('other', {}, ['We walk.', 'It is quiet.', 'I light the lamp.', 'It burns and']);
    c.messages.at(-1).model = 'glm-5.3';
    await put(app, c);
    await set(app, true);
    await open(app, 'other');
    await app.locator('.msg.assistant').last().locator('[aria-label="Continue"], [title="Continue"]').first().click();
    await expect.poll(async () => (await asked(request)).length).toBeGreaterThan(0);
    const r = (await asked(request)).at(-1);
    expect(r.model).toBe('glm-5.3');
    expect(r.messages[0].content).not.toContain('LAMP');
    expect(count(r.messages, 'LAMP belongs')).toBe(1);
  });
});

for (const [ctx, big, moved] of [[8192, false, false], [16384, false, true], [16384, true, false]])
  test.describe(`a model on the phone, chat length ${ctx}${big ? ', more than fits after the chat' : ''}`, () => {
    test.use({ appSettings: { model: 'local:gemma-4-e2b', ondevice: { installed: { 'gemma-4-e2b': { at: 1 } }, settings: { 'gemma-4-e2b': { ctx } } }, lorebooks: [big ? { ...BOOK, budgetTokens: 4000, entries: [...BOOK.entries, E('huge', ['lamp'], 'HUGE ' + 'word '.repeat(1700))] } : BOOK], prefs: { mode: 'rp', rpRecall: false, episodes: false, storyMemory: false } } });
    test(moved ? 'the entries go after the chat' : 'everything stays where it was', async ({ app }) => {
      await put(app, chatOf('phone', {}, ['We walk.', 'It is quiet.', 'I light the lamp.', 'It burns.']));
      await open(app, 'phone');
      await set(app, false);
      const old = await preview(app);
      await set(app, true);
      const now = await preview(app);
      if (!moved) return expect(now).toEqual(old);
      expect(old[0].content).toContain('LAMP');
      expect(now[0].content).not.toContain('LAMP');
      expect(now[lateOf(now)].content.startsWith('[World info]\nLAMP')).toBe(true);
    });
  });
