import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';

// Decision 763: roleplay and the two sides of the app, where the parts of rounds 5 to 9 meet.
const model = IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const phone = ({ files, png }) => {
  const off = async () => ({ remove() {} });
  globalThis.__ocmModelStore = { device: async () => ({ totalMem: 12e9, availMem: 6e9, abi: 'arm64-v8a', soc: 'other', freeBytes: 80e9, opencl: true }), addListener: off, list: async () => ({ models: files }), temp: async () => ({ bytes: 0, items: [] }), cancel: async () => {} };
  // each picture is held until __end(): made, or failed with these words
  const G = (globalThis.__gens = []);
  let now = null;
  globalThis.__end = (error) => now?.(error);
  globalThis.__ocmLocalDream = {
    addListener: off, status: async () => ({ running: false, model: '' }), stop: async () => {}, listLoras: async () => ({ loras: [] }), cancel: async () => {},
    generate: (o) => new Promise((res, rej) => {
      G.push(o.prompt);
      const seed = G.length;
      now = (error) => ((now = null), error ? rej(new Error(error)) : res({ png, width: o.width, height: o.height, seed, ms: 10, backend: 'cpu' }));
    }),
  };
};
const BLANK = { personality: '', scenario: '', mes_example: '', system_prompt: '', post_history_instructions: '' };
const AVERY = { id: 'c_avery', name: 'Avery', rp: true, cardMode: true, prompt: '', avatar: { emoji: '🎭', bg: '#345' }, look: { words: 'tall, short hair', outfits: [{ name: 'Work', words: 'blue overalls' }, { name: 'Rain', words: 'yellow raincoat' }] }, card: { ...BLANK, name: 'Avery', description: 'Avery keeps a lighthouse.', first_mes: 'Avery waves.' } };
const BO = { id: 'c_bo', name: 'Bo', rp: true, cardMode: true, prompt: '', avatar: { emoji: '🎣', bg: '#345' }, card: { ...BLANK, name: 'Bo', description: 'Bo mends boats.', first_mes: 'Ahoy.' } };
const PEOPLE = [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), AVERY, BO];
test.use({ appSettings: { personas: PEOPLE, defaultRpPersonaId: 'c_bo', prefs: { rpPics: 'auto', mode: 'rp', useMemory: false, storyMemory: false, episodes: false, rpRecall: false }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } } });
const T = Date.now() - 1e6;
const pic = (prompt) => `![the moment](imagine: ${prompt})`;
let reply = '';
async function start(app, ...chats) {
  await app.route('**/chat/completions', (r) => {
    if (!reply) return r.fallback();
    const ev = (d) => `data: ${JSON.stringify(d)}\n\n`;
    return r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: ev({ id: 'x', choices: [{ index: 0, delta: { content: reply } }] }) + ev({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
  });
  await app.addInitScript(phone, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
  await app.evaluate((list) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      for (const c of list) t.objectStore('conversations').put({ createdAt: 9, updatedAt: 9, model: 'glm-5.3', ...c });
      t.oncomplete = () => (q.result.close(), res());
    };
  }), chats);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const open = (app, title) => app.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-title').click(), title);
const gens = (app) => app.evaluate(() => globalThis.__gens);
const last = (app) => app.locator('.msg.assistant').last();
const ONE = { id: 'one', title: 'By the sea', personaId: 'c_avery', messages: [{ role: 'user', content: 'Hello.', at: T }, { role: 'assistant', personaId: 'c_avery', content: `First.\n\n${pic('Avery on the stairs')}`, at: T + 1 }] };
const side = async (app, m) => {
  await app.evaluate(() => document.body.classList.contains('drawer-open') || document.getElementById('menu-btn').click());
  await app.click(`.mode-tab[data-mode="${m}"]`);
  await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', m);
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
};

test('↻ on two pictures, then a swipe, and the new ones fail: the old pictures are still there', async ({ app }) => {
  const alts = [{ content: `First.\n\n${pic('Avery on the stairs')}\n\nThen.\n\n${pic('Avery at the lamp')}`, at: T }, { content: 'Second.', at: T }];
  await start(app, { ...ONE, messages: [ONE.messages[0], { ...ONE.messages[1], ...alts[0], alts, altIndex: 0 }] });
  await open(app, 'By the sea');
  const n = async (k) => expect.poll(async () => (await gens(app)).length).toBe(k);
  const both = async () => {
    await app.locator('.rp-pic-draw').nth(0).click();
    await app.locator('.rp-pic-draw').last().click();
  };
  await both();
  await n(1);
  await app.evaluate(() => globalThis.__end());
  await n(2);
  await app.evaluate(() => globalThis.__end());
  await expect(app.locator('.rp-pic-card img')).toHaveCount(2);
  await both(); // ↻: the first is in work, the second one waits
  await n(3);
  await last(app).locator('.pager-btn').nth(1).click();
  await expect(last(app)).toContainText('Second.');
  await app.evaluate(() => globalThis.__end('no memory'));
  await n(4);
  await app.evaluate(() => globalThis.__end('no memory'));
  await app.waitForTimeout(500);
  await last(app).locator('.pager-btn').nth(0).click();
  await expect(app.locator('.rp-pic-error')).toHaveCount(2);
  await expect(app.locator('.rp-pic-card img')).toHaveCount(2);
});

test('Retry while its first picture is drawn: it is under the version it was drawn for', async ({ app }) => {
  await start(app, ONE);
  await open(app, 'By the sea');
  await last(app).locator('.rp-pic-draw').click();
  await expect.poll(async () => (await gens(app)).length).toBe(1);
  reply = 'Second, without a picture.';
  await last(app).locator('button[aria-label="Retry"]').click();
  await expect(last(app)).toContainText('Second');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await app.evaluate(() => globalThis.__end());
  await app.waitForTimeout(500);
  await last(app).locator('.pager-btn').nth(0).click();
  await expect(last(app)).toContainText('First.');
  await expect(app.locator('.rp-pic-card img')).toHaveCount(1);
});

test('words in a new roleplay, its character deleted from the other side: they are not lost', async ({ app }) => {
  await start(app);
  await app.click('.persona-pick:has-text("Avery")');
  await app.click('#cv-chat');
  await expect(app.locator('.msg.assistant')).toContainText('Avery waves.');
  await app.fill('#input', 'Words I have not sent');
  await side(app, 'chat');
  await expect(app.locator('#input')).toHaveValue('');
  app.on('dialog', (d) => d.accept());
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.click('#persona-tabs [data-ptab="rp"]');
  await app.locator('#persona-list .persona-item', { hasText: 'Avery' }).click();
  await app.click('#pe-delete');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await side(app, 'rp');
  await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', 'rp');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#input')).toHaveValue('Words I have not sent');
});

const people = async (app) => Object.fromEntries((await app.evaluate(() => new Promise((res) => {
  indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (g) => (e.target.result.close(), res(g.target.result.personas)));
}))).map((p) => [p.name, p]));
const closeAll = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
const edit = async (app, name) => {
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.click('#persona-tabs [data-ptab="rp"]');
  await app.locator('#persona-list .persona-item', { hasText: name }).click();
  await expect(app.locator('#pe-name')).toHaveValue(name);
};

test('an expression portrait that is drawn while you open another character: it is its own, not the other one’s', async ({ app }) => {
  await start(app);
  await edit(app, 'Avery');
  await app.locator('#pe-look-box').evaluate((d) => (d.open = true));
  await app.locator('#pe-look-box .look-mood[data-mood="happy"] .look-mood-draw').click();
  await expect.poll(async () => (await gens(app)).length).toBe(1);
  app.on('dialog', (d) => d.accept());
  await closeAll(app);
  await edit(app, 'Bo');
  await app.evaluate(() => globalThis.__end());
  await expect.poll(async () => (await people(app)).Avery.look.portraits).toEqual(['happy']);
  await app.click('#pe-save');
  await expect(app.locator('#persona-editor')).not.toHaveClass(/open/);
  await app.waitForTimeout(500);
  expect((await people(app)).Bo.look).toBeUndefined();
  expect((await people(app)).Avery.look.portraits).toEqual(['happy']);
});

test('the editor closed and opened again while a portrait is drawn, and another one drawn there: both are kept, also when you save', async ({ app }) => {
  await start(app);
  const drawIt = async (m) => {
    await app.locator('#pe-look-box').evaluate((d) => (d.open = true));
    await app.locator(`#pe-look-box .look-mood[data-mood="${m}"] .look-mood-draw`).click();
  };
  await edit(app, 'Avery');
  await drawIt('happy');
  await expect.poll(async () => (await gens(app)).length).toBe(1);
  app.on('dialog', (d) => d.accept());
  await closeAll(app);
  await edit(app, 'Avery');
  await drawIt('sad');
  await app.evaluate(() => globalThis.__end());
  await expect.poll(async () => (await gens(app)).length).toBe(2);
  await app.evaluate(() => globalThis.__end());
  await expect.poll(async () => (await people(app)).Avery.look.portraits).toEqual(['happy', 'sad']);
  await app.fill('#pe-greeting', 'Good evening.');
  await app.click('#pe-save');
  await expect.poll(async () => (await people(app)).Avery.card.first_mes).toBe('Good evening.');
  expect((await people(app)).Avery.look.portraits).toEqual(['happy', 'sad']);
  // and taken out they stay out
  await edit(app, 'Avery');
  await app.locator('#pe-look-box').evaluate((d) => (d.open = true));
  await app.locator('#pe-look-box .look-moods-clear').click();
  await app.click('#pe-save');
  await expect.poll(async () => (await people(app)).Avery.look.portraits).toBeUndefined();
});

for (const [what, sent] of [['a roleplay', true], ['a new roleplay with words', false]])
  test(`the character of ${what} on the screen is deleted: Chat still opens the chat that was open there, and no word is lost`, async ({ app }) => {
    await start(app, ONE, { id: 'desk', title: 'Desk notes', personaId: 'assistant', messages: [{ role: 'user', content: 'Water the plants.', at: T }, { role: 'assistant', content: 'Noted.', at: T + 1 }] });
    await side(app, 'chat');
    await open(app, 'Desk notes');
    await app.fill('#input', 'words at the desk');
    await side(app, 'rp');
    if (sent) await open(app, 'By the sea');
    else {
      await app.click('.persona-pick:has-text("Avery")');
      await app.click('#cv-chat');
    }
    await app.fill('#input', 'words by the sea');
    app.on('dialog', (d) => d.accept());
    await edit(app, 'Avery');
    await app.click('#pe-delete');
    await closeAll(app);
    await app.waitForTimeout(1200); // (what is open is written down)
    await side(app, 'chat');
    await expect(app.locator('.msg.user')).toContainText('Water the plants.');
    await expect(app.locator('#input')).toHaveValue('words at the desk');
    if (sent) await open(app, 'By the sea');
    else {
      await side(app, 'rp');
      await app.click('#menu-btn');
      await app.click('#drawer-new');
    }
    await expect(app.locator('#input')).toHaveValue('words by the sea');
  });

test.describe('the assistant draws portraits', () => {
  test.use({ appSettings: { personas: PEOPLE, prefs: { rpPics: 'auto', tools: true, toolCreate: true, useMemory: false }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } } });
  test('and you save the character meanwhile: all of them are kept', async ({ app }) => {
    reply = '';
    await start(app);
    await app.fill('#input', `DOCALLS ${JSON.stringify([['edit_persona', { persona: 'Avery', draw_portraits: ['happy', 'sad'] }]])}`);
    await app.click('#send-btn');
    await app.locator('#ask-options .menu-item').first().click();
    await expect.poll(async () => (await gens(app)).length).toBe(1);
    await edit(app, 'Avery');
    await app.fill('#pe-greeting', 'Good evening.');
    await app.click('#pe-save');
    await expect.poll(async () => (await people(app)).Avery.card.first_mes).toBe('Good evening.');
    await app.evaluate(() => globalThis.__end());
    await expect.poll(async () => (await gens(app)).length).toBe(2);
    await app.evaluate(() => globalThis.__end());
    await expect.poll(async () => (await people(app)).Avery.look.portraits).toEqual(['happy', 'sad']);
    expect((await people(app)).Avery.card.first_mes).toBe('Good evening.');
  });
});

test('lore suggestions asked for twice: the list is of the last one, and what you tick is added', async ({ app }) => {
  await start(app, ONE);
  await open(app, 'By the sea');
  const held = [];
  await app.route('**/chat/completions', (r) => void held.push(r));
  await app.evaluate(() => document.querySelector('#lore-suggest').click());
  await expect.poll(() => held.length).toBe(1);
  await app.evaluate(() => document.querySelector('#loresug-redo').click());
  await expect.poll(() => held.length).toBe(2);
  const say = (r, name) => r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: `data: ${JSON.stringify({ id: 'x', choices: [{ index: 0, delta: { content: JSON.stringify({ entries: [{ name, keys: [name.toLowerCase()], content: `${name} is old and stands by the sea.` }] }) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` });
  await say(held[0], 'Tower');
  await app.waitForTimeout(400);
  await say(held[1], 'Harbour');
  await expect(app.locator('#loresug-list')).toContainText('Harbour');
  await expect(app.locator('#loresug-list .review-item')).toHaveCount(1);
});
