import { test, expect } from './helpers.js';

// Decision 738: Chromium throws the whole chat database away, undamaged, when the app is killed while two writing transactions
// are open that share no store. So any two of them must have a store in common: then the second begins when the first has ended.
// (The kill itself: research/bench/lost-db/killstore.mjs.)
test.use({ appSettings: { prefs: { tools: true } } });
test('no two writes to the chat database can be open side by side', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const real = IDBDatabase.prototype.transaction, open = new Set();
    globalThis.__apart = new Set(); // pairs of writes that shared nothing
    globalThis.__wrote = new Set();
    IDBDatabase.prototype.transaction = function (names, mode, ...more) {
      const t = real.call(this, names, mode, ...more);
      if (this.name !== 'chronicle' || mode !== 'readwrite') return t;
      const mine = [...t.objectStoreNames];
      mine.forEach((n) => globalThis.__wrote.add(n));
      for (const o of open) if (!o.some((n) => mine.includes(n))) globalThis.__apart.add(`${o} | ${mine}`);
      open.add(mine);
      for (const e of ['complete', 'abort']) t.addEventListener(e, () => open.delete(mine));
      return t;
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  for (let k = 0; k < 3; k++) {
    await app.fill('#input', `DOCALLS ${JSON.stringify([1, 2, 3].map((i) => ['write_file', { path: `n${k}${i}.txt`, content: 'one\ntwo\n'.repeat(500) }]))}`);
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant .msg-actions')).toHaveCount(k + 1, { timeout: 20000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  }
  await expect.poll(() => app.evaluate(() => [...globalThis.__wrote].sort()), { message: 'the chat, its messages, its files and the settings are all written', timeout: 20000 }).toEqual(expect.arrayContaining(['conversations', 'kv', 'messages', 'workspaces', 'wsfiles']));
  await app.waitForTimeout(500);
  const apart = await app.evaluate(() => [...globalThis.__apart]);
  expect(apart).toEqual([]);
});
