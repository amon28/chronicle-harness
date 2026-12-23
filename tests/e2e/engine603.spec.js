import { test, expect, send, MOCK } from './helpers.js';

// Decision 603: replies, chats and their attachments that got mixed up or lost.
const ready = (app) => app.waitForSelector('body[data-ready="1"]');
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const openChat = async (app, title) => {
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: title }).first().click();
};

test('a file attached in one chat stays with it: not in the chat you go to, back when you return', async ({ app }) => {
  await send(app, 'the first chat');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await send(app, 'the second chat');
  await app.setInputFiles('#file-input', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('for the second chat only') });
  await expect(app.locator('#attachments .file-chip')).toHaveCount(1);
  await openChat(app, 'the first chat');
  await expect(app.locator('.msg.user').first()).toContainText('the first chat');
  await expect(app.locator('#attachments .file-chip')).toHaveCount(0);
  await openChat(app, 'the second chat');
  await expect(app.locator('#attachments .file-chip')).toHaveCount(1);
});

test.describe('a retry the phone closed the app in', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('the version before it is still there', async ({ app }) => {
    test.setTimeout(90000);
    await send(app, 'STEPSTHENTEXT please');
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('Answer paragraph 39');
    // the same question, but the second answer is cut by the reload
    await last.locator('button[aria-label="Retry"]').click();
    await expect(last).toContainText('Answer paragraph 3.', { timeout: 20000 });
    await expect(last).not.toContainText('Answer paragraph 39');
    await app.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await app.waitForTimeout(300);
    await app.reload();
    await ready(app);
    await openChat(app, 'STEPSTHENTEXT');
    await expect(last.locator('.msg-cut')).toBeVisible();
    await last.locator('.pager-btn >> nth=0').click();
    await expect(last).toContainText('Answer paragraph 39');
  });
});

test.describe('a character that counts', () => {
  const IVY = { id: 'p_ivy', name: 'Ivy', rp: true, cardMode: true, prompt: '', card: { name: 'Ivy', description: 'Ivy keeps count.{{incvar::turns}} Turn {{getvar::turns}}.', personality: '', scenario: '', first_mes: '', mes_example: '' } };
  test.use({ appSettings: { prefs: { mode: 'rp' }, personas: [IVY], defaultPersonaId: 'p_ivy' } });
  test('looking at the next prompt does not count as a turn', async ({ app, request }) => {
    const turn = async () => Number(/Turn (\d+)\./.exec(JSON.stringify((await requests(request)).filter((r) => /Ivy keeps count/.test(JSON.stringify(r.messages))).at(-1).messages))?.[1]);
    await send(app, 'hello');
    const first = await turn();
    for (let i = 0; i < 3; i++) {
      await app.evaluate(() => document.querySelector('#chat-more-btn').click());
      await app.click('#cm-more');
      await app.click('#cm-inspect');
      await app.click('#insp-tabs [data-insp="next"]');
      await expect(app.locator('#insp-list')).toContainText(`Turn ${first + 1}.`);
      await app.click('#inspect-sheet [data-close]');
    }
    await send(app, 'again');
    expect(await turn()).toBe(first + 1);
  });
});

test.describe('rewind and the phone folder', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  const fakeFolder = () => {
    const disk = (globalThis.__disk = { 'a.txt': new TextEncoder().encode('hello') });
    const b64 = (u8) => btoa(String.fromCharCode(...u8));
    globalThis.__ocmPhoneFolder = {
      pick: async () => ({ uri: 'content://fake', name: 'Projects' }),
      list: async () => ({ entries: Object.entries(disk).map(([path, d]) => ({ path, isDir: false, size: d.length })) }),
      read: async ({ path }) => ({ base64: b64(disk[path]) }),
      write: async ({ path, base64 }) => ((disk[path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: path in disk }),
      remove: async ({ path }) => (delete disk[path], {}),
      exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
    };
  };
  const disk = (app) => app.evaluate(() => Object.fromEntries(Object.entries(globalThis.__disk).map(([k, v]) => [k, new TextDecoder().decode(v)])));
  const changed = { 'a.txt': 'hello v2', 'new/c.txt': 'brand new' };
  const write = async (app) => {
    await app.addInitScript(fakeFolder);
    await app.reload();
    await ready(app);
    await app.click('#files-btn');
    await app.click('#phone-link');
    await expect(app.locator('#phone-name')).toHaveText(/Projects/);
    await app.click('#files-sheet [data-close]');
    await app.click('#mode-btn');
    await app.click('#mode-options [data-mode="auto"]');
    await send(app, 'PHONEW do it');
    await expect.poll(() => disk(app)).toEqual(changed);
    await app.locator('.msg.user').first().locator('.act-more').click();
    await app.click('#mm-rewind');
    await expect(app.locator('#mm-rewind-phone-row')).toBeVisible();
    await expect(app.locator('#mm-rewind-phone-note')).toContainText('a.txt, new/c.txt');
    await expect(app.locator('#mm-rewind-phone')).not.toBeChecked();
  };
  test('not ticked: they stay, and ↩ Undo on the reply still puts them back', async ({ app }) => {
    await write(app);
    await app.click('#mm-rewind-files');
    await expect(app.locator('#toast')).toContainText('phone-folder changes were kept');
    expect(await disk(app)).toEqual(changed);
    app.once('dialog', (d) => d.accept());
    await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' }).click();
    await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'hello' });
  });
  test('ticked: they go back with the conversation', async ({ app }) => {
    await write(app);
    await app.check('#mm-rewind-phone');
    await app.click('#mm-rewind-both');
    await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'hello' });
    await expect(app.locator('.msg.user')).toHaveCount(0);
  });
});
