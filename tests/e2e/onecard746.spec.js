// Decision 746: a card that comes twice from one tap is one character; one you have already is asked about; exact copies
// are shown, and you choose.
import { test, expect } from './helpers.js';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writePngText } from '../../src/cards.js';

const base = new Uint8Array(fs.readFileSync(fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url))));
const long = (who) => `${who} keeps the lighthouse on the north cape and writes down every ship that passes. She counts the gulls in the morning, mends nets at noon, and lights the lamp before dusk whatever the weather does.`;
const data = (o = {}) => ({ name: 'Avery', description: long('Avery'), personality: 'quiet', scenario: '', first_mes: 'The door opens.', mes_example: '', alternate_greetings: ['Hello.'], tags: ['sea'], creator: 'ana', character_book: { name: 'Cape lore', entries: [{ keys: ['lamp'], content: 'It burns oil.' }, { keys: ['cape'], content: 'North.' }] }, ...o });
const png = (o, key = 'chara', spaces = 0) => Buffer.from(writePngText(base, { chara: null, ccv3: null, [key]: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', data: data(o) }, null, spaces)).toString('base64') }));
const b64 = (o, ...more) => png(o, ...more).toString('base64');

/** Open Roleplay › Personas with the site's screen played by the test. */
async function open(app, inbox = null) {
  await app.addInitScript((inbox) => {
    globalThis.__ocmChubBrowserTest = async () => ({ items: [] });
    if (inbox) globalThis.__ocmCardInbox = { items: inbox, gone: [], list: async () => globalThis.__ocmCardInbox.items.map(({ base64: _b, ...x }) => x), read: async (id) => globalThis.__ocmCardInbox.items.find((x) => x.id === id).base64, done: async (id) => globalThis.__ocmCardInbox.gone.push(id) };
  }, inbox);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
async function personas(app) {
  if (await app.locator('#personas-sheet.open').count()) return;
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-tabs [data-ptab="rp"]');
}
/** The site's screen is open and these come in, one after the other or all at once. */
async function browse(app, items, { atOnce = false } = {}) {
  await personas(app);
  await app.evaluate(([items, atOnce]) => {
    globalThis.__ocmChubStatus = [];
    globalThis.__ocmChubBrowserTest = async (site, deliver) => {
      if (atOnce) await Promise.all(items.map(deliver));
      else for (const it of items) await deliver(it);
      return { items: [] };
    };
  }, [items, atOnce]);
  await app.click('#chub-browse');
  await expect(app.locator('#chub-browse')).toBeEnabled();
  return app.evaluate(() => globalThis.__ocmChubStatus);
}
const stored = (app) =>
  app.evaluate(
    () =>
      new Promise((r) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const g = q.result.transaction('kv').objectStore('kv').get('settings');
          g.onsuccess = () => r({ names: g.result.personas.filter((p) => p.cardMode).map((p) => p.name), chars: g.result.personas.filter((p) => p.cardMode), books: g.result.lorebooks || [] });
        };
      }),
  );
const settled = async (app, n) => (await expect.poll(async () => (await stored(app)).names.length).toBe(n), stored(app));
const close = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
const pick = (app, label) => app.locator('#choose-list .menu-item', { hasText: label }).click();

/** The scripts ChubBrowserActivity puts into the sites' pages, as they are in its source. */
function hook(name) {
  const src = fs.readFileSync(fileURLToPath(new URL('../../android/app/src/main/java/dev/chronicle/app/ChubBrowserActivity.java', import.meta.url)), 'utf8');
  const at = src.indexOf(`private static final String ${name} =`);
  return [...src.slice(at, src.indexOf('";\n', at) + 1).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`)).join('');
}

test('what one tap does in a made-up page: a request for the card and a file of the page, so two ways', async ({ page }) => {
  let asked = 0;
  await page.route('https://chub.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: '<a id="link" href="#">x</a><button id="png">Download PNG</button>' }));
  await page.route('https://avatars.charhub.io/**', (r) => (asked++, r.fulfill({ contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: png() })));
  await page.goto('https://chub.ai/characters/ana/avery-1');
  await page.evaluate((js) => {
    globalThis.armed = 0;
    globalThis.OcmBridge = { armDownload: () => globalThis.armed++ };
    (0, eval)(js);
    (0, eval)(js); // onPageStarted and onPageFinished both put it in
    document.querySelector('#png').onclick = async () => {
      const b = await (await fetch('https://avatars.charhub.io/avatars/ana/avery-1/chara_card_v2.png')).blob();
      Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: 'avery.png' }).click();
    };
  }, hook('CHUB_HOOK'));
  const file = page.waitForEvent('download'); // in the app: the DownloadListener, with a blob: address
  await page.click('#png');
  expect((await file).url()).toMatch(/^blob:/);
  expect([await page.evaluate(() => globalThis.armed), asked]).toEqual([1, 1]);
});

test('BotBooru and Character Archive: each way to save a file is caught once', async ({ page }) => {
  await page.route('https://botbooru.com/**', (r) => (r.request().url().endsWith('.png') || r.request().url().includes('/api/') ? r.fulfill({ contentType: 'image/png', body: png() }) : r.fulfill({ contentType: 'text/html', body: '<a id="a" href="/card.png" download="avery.png"><b>Download</b></a><button id="saver">Save</button><button id="click">Get</button><button id="win">Open</button>' })));
  await page.goto('https://botbooru.com/post/1');
  await page.evaluate((js) => {
    globalThis.got = [];
    globalThis.OcmBridge = { onFile: (d, m, n) => globalThis.got.push(n), onFail: (w) => globalThis.got.push('failed ' + w) };
    (0, eval)(js);
    (0, eval)(js);
    const a = () => Object.assign(document.createElement('a'), { href: '/card.png', download: 'x.png' });
    document.querySelector('#saver').onclick = () => a().dispatchEvent(new MouseEvent('click')); // file-saver
    document.querySelector('#click').onclick = () => a().click();
    document.querySelector('#win').onclick = () => window.open('/api/cards/1/download');
  }, hook('DOWNLOAD_HOOK'));
  for (const [i, id] of ['#a b', '#saver', '#click', '#win'].entries()) {
    await page.click(id);
    await expect.poll(() => page.evaluate(() => globalThis.got.length)).toBe(i + 1);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => globalThis.got.length), id).toBe(i + 1);
  }
});

test('one tap that brings the card twice, in two different files, is one character with one lorebook', async ({ app }) => {
  await open(app);
  expect(b64()).not.toBe(b64({}, 'ccv3', 1));
  // the second one has more in it: another note, a tag, and one greeting more
  const said = await browse(app, [{ name: 'avery-1.png', base64: b64({ character_book: undefined }) }, { name: 'avery.png', base64: b64({ tags: ['sea', 'new'], creator_notes: 'x', alternate_greetings: ['Hello.', 'Hi.'] }, 'ccv3', 1) }], { atOnce: true });
  expect(said).toEqual(['Imported Avery ✓', 'Imported Avery ✓']);
  const s = await settled(app, 1);
  expect(s.names).toEqual(['Avery']);
  expect(s.books.map((b) => [b.name, b.entries.length])).toEqual([['Cape lore', 2]]);
  expect(s.chars[0].card.alternate_greetings).toEqual(['Hello.', 'Hi.']);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#copies-open')).toHaveCount(0);
});

test('two different cards downloaded quickly both come in, also with one name; a lorebook file twice is one', async ({ app }) => {
  await open(app);
  const lore = Buffer.from(JSON.stringify({ name: 'City folk', entries: { 0: { key: ['herald'], content: 'Orrin.' } } })).toString('base64');
  await browse(app, [{ name: 'a.png', base64: b64() }, { name: 'b.png', base64: b64({ description: 'A smith from the south who has never seen the sea and never will if it is up to him.', first_mes: 'Clang.', personality: 'loud' }) }, { name: 'a.png', base64: b64() }, { name: 'c.png', base64: b64({ name: 'Bo' }) }, { name: 'city.json', base64: lore }, { name: 'city.json', base64: lore }], { atOnce: true });
  const s = await settled(app, 3);
  expect(s.names).toEqual(['Avery', 'Avery', 'Bo']);
  expect(s.books.filter((b) => b.name === 'City folk')).toHaveLength(1);
});

test('"Import this page" tapped twice, and the button that opens the site tapped twice', async ({ app }) => {
  await open(app);
  await app.route('https://avatars.charhub.io/**', (r) => r.fulfill({ contentType: 'image/png', body: png() }));
  const link = 'https://chub.ai/characters/ana/avery-1';
  await browse(app, [{ link }, { link }], { atOnce: true });
  const s = await settled(app, 1);
  expect(s.chars[0].sourceUrl).toBe(link);
  await app.evaluate(() => {
    globalThis.__opened = 0;
    globalThis.__ocmChubBrowserTest = async () => (globalThis.__opened++, await new Promise((r) => setTimeout(r, 200)), { items: [] });
    document.querySelector('#chub-browse').onclick();
    document.querySelector('#chub-browse').onclick();
    document.querySelector('#botbooru-browse').onclick();
  });
  expect(await app.evaluate(() => globalThis.__opened)).toBe(1);
});

/** Avery, imported some time ago, with a changed first message, a lorebook entry of your own and a voice. */
async function edited(app) {
  await open(app);
  await browse(app, [{ name: 'avery.png', base64: b64() }]);
  await settled(app, 1);
  await close(app);
  await change(app, `if (p.imported) p.imported.at -= 9e8; p.voice = { engine: 'x' }; p.card = { ...p.card, first_mes: 'My own beginning.' }; s.lorebooks[0].entries.push({ ...s.lorebooks[0].entries[0], id: 'le_mine', keys: ['cat'], content: 'My cat.' })`);
}
/** Change the stored settings (p: the first character) and start again. */
async function change(app, js) {
  await app.evaluate(
    (js) =>
      new Promise((r) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const kv = q.result.transaction('kv', 'readwrite').objectStore('kv');
          const g = kv.get('settings');
          g.onsuccess = () => {
            const s = g.result;
            new Function('s', 'p', js)(s, s.personas.find((x) => x.cardMode));
            kv.put(s, 'settings').onsuccess = () => r();
          };
        };
      }),
    js,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}

test('a card you have already: the site says so, and after it closes you choose; closing the question changes nothing', async ({ app }) => {
  await edited(app);
  const before = await stored(app);
  const said = await browse(app, [{ name: 'avery.png', base64: b64({ description: long('Avery') + ' She has a dog now.' }) }, { name: 'avery.png', base64: b64({ description: long('Avery') + ' She has a dog now.' }) }]);
  expect(said[0]).toBe('You already have Avery – close this page to choose: open it, update it or keep both');
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  await expect(app.locator('#choose-list .menu-item')).toHaveCount(3);
  await expect(app.locator('#choose-list')).toContainText('Overwrites what you changed: first message.');
  await expect(app.locator('#choose-hint')).toContainText('If you close this, nothing is imported.');
  await app.screenshot({ path: 'test-results/have746.png' });
  await app.click('#choose-sheet [data-close]');
  await expect(app.locator('#toast')).toContainText('Nothing imported');
  const s = await stored(app);
  expect(s.chars).toEqual(before.chars);
  expect(s.books).toEqual(before.books);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/); // two files of it: one question
});

test('Update it: the text is the card’s, the rest is yours, the lorebook is not doubled, and Undo puts it back', async ({ app }) => {
  await edited(app);
  await personas(app);
  await app.setInputFiles('#card-file', { name: 'avery.png', mimeType: 'image/png', buffer: png({ description: long('Avery') + ' She has a dog now.', character_book: { name: 'Cape lore', entries: [{ keys: ['lamp'], content: 'It burns gas.' }] } }) });
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  await pick(app, 'Update it');
  await expect(app.locator('#toast')).toContainText('Updated Avery: description, first message, lorebook (2 → 1 entries)');
  const s = await settled(app, 1);
  expect(s.chars[0].card.description).toContain('dog');
  expect(s.chars[0].voice).toEqual({ engine: 'x' });
  expect(s.books).toHaveLength(1);
  expect(s.books[0].entries.map((e) => e.content)).toEqual(['It burns gas.', 'My cat.']);
  await close(app);
  await app.click('.persona-pick:has-text("Avery")');
  await app.click('.cv-reimport button:has-text("Undo the last update")');
  await expect.poll(async () => (await stored(app)).chars[0].card.first_mes).toBe('My own beginning.');
  expect((await stored(app)).books[0].entries).toHaveLength(3);
});

test('from a link: Open it shows the one you have, Keep both makes a second one that is not called a copy', async ({ app }) => {
  await edited(app);
  await app.route('https://avatars.charhub.io/**', (r) => r.fulfill({ contentType: 'image/png', body: png() }));
  await personas(app);
  await app.fill('#chub-url', 'https://chub.ai/characters/ana/avery-1');
  await app.click('#chub-go');
  await pick(app, 'Open it');
  await expect(app.locator('#char-sheet')).toHaveClass(/open/);
  await expect(app.locator('#cv-title')).toHaveText('Avery');
  expect((await stored(app)).names).toHaveLength(1);
  await close(app);
  await personas(app);
  await app.fill('#chub-url', 'https://chub.ai/characters/ana/avery-1');
  await app.press('#chub-url', 'Enter');
  await pick(app, 'Keep both');
  const s = await settled(app, 2);
  expect(s.books).toHaveLength(2);
  await expect(app.locator('#toast')).toContainText('Imported a second Avery');
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Avery' })).toHaveCount(2);
  await expect(app.locator('#copies-open')).toHaveCount(0);
});

test('many files at once: one question for the ones you have, the new ones come in', async ({ app }) => {
  await edited(app);
  await personas(app);
  const file = (n, o) => ({ name: `${n}.png`, mimeType: 'image/png', buffer: png({ name: n, description: long(n), ...o }) });
  await app.setInputFiles('#card-file', [file('Bo'), file('Cleo'), file('Bo')]);
  await expect(app.locator('#toast')).toContainText('Imported 2: Bo, Cleo (one file was the same card again)');
  await settled(app, 3);
  await app.setInputFiles('#card-file', [file('Bo', { scenario: 'New.' }), file('Avery', { scenario: 'New.' }), file('Dan'), file('Cleo')]);
  await expect(app.locator('#choose-title')).toHaveText('You already have 3 of these characters');
  await expect(app.locator('#choose-list')).toContainText('Overwrites the text of Avery');
  await app.screenshot({ path: 'test-results/many746.png' });
  await pick(app, 'Update the 2 you did not change');
  await expect(app.locator('#toast')).toContainText('Updated 2: Bo, Cleo');
  const s = await settled(app, 4);
  expect(s.chars.map((p) => [p.name, p.card.scenario])).toEqual([['Avery', ''], ['Bo', 'New.'], ['Cleo', ''], ['Dan', '']]);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
});

test('the app was closed before the import: it comes in at the next start, once, and an unanswered question is asked', async ({ app }) => {
  await open(app, [{ id: 'f-1000-1-avery.png', at: 1000, name: 'avery.png', base64: b64() }, { id: 'f-1200-2-avery.png', at: 1200, name: 'avery.png', base64: b64({}, 'ccv3') }, { id: 'f-1300-3-x.png', at: 1300, name: 'x.png', base64: 'AAAA' }]);
  let s = await settled(app, 1);
  await expect.poll(() => app.evaluate(() => globalThis.__ocmCardInbox.gone.length)).toBe(3);
  // closed after it was stored, but before the phone's copy was put away: not a second one, and no question
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => app.evaluate(() => globalThis.__ocmCardInbox.gone.length)).toBe(3);
  s = await stored(app);
  expect(s.names).toEqual(['Avery']);
  expect(s.books).toHaveLength(1);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
  // one that waited for your answer
  await app.addInitScript(([base64]) => (globalThis.__ocmCardInbox.items = [{ id: 'f-900000-9-avery.png', at: 900000, name: 'avery.png', base64 }]), [b64({ scenario: 'New.' })]);
  await app.reload();
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  expect(await app.evaluate(() => globalThis.__ocmCardInbox.gone)).toEqual([]); // kept until you answer
  await app.click('#choose-sheet [data-close]');
  await expect.poll(() => app.evaluate(() => globalThis.__ocmCardInbox.gone)).toEqual(['f-900000-9-avery.png']);
  // answered, but closed before the phone's copy was put away: neither asked nor imported again
  for (const [answer, n] of [['Update it', 1], ['Keep both', 2]]) {
    await app.addInitScript(([base64, id]) => (globalThis.__ocmCardInbox.items = [{ id, at: 900000, name: 'avery.png', base64 }]), [b64({ scenario: answer }), `f-900000-${n}-avery.png`]);
    for (const asked of [true, false]) {
      await app.reload();
      if (asked) await pick(app, answer);
      await expect.poll(() => app.evaluate(() => globalThis.__ocmCardInbox.gone.length)).toBe(1);
      await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
      expect((await stored(app)).names).toHaveLength(n);
    }
  }
});

test('characters that are there twice already: a quiet line, and only what you tick goes', async ({ app }) => {
  await open(app);
  await browse(app, [{ name: 'avery.png', base64: b64() }]);
  await settled(app, 1);
  // as the fault left them: two more, without a note of their import; the last one has a chat and memories
  await change(app, `for (const id of ['p_old1', 'p_old2']) { const { imported, ...c } = JSON.parse(JSON.stringify(p)); s.personas.push({ ...c, id, lorebookId: 'lb_' + id }); s.lorebooks.push({ ...s.lorebooks[0], id: 'lb_' + id }); } s.memories = [{ id: 'm1', scope: 'p_old2', text: 'Likes tea.' }];`);
  await expect(app.locator('.sheet.open')).toHaveCount(0); // no pop-up at the start
  await personas(app);
  await expect(app.locator('#copies-open')).toHaveText('Avery is here more than once – look at the copies');
  await app.click('#copies-open');
  const rows = app.locator('.copies-item');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2)).toContainText('1 memory');
  expect(await rows.locator('input').evaluateAll((l) => l.map((x) => x.checked))).toEqual([true, true, false]); // the one in use stays
  await app.screenshot({ path: 'test-results/copies746.png' });
  await rows.nth(0).click();
  await rows.nth(2).click();
  await app.click('#copies-go');
  await expect(app.locator('#choose-hint')).toContainText('Avery: 1 memory moves to the one you keep.');
  await pick(app, 'Cancel');
  expect((await stored(app)).names).toHaveLength(3);
  await rows.nth(2).click();
  await rows.nth(0).click();
  await app.click('#copies-go');
  await pick(app, 'Remove');
  const s = await settled(app, 1);
  expect(s.chars[0].id).toBe('p_old2');
  expect(s.books.map((b) => b.id)).toEqual(['lb_p_old2']);
  await expect(app.locator('#copies-open')).toHaveCount(0);
});

/** Avery three times, as the fault left them, and chats: { id, personaId, … } put into the database; then the app starts again. */
async function threeAverys(app, chats, js = '') {
  await open(app);
  await browse(app, [{ name: 'avery.png', base64: b64() }]);
  await settled(app, 1);
  await app.evaluate((chats) => new Promise((r) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      for (const c of chats) t.objectStore('conversations').put({ createdAt: 1000, updatedAt: 1000, title: c.id, ...c });
      t.oncomplete = r;
    };
  }), chats);
  await change(app, `for (const id of ['p_old1', 'p_old2']) { const { imported, ...c } = JSON.parse(JSON.stringify(p)); s.personas.push({ ...c, id, lorebookId: 'lb_' + id }); s.lorebooks.push({ ...s.lorebooks[0], id: 'lb_' + id }); } ${js}`);
}
const chatsNow = (app) => app.evaluate(() => new Promise((r) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const t = q.result.transaction(['conversations', 'messages']);
    const [c, k, m] = [t.objectStore('conversations').getAll(), t.objectStore('messages').getAllKeys(), t.objectStore('messages').getAll()];
    t.oncomplete = () => r(Object.fromEntries(c.result.map((x) => [x.id, { who: x.personaId, group: x.group?.members, at: x.updatedAt, said: (x.messages || m.result[k.result.indexOf(x.id)] || []).map((y) => y.personaId || '') }])));
  };
}));
const talk = (id, who, o = {}) => ({ id, personaId: who, messages: [{ role: 'user', content: 'hello there', at: 1000 }, { role: 'assistant', content: 'The gulls are loud.', personaId: who, at: 1000 }], ...o });

test('a removed copy’s chats, memories and place in a group go to the one you keep; a locked chat goes too and is not told about', async ({ app }) => {
  await threeAverys(app, [talk('c1', 'p_old1'), talk('c2', 'p_old1'), talk('c3', 'p_old1', { locked: true }), talk('c4', 'p_old2'), talk('g1', 'general', { group: { members: ['general', 'p_old1'], mode: 'all', name: 'Crew' }, messages: [{ role: 'user', content: 'who is there?', at: 1000 }, { role: 'assistant', content: 'Me.', personaId: 'p_old1', at: 1000 }] }), talk('guest', 'general', { messages: [{ role: 'user', content: 'x', at: 1000 }, { role: 'assistant', guest: true, content: 'A guest.', personaId: 'p_old1', at: 1000 }] })], `s.memories = [{ id: 'm1', scope: 'p_old1', text: 'Likes tea.' }, { id: 'm2', scope: 'p_old2', text: 'Likes tea.' }, { id: 'm3', scope: 'p_old1', conv: 'c3', text: 'A secret.' }]; s.defaultRpPersonaId = 'p_old1';`);
  const first = (await stored(app)).chars[0].id;
  await personas(app);
  await app.click('#copies-open');
  const rows = app.locator('.copies-item');
  await expect(rows.nth(1)).toContainText('3 chats, 1 memory'); // c1, c2 and the group
  await expect(app.locator('#copies-sheet')).not.toContainText(/\d locked/);
  const tick = async (l) => { for (const [i, on] of l.entries()) await rows.nth(i).locator('input').setChecked(on); };
  await tick([false, true, false]);
  await app.click('#copies-go');
  await expect(app.locator('#choose-hint')).toHaveText('Avery: 3 chats and 1 memory move to the one you keep. This cannot be undone.'.replace(' and ', ', '));
  await app.screenshot({ path: 'test-results/move746.png' });
  await pick(app, 'Remove');
  const s = await settled(app, 2);
  expect(s.chars.map((p) => p.id)).toEqual([first, 'p_old2']);
  const c = await chatsNow(app);
  expect([c.c1.who, c.c3.who, c.c4.who, c.guest.who]).toEqual(['p_old2', 'p_old2', 'p_old2', 'general']); // (the one with a chat of its own, not the unused one)
  expect(c.g1.group).toEqual(['general', 'p_old2']);
  expect([c.c1.said, c.c3.said, c.g1.said, c.guest.said]).toEqual([['', 'p_old2'], ['', 'p_old2'], ['', 'p_old2'], ['', 'p_old2']]);
  expect(c.c1.at).toBe(1000); // the list keeps its order
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const after = await app.evaluate(() => new Promise((r) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => r(x.target.result)))));
  expect(after.memories.map((m) => [m.id, m.scope])).toEqual([['m2', 'p_old2'], ['m3', 'p_old2']]);
  expect(after.defaultRpPersonaId).toBe('p_old2');
});

test('all copies ticked: it says what then happens to the chats; an edited one: what is lost; a lorebook the kept one has not goes over', async ({ app }) => {
  await threeAverys(app, [talk('c1', 'p_old1')], `const [a, b, c] = s.personas.filter((x) => x.cardMode); b.voice = { id: 'v' }; delete a.lorebookId; delete c.lorebookId; s.lorebooks = s.lorebooks.filter((x) => x.id === 'lb_p_old1');`);
  await personas(app);
  await app.click('#copies-open');
  const rows = app.locator('.copies-item');
  for (const i of [0, 1, 2]) await rows.nth(i).locator('input').check();
  await app.click('#copies-go');
  await expect(app.locator('#choose-hint')).toHaveText('Avery has its own voice: that is lost. No Avery is left then: its chats go on with the default character, and its memories are deleted. This cannot be undone.');
  await pick(app, 'Cancel');
  await rows.nth(0).locator('input').uncheck();
  await app.click('#copies-go');
  await expect(app.locator('#choose-hint')).toHaveText('Avery: 1 chat and the lorebook move to the one you keep. Avery has its own voice: that is lost. This cannot be undone.');
  await pick(app, 'Remove');
  const s = await settled(app, 1);
  expect(s.chars[0].lorebookId).toBe('lb_p_old1');
  expect(s.books.map((b) => b.id)).toEqual(['lb_p_old1']);
  expect((await chatsNow(app)).c1.who).toBe(s.chars[0].id);
});

test('what is said with the copy while the chats are being saved goes over too', async ({ app }) => {
  await threeAverys(app, [talk('c1', 'p_old1'), talk('c2', 'p_old1'), talk('c3', 'p_old1')]);
  await personas(app);
  await app.click('#copies-open');
  for (const [i, on] of [false, true, false].entries()) await app.locator('.copies-item').nth(i).locator('input').setChecked(on);
  // while the first chat is being written, a scheduled task answers in it with the character it had, as a reply does
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    let done = false;
    IDBObjectStore.prototype.put = function (v, ...k) {
      const r = put.call(this, v, ...k);
      if (this.name === 'messages' && !done) (done = true), v.push({ role: 'assistant', content: 'A late word.', personaId: 'p_old1', at: 2000 });
      return r;
    };
  });
  await app.click('#copies-go');
  await pick(app, 'Remove');
  await settled(app, 2);
  const all = await chatsNow(app);
  expect(Object.values(all).flatMap((c) => [c.who, ...c.said])).not.toContain('p_old1');
  expect(Object.values(all).map((c) => c.said.length).sort()).toEqual([2, 2, 3]);
});

test('the chat on the screen: its draft stays and it goes on with the one you keep; a reply being written is waited for; settings that cannot be saved are not called removed', async ({ app }) => {
  await threeAverys(app, [talk('c1', 'p_old1', { group: { members: ['p_old1', 'p_old2'], mode: 'all', name: 'Crew' } }), talk('c2', 'p_old1')]);
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.click('.conv-item:has-text("c2")');
  await app.fill('#input', 'SLOWCODE please');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.fill('#input', 'half a thought');
  await personas(app);
  await app.click('#copies-open');
  const rows = app.locator('.copies-item');
  const go = async () => {
    for (const [i, on] of [false, true, false].entries()) await rows.nth(i).locator('input').setChecked(on);
    await app.click('#copies-go');
    await pick(app, 'Remove');
  };
  await go();
  await expect(app.locator('#toast')).toContainText('Nothing was removed: a reply is being written');
  expect((await stored(app)).names).toHaveLength(3);
  await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 30000 });
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    globalThis.__put = () => (IDBObjectStore.prototype.put = put);
    IDBObjectStore.prototype.put = function (v, ...k) {
      if (k[0] === 'settings') throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, v, ...k);
    };
  });
  await go();
  await expect(app.locator('#copies-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#toast')).not.toContainText('Removed');
  await app.evaluate(() => globalThis.__put());
  await close(app);
  await expect(app.locator('#input')).toHaveValue('half a thought');
  await app.click('#send-btn');
  await expect.poll(async () => (await chatsNow(app)).c2.said.length).toBe(6);
  const s = await stored(app); // the copy is still in the stored settings, so it is offered again at the next start; the chats are moved
  const c = await chatsNow(app);
  expect(c.c1.group.every((id) => s.chars.some((p) => p.id === id))).toBe(true);
  expect([c.c2.who, ...c.c2.said]).not.toContain('p_old1');
});

test('a chat that cannot be saved: no copy is removed, and it says so', async ({ app }) => {
  await threeAverys(app, [talk('c1', 'p_old1')]);
  await personas(app);
  await app.click('#copies-open');
  for (const [i, on] of [false, true, false].entries()) await app.locator('.copies-item').nth(i).locator('input').setChecked(on);
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) {
      if (['conversations', 'messages'].includes(this.name)) throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, a);
    };
  });
  await app.click('#copies-go');
  await pick(app, 'Remove');
  await expect(app.locator('#toast')).toContainText(/Nothing was removed|storage is full/); // (the store says why, a moment before or after)
  await expect(app.locator('.copies-item')).toHaveCount(3);
  expect((await stored(app)).names).toHaveLength(3);
});

test('one tap or two: a double tap and a file a minute late are one import; the same card tapped again 20 seconds later is asked about', async ({ app }) => {
  await open(app);
  const at = Date.now();
  const it = (id, came, tap, base64) => ({ id: `f-1-${id}-0-a.png`, at: at + came, tap: at + tap, name: 'a.png', base64 });
  // the first tap, its second file, a double tap, and a file of the first tap that took a minute
  expect(await browse(app, [it(1, 0, -400, b64()), it(2, 900, -400, b64({}, 'ccv3')), it(3, 1500, 800, b64()), it(4, 60000, -400, b64({}, 'chara', 1))])).toEqual(['Imported Avery ✓', 'Imported Avery ✓', 'Imported Avery ✓', 'You got Avery a moment ago – not imported again']);
  await settled(app, 1);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
  await close(app);
  expect(await browse(app, [it(5, 21000, 20000, b64()), it(6, 62000, 20000, b64({}, 'ccv3'))])).toEqual(Array(2).fill('You already have Avery – close this page to choose: open it, update it or keep both'));
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  await pick(app, 'Keep both');
  await settled(app, 2);
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/); // one question for the two files
});

test('a download that ends while a question waits is imported after the answer, not at the next start', async ({ app }) => {
  await edited(app);
  await app.addInitScript(([base64]) => (globalThis.__ocmCardInbox = { items: [{ id: 'f-900000-9-avery.png', at: 900000, name: 'avery.png', base64 }], gone: [], list: async () => globalThis.__ocmCardInbox.items.filter((x) => !globalThis.__ocmCardInbox.gone.includes(x.id)), read: async (id) => globalThis.__ocmCardInbox.items.find((x) => x.id === id).base64, done: async (id) => globalThis.__ocmCardInbox.gone.push(id) }), [b64({ scenario: 'New.' })]);
  await app.reload();
  await expect(app.locator('#choose-title')).toHaveText('You already have Avery');
  // another one comes, the screen closed over it
  await app.evaluate(async (base64) => {
    globalThis.__ocmChubBrowserTest = async () => (globalThis.__ocmCardInbox.items.push({ id: 'f-900001-10-bo.png', at: 900001, name: 'bo.png', base64 }), { items: [] });
    document.querySelector('#chub-browse').onclick();
    await new Promise((r) => setTimeout(r, 300));
  }, b64({ name: 'Bo' }));
  await app.click('#choose-sheet [data-close]');
  expect((await settled(app, 2)).names).toEqual(['Avery', 'Bo']);
});

test('⟳ on its page names the words of yours it would overwrite', async ({ app }) => {
  await edited(app);
  await change(app, `p.sourceUrl = 'https://chub.ai/characters/ana/avery-1'`);
  await app.route('https://avatars.charhub.io/**', (r) => r.fulfill({ contentType: 'image/png', body: png({ scenario: 'New.' }) }));
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.mouse.click(400, 300);
  await app.click('.persona-pick:has-text("Avery")');
  await expect(app.locator('.cv-reimport .hint')).toHaveText('Changed there: scenario, first message. It overwrites what you changed: first message');
});

test.describe(() => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('an assistant that replaces a character: its question names what of yours it would write over', async ({ app }) => {
    await edited(app);
    const card = data({ scenario: 'New.' });
    await app.click('#menu-btn');
    await app.click('.mode-tab[data-mode="chat"]');
    await app.mouse.click(400, 300);
    await app.fill('#input', 'DOCALLS ' + JSON.stringify([['save_character', { card, replace: 'Avery' }]]));
    await app.click('#send-btn');
    await expect(app.locator('#ask-sheet')).toContainText('This overwrites what was changed in it since it was imported: first message, 1 lorebook entry of your own.');
    await app.click('#ask-options .menu-item:has-text("Not now")');
    expect((await stored(app)).chars[0].card.first_mes).toBe('My own beginning.');
  });
});
