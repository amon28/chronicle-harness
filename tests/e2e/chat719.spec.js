// Decision 719: the chat screen gone through again.
import { test, expect } from './helpers.js';

const START = Date.now() - 1e6;
const WORDS = 'Some words that wrap over a few lines on a phone screen. ';
const more = (loc) => loc.getByRole('button', { name: 'More' }).click();
/** A chat of these messages (texts, or whole messages), yours first, opened. */
async function openChat(app, list, extra = {}) {
  const messages = list.map((m, i) => ({ role: i % 2 ? 'assistant' : 'user', at: START + i, ...(typeof m === 'string' ? { content: m } : m) }));
  await app.evaluate(
    (c) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put(c);
          t.oncomplete = res;
        };
      }),
    { id: 'c719', title: 'Chat 719', createdAt: START, updatedAt: START, personaId: 'general', messages, ...extra },
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Chat 719")');
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(app.locator('#messages > .msg').last()).toBeAttached();
  await app.waitForTimeout(600);
}
const long = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? `Reply ${i}. ${WORDS.repeat(8)}` : `Question ${i}?`));
/** Message i in the middle of the screen, as a person scrolls there. */
const goTo = (app, i) =>
  app.evaluate(async (i) => {
    const m = document.getElementById('messages');
    m.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    for (let k = 0; k < 4; k++) {
      m.querySelector(`:scope > .msg[data-mi="${i}"]`).scrollIntoView({ block: 'center' });
      await new Promise((r) => setTimeout(r, 150));
    }
  }, i);
const topOf = (app, i) => app.evaluate((i) => Math.round(document.querySelector(`#messages > .msg[data-mi="${i}"]`)?.getBoundingClientRect().top ?? 1e6), i);
/** A finger drawn sideways over it, through the browser's own handling of touch (a box that scrolls takes it). */
async function swipe(app, loc, dx) {
  const b = await loc.boundingBox();
  const y = b.y + Math.min(b.height / 2, 30);
  const x = Math.min(b.x + b.width / 2, 200) - dx / 2;
  const cdp = await app.context().newCDPSession(app);
  const at = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + d, y }] });
  await at('touchStart', 0);
  for (let k = 1; k <= 6; k++) await at('touchMove', (dx * k) / 6);
  await at('touchEnd', dx);
  await cdp.detach();
}
const told = (app, text) => expect.poll(() => app.evaluate(() => (document.getElementById('toast').classList.contains('show') ? document.getElementById('toast').textContent : '')), { timeout: 8000 }).toMatch(text);
/** A reply written in a notification. */
const notifications = () => {
  let listener = null;
  globalThis.__ocmKeepAlive = {
    start: async () => {},
    stop: async () => {},
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => ((listener = fn), { remove() {} }),
  };
  globalThis.__tap = (a) => listener?.(a);
};

const openFind = async (app) => {
  await app.click('#chat-more-btn');
  await app.click('#cm-find');
};
test('find: words over the colours of code, bold and links; letters that get longer in lower case', async ({ app }) => {
  await openChat(app, ['q', 'Here **is the** `answer` to it.\n\n```js\nconst total = price * 2;\n```\n\n| Name | City |\n| --- | --- |\n| Ann | Oslo |\n\nİİİİİİ ends here']);
  await openFind(app);
  const count = async (q) => {
    await app.fill('#find-input', q);
    await app.waitForTimeout(350);
    return app.locator('#find-count').textContent();
  };
  const got = {};
  for (const q of ['const total', 'price * 2', 'here is the answer', 'Oslo', 'AnnOslo', 'Copy', 'ends here']) got[q] = await count(q);
  expect(got).toEqual({ 'const total': '1/1', 'price * 2': '1/1', 'here is the answer': '1/1', Oslo: '1/1', AnnOslo: '0', Copy: '0', 'ends here': '1/1' });
  expect(await app.evaluate(() => [...CSS.highlights.get('find')].map((r) => r.toString()))).toEqual(['ends here']);
});

test('retry with a note, when a reply began while you wrote it: nothing is taken away', async ({ app }) => {
  await app.addInitScript(notifications);
  await openChat(app, ['first question', 'the first reply']);
  let release;
  const gate = new Promise((r) => (release = r));
  await app.route('**/chat/completions', async (route) => {
    if (/FROMSHADE/.test(route.request().postData() || '')) await gate;
    await route.continue();
  });
  await more(app.locator('.msg.assistant').nth(0));
  await app.click('#mm-retry-guided');
  await app.fill('#mm-guide', 'Shorter.');
  await app.evaluate(() => globalThis.__tap({ kind: 'reply', id: 'c719', text: 'FROMSHADE hello' }));
  await expect(app.locator('.msg.user')).toHaveCount(2);
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#mm-guide-go');
  await app.waitForTimeout(300);
  release();
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
  await app.waitForTimeout(500);
  await expect(app.locator('.msg.user')).toHaveCount(2);
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(app.locator('.msg.assistant').nth(0)).toContainText('the first reply');
});

for (const what of ['hide', 'delete'])
  test(`${what}: a message in the middle, and the chat stays where you are`, async ({ app }) => {
    app.on('dialog', (d) => d.accept());
    await openChat(app, long(40));
    await goTo(app, 25);
    const was = await topOf(app, 24);
    await more(app.locator('.msg[data-mi="25"]'));
    await app.click(`#mm-${what}`);
    await app.waitForTimeout(700);
    expect(Math.abs((await topOf(app, 24)) - was)).toBeLessThan(60);
  });

test('a chat that is summed up while you read further up stays where you are', async ({ app }) => {
  await openChat(app, long(40).map((t, i) => (i === 0 ? 'SLOWSUM first' : t)));
  await app.fill('#input', '/compact');
  await app.click('#send-btn');
  await expect(app.locator('.compact-note')).toBeVisible();
  await goTo(app, 25);
  const was = await topOf(app, 25);
  await expect(app.locator('.summary-divider')).toBeAttached({ timeout: 10000 });
  await app.waitForTimeout(500);
  expect(Math.abs((await topOf(app, 25)) - was)).toBeLessThan(60);
});

test('Settings saved, and a quiet check with nothing new: the chat stays where you read', async ({ app }) => {
  await openChat(app, long(40), { schedules: [{ id: 'st_q1', prompt: 'QUIETCHECK the price of the lamp', next: Date.now() + 3600000, every: 60, quiet: true, created: START }] });
  await goTo(app, 25);
  const was = await topOf(app, 25);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#save-settings');
  await app.waitForTimeout(700);
  expect.soft(Math.abs((await topOf(app, 25)) - was), 'Settings').toBeLessThan(60);
  await goTo(app, 25);
  await app.click('#sched-btn');
  await app.click('#sched-list button:has-text("Run now")');
  await expect(app.locator('#sched-list .sched-history')).toContainText('nothing new', { timeout: 15000 });
  await app.click('#sched-sheet [data-close]');
  await app.waitForTimeout(700);
  expect.soft(Math.abs((await topOf(app, 25)) - was), 'the check').toBeLessThan(60);
});

test('a sideways drag of a wide formula or in the text you edit does not change the version', async ({ app }) => {
  const wide = `$$${Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join(' + ')}$$`;
  const v = (content) => ({ content, model: 'glm-5.3', at: START });
  await openChat(app, ['q', { content: `second\n\n${wide}`, alts: [v('first'), v(`second\n\n${wide}`)], altIndex: 1 }]);
  await expect(app.locator('.pager-num')).toHaveText('2/2');
  await expect(app.locator('.math-block .katex').first()).toBeVisible();
  await swipe(app, app.locator('.math-block'), -120); // it scrolls
  expect(await app.locator('.math-block').evaluate((n) => n.scrollLeft)).toBeGreaterThan(20);
  await app.locator('.math-block').evaluate((n) => (n.scrollLeft = 0));
  await swipe(app, app.locator('.math-block'), 120); // it is at its start already
  await expect(app.locator('.pager-num')).toHaveText('2/2');
  await app.locator('.msg.assistant').getByRole('button', { name: 'Edit' }).click();
  await swipe(app, app.locator('.edit-reply'), 120);
  await expect(app.locator('.edit-reply')).toBeVisible();
  await app.locator('.edit-box').getByText('Cancel').click();
  await swipe(app, app.locator('.msg.assistant .md p').first(), 120); // anywhere else it still does
  await expect(app.locator('.pager-num')).toHaveText('1/2');
});

test('go back to an earlier message: what you were typing stays', async ({ app }) => {
  await openChat(app, long(4));
  await app.fill('#input', 'my half typed draft');
  await more(app.locator('.msg.user').nth(1));
  await app.click('#mm-rewind');
  await app.click('#mm-rewind-chat');
  await expect(app.locator('.msg')).toHaveCount(2);
  await expect(app.locator('#input')).toHaveValue(/Question 2\?/);
  await expect(app.locator('#input')).toHaveValue(/my half typed draft/);
});

test('Edit and the versions of a reply while another one is written say why nothing happens', async ({ app }) => {
  const v = (content) => ({ content, model: 'glm-5.3', at: START });
  await openChat(app, ['q', { content: 'second', alts: [v('first'), v('second')], altIndex: 1 }]);
  let release;
  const gate = new Promise((r) => (release = r));
  await app.route('**/chat/completions', async (route) => (await gate, route.continue()));
  await app.fill('#input', 'go');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.locator('.msg.assistant').first().getByRole('button', { name: 'Edit' }).click();
  await told(app, /Wait for the reply/);
  await told(app, /^$/);
  await app.locator('.msg.assistant').first().locator('.pager-btn').first().click();
  await told(app, /Wait for the reply/);
  release();
});

test('find: a match in a reply that was still being written is found when it is done', async ({ app }) => {
  await openChat(app, long(8));
  await app.fill('#input', 'SLOWCODE');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Here it is');
  await openFind(app);
  await app.fill('#find-input', 'here it is');
  await expect(app.locator('#find-count')).toHaveText('1/1');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await app.waitForTimeout(500);
  await app.click('#find-prev');
  await app.waitForTimeout(800);
  await expect(app.locator('#find-count')).toHaveText('1/1');
  const cur = await app.evaluate(() => {
    const [r] = CSS.highlights.get('find-cur');
    const top = r.getBoundingClientRect().top;
    return { words: r.toString(), there: r.startContainer.isConnected, seen: top > 0 && top < innerHeight };
  });
  expect(cur).toEqual({ words: 'Here it is', there: true, seen: true });
});

// ---------- Android's Back ----------
/** Android's side of the app's Back button (as in mods650.spec.js). */
const native = () => {
  globalThis.androidBridge = { postMessage() {} };
  addEventListener('unhandledrejection', (e) => /not implemented on android/.test(e.reason?.message) && e.preventDefault());
  const on = {};
  const m = (names, rtype = 'promise') => names.map((name) => ({ name, rtype }));
  globalThis.__back = async () => {
    for (const f of on.backButton || []) await f({ canGoBack: false });
  };
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'App', methods: [...m(['addListener'], 'callback'), ...m(['removeListener', 'minimizeApp', 'exitApp', 'getInfo', 'getLaunchUrl', 'getState'])] }],
    nativeCallback: (plugin, method, o, cb) => (method === 'addListener' && (on[o.eventName] ||= []).push(cb), 'cb'),
    nativePromise: async (plugin, method) => (method === 'getInfo' ? { build: '1' } : {}),
  };
};
test('Back closes the menu over the chat before the search under it', async ({ app }) => {
  await app.addInitScript(native);
  await openChat(app, long(4));
  await app.waitForTimeout(800); // (Back right after the app came to the front is ignored)
  await openFind(app);
  await app.fill('#find-input', 'Reply');
  await more(app.locator('.msg.assistant').last());
  await expect(app.locator('#msg-menu')).toHaveClass(/open/);
  await app.evaluate(() => globalThis.__back());
  await expect(app.locator('#msg-menu')).not.toHaveClass(/open/);
  await expect(app.locator('#find-bar')).toBeVisible();
  await app.evaluate(() => globalThis.__back());
  await expect(app.locator('#find-bar')).toBeHidden();
});

test.describe(() => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('/best: a chat deleted while its first attempt is made: the second is not begun', async ({ app }) => {
    await openChat(app, long(2));
    let asked = 0;
    let release;
    const gate = new Promise((r) => (release = r));
    await app.route('**/chat/completions', async (route) => {
      if (/BESTTASK/.test(route.request().postData() || '')) asked++;
      await gate;
      await route.continue();
    });
    await app.fill('#input', '/best 2 BESTTASK');
    await app.click('#send-btn');
    await app.locator('#choose-list button').first().click();
    await expect.poll(() => asked, { timeout: 15000 }).toBe(1);
    app.on('dialog', (d) => d.accept());
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await app.click('#cm-delete');
    await told(app, /Chat deleted/);
    release();
    await app.waitForTimeout(3000);
    expect(asked).toBe(1);
  });
});
