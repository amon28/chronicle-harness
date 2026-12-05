import { test, expect } from './helpers.js';

// The ongoing notification (decision 283): it names the chat that is running, opens that chat, and its Stop stops the
// reply and the background protection. A stand-in KeepAlive records what Android would be asked to show.
const fake = () => {
  globalThis.__ka = [];
  let listener = null;
  globalThis.__ocmKeepAlive = {
    start: async (o) => (globalThis.__ka.push(['start', o]), { started: true }),
    update: async (o) => (globalThis.__ka.push(['update', o]), { updated: true }),
    stop: async () => globalThis.__ka.push(['stop']),
    status: async () => ({ running: true, startedAt: Date.now(), lastStop: '', lastStopAt: 0, notifications: true, batteryFree: true }),
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => ((listener = fn), { remove() {} }),
  };
  globalThis.__tap = (a) => listener?.(a);
};

test.use({ appSettings: { prefs: { tools: true } } });

test('the ongoing notification names the running chat, opens it, and its Stop stops the reply', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'STEPSTHENSLOW please');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__ka.find((c) => c[0] === 'start')?.[1]), { timeout: 10000 }).toBeTruthy();
  const start = await app.evaluate(() => globalThis.__ka.find((c) => c[0] === 'start')[1]);
  expect(start.text).toMatch(/ is writing…$/);
  expect(start.title).not.toMatch(/Claude Code is connected|Keeps going/);
  expect(start.uri).toMatch(/^chronicle:\/\/open\?conv=.+/);
  expect(start.stop).toBe(true);
  await expect(app.locator('body')).toHaveClass(/streaming/);
  // Stop on the notification: the reply stops as with the Stop button, and the service with it – not started again
  await app.evaluate(() => globalThis.__tap({ kind: 'work', action: 'stop', id: '', text: '' }));
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 5000 });
  await expect.poll(() => app.evaluate(() => globalThis.__ka.some((c) => c[0] === 'stop'))).toBe(true);
  await app.waitForTimeout(1800);
  const after = await app.evaluate(() => globalThis.__ka.slice(globalThis.__ka.findIndex((c) => c[0] === 'stop') + 1).map((c) => c[0]));
  expect(after).not.toContain('start');
  // a new message is protected again, and named again
  await app.fill('#input', 'hello again');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__ka.filter((c) => c[0] === 'start').length), { timeout: 10000 }).toBe(2);
});
