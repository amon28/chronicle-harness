// Decision 744: search without the marks on letters, the queue of a temporary chat that is forked, and lorebook entries left out
// over the budget.
import { test, expect, MOCK } from './helpers.js';

const put = async (app, ...chats) => {
  await app.evaluate(
    (cs) =>
      new Promise((done) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          cs.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = done;
        };
      }),
    chats,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const chat = (id, title, texts, o = {}) => ({ id, title, createdAt: 1, updatedAt: 1000, personaId: 'general', messages: texts.map((content, i) => ({ role: i % 2 ? 'assistant' : 'user', content, at: 1000 + i })), ...o });

test('the search in all chats and in this chat: “cafe” finds “Café”, and marks the right letters', async ({ app }) => {
  await put(app, chat('a', 'Berlin', ['İzmir, Straße, 👩‍👧 – then **Ca**fe\u0301 Mu\u0308ller, and the cafe.', 'The CAFÉ is shut.']), chat('b', 'Zoë', ['Nothing here.', 'No.']), chat('c', 'Other', ['Decaf.', 'No.']));
  await app.click('#menu-btn');
  await app.fill('#conv-search', 'cafe muller');
  await expect(app.locator('.search-hit-item')).toHaveCount(0); // (in the text as it was typed there are stars between)
  await app.fill('#conv-search', 'zoe');
  await expect(app.locator('.search-hit-item b')).toHaveText(['Zoë']);
  await app.fill('#conv-search', 'muller');
  await expect(app.locator('.search-hit-item mark')).toHaveText(['Mu\u0308ller']);
  await app.fill('#conv-search', 'café');
  await expect(app.locator('.search-hit-item b')).toHaveText(['Berlin']);
  await expect(app.locator('.search-hit-item mark')).toHaveText(['cafe']);
  await app.locator('.search-hit-item').click();
  await expect(app.locator('#find-count')).toHaveText('3/3');
  const marked = () => app.evaluate(() => [...CSS.highlights.get('find')].map((r) => r.toString()));
  expect(await marked()).toEqual(['Cafe\u0301', 'cafe', 'CAFÉ']);
  await app.fill('#find-input', 'cafe muller');
  await expect(app.locator('#find-count')).toHaveText('1/1');
  expect(await marked()).toEqual(['Cafe\u0301 Mu\u0308ller']);
});

test('letters with marks and “Show more” (749): all are found, the ones behind it are marked too', async ({ app }) => {
  await put(app, ...Array.from({ length: 100 }, (_, i) => chat('n' + i, 'Chat ' + i, [`In the ${['Café', 'Cafe\u0301', 'cafe', 'CAFÉ'][i % 4]} number ${i}.`], { updatedAt: 9000 - i })), chat('x', 'None', ['No coffee.']));
  await app.click('#menu-btn');
  await app.fill('#conv-search', 'cafe');
  const mark = app.locator('.search-hit-item mark');
  await expect(app.locator('.conv-section').first()).toHaveText('100 chats');
  await expect(mark).toHaveCount(80);
  await app.locator('.conv-all').click();
  await expect(mark).toHaveCount(100);
  expect([...new Set(await mark.allTextContents())].sort()).toEqual(['CAFÉ', 'Cafe\u0301', 'Café', 'cafe'].sort());
  await app.locator('.search-hit-item').nth(97).click();
  await expect(app.locator('#find-count')).toHaveText('1/1');
  expect(await app.evaluate(() => [...CSS.highlights.get('find')].map((r) => r.toString()))).toEqual(['Cafe\u0301']);
});

test.describe('a temporary chat with a queue', () => {
  test('forking says before that the queue is dropped; Cancel leaves all as it is; without a queue nothing is asked', async ({ app }) => {
    let release;
    const gate = new Promise((r) => (release = r));
    await app.route(`${MOCK}/**`, async (route) => {
      if (/SLOWLY/.test(route.request().postData() || '')) await gate;
      await route.continue().catch(() => {});
    });
    await app.click('#menu-btn');
    await app.click('#drawer-temp');
    await app.fill('#input', 'SLOWLY one');
    await app.click('#send-btn');
    await app.waitForSelector('body.streaming');
    for (const t of ['and the second question', 'a third']) {
      await app.fill('#input', t);
      await app.click('#send-btn');
    }
    await expect(app.locator('.queue-item')).toHaveCount(2);
    const fork = async () => {
      await app.click('#chat-more-btn');
      await app.click('#cm-fork');
    };
    await fork();
    const sheet = app.locator('.sheet.open', { hasText: 'Fork this temporary chat?' });
    await expect(sheet).toContainText('what waits in its queue is dropped, not sent: “and the second question” and 1 more.');
    await sheet.getByText('Cancel', { exact: true }).click();
    await expect(app.locator('#temp-bar')).toBeVisible();
    await expect(app.locator('.queue-item')).toHaveCount(2);
    await fork();
    await sheet.getByText('Fork and drop it').click();
    await expect(app.locator('#toast')).toContainText('Forked – the copy is saved as an ordinary chat');
    await expect(app.locator('.queue-item')).toHaveCount(0);
    release();
    await app.click('#menu-btn');
    await app.click('#drawer-temp');
    await app.fill('#input', 'quick one');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last().locator('[aria-label="More"]')).toBeVisible({ timeout: 10000 });
    await fork();
    await expect(app.locator('#toast')).toContainText('Forked – the copy is saved as an ordinary chat');
    await expect(app.locator('.sheet.open')).toHaveCount(0);
  });
  // review of 744: the queue went out behind the question, which said it is dropped
  test('the reply ends while the question is open: the queue waits; Cancel sends it, Fork drops it', async ({ app }) => {
    let release;
    let gate;
    const asked = [];
    await app.route(`${MOCK}/**`, async (route) => {
      const body = route.request().postData() || '';
      if (/SLOWLY/.test(body)) asked.push(/and the (first|second) question/.exec(body)?.[1] || '');
      if (/SLOWLY/.test(body) && !/and the/.test(body)) await gate;
      await route.continue().catch(() => {});
    });
    const sheet = app.locator('.sheet.open', { hasText: 'Fork this temporary chat?' });
    const ask = async (text) => {
      gate = new Promise((r) => (release = r));
      await app.click('#menu-btn');
      await app.click('#drawer-temp');
      await app.fill('#input', 'SLOWLY one');
      await app.click('#send-btn');
      await app.waitForSelector('body.streaming');
      await app.fill('#input', text);
      await app.click('#send-btn');
      await app.click('#chat-more-btn');
      await app.click('#cm-fork');
      await expect(sheet).toContainText(`dropped, not sent: “${text}”`);
      release();
      await app.waitForSelector('body:not(.streaming)');
      await app.waitForTimeout(1500);
      await expect(sheet).toBeVisible();
      await expect(app.locator('.queue-item')).toHaveCount(1);
    };
    await ask('and the first question');
    expect(asked).not.toContain('first');
    await sheet.getByText('Cancel', { exact: true }).click();
    await expect.poll(() => asked).toContain('first');
    await expect(app.locator('.queue-item')).toHaveCount(0);
    await app.waitForSelector('body:not(.streaming)');
    await ask('and the second question');
    await sheet.getByText('Fork and drop it').click();
    await expect(app.locator('#toast')).toContainText('Forked – the copy is saved as an ordinary chat');
    await app.waitForTimeout(1000);
    expect(asked).not.toContain('second');
    await expect(app.locator('.msg.user')).toHaveCount(1);
  });
});

test.describe('a lorebook entry over the budget', () => {
  const E = (id, keys, content, o = {}) => ({ id, name: id, keys, content, enabled: true, order: 100, position: 'before', ...o });
  const BOOK = { id: 'lb', name: 'Harbour', scanDepth: 4, recursive: false, budgetTokens: 500, entries: [E('The old siege', ['pier'], 'w'.repeat(3600)), E('Lamp', ['lamp'], 'The lamp.')] };
  test.use({ appSettings: { lorebooks: [BOOK], prefs: { mode: 'rp' } } });
  test('is named with its size and the budget where the context is shown, and only when it started', async ({ app }) => {
    const rp = { personaId: 'roleplay', lorebookIds: ['lb'] };
    await put(app, chat('p', 'At the pier', ['We walk to the pier.', 'It is quiet.'], rp), chat('q', 'At home', ['We sit by the lamp.', 'It is warm.'], { ...rp, updatedAt: 900 }));
    const open = async (title) => {
      await app.click('#menu-btn');
      await app.click(`.conv-item:has-text("${title}")`);
      await app.click('#ctx-btn');
      await expect(app.locator('#ctx-sheet.open')).toBeVisible();
    };
    await open('At the pier');
    await expect(app.locator('#ctx-rows')).toContainText('Left out, over the budget: “The old siege” (~1,000 tokens). The lorebook “Harbour” sends at most 500 tokens at once.');
    await app.evaluate(() => document.querySelector('#ctx-sheet [data-close]').click());
    await open('At home');
    await expect(app.locator('#ctx-rows')).toContainText('World info');
    await expect(app.locator('#ctx-rows')).not.toContainText('Left out');
  });
});
