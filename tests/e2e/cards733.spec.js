// Decision 733: the daily flashcards reminder, once a date: shown by the app, or by Android while the app was closed.
import { test, expect } from './helpers.js';

const pad = (n) => String(n).padStart(2, '0');
const time = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const day = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const deck = { id: 'd1', name: 'Words', cards: [{ id: 'c1', q: 'one', a: 'uno', due: '2026-01-01' }] };
// three minutes ago: the app looks up to ten minutes back
const at = new Date(Date.now() - 3 * 60000);
const start = async (app) => {
  await app.addInitScript(() => (globalThis.__ocmKeepAlive = globalThis.__ocmKeepAlive || { notify: async () => {}, start: async () => {}, stop: async () => {}, addListener: async () => ({ remove() {} }) }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const kept = (app) => app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (x) => res(x.target.result)))));

test.describe('due now', () => {
  test.use({ appSettings: { decks: [deck], prefs: { cardsRemind: time(at) } } });
  test('shown once, and not again after a restart', async ({ app }) => {
    test.setTimeout(150000);
    await start(app);
    await expect(app.locator('#toast')).toContainText('1 card due today', { timeout: 45000 });
    await expect.poll(async () => (await kept(app)).cardsReminded).toEqual({ day: day(at), at: time(at) });
    expect((await kept(app)).cardsPlanned.day > day(at)).toBe(true); // the next one: tomorrow
    await start(app);
    await expect(app.locator('#toast')).not.toContainText('due today', { timeout: 1000 });
    await app.waitForTimeout(40000);
    await expect(app.locator('#toast')).not.toContainText('due today');
  });
});
