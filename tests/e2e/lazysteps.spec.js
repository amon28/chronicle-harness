import { test, expect } from './helpers.js';

// The cards of a finished reply's closed "N steps" box are built when it is opened, and what is in a card when that is
// opened: everything that looks into a box – a tap, code, a redraw, the next box over – finds what was always there.
const call = (name, args, result, more = {}) => ({ id: 'c_' + name + Math.random().toString(36).slice(2, 8), name, arguments: JSON.stringify(args), result, status: 'done', display: {}, ...more });
const calls = () => [
  call('run_python', { code: 'for i in range(3):\n    print("row", i)' }, 'row 0', { display: { output: 'row 0\nrow 1', files: ['out/table.csv'], ms: 1200 } }),
  call('web_search', { query: 'tides' }, 'found', { display: { results: [{ title: 'Tide tables', url: 'https://example.com/tides' }] } }),
  call('run_python', { code: 'boom()' }, 'Traceback (most recent call last):\n  File "x"\nNameError: boom is not defined', { status: 'error' }),
  call('edit_file', { path: 'a.js' }, 'ok', { display: { path: 'a.js', diff: [{ t: '-', s: 'old line' }, { t: '+', s: 'new line' }] } }),
];
const CHAT = (rounds) => ({ id: 'steps', title: 'Steps chat', createdAt: Date.now(), updatedAt: Date.now(), tools: true, messages: [{ role: 'user', content: 'Do it', at: Date.now() }, { role: 'assistant', content: 'All done.', at: Date.now(), rounds }] });
async function openChat(app, chat) {
  await app.evaluate((c) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      t.objectStore('conversations').put(c);
      t.oncomplete = res;
    };
  }), chat);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: chat.title }).locator('.conv-title').click();
  await expect(app.locator('.msg.assistant')).toContainText('All done.');
}
test.use({ appSettings: { prefs: { tools: true } } });

test('a closed box has no cards; a tap shows them all, a tap on one what is in it', async ({ app }) => {
  await openChat(app, CHAT([{ content: '', calls: calls() }]));
  const box = app.locator('.tool-group');
  await expect(box.locator(':scope > summary')).toContainText('4 steps');
  await expect(box.locator(':scope > summary')).toContainText('1 failed');
  await expect(box.locator('.tool-card')).toHaveCount(0);
  // there in the same moment as the box opens, not a frame later
  const now = await box.evaluate((b) => (b.querySelector('summary').click(), { open: b.open, cards: b.querySelectorAll('.tool-card').length, inside: b.querySelectorAll('.tool-body > *').length }));
  expect(now).toEqual({ open: true, cards: 4, inside: 0 });
  await expect(box.locator('.tool-card').nth(0)).toBeVisible();
  await expect(box.locator('.tool-card').nth(2).locator('.tool-errmsg')).toHaveText('NameError: boom is not defined');
  await expect(box.locator('.tool-card .ic-wrap').first()).toBeAttached(); // its symbols are icons like the others
  const card = box.locator('.tool-card').first();
  await card.locator('summary').click();
  await expect(card.locator('.code-wrap')).toContainText('print("row", i)');
  await expect(card.locator('.tool-out')).toHaveText('row 0\nrow 1');
  await expect(card.locator('.ws-chip')).toHaveText('table.csv');
  await box.locator('.tool-card').nth(1).locator('summary').click();
  await expect(box.locator('.tool-links a')).toHaveAttribute('href', 'https://example.com/tides');
  await box.locator('.tool-card').nth(3).locator('summary').click();
  await expect(box.locator('.tool-diff .d-add')).toContainText('new line');
  // shut and opened again: the same cards, once, as they were left
  await box.locator(':scope > summary').click();
  await expect(card).toBeHidden();
  await box.locator(':scope > summary').click();
  await expect(box.locator('.tool-card')).toHaveCount(4);
  await expect(card.locator('.tool-out')).toHaveCount(1);
  await expect(card.locator('.tool-out')).toBeVisible();
});

test('opened by code or with the keyboard, a box and a card are filled too', async ({ app }) => {
  await openChat(app, CHAT([{ content: '', calls: calls() }, { content: 'And then', calls: calls() }]));
  await app.evaluate(() => (document.querySelector('.tool-group').open = true));
  await expect(app.locator('.tool-group').first().locator('.tool-card')).toHaveCount(4);
  await app.evaluate(() => document.querySelector('.tool-card').setAttribute('open', ''));
  await expect(app.locator('.tool-card').first().locator('.tool-out')).toBeVisible();
  const second = app.locator('.tool-group').nth(1);
  await expect(second.locator('.tool-card')).toHaveCount(0); // the other box is left alone
  await second.locator(':scope > summary').focus();
  await app.keyboard.press('Enter');
  await expect(second.locator('.tool-card')).toHaveCount(4);
});

test('one or two steps are drawn as cards with everything in them, as before', async ({ app }) => {
  await openChat(app, CHAT([{ content: '', calls: calls().slice(0, 2) }]));
  await expect(app.locator('.tool-group')).toHaveCount(0);
  await expect(app.locator('.tool-card')).toHaveCount(2);
  await expect(app.locator('.tool-card .tool-out')).toHaveCount(1);
});

test('the self-test on the phone still counts the cards of a closed box', async ({ app }) => {
  const n = await app.evaluate((calls) => {
    const node = globalThis.__ocmRenderTest.messageNode({ role: 'assistant', content: 'Done.', at: Date.now(), rounds: [{ content: '', calls }] }, 0);
    return [node.querySelectorAll('.tool-group:not([open]) .tool-card').length, node.querySelectorAll('.tool-out').length];
  }, calls());
  expect(n).toEqual([4, 3]);
});

// The end of a reply draws its message anew, now with unfilled boxes: what you had open in it stays open, box by box.
test.describe('the reply ends', () => {
  // the answer after the steps is this test's own, and ends when it says so
  test.beforeEach(async ({ app }) => {
    await app.addInitScript(() => {
      if (window !== window.top) return;
      const real = globalThis.fetch;
      globalThis.fetch = async (url, o) => {
        const body = typeof o?.body === 'string' && /chat\/completions/.test(String(url)) ? JSON.parse(o.body) : null;
        if (!body?.stream || body.messages.at(-1)?.role !== 'tool') return real(url, o);
        const enc = new TextEncoder();
        const say = (c, content) => c.enqueue(enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`));
        const stream = new ReadableStream({
          async start(c) {
            say(c, 'Here is the answer.\n\n```js\nconst mine = 1;\n```\n\n```js\nconst other = 2;\n```\n\n<details><summary>More about it</summary>\n\nHidden words\n\n</details>\n\n');
            for (let i = 0; !globalThis.__end; i++) {
              say(c, `word${i} `);
              await new Promise((r) => setTimeout(r, 60));
            }
            say(c, '\n\nThe end.');
            c.enqueue(enc.encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
            c.close();
          },
        });
        return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    const script = (n) => ['run_script', { code: `print("script ${n}")` }];
    await app.fill('#input', `DOCALLS ${JSON.stringify([script(1), script(2), script(3)])}`);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('word3', { timeout: 30000 });
  });
  const end = async (app) => {
    await app.evaluate(() => (globalThis.__end = true));
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('The end.');
    await expect(app.locator('.msg.assistant').last()).not.toHaveClass(/streaming-msg/);
  };

  test('an open box and its open card stay open, with what is in them', async ({ app }) => {
    const last = app.locator('.msg.assistant').last();
    await last.locator('.tool-group > summary').click();
    await last.locator('.tool-card').nth(1).locator('summary').click();
    await expect(last.locator('.tool-card').nth(1).locator('.tool-out')).toBeVisible();
    await end(app);
    await expect(last.locator('.tool-group')).toHaveAttribute('open', '');
    await expect(last.locator('.tool-card')).toHaveCount(3);
    await expect(last.locator('.tool-card').nth(1)).toHaveAttribute('open', '');
    await expect(last.locator('.tool-card').nth(1).locator('.tool-out')).toContainText('script 2');
    await expect(last.locator('.tool-card').nth(0)).not.toHaveAttribute('open', '');
    await last.locator('.tool-card').nth(2).locator('summary').click();
    await expect(last.locator('.tool-card').nth(2).locator('.tool-out')).toContainText('script 3');
  });

  test('a card left open in a box you shut is open when you come back to it', async ({ app }) => {
    const last = app.locator('.msg.assistant').last();
    await last.locator('.tool-group > summary').click();
    await last.locator('.tool-card').nth(1).locator('summary').click();
    await last.locator('.tool-group > summary').click();
    await end(app);
    await expect(last.locator('.tool-group')).not.toHaveAttribute('open', '');
    await last.locator('.tool-group > summary').click();
    await expect(last.locator('.tool-card').nth(1).locator('.tool-out')).toBeVisible();
  });

  test('what you opened in the answer under a closed box stays, and nothing else opens', async ({ app }) => {
    const last = app.locator('.msg.assistant').last();
    const answer = last.locator('.msg-col > .md');
    await answer.locator('.code-wrap').first().locator('[data-wrap]').click();
    await answer.locator('details > summary').click();
    await expect(answer.locator('.code-wrap.wrapped, .code-wrap[data-wrap-touched]')).not.toHaveCount(0);
    const before = await answer.locator('.code-wrap').evaluateAll((l) => l.map((b) => [b.classList.contains('wrapped'), b.dataset.wrapTouched || '']));
    await end(app);
    await expect(answer.locator('.code-wrap')).toHaveCount(2);
    expect(await answer.locator('.code-wrap').evaluateAll((l) => l.map((b) => [b.classList.contains('wrapped'), b.dataset.wrapTouched || '']))).toEqual(before);
    await expect(answer.locator('details')).toHaveAttribute('open', '');
    await expect(last.locator('.tool-group')).not.toHaveAttribute('open', '');
    expect(await last.locator('.tool-card').count()).toBe(0);
  });
});

// Two steps are cards of their own. The third comes and the reply ends before the next drawing (a busy phone skips some):
// one drawing makes the box, already of a finished reply, and the card you opened is in it.
test('a card you opened stays open when the drawing that ends the reply folds it into a box', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const [frame, real] = [globalThis.requestAnimationFrame.bind(globalThis), globalThis.fetch];
    const held = [];
    globalThis.requestAnimationFrame = (f) => (globalThis.__hold ? held.push(f) : frame(f));
    globalThis.__draw = () => {
      globalThis.__hold = false;
      held.splice(0).forEach((f) => frame(f));
    };
    let asked = 0;
    globalThis.fetch = async (url, o) => {
      const body = typeof o?.body === 'string' && /chat\/completions/.test(String(url)) ? JSON.parse(o.body) : null;
      if (!body?.stream || body.messages.at(-1)?.role !== 'tool') return real(url, o);
      const third = !asked++;
      while (third && !globalThis.__hold) await new Promise((r) => setTimeout(r, 20));
      const delta = third ? { tool_calls: [{ index: 0, id: 'third', type: 'function', function: { name: 'run_script', arguments: JSON.stringify({ code: 'print("script 3")' }) } }] } : { content: 'The end.' };
      const said = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: third ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('');
      return new Response(said + 'data: [DONE]\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', `DOCALLS ${JSON.stringify([1, 2].map((n) => ['run_script', { code: `print("script ${n}")` }]))}`);
  await app.click('#send-btn');
  const last = app.locator('.msg.assistant').last();
  await expect(last.locator('.msg-col > .tool-card .tool-out')).toHaveCount(2, { timeout: 30000 });
  await last.locator('.tool-card').nth(1).locator('summary').click();
  await expect(last.locator('.tool-card').nth(1).locator('.tool-out')).toBeVisible();
  await app.evaluate(() => (globalThis.__hold = true));
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000, polling: 50 });
  await expect(last.locator('.tool-group')).toHaveCount(0); // nothing was drawn in between
  await app.evaluate(() => globalThis.__draw());
  await expect(last).toContainText('The end.');
  await expect(last.locator('.tool-group > summary')).toContainText('3 steps');
  await expect(last.locator('.tool-card')).toHaveCount(3);
  await last.locator('.tool-group > summary').click();
  await expect(last.locator('.tool-card').nth(1)).toHaveAttribute('open', '');
  await expect(last.locator('.tool-card').nth(1).locator('.tool-out')).toContainText('script 2');
  await expect(last.locator('.tool-card').nth(0)).not.toHaveAttribute('open', '');
});

test.describe('a finished reply drawn again', () => {
  test.use({ appSettings: { prefs: { tools: true, learn: true, useMemory: true, episodes: false } } });
  test('the note of what it learned, added after the end, leaves the open box and card open', async ({ app }) => {
    let learn;
    const go = new Promise((r) => (learn = r));
    await app.route('**/chat/completions', async (route) => {
      if (/long-term memory/.test(route.request().postData() || '')) await go; // the learning waits for the test
      await route.continue();
    });
    const script = (n) => ['run_script', { code: `print("script ${n}")` }];
    await app.fill('#input', `My name is Ann, please remember that.\nDOCALLS ${JSON.stringify([1, 2, 3, 4].map(script))}`);
    await app.click('#send-btn');
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('RESULTS:', { timeout: 20000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    await expect(last.locator('.tool-card')).toHaveCount(0);
    await last.locator('.tool-group > summary').click();
    await last.locator('.tool-card').nth(3).locator('summary').click();
    learn();
    await expect(last.locator('.mem-note')).toHaveCount(1, { timeout: 30000 });
    await expect(last.locator('.tool-group')).toHaveAttribute('open', '');
    await expect(last.locator('.tool-card')).toHaveCount(4);
    await expect(last.locator('.tool-card').nth(3).locator('.tool-out')).toContainText('script 4');
    await expect(last.locator('.tool-card').nth(3).locator('.tool-out')).toBeVisible();
  });
});
