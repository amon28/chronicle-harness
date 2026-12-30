import fs from 'node:fs';
import { test, send, MOCK } from './helpers.js';

// Not a check: it records the requests of made-up roleplays with a lorebook for research/bench/lore-after-chat (skipped
// without LORE_RECORD=<folder>). Old way and new way take turns; the switch is speed:lore-after-chat.
const dir = process.env.LORE_RECORD;
const runs = Number(process.env.LORE_RUNS) || 5;
const SENDS = 12;
const WORDS = 'the rain lantern harbour quiet she turns toward a door and says nothing while old maps burn slowly under glass he waits for someone who knew this road before winter came with salt on its breath captain letters bell tower river again'.split(' ');
const rng = (s) => () => ((s = (s + 0x6d2b79f5) | 0), (((Math.imul(s ^ (s >>> 15), 1 | s) ^ (s >>> 7)) >>> 0) % 1e6) / 1e6);
const NAMES = Array.from({ length: 60 }, (_, i) => ['Bra', 'Kel', 'Ond', 'Tam', 'Vess', 'Mor'][i % 6] + ['ric', 'dan', 'wyn', 'ola', 'ith', 'ost', 'una', 'eck', 'ara', 'ume'][Math.floor(i / 6)]);

function world(seed) {
  const r = rng(seed * 7919);
  const words = (lo, hi) => Array.from({ length: Math.round(lo + r() * (hi - lo)) }, () => WORDS[Math.floor(r() * WORDS.length)]).join(' ');
  // a story names a few people often and most of them seldom
  const name = () => NAMES[Math.floor(r() ** 2 * NAMES.length)];
  const say = (lo, hi) => `${words(lo, hi)} ${name()} ${words(5, 15)}${r() < 0.5 ? ` ${name()}` : ''}.`;
  const entries = NAMES.map((n, i) => ({ id: 'e' + i, name: n, keys: [n], content: `${n} ${words(30, 90)}.`, enabled: true, order: 100 + i, position: i % 3 ? 'before' : 'after' }));
  for (let i = 0; i < 3; i++) entries.push({ id: 'c' + i, name: 'Always ' + i, keys: [], constant: true, content: `Of the city: ${words(30, 60)}.`, enabled: true, order: i, position: 'before' });
  const story = (n) => Array.from({ length: n }, () => `- ${say(6, 12)}`).join('\n');
  const first = story(9);
  return {
    book: { id: 'lb', name: 'Made up', scanDepth: 4, budgetTokens: 2048, recursive: true, entries },
    messages: Array.from({ length: 120 }, (_, i) => (i % 2 ? say(60, 160) : say(15, 45))),
    says: Array.from({ length: SENDS }, () => say(15, 45)),
    stories: [first, `${first}\n${story(3)}`],
    note: `[Author's note] ${words(20, 40)}`,
  };
}
const put = (app, w, change = null) =>
  app.evaluate(
    ([chat, change]) =>
      new Promise((done) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          const s = t.objectStore('conversations');
          if (chat) s.put(chat);
          else s.get('made-up').onsuccess = (e) => s.put({ ...e.target.result, story: change });
          t.oncomplete = done;
        };
      }),
    [w, change],
  );
async function open(app) {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]')?.click());
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("The made-up story")');
}

test.describe.configure({ mode: 'parallel' });
for (let run = 1; run <= runs; run++)
  test.describe(`story ${run}`, () => {
    const w = world(run);
    test.use({ appSettings: { lorebooks: [w.book], prefs: { mode: 'rp', rpRecall: false, episodes: false, storyMemory: false, autoCompact: false } } });
    for (const kind of ['plain', 'note', 'group'])
      for (const way of ['old', 'new'])
        test(`${kind} ${way}`, async ({ app, request }) => {
          test.skip(!dir, 'only for the measurement');
          test.setTimeout(120_000);
          await app.evaluate((v) => localStorage.setItem('speed:lore-after-chat', v), way === 'new' ? '1' : '0');
          await put(app, {
            id: 'made-up', title: 'The made-up story', createdAt: 1, updatedAt: Date.now(), personaId: 'roleplay', lorebookIds: ['lb'],
            ...(kind === 'note' ? { authorsNote: { text: w.note, depth: 4 } } : {}),
            ...(kind === 'group' ? { group: { members: ['roleplay', 'narrator'], mode: 'all', name: '', scenario: '' } } : {}),
            story: { text: w.stories[0], upto: 100, at: 1 },
            messages: w.messages.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: t, at: i + 1, ...(i % 2 ? { personaId: kind === 'group' && i % 4 === 3 ? 'narrator' : 'roleplay', model: 'glm-5.3' } : {}) })),
          });
          await open(app);
          for (const [i, text] of w.says.entries()) {
            if (i === SENDS / 2) {
              // the story memory is brought up to date once, as the app does it every 16 messages
              await put(app, null, { text: w.stories[1], upto: 116, at: 2 });
              await open(app);
            }
            await send(app, text);
          }
          const all = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(`${dir}/${kind}-${way}-${run}.json`, JSON.stringify(all.map(({ messages }) => messages)));
        });
  });
