import { test, expect, send, closeSheets } from './helpers.js';

// The review of decisions 755 and 756: words, files and typed editor text that came back wrong, or not at all. The free number is made up.
const says = (page) => page.addInitScript(() => {
  if (globalThis.origin !== 'null' && sessionStorage.__free) globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) };
});
const free = async (app, mb) => {
  await app.evaluate((mb) => { sessionStorage.__free = mb; globalThis.__ocmModelStore = { free: async () => ({ freeBytes: sessionStorage.__free * 1048576 }) }; document.dispatchEvent(new Event('visibilitychange')); }, mb);
  await app.waitForTimeout(300);
};
const again = async (app) => { await app.waitForTimeout(900); await app.reload(); await app.waitForSelector('body[data-ready="1"]'); await app.waitForTimeout(1200); };
const words = (app) => app.inputValue('#input');
const kv = (app, key) => app.evaluate((key) => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').get(key); r.onsuccess = () => (q.result.close(), res(r.result ?? null)); }; }), key);
const boxes = (app) => app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').getAllKeys(); r.onsuccess = () => (q.result.close(), res(r.result.filter((k) => String(k).startsWith('box:')))); }; }));
const paste = async (app, name) => { await app.setInputFiles('#file-input', { name, mimeType: 'text/plain', buffer: Buffer.from('what is in ' + name) }); await expect(app.locator('#attachments')).toContainText(name); await app.waitForTimeout(900); };
const openFirst = async (app) => { await app.click('#menu-btn'); await app.locator('#conv-list .conv-item').first().click(); await app.waitForTimeout(500); };
const newChat = (app) => app.evaluate(() => document.querySelector('#drawer-new').click());
const lastMenu = async (app, what) => { await app.locator('.msg.user').last().locator('.act-more').click(); await app.click(what); };

test('a message sent on a full phone and deleted again does not come back, nor its file', async ({ app }) => {
  await says(app);
  app.on('dialog', (d) => d.accept());
  await send(app, 'the first one');
  await paste(app, 'list.txt');
  await free(app, 20);
  await send(app, 'better not said');
  await lastMenu(app, '#mm-delete-after');
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await again(app);
  await openFirst(app);
  expect(await words(app)).toBe('');
  await expect(app.locator('#attachments')).not.toContainText('list.txt');
});
test('…also one that had waited for a reply', async ({ app }) => {
  await says(app);
  app.on('dialog', (d) => d.accept());
  await send(app, 'the first one');
  await free(app, 20);
  await app.fill('#input', 'SLOWCODE please');
  await app.click('#send-btn');
  await app.waitForSelector('body.streaming');
  await app.fill('#input', 'better not said');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user')).toHaveCount(3, { timeout: 40000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await lastMenu(app, '#mm-delete-after');
  await expect(app.locator('.msg.user')).toHaveCount(2);
  await again(app);
  await openFirst(app);
  expect(await words(app)).toContain('please');
  expect(await words(app)).not.toContain('better not said');
});
test('…rewound: its words are in the box, once, also after a start', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 20);
  await send(app, 'said too early');
  await send(app, 'and more of it');
  await app.locator('.msg.user').nth(1).locator('.act-more').click();
  await app.click('#mm-rewind');
  await app.click('#mm-rewind-chat');
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await expect.poll(() => words(app)).toBe('said too early');
  await again(app);
  await openFirst(app);
  expect(await words(app)).toBe('said too early');
});
test('…edited: only the new words, in the box', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 20);
  await send(app, 'with a mistaek');
  await app.locator('.msg.user').last().locator('[aria-label="Edit"]').click();
  await app.fill('#input', 'without a mistake');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user').last()).toContainText('without a mistake');
  await app.waitForTimeout(1500);
  await again(app);
  await openFirst(app);
  expect(await words(app)).toBe('without a mistake');
});
test('a quote sent on a full phone is there again as words', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 20);
  await app.evaluate(() => { const p = document.querySelector('.msg.assistant .md, .msg.assistant .content, .msg.assistant p') || document.querySelector('.msg.assistant'); const r = document.createRange(); r.selectNodeContents(p); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await app.locator('#select-bar button, .select-bar button', { hasText: 'Quote' }).click();
  const quoted = await app.locator('#attachments .quote-text').textContent();
  await send(app, 'what is this');
  await again(app);
  await openFirst(app);
  const all = (await words(app)) + (await app.locator('#attachments').textContent());
  expect(all).toContain('what is this');
  expect(all).toContain(quoted.slice(0, 20));
});
test('a file stored before the phone was full stays stored when another one finds no room', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await paste(app, 'list.txt');
  await free(app, 20);
  await paste(app, 'late.txt');
  await again(app);
  await openFirst(app);
  await expect(app.locator('#attachments')).toContainText('list.txt');
  await expect(app.locator('#toast')).toContainText('late.txt');
  await expect(app.locator('#toast')).not.toContainText('list.txt');
});
test('…and one of two that is taken out stays out, the other stays', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await paste(app, 'one.txt');
  await paste(app, 'two.txt');
  await free(app, 20);
  await app.locator('#attachments .file-x').first().click();
  await app.waitForTimeout(900);
  for (let i = 0; i < 2; i++) {
    await again(app);
    await openFirst(app);
    await expect(app.locator('#attachments')).toContainText('two.txt');
    await expect(app.locator('#attachments')).not.toContainText('one.txt');
  }
});
test('a file sent on a full phone, another chat opened, then there is room: it is in its message, and nowhere else', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await paste(app, 'list.txt');
  await free(app, 20);
  await send(app, 'read my list');
  await newChat(app);
  await app.waitForTimeout(900);
  await free(app, 900);
  await expect.poll(async () => JSON.stringify(await app.evaluate(() => new Promise((res) => { globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result); })))).toContain('read my list');
  await expect.poll(() => boxes(app), { timeout: 4000 }).toEqual([]);
});

const personas = (app) => app.evaluate(() => (document.querySelector('#open-personas') || document.querySelector('#persona-btn')).click());
const make = async (app, tab) => { await personas(app); await app.click(`#persona-tabs [data-ptab="${tab}"]`); await app.click('#persona-new'); };
test('a new character you were writing does not turn up as a new assistant, and is not thrown away there', async ({ app }) => {
  await make(app, 'rp');
  await app.fill('#pe-name', 'Avery');
  await app.fill('#pe-prompt', 'You keep the lighthouse.');
  await again(app);
  await make(app, 'chat');
  expect(await app.inputValue('#pe-name')).toBe('');
  await app.click('#persona-editor [data-close]');
  await make(app, 'rp');
  expect([await app.inputValue('#pe-name'), await app.inputValue('#pe-prompt')]).toEqual(['Avery', 'You keep the lighthouse.']);
});
test('a character you were turning into a card: the card is what you see again', async ({ app }) => {
  await make(app, 'rp');
  await app.fill('#pe-name', 'Avery');
  await app.fill('#pe-prompt', 'Keeps the lighthouse.');
  await app.click('#pe-to-card');
  await app.fill('#pc-personality', 'Dry, patient.');
  await again(app);
  await make(app, 'rp');
  await expect(app.locator('#pc-personality')).toBeVisible();
  expect([await app.inputValue('#pc-desc'), await app.inputValue('#pc-personality')]).toEqual(['Keeps the lighthouse.', 'Dry, patient.']);
});
test('a character saved on a full phone: what you wrote is there again after a start, until it is stored', async ({ app }) => {
  await says(app);
  await free(app, 12);
  await make(app, 'rp');
  await app.fill('#pe-name', 'Avery');
  await app.fill('#pe-prompt', 'You keep the lighthouse.');
  await app.waitForTimeout(900);
  await app.click('#pe-save');
  await make(app, 'rp'); // (a second one is a new one)
  expect(await app.inputValue('#pe-prompt')).toBe('');
  await app.click('#persona-editor [data-close]');
  await again(app);
  await make(app, 'rp');
  expect([await app.inputValue('#pe-name'), await app.inputValue('#pe-prompt')]).toEqual(['Avery', 'You keep the lighthouse.']);
  await app.click('#pe-save');
  await free(app, 900);
  await expect.poll(async () => JSON.stringify(await kv(app, 'settings'))).toContain('You keep the lighthouse.');
  await again(app);
  await make(app, 'rp');
  expect(await app.inputValue('#pe-prompt')).toBe('');
});
const books = (app) => app.evaluate(() => document.querySelector('#open-lorebooks').click());
test('a lorebook entry that was changed elsewhere meanwhile is not written over', async ({ app }) => {
  await books(app);
  await app.click('#lb-new');
  await app.fill('#lb-name', 'Cape');
  await app.click('#lb-add-entry');
  await app.locator('.lore-entry textarea').last().fill('The lamp burns oil.');
  await app.click('#lb-save');
  await app.waitForTimeout(400);
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  await app.locator('.lore-entry textarea').first().fill('The lamp burns whale oil.');
  await app.waitForTimeout(900);
  // another part of the app (the assistant's tools, a restore) writes the entry before the next start's editor is open
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('kv', 'readwrite'), s = t.objectStore('kv'); s.get('settings').onsuccess = (e) => { const v = e.target.result; v.lorebooks.find((b) => b.name === 'Cape').entries[0].content = 'The lamp is electric now.'; s.put(v, 'settings'); }; t.oncomplete = () => (q.result.close(), res()); }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await books(app);
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  const all = await app.locator('.lore-entry textarea').evaluateAll((l) => l.map((x) => x.value));
  expect(all[0]).toBe('The lamp is electric now.');
  expect(all).toContain('The lamp burns whale oil.'); // yours is beside it, not lost
  // kept as the one beside it from now on: any save of the settings takes the open book along, and the next start would put a second one there
  const [old, kept] = [(await kv(app, 'settings')).lorebooks.find((b) => b.name === 'Cape').entries[0].id, await app.evaluate(() => Object.values(JSON.parse(localStorage.ocm_formdrafts))[0].entries.map((e) => e.id))];
  expect(kept).toHaveLength(1);
  expect(kept).not.toContain(old);
  await app.reload(); // (and once, after another start)
  await app.waitForSelector('body[data-ready="1"]');
  await books(app);
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  expect(await app.locator('.lore-entry textarea').evaluateAll((l) => l.map((x) => x.value))).toEqual(['The lamp is electric now.', 'The lamp burns whale oil.']);
});
test('the note says so when something you typed is not back', async ({ app }) => {
  await make(app, 'rp');
  await app.fill('#pe-name', 'Avery');
  await app.evaluate(() => document.querySelectorAll('#persona-editor details').forEach((d) => (d.open = true)));
  await app.locator('#pe-look-box textarea').first().fill('red hair, tall');
  await again(app);
  await make(app, 'rp');
  await expect(app.locator('#toast')).toContainText('look');
});
test('a chat persona made of a character leaves the new assistant you were writing alone', async ({ app }) => {
  await make(app, 'chat');
  await app.fill('#pe-name', 'Robin');
  await app.fill('#pe-prompt', 'You bake bread.');
  await again(app);
  await make(app, 'rp');
  await app.fill('#pe-name', 'Avery');
  await app.fill('#pe-prompt', 'You keep the lighthouse.');
  await app.click('#pe-save');
  await personas(app);
  await app.click('#persona-tabs [data-ptab="rp"]');
  await app.locator('#personas-sheet .persona-item', { hasText: 'Avery' }).click();
  await app.click('#pe-to-chat');
  await app.waitForTimeout(1500);
  await app.evaluate(() => document.querySelector('#persona-editor [data-close]').click());
  await app.waitForTimeout(400);
  await closeSheets(app);
  await make(app, 'chat');
  expect(await app.inputValue('#pe-prompt')).toBe('You bake bread.');
});

const theirs = { name: 'c.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'chronicle-chat', version: 1, chat: { id: 'x', title: 'theirs', personaId: 'px', messages: [{ role: 'user', content: 'imported words' }, { role: 'assistant', content: 'and an answer', personaId: 'px' }] }, characters: [{ id: 'px', name: 'Avery', prompt: 'You keep the lighthouse.', rp: true }], lorebooks: [{ id: 'lbx', name: 'Told', chatId: 'x', entries: [{ id: 'e1', keys: ['lamp'], content: 'Oil.' }] }], memories: [{ id: 'm1', text: 'The lamp burns oil.', conv: 'x' }] })) };
const made = async (app) => { const s = await kv(app, 'settings'); return [s.personas.filter((p) => p.name === 'Avery').length, (s.memories || []).filter((m) => m.text === 'The lamp burns oil.').length, (s.lorebooks || []).filter((b) => b.name === 'Told').length]; };
test('a chat file that does not fit leaves nothing of it, and comes in whole once', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 35); // (room for the settings, not for a chat)
  await app.setInputFiles('#st-file', theirs);
  await expect(app.locator('#toast')).toContainText('c.json: ');
  await app.waitForTimeout(600);
  expect(await made(app)).toEqual([0, 0, 0]);
  await free(app, 900);
  await app.setInputFiles('#st-file', theirs);
  await expect(app.locator('#toast')).toContainText('Imported');
  await expect.poll(() => made(app)).toEqual([1, 1, 1]);
});
test('…also when you chose to replace the character that is here: it keeps its text and its picture', async ({ app }) => {
  const px = (c) => 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="${c}"/></svg>`).toString('base64');
  const file = (prompt, c) => {
    const d = JSON.parse(theirs.buffer);
    Object.assign(d.characters[0], { prompt, hasArt: true, art: px(c) });
    return { ...theirs, buffer: Buffer.from(JSON.stringify(d)) };
  };
  const avery = async () => { const p = (await kv(app, 'settings')).personas.filter((x) => x.name === 'Avery'); return [p.length, p[0]?.prompt, p[0] && (await kv(app, 'art:' + p[0].id))]; };
  await says(app);
  await app.setInputFiles('#st-file', file('You keep the lighthouse.', 'red'));
  await expect.poll(avery).toEqual([1, 'You keep the lighthouse.', px('red')]);
  // the same character changed elsewhere, from a file that names it by the id it has here
  const id = (await kv(app, 'settings')).personas.find((x) => x.name === 'Avery').id;
  const other = JSON.parse(JSON.stringify(JSON.parse(file('You sank the ship.', 'blue').buffer)).replaceAll('"px"', JSON.stringify(id)));
  await free(app, 35);
  await app.setInputFiles('#st-file', { ...theirs, buffer: Buffer.from(JSON.stringify(other)) });
  await app.getByText('Replace the one here').click();
  await expect(app.locator('#toast')).toContainText('c.json: ');
  await app.waitForTimeout(600);
  expect(await avery()).toEqual([1, 'You keep the lighthouse.', px('red')]);
  await free(app, 900);
  await app.setInputFiles('#st-file', { ...theirs, buffer: Buffer.from(JSON.stringify(other)) });
  await app.getByText('Replace the one here').click();
  await expect.poll(avery).toEqual([1, 'You sank the ship.', px('blue')]);
});
test('…and it is said also when the characters found no room either', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 12); // (not for the settings either)
  await app.setInputFiles('#st-file', theirs);
  await expect(app.locator('#toast')).toContainText('c.json: ');
  await app.waitForTimeout(1500);
  await expect(app.locator('#toast')).toContainText('c.json: ');
  await free(app, 900);
  await app.waitForTimeout(2500);
  expect(await made(app)).toEqual([0, 0, 0]);
});
test('a fork that does not fit leaves nothing of it', async ({ app }) => {
  await says(app);
  await app.setInputFiles('#st-file', theirs);
  await expect.poll(() => made(app)).toEqual([1, 1, 1]);
  await free(app, 35);
  await app.locator('.msg.user').first().locator('.act-more').click();
  await app.click('#mm-branch');
  await expect(app.locator('#toast')).toContainText('Not forked');
  await app.waitForTimeout(600);
  expect(await made(app)).toEqual([1, 1, 1]);
});
test('…nor does a SillyTavern chat', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await free(app, 35);
  const lines = [{ user_name: 'Alex', character_name: 'Avery', create_date: '2025-03-01@10h20m30s', chat_metadata: {} }, { name: 'Avery', is_user: false, send_date: 1, mes: 'Hello.' }, { name: 'Alex', is_user: true, send_date: 2, mes: 'Hi.' }];
  await app.setInputFiles('#st-file', { name: 'c.jsonl', mimeType: 'text/plain', buffer: Buffer.from(lines.map((l) => JSON.stringify(l)).join('\n')) });
  await expect(app.locator('#toast')).toContainText('c.jsonl: ');
  await app.waitForTimeout(600);
  expect((await made(app))[0]).toBe(0);
});
test('a /btw side chat, and a replay, that do not fit: it is said', async ({ app }) => {
  await says(app);
  await send(app, 'the first one');
  await send(app, '/btw what did you say?');
  const panel = app.locator('#btw-panel');
  await expect(panel.locator('.chip', { hasText: 'Make it a chat' })).toBeVisible();
  await free(app, 35);
  await panel.locator('.chip', { hasText: 'Make it a chat' }).click();
  await expect(app.locator('#toast')).toContainText('Not forked');
  await expect(panel).toBeVisible(); // (still there)
  await app.waitForTimeout(6500);
  await app.evaluate(() => (document.querySelector('#btw-panel').hidden = true));
  await app.locator('.msg.assistant .act-more').last().click();
  await app.click('#mm-timeline');
  await app.locator('#tl-list .tl-step').last().locator('button').click();
  await expect(app.locator('#toast')).toContainText('Not forked');
});
