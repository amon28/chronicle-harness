// Idea watch-awake: Android's alarm wakes the page with the screen off. A watch looked without the background protection
// and without the lock that keeps the processor awake, and Android got the next times only 2 s later.
import { test, expect } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });
const poll = expect.configure({ timeout: 20000 }).poll; // the machine may be busy

/** The stand-in Android: what it was asked for, and when. */
const fake = () => {
  if (window !== window.top) return; // the mods' frame
  globalThis.__log = [];
  globalThis.__ocmAwakeEnd = 200;
  const log = (what, o) => globalThis.__log.push({ what, o, at: Date.now() });
  globalThis.__ocmKeepAlive = {
    start: async (o) => (log('start', o), { started: !globalThis.__refuse, ...(globalThis.__refuse ? { reason: 'refused: Android does not allow it while the app is in the background' } : {}) }),
    update: async (o) => (log('update', o), { updated: true }),
    stop: async () => log('stop'),
    awake: async (o) => (log(o.on ? 'awake' : 'asleep'), { held: o.on }),
    status: async () => ({ running: true, startedAt: 0, lastStop: '', lastStopAt: 0, notifications: true, batteryFree: true }),
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => ((globalThis.__tap = fn), { remove() {} }),
  };
  globalThis.__ocmScheduler = {
    plan: async (o) => (log('plan', o.items), { exact: true }),
    status: async () => ({ exact: true }),
    ack: async () => log('ack'),
    addListener: async (ev, fn) => ((globalThis.__wake = fn), { remove() {} }),
  };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => (globalThis.__away ? 'hidden' : 'visible'), configurable: true });
};
const log = (app) => app.evaluate(() => globalThis.__log);
const whats = async (app) => (await log(app)).map((x) => x.what);
const saved = (app) => app.evaluate(() => new Promise((res) => {
  const g = globalThis.__ocmChatReq('w1');
  g.onsuccess = () => res(g.result);
}));

/** A chat with watches that are due as soon as Android wakes the page; their pages answer when the test says so. */
async function open(app, { off = false, seen = null, tasks = 1, each = 1 } = {}) {
  const pages = [];
  await app.route('https://watched.example.com/**', (route) => pages.push((text) => route.fulfill({ contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: text })));
  await app.addInitScript(fake);
  if (off) await app.evaluate(() => localStorage.setItem('speed:watch-awake', '0'));
  const T = Date.now();
  const watch = (n) => ({ id: `st_${n}`, prompt: `tell me what is new on page ${n}`, next: T + 3600_000, every: 60, created: T, watch: { kind: 'page', url: `https://watched.example.com/${n}` }, ...(seen ? { seen } : {}) });
  const chats = Array.from({ length: tasks }, (_, i) => ({ id: `w${i + 1}`, title: `Watching ${i + 1}`, createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'hello', at: T }], schedules: Array.from({ length: each }, (_, k) => watch(i + 1 + k)) }));
  await app.evaluate((cs) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      for (const c of cs) tx.objectStore('conversations').put(c);
      tx.oncomplete = res;
    };
  }), chats);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await poll(() => whats(app)).toContain('plan'); // the first plan, 8 s after the start
  return pages;
}
/** An hour later, screen off (or on): the alarm. → when */
const alarm = (app, { hidden = true } = {}) =>
  app.evaluate((hidden) => {
    globalThis.__away = hidden;
    const real = Date.now;
    Date.now = () => real() + 3601_000;
    globalThis.__log.length = 0;
    const at = Date.now();
    globalThis.__wake({ due: [] });
    return at;
  }, hidden);

test('with the screen off: protection and lock are asked for before Android is answered, the next times go out at once, and both end with the look', async ({ app }) => {
  const pages = await open(app);
  const at = await alarm(app);
  await poll(() => whats(app)).toContain('ack');
  const first = await log(app);
  expect(first.map((x) => x.what)).toEqual(['start', 'awake', 'plan', 'ack']); // the alarm's own lock ends with the answer
  expect(first[0].o).toMatchObject({ title: 'Looking at what you watch', stop: true });
  expect(first[3].at - at).toBeLessThan(1900);
  expect(first[2].at - at).toBeLessThan(1900); // (2 s before)
  expect(first[2].o[0].at).toBeGreaterThan(at + 50 * 60_000);
  // a slow page: held until it is there
  await poll(() => pages.length).toBe(1);
  await app.waitForTimeout(3000);
  expect(await whats(app)).not.toContain('stop');
  await pages[0]('one two three');
  await poll(() => whats(app)).toEqual(['start', 'awake', 'plan', 'ack', 'stop', 'asleep']);
  await poll(async () => (await saved(app)).schedules[0].seen?.text).toContain('one two three');
});

test('two watches at once: held until the last one has looked', async ({ app }) => {
  const pages = await open(app, { tasks: 2 });
  await alarm(app);
  await poll(() => pages.length).toBe(2);
  await pages[0]('one');
  await app.waitForTimeout(700);
  expect((await whats(app)).filter((x) => x === 'start' || x === 'stop')).toEqual(['start']);
  await pages[1]('two');
  await poll(async () => (await whats(app)).filter((x) => x === 'start' || x === 'stop')).toEqual(['start', 'stop']);
});

test('two watches in one chat: one protection for both, and each has its own time', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__ocmAfterReplyMax = 4000)); // (3 minutes)
  const pages = await open(app, { each: 2 });
  await alarm(app);
  for (const n of [0, 1]) {
    await poll(() => pages.length).toBe(n + 1);
    await app.waitForTimeout(2500);
    expect((await whats(app)).filter((x) => x === 'start' || x === 'stop')).toEqual(['start']);
    await pages[n]('one two three');
  }
  await poll(async () => (await whats(app)).filter((x) => x === 'start' || x === 'stop')).toEqual(['start', 'stop']);
  await poll(async () => (await saved(app)).schedules.map((t) => !!t.seen)).toEqual([true, true]);
});

test('Stop on its notification ends the look: no reply, and the change is found the next time', async ({ app }) => {
  const pages = await open(app, { seen: { sig: 'old', text: 'old words' }, each: 2 });
  await alarm(app);
  await poll(() => pages.length).toBe(1);
  await app.evaluate(() => globalThis.__tap({ kind: 'work', action: 'stop', id: '', text: '' }));
  await poll(async () => (await saved(app)).schedules[0].history?.at(-1)?.result).toContain('stopped');
  await pages[0]('new words');
  await app.waitForTimeout(2500);
  const c = await saved(app);
  expect(c.messages).toHaveLength(2);
  expect(c.schedules.map((t) => t.seen.sig)).toEqual(['old', 'old']);
  expect(pages).toHaveLength(1); // nor the one after it
  expect((await whats(app)).filter((x) => x === 'start')).toHaveLength(1);
});

test('nothing planned any more is said to Android too: a paused watch does not wake the phone', async ({ app }) => {
  await open(app);
  const plans = async () => (await log(app)).filter((x) => x.what === 'plan').map((x) => x.o.length);
  expect((await plans()).at(-1)).toBe(1);
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Watching 1")');
  await app.click('#sched-btn');
  await app.locator('#sched-list .sched-row').first().locator('button:has-text("Pause")').click();
  await poll(async () => (await plans()).at(-1)).toBe(0);
});

test('a start with nothing planned says so once, and not before the chats are read', async ({ app }) => {
  await app.addInitScript(fake);
  // put away the moment it starts: what Android has planned must not go because no chat is there yet
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const add = globalThis.__ocmScheduler.addListener;
    globalThis.__ocmScheduler.addListener = (...a) => {
      queueMicrotask(() => {
        globalThis.__away = true;
        document.dispatchEvent(new Event('visibilitychange'));
        globalThis.__early = { ready: !!document.body.dataset.ready, log: globalThis.__log.map((x) => x.what) };
        globalThis.__away = false;
      });
      return add(...a);
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect(await app.evaluate(() => globalThis.__early)).toEqual({ ready: false, log: [] });
  await poll(async () => (await log(app)).filter((x) => x.what === 'plan').map((x) => x.o)).toEqual([[]]);
  for (const on of [true, false, true])
    await app.evaluate((v) => {
      globalThis.__away = v;
      document.dispatchEvent(new Event('visibilitychange'));
    }, on);
  expect((await whats(app)).filter((x) => x === 'plan')).toHaveLength(1);
});

test('a look that hangs lets the phone sleep again', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__ocmAfterReplyMax = 1500)); // (3 minutes)
  const pages = await open(app);
  await alarm(app);
  await poll(() => whats(app)).toEqual(['start', 'awake', 'plan', 'ack', 'stop', 'asleep']);
  expect(pages).toHaveLength(1); // never answered
  await pages[0]('late words');
  await poll(async () => (await saved(app)).schedules[0].seen?.text).toContain('late words');
  expect((await whats(app)).filter((x) => x === 'stop')).toHaveLength(1); // not twice
});

test('something changed: the protection goes on into the reply, and the reply asks again where Android refused', async ({ app }) => {
  const pages = await open(app, { seen: { sig: 'old', text: 'old words' } });
  await app.evaluate(() => (globalThis.__refuse = true));
  await alarm(app);
  await poll(() => pages.length).toBe(1);
  await pages[0]('new words');
  await poll(async () => (await saved(app)).messages.length).toBeGreaterThan(2);
  await poll(async () => (await whats(app)).at(-1)).toBe('asleep');
  expect((await whats(app)).filter((x) => x === 'start')).toHaveLength(2);
});

test('something changed: one protection for the look and its reply', async ({ app }) => {
  const pages = await open(app, { seen: { sig: 'old', text: 'old words' } });
  await alarm(app);
  await poll(() => pages.length).toBe(1);
  await pages[0]('new words');
  await poll(async () => (await whats(app)).filter((x) => x === 'stop').length).toBe(1);
  expect((await whats(app)).filter((x) => x === 'start')).toHaveLength(1);
  expect((await saved(app)).messages.length).toBeGreaterThan(2);
});

test('with the app on screen a watch asks for nothing', async ({ app }) => {
  const pages = await open(app);
  await alarm(app, { hidden: false });
  await poll(() => pages.length).toBe(1);
  await pages[0]('one two three');
  await poll(async () => (await saved(app)).schedules[0].seen?.text).toContain('one two three');
  expect(await whats(app)).toEqual(['plan', 'ack']);
});

test('switched off, all is as before', async ({ app }) => {
  const pages = await open(app, { off: true });
  const at = await alarm(app);
  await poll(() => pages.length).toBe(1);
  await poll(() => whats(app), { timeout: 5000 }).toEqual(['ack', 'plan']);
  expect((await log(app))[1].at - at).toBeGreaterThan(1900);
  await pages[0]('one two three');
  await poll(async () => (await saved(app)).schedules[0].seen?.text).toContain('one two three');
  expect(await whats(app)).toEqual(['ack', 'plan']);
});
