import { test, expect } from './helpers.js';

// decision 610: the app lock, locked chats, the Live Update, a character's message as a conversation. Stand-ins for what
// Android does: __lock holds what the lock was asked and told, __notes and __works the notifications.
const phone = () => {
  const l = (globalThis.__lock = { asked: [], chat: [], pass: true, s: { possible: true, on: false, after: 60000, secret: true, locked: false } });
  let onLock = null;
  globalThis.__ocmLock = {
    state: async () => ({ ...l.s }),
    set: async (o) => {
      if ('on' in o && !l.s.possible) throw new Error('This phone has no screen lock.');
      if ('on' in o && !l.pass) throw new Error('cancelled');
      return { ...Object.assign(l.s, o) };
    },
    ask: async (o) => (l.asked.push(o.title), { ok: l.pass, why: l.pass ? '' : 'cancelled' }),
    chat: async (o) => void l.chat.push(o.open),
    addListener: async (n, fn) => ((onLock = fn), { remove() {} }),
  };
  globalThis.__unlockApp = () => ((l.s.locked = false), onLock?.({ locked: false }));
  globalThis.__notes = [];
  globalThis.__works = [];
  globalThis.__ocmKeepAlive = {
    start: async (o) => (globalThis.__works.push(o), { started: true }),
    update: async (o) => (globalThis.__works.push(o), { updated: true }),
    stop: async () => {},
    status: async () => ({ running: true, live: !!globalThis.__live, lastStopAt: 0, startedAt: Date.now(), lastStop: '' }),
    requestPermission: async () => ({ granted: true }),
    notify: async (o) => void globalThis.__notes.push(o),
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async () => ({ remove() {} }),
  };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};
async function open(app, convs = []) {
  await app.addInitScript(phone);
  await app.evaluate(
    (list) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          list.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = resolve;
        };
      }),
    convs,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
const chat = (id, title, text, extra = {}) => ({ id, title, createdAt: 1, updatedAt: Date.now(), personaId: 'assistant', messages: [{ role: 'user', content: text }, { role: 'assistant', content: 'I see.', personaId: 'assistant' }], ...extra });

test('the app lock is switched on with the prompt, and not without it', async ({ app }) => {
  await open(app);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await expect(app.locator('#lock-more')).toBeHidden();
  await app.evaluate(() => (globalThis.__lock.pass = false));
  await app.locator('label:has(#lock-on)').click();
  await expect(app.locator('#lock-on')).not.toBeChecked();
  await app.evaluate(() => (globalThis.__lock.pass = true));
  await app.locator('label:has(#lock-on)').click();
  await expect(app.locator('#lock-on')).toBeChecked();
  await expect(app.locator('#lock-more')).toBeVisible();
  await app.selectOption('#lock-after', '300000');
  await expect.poll(() => app.evaluate(() => globalThis.__lock.s.after)).toBe(300000);
});

test('in a browser there is no app lock and no way to lock a chat', async ({ app }) => {
  await expect(app.locator('#lock-box')).toBeHidden();
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toBeVisible();
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await expect(app.locator('#cm-lock')).toBeHidden();
});

test('locking a chat: named for the list, asked for on the next visit', async ({ app }) => {
  await open(app, [chat('d', 'My diary', 'the operation is on Monday'), chat('p', 'Groceries', 'milk')]);
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("My diary")');
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-lock');
  await expect(app.locator('#text-hint')).toContainText('not encrypted');
  await app.fill('#text-input', 'Recipes');
  await app.click('#text-ok');
  await expect.poll(() => app.evaluate(() => globalThis.__lock.chat.at(-1))).toBe(true); // the phone hides the screen now
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Groceries")');
  await expect.poll(() => app.evaluate(() => globalThis.__lock.chat.at(-1))).toBe(false);
  await app.click('#menu-btn');
  await expect(app.locator('#conv-list')).toContainText('Recipes');
  await expect(app.locator('#conv-list')).not.toContainText('My diary');
  // not opened when the prompt is turned down
  await app.evaluate(() => (globalThis.__lock.pass = false));
  await app.click('.conv-title:has-text("Recipes")');
  await expect.poll(() => app.evaluate(() => globalThis.__lock.asked.length)).toBe(1);
  await expect(app.locator('#messages')).not.toContainText('operation');
  await app.evaluate(() => (globalThis.__lock.pass = true));
  await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://open?conv=d'));
  await expect(app.locator('#messages')).toContainText('the operation is on Monday');
});

test('a locked chat is not found by what is in it, only by its name for the list', async ({ app }) => {
  await open(app, [chat('d', 'My diary', 'the operation is on Monday', { locked: true, lockName: 'Recipes' }), chat('p', 'Groceries', 'milk')]);
  await app.click('#menu-btn');
  await app.fill('#conv-search', 'operation');
  await expect(app.locator('.no-hits')).toBeVisible();
  await app.fill('#conv-search', 'diary');
  await expect(app.locator('.no-hits')).toBeVisible();
  await app.fill('#conv-search', 'recipes');
  await expect(app.locator('.search-hit-item')).toHaveCount(1);
  await expect(app.locator('.search-hit-item')).not.toContainText('operation');
});

test('a link that arrives under the app lock waits until it is open', async ({ app }) => {
  await open(app, [chat('d', 'My diary', 'the operation is on Monday', { locked: true })]);
  await app.evaluate(() => {
    globalThis.__lock.s.locked = true;
    globalThis.__ocmDeepLink('chronicle://open?conv=d');
  });
  await app.waitForTimeout(300);
  expect(await app.evaluate(() => globalThis.__lock.asked.length)).toBe(0);
  await app.evaluate(() => globalThis.__unlockApp());
  await expect(app.locator('#messages')).toContainText('the operation is on Monday');
});

test('a locked chat’s reply is announced without its name or its words', async ({ app }) => {
  await open(app, [chat('d', 'My diary', 'the operation is on Monday', { locked: true })]);
  await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://open?conv=d'));
  await expect(app.locator('#messages')).toContainText('the operation is on Monday');
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__works[0]?.title)).toBe('A locked chat');
  await app.evaluate(() => (globalThis.__away = true));
  await expect.poll(() => app.evaluate(() => globalThis.__notes.at(-1)), { timeout: 20000 }).toMatchObject({ title: 'A locked chat', body: 'New reply' });
  const n = await app.evaluate(() => globalThis.__notes.at(-1));
  expect(n.reply).toBeUndefined();
  expect(JSON.stringify(n)).not.toMatch(/diary/i);
});

test.describe('with tools', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('Android 16: the running work has a few words for the status bar and no made-up progress', async ({ app }) => {
    await open(app);
    await app.evaluate(() => (globalThis.__live = true));
    await app.fill('#input', 'STEPSTHENSLOW please');
    await app.click('#send-btn');
    await expect.poll(() => app.evaluate(() => globalThis.__works.at(-1)?.short), { timeout: 10000 }).toMatch(/^(Writing|Working)$/);
    expect(await app.evaluate(() => globalThis.__works.some((w) => w.progress >= 0))).toBe(false);
  });
});

test.describe('a character', () => {
  const mia = { id: 'mia', name: 'Mia', rp: true, avatar: { emoji: '🦊', bg: '#334155' }, description: 'A fox.' };
  test.use({ appSettings: { personas: [mia] } });
  test('writes as a conversation, and what is shared to them waits in their box', async ({ app }) => {
    await open(app, [chat('r', 'At the inn', 'Hello Mia', { personaId: 'mia' })]);
    await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://talk?persona=mia'));
    await expect(app.locator('#messages')).toContainText('Hello Mia');
    await app.fill('#input', 'Good evening');
    await app.click('#send-btn');
    await app.evaluate(() => (globalThis.__away = true));
    await expect.poll(() => app.evaluate(() => globalThis.__notes.at(-1)?.person?.name), { timeout: 20000 }).toBe('Mia');
    expect(await app.evaluate(() => globalThis.__notes.at(-1).person)).toMatchObject({ id: 'mia', uri: 'chronicle://talk?persona=mia' });
    await app.evaluate(() => (globalThis.__away = false));
    const sent = await app.locator('.msg.user').count();
    await app.evaluate(() => globalThis.__ocmOnShare({ to: 'mia', text: 'https://example.com', files: [] }));
    await expect(app.locator('#input')).toHaveValue('https://example.com');
    await expect(app.locator('#share-sheet')).not.toHaveClass(/open/);
    expect(await app.locator('.msg.user').count()).toBe(sent); // not sent by itself
  });
});

test('the map zooms where it is tapped twice', async ({ app }) => {
  await app.fill('#input', 'MAPBADME');
  await app.click('#send-btn');
  const view = app.locator('.map-view').first();
  await expect(view).toBeVisible();
  const before = await view.locator('.map-pin').first().evaluate((n) => n.style.transform);
  await view.dblclick({ position: { x: 40, y: 180 } });
  await expect.poll(() => view.locator('.map-pin').first().evaluate((n) => n.style.transform + n.hidden)).not.toBe(before + 'false');
});
