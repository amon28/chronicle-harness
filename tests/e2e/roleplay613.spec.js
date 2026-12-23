import { test, expect, send, closeSheets } from './helpers.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// decision 613: characters and stories
const seraphina = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const importCard = async (app, file = seraphina, name = 'Seraphina') => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', file);
  await expect(app.locator('#persona-list .persona-title', { hasText: name })).toBeVisible();
};
const openEditor = (app, name = 'Seraphina') => app.locator('#persona-list .persona-item', { hasText: name }).click();
const startChat = async (app, name = 'Seraphina') => {
  await closeSheets(app);
  await app.click(`.persona-pick:has-text("${name}")`);
  await app.click('#cv-chat');
};
const cardFile = (name, data = {}) => ({
  name: `${name}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name, description: `${name} keeps the lighthouse.`, personality: '', scenario: '', first_mes: `*${name} looks up.* "Hello."`, mes_example: '', ...data } })),
});

test.describe('voices', () => {
  test.use({ appSettings: { prefs: { ttsDialogue: false } } });
  test('the narrator and the character are read in their own voices', async ({ app }) => {
    await app.addInitScript(() => {
      window.__read = [];
      const voices = [{ name: 'Alice', lang: 'en-US', localService: true }, { name: 'Bob', lang: 'en-GB', localService: true }];
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => voices, speak: (u) => (window.__read.push([u.voice?.name || null, u.text]), setTimeout(() => u.onend?.(), 30)), cancel: () => {} } });
      window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await importCard(app);
    await openEditor(app);
    await app.click('#pe-voice-box > summary');
    await expect(app.locator('#pe-voice option')).toHaveCount(3);
    await app.selectOption('#pe-voice', 'Bob');
    const narrator = app.locator('#pe-narrator .voice-pick');
    await expect(narrator.locator('.vp-test')).toBeHidden(); // nothing picked: nothing to try
    await narrator.locator('summary').click();
    await expect(narrator.locator('.vp-voice option')).toHaveCount(3);
    await narrator.locator('.vp-voice').selectOption('Alice');
    await narrator.locator('.vp-test').click();
    await expect.poll(() => app.evaluate(() => window.__read.map((x) => x[0]))).toEqual(['Alice']);
    await app.click('#pe-save');
    await startChat(app);
    await send(app, 'WHOREPLY');
    await app.evaluate(() => (window.__read.length = 0));
    await app.locator('.msg.assistant').last().locator('.act-more').click();
    await app.click('#mm-speak');
    await expect.poll(() => app.evaluate(() => window.__read.map((x) => x[0]))).toEqual(['Alice', 'Bob', 'Alice']);
    expect(await app.evaluate(() => window.__read[1][1])).toContain('You came back');
  });
});

test.describe('export', () => {
  test.use({ acceptDownloads: true });
  test('a card is exported as .charx; a character with one picture gets no warning', async ({ app }) => {
    await importCard(app);
    await openEditor(app);
    await app.click('#pe-export');
    const pick = (label) => app.locator('#choose-list .menu-item').filter({ has: app.locator(`span:text-is("${label}")`) });
    await expect(app.locator('#choose-list .menu-item')).toHaveCount(3);
    await expect(app.locator('#choose-hint')).toBeHidden(); // she has nothing but her picture
    const [dl] = await Promise.all([app.waitForEvent('download'), pick('CHARX').click()]);
    expect(dl.suggestedFilename()).toBe('Seraphina.charx');
    const bytes = fs.readFileSync(await dl.path());
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    expect(bytes.includes('card.json')).toBe(true);
  });
});

test('a stage in a card is shown with its code and only added with your OK', async ({ app }) => {
  const stage = { name: 'Lamp', about: 'The lamp of the tower', html: '<p id="lamp">LAMPSTAGE</p>' };
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', cardFile('Mara', { extensions: { chronicle: { stage } } }));
  await expect(app.locator('#stage-ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#sa-title')).toHaveText('Add the stage “Lamp”?');
  await expect(app.locator('#sa-code')).toHaveText(stage.html);
  await expect(app.locator('iframe[srcdoc*="LAMPSTAGE"]')).toHaveCount(0);
  await app.click('#sa-no');
  await expect(app.locator('#stage-ask-sheet')).not.toHaveClass(/open/);
  await openEditor(app, 'Mara');
  await expect(app.locator('#pe-stage option:checked')).not.toHaveText(/Lamp/);
  await expect(app.locator('#pe-stage option', { hasText: 'Lamp' })).toHaveCount(0);
  await closeSheets(app);
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', cardFile('Nils', { extensions: { chronicle: { stage } } }));
  await expect(app.locator('#sa-who')).toContainText('Nils');
  await app.click('#sa-go');
  await expect(app.locator('#stage-ask-sheet')).not.toHaveClass(/open/);
  await openEditor(app, 'Nils');
  await expect(app.locator('#pe-stage option:checked')).toHaveText(/Lamp/);
});

test('translation both ways: the character gets theirs, you read yours, the original a tap away', async ({ app, request }) => {
  await importCard(app, cardFile('Mara'), 'Mara');
  await startChat(app, 'Mara');
  await app.click('#persona-name-btn');
  await app.click('#tr-box > summary');
  await app.selectOption('#tr-mine', 'English');
  await app.selectOption('#tr-theirs', 'Spanish');
  await app.locator('#tr-on').check({ force: true });
  await expect(app.locator('#tr-sum')).toHaveText('– English ⇄ Spanish');
  await closeSheets(app);
  await expect(app.locator('.msg.assistant').first()).toContainText('[English]'); // the greeting
  await send(app, 'WHOREPLY');
  const mine = app.locator('.msg.user').last();
  await expect(mine).toContainText('WHOREPLY');
  await expect(mine).not.toContainText('[Spanish]');
  await mine.locator('.tr-act').click();
  await expect(mine).toContainText('[Spanish] WHOREPLY');
  const reply = app.locator('.msg.assistant').last();
  await expect(reply).toContainText('[English]');
  await reply.locator('.tr-act').click();
  await expect(reply).not.toContainText('[English]');
  await expect(reply).toContainText('You came back');
  // the next message: the model reads its own words and the Spanish ones, never the translation
  await send(app, 'hello again');
  await expect(app.locator('.msg.assistant').last()).toContainText('[English]');
  const all = (await (await request.get(`${globalThis.__MOCK}/__requests`)).json()).filter((r) => r.messages && !String(r.messages[0].content).startsWith('You translate messages'));
  const sent = JSON.stringify(all.at(-1).messages);
  expect(sent).toContain('[Spanish] hello again');
  expect(sent).not.toContain('[English]');
});

test('✨ appearance from the description, with Undo', async ({ app }) => {
  await importCard(app);
  await openEditor(app);
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  const words = app.locator('#pe-look-box .look-words').first();
  await words.fill('my own words');
  await app.click('#pe-look-box .look-ai-go');
  await expect(words).toHaveValue('1girl, silver hair, green eyes, long cloak');
  await app.click('#pe-look-box .look-ai-undo');
  await expect(words).toHaveValue('my own words');
  await expect(app.locator('#pe-look-box .look-ai-undo')).toBeHidden();
  await app.evaluate(() => {
    document.querySelector('#pc-desc').value = 'NOLOOKS';
    document.querySelector('#pc-personality').value = '';
  });
  await app.click('#pe-look-box .look-ai-go');
  await expect(app.locator('#pe-look-box .look-ai-status')).toHaveText('The description says nothing about how they look.');
  await expect(words).toHaveValue('my own words');
});

test('a background sound: off until picked, only while the chat is open', async ({ app }) => {
  await importCard(app);
  await startChat(app);
  const now = () => app.evaluate(() => document.body.dataset.ambient || '');
  expect(await now()).toBe('');
  await app.click('#persona-name-btn');
  await expect(app.locator('#chat-ambient')).toHaveValue('');
  await app.selectOption('#chat-ambient', 'rain');
  await expect.poll(now).toBe('rain');
  await closeSheets(app);
  await send(app, 'hello');
  expect(await now()).toBe('rain');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect.poll(now).toBe('');
});
