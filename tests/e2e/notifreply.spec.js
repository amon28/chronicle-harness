import { test, expect } from './helpers.js';

const fake = (awake) => {
  globalThis.__notes = [];
  let listener = null;
  globalThis.__ocmKeepAlive = {
    start: async () => {},
    stop: async () => {},
    requestPermission: async () => ({ granted: true }),
    notify: async (o) => globalThis.__notes.push(o),
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => ((listener = fn), { remove() {} }),
  };
  globalThis.__tap = (a) => listener?.(a);
  if (!awake) Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};

test.describe('answering from notifications', () => {
  test.use({ appSettings: { prefs: { tools: true }, toolPerms: { write_file: 'ask' } } });
  test('a question goes to a notification; its button answers it; a reply box sends the next message', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => (globalThis.__away = true)); // the user switched to another app
    await app.fill('#input', 'PATCHME please');
    await app.click('#send-btn');
    await expect.poll(() => app.evaluate(() => globalThis.__notes.find((n) => n.kind === 'ask')?.actions)).toEqual(['Allow once', 'Allow for this chat', 'Deny']);
    const convId = await app.evaluate(() => globalThis.__notes.find((n) => n.kind === 'ask').id);
    await app.evaluate((id) => globalThis.__tap({ kind: 'ask', id, action: 'Allow for this chat', text: '' }), convId);
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    await expect(app.locator('.msg.assistant').last()).toContainText('Done: Patch applied');
    // the finished reply's notification has a reply box; typing into it sends the next message
    await expect.poll(() => app.evaluate(() => globalThis.__notes.some((n) => n.kind === 'reply' && n.reply))).toBe(true);
    await app.evaluate((id) => globalThis.__tap({ kind: 'reply', id, text: 'thanks from the notification' }), convId);
    await expect(app.locator('.msg.user').last()).toContainText('thanks from the notification');
  });
  test('a question too long for a notification has no answer buttons there: it is read in the app first (decision 622)', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => (globalThis.__away = true));
    await app.fill('#input', `DOCALLS [["ask_user",{"question":"${'Read this first. '.repeat(45)}THE-END","options":["Yes","No"]}]]`);
    await app.click('#send-btn');
    await expect.poll(() => app.evaluate(() => globalThis.__notes.find((n) => n.kind === 'ask')?.body || '')).toContain('Open Chronicle to read all of it and answer');
    const n = await app.evaluate(() => globalThis.__notes.find((x) => x.kind === 'ask'));
    expect(n.actions).toEqual([]);
    expect(n.reply).toBeFalsy();
  });
});

// decision 579: while a reply runs Android keeps the page "visible", and says by itself that the app is in the background
test('kept awake in the background, the app still knows it is there: the finished reply is notified', async ({ app }) => {
  await app.addInitScript(fake, 'awake');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => {
    globalThis.__seen = [];
    document.addEventListener('visibilitychange', () => globalThis.__seen.push(document.visibilityState));
    globalThis.__ocmAway(true);
    globalThis.__ocmAway(true);
  });
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__notes.some((n) => n.kind === 'reply'))).toBe(true);
  await app.evaluate(() => globalThis.__ocmAway(false));
  expect(await app.evaluate(() => [globalThis.__seen, document.hidden])).toEqual([['hidden', 'visible'], false]);
});
