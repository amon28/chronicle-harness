import { test, expect, send, MOCK } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// A roleplay on Claude with an author's note at depth 4: the note moves with every turn, so the request has a cache point
// before it, and the next turn starts with the same text up to there. Off (Settings › Data › Speed switches): as before.
const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: 'You are Mira.', card: { name: 'Mira', description: 'An archivist.', first_mes: 'Hi.' } };
const BO = { ...MIRA, id: 'p_bo', name: 'Bo', prompt: 'You are Bo.', card: { name: 'Bo', description: 'A sailor.', first_mes: 'Ahoy.' } };
test.use({
  appSettings: {
    model: 'pvT:claude-opus-5-5',
    personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA, BO],
    providers: [{ id: 'pvT', kind: 'anthropic', name: 'Anthropic (Claude)', baseUrl: MOCK + '/anthropic', apiKey: 'sk-ant-good', via: 'native', models: 'claude-opus-5-5', context: 1000000, enabled: true }],
  },
});

const open = async (app, group = null) => {
  await app.evaluate(
    (group) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          const messages = [{ role: 'assistant', content: 'Hi.', personaId: 'p_mira' }, ...[1, 2, 3].flatMap((n) => [{ role: 'user', content: `question ${n}` }, { role: 'assistant', content: `answer ${n}`, personaId: 'p_mira' }, ...(group ? [{ role: 'assistant', content: `Bo says ${n}`, personaId: 'p_bo' }] : [])])];
          t.objectStore('conversations').put({ id: 'rp1', title: 'RP test', personaId: 'p_mira', model: 'pvT:claude-opus-5-5', createdAt: Date.now(), updatedAt: Date.now(), authorsNote: { text: 'Keep it calm.', depth: 4, role: 'system' }, messages, ...(group ? { group } : {}) });
          t.oncomplete = () => res();
        };
      }),
    group,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
  await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('RP test'))?.querySelector('.conv-title')?.click());
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(app.locator('.msg.assistant').last()).toContainText(group ? 'Bo says 3' : 'answer 3');
};
const asked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r._anthropic && JSON.stringify(r.messages).includes('question 1'));
const blocks = (r) => r.messages.flatMap((m) => m.content);
const points = (r) => blocks(r).filter((b) => b.cache_control).map((b) => b.text);
const upTo = (r, text) => {
  const all = blocks(r).map((b) => b.text ?? b.type);
  return all.slice(0, all.indexOf(text) + 1);
};

test('the point stands before the note, and the next turn starts the same up to there', async ({ app, request }) => {
  await open(app);
  await send(app, 'question 4');
  await send(app, 'question 5');
  const [a, b] = (await asked(request)).slice(-2);
  expect(points(a)).toContain('question 2'); // before the 4th message from the end
  expect(points(b)).toContain('question 3');
  expect(upTo(b, 'question 2')).toEqual(upTo(a, 'question 2'));
  expect(blocks(a)[blocks(a).findIndex((x) => x.text === 'question 2') + 1].text).toContain("[Author's note: Keep it calm.]");
  for (const r of [a, b]) expect([...(r.system || []), ...blocks(r)].filter((x) => x.cache_control).length + (r.cache_control ? 1 : 0)).toBeLessThanOrEqual(4);
});

test('switched off in the settings: the request of before', async ({ app, request }) => {
  await open(app);
  const box = app.locator('[data-speed="claude-depth-point"]');
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary');
  await expect(box).toBeChecked();
  await box.evaluate((x) => x.click());
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await send(app, 'question 4');
  const r = (await asked(request)).at(-1);
  expect(points(r)).not.toContain('question 2');
  expect(JSON.stringify(blocks(r))).toContain("[Author's note: Keep it calm.]");
});

test('a group: the point is not between two messages that become one text next turn', async ({ app, request }) => {
  await open(app, { members: ['p_mira', 'p_bo'], mode: 'all', name: '', scenario: '', mainId: null, sceneId: null });
  const replies = app.locator('.msg.assistant');
  for (const [text, total] of [['question 4', 9], ['question 5', 11]]) {
    await app.fill('#input', text);
    await app.click('#send-btn');
    await expect(replies).toHaveCount(total, { timeout: 30000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming') && !document.querySelector('.msg.assistant.streaming-msg'), null, { timeout: 30000 });
  }
  const all = await asked(request);
  for (const [who, point] of [['An archivist.', 'answer 2'], ['A sailor.', 'Bo says 2']]) {
    const own = all.filter((r) => r.system[0].text.includes(who)).slice(-2);
    expect(own).toHaveLength(2);
    const [a, b] = own;
    // the note parts Bo's words from the user's here (or the user's from Mira's), and next turn they are one text
    expect(points(a)).toContain(point);
    expect(upTo(b, point).length).toBeGreaterThan(2);
    expect(upTo(b, point)).toEqual(upTo(a, point));
  }
});
