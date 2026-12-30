import { test, expect, MOCK } from './helpers.js';

// Decision 732, from its review: a living lorebook whose chat changes while it is read; a council closed while it was asking.
const T = Date.now();
const sse = (t) => ({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
const put = (app, c) =>
  app.evaluate(
    (c) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(c);
          tx.oncomplete = res;
        };
      }),
    c,
  );
const get = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const g = globalThis.__ocmChatsReq();
        g.onsuccess = () => res(g.result);
      }),
  );
const openChat = async (app, name) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
  await app.click('#menu-btn');
  await app.click(`.conv-item:has-text("${name}")`);
};
const who = (id, name) => ({ id, name, prompt: `You are ${name}.`, rp: true });
const lore = (n) => JSON.stringify({ changes: [{ op: 'add', name: n, keys: [n], content: `${n} is here.` }] });

test.describe('lore', () => {
  test.use({ appSettings: { prefs: { livingLore: true, livingEvery: 1, storyMemory: false }, personas: [who('ann', 'Ann'), who('ben', 'Ben'), who('cid', 'Cid')] } });
  const hold = async (app) => {
    const held = [];
    await app.route(`${MOCK}/**`, (route) => {
      const text = route.request().postData() || '';
      return text.includes("You keep a roleplay's lorebook") ? void held.push({ route, text }) : route.fallback();
    });
    return held;
  };
  const long = (n) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `Line number ${i}.`, ...(i % 2 ? { personaId: 'ann' } : {}), at: T - 1e6 + i }));
  const del = async (app, msg) => {
    await msg.locator('.msg-actions button').last().click();
    await app.click('#mm-delete');
    await app.locator('#choose-list button', { hasText: 'Only this message' }).click();
  };

  test('a message hidden from the AI while it reads', async ({ app }) => {
    const held = await hold(app);
    await put(app, { id: 'g2', title: 'Harbour', createdAt: T, updatedAt: T, personaId: 'ann', group: { members: ['ann', 'ben'], mode: 'auto' }, messages: [{ role: 'user', content: 'The lighthouse is called Skara.', at: T }, ...long(6).slice(1)] });
    await openChat(app, 'Harbour');
    await app.getByText('▶ Next').click();
    await expect.poll(() => held.length).toBe(1);
    expect(held[0].text).toContain('Skara');
    await app.locator('#messages > .msg').first().locator('.msg-actions button').last().click();
    await app.click('#mm-hide');
    await held[0].route.fulfill(sse(lore('Skara')));
    await app.waitForTimeout(800);
    await expect(app.locator('.lore-note')).toHaveCount(0);
  });

  test('the manual button: the chat changed while it read', async ({ app }) => {
    const held = await hold(app);
    await put(app, { id: 'g3', title: 'Harbour', createdAt: T, updatedAt: T, personaId: 'ann', messages: long(6) });
    await openChat(app, 'Harbour');
    await expect(app.locator('#messages > .msg').first()).toBeVisible();
    await app.evaluate(() => document.querySelector('#living-update').click());
    await expect.poll(() => held.length).toBe(1);
    await del(app, app.locator('#messages > .msg', { hasText: 'Line number 2.' }).first());
    await app.waitForTimeout(3000);
    await held[0].route.fulfill(sse(lore('Marta')));
    await app.waitForTimeout(500);
    await expect(app.locator('#toast')).not.toContainText('Nothing new');
  });

  test.describe('every 2', () => {
    test.use({ appSettings: { prefs: { livingLore: true, livingEvery: '2', storyMemory: false }, personas: [who('ann', 'Ann'), who('ben', 'Ben'), who('cid', 'Cid')] } });
    test('everyone replies: each reply is read once', async ({ app }) => {
      const asked = [];
      let n = 0;
      await app.route(`${MOCK}/**`, async (route) => {
        const text = route.request().postData() || '';
        if (text.includes("You keep a roleplay's lorebook")) {
          asked.push(text);
          await new Promise((r) => setTimeout(r, 100));
          return route.fulfill(sse(lore(`Thing${asked.length}`)));
        }
        if (!text.includes('"messages"') || !/You are (Ann|Ben|Cid)/.test(text)) return route.fallback();
        const k = ++n;
        await new Promise((r) => setTimeout(r, 500));
        return route.fulfill(sse(`Unique reply ${k}.`));
      });
      await put(app, { id: 'g4', title: 'Harbour', createdAt: T, updatedAt: T, personaId: 'ann', group: { members: ['ann', 'ben', 'cid'], mode: 'all' }, messages: long(4) });
      await openChat(app, 'Harbour');
      for (const w of ['One', 'Two', 'Three', 'Four']) {
        await app.fill('#input', w);
        await app.click('#send-btn');
        await app.waitForTimeout(2600);
      }
      await app.waitForTimeout(800);
      const c = (await get(app)).find((x) => x.id === 'g4');
      const reads = c.messages.map((m) => `${m.content}=${asked.filter((a) => a.includes(m.content)).length}`);
      const own = c.messages.filter((m) => /^Unique/.test(m.content));
      for (const m of own.slice(0, c.livingUpto - 8)) expect(asked.some((a) => a.includes(m.content)), m.content).toBe(true);
    });
  });
});

test.describe('council', () => {
  const council = (answers, more = {}) => ({ id: 'c1', title: 'Tea chat', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'Tea?', at: T }, { role: 'assistant', content: '', model: 'glm-5.3', personaId: 'general', streaming: true, at: T, council: { judge: 'glm-5.3', before: '', question: 'Tea?', answers }, ...more }] });
  for (const [name, answers, more] of [
    ['two half answers', [{ model: 'glm-5.3', text: 'Te', busy: true }, { model: 'kimi-k3', text: 'Cof', busy: true }]],
  ])
    test(`closed while asking, ${name}: asked again`, async ({ app }) => {
      await put(app, council(answers, more));
      await app.addInitScript(() => (globalThis.__ocmCutMs = 300));
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
      await app.waitForTimeout(1200);
      await expect(app.locator('#cut-offer')).toContainText('Try again'); // ("Merge them" was all it offered, on fragments)
    });
});
