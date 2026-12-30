import { test, expect, send } from './helpers.js';

// A formula drawn in the paragraph being written went back to its TeX on the next update, and was drawn again 60 ms
// later. The streaming code is run as the app runs it (messageNode, patchStreaming), the drawing is the app's own.
const TEXT = Array.from({ length: 14 }, (_, i) => `the value $x_{${i}}^2 < y_{${i}}$ of step ${i}`).join(', and ') + '. $$\\sum_{i=1}^n i$$ is the sum.';

/** Writes TEXT in steps. → how often a drawn formula was lost, and what is left undrawn at the end */
const stream = (app, text, late = false) =>
  app.evaluate(async ([text, late]) => {
    const T = globalThis.__ocmRenderTest;
    const box = document.querySelector('#messages');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const maths = (q = '') => [...box.querySelectorAll('.md .math' + q)];
    const drawn = () => new Set(maths().filter((m) => m.querySelector('.katex')).map((m) => m.dataset.tex));
    const msg = { role: 'assistant', streaming: true, content: '', at: Date.now(), rounds: [] };
    box.innerHTML = '';
    const out = { lost: 0, inPlace: 0, most: 0, firstDrawn: -1 };
    let node = null;
    for (let at = 0, k = 0; at < text.length; k++) {
      at += 23;
      if (late && k === 6) globalThis.__letKatex();
      msg.content = text.slice(0, at);
      const had = drawn();
      const n = T.messageNode(msg, 0, node);
      if (!node) box.append(n);
      else if (T.patchStreaming(node, n)) out.inPlace++;
      else node.replaceWith(n);
      if (!node?.isConnected) node = n;
      const has = drawn();
      for (const t of had) if (!has.has(t)) out.lost++;
      out.most = Math.max(out.most, has.size);
      await wait(90);
      if (out.firstDrawn < 0 && drawn().size) out.firstDrawn = k;
    }
    await wait(150);
    out.stuck = maths('[data-done]').filter((m) => !m.querySelector('.katex')).length;
    out.drawn = drawn().size;
    // the finished reply, as it is put on the page
    msg.streaming = false;
    const done = T.messageNode(msg, 0);
    node.replaceWith(done);
    await wait(200);
    out.html = done.querySelector('.md').innerHTML;
    return out;
  }, [text, late]);

/** KaTeX arrives when __letKatex() is called. */
async function holdKatex(app) {
  let go;
  const wait = new Promise((r) => (go = r));
  await app.exposeFunction('__letKatex', () => go());
  // the app's service worker would ask for the file itself, past the route below
  await app.addInitScript(() => {
    if (window === top) navigator.serviceWorker.register = async () => null;
  });
  await app.evaluate(async () => Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister())));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  let held = 0;
  await app.route(/\/katex[^/]*\.js$/, async (r) => (held++, await wait, r.continue()));
  return () => held;
}

test('a drawn formula stays drawn while its paragraph is written', async ({ app }) => {
  await send(app, 'hello'); // the empty chat's own screen is drawn once more after the start
  const now = await stream(app, TEXT);
  expect(now).toMatchObject({ lost: 0, stuck: 0, drawn: 15 });
  expect(now.inPlace).toBeGreaterThan(20);
  // the old way: the fault, and the same reply at the end
  await app.evaluate(() => localStorage.setItem('speed:keep-math', '0'));
  const old = await stream(app, TEXT);
  expect(old.lost).toBeGreaterThan(20);
  expect(now.html).toBe(old.html);
});

test('a formula compared before KaTeX had loaded is drawn too, and stays', async ({ app }) => {
  const held = await holdKatex(app);
  await send(app, 'hello');
  const r = await stream(app, TEXT, true);
  expect(held()).toBeGreaterThan(0);
  expect(r.firstDrawn).toBeGreaterThanOrEqual(6);
  expect(r).toMatchObject({ lost: 0, stuck: 0, drawn: 15 });
});

test('a previewed .md file has no drawn formulas: its page has no styles for them', async ({ app }) => {
  await app.evaluate(async () => {
    const put = (store, v) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction(store, 'readwrite'); t.objectStore(store).put(v); t.oncomplete = res; }; });
    await put('conversations', { id: 'mc1', title: 'Maths', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'assistant', content: 'Here $k^2$ is.', at: 1 }] });
    await put('workspaces', { id: 'mc1', files: { 'readme.md': { data: new TextEncoder().encode('# Page\n\nAlso $k^2$ here.'), mtime: Date.now() } } });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: 'Maths' }).locator('.conv-title').click();
  await expect(app.locator('#messages .math .katex')).toHaveCount(1); // k^2 is remembered now
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Maths' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'readme.md' }).locator('.wsm-open').click();
  await app.click('#preview-html');
  const page = app.frameLocator('iframe').first();
  await expect(page.locator('h1')).toHaveText('Page');
  await expect(page.locator('.math')).toHaveText('k^2');
  await expect(page.locator('.katex')).toHaveCount(0);
});

/** The model's answers, by a word in the last thing it was asked. */
const answers = (app, map) =>
  app.route('**/chat/completions', (r) => {
    const ask = JSON.stringify(r.request().postDataJSON().messages.at(-1));
    const text = map[Object.keys(map).find((k) => ask.includes(k))] || 'ok';
    const parts = text.match(/[^]{1,12}/g).map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    return r.fulfill({ contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: `${parts.join('')}data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
  });
const shown = (app, box) => app.locator(box + ' .math').evaluateAll((l) => l.map((m) => `${m.dataset.tex} ${m.querySelector('.katex') ? 'drawn' : 'TeX'}`));

test('a reply that ends, and a chat opened again, have their formulas at once', async ({ app }) => {
  await answers(app, { FIRST: 'It is $a_1$, $a_2$ and\n\n$$a_3$$', SECOND: 'So $a_1$, $a_2$ and\n\n$$a_3$$ again.' });
  await send(app, 'FIRST');
  await expect(app.locator('#messages .math .katex')).toHaveCount(3); // remembered now
  // the formulas of each finished message as it is put on the page, before hydrateRich comes by
  await app.evaluate(() => {
    globalThis.__at = [];
    new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => n.matches?.('.msg:not(.streaming-msg)') && n.querySelectorAll('.math').forEach((x) => globalThis.__at.push(`${x.dataset.tex} ${x.querySelector('.katex') ? 'drawn' : 'TeX'}`))))).observe(document.querySelector('#messages'), { childList: true });
  });
  const at = () => app.evaluate(() => globalThis.__at.splice(0));
  await send(app, 'SECOND');
  await expect(app.locator('#messages .math .katex')).toHaveCount(6);
  const ended = await at();
  expect(ended).toEqual(expect.arrayContaining(['a_1 drawn', 'a_2 drawn', 'a_3 drawn']));
  expect(ended.join()).not.toContain('TeX');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#messages .math')).toHaveCount(0);
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item .conv-title').last().click();
  await expect(app.locator('#messages .math')).toHaveCount(6);
  expect((await at()).sort()).toEqual(['a_1 drawn', 'a_1 drawn', 'a_2 drawn', 'a_2 drawn', 'a_3 drawn', 'a_3 drawn']);
});

test('where nothing draws the rest, no formula is put in: the side chat and a mod panel', async ({ app }) => {
  await answers(app, { SIDE: 'Here $E=mc^2$ again, and $F=ma$ is new.', FIRST: 'It is $E=mc^2$, so.' });
  await send(app, 'FIRST');
  await expect(app.locator('#messages .math .katex')).toHaveCount(1); // remembered now
  await app.fill('#input', '/btw SIDE what is it?');
  await app.click('#send-btn');
  await expect(app.locator('#btw-panel .btw-body')).toContainText('is new.');
  await app.waitForTimeout(300);
  expect.soft(await shown(app, '#btw-panel')).toEqual(['E=mc^2 TeX', 'F=ma TeX']);
  // a panel whose first formula is remembered and whose second is new
  await app.evaluate(async () => {
    const manifest = { id: 'maths', name: 'maths', version: '1.0.0', permissions: ['panel'] };
    const done = globalThis.__ocmMods.confirmInstall({ manifest, code: `/*! @mod ${JSON.stringify(manifest)} */\nmod.panel({ name: 'Maths', render: () => 'Panel $E=mc^2$ and $G=1$' });` });
    document.querySelector('#mi-go').click();
    await done;
  });
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-panels');
  await app.click('#panel-list .menu-item:has-text("Maths")');
  await expect(app.locator('#panel-body')).toContainText('Panel');
  await app.waitForTimeout(300);
  expect(await shown(app, '#panel-body')).toEqual(['E=mc^2 TeX', 'G=1 TeX']);
});
