// Decision 720: the chat list and the user's data, gone through again.
import { test, expect, send, MOCK } from './helpers.js';

const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const saved = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
const seed = (app, list) =>
  app.evaluate(
    (l) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction(['conversations', 'messages'], 'readwrite');
          for (const { messages, ...c } of l) {
            t.objectStore('conversations').put({ createdAt: Date.now(), updatedAt: Date.now(), ...c, split: 1 });
            t.objectStore('messages').put(messages, c.id);
          }
          t.oncomplete = () => res();
        };
      }),
    list,
  );
const talk = (w) => [{ role: 'user', content: `question ${w}`, at: 1 }, { role: 'assistant', content: `answer ${w}`, at: 2 }];
const row = (app, t) => app.locator('.conv-item').filter({ has: app.locator('.conv-name', { hasText: new RegExp(`^${t}$`) }) }).first();
/** From now on the database ends every write that takes a chat away, as a full phone does. */
const full = (app, on = true) =>
  app.evaluate((x) => {
    const p = IDBObjectStore.prototype;
    p.__del ||= p.delete;
    p.__clear ||= p.clear;
    const abort = (fn) =>
      function (...a) {
        const r = fn.apply(this, a);
        if (this.name === 'conversations') this.transaction.abort();
        return r;
      };
    p.delete = x ? abort(p.__del) : p.__del;
    p.clear = x ? abort(p.__clear) : p.__clear;
  }, on);

test('a chat that could not be deleted is said, and what you write there afterwards is kept', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
  await ready(app);
  app.on('dialog', (d) => d.accept());
  await full(app);
  await app.click('#menu-btn');
  await row(app, 'Alpha').locator('.conv-more').click();
  await app.click('#cm-delete');
  await expect(app.locator('#toast')).toContainText(/could not|not deleted/i, { timeout: 5000 });
  await full(app, false);
  await row(app, 'Alpha').locator('.conv-title').click();
  await send(app, 'words after it');
  await expect.poll(async () => (await saved(app))[0]?.messages.map((m) => m.content)).toContain('words after it');
});

test('a chat that could not be deleted while it was writing: what the reply had said is kept', async ({ app }) => {
  await seed(app, [{ id: 'b', title: 'Beta', messages: talk('beta') }]);
  await ready(app);
  app.on('dialog', (d) => d.accept());
  await app.fill('#input', 'STEPSTHENSLOW go');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText(/\w{4}.*\w{4}/, { timeout: 15000 });
  await app.waitForTimeout(1500);
  await full(app);
  const del = async (t) => {
    await app.click('#menu-btn');
    await row(app, t).locator('.conv-more').click();
    await app.click('#cm-delete');
  };
  await del('STEPSTHENSLOW go');
  await expect(app.locator('#toast')).toContainText(/could not be deleted/, { timeout: 5000 });
  await app.waitForTimeout(500);
  const said = await app.locator('.msg.assistant .content, .msg.assistant .md, .msg.assistant').last().innerText();
  expect(said.length).toBeGreaterThan(10);
  await full(app, false);
  await app.evaluate(() => document.querySelector('#scrim').click());
  await del('Beta');
  await expect.poll(async () => (await saved(app)).map((c) => c.title + ':' + c.messages.at(-1).role + ':' + !!c.messages.at(-1).streaming)).toEqual(['STEPSTHENSLOW go:assistant:false']);
});

for (const then of ['another chat', 'a new chat'])
  test(`a long chat tapped right after the start, then ${then}: the last tap counts`, async ({ app }) => {
    await seed(app, [{ id: 'a', title: 'Alpha', updatedAt: 1000, messages: talk('alpha') }, { id: 'b', title: 'Beta', messages: talk('beta') }]);
    await app.addInitScript(() => {
      // the background has read the newest chat, and not come to the long one yet
      const idle = globalThis.requestIdleCallback;
      let n = 0;
      globalThis.requestIdleCallback = (fn, o) => (++n === 1 ? idle(fn, o) : 0);
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (k) {
        if (this.name === 'messages' && k === 'a') for (let i = 0; i < 12000; i++) get.call(this, 'x' + i); // a long chat takes a moment
        if (this.name === 'messages' && k === 'a') this.transaction.addEventListener('complete', () => (globalThis.__read = true));
        return get.call(this, k);
      };
    });
    await ready(app);
    await app.click('#menu-btn');
    await app.waitForTimeout(300);
    // both taps in the page itself: on a busy machine the read had ended before a second tap from outside came
    const early = await app.evaluate(async (b) => {
      const title = (t) => [...document.querySelectorAll('.conv-item')].find((x) => x.querySelector('.conv-name').textContent === t).querySelector('.conv-title');
      title('Alpha').click();
      await new Promise((r) => setTimeout(r, 20));
      (b ? title('Beta') : document.querySelector('#drawer-new')).click();
      return !!globalThis.__read;
    }, then === 'another chat');
    expect(early).toBe(false);
    await expect.poll(() => app.evaluate(() => !!globalThis.__read), { timeout: 15000 }).toBe(true);
    await app.waitForTimeout(500);
    await expect(app.locator('#messages')).not.toContainText('answer alpha');
    if (then === 'another chat') await expect(app.locator('#messages')).toContainText('answer beta');
  });

test('a chat file with a time nobody can read does not end the chat list', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  const f = { format: 'chronicle-chat', version: 1, chat: { title: 'Odd time', createdAt: 1e18, updatedAt: 1e18, messages: talk('odd').map((m) => ({ ...m, at: 1e18 })) } };
  await app.setInputFiles('#st-file', { name: 'odd.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) });
  await expect(app.locator('#messages')).toContainText('answer odd');
  await ready(app);
  await app.click('#menu-btn');
  await expect(row(app, 'Odd time')).toBeVisible();
});

test('a new chat that did not fit on the phone is still there after a look into another one', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
  await ready(app);
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    globalThis.__full = true;
    IDBObjectStore.prototype.put = function (...a) {
      const r = put.apply(this, a);
      if (globalThis.__full && this.name === 'conversations') this.transaction.abort();
      return r;
    };
  });
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await send(app, 'a new thought');
  await app.click('#menu-btn');
  await row(app, 'Alpha').locator('.conv-title').click();
  await expect(app.locator('#messages')).toContainText('answer alpha');
  await app.click('#menu-btn');
  await app.evaluate(() => (globalThis.__full = false));
  await row(app, 'a new thought').locator('.conv-title').click({ timeout: 4000 });
  await expect(app.locator('#messages')).toContainText('a new thought');
  // room was made by deleting another chat: it is saved now
  app.on('dialog', (d) => d.accept());
  await app.click('#menu-btn');
  await row(app, 'Alpha').locator('.conv-more').click();
  await app.click('#cm-delete');
  await expect.poll(async () => (await saved(app)).map((c) => `${c.title}:${c.messages.length}`)).toEqual(['a new thought:2']);
});

test('an export while the last reply is written again keeps its earlier version', async ({ app }) => {
  await send(app, 'hello');
  await app.evaluate(() => {
    globalThis.__out = [];
    const c = URL.createObjectURL;
    URL.createObjectURL = (b) => (globalThis.__out.push(b), c.call(URL, b));
  });
  await send(app, 'STEPSTHENTEXT again');
  const old = (await saved(app))[0].messages.at(-1).content;
  // written again, slowly
  await app.route('**/chat/completions', async (r) => { await new Promise((x) => setTimeout(x, 6000)); await r.continue().catch(() => {}); });
  await app.locator('.msg.assistant').last().locator('.msg-actions button[aria-label*="etry"], .msg-actions button[title*="etry"]').first().click();
  await app.waitForTimeout(800);
  await app.click('#chat-more-btn');
  await app.click('#cm-more').catch(() => {});
  await app.click('#cm-export');
  await app.click('#cm-export-json');
  await expect.poll(() => app.evaluate(() => globalThis.__out.length)).toBeGreaterThan(0);
  const j = JSON.parse(await app.evaluate(() => globalThis.__out.at(-1).text()));
  expect(j.chat.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  expect(j.chat.messages[3].content).toBe(old);
  // and so has a copy of the chat
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect.poll(async () => (await saved(app)).find((c) => / \(fork\)$/.test(c.title))?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
});

test.describe('a scheduled task in a chat that is being shortened', () => {
  test.use({ appSettings: { prefs: { compactAt: 0.8 }, compactAtModel: { 'glm-5.3': 2000 } } });
  test('the chat deleted meanwhile: no reply is asked for', async ({ app, request }) => {
    const long = Array.from({ length: 16 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `SLOWSUM ${i} ` + 'many words '.repeat(300), at: i + 1 }));
    await seed(app, [{ id: 'a', title: 'Alpha', messages: long, schedules: [{ id: 'st_1', prompt: 'check the oven', next: Date.now() - 1000, created: 1 }] }, { id: 'b', title: 'Beta', messages: talk('beta') }]);
    await ready(app);
    app.on('dialog', (d) => d.accept());
    await expect.poll(async () => (await (await request.get(MOCK + '/__requests')).json()).length, { timeout: 15000 }).toBeGreaterThan(0);
    await app.click('#menu-btn');
    await row(app, 'Alpha').locator('.conv-more').click();
    await app.click('#cm-delete');
    await app.waitForTimeout(5000);
    const all = await (await request.get(MOCK + '/__requests')).json();
    expect(all.filter((r) => /check the oven/.test(JSON.stringify(r.messages?.at(-1) || '')) && !/summar/i.test(JSON.stringify(r.messages[0]))).length).toBe(0);
    expect((await saved(app)).map((c) => c.id)).toEqual(['b']);
  });
});

test('a share that starts the app keeps its words', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
  await app.addInitScript(() => {
    const t = setInterval(() => {
      if (!globalThis.__ocmOnShare) return;
      clearInterval(t);
      globalThis.__ocmOnShare({ text: 'shared words of mine', files: [] });
      const go = setInterval(() => {
        const b = [...document.querySelectorAll('#share-actions .menu-item')].find((x) => /Just open/.test(x.textContent));
        if (b && document.querySelector('#share-sheet.open')) clearInterval(go), b.click();
      }, 1);
    }, 1);
  });
  await ready(app);
  await app.waitForTimeout(1500);
  await expect(app.locator('#input')).toHaveValue(/shared words of mine/);
});

test('pictures shared together with a video are taken, and the video is named', async ({ app }) => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await app.evaluate((b) => globalThis.__ocmOnShare({ files: [{ name: 'one.png', mime: 'image/png', base64: b }, { name: 'clip.mp4', mime: 'video/mp4', uri: 'content://x/1' }, { name: 'two.png', mime: 'image/png', base64: b }] }), png);
  await expect(app.locator('#share-sheet')).toHaveClass(/open/);
  await expect(app.locator('#share-preview')).toContainText('one.png');
  await expect(app.locator('#share-preview')).toContainText('two.png');
  await expect(app.locator('#share-preview')).toContainText('clip.mp4');
});

test('Delete all chats on a full phone: it is said, and the chats go on being saved', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
  await ready(app);
  app.on('dialog', (d) => d.accept());
  await full(app);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#clear-all');
  await expect(app.locator('#toast')).toContainText(/could not be deleted/, { timeout: 5000 });
  await full(app, false);
  await app.locator('#settings-sheet [data-close]').first().click();
  await app.click('#menu-btn');
  await row(app, 'Alpha').locator('.conv-title').click();
  await send(app, 'words after it');
  await expect.poll(async () => (await saved(app))[0]?.messages.map((m) => m.content)).toContain('words after it');
});
