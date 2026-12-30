import { test, expect } from './helpers.js';

// Decision 720: what a locked chat opened through its menu still showed once it was shut again.
const phone = () => {
  globalThis.__ocmLock = {
    state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }),
    set: async (o) => o,
    ask: async () => ({ ok: true, why: '' }),
    chat: async () => {},
    addListener: async () => ({ remove() {} }),
  };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};
const talk = (w) => [{ role: 'user', content: `question ${w}`, at: 1 }, { role: 'assistant', content: `answer ${w}`, at: 2 }];
const away = (app) =>
  app.evaluate(() => {
    for (const x of [true, false]) {
      globalThis.__away = x;
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
test.beforeEach(async ({ app }) => {
  await app.addInitScript(phone);
  const task = (id, prompt) => ({ id, prompt, next: Date.now() + 36e5, created: 1 });
  await app.evaluate(
    (l) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          l.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = res;
        };
      }),
    [
      { id: 'a', title: 'The surprise party', locked: true, lockName: 'Mine', createdAt: 1, updatedAt: Date.now(), messages: talk('alpha'), schedules: [task('st_a', 'order the secret cake')] },
      { id: 'b', title: 'Beta', createdAt: 1, updatedAt: Date.now(), messages: talk('beta'), schedules: [task('st_b', 'water the plants')] },
    ],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});

test('⏰ Scheduled: the tasks of a locked chat go from the open sheet when the app was left; the others and a form stay', async ({ app }) => {
  await app.evaluate(() => document.querySelector('#open-sched').click());
  const sheet = app.locator('#sched-sheet');
  await expect(sheet).toContainText('water the plants');
  await expect(sheet).not.toContainText('secret cake');
  await sheet.getByText('Unlock to see them').click();
  await expect(sheet).toContainText('secret cake');
  await sheet.locator('.sched-row', { hasText: 'water the plants' }).locator('.sched-edit').click();
  await sheet.locator('.sched-f-prompt').fill('water the plants, half a litre');
  await away(app);
  await expect(sheet).not.toContainText('secret cake');
  await expect(sheet).not.toContainText('surprise party');
  await expect(sheet).toContainText('Mine');
  await expect(sheet.locator('.sched-f-prompt')).toHaveValue('water the plants, half a litre');
  await sheet.getByText('Unlock to see them').click();
  await expect(sheet).toContainText('secret cake');
});

test('Export chats: the list with a locked chat’s name does not stay after the app was left', async ({ app }) => {
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: 'Mine' }).locator('.conv-more').click();
  await expect(app.locator('#chat-menu')).toHaveClass(/open/);
  await app.evaluate(() => document.querySelector('#cm-export-many').click());
  await expect(app.locator('#many-list')).toContainText('The surprise party');
  await away(app);
  await expect(app.locator('#many-sheet.open')).toHaveCount(0);
});
