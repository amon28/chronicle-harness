// Decision 733: the phone's time zone changes while the app is open: a daily task stays at its time of day.
import { test, expect } from './helpers.js';

const poll = expect.configure({ timeout: 45000 }).poll; // the app looks at the time every half minute
const saved = (app, id) => app.evaluate((id) => new Promise((res) => (globalThis.__ocmChatReq(id).onsuccess = (e) => res(e.target.result))), id);

test('a daily 08:00, already done today: at 08:00 there tomorrow, on the list, for Android and saved; one of two hours keeps its moment', async ({ app }) => {
  test.setTimeout(120000);
  await app.addInitScript(() => {
    globalThis.__plans = [];
    globalThis.__ocmScheduler = { plan: async (o) => (globalThis.__plans.push(o.items), { exact: true }), status: async () => ({ exact: true }), ack: async () => {}, addListener: async () => ({ remove() {} }) };
  });
  // (not test.use({ timezoneId }): Playwright's own session holds that one, and no other may change it)
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Manila' });
  const at = await app.evaluate(() => new Promise((res) => {
    const T = Date.now();
    const d = new Date(T + 864e5);
    d.setHours(8, 0, 0, 0);
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      const task = (id, every) => ({ id, prompt: `the ${id} one`, next: d.getTime(), every, created: T });
      tx.objectStore('conversations').put({ id: 'z1', title: 'Travels', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'hello', at: T }], schedules: [task('daily', 1440), task('often', 120)] });
      tx.oncomplete = () => res(d.getTime());
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const plan = () => app.evaluate(() => (globalThis.__plans.at(-1) || []).map((x) => [x.at, x.wall]));
  const day = new Date(at + 8 * 36e5).toISOString().slice(0, 10);
  await poll(plan).toEqual([[at, `${day}T08:00:00`], [at, undefined]]);

  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Kolkata' }); // 2 hours and a half behind: no summer time in either
  await poll(plan).toEqual([[at, undefined], [at + 2.5 * 36e5, `${day}T08:00:00`]]);
  const c = await saved(app, 'z1');
  expect(c.schedules.map((t) => t.next - at)).toEqual([2.5 * 36e5, 0]);
  expect(c.messages.map((m) => m.content)).toEqual(['hi', 'hello']); // nothing ran, and its messages are there
  await app.evaluate(() => document.getElementById('open-sched').click());
  await expect(app.locator('#sched-list .sched-row', { hasText: 'the daily one' })).toContainText(/0?8:00/);
});
