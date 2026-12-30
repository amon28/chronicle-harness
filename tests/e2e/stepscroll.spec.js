import { test, expect } from './helpers.js';

// A step's output that you opened and scrolled stays where it is: while the reply goes on, when it ends, and after it.
const fakes = () => {
  if (window !== window.top) return;
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, distro: 'debian' }),
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
    exec: async ({ cmd }) => ({ output: /longlog/.test(cmd) ? Array.from({ length: 80 }, (_, i) => `line ${i} of the log`).join('\n') : '', exit: 0 }),
  };
  // what is written after the steps comes when the test says so
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes('/chat/completions') || !String(init?.body).includes('of the log')) return real(url, init);
    const enc = new TextEncoder();
    const body = new ReadableStream({
      start(c) {
        const say = (o) => c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [o] })}\n\n`));
        globalThis.__piece = (t) => say({ delta: { content: t } });
        globalThis.__end = () => (say({ delta: {}, finish_reason: 'stop' }), c.enqueue(enc.encode('data: [DONE]\n\n')), c.close());
      },
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
};
test.use({ appSettings: { prefs: { tools: true, toolShell: true, agentMode: 'auto' } } });

const outTop = (app, n) => app.evaluate((n) => Math.round(document.querySelectorAll('.msg.assistant .tool-card')[n]?.querySelector('.tool-out')?.scrollTop ?? -1), n);
for (const [name, n, at] of [['one step', 1, 0], ['two steps', 2, 1], ['a box of four steps', 4, 2]])
  test(`${name}: the output stays where you scrolled it when the reply ends`, async ({ app }) => {
    await app.addInitScript(fakes);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', `DOCALLS ${JSON.stringify(Array.from({ length: n }, (_, i) => ['shell', { command: `cat longlog${i}` }]))}`);
    await app.click('#send-btn');
    await app.waitForFunction(() => globalThis.__piece, null, { timeout: 20000 });
    await app.evaluate(() => globalThis.__piece('The first words. '));
    await expect(app.locator('.msg.streaming-msg')).toContainText('The first words.');
    if (n > 2) await app.locator('.tool-group > summary').click();
    await app.locator('.tool-card > summary').nth(at).click();
    const out = app.locator('.tool-card').nth(at).locator('.tool-out').first();
    await expect(out).toBeVisible();
    await out.evaluate((x) => (x.scrollTop = 300));
    await app.evaluate(() => globalThis.__piece('More words. '));
    await expect(app.locator('.msg.assistant')).toContainText('More words.');
    expect(await outTop(app, at)).toBe(300);
    await app.evaluate(() => globalThis.__end());
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    await expect(app.locator('.msg.streaming-msg')).toHaveCount(0);
    await expect(out).toBeVisible();
    const seen = [];
    for (let i = 0; i < 8; i++) (seen.push(await outTop(app, at)), await app.waitForTimeout(250)); // a title, a memory: what is drawn after it
    expect(seen).toEqual(Array(8).fill(300));
  });

// Two steps are cards of their own; the third puts them all in a closed box, with the card you were reading in it.
for (const [name, more] of [['while the reply goes on', false], ['and the reply is over before it is opened', true]])
  test(`the third step folds the steps into a box, ${name}: the output is where you left it`, async ({ app }) => {
    await app.addInitScript(fakes);
    await app.addInitScript(() => {
      if (window !== window.top) return;
      const held = globalThis.fetch;
      let n = 0;
      globalThis.fetch = async (url, init) => {
        if (!String(url).includes('/chat/completions') || !String(init?.body).includes('of the log') || n++) return held(url, init);
        await new Promise((ok) => (globalThis.__third = ok));
        const d = { tool_calls: [{ index: 0, id: 'third', type: 'function', function: { name: 'shell', arguments: '{"command":"cat longlog3"}' } }] };
        return new Response(`data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', `DOCALLS ${JSON.stringify([1, 2].map((i) => ['shell', { command: `cat longlog${i}` }]))}`);
    await app.click('#send-btn');
    await app.waitForFunction(() => globalThis.__third, null, { timeout: 20000 });
    await app.locator('.tool-card > summary').nth(1).click();
    const out = app.locator('.tool-card').nth(1).locator('.tool-out').first();
    await expect(out).toBeVisible();
    await out.evaluate((x) => (x.scrollTop = 300));
    await app.waitForTimeout(100);
    await app.evaluate(() => globalThis.__third());
    await expect(app.locator('.tool-group > summary')).toContainText('3 steps');
    await app.waitForFunction(() => globalThis.__piece, null, { timeout: 20000 });
    await app.evaluate(() => globalThis.__piece('The end.'));
    const over = async () => {
      await app.evaluate(() => globalThis.__end());
      await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
      await app.waitForTimeout(500);
    };
    if (more) await over();
    await app.locator('.tool-group > summary').click();
    await expect(out).toBeVisible();
    await expect.poll(() => outTop(app, 1)).toBe(300);
    if (!more) await over();
    expect(await outTop(app, 1)).toBe(300);
    // shut and opened again, it is still there
    await app.locator('.tool-group > summary').click();
    await app.locator('.tool-group > summary').click();
    await expect.poll(() => outTop(app, 1)).toBe(300);
  });
