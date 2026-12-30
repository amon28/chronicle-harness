import { test, expect, send, lastRequest, closeSheets } from './helpers.js';

// decision 619: a character's day, the talk translator, the audio overview, finding pictures
const cardFile = (name, data = {}) => ({
  name: `${name}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name, description: `${name} keeps the lighthouse.`, personality: '', scenario: '', first_mes: 'Hello.', mes_example: '', ...data } })),
});
const importCard = async (app, name, data) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', cardFile(name, data));
  await expect(app.locator('#persona-list .persona-title', { hasText: name })).toBeVisible();
};
const openEditor = (app, name) => app.locator('#persona-list .persona-item', { hasText: name }).click();
const startChat = async (app, name) => {
  await closeSheets(app);
  await app.click(`.persona-pick:has-text("${name}")`);
  await app.click('#cv-chat');
};

test("a character's day comes with the card, goes with the message, and can be left out of a chat", async ({ app, request }) => {
  await importCard(app, 'Mara', { extensions: { chronicle: { routine: { entries: [{ days: [], from: '00:00', to: '00:00', place: 'the lighthouse', doing: 'lighting the lamp for {{user}}' }] } } } });
  await openEditor(app, 'Mara');
  await expect(app.locator('.routine-sum')).toHaveText('(1 entry)');
  await app.click('#pe-routine-box > summary');
  await expect(app.locator('.routine-now')).toContainText('the lighthouse – lighting the lamp');
  await app.click('.routine-add');
  await expect(app.locator('.routine-now')).toContainText('1 entry is not complete');
  await app.locator('.routine-row').last().locator('.routine-place').fill('the pier');
  await expect(app.locator('.routine-sum')).toHaveText('(2 entries)');
  await app.locator('.routine-row').last().getByRole('button', { name: 'Take this entry out' }).click();
  await expect(app.locator('.routine-row')).toHaveCount(1);
  await app.click('#pe-save');
  await startChat(app, 'Mara');
  await send(app, 'hi there');
  const sent = (await lastRequest(request)).messages;
  expect(sent[0].content).not.toContain("Mara's day"); // the start of the prompt stays as it was
  const at = sent.findIndex((m) => m.content.includes("[Mara's day – it is "));
  expect(at).toBeGreaterThan(sent.findIndex((m) => m.content === 'hi there'));
  expect(sent[at].content).toContain('lighting the lamp for Alex (all day)');
  await app.click('#persona-name-btn');
  await app.locator('#chat-routine').uncheck({ force: true });
  await closeSheets(app);
  await send(app, 'and now?');
  expect(JSON.stringify((await lastRequest(request)).messages)).not.toContain("Mara's day");
});

test('a character without a day sends nothing of it, and the draft says when a model wrote no plan', async ({ app, request }) => {
  await importCard(app, 'Nils');
  await openEditor(app, 'Nils');
  await app.click('#pe-routine-box > summary');
  await app.click('.routine-draft');
  await expect(app.locator('.routine-status')).toContainText('nothing that could be used');
  await app.click('#pe-save');
  await startChat(app, 'Nils');
  await send(app, 'hi');
  expect(JSON.stringify((await lastRequest(request)).messages)).not.toContain("Nils's day");
  await app.click('#persona-name-btn');
  await expect(app.locator('#chat-routine-row')).toBeHidden();
});

// the phone's recogniser and voices, as the Speech plugin gives them: __say('liveResult', { text }) is what it heard
const phoneVoice = () => {
  const on = {};
  globalThis.__calls = [];
  globalThis.__say = (n, e) => [...(on[n] || [])].forEach((f) => f(e));
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((on[n] ||= new Set()).add(f), Promise.resolve({ remove: () => on[n].delete(f) })),
    speak: async (x) => (globalThis.__calls.push(['speak', x.voice, x.text]), void setTimeout(() => globalThis.__say('speechDone', { id: x.id, how: 'done' }), 30)),
    stop: async () => {},
    voices: async () => ({ engines: [{ name: 'g', label: 'Google' }], voices: [{ name: 'eva', lang: 'es-ES' }, { name: 'amy', lang: 'en-US' }] }),
    micPermission: async () => ({ granted: true }),
    startLive: async (x) => void globalThis.__calls.push(['live', x.lang, !!x.offline]),
    stopLive: async () => {},
    finishLive: async () => {},
  };
};
const heard = (app, name, e) => app.evaluate(([n, x]) => globalThis.__say(n, x), [name, e]);
const lastCall = (app) => app.evaluate(() => globalThis.__calls.at(-1));

test('the talk translator does not say half a sentence when the connection ends (decision 715)', async ({ app }) => {
  await app.addInitScript(phoneVoice);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.route('**/chat/completions', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' }, body: 'data: {"choices":[{"delta":{"content":"No tome"}}]}\n\n' }) : route.continue()));
  await app.evaluate(() => document.querySelector('#open-interp').click());
  await app.locator('#interp-mine .interp-mic').click();
  await expect.poll(() => lastCall(app)).toEqual(['live', 'en-US', true]);
  await heard(app, 'liveResult', { text: 'do not take these with milk' });
  await expect(app.locator('#interp-sheet')).toContainText('cut short');
  expect(await app.evaluate(() => globalThis.__calls.filter((c) => c[0] === 'speak'))).toEqual([]);
});

test('the talk translator hears one side, shows and says it to the other, and keeps nothing unless told to', async ({ app, request }) => {
  await app.addInitScript(phoneVoice);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-transcribe');
  await app.click('#open-interp');
  await expect(app.locator('#interp-note')).toContainText('goes as text to');
  await expect(app.locator('#interp-theirs .interp-say')).toHaveText('Toca y habla'); // in the language of who reads it
  const mine = app.locator('#interp-mine');
  const theirs = app.locator('#interp-theirs');
  await mine.locator('.interp-mic').click();
  await expect.poll(() => lastCall(app)).toEqual(['live', 'en-US', true]); // asked to stay off the network
  await heard(app, 'livePartial', { text: 'where is the' });
  await expect(mine.locator('.interp-live')).toHaveText('where is the');
  await heard(app, 'liveResult', { text: 'where is the station' });
  await expect(theirs.locator('.interp-out')).toContainText('Reply #');
  await expect.poll(async () => (await lastCall(app)).slice(0, 2)).toEqual(['speak', 'eva']);
  const asked = (await lastRequest(request)).messages;
  expect(asked[0].content).toContain('one in English, the other in Spanish');
  expect(asked.at(-1).content).toBe('where is the station');
  // heard wrong: corrected with a tap, translated again in its place
  await mine.locator('.interp-said').click();
  await app.fill('#text-input', 'where is the big station');
  await app.click('#text-ok');
  await expect(mine.locator('.interp-said')).toHaveText('where is the big station');
  await expect.poll(async () => (await lastRequest(request)).messages.at(-1).content).toBe('where is the big station');
  await expect(mine.locator('.interp-turn')).toHaveCount(1);
  // a language the phone cannot hear offline: asked before it goes online
  await theirs.locator('.interp-mic').click();
  await expect.poll(() => lastCall(app)).toEqual(['live', 'es-ES', true]);
  await heard(app, 'liveEnd', { error: 'error 13' });
  await expect(app.locator('#choose-title')).toHaveText('No offline speech for Spanish');
  await app.locator('#choose-list .menu-item', { hasText: 'Not now' }).click();
  const chats = await app.locator('.conv-item').count();
  await app.locator('#interp-sheet [data-close]').click();
  await expect(app.locator('#choose-title')).toHaveText('Keep this talk?');
  await app.locator('#choose-list .menu-item', { hasText: 'Throw it away' }).click();
  await expect(app.locator('.conv-item')).toHaveCount(chats);
  await app.click('#open-interp');
  await expect(app.locator('.interp-turn')).toHaveCount(0);
});

test('taking turns by itself: after one is translated the other is heard; the talk can become a chat', async ({ app }) => {
  await app.addInitScript(phoneVoice);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#open-interp').click());
  await app.locator('#interp-auto').check({ force: true });
  await app.locator('#interp-mine .interp-mic').click();
  await expect.poll(() => lastCall(app)).toEqual(['live', 'en-US', true]);
  await heard(app, 'liveResult', { text: 'good morning' });
  await expect.poll(() => lastCall(app)).toEqual(['live', 'es-ES', true]);
  await app.locator('#interp-sheet [data-close]').click();
  await app.locator('#choose-list .menu-item', { hasText: 'Keep as a chat' }).click();
  await expect(app.locator('.msg.assistant').last()).toContainText('good morning');
});

test('an audio overview: the cost first, the script in the chat, then two voices read it; the AI is not told of it', async ({ app, request }) => {
  await app.addInitScript(phoneVoice);
  await app.addInitScript(() => (globalThis.__ocmSpeech.voices = async () => ({ engines: [], voices: [{ name: 'amy-local', lang: 'en-US' }, { name: 'bob-local', lang: 'en-US' }] })));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'How long do I boil an egg?');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toContainText('Reply #');
  await app.locator('.msg.assistant [aria-label="More"]').last().click();
  await app.click('#mm-overview');
  await expect(app.locator('#ov-cost')).toContainText('1 request');
  await expect(app.locator('#ov-cost')).toContainText('The text goes to');
  await app.selectOption('#ov-length', '2');
  await app.click('#ov-go');
  const script = app.locator('.msg.assistant').last();
  await expect(script).toContainText('How long do they boil?');
  await expect(script).not.toContainText('LANG');
  await expect(script).not.toContainText('[laughs]');
  expect(await app.evaluate(() => globalThis.__calls.length)).toBe(0); // nothing is said before the tap
  await script.locator('.ov-box .primary-btn').click();
  await expect.poll(() => app.evaluate(() => globalThis.__calls.map((c) => c[1]))).toEqual(['amy-local', 'bob-local', 'amy-local']);
  await app.fill('#input', 'And two eggs?');
  await app.click('#send-btn');
  await expect.poll(async () => (await lastRequest(request)).messages.at(-1).content).toContain('And two eggs?');
  expect(JSON.stringify((await lastRequest(request)).messages)).not.toContain('about eggs');
});

test.describe('pictures in chats', () => {
  test.use({ appSettings: { model: 'kimi-k3' } }); // a model that takes pictures
test('a picture is found by its words, in the chat it is in', async ({ app }) => {
  const png = await app.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d');
    g.fillStyle = 'red';
    g.fillRect(2, 2, 8, 8);
    const b = await new Promise((r) => c.toBlob(r, 'image/png'));
    return Array.from(new Uint8Array(await b.arrayBuffer()));
  });
  await app.setInputFiles('#file-input', { name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(app.locator('#attachments img')).toBeVisible(); // read by now
  await send(app, 'a red boat at the pier');
  await app.evaluate(() => document.querySelector('#od-hist-open').click());
  await expect(app.locator('#odh-chats-grid .odh-cell')).toHaveCount(0); // the chats are read when you ask
  await app.fill('#odh-q', 'pier boat');
  await expect(app.locator('#odh-chats-grid .odh-cell')).toHaveCount(1);
  await app.fill('#odh-q', 'mountain');
  await expect(app.locator('#odh-chats-count')).toHaveText('None with these words.');
  await app.fill('#odh-q', 'boat');
  await app.locator('#odh-chats-grid .odh-cell').click();
  await expect(app.locator('#odh-cwhen')).toContainText('you sent it');
  await app.click('#odh-cgo');
  await expect(app.locator('#od-history-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('.msg.user')).toContainText('a red boat at the pier');
});
});
