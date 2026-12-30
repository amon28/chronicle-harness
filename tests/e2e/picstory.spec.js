import fs from 'node:fs';
import { test, expect } from './helpers.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';
import { FakeCC, idle, open as openCC, saved, send as sendCC } from './ccfake.js';

// Decisions 753 and 754 together, played as one long roleplay: a card with a cast, outfits for three, "about every 3". The
// test is the chat's model and writes tags as real ones do (imperfectly); what each picture should show is written down by
// hand next to it, and compared with what reached the image model.
const model = IMAGE_MODELS.find((m) => m.id === 'sd-anythingv5');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const phone = ({ files, png }) => {
  const off = async () => ({ remove() {} });
  globalThis.__ocmModelStore = { device: async () => ({ totalMem: 12e9, availMem: 6e9, abi: 'arm64-v8a', soc: 'other', freeBytes: 80e9, opencl: true }), addListener: off, list: async () => ({ models: files }), temp: async () => ({ bytes: 0, items: [] }), cancel: async () => {} };
  globalThis.__gens = [];
  globalThis.__ocmLocalDream = {
    addListener: off, status: async () => ({ running: false, model: '' }), stop: async () => {}, listLoras: async () => ({ loras: [] }), cancel: async () => {},
    generate: async (o) => (globalThis.__gens.push(o.prompt), { png, width: o.width, height: o.height, seed: 5, ms: 10, backend: 'cpu' }),
  };
  globalThis.__seen = '';
  new MutationObserver(() => {
    const b = document.querySelector('.streaming-msg .md:not(.md-piece)');
    if (b) globalThis.__seen += b.textContent + '\n';
  }).observe(document, { childList: true, subtree: true, characterData: true });
};
// what each one looks like, and their clothes: words that stand nowhere else
const UNIFORM = 'white blouse, navy skirt';
const SWIM = 'red one-piece';
const GOWN = 'emerald silk gown';
const COAT = 'blue sailor coat';
const ARMOR = 'steel plate armor';
const CLOAK = 'green cloak';
const PJ = 'striped pajamas';
const ALL = [UNIFORM, SWIM, GOWN, COAT, ARMOR, CLOAK, PJ];
const MARI = {
  id: 'c_mari', name: 'Mari', rp: true, cardMode: true, prompt: '',
  look: {
    words: '1girl, black bob',
    outfits: [{ name: 'School uniform', words: UNIFORM, when: 'at school' }, { name: 'Swimsuit', words: SWIM, when: 'at the beach' }, { name: 'Ball gown', words: GOWN }],
    cast: [{ name: 'Ren', aliases: ['the captain'], words: '1boy, blond', outfits: [{ name: 'Sailor', words: COAT }, { name: 'Armor', words: ARMOR }] }, { name: 'Grandma Oki', words: 'old woman, grey bun' }],
  },
  card: { name: 'Mari', description: 'Mari goes to school by the sea. Ren sails; Grandma Oki cooks.', first_mes: '*Mari looks up.* "Hello."' },
};
const BEN = { id: 'c_ben', name: 'Ben', rp: true, cardMode: true, prompt: '', look: { words: 'tall man, beard', outfits: [{ name: 'Work', words: 'oil-stained overalls' }, { name: 'Sunday', words: 'brown tweed suit' }] }, card: { name: 'Ben', description: 'Ben mends boats.', first_mes: 'Ahoy.' } };
const ALEX = { id: 'u_alex', name: 'Alex', description: 'A traveller.', look: { words: '1man, freckles', outfits: [{ name: 'Travel', words: CLOAK }, { name: 'Pajamas', words: PJ }] } };
const settings = (every, more = {}) => ({ personas: [MARI, BEN], userPersonas: [ALEX], defaultUserPersonaId: 'u_alex', prefs: { rpPics: 'auto', rpPicEvery: every, mode: 'rp', tools: false, autoTitle: false, useMemory: false, storyMemory: false, episodes: false, learn: false, rpRecall: false, ...more }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } });
const pic = (prompt, cap = 'the moment') => `![${cap}](imagine: ${prompt})`;

let reply = '';
let sent = [];
const into = (t) => (/Schick/.test(t) ? 'Send me something of the beach.' : t.replace('Here.', 'Hier.'));
const last = (app) => app.locator('.msg.assistant').last();
const gens = (app) => app.evaluate(() => globalThis.__gens);
const chat = async (app, title = 'By the sea') => (await saved(app)).find((c) => c.title === title);
const texts = (m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
const late = (b) => b.messages.slice(1).map(texts).join('\n');
const count = (t, r) => (t.match(r) || []).length;
async function start(app, conv) {
  reply = '';
  sent = [];
  await app.route('**/chat/completions', async (r) => {
    const b = r.request().postDataJSON();
    if (/^You (?:get|write|read|are given)/.test(texts(b.messages[0]))) return r.fallback();
    if (/^You translate messages/.test(texts(b.messages[0]))) {
      const t = texts(b.messages.at(-1));
      return r.fulfill({ status: 200, contentType: b.stream ? 'text/event-stream' : 'application/json', headers: { 'access-control-allow-origin': '*' }, body: b.stream ? `data: ${JSON.stringify({ id: 'x', choices: [{ index: 0, delta: { content: into(t) }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` : JSON.stringify({ choices: [{ message: { role: 'assistant', content: into(t) }, finish_reason: 'stop' }] }) });
    }
    sent.push(b);
    const ev = (d) => `data: ${JSON.stringify(d)}\n\n`;
    await r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: (reply.match(/[\s\S]{1,40}/g) || []).map((p) => ev({ id: 'x', choices: [{ index: 0, delta: { content: p } }] })).join('') + ev({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
  });
  await app.addInitScript(phone, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
  await put(app, conv);
  await reload(app, conv.title);
}
const put = (app, conv) => app.evaluate((c) => new Promise((res) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const t = q.result.transaction('conversations', 'readwrite');
    t.objectStore('conversations').put({ createdAt: 9, updatedAt: 9, model: 'glm-5.3', ...c });
    t.oncomplete = () => (q.result.close(), res());
  };
}), conv);
const show = (app, title) => app.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-title').click(), title);
async function reload(app, title) {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await show(app, title);
}
const settled = async (app) => {
  await app.waitForTimeout(80);
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-of-type .msg-actions, .msg.assistant .msg-actions'), null, { timeout: 30000 });
};
/** The pictures drawn since `n`: want – for each, what must be in it; every other outfit must not. */
async function drew(app, n, want, what) {
  if (want.length) await expect.poll(async () => (await gens(app)).length, { message: what, timeout: 15000 }).toBeGreaterThanOrEqual(n + want.length);
  else await app.waitForTimeout(1300); // (they are drawn a little after the reply)
  const got = (await gens(app)).slice(n);
  expect(got.length, `${what}: ${got.join('\n')}`).toBe(want.length);
  want.forEach((words, i) => {
    for (const w of words) expect(got[i], what).toContain(w);
    for (const w of ALL) if (!words.includes(w)) expect(got[i], what).not.toContain(w);
    expect(got[i], what).not.toMatch(/[{}]|asked/i);
  });
}
/** What went with the message: one line about the turn, and the clothes only when a picture can come. */
function told(body, { due, clothes }, what) {
  const t = late(body);
  expect(count(t, /A picture is due/g), what).toBe(due ? 1 : 0);
  expect(count(t, /No picture in this reply/g), what).toBe(due ? 0 : 1);
  expect(count(t, /\[Clothes in pictures/g), what).toBe(clothes ? 1 : 0);
}
/** You say something, the model answers. o: { due, clothes (else as due), left – the text that stays, want } */
async function turn(app, say, answer, o = {}) {
  reply = answer;
  const k = sent.length;
  const n = (await gens(app)).length;
  await app.fill('#input', say);
  await app.click('#send-btn');
  await expect.poll(() => sent.length, { timeout: 15000 }).toBeGreaterThan(k);
  await settled(app);
  told(sent.at(-1), { due: !!o.due, clothes: o.clothes ?? !!o.due }, say);
  await drew(app, n, o.want || [], say);
  const now = (await chat(app, o.title)).messages.at(-1).content;
  if (o.left !== undefined) expect(now, say).toBe(o.left);
  if (!o.want?.length) expect(now, say).not.toMatch(/imagine:/);
}
const act = async (app, name) => {
  const k = sent.length;
  await last(app).locator('.act', { hasText: name }).first().click();
  await expect.poll(() => sent.length).toBeGreaterThan(k);
  await settled(app);
};
const sheet = async (app, fn) => {
  await app.click('#persona-name-btn');
  await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
  await app.evaluate(() => (document.querySelector('#wear-box').open = true));
  const r = await fn();
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  return r;
};
const wears = (app) => sheet(app, () => app.locator('#wear-sum').textContent());

test.describe('about every 3, one long story', () => {
  test.use({ appSettings: settings('3') });
  test('school, beach, ball, night: every picture in its turn and in the right clothes', async ({ app }) => {
    test.setTimeout(300000);
    app.on('dialog', (d) => d.accept());
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', messages: [{ role: 'assistant', content: '*Mari looks up.* "Hello."', greeting: true, personaId: 'c_mari', at: 1 }] });
    // --- at school ---
    await turn(app, 'I walk up to the school gate.', `*Mari waves.*\n\n${pic('Mari {swimsuit} at the gate')}\n\n"There you are."`, { left: '*Mari waves.*\n\n"There you are."' }); // too early, and what it says is not worn
    await turn(app, 'I draw a card from my deck and show it around. "What a picture-perfect day."', 'She laughs.');
    await turn(app, 'Good morning, you two.', `*Ren bows.*\n\n${pic('Mari {School Uniform, smiling}, Ren {armor} and Grandma Oki at the school gate')}`, { due: true, want: [['1girl', UNIFORM, 'smiling', '1boy', ARMOR, 'old woman']] });
    // --- the beach ---
    await turn(app, 'We all go to the beach.', `They run.\n\n**${pic('Mari in a swimsuit')}**\n\nThe sand is hot.`, { left: 'They run.\n\nThe sand is hot.' });
    await turn(app, 'I put down the towels.', '*Mari is already in the water.*');
    await turn(app, 'I run after her.', `They reach it *at last* ${pic('Mari in her swimsuit, running, Ren laughing')} and the wind is cold.`, { due: true, want: [[SWIM, ARMOR]] });
    // asked for: the model forgets to say so
    await turn(app, 'Can I have a look at you two? One for my wallet!', `"Sure!"\n\n${pic('Mari and Ren, both smiling at the camera, beach', 'photo: us two')}`, { clothes: true, want: [['smartphone photo', SWIM, ARMOR]] });
    await turn(app, 'Haha.', `Ha.\n\n- ${pic('Mari {ball gown}')}\n- ${pic('Ren {sailor}')}\n\nThe waves.`, { left: 'Ha.\n\nThe waves.' });
    await turn(app, 'It begins to rain.', '*It pours.*');
    await turn(app, 'We run for the hut.', `*Dripping.*\n\n${pic('MARI {same, but soaked} and the captain {Sailor} in a wooden hut')}`, { due: true, want: [[SWIM, 'soaked', '1boy', COAT]] });
    // a new try is still due, and goes on from what was worn before it
    let n = (await gens(app)).length;
    reply = `*Dry at last.*\n\n${pic('Mari {ball gown}, Ren by the stove, lamplight')}`;
    await act(app, 'Retry');
    told(sent.at(-1), { due: true, clothes: true }, 'retry');
    expect(late(sent.at(-1))).toMatch(/Mari: now "Swimsuit"/);
    await drew(app, n, [[GOWN, ARMOR]], 'retry');
    expect(await wears(app)).toMatch(/Mari: Ball gown/);
    await last(app).locator('.pager-btn').first().click(); // back to the first try
    await expect.poll(() => wears(app)).toMatch(/Mari: Swimsuit/);
    await turn(app, 'We wait.', 'Rain on the roof.');
    await turn(app, 'I look at the old painting on the wall.', `${pic('a painting of a ship')}`, { left: '*the moment*' });
    // due, and the model does not: it stays due
    await turn(app, 'Night falls.', 'Night falls.', { due: true });
    await turn(app, 'I yawn.', `*They sleep.*\n\n${pic('{Alex: Pajamas} and Mari asleep by the fire, a coat on the hook')}`, { due: true, want: [['1man', PJ, SWIM]] });
    // --- she should not sleep in that: by hand ---
    await sheet(app, () => app.locator('#wear-list .wear-row', { hasText: 'Mari' }).first().locator('.wear-sel').selectOption({ label: 'School uniform (at school)' }));
    n = (await gens(app)).length;
    await last(app).locator('.rp-pic-draw').first().click();
    await drew(app, n, [[PJ, UNIFORM]], 'drawn again after the choice');
    await turn(app, 'Sleep well.', 'Zzz.');
    await turn(app, 'I dream.', 'A gull cries.');
    await turn(app, 'Morning.', `*She stretches.*\n\n${pic('Mari {barefoot, yawning, messy hair} at the window')}`, { due: true, want: [[UNIFORM, 'barefoot', 'yawning']] });
    await turn(app, 'You look tired.', '"I am."');
    // what is only a face or a pose does not stay on
    await turn(app, 'Tea?', '"Please."');
    await turn(app, 'Here.', `${pic('Mari {school uniform, holding a cup of tea}')}\n\n"Thanks."`, { due: true, want: [[UNIFORM, 'holding a cup of tea']] });
    await turn(app, 'Get dressed for the ball, then show me how you look!', `*She turns.*\n\n${pic('Mari in Ball Gown, mirror selfie', '**asked:** photo: me')}`, { clothes: true, want: [[GOWN]] });
    expect(await last(app).locator('.rp-pic-text').textContent()).toBe('📷 me');
    // --- the ball; edited, and deleted ---
    await turn(app, 'Lovely.', 'She blushes.');
    await turn(app, 'Shall we?', 'They go in.');
    await turn(app, 'I bow to Ren.', `*Music.*\n\n${pic('Ren hugging a girl in a red dress, Mari watching, ballroom')}`, { due: true, want: [[COAT, GOWN]] });
    await last(app).locator('.act', { hasText: 'Edit' }).click();
    await app.locator('.edit-box textarea, .msg textarea').first().fill(`*Music.*\n\n${pic('Mari {swimsuit} in the ballroom')}`);
    await app.locator('.edit-box button, .msg button').filter({ hasText: /^Save$/ }).first().click();
    await expect.poll(() => wears(app)).toMatch(/Mari: Swimsuit/);
    await last(app).locator('.act-more').click();
    await app.click('#mm-delete');
    await expect.poll(() => wears(app)).toMatch(/Mari: Ball gown/);
    // (it was the reply that had the picture: the next one is due again)
    await turn(app, 'And now?', `*They dance.*\n\n${pic('Mari and Ren dancing, skirt swirling')}`, { due: true, want: [[COAT, GOWN]] });
    // /guide and Continue
    await turn(app, 'I clap.', '*She bows.*');
    // --- a fork, and the app opened anew: both go on alike ---
    await last(app).locator('.act-more').click();
    await app.click('#mm-branch');
    await expect.poll(async () => (await saved(app)).length).toBe(2);
    const fork = (await saved(app)).find((c) => c.id !== 'a').title;
    await reload(app, fork);
    await turn(app, 'On.', 'On.', { title: fork });
    await turn(app, 'And on.', `*Late.*\n\n${pic('Mari on the balcony, Alex {travel} beside her')}`, { due: true, title: fork, want: [[GOWN, CLOAK]] });
    await reload(app, 'By the sea');
    await turn(app, 'Outside?', `*Air.*\n\n${pic('Mari on the stairs')}`, {});
    expect((await gens(app)).length).toBe(0); // (nothing drawn since the start of the app)
    expect(await app.evaluate(() => globalThis.__seen)).not.toMatch(/imagine|asked:|!\[/);
  });
});

test.describe('asked and aside', () => {
  test.use({ appSettings: settings('3') });
  test('/btw and writing for you get neither line; Continue is told what is due', async ({ app }) => {
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', messages: [{ role: 'user', content: 'Hi', at: 1 }, { role: 'assistant', content: 'One.', personaId: 'c_mari', at: 2 }, { role: 'user', content: 'Hm', at: 3 }, { role: 'assistant', content: 'Two.', personaId: 'c_mari', at: 4 }, { role: 'user', content: 'Ah', at: 5 }, { role: 'assistant', content: 'Three', personaId: 'c_mari', at: 6, cut: { reason: 'stopped' } }] });
    reply = 'I nod.';
    await app.evaluate(() => document.getElementById('cmp-impersonate').click());
    await expect.poll(() => sent.length).toBe(1);
    await settled(app);
    expect(late(sent[0])).not.toMatch(/A picture is due|No picture in this reply|Clothes in pictures/);
    await app.fill('#input', '');
    reply = ` and ${pic('Mari {swimsuit} on a rock')}`;
    await act(app, 'Continue');
    told(sent.at(-1), { due: true, clothes: true }, 'Continue');
    await expect.poll(async () => (await gens(app)).length).toBe(1);
    expect((await gens(app))[0]).toContain(SWIM);
    await app.fill('#input', '/btw what is her name?');
    reply = 'Mari.';
    const k = sent.length;
    await app.click('#send-btn');
    await expect.poll(() => sent.length).toBe(k + 1);
    expect(late(sent.at(-1))).not.toMatch(/A picture is due|No picture in this reply|Clothes in pictures/);
  });
});

test.describe('a translated chat', () => {
  test.use({ appSettings: settings('ask') });
  test('asked in your language, and the picture is under the translation too', async ({ app }) => {
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', translate: { on: true, mine: 'German', theirs: 'English' }, messages: [{ role: 'user', content: 'Hi', at: 1 }, { role: 'assistant', content: 'One.', personaId: 'c_mari', at: 2 }] });
    await turn(app, 'Schick mir ein Foto vom Strand', `Here.\n\n${pic('Mari {swimsuit}, beach (sunny), selfie', 'photo: me')}`, { clothes: true, want: [[SWIM, 'beach (sunny), selfie']] });
    await expect(last(app)).toContainText('Hier.');
    await expect(last(app).locator('.rp-pic-card img')).toHaveCount(1);
    await expect(last(app)).not.toContainText('selfie)');
    await turn(app, 'Danke', `Here.\n\n${pic('Mari {ball gown}')}`, { left: 'Here.' });
  });
});

test.describe('pictures off', () => {
  test.use({ appSettings: settings('3', { rpPics: 'off' }) });
  test('nothing is said of pictures, turns or clothes', async ({ app }) => {
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', messages: [{ role: 'assistant', content: 'Hi.', greeting: true, personaId: 'c_mari', at: 1 }] });
    reply = 'Yes.';
    for (let i = 0; i < 3; i++) {
      await app.fill('#input', 'Show me a photo');
      await app.click('#send-btn');
      await expect.poll(() => sent.length).toBe(i + 1);
      await settled(app);
    }
    for (const b of sent) expect(b.messages.map(texts).join('\n')).not.toMatch(/imagine:|A picture is due|No picture in this reply|Clothes in pictures|sailor coat/);
  });
});

test.describe('a group', () => {
  test.use({ appSettings: settings('3') });
  test('each in their own clothes, "I" and {{char}} are whoever writes', async ({ app }) => {
    test.setTimeout(120000);
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', group: { members: ['c_mari', 'c_ben'], mode: 'mention', name: 'Two' }, messages: [] });
    const say = async (who, text, answer, o = {}) => {
      reply = answer;
      const k = sent.length;
      const n = (await gens(app)).length;
      await app.fill('#input', `@${who} ${text}`);
      await app.click('#send-btn');
      await expect.poll(() => sent.length, { timeout: 15000 }).toBeGreaterThan(k);
      await settled(app);
      told(sent.at(-1), { due: !!o.due, clothes: o.clothes ?? !!o.due }, text);
      await drew(app, n, o.want || [], text);
    };
    await say('Ben', 'Morning!', `Ahoy. ${pic('Ben {Sunday}')} Aye.`);
    await say('Mari', 'Hi!', 'Hi.');
    await say('Ben', 'What now?', `Work.\n\n${pic('{{char}} {sunday}, Mari next to {{char}}, boats')}`, { due: true, want: [['brown tweed suit', UNIFORM]] });
    await say('Mari', 'A selfie, please.', `${pic('{{char}} {swimsuit}, selfie, Ben in the background', 'asked: photo: me')}`, { clothes: true, want: [[SWIM, 'brown tweed suit']] });
    await say('Ben', 'Nice.', 'Aye.');
    await say('Mari', 'Hm.', 'Hm.');
    await say('Ben', 'So?', pic('Ben and Mari, both {ball gown}, laughing'), { due: true, want: [['ball gown', GOWN]] });
  });
});

test.describe('on Claude Code', () => {
  test.use({ appSettings: settings('3') });
  test('the clothes are told when they change, the turn each time', async ({ app }) => {
    test.setTimeout(120000);
    const cc = new FakeCC(23871);
    cc.onPrompt = async (sid) => {
      for (const p of reply.match(/[\s\S]{1,30}/g)) cc.say(sid, p), await new Promise((r) => setTimeout(r, 10));
    };
    await app.addInitScript(phone, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
    await put(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', messages: [{ role: 'assistant', content: 'Hi.', greeting: true, personaId: 'c_mari', at: 1 }] });
    await openCC(app, cc, { rp: true });
    const say = async (text, answer, o) => {
      reply = answer;
      const n = (await gens(app)).length;
      await sendCC(app, cc, text);
      const p = cc.prompts.at(-1);
      expect(count(p, /A picture is due/g), text).toBe(o.due ? 1 : 0);
      expect(count(p, /No picture in this reply/g), text).toBe(o.due ? 0 : 1);
      expect(count(p, /\[Clothes in pictures/g), text).toBe(o.clothes ? 1 : 0);
      await drew(app, n, o.want || [], text);
    };
    await say('Hello', `One.\n\n${pic('Mari {swimsuit}')}`, { clothes: true });
    await say('Mm.', 'Two.', {});
    await say('Go', `Three.\n\n${pic('Mari {smiling}, Ren {armor}, at school')}`, { due: true, want: [[UNIFORM, ARMOR]] });
    await say('Ren?', 'Four.', { clothes: true }); // Ren wears something else now
    await say('Mm', 'Five.', {});
    await say('Go on', `Six.\n\n${pic('Mari in torn clothes and Ren, ruins')}`, { due: true, want: [[UNIFORM, ARMOR]] });
    await say('A photo!', `Here.\n\nasked: ${pic('Mari (Swimsuit)', 'photo: me')}`, { want: [[SWIM]] });
    expect((await chat(app)).messages.at(-1).content).not.toContain('asked');
    // a new try of it: the same question, from a copy of the session
    const n = (await gens(app)).length;
    reply = `Here!\n\n${pic('Mari {Ball gown}', 'photo: me')}`;
    const k = cc.prompts.length;
    await last(app).locator('.act', { hasText: 'Retry' }).first().click();
    await expect.poll(() => cc.prompts.length).toBe(k + 1);
    await idle(app);
    await drew(app, n, [[GOWN]], 'retry');
    await cc.stop();
  });
});

test.describe('both settings go everywhere', () => {
  test.use({ appSettings: settings('5'), acceptDownloads: true });
  test('a copy of the chat and the character, a file, and a backup brought back', async ({ app }, info) => {
    test.setTimeout(120000);
    const now = async (title) => {
      const c = await chat(app, title);
      return [c.picEvery, c.wear?.map((e) => e.outfit || e.words)];
    };
    await start(app, { id: 'a', title: 'By the sea', personaId: 'c_mari', userPersonaId: 'u_alex', picEvery: '3', wear: [{ who: 'c_mari', outfit: 'Ball gown', since: 4, at: 4 }, { who: 'c_mari', cast: 'Ren', words: 'red scarf', since: 4, at: 4 }], messages: [{ role: 'user', content: 'Hi', at: 3 }, { role: 'assistant', content: 'One.', personaId: 'c_mari', at: 4 }] });
    await last(app).locator('.act-more').click();
    await app.click('#mm-branch');
    await expect.poll(async () => (await saved(app)).length).toBe(2);
    const fork = (await saved(app)).find((c) => c.id !== 'a').title;
    expect(await now(fork)).toEqual(['3', ['Ball gown', 'red scarf']]);
    await show(app, 'By the sea');
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await app.click('#cm-export');
    const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#cm-export-json')]);
    const file = info.outputPath('chat.json');
    await dl.saveAs(file);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.writeFileSync(file, JSON.stringify({ ...data, chat: { ...data.chat, id: 'zz', title: 'Copied' } }));
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.setInputFiles('#st-file', file);
    await expect(app.locator('.conv-item', { hasText: 'Copied' })).toHaveCount(1);
    expect(await now('Copied')).toEqual(['3', ['Ball gown', 'red scarf']]);
    await app.evaluate(() => document.querySelector('#menu-btn').click());
    await app.click('#open-settings');
    await app.click('.set-item[data-page="data"]');
    const [zip] = await Promise.all([app.waitForEvent('download'), app.click('#backup-export')]);
    const path = info.outputPath('backup.zip');
    await zip.saveAs(path);
    await app.setInputFiles('#backup-file', path);
    await expect(app.locator('#restore-replace')).toBeVisible();
    app.on('dialog', (d) => d.accept());
    await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
    await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
    for (const t of ['By the sea', 'Copied', fork]) expect(await now(t), t).toEqual(['3', ['Ball gown', 'red scarf']]);
    await show(app, 'Copied');
    await turn(app, 'Two.', 'Two.', { title: 'Copied' });
    await turn(app, 'Three.', `Three.\n\n${pic('Mari and Ren in the hall')}`, { title: 'Copied', due: true, want: [[GOWN, 'red scarf']] });
  });
});
