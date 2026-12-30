import { test, expect, closeSheets } from './helpers.js';

// After an edit or a retry the later messages are kept with the old version ("swipe ‹ to bring them back"). The daily
// clean-up of pictures did not look at them there: their pictures were deleted within a day, and a retry dropped the
// ones shown under the reply at once. Here: the app's own buttons, and a next day.

const ORPHAN = 'pic:' + 'f'.repeat(32) + '.jpg'; // nobody's, and the last the clean-up comes to: gone = it is through
const seed = () =>
  new Promise((res) => {
    const pic = (n) => {
      const c = document.createElement('canvas');
      c.width = c.height = 96;
      const g = c.getContext('2d');
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `hsl(${(i * 47 + n * 90) % 360},70%,${30 + (i % 40)}%)`;
        g.fillRect((i * 13) % 96, (i * 29) % 96, 7, 7);
      }
      return c.toDataURL('image/jpeg', 0.95);
    };
    const t = Date.now() - 1000;
    const shown = (n) => ({ role: 'assistant', content: `answer ${n}`, at: t, shownImages: [{ shown: [{ url: pic(n), name: `p${n}.png`, path: '' }] }] });
    const made = (n) => ({ role: 'assistant', content: `answer ${n}`, at: t, rounds: [{ content: '', calls: [{ id: 'c1', name: 'make_image', arguments: '{}', status: 'done', result: 'ok', display: { shown: [{ url: pic(n), name: `p${n}.png`, path: '' }] } }] }] });
    const user = (content) => ({ role: 'user', content, at: t });
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put({ id: 'op1', title: 'Pictures', createdAt: t, updatedAt: t, personaId: 'general', messages: [user('one'), shown(1), user('two'), made(2), user('three'), shown(3)] });
      tx.oncomplete = () => res();
    };
  });
const stored = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const k = r.result.transaction('kv').objectStore('kv').getAllKeys(IDBKeyRange.bound('pic:', 'pic:\uffff'));
          k.onsuccess = () => res(k.result.length);
        };
      }),
  );
const start = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const openChat = async (app) => {
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Pictures")');
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
};
/** The app started a day later: the clean-up has run. → pictures still stored */
const nextDay = async (app) => {
  await app.evaluate(
    (key) =>
      new Promise((res) => {
        localStorage.setItem('ocm.picSweep', String(Date.now() - 25 * 3600e3));
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('kv', 'readwrite');
          t.objectStore('kv').put(new Blob(['x']), key);
          t.oncomplete = res;
        };
      }),
    ORPHAN,
  );
  await start(app);
  await expect
    .poll(() => app.evaluate((key) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').count(key); q.onsuccess = () => res(q.result); }; }), ORPHAN), { timeout: 20000 })
    .toBe(0);
  return stored(app);
};
/** What is on screen: frames, and how many of them have their picture. */
const frames = async (app) => {
  const imgs = app.locator('.shown-images img');
  await expect.poll(() => imgs.evaluateAll((l) => l.filter((i) => !i.classList.contains('pic-gone') && !i.getAttribute('src')).length)).toBe(0); // each read, or found gone
  return imgs.evaluateAll((l) => ({ frames: l.length, empty: l.filter((i) => i.classList.contains('pic-gone')).length }));
};
const saved = (app, first) => expect.poll(() => app.evaluate(() => new Promise((res) => { const q = globalThis.__ocmChatReq('op1'); q.onsuccess = () => res(JSON.stringify(q.result?.messages?.map((m) => [m.vIndex ?? m.altIndex ?? 0, !!m.streaming]))); }))).toBe(JSON.stringify(first));
const idle = (app, n) => app.waitForFunction((n) => !document.body.classList.contains('streaming') && document.querySelectorAll('#messages > .msg').length === n && document.querySelector('.msg.assistant:last-child .msg-actions'), n);
const swipe = async (app, who, way, n) => {
  // (ignored while the reply is still being wrapped up: until it takes)
  await expect(async () => {
    if ((await app.locator('#messages > .msg').count()) !== n) await app.locator(`.msg.${who}`).first().locator('.pager-btn').nth(way).click();
    await expect(app.locator('#messages > .msg')).toHaveCount(n, { timeout: 1500 });
  }).toPass({ timeout: 15000 });
};
const begin = async (app) => {
  await app.evaluate(seed);
  await start(app);
  await openChat(app);
  await expect.poll(() => stored(app), { timeout: 15000 }).toBe(3); // moved out of the chat
};

test('an edited message: the pictures of what it put aside are there the next day, after swipes, and after a backup and Restore', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await begin(app);
  await app.locator('.msg.user').first().locator('button[aria-label="Edit"]').click();
  await app.fill('#input', 'one, but better');
  await app.click('#send-btn');
  await idle(app, 2);
  await saved(app, [[1, false], [0, false]]);
  const day = await nextDay(app);
  await openChat(app);
  await swipe(app, 'user', 0, 6);
  const after = await frames(app);
  console.log(`COUNT edit: stored 3, next day ${day}, frames ${after.frames}, empty ${after.empty}`);
  expect.soft(day).toBe(3);
  expect.soft(after).toEqual({ frames: 3, empty: 0 });
  for (let i = 0; i < 3; i++) {
    await swipe(app, 'user', 1, 2);
    await swipe(app, 'user', 0, 6);
  }
  await swipe(app, 'user', 1, 2); // left on the new version: the pictures are all in the old one
  await saved(app, [[1, false], [0, false]]);
  expect.soft(await nextDay(app)).toBe(3);

  // backed up, the chat deleted: the next day nothing is left of it
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  const [download] = await Promise.all([app.waitForEvent('download'), app.click('#backup-export')]);
  const zip = (await import('node:fs')).readFileSync(await download.path());
  await closeSheets(app);
  await start(app);
  await app.click('#menu-btn');
  await app.locator('.conv-item:has-text("Pictures") .conv-more').click();
  await app.click('#cm-delete');
  await expect(app.locator('.conv-item:has-text("Pictures")')).toHaveCount(0);
  const gone = await nextDay(app);
  console.log(`COUNT edit: chat deleted, next day ${gone}`);
  expect.soft(gone).toBe(0);

  // …and Restore brings it back with them
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.setInputFiles('#backup-file', { name: 'chronicle.zip', mimeType: 'application/zip', buffer: zip });
  await expect(app.locator('#restore-replace')).toBeVisible();
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-replace')]);
  await app.waitForSelector('body[data-ready="1"]', { timeout: 20000 });
  const back = await nextDay(app);
  await openChat(app);
  await swipe(app, 'user', 0, 6);
  const shown = await frames(app);
  console.log(`COUNT edit: restored, next day ${back}, frames ${shown.frames}, empty ${shown.empty}`);
  expect.soft(back).toBe(3);
  expect.soft(shown).toEqual({ frames: 3, empty: 0 });
});

test('a retried reply: its own picture and the later ones are there the next day, and not under the new version', async ({ app }) => {
  await begin(app);
  await app.locator('.msg.assistant').first().locator('.act-more').click();
  await app.click('#mm-retry');
  await idle(app, 2);
  await expect(app.locator('.msg.assistant').first().locator('.pager-num')).toHaveText('2/2');
  await saved(app, [[0, false], [1, false]]);
  // a branch inside the branch: back, the last reply retried too, and forward again
  await swipe(app, 'assistant', 0, 6);
  await app.locator('.msg.assistant').last().locator('button[aria-label="Retry"]').click();
  await idle(app, 6);
  await expect(app.locator('.msg.assistant').last().locator('.pager-num')).toHaveText('2/2');
  await swipe(app, 'assistant', 1, 2);
  expect.soft((await frames(app)).frames).toBe(0);
  await saved(app, [[0, false], [1, false]]);
  const day = await nextDay(app);
  await openChat(app);
  await swipe(app, 'assistant', 0, 6);
  await app.locator('.msg.assistant').last().locator('.pager-btn').first().click();
  await expect(app.locator('.msg.assistant').last()).toContainText('answer 3');
  const after = await frames(app);
  console.log(`COUNT retry: stored 3, next day ${day}, frames ${after.frames} of 3, empty ${after.empty}`);
  expect.soft(day).toBe(3);
  expect.soft(after).toEqual({ frames: 3, empty: 0 });
});
