import { test, expect } from './helpers.js';

// less work while a reply is written (research/13-stream-chunks.md): no hidden spinner; and how the end of the reply is
// followed

/** A reply whose pieces come when the test says so: __piece(text), then __end(). */
const held = () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions') || !String(init?.body).includes('HELDREPLY')) return real(url, init);
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        const say = (o) => c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [o] })}\n\n`));
        globalThis.__piece = (t) => say({ delta: { content: t } });
        globalThis.__end = () => {
          say({ delta: {}, finish_reason: 'stop' });
          c.enqueue(enc.encode('data: [DONE]\n\n'));
          c.close();
        };
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  // the frames in which the chat's height was read
  let frame = 0;
  const tick = () => (frame++, requestAnimationFrame(tick));
  requestAnimationFrame(tick);
  globalThis.__reads = new Set();
  const d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight');
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    ...d,
    get() {
      if (this.id === 'messages') globalThis.__reads.add(frame);
      return d.get.call(this);
    },
  });
};

async function start(app) {
  await app.addInitScript(held);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'HELDREPLY please');
  await app.click('#send-btn');
  await app.waitForFunction(() => globalThis.__piece);
}
const para = (i) => `Paragraph ${i}. ` + 'Some text that wraps over a few lines on a phone screen. '.repeat(5) + '\n\n';
async function piece(app, text, seen) {
  await app.evaluate((t) => globalThis.__piece(t), text);
  await expect(app.locator('.msg.streaming-msg')).toContainText(seen);
}
const gap = (app) => app.evaluate(() => { const m = document.getElementById('messages'); return Math.round(m.scrollHeight - m.scrollTop - m.clientHeight); });
const spins = (app) => app.evaluate(() => document.getAnimations().filter((a) => a.animationName === 'runspin' && a.effect.target.closest('#drawer')).length);
/** In how many frames the height was read after one piece, with nothing after it. */
async function framesAfterPiece(app) {
  await app.waitForTimeout(700); // what came before is over
  await app.evaluate(() => globalThis.__reads.clear());
  await piece(app, 'And one more piece.', 'one more piece');
  await app.waitForTimeout(700);
  return app.evaluate(() => globalThis.__reads.size);
}
async function fill(app) {
  for (let i = 0; i < 8; i++) await piece(app, para(i), `Paragraph ${i}.`);
}

test('the shut drawer has no turning spinner while a reply is written; the open one has', async ({ app }) => {
  await start(app);
  await piece(app, 'Hello', 'Hello');
  await expect(app.locator('#drawer .run-spin')).toHaveCount(1); // it is there, out of sight
  expect(await spins(app)).toBe(0);
  await app.click('#menu-btn');
  await expect.poll(() => spins(app)).toBe(1);
  await app.evaluate(() => document.querySelector('.scrim').click());
  await expect.poll(() => spins(app)).toBe(0);
  // a wide screen: the drawer is always open, without its class
  await app.setViewportSize({ width: 1000, height: 800 });
  await expect.poll(() => spins(app)).toBe(1);
});

test('the end is followed while a reply is written: long text, the keyboard, a table, code and its colours', async ({ app }) => {
  await start(app);
  await fill(app);
  await expect.poll(() => gap(app)).toBeLessThan(3);

  const { width, height } = app.viewportSize();
  await app.setViewportSize({ width, height: height - 300 });
  await expect.poll(() => app.evaluate(() => innerHeight)).toBe(height - 300);
  await expect.poll(() => gap(app)).toBeLessThan(3);
  await app.setViewportSize({ width, height });

  // a table and code, and the end of the reply, where the code gets its colours
  await piece(app, '\n\n| a | b |\n|---|---|\n' + '| 1 | last cell |\n'.repeat(12), 'last cell');
  await expect.poll(() => gap(app)).toBeLessThan(3);
  await piece(app, '\n```js\n' + 'const x = compute(1);\n'.repeat(12) + '```\n\nAfter it.', 'After it.');
  await expect.poll(() => gap(app)).toBeLessThan(3);
  await app.evaluate(() => globalThis.__end());
  await expect(app.locator('.msg.assistant .hljs-keyword').first()).toBeVisible();
  await app.waitForTimeout(400);
  expect(await gap(app)).toBeLessThan(3);
});

test('a height that changes late does not move what you scrolled up to', async ({ app }) => {
  await start(app);
  await fill(app);
  await app.waitForTimeout(400);
  const top = await app.evaluate(() => {
    const m = document.getElementById('messages');
    m.dispatchEvent(new WheelEvent('wheel', { deltaY: -400 }));
    m.scrollTop -= 400;
    return m.scrollTop;
  });
  await app.evaluate(() => {
    const d = document.createElement('div');
    d.style.height = '300px';
    document.querySelector('.msg.streaming-msg .md').append(d);
  });
  await app.waitForTimeout(300);
  expect(await app.evaluate(() => document.getElementById('messages').scrollTop)).toBe(top);
});

test('the end is looked at for 13 frames after a piece, and the spinner rests', async ({ app }) => {
  await start(app);
  await fill(app);
  expect(await spins(app)).toBe(0);
  expect(await framesAfterPiece(app)).toBeGreaterThan(9);
  await expect.poll(() => gap(app)).toBeLessThan(3);
});
