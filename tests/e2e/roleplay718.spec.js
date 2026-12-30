// Decision 718 (area 07 gone through again): roleplay. Each of these failed before it.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';

const character = (id, name, more = {}) => ({ id, name, prompt: `You are ${name}.`, cardMode: true, avatar: { emoji: '🎭', bg: '#335' }, card: { description: `${name} lives in the valley.`, personality: '', scenario: '', first_mes: '', mes_example: '', system_prompt: '', post_history_instructions: '', ...more.card }, ...(more.lorebookId ? { lorebookId: more.lorebookId } : {}) });
const sse = (text) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
});
const TRACKER = 'You keep the scene state';
const LORE = "You keep a roleplay's lorebook";
/** Every request that starts with one of the keys goes to its function (route, body); any other (a reply) to `reply`, else to the mock. */
async function answers(app, by) {
  const seen = [];
  await app.route(`${MOCK}/**`, async (route) => {
    let body = null;
    try {
      body = route.request().postDataJSON();
    } catch {
      /* not one of ours */
    }
    if (!body?.messages) return route.continue();
    const start = String(body.messages[0]?.content);
    const k = Object.keys(by).find((x) => x !== 'reply' && start.startsWith(x)) || (/^You (?:keep|decide|find|read)/.test(start) ? '' : 'reply');
    seen.push({ k, text: JSON.stringify(body.messages) });
    return by[k] ? by[k](route, body) : route.continue();
  });
  return (k) => seen.filter((x) => x.k === k).map((x) => x.text);
}
/** A saved roleplay, opened. */
async function open(app, conv, tab = 'rp') {
  await app.evaluate(
    (c) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put(c);
          t.oncomplete = resolve;
        };
      }),
    { id: 'c718', title: 'The mill road', createdAt: 1, updatedAt: Date.now(), personaId: 'p_mira', messages: [{ role: 'user', content: 'We set out.', at: 1 }, { role: 'assistant', content: 'The road is long.', personaId: 'p_mira', at: 2 }], ...conv },
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate((tab) => document.querySelector(`.mode-tab[data-mode="${tab}"]`)?.click(), tab);
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("The mill road")');
  await expect(app.locator('#messages')).toContainText('The road is long.');
}
const saved = (app, id = 'c718') => app.evaluate((id) => new Promise((res) => (globalThis.__ocmChatReq(id).onsuccess = (e) => res(e.target.result))), id);
const settings = (app) => app.evaluate(() => new Promise((r) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (e) => r(e.target.result));
}));
const lastReply = (app) => app.locator('#messages > .msg.assistant').last();
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'));
const entry = (id, name, content, more = {}) => ({ id, name, keys: [name], content, enabled: true, ...more });
const quiet = { storyMemory: false, learn: false };

test.describe('what a reply is asked with', () => {
  test.use({
    appSettings: {
      prefs: { ...quiet, rpMain: "Prices stand in $$, and $' too." },
      personas: [character('p_mira', 'Mira', { lorebookId: 'lb', card: { system_prompt: '{{original}} Keep it short.' } })],
      lorebooks: [{ id: 'lb', name: 'Valley', scanDepth: 1, entries: [entry('e1', 'mill', 'The mill burnt down.'), entry('e2', 'you', 'The guest is known here.', { keys: ['{{user}}'] }), entry('e3', 'lantern', 'The lantern is blue.')] }],
    },
  });
  test('scan depth 1 is your last message; {{user}} works as a key; $ stays in a prompt', async ({ app }) => {
    const asked = await answers(app, { reply: (r) => r.fulfill(sse('Smoke rises there.')) });
    await open(app, {});
    await send(app, 'Alex walks to the mill.');
    const [text] = asked('reply');
    expect(text).toContain('The mill burnt down.');
    expect(text).toContain('The guest is known here.');
    expect(text).toContain("Prices stand in $$, and $' too. Keep it short.");
    expect(text).not.toContain('The lantern is blue.');
  });
});

test.describe('hidden messages', () => {
  test.use({ appSettings: { prefs: { ...quiet, tracker: true }, personas: [character('p_mira', 'Mira', { lorebookId: 'lb' })], lorebooks: [{ id: 'lb', name: 'Valley', scanDepth: 4, entries: [entry('e3', 'lantern', 'The lamp is blue.')] }] } });
  test('a message hidden from the AI starts no lorebook entry and is not read for the scene sheet', async ({ app }) => {
    const asked = await answers(app, { reply: (r) => r.fulfill(sse('Smoke rises there.')), [TRACKER]: (r) => r.fulfill(sse('Location: the road')) });
    await open(app, { messages: [{ role: 'user', content: 'My secret lantern plan.', at: 1, hidden: true }, { role: 'assistant', content: 'The road is long.', personaId: 'p_mira', at: 2 }] });
    await send(app, 'We walk.');
    await expect.poll(() => asked(TRACKER).length).toBe(1);
    expect(asked('reply')[0]).not.toContain('The lamp is blue.');
    expect(asked(TRACKER)[0]).not.toContain('secret lantern');
  });
});

test.describe('scene sheet', () => {
  test.use({ appSettings: { prefs: { ...quiet, tracker: true }, personas: [character('p_mira', 'Mira')] } });
  test('a reply that ends while the sheet is being written is read, too', async ({ app }) => {
    const held = [];
    const asked = await answers(app, { reply: (r, b) => r.fulfill(sse(/Second/.test(b.messages.at(-1).content + b.messages.at(-2)?.content) ? 'They reach the bridge.' : 'They rest.')), [TRACKER]: (r) => (held.length ? r.fulfill(sse('Location: the bridge')) : void held.push(r)) });
    await open(app, {});
    await send(app, 'First we rest.');
    await expect.poll(() => held.length).toBe(1);
    await send(app, 'Second, the bridge.');
    await held[0].fulfill(sse('Location: the camp'));
    await expect.poll(async () => (await saved(app))?.tracker?.text || '').toContain('the bridge');
    expect(asked(TRACKER)).toHaveLength(2);
  });
  test('a sheet that comes while the next reply is written stays when that one is retried', async ({ app }) => {
    const sheets = [];
    let reply = null;
    let n = 0;
    const asked = await answers(app, { reply: (r) => (++n === 2 ? void (reply = r) : r.fulfill(sse('They rest at reply ' + n))), [TRACKER]: (r) => (sheets.length ? r.fulfill(sse('')) : void sheets.push(r)) });
    await open(app, {});
    await send(app, 'First we rest.');
    await expect.poll(() => sheets.length).toBe(1);
    await app.fill('#input', 'We go on.');
    await app.click('#send-btn');
    await expect.poll(() => !!reply).toBe(true);
    await sheets[0].fulfill(sse('Location: the old camp'));
    await expect.poll(async () => (await saved(app))?.tracker?.text || '').toContain('old camp');
    await reply.fulfill(sse('They walk.'));
    await idle(app);
    await lastReply(app).locator('.act-more').click();
    await app.click('#mm-retry');
    await expect(lastReply(app).locator('.pager-num')).toHaveText('2/2');
    await idle(app);
    expect(asked('reply').at(-1)).toContain('the old camp');
  });
});

test.describe('scene sheet and Retry', () => {
  test.use({ appSettings: { prefs: { ...quiet, tracker: true }, personas: [character('p_mira', 'Mira')] } });
  test('a retry while the sheet is written asks for it once more, not twice', async ({ app }) => {
    const held = [];
    let n = 0;
    const asked = await answers(app, { reply: (r) => r.fulfill(sse(`They rest, take ${++n}.`)), [TRACKER]: (r) => (held.length ? r.fulfill(sse('Location: the bridge')) : void held.push(r)) });
    await open(app, {});
    await send(app, 'First we rest.');
    await expect.poll(() => held.length).toBe(1);
    await lastReply(app).locator('.act-more').click();
    await app.click('#mm-retry');
    await expect(lastReply(app)).toContainText('take 2');
    await idle(app);
    await app.waitForTimeout(2500); // its own look at the sheet is asked for by then
    await held[0].fulfill(sse('Location: the camp'));
    await expect.poll(async () => (await saved(app))?.tracker?.text || '').toContain('the bridge');
    await app.waitForTimeout(1200);
    expect(asked(TRACKER)).toHaveLength(2);
    expect(asked(TRACKER)[1]).toContain('take 2');
  });
});

test.describe('living lorebook', () => {
  test.use({
    appSettings: {
      prefs: { ...quiet, livingLore: true, livingEvery: '2' },
      personas: [character('p_mira', 'Mira')],
      lorebooks: [{ id: 'lb_own', name: 'Road – living lore', chatId: 'c718', living: true, entries: [entry('d1', 'Daniel', 'Daniel is the miller.'), entry('d2', 'Greta', 'Greta sells maps.')] }],
    },
  });
  const update = JSON.stringify({ changes: [{ op: 'update', name: 'Daniel', keys: ['Daniel'], content: 'Daniel left the mill.' }, { op: 'update', name: 'Greta', keys: ['Greta'], content: 'Greta has moved away.' }] });
  test('an entry you change or delete while the lorebook is being updated stays as you left it', async ({ app }) => {
    let held = null;
    await answers(app, { [LORE]: (r) => void (held = r) });
    await open(app, { lorebookIds: ['lb_own'], livingLore: true });
    await app.click('#persona-name-btn');
    await app.click('#living-box summary');
    await app.click('#living-update');
    await expect.poll(() => !!held).toBe(true);
    await app.evaluate(() => document.querySelector('#open-lorebooks').click());
    await app.click('#lb-list .persona-item');
    await app.locator('.lore-entry textarea').first().fill('Daniel is my own cousin.');
    await app.locator('.lore-entry').nth(1).locator('[aria-label="Delete"], [title="Delete"]').first().click();
    await app.click('#lb-save');
    await held.fulfill(sse(update));
    await expect(app.locator('#living-update')).toBeEnabled();
    await app.waitForTimeout(400);
    const book = (await settings(app)).lorebooks.find((b) => b.id === 'lb_own');
    expect(book.entries.map((e) => e.content)).toEqual(['Daniel is my own cousin.']);
  });
  test('an entry you change meanwhile is not written over by the next look at the same messages', async ({ app }) => {
    let held = null;
    await answers(app, { [LORE]: (r) => void (held = r) });
    await open(app, { lorebookIds: ['lb_own'], livingLore: true });
    await app.click('#persona-name-btn');
    await app.click('#living-box summary');
    await app.click('#living-update');
    await expect.poll(() => !!held).toBe(true);
    await app.evaluate(() => document.querySelector('#open-lorebooks').click());
    await app.click('#lb-list .persona-item');
    await app.locator('.lore-entry textarea').first().fill('Daniel is my own cousin.');
    await app.click('#lb-save');
    await held.fulfill(sse(update));
    await expect(app.locator('#living-update')).toBeEnabled();
    await expect.poll(async () => (await saved(app)).livingUpto).toBe(2);
    expect((await settings(app)).lorebooks.find((b) => b.id === 'lb_own').entries.map((e) => e.content)).toEqual(['Daniel is my own cousin.', 'Greta has moved away.']);
  });
  test('an entry you delete meanwhile does not come back from the same messages', async ({ app }) => {
    let held = null;
    const asked = await answers(app, { [LORE]: (r) => (held ? r.fulfill(sse(JSON.stringify({ changes: [{ op: 'add', name: 'Greta', keys: ['Greta'], content: 'Greta has moved away.' }] }))) : void (held = r)) });
    await open(app, { lorebookIds: ['lb_own'], livingLore: true });
    await app.click('#persona-name-btn');
    await app.click('#living-box summary');
    await app.click('#living-update');
    await expect.poll(() => !!held).toBe(true);
    await app.evaluate(() => document.querySelector('#open-lorebooks').click());
    await app.click('#lb-list .persona-item');
    await app.locator('.lore-entry').nth(1).locator('[aria-label="Delete"], [title="Delete"]').first().click();
    await app.click('#lb-save');
    await held.fulfill(sse(JSON.stringify({ changes: [{ op: 'update', name: 'Greta', keys: ['Greta'], content: 'Greta has moved away.' }] })));
    await expect(app.locator('#living-update')).toBeEnabled();
    await expect.poll(async () => (await saved(app)).livingUpto).toBe(2);
    expect(asked(LORE)).toHaveLength(1);
    expect((await settings(app)).lorebooks.find((b) => b.id === 'lb_own').entries.map((e) => e.name)).toEqual(['Daniel']);
  });
  test('a look that fails loses nothing: the next one has those messages, and why is said (725)', async ({ app }) => {
    let fails = true;
    const asked = await answers(app, { [LORE]: (r) => (fails ? r.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"error":{"message":"No such model"}}' }) : r.fulfill(sse(update))) });
    await open(app, { lorebookIds: ['lb_own'], livingLore: true });
    await app.click('#persona-name-btn');
    await app.click('#living-box summary');
    await app.click('#living-update');
    await expect(app.locator('#toast')).toContainText('update failed');
    await expect(app.locator('#living-update')).toBeEnabled();
    await expect(app.locator('#toast')).not.toContainText('Nothing');
    expect((await saved(app)).livingUpto || 0).toBe(0);
    fails = false;
    await app.click('#living-update');
    await expect.poll(async () => (await saved(app)).livingUpto).toBe(2);
    expect(asked(LORE).at(-1)).toContain('The road is long.');
  });
  test('messages after a deleted part are read for the lorebook', async ({ app }) => {
    const asked = await answers(app, { reply: (r) => r.fulfill(sse('Yes, they say.')), [LORE]: (r) => r.fulfill(sse('{"changes":[]}')) });
    await open(app, { lorebookIds: ['lb_own'], livingLore: true });
    await send(app, 'One.');
    await send(app, 'Two.');
    await expect.poll(() => asked(LORE).length).toBe(1);
    await app.waitForTimeout(300);
    app.on('dialog', (d) => d.accept());
    await app.locator('#messages > .msg.user').nth(1).locator('.act-more').click();
    await app.click('#mm-delete-after');
    await expect(app.locator('#messages > .msg')).toHaveCount(2);
    await send(app, 'Tomas the smith joins us.');
    await send(app, 'Four.');
    await expect.poll(() => asked(LORE).length).toBe(2);
    expect(asked(LORE)[1]).toContain('Tomas the smith joins us.');
  });
});

test.describe('fork from an earlier message', () => {
  const at = 1000;
  const mem = { id: 'm_later', text: 'Alex lost the map.', scope: 'p_mira', conv: 'c718', source: 'c718', createdAt: 5, updatedAt: 5 };
  const own = { id: 'm_mine', text: 'Mira is brave.', scope: 'p_mira', source: 'manual', createdAt: 5, updatedAt: 5 };
  const e2 = entry('d2', 'Greta', 'Greta sells maps.');
  test.use({
    appSettings: {
      prefs: quiet,
      personas: [character('p_mira', 'Mira')],
      memories: [mem, own],
      lorebooks: [{ id: 'lb_own', name: 'Road – living lore', chatId: 'c718', living: true, entries: [entry('d1', 'Daniel', 'Daniel left the mill.'), e2] }],
    },
  });
  test('it knows nothing of what came later: scene sheet, lorebook, memories; the original keeps all', async ({ app }) => {
    const sheet = (text, t, upto) => ({ text, at: t, upto });
    const m = (role, content, i, more = {}) => ({ role, content, at: at + i, ...(role === 'assistant' ? { personaId: 'p_mira' } : {}), ...more });
    const s1 = sheet('Location: the road', 10, 2);
    const s2 = sheet('Location: the burnt mill', 20, 4);
    const story1 = { text: '- They set out.', upto: 2, at: 11 };
    const story2 = { text: '- They set out.\n- The mill burnt.', upto: 4, at: 21 };
    await open(app, {
      lorebookIds: ['lb_own'],
      trackerOn: true,
      tracker: s2,
      vars: { Location: 'the burnt mill', location: 'the burnt mill' },
      story: story2,
      messages: [
        m('user', 'We set out.', 1),
        m('assistant', 'The road is long.', 2, { trackerLog: { before: null, after: s1 }, storyLog: { before: null, after: story1 } }),
        m('user', 'We reach the mill.', 3),
        m('assistant', 'It has burnt down.', 4, {
          trackerLog: { before: s1, after: s2 },
          storyLog: { before: story1, after: story2 },
          loreChanges: [{ op: 'update', id: 'd1', name: 'Daniel', book: 'lb_own', before: { content: 'Daniel is the miller.', keys: ['Daniel'] }, after: { content: 'Daniel left the mill.', keys: ['Daniel'] } }, { op: 'add', id: 'd2', name: 'Greta', book: 'lb_own', entry: e2 }],
          memoryLog: { added: [mem], updated: [{ id: 'm_mine', before: 'Mira is shy.', after: 'Mira is brave.' }], removed: [], room: true },
        }),
      ],
    });
    await app.locator('#messages > .msg.assistant').first().locator('.act-more').click();
    await app.click('#mm-branch');
    await expect(app.locator('#toast')).toContainText('Forked');
    await app.waitForTimeout(300);
    const s = await settings(app);
    const chats = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
    const fork = chats.find((c) => c.id !== 'c718');
    expect(fork.messages).toHaveLength(2);
    expect(fork.tracker?.text).toBe('Location: the road');
    expect(fork.vars.Location).toBe('the road');
    expect(fork.story?.text).toBe('- They set out.');
    const text = (id) => s.lorebooks.find((b) => b.chatId === id).entries.map((e) => e.content);
    expect(text(fork.id)).toEqual(['Daniel is the miller.']);
    expect(s.memories.filter((x) => x.conv === fork.id)).toEqual([]);
    // the original
    expect(text('c718')).toEqual(['Daniel left the mill.', 'Greta sells maps.']);
    expect(s.memories.find((x) => x.id === 'm_later')?.text).toBe('Alex lost the map.');
    expect(s.memories.find((x) => x.id === 'm_mine')?.text).toBe('Mira is brave.');
    expect((await saved(app)).tracker.text).toBe('Location: the burnt mill');
  });
});

test.describe('fork: memories that came and went', () => {
  test.use({ appSettings: { prefs: quiet, personas: [character('p_mira', 'Mira')], memories: [] } });
  test('one added later and dropped later still does not come back; one it had is as it was', async ({ app }) => {
    const mem = (id, text) => ({ id, text, scope: 'p_mira', conv: 'c718', source: 'c718', createdAt: 5, updatedAt: 5 });
    const log = (more) => ({ memoryLog: { added: [], updated: [], removed: [], room: true, ...more } });
    const m = (role, content, i, more = {}) => ({ role, content, at: 1000 + i, ...(role === 'assistant' ? { personaId: 'p_mira' } : {}), ...more });
    await open(app, {
      messages: [
        m('user', 'We set out.', 1),
        m('assistant', 'The road is long.', 2, log({ added: [mem('m_map', 'Alex has a map.')] })),
        m('user', 'We reach the mill.', 3),
        m('assistant', 'It has burnt down.', 4, log({ added: [mem('m_mill', 'The mill burnt.')], updated: [{ id: 'm_map', before: 'Alex has a map.', after: 'Alex lost the map.' }] })),
        m('user', 'We rest.', 5),
        m('assistant', 'They sleep.', 6, log({ removed: [mem('m_mill', 'The mill burnt.'), mem('m_map', 'Alex lost the map.')] })),
      ],
    });
    await app.locator('#messages > .msg.assistant').first().locator('.act-more').click();
    await app.click('#mm-branch');
    await expect(app.locator('#toast')).toContainText('Forked');
    await app.waitForTimeout(300);
    const s = await settings(app);
    expect(s.memories.filter((x) => x.conv !== 'c718').map((x) => x.text)).toEqual(['Alex has a map.']);
    expect(s.memories.filter((x) => x.conv === 'c718')).toEqual([]);
  });
});

test.describe('what a fork does with its memories stays in the fork (725)', () => {
  const mem = (id, text) => ({ id, text, scope: 'p_mira', conv: 'c718', source: 'c718', createdAt: 5, updatedAt: 5 });
  const m = (role, content, i, more = {}) => ({ role, content, at: 1000 + i, ...(role === 'assistant' ? { personaId: 'p_mira' } : {}), ...more });
  test.use({ appSettings: { prefs: quiet, personas: [character('p_mira', 'Mira')], memories: [mem('m_burnt', 'The mill burnt.')] } });
  const texts = async (app, id) => (await settings(app)).memories.filter((x) => x.conv === id).map((x) => x.text);
  const other = async (app, not) => (await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))))).find((c) => !not.includes(c.id)).id;
  const fork = async (app, n) => {
    await app.locator('#messages > .msg.assistant').nth(n).locator('.act-more').click();
    await app.click('#mm-branch');
    await expect(app.locator('#toast')).toContainText('Forked');
    await app.waitForTimeout(300);
  };
  test('a retry, a swipe back, a fork of the fork', async ({ app }) => {
    await answers(app, { reply: (r) => r.fulfill(sse('It still turns.')) });
    await open(app, {
      messages: [
        m('user', 'We set out.', 1),
        m('assistant', 'The road is long.', 2, { memoryLog: { added: [mem('m_stands', 'The mill stands.')], updated: [], removed: [], room: true } }),
        m('user', 'We reach the mill.', 3),
        m('assistant', 'It has burnt down.', 4, { memoryLog: { added: [mem('m_burnt', 'The mill burnt.')], updated: [], removed: [mem('m_stands', 'The mill stands.')], room: true } }),
      ],
    });
    await fork(app, 1);
    const id = await other(app, ['c718']);
    expect(await texts(app, id)).toEqual(['The mill burnt.']);
    await lastReply(app).locator('.act-more').click();
    await app.click('#mm-retry');
    await expect(lastReply(app)).toContainText('It still turns.');
    await idle(app);
    await expect.poll(() => texts(app, id)).toEqual(['The mill stands.']);
    expect(await texts(app, 'c718')).toEqual(['The mill burnt.']);
    await lastReply(app).locator('.pager-btn >> nth=0').click();
    await expect(lastReply(app)).toContainText('It has burnt down.');
    await expect.poll(() => texts(app, id)).toEqual(['The mill burnt.']);
    expect(await texts(app, 'c718')).toEqual(['The mill burnt.']);
    await fork(app, 0);
    expect(await texts(app, await other(app, ['c718', id]))).toEqual(['The mill stands.']);
    expect(await texts(app, id)).toEqual(['The mill burnt.']);
    expect(await texts(app, 'c718')).toEqual(['The mill burnt.']);
  });
});
test.describe('fork of an ordinary chat', () => {
  const known = { id: 'm_g', text: 'Alex likes maps.', scope: 'p_plain', source: 'c718', createdAt: 5, updatedAt: 5 };
  test.use({ appSettings: { prefs: quiet, personas: [{ id: 'p_plain', name: 'Guide', prompt: 'You help.' }], memories: [known] } });
  test('what was learned about you stays, so those messages are not read again', async ({ app }) => {
    const m = (role, content, i, more = {}) => ({ role, content, at: 1000 + i, ...(role === 'assistant' ? { personaId: 'p_plain' } : {}), ...more });
    await open(app, {
      personaId: 'p_plain',
      learnedUpto: 4,
      messages: [m('user', 'I like maps.', 1), m('assistant', 'The road is long.', 2), m('user', 'Go on.', 3), m('assistant', 'Yes.', 4, { learnRange: [0, 4], memoryLog: { added: [known], updated: [], removed: [], room: true } })],
    }, 'chat');
    await app.locator('#messages > .msg.assistant').first().locator('.act-more').click();
    await app.click('#mm-branch');
    await expect(app.locator('#toast')).toContainText('Forked');
    await app.waitForTimeout(300);
    const chats = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
    expect(chats.find((c) => c.id !== 'c718').learnedUpto).toBe(2);
    expect((await settings(app)).memories.map((x) => x.text)).toEqual(['Alex likes maps.']);
  });
});

test.describe('group', () => {
  test.use({ appSettings: { prefs: quiet, personas: [character('p_mira', 'Mira'), character('p_tomas', 'Tomas'), character('p_oda', 'Oda')] } });
  const group = { members: ['p_mira', 'p_tomas', 'p_oda'], mode: 'all', name: '', scenario: '', mainId: null, sceneId: null };
  const start = async (app) => {
    let held = null;
    let n = 0;
    await answers(app, { reply: (r) => (++n === 1 ? void (held = r) : r.fulfill(sse(`Reply ${n}.`))) });
    await open(app, { group });
    await app.fill('#input', 'Who comes along?');
    await app.click('#send-btn');
    await expect.poll(() => !!held).toBe(true);
    await app.click('#persona-name-btn');
    return { go: () => held.fulfill(sse('I do.')), count: () => n };
  };
  test('a member taken out while another one answers does not answer any more', async ({ app }) => {
    const s = await start(app);
    await app.click('#ge-members .persona-item:has-text("Oda")');
    await app.click('#ge-save');
    await s.go();
    await expect(app.locator('#messages')).toContainText('Reply 2.');
    await app.waitForTimeout(700);
    await idle(app);
    expect(s.count()).toBe(2);
    expect((await saved(app)).messages.map((m) => m.personaId || 'you')).toEqual(['you', 'p_mira', 'you', 'p_mira', 'p_tomas']);
  });
  test('back to one persona while the first one answers: nobody else does', async ({ app }) => {
    const s = await start(app);
    await app.click('#ge-remove');
    await s.go();
    await expect(app.locator('#messages')).toContainText('I do.');
    await app.waitForTimeout(700);
    await idle(app);
    expect(s.count()).toBe(1);
    await closeSheets(app);
  });
  // while the app still chooses who speaks
  const choosing = async (app, members = group.members) => {
    let held = null;
    let n = 0;
    const asked = await answers(app, { 'You moderate a group chat': (r) => void (held = r), reply: (r) => r.fulfill(sse(`Reply ${++n}.`)) });
    await open(app, { group: { ...group, members, mode: 'auto' } });
    await app.fill('#input', 'Who comes along?');
    await app.click('#send-btn');
    await expect.poll(() => !!held).toBe(true);
    await app.click('#persona-name-btn');
    return { choose: (name) => held.fulfill(sse(JSON.stringify({ speakers: [name] }))), asked };
  };
  const speakers = async (app) => (await saved(app)).messages.slice(2).map((m) => m.personaId || 'you');
  test('back to one persona while it is chosen who speaks: that one answers', async ({ app }) => {
    const s = await choosing(app);
    await app.click('#ge-remove');
    await s.choose('Tomas');
    await expect(app.locator('#messages')).toContainText('Reply 1.');
    await idle(app);
    await expect.poll(() => speakers(app)).toEqual(['you', 'p_mira']);
    expect(s.asked('reply')).toHaveLength(1);
  });
  test('the only one chosen was taken out meanwhile: another one answers', async ({ app }) => {
    const s = await choosing(app);
    await app.click('#ge-members .persona-item:has-text("Oda")');
    await app.click('#ge-save');
    await s.choose('Oda');
    await expect(app.locator('#messages')).toContainText('Reply 1.');
    await idle(app);
    await expect.poll(() => speakers(app)).toEqual(['you', 'p_mira']);
  });
});
