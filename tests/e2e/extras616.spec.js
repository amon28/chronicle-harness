// Decision 616: charts and flashcards in replies, /council, /recap, reading a chat aloud, the home-screen widget.
import { test, expect, send, MOCK } from './helpers.js';

const reply = (app) => app.locator('#messages > .msg.assistant').last();
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
/** Put chats into storage and start the app again. */
const put = async (app, ...convs) => {
  await app.evaluate(
    (list) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          for (const c of list) t.objectStore('conversations').put(c);
          t.oncomplete = () => res();
        };
      }),
    convs,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-title', { hasText: title }).click();
};
const chat = (id, title, messages, more = {}) => {
  const at = Date.now() - 60000;
  return { id, title, createdAt: at, updatedAt: at, messages: messages.map(([role, content]) => ({ role, content, at })), ...more };
};
const typed = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const settingsPage = async (app, page) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click(`.set-item[data-page="${page}"]`);
};

test('a chart block is drawn, shows its values, and is a table too', async ({ app }) => {
  const doc = { type: 'bar', title: 'Rain', unit: 'mm', labels: ['May', 'June'], series: [{ name: 'Here', data: [40, 72] }] };
  await put(app, chat('c1', 'Weather', [['user', 'Rain?'], ['assistant', 'So:\n\n```chart\n' + JSON.stringify(doc) + '\n```\n\nand\n\n```chart\n{"type":"bar"}\n```']]));
  await open(app, 'Weather');
  const card = reply(app).locator('.chart-card');
  await expect(card).toHaveCount(1);
  await expect(card.locator('.chart-title')).toHaveText('Rain');
  await expect(card.locator('svg.chart-svg')).toBeVisible();
  await card.locator('.chart-plot').focus();
  await app.keyboard.press('ArrowRight');
  await expect(card.locator('.chart-tip')).toContainText('40');
  await card.getByRole('button', { name: 'Table' }).click();
  await expect(card.locator('.chart-table')).toContainText('June');
  await expect(card.locator('.chart-table')).toContainText('72');
  await expect(card.locator('.chart-plot')).toBeHidden();
  await expect(reply(app).locator('.map-error')).toContainText('could not be drawn');
});

test('flashcards: flip one, keep them, practise today’s', async ({ app }) => {
  await put(app, chat('c1', 'Capitals', [['user', 'Quiz me'], ['assistant', '```cards\nQ: Capital of France?\nA: Paris\n\nQ: Capital of Italy?\n- [ ] Milan\n- [x] Rome\n```']]));
  await open(app, 'Capitals');
  const block = reply(app).locator('.fc-block');
  await expect(block.locator('.fc-q')).toContainText('France');
  await expect(block).not.toContainText('Paris');
  await block.getByRole('button', { name: 'Show answer' }).click();
  await expect(block.locator('.fc-a')).toContainText('Paris');
  await block.getByRole('button', { name: 'Next card' }).click();
  await block.locator('.fc-opt', { hasText: 'Milan' }).click();
  await expect(block.locator('.fc-opt.right')).toContainText('Rome');
  await expect(block.locator('.fc-opt.wrong')).toContainText('Milan');
  await block.getByRole('button', { name: 'Keep these' }).click();
  await app.fill('#text-input', 'Capitals deck');
  await app.click('#text-ok');
  await expect(block.getByRole('button', { name: /In “Capitals deck”/ })).toBeVisible();

  await typed(app, '/cards');
  const sheet = app.locator('#cards-sheet');
  await expect(sheet).toContainText('Capitals deck');
  await sheet.locator('.fc-go').click();
  await sheet.getByRole('button', { name: 'Show answer' }).click();
  await sheet.locator('.fc-grade', { hasText: 'Good' }).click();
  await expect(sheet.locator('.fc-q')).toContainText('Italy');
  await sheet.locator('.fc-opt', { hasText: 'Rome' }).click();
  await sheet.locator('.fc-grade', { hasText: 'Easy' }).click();
  await expect(sheet.locator('.fc-end')).toContainText('2 cards practised');
});

test('/council: the ticked models answer, one merges, later replies see only that', async ({ app, request }) => {
  await typed(app, '/council Tea or coffee?');
  const sheet = app.locator('#council-sheet');
  await expect(app.locator('#council-q')).toHaveValue('Tea or coffee?');
  const ticked = sheet.locator('#council-models input:checked');
  for (let n = await ticked.count(); n > 0; n--) await ticked.first().click();
  await expect(ticked).toHaveCount(0);
  await expect(app.locator('#council-go')).toBeDisabled();
  await app.fill('#council-search', 'GLM-5.3');
  await sheet.locator('#council-models label', { hasText: /GLM-5\.3(?!-)/ }).locator('input').check();
  await app.fill('#council-search', 'Kimi K3');
  await sheet.locator('#council-models label', { hasText: /Kimi K3(?!\.)/ }).locator('input').check();
  await expect(app.locator('#council-cost')).toContainText('3 requests');
  expect(await requests(request)).toHaveLength(0); // nothing is asked before the tap
  await app.click('#council-go');
  await expect(reply(app).locator('.council-tabs .chip')).toHaveCount(2);
  await expect(reply(app).locator('.council-note')).toContainText('One answer from 2', { timeout: 15000 });
  const asked = await requests(request);
  expect(asked.slice(0, 2).map((r) => r.model).sort()).toEqual(['glm-5.3', 'kimi-k3']);
  expect(asked[2].messages[0].content).toContain('Where they disagree');
  await reply(app).locator('.council-tabs .chip').first().click();
  await expect(reply(app).locator('.council-answer')).toContainText('Reply #');
  await send(app, 'thanks');
  const last = (await requests(request)).at(-1);
  expect(last.messages.filter((m) => m.role === 'assistant')).toHaveLength(1);
});

test('/recap: said first, private chats are not read, a chat of its own that can be opened from', async ({ app, request }) => {
  await put(
    app,
    chat('c1', 'Garden plans', [['user', 'When do I plant tulips?'], ['assistant', 'In autumn.']]),
    chat('c2', 'Hidden one', [['user', 'the secret word is walrus'], ['assistant', 'Noted.']], { locked: true }),
    { ...chat('c3', 'Old one', []), updatedAt: 5, messages: [{ role: 'user', content: 'ancient history', at: 5 }, { role: 'assistant', content: 'Yes', at: 5 }] },
  );
  await typed(app, '/recap week');
  await expect(app.locator('#recap-days')).toHaveValue('7');
  await expect(app.locator('#recap-kinds')).toContainText('1 chat');
  await expect(app.locator('#recap-rp')).toBeDisabled();
  await expect(app.locator('#recap-cost')).toContainText('1 request');
  expect(await requests(request)).toHaveLength(0);
  await app.click('#recap-go');
  await expect(reply(app)).toContainText('Reply #', { timeout: 15000 });
  await expect(reply(app).locator('.recap-chats summary')).toHaveText('The chat in it');
  const sent = JSON.stringify(await requests(request));
  expect(sent).toContain('When do I plant tulips?');
  expect(sent).not.toContain('walrus');
  expect(sent).not.toContain('ancient history');
  await app.click('#menu-btn');
  await expect(app.locator('#conv-list .conv-title', { hasText: 'Recap ' })).toHaveCount(1);
  await app.locator('#conv-list .conv-title', { hasText: 'Recap ' }).click();
  await reply(app).locator('.recap-chats summary').click();
  await reply(app).locator('.recap-links .chip', { hasText: 'Garden plans' }).click();
  await expect(reply(app)).toContainText('In autumn.');
});

test('reading a chat from a message on: pause, back, forward, and Android is told', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: { getVoices: () => [{ name: 'Alice', lang: 'en-US', localService: true }], speak: (u) => (globalThis.__spoken.push(u.text), (globalThis.__end = () => u.onend?.())), cancel: () => {} },
    });
    window.SpeechSynthesisUtterance = function (t) {
      this.text = t;
    };
    globalThis.__shown = [];
    globalThis.__ocmReader = {
      addListener: (name, fn) => ((globalThis.__control = fn), Promise.resolve({ remove() {} })),
      show: async (o) => (globalThis.__shown.push(o), { focus: true }),
      hide: async () => void globalThis.__shown.push('hidden'),
    };
  });
  await put(app, chat('c1', 'Tale', [['user', 'Begin'], ['assistant', 'Once upon a time.'], ['user', 'And then?'], ['assistant', 'The end came.']]));
  await open(app, 'Tale');
  await app.locator('#messages > .msg.assistant').first().locator('[aria-label="More"]').click();
  await app.click('#mm-speak-from');
  const spoken = () => app.evaluate(() => globalThis.__spoken.map((x) => x.trim()));
  await expect.poll(spoken).toEqual(['Once upon a time.']);
  await expect(app.locator('#tts-pill')).toBeVisible();
  await app.evaluate(() => globalThis.__end());
  await expect.poll(spoken).toEqual(['Once upon a time.', 'And then?']);
  await app.click('#tts-play');
  await expect(app.locator('#tts-what')).toContainText('Paused');
  await expect.poll(() => app.evaluate(() => globalThis.__shown.at(-1).playing)).toBe(false);
  await app.evaluate(() => globalThis.__control({ what: 'next' })); // the headphones
  await expect.poll(async () => (await spoken()).at(-1)).toBe('The end came.');
  await app.click('#tts-stop');
  await expect(app.locator('#tts-pill')).toBeHidden();
  await expect.poll(() => app.evaluate(() => globalThis.__shown.at(-1))).toBe('hidden');
});

test('the home-screen widget: placed from Settings, given only what it shows, nothing private', async ({ app }) => {
  await expect(app.locator('#open-widgets')).toBeHidden(); // no Android here
  await app.addInitScript(() => {
    globalThis.__puts = [];
    globalThis.__pins = [];
    globalThis.__placed = [{ kind: 'task', id: '' }];
    globalThis.__ocmWidgets = {
      addListener: (name, fn) => ((globalThis.__changed = fn), Promise.resolve({ remove() {} })),
      state: async () => ({ shown: globalThis.__placed }),
      put: async (o) => void globalThis.__puts.push(o),
      pin: async (o) => (globalThis.__pins.push(o), { asked: true }),
    };
  });
  const next = Date.now() + 3600000;
  const task = (prompt) => ({ schedules: [{ id: prompt, next, prompt }] });
  await put(app, chat('c1', 'News', [['user', 'a'], ['assistant', 'b']], task('Look for news')), chat('c2', 'Hidden one', [['user', 'a'], ['assistant', 'b']], { ...task('walrus'), locked: true }));
  await settingsPage(app, 'notify');
  await app.click('#open-widgets');
  await app.locator('#choose-list .menu-item', { hasText: 'next scheduled task' }).click();
  await expect.poll(() => app.evaluate(() => globalThis.__pins)).toEqual([{ kind: 'task', id: '', name: '' }]);
  const last = await app.evaluate(() => globalThis.__puts.at(-1).data);
  expect(last).toEqual({ tasks: [{ at: next, title: 'News', what: 'Look for news', conv: 'c1' }] });
  expect(JSON.stringify(await app.evaluate(() => globalThis.__puts))).not.toContain('walrus');
});
