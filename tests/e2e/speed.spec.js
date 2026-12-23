import { test, expect, send } from './helpers.js';

// decision 561: a long reply is updated in place, a chat opens with its newest messages first, and closed sheets wait
const closeSheets = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));

test('a reply drawn piece by piece looks the same as drawn at once, and keeps its nodes', async ({ app }) => {
  const r = await app.evaluate(() => {
    const T = globalThis.__ocmRenderTest;
    const box = document.querySelector('#messages');
    const code = Array.from({ length: 30 }, (_, i) => `  const v${i} = f("a${i}", { b: ${i} }); // <b>&amp;`).join('\n');
    const text = `Hello **there** and _more_.\n\n- one\n- two **bold**\n  - inner \`x\`\n- three\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | **4** |\n\n1. first\n2. second\n\n> quoted\n> on\n\n\`\`\`js\n${code}\n\`\`\`\n\nAfter the code: $x^2$ and 😀 [link](https://example.com).\n\n\`\`\`\nplain ${'text '.repeat(40)}\n${code}\n\`\`\`\nEnd.`;
    const thought = Array.from({ length: 40 }, (_, i) => `Step ${i}: think 😀 about it.\n`).join('');
    const out = { bad: [], steps: 0, inPlace: 0, thinkKept: 0, codeKept: 0 };
    const shape = (n) => [...n.querySelectorAll('.md > .md-done > .md-part')].map((x) => x.innerHTML).join('') + '|' + (n.querySelector('.md > .md-tail')?.innerHTML || '') + '|' + (n.querySelector('.reasoning-body')?.textContent || '') + '|' + (n.querySelector('.reasoning summary')?.textContent || '');
    let seed = 5;
    for (let run = 0; run < 12; run++) {
      const msg = { role: 'assistant', streaming: true, content: '', reasoning: '', at: Date.now(), rounds: [] };
      box.innerHTML = '';
      let node = null;
      const step = () => {
        const n = T.messageNode(msg, 0, node);
        const body = node?.querySelector('.reasoning-body');
        const pre = node?.querySelector('.md-tail pre code');
        if (!node) box.append(n);
        else if (T.patchStreaming(node, n)) out.inPlace++;
        else node.replaceWith(n);
        if (!node || !node.isConnected) node = n;
        if (body && node.querySelector('.reasoning-body') === body && !msg.content) out.thinkKept++;
        if (pre && node.querySelector('.md-tail pre code') === pre) out.codeKept++;
        out.steps++;
        // the same message drawn from nothing
        const want = shape(T.messageNode(msg, 0));
        if (shape(node) !== want) out.bad.push({ run, at: msg.content.length, got: shape(node).slice(-300), want: want.slice(-300) });
      };
      const grow = (k, all) => {
        while (msg[k].length < all.length) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          msg[k] = all.slice(0, msg[k].length + 1 + ((seed >> 8) % 90));
          step();
        }
      };
      grow('reasoning', thought);
      grow('content', text);
    }
    return { ...out, bad: out.bad.slice(0, 2), nBad: out.bad.length };
  });
  expect(r.bad).toEqual([]);
  expect(r.nBad).toBe(0);
  expect(r.steps).toBeGreaterThan(500);
  expect(r.thinkKept).toBeGreaterThan(100);
  expect(r.codeKept).toBeGreaterThan(100);
});

test('a chat opens with its newest messages, the rest of the first screens follow, and opening it saves no settings', async ({ app }) => {
  await send(app, 'hello');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await send(app, 'another chat');
  await app.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => r(q.result); });
    const convs = await new Promise((r) => { const q = globalThis.__ocmChatsReq(); q.onsuccess = () => r(q.result); });
    const c = convs.find((x) => x.title?.includes('hello'));
    const t = db.transaction(['messages'], 'readwrite');
    t.objectStore('messages').put(Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i} ` + 'words '.repeat(60), at: 1 })), c.id);
    await new Promise((r) => (t.oncomplete = r));
    db.close();
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(800); // the start's own saves
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    globalThis.__settingsPuts = 0;
    IDBObjectStore.prototype.put = function (v, k) {
      if (k === 'settings') globalThis.__settingsPuts++;
      return put.call(this, v, k);
    };
    globalThis.__counts = [];
    const m = document.querySelector('#messages');
    new MutationObserver(() => globalThis.__counts.push(m.querySelectorAll(':scope > .msg').length)).observe(m, { childList: true });
  });
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: 'hello' }).locator('.conv-title').click();
  await expect(app.locator('#messages > .msg')).toHaveCount(24);
  await expect(app.locator('#messages > .msg').last()).toContainText('message 59');
  await expect(app.locator('#messages > .msg').last()).toBeInViewport();
  const counts = await app.evaluate(() => globalThis.__counts);
  expect(counts.find((n) => n > 0)).toBe(8);
  await app.waitForTimeout(700);
  expect(await app.evaluate(() => globalThis.__settingsPuts)).toBe(0);
  // still at the end after the older ones came
  expect(await app.evaluate(() => { const m = document.querySelector('#messages'); return m.scrollHeight - m.scrollTop - m.clientHeight; })).toBeLessThan(3);
});

test('a sheet opened right after the start has its icons and its fields are named', async ({ app }) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  const r = await app.evaluate(() => {
    const sh = document.querySelector('#settings-sheet');
    const unnamed = [...sh.querySelectorAll('textarea, select')].filter((f) => !f.getAttribute('aria-label') && !f.getAttribute('aria-labelledby') && !f.labels?.length && f.previousElementSibling?.matches('label.label')).length;
    return { icons: sh.querySelectorAll('.ic-wrap').length, unnamed };
  });
  expect(r.icons).toBeGreaterThan(5);
  expect(r.unnamed).toBe(0);
  await closeSheets(app);
  // the others follow by themselves
  await expect.poll(() => app.evaluate(() => [...document.querySelectorAll('.sheet:not(.open)')].filter((s) => s.querySelector('.ic-wrap')).length), { timeout: 30000 }).toBeGreaterThan(10);
});
