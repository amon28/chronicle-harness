import fs from 'node:fs';
import { test, expect } from './helpers.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';
import { PROMPT_DEFS } from '../../src/prompts.js';
import { FakeCC, idle, open as openCC, saved, send as sendCC } from './ccfake.js';

// Decision 754: how often a roleplay draws pictures. The app counts the replies, tells the model whether a picture is due,
// and takes out one that comes before its turn. The chat's model is played by the test: `brain` gets what was sent.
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
  // the model's answer comes in small pieces, as from a real one
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => {
    if (!String(url?.url || url).includes('/chat/completions') || !globalThis.__brain) return real(url, o);
    const text = await globalThis.__brain(String(o?.body || ''));
    const enc = new TextEncoder();
    const ev = (delta, end) => enc.encode(`data: ${JSON.stringify({ id: 'x', choices: [{ index: 0, delta, ...(end ? { finish_reason: end } : {}) }] })}\n\n`);
    const cut = text.endsWith('§'); // cut off at the length limit
    const pieces = text.replace('§', '').match(/[\s\S]{1,9}/g) || [];
    return new Response(new ReadableStream({
      async start(c) {
        o?.signal?.addEventListener('abort', () => c.error(new DOMException('stopped', 'AbortError')));
        for (const p of pieces) {
          if (globalThis.__hang && p.includes(globalThis.__hang)) return; // never ends: the app is closed in it
          c.enqueue(ev({ content: p }));
          await new Promise((r) => setTimeout(r, 12));
        }
        c.enqueue(ev({}, cut ? 'length' : 'stop'));
        c.enqueue(enc.encode('data: [DONE]\n\n'));
        c.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
  // what was on the screen while a reply was written
  globalThis.__seen = '';
  new MutationObserver(() => {
    const b = document.querySelector('.streaming-msg .md:not(.md-piece)');
    if (b) globalThis.__seen += b.textContent + '\n';
  }).observe(document, { childList: true, subtree: true, characterData: true });
};
const ANN = { id: 'c_ann', name: 'Ann', rp: true, cardMode: true, prompt: 'You are Ann.', card: { name: 'Ann', description: 'Ann keeps a lighthouse.', first_mes: '*waves* Come in.' } };
const BEN = { id: 'c_ben', name: 'Ben', rp: true, cardMode: true, prompt: 'You are Ben.', card: { name: 'Ben', description: 'Ben sails.', first_mes: 'Ahoy.' } };
const settings = (every, more = {}) => ({ ...more, personas: [ANN, BEN], prefs: { rpPics: 'tap', rpPicEvery: every, mode: 'rp', userName: 'Alex', ...more.prefs }, ondevice: { installed: { [model.id]: { at: 1, bytes: model.size } }, image: { model: model.id } } });

let n = 0;
let sent = [];
const words = (body) => body.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
const late = (body) => words(body).slice(1).join('\n'); // all but the system prompt
const pic = (cap = `picture ${n}`) => `![${cap}](imagine: thing ${n}, night (soft), warm)`;
const always = () => `*Ann nods.* (${++n})\n\n${pic()}\n\n"Sit."`;
const never = () => `*Ann nods.* (${++n})`;
const told = (body) => (/A picture is due/.test(late(body)) ? always() : never());

async function start(app, brain, chats = [{ id: 'a', title: 'Lighthouse', personaId: 'c_ann', messages: [{ role: 'assistant', content: '*waves* Come in.', greeting: true, personaId: 'c_ann', at: 1 }] }]) {
  n = 0;
  sent = [];
  let now = brain;
  await app.exposeFunction('__brain', (b) => (sent.push(JSON.parse(b)), now(sent.at(-1))));
  await app.addInitScript(phone, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
  await app.evaluate((list) => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      list.forEach((c, i) => t.objectStore('conversations').put({ createdAt: 9 - i, updatedAt: 9 - i, model: 'glm-5.3', ...c }));
      t.oncomplete = () => (q.result.close(), res());
    };
  }), chats);
  await reload(app, chats[0].title);
  return (b) => (now = b);
}
async function reload(app, title) {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await show(app, title);
}
const show = (app, title) => app.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-title').click(), title);
const last = (app) => app.locator('.msg.assistant').last();
const done = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-of-type .msg-actions, .msg.assistant .msg-actions'), null, { timeout: 30000 });
/** Send → was there a picture card in the reply? */
async function say(app, text = 'Go on.') {
  const k = sent.length;
  await app.fill('#input', text);
  await app.click('#send-btn');
  await expect.poll(() => sent.length, { timeout: 15000 }).toBeGreaterThan(k);
  await app.waitForTimeout(80);
  await done(app);
  return last(app).locator('.rp-pic-card:not(.scene)').count();
}
async function rounds(app, k, text) {
  const out = [];
  for (let i = 0; i < k; i++) out.push(await say(app, text));
  return out;
}
const act = async (app, name) => {
  const k = sent.length;
  await last(app).locator('.act', { hasText: name }).first().click();
  await expect.poll(() => sent.length).toBeGreaterThan(k);
  await app.waitForTimeout(80);
  await done(app);
  return last(app).locator('.rp-pic-card').count();
};
const menu = async (app, i, id) => {
  await app.locator('.msg').nth(i).locator('.act-more').click();
  await app.click(id);
};
const content = async (app) => (await saved(app)).find((c) => c.title === 'Lighthouse').messages.at(-1).content;

test.describe('about every 3 replies', () => {
  test.use({ appSettings: settings('3') });
  test('a model that always writes one: only the third shows, nothing of the others, also not while they are written', async ({ app }) => {
    await start(app, always);
    expect(await rounds(app, 2)).toEqual([0, 0]);
    expect(await app.evaluate(() => globalThis.__seen)).not.toMatch(/picture|imagine|🖼|!\[/);
    expect(await content(app)).toBe('*Ann nods.* (2)\n\n"Sit."');
    expect(await rounds(app, 5)).toEqual([1, 0, 0, 1, 0]);
    // told each time, after the chat; the system prompt is the same every time and has the prompt as it was
    expect(sent.map((b) => /A picture is due/.test(late(b)))).toEqual([false, false, true, false, false, true, false]);
    expect(sent.map((b) => /No picture in this reply, unless Alex asks/.test(late(b)))).toEqual([true, true, false, true, true, false, true]);
    expect(new Set(sent.map((b) => words(b)[0])).size).toBe(1);
    expect(words(sent[0])[0]).toContain('At most one picture per reply, and not in every reply.');
    await reload(app, 'Lighthouse');
    expect(await rounds(app, 2)).toEqual([0, 1]);
  });
  test('a model that never writes one is asked again with each reply until it does', async ({ app }) => {
    const change = await start(app, never);
    await rounds(app, 5);
    expect(sent.map((b) => /A picture is due/.test(late(b)))).toEqual([false, false, true, true, true]);
    change(always);
    expect(await rounds(app, 3)).toEqual([1, 0, 0]);
  });
  test('retry, delete and edit: the count is that of the chat as it is', async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    const change = await start(app, told);
    expect(await rounds(app, 3)).toEqual([0, 0, 1]);
    for (let i = 0; i < 3; i++) expect(await act(app, 'Retry')).toBe(1); // the third reply stays the third
    await say(app);
    change(always);
    for (let i = 0; i < 2; i++) expect(await act(app, 'Retry')).toBe(0); // and the fourth is not the seventh
    // the reply with the picture deleted: the one after it is due
    const at = await app.locator('.msg').count() - 3;
    await menu(app, at, '#mm-delete');
    await expect(app.locator('.msg')).toHaveCount(at + 2);
    expect(await say(app)).toBe(1);
    // that one edited: the picture is taken out by hand, so the next reply is due again
    await last(app).locator('.act-more').waitFor();
    await last(app).locator('.act', { hasText: 'Edit' }).click();
    await app.locator('.edit-box textarea, .msg textarea').first().fill('No picture now.');
    await app.locator('.edit-box button, .msg button').filter({ hasText: /^Save$/ }).first().click();
    expect(await say(app)).toBe(1);
    // written in by hand it stays, and counts
    expect(await say(app)).toBe(0);
    await last(app).locator('.act', { hasText: 'Edit' }).click();
    await app.locator('.edit-box textarea, .msg textarea').first().fill('Mine. ![my own](imagine: a boat)');
    await app.locator('.edit-box button, .msg button').filter({ hasText: /^Save$/ }).first().click();
    await expect(last(app).locator('.rp-pic-text')).toHaveText('🖼 my own');
    expect(await rounds(app, 3)).toEqual([0, 0, 1]);
  });
  test('a swipe: the version that is shown counts', async ({ app }) => {
    const change = await start(app, always);
    expect(await rounds(app, 3)).toEqual([0, 0, 1]);
    change(never);
    expect(await act(app, 'Retry')).toBe(0);
    change(told);
    const swipe = (n) => last(app).locator('.pager-btn').nth(n).click();
    await swipe(0); // back to the one with the picture: just had one
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(1);
    expect(await say(app)).toBe(0);
    app.on('dialog', (d) => d.accept());
    for (let i = 0; i < 2; i++) await menu(app, (await app.locator('.msg').count()) - 1, '#mm-delete'), await app.waitForTimeout(300);
    await swipe(1); // to the one without: still due
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(0);
    expect(await say(app)).toBe(1);
  });
  test('asked for before its turn it comes, by the app’s look at your words or by the model’s mark', async ({ app }) => {
    const change = await start(app, always);
    expect(await say(app, 'Send me a photo of that!')).toBe(1);
    expect(await say(app, 'Thanks.')).toBe(0);
    change(() => `Here.\n\n![asked: photo: me](imagine: Ann, selfie ${++n})\n\n${pic()}`); // “gimme that” in words the app does not know
    expect(await say(app, 'Gimme one from the pier')).toBe(1);
    await expect(last(app).locator('.rp-pic-card.photo .rp-pic-text')).toHaveText('📷 me');
    expect(await app.evaluate(() => globalThis.__seen)).not.toContain('asked');
    change(always);
    await app.fill('#input', '/guide with a picture of the sea');
    await app.click('#send-btn');
    await expect.poll(() => sent.length).toBe(4);
    await app.waitForTimeout(80);
    await done(app);
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(1);
  });
  test('Continue goes on with the same reply; a picture that was all of a reply leaves its words', async ({ app }) => {
    const change = await start(app, always);
    await rounds(app, 2);
    change(() => `*Ann opens the*§`);
    await say(app); // (it goes on by itself, twice, and stays cut)
    change(always);
    const k = sent.length;
    await last(app).locator('.act', { hasText: 'Continue' }).first().click();
    await expect.poll(() => sent.length).toBe(k + 1);
    await app.waitForTimeout(80);
    await done(app);
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(1); // the third reply: due, also in its second half
    expect(late(sent.at(-1))).toContain('A picture is due');
    change(() => pic('a gull on the rail'));
    await say(app);
    expect(await content(app)).toBe('*a gull on the rail*');
    await expect(last(app)).toContainText('a gull on the rail');
  });
  test('closed in the middle of a reply: what was half written shows no picture before its turn', async ({ app }) => {
    await start(app, () => `*Ann nods.*\n\n${pic('early')}\n\n"Sit down, and STOP here.`);
    await app.evaluate(() => (globalThis.__hang = 'S'));
    await app.fill('#input', 'Hello');
    await app.click('#send-btn');
    await expect.poll(async () => JSON.stringify(await app.evaluate(() => [...document.querySelectorAll('.streaming-msg .md')].map((x) => x.textContent)))).toContain('nods');
    await app.waitForTimeout(700);
    await app.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange')); // saved, as when the app goes away
    });
    await app.waitForTimeout(500);
    await reload(app, 'Lighthouse');
    await expect(last(app)).toContainText('Ann nods.');
    await expect(app.locator('.rp-pic-card')).toHaveCount(0);
    await expect(last(app)).not.toContainText('early');
  });
});

test.describe('in every reply', () => {
  test.use({ appSettings: settings('1', { prefs: { rpPics: 'auto' } }) });
  test('due each time, the prompt without “not in every reply”, only the first of two, and drawn by itself', async ({ app }) => {
    await start(app, () => `${always()}\n\n${pic('second')}`);
    for (let i = 1; i <= 3; i++) {
      expect(await say(app)).toBe(1);
      await expect(app.locator('.rp-pic-card img')).toHaveCount(i, { timeout: 15000 });
    }
    expect(sent.every((b) => /A picture is due/.test(late(b)))).toBe(true);
    expect(words(sent[0])[0]).toContain('At most one picture per reply. Do not describe');
    expect((await app.evaluate(() => globalThis.__gens)).map((g) => /thing \d/.exec(g)[0])).toEqual(['thing 1', 'thing 2', 'thing 3'].slice(0, 3));
  });
});

const OWN = 'MY OWN WORDS: at most one picture per reply, and not in every reply. ![x](imagine: y)';
test.describe('your own words', () => {
  test.use({ appSettings: settings('1', { prompts: { rp_pictures: OWN, rp_pic_due: '[Now draw, {{char}}.]' } }) });
  test('an edited prompt is sent as it is', async ({ app }) => {
    await start(app, always);
    await say(app);
    expect(words(sent[0])[0]).toContain(OWN);
    expect(late(sent[0])).toContain('[Now draw, Ann.]');
  });
});

test.describe('only when I ask', () => {
  test.use({ appSettings: settings('ask', { prefs: { rpBg: 'scene' } }) });
  test('none by itself; one you ask for comes; the place behind the chat is another matter', async ({ app }) => {
    await start(app, () => `![scene: the pier ${n}](imagine: a pier at night)\n\n${always()}`);
    for (let i = 1; i <= 4; i++) {
      expect(await say(app)).toBe(0);
      await expect(app.locator('.rp-pic-card.scene img')).toHaveCount(i, { timeout: 15000 }); // drawn by itself
    }
    await expect(app.locator('#chat-bg')).toBeVisible();
    expect(late(sent[0])).toContain('No picture in this reply (scene pictures aside), unless Alex asks');
    expect(await say(app, 'Draw me the lamp')).toBe(1);
    expect(await say(app, 'Nice.')).toBe(0);
  });
});

test.describe('when it fits (as before)', () => {
  test.use({ appSettings: settings('fit') });
  test('every picture stays, and the model is sent nothing new', async ({ app }) => {
    await start(app, always);
    expect(await rounds(app, 3)).toEqual([1, 1, 1]);
    const all = sent.map((b) => JSON.stringify(b)).join('\n');
    expect(all).not.toMatch(/picture is due|No picture in this reply|asked:/);
    expect(words(sent[0])[0]).toContain(PROMPT_DEFS.find((d) => d.key === 'rp_pictures').default.replaceAll('{{char}}', 'Ann').replaceAll('{{user}}', 'Alex'));
  });
});

test.describe('the settings', () => {
  test.use({ appSettings: settings('fit') });
  test('for all chats and for one, after a restart and in a fork; not there while pictures are off', async ({ app }) => {
    await app.setViewportSize({ width: 412, height: 900 });
    const two = ['Lighthouse', 'Harbour'].map((title, i) => ({ id: 'k' + i, title, personaId: 'c_ann', messages: [{ role: 'assistant', content: 'Hi.', greeting: true, personaId: 'c_ann', at: 1 }] }));
    await start(app, always, two);
    const page = async () => {
      await app.evaluate(() => document.querySelector('#menu-btn').click());
      await app.click('#open-settings');
      await app.click('.set-item[data-page="rp"]');
    };
    const close = () => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await page();
    await expect(app.locator('#pref-rp-pic-every')).toHaveValue('fit');
    await app.selectOption('#pref-rp-pics', 'off');
    await expect(app.locator('#pref-rp-pic-every')).toBeHidden();
    await app.selectOption('#pref-rp-pics', 'tap');
    await app.selectOption('#pref-rp-pic-every', 'ask');
    if (process.env.PICS_754)
      for (const theme of ['light', 'dark']) {
        await app.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
        await app.locator('#pref-rp-pics').scrollIntoViewIfNeeded();
        await app.screenshot({ path: `${process.env.PICS_754}/754-settings-${theme}.png` });
      }
    await app.waitForTimeout(600); // (Settings saves 350 ms after a change)
    await close();
    await show(app, 'Lighthouse');
    expect(await say(app)).toBe(0);
    const sheet = async () => {
      await app.click('#persona-name-btn');
      await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
    };
    await sheet();
    await expect(app.locator('#chat-pic-every')).toHaveValue('');
    await expect(app.locator('#chat-pic-every option').first()).toHaveText('As in Settings (only when I ask)');
    await app.selectOption('#chat-pic-every', '1');
    if (process.env.PICS_754)
      for (const theme of ['light', 'dark']) {
        await app.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
        await app.locator('#chat-pic-every').scrollIntoViewIfNeeded();
        await app.screenshot({ path: `${process.env.PICS_754}/754-chat-${theme}.png` });
      }
    await close();
    expect(await say(app)).toBe(1);
    await reload(app, 'Harbour');
    expect(await say(app)).toBe(0); // the other chat follows Settings
    await show(app, 'Lighthouse');
    expect(await say(app)).toBe(1);
    expect((await saved(app)).map((c) => [c.title, c.picEvery])).toEqual(expect.arrayContaining([['Lighthouse', '1'], ['Harbour', undefined]]));
    await last(app).locator('.act-more').click();
    await app.click('#mm-branch');
    await expect.poll(async () => (await saved(app)).find((c) => /fork/.test(c.title))?.picEvery).toBe('1');
    await sheet();
    await expect(app.locator('#chat-pic-every')).toHaveValue('1');
    await app.selectOption('#chat-pic-every', '');
    await close();
    await app.waitForTimeout(400);
    expect('picEvery' in (await saved(app)).find((c) => /fork/.test(c.title))).toBe(false);
  });
});

test.describe('a group', () => {
  test.use({ appSettings: settings('3', { prefs: { useMemory: false } }) });
  test('each member’s message is a reply', async ({ app }) => {
    await start(app, always, [{ id: 'g', title: 'Lighthouse', personaId: 'c_ann', group: { members: ['c_ann', 'c_ben'], mode: 'all', name: 'Two' }, messages: [] }]);
    const pics = async () => (await saved(app))[0].messages.filter((m) => m.role === 'assistant').map((m) => (m.content.includes('imagine:') ? 1 : 0));
    for (let i = 1; i <= 3; i++) {
      await app.fill('#input', 'And you two?');
      await app.click('#send-btn');
      await expect.poll(async () => (await pics()).length, { timeout: 20000 }).toBe(2 * i);
      await expect.poll(() => app.evaluate(() => document.body.classList.contains('streaming'))).toBe(false);
      await app.waitForTimeout(400);
    }
    expect(await pics()).toEqual([0, 0, 1, 0, 0, 1]);
  });
});

test.describe('on Claude Code', () => {
  test.use({ appSettings: settings('3') });
  test('the same count, told with the message; one session goes on, also when a picture was taken out', async ({ app }) => {
    const cc = new FakeCC(23870);
    n = 0;
    cc.onPrompt = async (sid) => {
      for (const p of always().match(/[\s\S]{1,14}/g)) cc.say(sid, p), await new Promise((r) => setTimeout(r, 15));
    };
    await app.addInitScript(phone, { files: [{ name: fileName(model), bytes: model.size, folder: true }], png: PNG });
    await app.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => {
        const t = q.result.transaction('conversations', 'readwrite');
        t.objectStore('conversations').put({ id: 'c', title: 'Lighthouse', personaId: 'c_ann', createdAt: 1, updatedAt: 1, messages: [{ role: 'assistant', content: 'Hi.', greeting: true, personaId: 'c_ann', at: 1 }] });
        t.oncomplete = () => (q.result.close(), res());
      };
    }));
    await openCC(app, cc, { rp: true });
    const got = [];
    for (const t of ['One', 'Two', 'Three', 'Four', 'Please draw it', 'Six']) {
      await sendCC(app, cc, t);
      got.push(await last(app).locator('.rp-pic-card').count());
    }
    expect(got).toEqual([0, 0, 1, 0, 1, 0]);
    expect(cc.prompts.map((p) => (/A picture is due/.test(p) ? 1 : /No picture in this reply/.test(p) ? 0 : '?'))).toEqual([0, 0, 1, 0, 0, 0]);
    expect(await app.evaluate(() => globalThis.__seen)).not.toMatch(/imagine|!\[/);
    // retried: the fifth stays the fifth, and it goes on from a copy of the session, not from a new one
    await last(app).locator('.act', { hasText: 'Retry' }).first().click();
    await expect.poll(() => cc.prompts.length).toBe(7);
    await idle(app);
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(0);
    expect(cc.of('session/new').filter((c) => !/usage/.test(c.params.cwd))).toHaveLength(1);
    await cc.stop();
  });
});

// ---------- what the review found ----------
const openPage = async (app, page) => {
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.click('#open-settings');
  await app.click(`.set-item[data-page="${page}"]`);
};
const closeAll = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
const PIER = { id: 'a', title: 'Lighthouse', personaId: 'c_ann' };

test.describe('only when I ask, looked at again', () => {
  test.use({ appSettings: settings('ask') });
  test('a photo that was promised comes with the next reply; “one more” right after it too', async ({ app }) => {
    const change = await start(app, never);
    expect(await say(app, 'Send me a selfie')).toBe(0);
    expect(late(sent[0])).toContain('or still waits for one');
    change(always);
    expect(await say(app, 'Okay :)')).toBe(1);
    expect(await say(app, 'Ha.')).toBe(0);
    expect(await say(app, 'Send me a selfie')).toBe(1);
    expect(await say(app, 'One more!')).toBe(1);
    expect(await say(app, 'Thanks.')).toBe(0);
  });
  test('the setting changed while a reply is written: no “asked:” is left in the caption', async ({ app }) => {
    await start(app, () => `${Array.from({ length: 400 }, (_, i) => (i ? `w${(i * 7919) % 9973}` : '*Ann looks for it.*')).join(' ')}\n\n![asked: photo: me](imagine: Ann, selfie)\n\n"There."`);
    await app.fill('#input', 'Gimme one from the pier');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('looks for it');
    await openPage(app, 'rp');
    await app.selectOption('#pref-rp-pic-every', 'fit');
    await app.waitForTimeout(500);
    await closeAll(app);
    await done(app);
    await expect(last(app).locator('.rp-pic-card.photo .rp-pic-text')).toHaveText('📷 me');
    expect(await content(app)).not.toContain('asked');
  });
  test('stopped by hand, or an error in the middle: nothing of a picture nobody asked for', async ({ app }) => {
    const change = await start(app, () => `*Ann nods and waits.*\n\n${pic('early')}\n\n"Sit down, and STOP here."`);
    await app.evaluate(() => (globalThis.__hang = 'S'));
    await app.fill('#input', 'Hello');
    await app.click('#send-btn');
    await expect.poll(() => app.evaluate(() => document.querySelector('.streaming-msg .md')?.textContent || '')).toContain('waits');
    await app.waitForTimeout(500);
    await app.evaluate(() => document.querySelector('#stop-btn, #send-btn.stop, #send-btn').click());
    await done(app);
    await expect(last(app)).toContainText('nods and waits.');
    expect((await content(app)).trim()).toMatch(/^\*Ann nods and waits\.\*(?:\s+")?$/);
    // ▶ Continue: from there on, still none
    await app.evaluate(() => (globalThis.__hang = ''));
    change(always);
    const k = sent.length;
    await last(app).locator('.act', { hasText: 'Continue' }).first().click();
    await expect.poll(() => sent.length).toBeGreaterThan(k);
    await app.waitForTimeout(80);
    await done(app);
    expect(await content(app)).not.toContain('![');
    expect(await content(app)).toContain('"Sit."');
  });
});

test.describe('a version of its own', () => {
  test.use({ appSettings: settings('ask') });
  test('swiped back to the reply nobody asked a picture for, Continue brings none', async ({ app }) => {
    const change = await start(app, () => '*Ann opens the*§');
    await say(app);
    change(always);
    await last(app).locator('.act-more').click();
    await app.click('#mm-retry-guided');
    await app.fill('#mm-guide', 'with a picture of the sea');
    const k = sent.length;
    await app.click('#mm-guide-go');
    await expect.poll(() => sent.length).toBeGreaterThan(k);
    await app.waitForTimeout(80);
    await done(app);
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(1);
    await last(app).locator('.pager-btn').first().click();
    await expect(last(app).locator('.rp-pic-card')).toHaveCount(0);
    const j = sent.length;
    await last(app).locator('.act', { hasText: 'Continue' }).first().click();
    await expect.poll(() => sent.length).toBeGreaterThan(j);
    await app.waitForTimeout(80);
    await done(app);
    expect(await content(app)).not.toContain('![');
  });
});

test.describe('about every 3 replies, looked at again', () => {
  test.use({ appSettings: settings('3') });
  test('a picture in an earlier step of the same reply is the one: no second is asked for', async ({ app }) => {
    const say3 = (i) => [{ role: 'user', content: 'Go on.', at: 2 * i }, { role: 'assistant', content: 'Words.', personaId: 'c_ann', model: 'glm-5.3', at: 2 * i + 1 }];
    await start(app, never, [{ ...PIER, messages: [...say3(1), ...say3(2), { role: 'user', content: 'And?', at: 8 }, { role: 'assistant', content: '*Ann opens the', personaId: 'c_ann', model: 'glm-5.3', at: 9, cut: { reason: 'length' }, rounds: [{ content: `Look.\n\n${pic('the sea')}`, calls: [{ id: 'c1', name: 'get_time', arguments: '{}', status: 'done', result: 'noon' }] }] }] }]);
    await last(app).locator('.act', { hasText: 'Continue' }).first().click();
    await expect.poll(() => sent.length).toBe(1);
    await done(app);
    expect(late(sent[0])).toContain('No picture in this reply');
    expect(late(sent[0])).not.toContain('A picture is due');
  });
  test('the chat’s own choice after an export, an import and a backup; nonsense in a file is “As in Settings”', async ({ app }, info) => {
    await start(app, always, [{ ...PIER, picEvery: '1', messages: [{ role: 'assistant', content: 'Hi.', greeting: true, personaId: 'c_ann', at: 1 }] }]);
    expect(await say(app)).toBe(1);
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await app.click('#cm-export');
    const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#cm-export-json')]);
    const file = info.outputPath('chat.chronicle.json');
    await dl.saveAs(file);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(data.chat.picEvery).toBe('1');
    const bring = async (title, picEvery, messages = data.chat.messages) => {
      fs.writeFileSync(file, JSON.stringify({ ...data, chat: { ...data.chat, id: 'x' + title, title, picEvery, messages } }));
      await app.setInputFiles('#st-file', file);
      await expect(app.locator('.conv-item', { hasText: title })).toHaveCount(1);
      await app.waitForTimeout(200);
    };
    const sheet = async () => {
      await app.click('#persona-name-btn');
      const v = await app.locator('#chat-pic-every').inputValue();
      await closeAll(app);
      return v;
    };
    await closeAll(app);
    await bring('Copied', '1');
    expect(await sheet()).toBe('1');
    await app.waitForTimeout(500); // (the settings were saved 350 ms after a file was picked, from a form that was never filled: no key, every setting as new)
    expect(await say(app)).toBe(1);
    let i = 0;
    for (const bad of ['0', 3, ['1'], { a: 1 }, '<img src=x>', null, '__proto__']) {
      await bring(`Odd ${++i}`, bad, [...data.chat.messages.slice(0, 2), { ...data.chat.messages[2], picOk: { length: 5 }, picAsk: 'x' }]);
      expect(await sheet(), String(bad)).toBe('');
      expect(await say(app), String(bad)).toBe(0); // every 3, as in Settings: one was just there
    }
    // a backup has both, and brings both back
    await openPage(app, 'data');
    const [zip] = await Promise.all([app.waitForEvent('download'), app.click('#backup-export')]);
    const path = info.outputPath('backup.zip');
    await zip.saveAs(path);
    const { unzipSync, strFromU8 } = await import('fflate');
    const files = unzipSync(new Uint8Array(fs.readFileSync(path)));
    const all = Object.entries(files).filter(([k]) => k.endsWith('.json')).map(([, v]) => strFromU8(v)).join('\n');
    expect(all).toMatch(/"picEvery":\s*"1"/);
    expect(all).toMatch(/"rpPicEvery":\s*"3"/);
    await app.setInputFiles('#backup-file', path);
    await expect(app.locator('#restore-replace')).toBeVisible();
    app.on('dialog', (d) => d.accept());
    await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
    await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
    expect((await saved(app)).find((c) => c.title === 'Copied').picEvery).toBe('1');
    await show(app, 'Copied');
    await expect(app.locator('.msg.assistant').last()).toBeVisible();
    expect(await sheet()).toBe('1');
  });
});

test.describe('a group, looked at again', () => {
  test.use({ appSettings: settings('ask', { prefs: { useMemory: false } }) });
  test('a selfie of each: both come; ⏵ Auto after it draws none, also with the model’s mark', async ({ app }) => {
    const change = await start(app, always, [{ id: 'g', title: 'Lighthouse', personaId: 'c_ann', group: { members: ['c_ann', 'c_ben'], mode: 'all', name: 'Two' }, messages: [] }]);
    const pics = async () => (await saved(app))[0].messages.filter((m) => m.role === 'assistant').map((m) => (m.content.includes('imagine:') ? 1 : 0));
    await app.fill('#input', 'Send me a selfie, both of you!');
    await app.click('#send-btn');
    await expect.poll(async () => (await pics()).length, { timeout: 20000 }).toBe(2);
    await expect.poll(pics).toEqual([1, 1]); // (the second one is still being written)
    change(() => `*nods* ${++n}\n\n![asked: me](imagine: thing ${n})`);
    await expect.poll(() => app.evaluate(() => document.body.classList.contains('streaming'))).toBe(false);
    for (let i = 3; i <= 5; i++) {
      await app.click('.mention-chip:has-text("Next")');
      await expect.poll(async () => (await pics()).length, { timeout: 20000 }).toBe(i);
      await expect.poll(() => app.evaluate(() => document.body.classList.contains('streaming'))).toBe(false);
      await app.waitForTimeout(300);
    }
    expect(await pics()).toEqual([1, 1, 0, 0, 0]);
  });
});
