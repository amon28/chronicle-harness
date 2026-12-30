import { test, expect } from './helpers.js';

// Scrolled far up in a long chat, every message on the way was drawn and stayed on the page until another chat was
// opened. Back at the end, all but the newest are taken off again; scrolling up draws them once more.
const START = Date.now() - 1e6;
const N = 120;
const WORDS = 'Some words that wrap over a few lines on a phone screen. ';
const chat = (id, n, each = () => ({})) => ({
  id,
  title: `Chat ${id}`,
  createdAt: START,
  updatedAt: START,
  personaId: 'general',
  messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${id} message ${i}. ` + (i % 2 ? WORDS.repeat(4 + (i % 5) * 4) : 'A question?'), at: START + i, ...each(i) })),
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
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const open = async (app, id) => {
  await app.click('#menu-btn');
  await app.click(`.conv-title:has-text("Chat ${id}")`);
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(app.locator('#messages > .msg').last()).toBeAttached();
  await app.waitForTimeout(900);
};
const drawn = (app) => app.evaluate(() => [...document.querySelectorAll('#messages > .msg[data-mi]')].map((x) => Number(x.dataset.mi)));
const upTo = (app, i) =>
  app.evaluate(async (i) => {
    const m = document.getElementById('messages');
    for (let k = 0; k < 200 && !m.querySelector(`:scope > .msg[data-mi="${i}"]`); k++) {
      m.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 50));
    }
    for (let k = 0; k < 4; k++) {
      m.querySelector(`:scope > .msg[data-mi="${i}"]`).scrollIntoView({ block: 'center' });
      await new Promise((r) => setTimeout(r, 100));
    }
  }, i);
/** Back to the end, and what is seen there: every place the last message has on screen until well after the trim. */
const back = (app, ms = 1500) =>
  app.evaluate(async (ms) => {
    document.getElementById('jump-btn').click();
    const m = document.getElementById('messages');
    const end = performance.now() + ms;
    const tops = new Set();
    let least = 1e9;
    for (let k = 0; k < 15; k++) await new Promise((r) => requestAnimationFrame(r)); // the end is found (follow)
    while (performance.now() < end) {
      tops.add(Math.round([...m.querySelectorAll(':scope > .msg')].at(-1).getBoundingClientRect().top));
      least = Math.min(least, m.querySelectorAll(':scope > .msg').length);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return { tops: [...tops], least, end: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight), older: m.querySelector(':scope > .older-msgs')?.textContent || '' };
  }, ms);
const from = (a, n = N) => Array.from({ length: n - a }, (_, k) => a + k);

test('back at the end, only the newest messages stay drawn; nothing moves, and scrolling up draws the rest again', async ({ app }) => {
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, 0);
  expect(await drawn(app)).toEqual(from(0));
  const b = await back(app);
  expect(await drawn(app)).toEqual(from(N - 24));
  expect(b.older).toBe(`↑ ${N - 24} earlier messages`);
  expect(b.tops, 'the last message stood still').toHaveLength(1);
  expect(b.end).toBeLessThan(3);
  await upTo(app, 0);
  expect(await drawn(app)).toEqual(from(0)); // each once, in order
  await back(app);
  expect(await drawn(app)).toEqual(from(N - 24));
});

test('a little way up is not worth it: 48 drawn stay', async ({ app }) => {
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, N - 40);
  expect(await drawn(app)).toEqual(from(N - 48));
  await back(app);
  expect(await drawn(app)).toEqual(from(N - 48));
});

test('while you are up there nothing goes, also when it was the end a moment ago', async ({ app }) => {
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, 0);
  await app.evaluate(async () => {
    const m = document.getElementById('messages');
    document.getElementById('jump-btn').click();
    await new Promise((r) => setTimeout(r, 120));
    m.scrollTop -= 900; // up again at once
  });
  await app.waitForTimeout(1000);
  expect(await drawn(app)).toEqual(from(0));
});

test.describe('what is in use stays, and all after it', () => {
  const code = '```js\n' + 'let a = 1;\n'.repeat(60) + '```';
  const it = (name, each, use, check) =>
    test(name, async ({ app }) => {
      await seed(app, chat('one', N, (i) => (i === 41 ? each : {})));
      await open(app, 'one');
      await upTo(app, 0);
      await upTo(app, 41);
      const m = app.locator('#messages > .msg[data-mi="41"]');
      await use(m, app);
      await back(app);
      expect(await drawn(app)).toEqual(from(41));
      await check(m, app);
    });
  it('a thinking box you opened', { reasoning: 'I thought about it.' }, (m) => m.locator('.reasoning > summary').click(), (m) => expect(m.locator('.reasoning')).toHaveAttribute('open', ''));
  it('a long code box you opened', { content: code }, (m) => m.locator('[data-expand]').click(), (m) => expect(m.locator('.code-wrap')).toHaveClass(/expanded/));
  it('a reply you are editing', {}, async (m) => {
    await m.locator('button[aria-label="Edit"]').click();
    await m.locator('textarea').fill('half a thought');
  }, (m) => expect(m.locator('textarea')).toHaveValue('half a thought'));
  it('words you selected', {}, (m) => m.evaluate((n) => getSelection().selectAllChildren(n.querySelector('.md p'))), async (m, app) => expect(await app.evaluate(() => getSelection().toString())).toContain('one message 41'));
  it('a page in the reply (its state is its own)', {}, (m) => m.evaluate((n) => n.querySelector('.msg-col').append(document.createElement('iframe'))), (m) => expect(m.locator('iframe')).toHaveCount(1));
  it('a sound that was started', {}, (m) => m.evaluate((n) => {
    const a = document.createElement('audio');
    n.querySelector('.msg-col').append(a);
    a.dispatchEvent(new Event('play')); // (does not bubble)
  }), (m) => expect(m.locator('audio')).toHaveCount(1));

  test('a box opened in one of the newest messages stays open when newer ones have pushed it up and the chat was drawn again', async ({ app }) => {
    await seed(app, chat('one', N, (i) => (i === N - 3 ? { content: code } : {})));
    await open(app, 'one');
    await app.locator(`#messages > .msg[data-mi="${N - 3}"] [data-expand]`).click();
    await upTo(app, 0);
    await back(app);
    await expect(app.locator(`#messages > .msg[data-mi="${N - 3}"] .code-wrap`)).toHaveClass(/expanded/);
    expect(await drawn(app)).toEqual(from(N - 24));
  });
});

test('not under a finger: only after it is lifted', async ({ app }) => {
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, 0);
  const touch = (type) =>
    app.evaluate((type) => {
      const m = document.getElementById('messages');
      const t = new Touch({ identifier: 7, target: m, clientX: 100, clientY: 300 });
      m.dispatchEvent(new TouchEvent(type, { bubbles: true, touches: type === 'touchend' ? [] : [t], changedTouches: [t] }));
    }, type);
  await touch('touchstart');
  await app.evaluate(() => {
    const m = document.getElementById('messages');
    m.scrollTop = m.scrollHeight; // with the finger
  });
  await app.waitForTimeout(400);
  await app.evaluate(() => {
    const m = document.getElementById('messages');
    m.scrollTop = m.scrollHeight;
  });
  await app.waitForTimeout(1200);
  expect(await drawn(app)).toEqual(from(0));
  await touch('touchend');
  await expect.poll(() => drawn(app)).toEqual(from(N - 24));
});

test('search in the chat looks through all of it; what it drew goes when it is closed and you are at the end', async ({ app }) => {
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, 0);
  await back(app);
  await app.click('#chat-more-btn');
  await app.click('#cm-find');
  await app.fill('#find-input', 'one message');
  await expect(app.locator('#find-count')).toHaveText(`${N}/${N}`);
  await app.waitForTimeout(700); // it scrolls to the match
  await expect
    .poll(() =>
      app.evaluate(() => {
        const m = document.getElementById('messages');
        m.scrollTop = m.scrollHeight;
        return m.scrollHeight - m.scrollTop - m.clientHeight;
      }),
    )
    .toBeLessThan(3);
  await app.waitForTimeout(1000);
  await expect(app.locator('#jump-btn')).toBeHidden(); // it follows the end
  expect(await drawn(app)).toEqual(from(0));
  await app.click('#find-close');
  await back(app);
  await expect.poll(() => drawn(app)).toEqual(from(N - 24));
});

test('the story map still goes to a message that was taken off', async ({ app }) => {
  await seed(app, chat('one', N, (i) => (i === 11 ? { alts: [{ content: 'one way', at: START }, { content: 'another way', at: START }], altIndex: 0, content: 'one way' } : {})));
  await open(app, 'one');
  await upTo(app, 0);
  await back(app);
  expect(await drawn(app)).toEqual(from(N - 24));
  await app.click('#persona-name-btn');
  await app.click('#chat-map');
  await app.locator('#smap-alts .smap-opt.current').click();
  await app.waitForTimeout(1200);
  await expect(app.locator('#messages > .msg[data-mi="11"]')).toBeInViewport();
});

test('very short messages: as many stay as reach well above the screen, and it settles', async ({ app }) => {
  await seed(app, chat('one', 200, () => ({ role: 'user', content: 'ok' })));
  await open(app, 'one');
  await upTo(app, 0);
  await back(app, 2500);
  const now = await drawn(app);
  expect(now.length).toBeLessThan(120);
  const seen = await app.evaluate(async () => {
    const n = new Set();
    for (let k = 0; k < 120; k++) {
      n.add(document.querySelectorAll('#messages > .msg').length);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return [...n];
  });
  expect(seen).toEqual([now.length]);
});

test('switched off, it is as before: they stay drawn', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('speed:trim-top', '0'));
  await seed(app, chat('one', N));
  await open(app, 'one');
  await upTo(app, 0);
  await back(app);
  expect(await drawn(app)).toEqual(from(0));
});
