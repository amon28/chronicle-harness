import { test, expect, send, MOCK } from './helpers.js';
import { cacheBreak, requestShape } from '../../src/cachediag.js';

// The next message's request starts like the last one of the long reply before it: its old results stay short, its
// replaced page views stay left out, and the first file written does not change the system prompt. A provider only has
// to read what is new. The switch speed:cache-prefix (off at first) is for the old results and the page views.
const asked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const script = (calls) => `ONEBYONE ${JSON.stringify(calls)}`;
const results = (r) => r.messages.filter((m) => m.role === 'tool').map((m) => String(m.content));
const SHORT = 'older tool result trimmed';
const write = ['write_file', { path: 'big.txt', content: 'LINES 600' }];
const reads = (n) => Array.from({ length: n }, (_, i) => ['read_file', { path: 'big.txt', start_line: 1 + i * 20, end_line: 60 + i * 20 }]);
const breaks = (list) => list.slice(1).map((r, i) => cacheBreak(requestShape(list[i]), requestShape(r))?.at || '');
const LONG = { 'speed:cache-prefix': '1' };
const longOn = (app) => app.evaluate((all) => Object.entries(all).forEach(([k, v]) => localStorage.setItem(k, v)), LONG);
const fakeBrowser = () => {
  let frame;
  globalThis.__ocmBrowser = {
    open: async () => {
      frame?.remove();
      frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:-9999px;width:390px;height:844px';
      frame.srcdoc = `<title>Shop</title><h1>Shop</h1>${Array.from({ length: 20 }, (_, i) => `<button>Buy thing ${i}</button>`).join('')}`;
      document.body.append(frame);
      await new Promise((r) => (frame.onload = r));
      return { url: 'https://example.test/shop', title: 'Shop' };
    },
    eval: async ({ js }) => ({ value: JSON.stringify(frame.contentWindow.eval(js.split('location.href').join("'https://example.test/shop'"))) }),
    screenshot: async () => ({ base64: '', width: 1, height: 1 }),
    close: async () => frame?.remove(),
  };
};

test.use({ appSettings: { prefs: { tools: true, toolBrowser: true, checkWork: false, maxSteps: 40 } } });

test('after the first file and after a long reply the request starts like the one before', async ({ app, request }) => {
  await longOn(app);
  await send(app, script([write]));
  await send(app, 'thanks');
  expect(breaks(await asked(request))).toEqual(['', '']);
  expect((await asked(request))[0].messages[0].content).toContain('may already be in the workspace: list_files');
  await request.post(MOCK + '/__reset');
  await send(app, script(reads(19)));
  await expect(app.locator('.msg.assistant').last()).toContainText('ONEBYONE done after 19.');
  await send(app, 'and now?');
  const all = await asked(request);
  expect(all).toHaveLength(21);
  // one change on purpose: at step 18 the first ten results go short
  expect(breaks(all).map((x, i) => (x ? i + 1 : 0)).filter(Boolean)).toEqual([18]);
  const now = results(all.at(-1));
  expect(now).toHaveLength(20); // the write and 19 reads
  expect(now.filter((t) => t.includes(SHORT))).toHaveLength(10);
  expect(now.slice(-9).every((t) => t.includes('of the list') && !t.includes(SHORT))).toBe(true); // the newest are whole
});

test('a fork goes on from the same start', async ({ app, request }) => {
  await longOn(app);
  await send(app, script([write, ...reads(19)]));
  await send(app, 'and now?');
  const last = (await asked(request)).at(-1);
  expect(results(last).filter((t) => t.includes(SHORT))).toHaveLength(9); // the ten first ones; the write's own is not long
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect(app.locator('#toast')).toContainText(/fork/i);
  await send(app, 'in the fork');
  expect(cacheBreak(requestShape(last), requestShape((await asked(request)).at(-1)))).toBeNull();
});

test('as at first: the first file keeps the start, a long reply comes back whole', async ({ app, request }) => {
  await send(app, script([write]));
  await send(app, 'thanks');
  expect(breaks(await asked(request))).toEqual(['', '']);
  await request.post(MOCK + '/__reset');
  await send(app, script(reads(19)));
  await send(app, 'and now?');
  const all = await asked(request);
  expect(breaks(all).at(-1)).toBe('message');
  expect(results(all.at(-1)).some((t) => t.includes(SHORT))).toBe(false); // all in full again
});

for (const on of [true, false])
  test(`page views that newer ones replaced ${on ? 'stay left out' : 'come back, as at first'}`, async ({ app, request }) => {
    await app.addInitScript(fakeBrowser);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    if (on) await longOn(app);
    await send(app, script(Array.from({ length: 8 }, (_, i) => ['browser', { action: 'open', url: `https://example.test/shop?${i}` }])));
    await send(app, 'and now?');
    const all = await asked(request);
    const left = (r) => results(r).filter((t) => t.includes('newer browser results replaced this page view')).length;
    expect(left(all.at(-2))).toBe(4); // the last request of the reply itself
    expect(left(all.at(-1))).toBe(on ? 4 : 0);
    expect(breaks(all).at(-1)).toBe(on ? '' : 'message');
  });

test('Retry sends the same request; Continue, without tools, still has the results whole', async ({ app, request }) => {
  await longOn(app);
  await send(app, script([write, ...reads(18)]));
  await send(app, 'one word');
  // Retry of the short answer: the very same request
  const one = (await asked(request)).at(-1);
  await app.locator('.msg.assistant').last().locator('[aria-label="Retry"], [title="Retry"]').first().click();
  await expect.poll(async () => (await asked(request)).length).toBe(22);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  expect((await asked(request)).at(-1).messages).toEqual(one.messages);
  // Continue sends no tools: the results are in it as text, whole
  await app.locator('.msg.assistant').last().locator('[aria-label="Continue"], [title="Continue"]').first().click();
  await expect.poll(async () => (await asked(request)).length).toBe(23);
  const go = (await asked(request)).at(-1);
  expect(go.tools || []).toHaveLength(0);
  expect(JSON.stringify(go.messages)).toContain('row 1 of the list');
  expect(JSON.stringify(go.messages)).not.toContain(SHORT);
});

test.describe('a reply that reached the step limit', () => {
  test.use({ appSettings: { prefs: { tools: true, checkWork: false, maxSteps: 19 } } });
  test('sent on with nothing typed: the next reply starts like its last request', async ({ app, request }) => {
    await longOn(app);
    await send(app, script([write, ...reads(24)]));
    await expect(app.locator('.msg.assistant').last()).toContainText('Stopped after 19 tool steps');
    const n = (await asked(request)).length;
    await send(app, '');
    const [last, next] = (await asked(request)).slice(n - 1, n + 1);
    const b = cacheBreak(requestShape(last), requestShape(next));
    expect(b?.reused ?? last.messages.length).toBeGreaterThanOrEqual(last.messages.length - 1); // only the wrap-up's own note is gone
    expect(results(next).filter((t) => t.includes(SHORT)).length).toBeGreaterThan(0);
  });
});
