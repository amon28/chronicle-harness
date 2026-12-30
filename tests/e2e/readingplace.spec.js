import { test, expect, send } from './helpers.js';

// A chat opens where you stopped reading. Opening one draws only its newest 8 messages, so a place further up was not
// found, and the chat opened at its end.
const START = Date.now() - 1e6;
/** A chat of n messages; every reply a few lines, some much longer. */
const chat = (id, n, more = {}, each = () => ({})) => ({
  id,
  title: `Chat ${id}`,
  createdAt: START,
  updatedAt: START,
  personaId: 'general',
  messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${id} message ${i}. ` + (i % 2 ? 'Some words that wrap over a few lines on a phone screen. '.repeat(4 + (i % 5) * 6) : 'A question?'), at: START + i, ...each(i) })),
  ...more,
});
async function seed(app, ...chats) {
  await app.evaluate(
    (list) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          list.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = res;
        };
      }),
    chats,
  );
  await restart(app);
}
const restart = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const open = async (app, id) => {
  await app.click('#menu-btn');
  await app.click(`.conv-title:has-text("Chat ${id}")`);
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(app.locator('#messages > .msg').last()).toBeAttached();
  await app.waitForTimeout(900); // also after the older messages that load by themselves
};
/** The message at the top of the chat, how far its top is from there, and how far the end is. */
const place = (app) =>
  app.evaluate(() => {
    const m = document.getElementById('messages');
    const top = m.getBoundingClientRect().top;
    const n = [...m.querySelectorAll(':scope > .msg[data-mi]')].find((x) => x.getBoundingClientRect().bottom > top + 8);
    return { at: Number(n?.dataset.mi), off: Math.round((n?.getBoundingClientRect().top ?? 0) - top), end: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight), drawn: m.querySelectorAll(':scope > .msg[data-mi]').length };
  });
/** Read up to message i, as with the finger: older messages load on the way. */
const readAt = async (app, i) => {
  await app.evaluate(async (i) => {
    const m = document.getElementById('messages');
    const node = () => m.querySelector(`:scope > .msg[data-mi="${i}"]`);
    for (let k = 0; k < 200 && !node(); k++) {
      m.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 50));
    }
    for (let k = 0; k < 6; k++) {
      node().scrollIntoView({ block: 'start' });
      await new Promise((r) => setTimeout(r, 100));
    }
  }, i);
  expect((await place(app)).at).toBe(i);
};
const isAt = async (app, i) => {
  const p = await place(app);
  expect(p, JSON.stringify(p)).toMatchObject({ at: i });
  expect(Math.abs(p.off), JSON.stringify(p)).toBeLessThan(4);
};
const atEnd = async (app) => expect((await place(app)).end).toBeLessThan(30);

for (const [kind, more, each, prefs] of [
  ['a plain chat', {}, undefined],
  ['a roleplay', { personaId: 'roleplay' }, (i) => (i % 2 ? { personaId: 'roleplay', content: `*She looks up.* "Message ${i}, then." ` + '*The rain goes on.* "Stay a while." '.repeat(12) } : {}), { mode: 'rp' }],
  ['an agent chat', { tools: true }, (i) => (i % 2 ? { rounds: [{ content: `Looking at part ${i}.`, calls: [{ id: `c${i}`, name: 'read_file', args: { path: 'a.txt' }, status: 'done', result: 'line\n'.repeat(40) }] }] } : {})],
])
  test.describe(kind, () => {
    test.use({ appSettings: { prefs: prefs || {} } });
    test('left at message 22 of 40 opens there, each time you come back', async ({ app }) => {
      await seed(app, chat('one', 40, more, each), chat('two', 40, more, each));
      await open(app, 'one');
      await atEnd(app);
      await readAt(app, 22);
      await open(app, 'two'); // never left anywhere: at its end
      await atEnd(app);
      await readAt(app, 13);
      await open(app, 'one');
      await isAt(app, 22);
      await expect(app.locator('#jump-btn')).toBeVisible();
      await open(app, 'two');
      await isAt(app, 13);
      await open(app, 'one');
      await isAt(app, 22);
      await app.click('#jump-btn');
      await expect.poll(async () => (await place(app)).end).toBeLessThan(30);
      await open(app, 'two');
      await open(app, 'one'); // left at its end
      await atEnd(app);
    });
  });

test('a chat opens where you were reading after the app was closed, and at its end when you had read to the end', async ({ app }) => {
  await seed(app, chat('one', 40), chat('two', 10));
  await open(app, 'one');
  await readAt(app, 22);
  await restart(app);
  await open(app, 'one');
  await isAt(app, 22);
  await app.click('#jump-btn');
  await expect.poll(async () => (await place(app)).end).toBeLessThan(30);
  await restart(app); // the place from before is not where you are any more
  await open(app, 'one');
  await atEnd(app);
});

test.describe('while a reply is written', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('the chat opens at your place, with the reply still running and when it has ended', async ({ app }) => {
    await seed(app, chat('one', 40), chat('two', 10));
    await open(app, 'one');
    await app.fill('#input', 'STEPSTHENSLOW please');
    await app.click('#send-btn');
    await app.waitForFunction(() => /Answer paragraph 2\./.test(document.querySelector('#messages')?.innerText || ''), null, { timeout: 30000 });
    await app.evaluate(() => document.getElementById('messages').dispatchEvent(new WheelEvent('wheel', { deltaY: -400 })));
    await readAt(app, 22);
    await open(app, 'two');
    await open(app, 'one');
    expect(await app.evaluate(() => document.body.classList.contains('streaming'))).toBe(true);
    await isAt(app, 22);
    await app.waitForTimeout(1500); // it does not follow the reply
    await isAt(app, 22);
    await open(app, 'two');
    await expect(app.locator('.conv-item:has-text("Chat one") .spin, .conv-item:has-text("Chat one") .conv-spin')).toHaveCount(0, { timeout: 30000 });
    await app.waitForTimeout(9000); // it ends while you are away
    await open(app, 'one');
    expect(await app.evaluate(() => document.body.classList.contains('streaming'))).toBe(false);
    await isAt(app, 22);
    await expect(app.locator('#messages')).toContainText('Answer paragraph 39.');
    await app.click('#jump-btn');
    await send(app, 'hello'); // sent: the place is behind you
    await open(app, 'two');
    await open(app, 'one');
    await atEnd(app);
  });
});

test('a place very far up is not gone to: the chat opens at its end, with few messages drawn', async ({ app }) => {
  await seed(app, chat('one', 160), chat('two', 10));
  await open(app, 'one');
  await readAt(app, 40);
  await open(app, 'two');
  await open(app, 'one');
  await atEnd(app);
  expect((await place(app)).drawn).toBeLessThanOrEqual(48);
});

test('a place whose message is gone: the chat opens at its end', async ({ app }) => {
  await seed(app, chat('one', 40), chat('two', 10));
  await open(app, 'one');
  await readAt(app, 30);
  await open(app, 'two');
  await seed(app, chat('one', 24)); // the messages from 24 on were deleted
  await open(app, 'one');
  await atEnd(app);
  expect((await place(app)).at).toBeGreaterThan(18);
});

test('pictures above your place that load late do not move it', async ({ app }) => {
  let let_go;
  const held = new Promise((r) => (let_go = r));
  let asked = 0;
  await app.route('https://pics.test/**', async (r) => {
    asked++;
    await held;
    await r.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="150" height="150"><rect width="150" height="150" fill="teal"/></svg>' });
  });
  await seed(app, chat('one', 40, {}, (i) => (i % 2 ? {} : { images: [`https://pics.test/${i}.svg`] })), chat('two', 10));
  await open(app, 'one');
  await readAt(app, 23);
  await open(app, 'two');
  await open(app, 'one');
  await isAt(app, 23);
  let_go();
  await app.waitForFunction(() => [...document.querySelectorAll('#messages img')].some((i) => i.naturalWidth === 150));
  await app.waitForTimeout(600);
  expect(asked).toBeGreaterThan(0);
  await isAt(app, 23);
});

test('the story map goes to a message further up than what is drawn', async ({ app }) => {
  await seed(app, chat('one', 60, {}, (i) => (i === 11 ? { alts: [{ content: 'one way', at: START }, { content: 'another way', at: START }], altIndex: 0, content: 'one way' } : {})));
  await open(app, 'one');
  await app.click('#persona-name-btn');
  await app.click('#chat-map');
  await app.locator('#smap-alts .smap-opt.current').click();
  await app.waitForTimeout(700);
  await expect(app.locator('#messages > .msg[data-mi="11"]')).toBeInViewport();
});

test.describe('found in review', () => {
  const link = (app, ...ids) => app.evaluate((ids) => void ids.forEach((id) => globalThis.__ocmDeepLink(`chronicle://open?conv=${id}`)), ids);
  const hideAndBack = (app) =>
    app.evaluate(() => {
      for (const v of [true, false]) {
        Object.defineProperty(document, 'hidden', { value: v, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
  const kept = (app, id) => app.evaluate((id) => JSON.parse(localStorage.getItem('ocm_chatstate') || '{}')[id] || null, id);

  for (const mod of [false, true])
    test(`opened from a notification as the app starts${mod ? ', with a mod that adds a button' : ''}: it stays at your place`, async ({ app }) => {
      if (mod)
        expect(
          await app.evaluate(async () => {
          const done = globalThis.__ocmMods.confirmInstall({ manifest: { id: 'hey-mod', name: 'Hey mod', version: '1.0.0', permissions: ['buttons', 'chat'] }, code: "mod.button({ name: 'hey', place: 'message', label: 'Hey', run() {} })" });
          document.querySelector('#mi-go').click();
          return (await done).ok;
          }),
        ).toBe(true);
      await seed(app, chat('one', 40), chat('two', 10));
      await open(app, 'one');
      await readAt(app, 22);
      await restart(app);
      await link(app, 'one');
      await app.waitForTimeout(2500);
      if (mod) await expect(app.locator('#messages .mod-act').first()).toBeAttached();
      await isAt(app, 22);
    });

  test('read to the end with the keyboard open: it opens at its end', async ({ app }) => {
    await seed(app, chat('one', 40), chat('two', 10));
    await open(app, 'one');
    const { width, height } = app.viewportSize();
    await app.setViewportSize({ width, height: height - 320 }); // the keyboard: the view is shorter, and nothing scrolls
    await app.waitForTimeout(300);
    expect((await place(app)).end).toBeGreaterThan(250);
    await hideAndBack(app);
    expect(await kept(app, 'one')).toBe(null);
    await app.setViewportSize({ width, height });
    await restart(app);
    await open(app, 'one');
    await atEnd(app);
  });

  test('a tap on the chat that is open does not go back to an old place', async ({ app }) => {
    await seed(app, chat('one', 40), chat('two', 10));
    await open(app, 'one');
    await readAt(app, 22);
    await hideAndBack(app);
    await app.click('#jump-btn');
    await expect.poll(async () => (await place(app)).end).toBeLessThan(30);
    await open(app, 'one');
    await atEnd(app);
    await readAt(app, 25);
    await open(app, 'one');
    await isAt(app, 25);
  });

  test('left again at once, the place is not lost', async ({ app }) => {
    await seed(app, chat('one', 40), chat('two', 10));
    await open(app, 'one');
    await readAt(app, 22);
    await open(app, 'two');
    await link(app, 'one', 'two');
    await app.waitForTimeout(500);
    expect((await kept(app, 'one'))?.at).toBe(22);
    await open(app, 'one');
    await isAt(app, 22);
  });

  test('inside a long reply: as far down in it as you were', async ({ app }) => {
    await seed(app, chat('one', 40, {}, (i) => (i === 39 ? { content: 'A long reply, line by line.\n\n'.repeat(200) } : {})), chat('two', 10));
    await open(app, 'one');
    await readAt(app, 39);
    await app.evaluate(() => (document.getElementById('messages').scrollTop += 3000));
    await app.waitForTimeout(200);
    const was = await place(app);
    expect(was.off).toBeLessThan(-2500);
    await restart(app);
    await open(app, 'one');
    const now = await place(app);
    expect(now.at).toBe(39);
    expect(Math.abs(now.off - was.off)).toBeLessThan(6);
  });

  test('“Go to it in the chat” of a picture goes to the picture, not to your place', async ({ app }) => {
    const pic = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await seed(app, chat('one', 40, {}, (i) => (i === 34 ? { images: [pic] } : {})), chat('two', 10));
    await open(app, 'one');
    await readAt(app, 22);
    await open(app, 'two');
    await app.evaluate(() => document.querySelector('#odh-chats-go').click());
    await expect(app.locator('#odh-chats-grid button').first()).toBeAttached({ timeout: 15000 });
    await app.evaluate(() => document.querySelector('#odh-chats-grid button').click());
    await app.evaluate(() => document.querySelector('#odh-cgo').click());
    await app.waitForTimeout(900);
    await expect(app.locator('#messages > .msg[data-mi="34"]')).toBeInViewport();
  });
});
