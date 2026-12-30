import { test, expect } from './helpers.js';

// decision 700: a tapped "reply ready" notification opens the chat at the start of the new reply.
const START = Date.now() - 1e6;
const chat = (id, n, last = 40) => ({
  id, title: `Chat ${id}`, createdAt: START, updatedAt: START, personaId: 'general',
  messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', at: START + i, content: `${id} message ${i}. ` + 'Some words that wrap over a few lines on a phone screen. '.repeat(i === n - 1 ? last : 6) })),
});
async function seed(app, ...chats) {
  await app.evaluate((list) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const t = r.result.transaction('conversations', 'readwrite');
      list.forEach((c) => t.objectStore('conversations').put(c));
      t.oncomplete = res;
    };
  }), chats);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const place = (app) => app.evaluate(() => {
  const m = document.getElementById('messages');
  const top = m.getBoundingClientRect().top;
  const n = [...m.querySelectorAll(':scope > .msg[data-mi]')].find((x) => x.getBoundingClientRect().bottom > top + 8);
  return { chat: n?.textContent.includes('b message') ? 'b' : 'a', at: Number(n?.dataset.mi), off: Math.abs(Math.round((n?.getBoundingClientRect().top ?? 0) - top)) };
});
const tap = async (app, url) => {
  await app.evaluate((u) => globalThis.__ocmDeepLink(u), url);
  await app.waitForTimeout(900);
};
const reply = (id, i) => `chronicle://open?conv=${id}&reply=${START + i}`;

test('the chat opens at the start of the new reply, from another chat and when it is open already', async ({ app }) => {
  await seed(app, chat('a', 6), chat('b', 40));
  await tap(app, 'chronicle://open?conv=a');
  await tap(app, reply('b', 39));
  expect(await place(app)).toMatchObject({ chat: 'b', at: 39 });
  expect((await place(app)).off).toBeLessThan(24);
  // open already, at its end
  await app.evaluate(() => { const m = document.getElementById('messages'); m.scrollTop = m.scrollHeight; });
  await app.waitForTimeout(400);
  expect((await place(app)).off).toBeGreaterThan(100);
  await tap(app, reply('b', 39));
  expect(await place(app)).toMatchObject({ at: 39 });
  expect((await place(app)).off).toBeLessThan(24);
  // and it stays there
  await app.waitForTimeout(1200);
  expect((await place(app)).off).toBeLessThan(24);
});

test('a kept reading place gives way to the reply; other notifications keep it', async ({ app }) => {
  await seed(app, chat('a', 6), chat('b', 40));
  await tap(app, 'chronicle://open?conv=b');
  await app.evaluate(() => { document.querySelector('#messages > .msg[data-mi="34"]').scrollIntoView({ block: 'start' }); });
  await app.waitForTimeout(500);
  await tap(app, 'chronicle://open?conv=a');
  await tap(app, 'chronicle://open?conv=b');
  expect((await place(app)).at).toBe(34);
  await tap(app, 'chronicle://open?conv=a');
  await tap(app, reply('b', 39));
  expect((await place(app)).at).toBe(39);
  // a reply that is gone (tried again): the newest one
  await tap(app, 'chronicle://open?conv=a');
  await tap(app, 'chronicle://open?conv=b&reply=12345');
  expect((await place(app)).at).toBe(39);
});

test('the link comes with the notification, over open sheets too', async ({ app }) => {
  await seed(app, chat('b', 12));
  await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://open?conv=b'));
  await app.waitForTimeout(500);
  await app.click('#menu-btn');
  await tap(app, reply('b', 11));
  expect(await app.evaluate(() => document.body.classList.contains('drawer-open'))).toBe(false);
  expect((await place(app)).at).toBe(11);
});
