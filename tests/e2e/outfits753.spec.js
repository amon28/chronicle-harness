import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { test, expect, send, closeSheets } from './helpers.js';
import { readCard, writePngText } from '../../src/cards.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';

// decision 753: outfits for pictures in roleplay – what reaches the (stand-in) image model after each step
const model = IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const fakes = ({ files, png }) => {
  const nothing = async () => ({ remove() {} });
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 12 * 1024 ** 3, availMem: 6 * 1024 ** 3, abi: 'arm64-v8a', soc: 'other', freeBytes: 80 * 1024 ** 3, opencl: true }),
    addListener: nothing,
    list: async () => ({ models: files }),
    temp: async () => ({ bytes: 0, items: [] }),
    cancel: async () => {},
  };
  globalThis.__asked = [];
  globalThis.__ocmLocalDream = {
    addListener: nothing,
    status: async () => ({ running: false, model: '' }),
    stop: async () => {},
    cancel: async () => {},
    listLoras: async () => ({ loras: [] }),
    generate: async (o) => (globalThis.__asked.push(o.prompt), { png, width: o.width, height: o.height, seed: 1, ms: 5, backend: 'cpu' }),
  };
};
test.use({
  acceptDownloads: true,
  appSettings: { prefs: { rpPics: 'auto', tools: true, toolWeb: false, toolPython: false }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } },
});
let reply = null; // what the chat's model answers now
test.beforeEach(async ({ app }) => {
  reply = null;
  await app.route('**/chat/completions', async (r) => {
    const sent = r.request().postDataJSON();
    const text = String(sent?.messages?.[0]?.content || '').startsWith('You get the appearance words') ? '3, 5' : String(sent?.messages?.[0]?.content || '').startsWith('You write prompts for a Stable') ? 'a woman, sea' : reply;
    if (!text) return r.fallback();
    asked.push(sent);
    const ev = (d) => `data: ${JSON.stringify(d)}\n\n`;
    const d = { role: 'assistant', content: text };
    await r.fulfill({ status: 200, contentType: sent.stream ? 'text/event-stream' : 'application/json', headers: { 'access-control-allow-origin': '*' }, body: sent.stream ? ev({ id: 'x', choices: [{ index: 0, delta: d }] }) + ev({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' : JSON.stringify({ id: 'x', choices: [{ index: 0, message: d, finish_reason: 'stop' }] }) });
  });
  asked.length = 0;
  await app.addInitScript(fakes, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});
const asked = []; // requests to the chat's model

const UNIFORM = { name: 'School uniform', words: 'white blouse, navy skirt', when: 'at school' };
const SWIM = { name: 'Swimsuit', words: 'red one-piece swimsuit', when: 'at the beach' };
const LOOK = { words: '1girl, black hair', outfits: [UNIFORM, SWIM], cast: [{ name: 'Ren', words: '1boy, blond', outfits: [{ name: 'Suit', words: 'grey suit' }] }] };
const cardFile = (name, look, more = '') => ({
  name: `${name}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name, description: `${name} keeps the lighthouse.${more}`, personality: '', scenario: '', first_mes: `*${name} looks up.* "Hello."`, mes_example: '', extensions: look ? { chronicle: { look } } : {} } })),
});
const importCard = async (app, name, look, more) => {
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.setInputFiles('#card-file', cardFile(name, look, more));
  await expect(app.locator('#persona-list .persona-title', { hasText: name }).first()).toBeVisible();
};
const openEditor = async (app, name, nth = 0) => {
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.locator('#persona-list .persona-item', { hasText: name }).nth(nth).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
};
const startChat = async (app, name) => {
  await closeSheets(app);
  await app.click(`.persona-pick:has-text("${name}")`);
  await app.click('#cv-chat');
};
const drawn = (app) => app.evaluate(() => globalThis.__asked);
/** The model's next reply has this picture → what the image model was asked. */
const picture = async (app, prompt, text = 'go on') => {
  const n = (await drawn(app)).length;
  reply = `*Then.*\n\n![The moment](imagine: ${prompt})`;
  await send(app, text);
  await expect.poll(async () => (await drawn(app)).length, { timeout: 15000 }).toBe(n + 1);
  return (await drawn(app)).at(-1);
};
const own = (app) => app.locator('#pe-look-box .look-outfits').first();
const shot = async (app, name) => {
  if (!process.env.OUTFIT_PICS) return;
  for (const colorScheme of ['light', 'dark']) {
    await app.emulateMedia({ colorScheme });
    await app.waitForTimeout(300);
    await app.screenshot({ path: `${process.env.OUTFIT_PICS}/${name}-${colorScheme}.png` });
  }
};

test('the editor: add, default, delete, save, reopen, a cast row, duplicate, export and import', async ({ app }) => {
  await importCard(app, 'Mara');
  await openEditor(app, 'Mara');
  const box = own(app);
  await expect(box.locator('.outfit-fold')).not.toHaveAttribute('open', '');
  await box.locator('.outfit-fold > summary').click();
  for (const o of [UNIFORM, SWIM, { name: 'Coat', words: 'long coat', when: '' }]) {
    await box.locator('.outfit-add').click();
    const row = box.locator('.outfit-row').last();
    await row.locator('.outfit-name').fill(o.name);
    await row.locator('.outfit-words').fill(o.words);
    await row.locator('.outfit-when').fill(o.when);
  }
  await box.locator('.outfit-star').nth(1).click(); // the swimsuit is the default now
  await expect(box.locator('.outfit-name').first()).toHaveValue('Swimsuit');
  await box.locator('.outfit-del').nth(2).click();
  await app.click('#pe-look-box .look-cast > summary');
  await app.click('#pe-look-box .cast-add');
  const ren = app.locator('#pe-look-box .cast-row');
  await ren.locator('.cast-name').fill('Ren');
  await ren.locator('.outfit-fold > summary').click();
  await ren.locator('.outfit-add').click();
  await ren.locator('.outfit-name').fill('Suit');
  await ren.locator('.outfit-words').fill('grey suit');
  await box.scrollIntoViewIfNeeded();
  await shot(app, 'editor');
  if (process.env.OUTFIT_PICS) await ren.evaluate((x) => x.scrollIntoView());
  await shot(app, 'cast');
  await app.click('#pe-save');
  const check = async (nth = 0, name = 'Mara') => {
    await openEditor(app, name, nth);
    await expect(own(app).locator('.outfit-name')).toHaveCount(2);
    await expect(own(app).locator('.outfit-name').first()).toHaveValue('Swimsuit');
    await expect(own(app).locator('.outfit-words').first()).toHaveValue(SWIM.words);
    await expect(own(app).locator('.outfit-when').first()).toHaveValue(SWIM.when);
    await expect(app.locator('#pe-look-box .cast-row .outfit-name')).toHaveValue('Suit');
  };
  await check();
  // out as a file, and in again under another name
  await app.click('#pe-export');
  const [dl] = await Promise.all([app.waitForEvent('download'), app.locator('#choose-list .menu-item', { hasText: 'JSON' }).click()]);
  const card = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  expect(card.data.extensions.chronicle.look.outfits.map((o) => o.name)).toEqual(['Swimsuit', 'School uniform']);
  card.data.name = 'Nora';
  card.data.description = 'Nora paints ships in a town far away.';
  card.data.first_mes = 'Nora waves.';
  await closeSheets(app);
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.setInputFiles('#card-file', { name: 'n.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(card)) });
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Nora' })).toBeVisible();
  await check(0, 'Nora');
  // and a duplicate (held on the start screen)
  await closeSheets(app);
  const at = await app.locator('.persona-pick:has-text("Nora")').boundingBox();
  await app.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await app.mouse.down();
  await app.waitForTimeout(500);
  await app.mouse.up();
  await app.click('#hm-copy');
  await expect(app.locator('.persona-pick', { hasText: 'Nora (copy)' })).toBeVisible();
  await check(0, 'Nora (copy)');
});

test('✂ moves the clothes only after the preview and Yes', async ({ app }) => {
  await importCard(app, 'Mara', { words: '1girl, black hair, school uniform, blue eyes, brown loafers' });
  await openEditor(app, 'Mara');
  const words = app.locator('#pe-look-box .look-words').first();
  const box = own(app);
  const cut = box.locator('.outfit-split');
  await cut.click();
  await expect(box.locator('.split-body')).toHaveValue('1girl, black hair, blue eyes');
  await expect(box.locator('.split-clothes')).toHaveValue('school uniform, brown loafers');
  await expect(words).toHaveValue('1girl, black hair, school uniform, blue eyes, brown loafers');
  await box.scrollIntoViewIfNeeded();
  await shot(app, 'split');
  await box.locator('.split-no').click();
  await expect(words).toHaveValue('1girl, black hair, school uniform, blue eyes, brown loafers');
  await expect(box.locator('.outfit-row')).toHaveCount(0);
  await cut.click();
  await box.locator('.split-name').fill('Uniform');
  await box.locator('.split-yes').click();
  await expect(words).toHaveValue('1girl, black hair, blue eyes');
  await expect(box.locator('.outfit-name')).toHaveValue('Uniform');
  await expect(box.locator('.outfit-words')).toHaveValue('school uniform, brown loafers');
  await expect(cut).toBeHidden();
});

test('the story: default, an outfit, other clothes, kept until it changes, a swipe, an old picture again, two people', async ({ app }) => {
  test.setTimeout(90000);
  await importCard(app, 'Mara', LOOK);
  await startChat(app, 'Mara');
  expect(await picture(app, 'Mara at the gate')).toBe('1girl, black hair, white blouse, navy skirt, Mara at the gate');
  const told = JSON.stringify(asked.at(-1).messages);
  expect(told).toContain('Mara: now \\"School uniform\\"; also \\"Swimsuit\\" (at the beach).');
  expect(told).not.toContain('Suit\\"; '); // Ren is not in the scene
  expect(await picture(app, 'Mara {swimsuit} by the sea')).toBe('1girl, black hair, red one-piece swimsuit, Mara by the sea');
  expect(await picture(app, 'Mara on the sand')).toBe('1girl, black hair, red one-piece swimsuit, Mara on the sand');
  expect(JSON.stringify(asked.at(-1).messages)).toContain('Mara: now \\"Swimsuit\\"');
  expect(await picture(app, 'Mara {torn raincoat} and Ren, storm')).toBe('1girl, black hair, torn raincoat, 1boy, blond, grey suit, Mara and Ren, storm');
  expect(await picture(app, 'Mara in a green dress, dancing')).toBe('1girl, black hair, Mara in a green dress, dancing');
  // another version of the reply with the raincoat's successor: what counts is on screen
  const n = (await drawn(app)).length;
  reply = '*Again.*\n\n![x](imagine: Mara {school uniform} at a desk)';
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-retry');
  await expect.poll(async () => (await drawn(app)).length, { timeout: 15000 }).toBe(n + 1);
  expect(await picture(app, 'Mara reads')).toContain('white blouse');
  // the picture on the sand once more: the swimsuit, as then
  const old = app.locator('.msg.assistant', { hasText: 'Then.' }).nth(2);
  await old.locator('.rp-pic-card').scrollIntoViewIfNeeded();
  await old.locator('.rp-pic-draw').click();
  await expect.poll(async () => (await drawn(app)).at(-1), { timeout: 15000 }).toBe('1girl, black hair, red one-piece swimsuit, Mara on the sand');
});

test('by hand: in the chat’s settings and in who’s who; a later reply changes it', async ({ app }) => {
  test.setTimeout(90000);
  await importCard(app, 'Mara', LOOK);
  await startChat(app, 'Mara');
  await picture(app, 'Mara at the gate');
  await app.click('#persona-name-btn');
  await app.click('#wear-box > summary');
  await expect(app.locator('#wear-sum')).toContainText('Mara: School uniform');
  const row = app.locator('#wear-list .wear-row', { hasText: 'Mara' }).first();
  await row.locator('.wear-sel').selectOption({ label: 'Swimsuit (at the beach)' });
  await expect(app.locator('#wear-sum')).toContainText('Mara: Swimsuit');
  await app.locator('#wear-box').scrollIntoViewIfNeeded();
  await shot(app, 'sheet');
  await closeSheets(app);
  expect(await picture(app, 'Mara waits')).toContain('red one-piece swimsuit');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item .conv-title').first().click();
  await expect(app.locator('.msg.assistant')).toHaveCount(3);
  reply = '*Mara smiles.*';
  await send(app, 'hey');
  await app.locator('.msg.assistant').last().locator('.nm', { hasText: 'Mara' }).click();
  const panel = app.locator('.who-panel');
  await expect(panel.locator('.who-h', { hasText: 'Wears' })).toBeVisible();
  await panel.locator('.wear-sel').selectOption('own');
  await panel.locator('.wear-words').fill('yellow raincoat');
  await panel.locator('.wear-ok').click();
  await expect(panel.locator('.wear-note')).toContainText('Set by you');
  await app.waitForTimeout(400);
  await shot(app, 'who');
  const n = (await drawn(app)).length;
  await panel.locator('button', { hasText: 'Draw them' }).click();
  await expect.poll(async () => (await drawn(app)).length, { timeout: 15000 }).toBe(n + 1);
  expect((await drawn(app)).at(-1)).toContain('yellow raincoat');
  await panel.locator('.who-tab').click();
  expect(await picture(app, 'Mara in the rain')).toContain('yellow raincoat');
  expect(await picture(app, 'Mara {school uniform} in class')).toContain('white blouse');
  expect(await picture(app, 'Mara goes home')).toContain('white blouse');
});

test('a group: each wears their own, and one named in braces changes only theirs', async ({ app }) => {
  test.setTimeout(90000);
  await importCard(app, 'Mara', { words: '1girl, black hair', outfits: [UNIFORM, SWIM] });
  await importCard(app, 'Nils', { words: '1man, beard', outfits: [{ name: 'Uniform', words: 'captain coat' }, { name: 'Swimsuit', words: 'blue trunks' }] });
  const t = Date.now();
  await app.evaluate(async (t) => {
    const db = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
    let kv;
    do kv = await new Promise((res) => (db.transaction('kv').objectStore('kv').get('settings').onsuccess = (e) => res(e.target.result)));
    while (!kv.personas.some((p) => p.name === 'Nils')); // stored a moment after the import
    const ids = ['Mara', 'Nils'].map((n) => kv.personas.find((p) => p.name === n).id);
    const tx = db.transaction('conversations', 'readwrite');
    tx.objectStore('conversations').put({ id: 'g1', title: 'The pier', createdAt: t, updatedAt: t, personaId: ids[0], group: { members: ids, mode: 'manual', name: '', scenario: '' }, messages: [{ role: 'user', content: 'hi', at: t }, { role: 'assistant', content: 'Hello.', personaId: ids[0], at: t + 1 }] });
    await new Promise((res) => (tx.oncomplete = res));
  }, t);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.click('.conv-title:has-text("The pier")');
  expect(await picture(app, 'Mara {swimsuit} and Nils, on the pier')).toBe('1girl, black hair, red one-piece swimsuit, 1man, beard, captain coat, Mara and Nils, on the pier');
  expect(await picture(app, 'Nils {swimsuit} beside Mara')).toBe('1man, beard, blue trunks, 1girl, black hair, red one-piece swimsuit, Nils beside Mara');
  expect(await picture(app, 'Nils and Mara wave')).toBe('1man, beard, blue trunks, 1girl, black hair, red one-piece swimsuit, Nils and Mara wave');
});

// Claude Code gets the same line with the message (hooks.rpTurnContext)
const shell = (port) => {
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
test('a roleplay on Claude Code: who wears what goes with the message', async ({ app }) => {
  test.setTimeout(90000);
  await app.addInitScript(shell, 21853);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await importCard(app, 'Mara', LOOK);
  await startChat(app, 'Mara');
  await app.evaluate(() => document.querySelector('#model-btn').click());
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await expect(app.locator('#model-name')).toContainText('Claude Code');
  await app.fill('#input', 'I greet Ren. show-prompt');
  await app.click('#send-btn');
  const last = app.locator('.msg.assistant').last();
  await expect(last).toContainText('SESSION<<', { timeout: 30000 });
  const [, session, message] = /SESSION<<([\s\S]*)>>MESSAGE<<([\s\S]*)>>/.exec(await last.innerText());
  expect(session).not.toContain('Clothes in pictures');
  expect(message).toContain('Mara: now "School uniform"; also "Swimsuit" (at the beach).');
  expect(message).toContain('Ren: now "Suit".');
});

// ---------- the review ----------
const settingsNow = (app) => app.evaluate(() => new Promise((r) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => r(x.target.result)))));
const chatsNow = (app) => app.evaluate(() => new Promise((r) => (globalThis.__ocmChatsReq().onsuccess = (e) => r(e.target.result))));
const menu = async (app, nth, item) => {
  await app.locator('.msg.assistant').nth(nth).locator('.act-more').click();
  await app.click(item);
};

test('Export everything, then Merge and Replace: outfits of a character, its cast and you, and what was set by hand', async ({ app }) => {
  test.setTimeout(90000);
  app.on('dialog', (d) => d.accept());
  await importCard(app, 'Mara', LOOK);
  // your own persona's editor
  await closeSheets(app);
  const me = async () => {
    await app.evaluate(() => document.querySelector('#open-me').click());
    await app.locator('#me-list .persona-item').first().click();
    await app.evaluate(() => (document.querySelector('#me-look-box').open = true));
  };
  await me();
  const mine = app.locator('#me-look-box .look-outfits');
  await app.fill('#me-name', 'Alex');
  await mine.locator('.outfit-fold > summary').click();
  await mine.locator('.outfit-add').click();
  await mine.locator('.outfit-name').fill('Travel <i>x</i>');
  await mine.locator('.outfit-words').fill('green cloak');
  await app.click('#me-save');
  await me();
  await expect(mine.locator('.outfit-name')).toHaveValue('Travel <i>x</i>');
  await expect(mine.locator('.outfit-words')).toHaveValue('green cloak');
  await startChat(app, 'Mara');
  expect(await picture(app, 'Mara and Alex on a hill')).toBe('1girl, black hair, white blouse, navy skirt, green cloak, Mara and Alex on a hill');
  await app.click('#persona-name-btn');
  await app.click('#wear-box > summary');
  await expect(app.locator('#wear-box i', { hasText: 'x' })).toHaveCount(0); // a name is text, not a part of the page
  await app.locator('#wear-list .wear-row', { hasText: 'Mara' }).first().locator('.wear-sel').selectOption({ label: 'Swimsuit (at the beach)' });
  await closeSheets(app);
  await expect.poll(async () => (await chatsNow(app))[0].wear?.length).toBe(1);
  const wear = (await chatsNow(app))[0].wear;
  const look = (await settingsNow(app)).personas.find((p) => p.name === 'Mara').look;
  const data = async () => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
  };
  await data();
  const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#move-export')]);
  const zip = fs.readFileSync(await dl.path());
  expect(JSON.parse(strFromU8(unzipSync(new Uint8Array(zip))['backup.json'])).settings.userPersonas[0].look.outfits).toEqual([{ name: 'Travel <i>x</i>', words: 'green cloak' }]);
  for (const way of ['merge', 'replace']) {
    // the character and the chat are gone, and come back
    await app.evaluate(
      () =>
        new Promise((res) => {
          indexedDB.open('chronicle').onsuccess = (e) => {
            const tx = e.target.result.transaction(['kv', 'conversations', 'messages'], 'readwrite');
            tx.objectStore('conversations').clear();
            tx.objectStore('messages').clear();
            tx.objectStore('kv').get('settings').onsuccess = (g) => tx.objectStore('kv').put({ ...g.target.result, personas: g.target.result.personas.filter((p) => p.name !== 'Mara') }, 'settings');
            tx.oncomplete = res;
          };
        }),
    );
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    expect((await settingsNow(app)).personas.some((p) => p.name === 'Mara')).toBe(false);
    await data();
    await app.setInputFiles('#backup-file', { name: 'e.zip', mimeType: 'application/zip', buffer: zip });
    await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click(`#restore-${way}`)]);
    await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
    expect((await settingsNow(app)).personas.find((p) => p.name === 'Mara')?.look, way).toEqual(look);
    expect((await settingsNow(app)).userPersonas.find((u) => u.name === 'Alex').look.outfits, way).toHaveLength(1);
    const c = (await chatsNow(app)).find((x) => x.wear);
    expect(c?.wear, way).toEqual(wear);
  }
});

test('.png export has the outfits; the card again and “Update it” keeps yours', async ({ app }) => {
  await importCard(app, 'Mara', LOOK, ' She writes down every ship that passes, counts the gulls in the morning and lights the lamp before dusk.');
  await openEditor(app, 'Mara');
  await app.click('#pe-export');
  const [dl] = await Promise.all([app.waitForEvent('download'), app.locator('#choose-list .menu-item', { hasText: 'PNG' }).click()]);
  const png = new Uint8Array(fs.readFileSync(await dl.path()));
  const card = { spec: 'chara_card_v2', data: (await readCard(new File([png], 'm.png'))).card };
  expect(card.data.extensions.chronicle.look.outfits).toEqual([UNIFORM, SWIM]);
  expect(card.data.extensions.chronicle.look.cast[0].outfits).toEqual(LOOK.cast[0].outfits);
  // another version of the card, with other outfits in it
  card.data.first_mes += ' A dog barks.';
  card.data.extensions.chronicle.look.outfits = [{ name: 'Other', words: 'theirs' }];
  const again = Buffer.from(writePngText(png, { ccv3: null, chara: Buffer.from(JSON.stringify(card)).toString('base64') }));
  await closeSheets(app);
  await app.evaluate(() => document.querySelector('#open-personas').click());
  await app.evaluate(() => ((was) => (Date.now = () => was() + 60000))(Date.now)); // (within 15 s it counts as one tap's second file)
  await app.setInputFiles('#card-file', { name: 'mara.png', mimeType: 'image/png', buffer: again });
  await expect(app.locator('#choose-title')).toHaveText('You already have Mara');
  await app.locator('#choose-list .menu-item', { hasText: 'Update it' }).click();
  await app.locator('#choose-list .menu-item', { hasText: 'Keep my picture' }).click();
  await expect.poll(async () => (await settingsNow(app)).personas.find((p) => p.name === 'Mara').card.first_mes).toContain('dog');
  const got = (await settingsNow(app)).personas.find((p) => p.name === 'Mara').look;
  expect(got.outfits).toEqual([UNIFORM, SWIM]);
  expect(got.cast[0].outfits).toEqual(LOOK.cast[0].outfits);
});

test('clothes without braces stay on; edit, delete, fork and retry; “Picture this” and /btw', async ({ app }) => {
  test.setTimeout(90000);
  await importCard(app, 'Mara', LOOK);
  await startChat(app, 'Mara');
  expect(await picture(app, 'Mara in a green dress, dancing')).toBe('1girl, black hair, Mara in a green dress, dancing');
  expect(await picture(app, 'Mara walks home')).toBe('1girl, black hair, green dress, Mara walks home');
  // an edit of the first one: the second, drawn again, follows it
  const first = app.locator('.msg.assistant').nth(1);
  await first.locator('.act[title="Edit"], .act[aria-label="Edit"]').first().click();
  await app.locator('.edit-box textarea').fill('*Then.*\n\n![The moment](imagine: Mara {swimsuit} dancing)');
  await app.locator('.edit-box .primary-btn').click();
  expect(await picture(app, 'Mara sits down')).toContain('red one-piece swimsuit');
  // a retry is told what was worn before the reply it takes the place of
  await picture(app, 'Mara {school uniform} at a desk');
  const n = (await drawn(app)).length;
  reply = '*Again.*\n\n![x](imagine: Mara yawns)';
  await menu(app, -1, '#mm-retry');
  await expect.poll(async () => (await drawn(app)).length, { timeout: 15000 }).toBe(n + 1);
  expect(JSON.stringify(asked.at(-1).messages)).toContain('Mara: now \\"Swimsuit\\"');
  expect((await drawn(app)).at(-1)).toContain('red one-piece swimsuit');
  // /btw draws nothing: the line is not in its request
  reply = 'A lamp.';
  const before = asked.length;
  await app.fill('#input', '/btw what is on the table?');
  await app.click('#send-btn');
  await expect(app.locator('#btw-panel .btw-body')).toContainText('A lamp.');
  expect(asked.length).toBeGreaterThan(before);
  expect(JSON.stringify(asked.at(-1).messages)).not.toContain('Clothes in pictures');
  await app.keyboard.press('Escape');
  await app.evaluate(() => document.querySelector('#btw-panel')?.remove());
  // “Picture this”: the writer of the prompt is told
  await menu(app, -1, '#mm-picture');
  await expect.poll(async () => (await drawn(app)).at(-1), { timeout: 15000 }).toContain('a woman, sea');
  const wrote = asked.findLast((r) => String(r.messages[0].content).startsWith('You write prompts'));
  expect(wrote.messages[1].content).toContain('What they wear in it (unless the text says otherwise) – Mara: red one-piece swimsuit');
  // set by hand now, then a fork from an earlier reply: it did not happen there
  await app.click('#persona-name-btn');
  await app.click('#wear-box > summary');
  await app.locator('#wear-list .wear-row', { hasText: 'Mara' }).first().locator('.wear-sel').selectOption('own');
  await app.locator('#wear-list .wear-words').first().fill('yellow raincoat');
  await app.locator('#wear-list .wear-ok').first().click();
  await expect(app.locator('#wear-sum')).toContainText('Mara: yellow raincoat');
  await closeSheets(app);
  // the last reply deleted: the hand choice stays
  await menu(app, -1, '#mm-delete');
  if (await app.locator('#confirm-sheet.open').count()) await app.locator('#confirm-sheet .danger-btn, #confirm-sheet .primary-btn').first().click();
  expect(await picture(app, 'Mara stands')).toContain('yellow raincoat');
  await menu(app, 2, '#mm-branch');
  await expect.poll(async () => (await chatsNow(app)).length).toBe(2);
  await expect(app.locator('.msg.assistant')).toHaveCount(3);
  expect(await picture(app, 'Mara looks up')).toContain('red one-piece swimsuit');
});
