// Decision 745: what you type on a notification is forgotten by Android only when it is in the chat, and is sent once.
import { test, expect } from './helpers.js';

const T = Date.now();
const put = (app, conv) =>
  app.evaluate((c) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction(['conversations', 'kv'], 'readwrite');
      tx.objectStore('conversations').put(c);
      tx.oncomplete = () => (r.result.close(), res());
    };
  }), conv);
const saved = (app, id) => app.evaluate((x) => new Promise((res) => (globalThis.__ocmChatReq(x).onsuccess = (e) => res(e.target.result))), id);
const typed = async (app, id) => (await saved(app, id)).messages.filter((m) => m.content === 'my typed answer').length;
/** Android's side, as NotifAnswers.java: what waits stays (here in sessionStorage) until the page has kept it. */
const android = (a) => {
  if (window !== window.top) return;
  const get = () => JSON.parse(sessionStorage.getItem('waits') || 'null') || [a];
  globalThis.__ocmKeepAlive = {
    start: async () => {}, stop: async () => {}, update: async () => {}, awake: async () => ({}), clear: async () => {}, notify: async () => {},
    requestPermission: async () => ({ granted: true }),
    pendingActions: async () => ({ actions: get() }),
    actionKept: async ({ at }) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => {
        const t = q.result.transaction(['messages', 'kv']), m = t.objectStore('messages').getAll(), u = t.objectStore('kv').get('unsent');
        t.oncomplete = () => (globalThis.__there = JSON.stringify([m.result, u.result]).includes('my typed answer'));
      };
      if (!globalThis.__deaf) sessionStorage.setItem('waits', JSON.stringify(get().filter((x) => x.at !== at)));
    },
    addListener: async (_n, fn) => (setTimeout(() => fn(a), 2000), { remove() {} }), // told of it as well
  };
};
const again = async (app) => (await app.reload(), await app.waitForSelector('body[data-ready="1"]'));

for (const open of [false, true])
  test(`it is on the disk before the phone forgets it, and sent once (${open ? 'the chat on screen' : 'another chat'})`, async ({ app }) => {
    test.setTimeout(60000);
    await put(app, { id: 'n5', title: 'A project', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'hello', at: T }] });
    await app.addInitScript(android, { kind: 'reply', id: 'n5', text: 'my typed answer', at: T + 5 });
    await app.addInitScript(() => window === window.top && (globalThis.__deaf = !sessionStorage.getItem('second'))); // closed before the phone was told
    await again(app);
    if (open) {
      await app.click('#menu-btn');
      await app.locator('.conv-item', { hasText: 'A project' }).first().click();
    }
    await expect.poll(() => typed(app, 'n5'), { timeout: 10000 }).toBe(1);
    await expect.poll(() => app.evaluate(() => globalThis.__there), { timeout: 5000 }).toBe(true);
    await app.waitForTimeout(1500);
    await app.evaluate(() => sessionStorage.setItem('second', '1'));
    await again(app); // it comes again
    await expect.poll(() => app.evaluate(() => sessionStorage.getItem('waits')), { timeout: 10000 }).toBe('[]');
    await app.waitForTimeout(1000);
    expect(await typed(app, 'n5')).toBe(1);
    await expect(app.locator('#input')).toHaveValue('');
  });
