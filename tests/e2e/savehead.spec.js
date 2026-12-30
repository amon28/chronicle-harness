import { test, expect, MOCK, send, closeSheets } from './helpers.js';

// A pin, a name, a folder: only the chat's record is saved, its stored messages stay as they are (conversations.putHead).
const stored = (app) => app.evaluate(() => new Promise((res) => { const q = globalThis.__ocmChatsReq(); q.onsuccess = () => res(q.result); }));
/** Counts what is written to the chats' two stores from now on. */
const watch = (app) =>
  app.evaluate(() => {
    globalThis.__puts = [];
    if (globalThis.__putWas) return;
    const was = (globalThis.__putWas = IDBObjectStore.prototype.put);
    IDBObjectStore.prototype.put = function (v, k) {
      if (this.name === 'conversations' || this.name === 'messages') globalThis.__puts.push(this.name);
      return was.call(this, v, k);
    };
  });
const puts = (app) => app.evaluate(() => globalThis.__puts);
const menu = async (app) => {
  if ((await app.locator('#drawer').getAttribute('aria-hidden')) !== 'false') await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
};
const lastTool = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages.filter((m) => m.role === 'tool').at(-1).content;

test('pin, rename, folder and folder delete save only the record; after a restart all is there', async ({ app }) => {
  await send(app, 'plan the aquarium');
  await expect.poll(async () => (await stored(app))[0]?.messages.length).toBe(2);
  await app.waitForTimeout(500); // the saves after the reply
  await watch(app);
  await menu(app);
  await app.click('#cm-pin');
  await expect.poll(async () => (await stored(app))[0].pinned).toBe(true);
  await menu(app);
  await app.click('#cm-rename');
  await app.fill('#cm-rename-input', 'Fish');
  await app.click('#cm-rename-save');
  await expect.poll(async () => (await stored(app))[0].title).toBe('Fish');
  await menu(app);
  await app.click('#cm-folder');
  await app.fill('#cm-folder-new', 'Ideas');
  await app.click('#cm-folder-add');
  await expect.poll(async () => !!(await stored(app))[0].folderId).toBe(true);
  await app.click('.folder-row .conv-more');
  app.once('dialog', (d) => d.accept());
  await app.click('#fm-delete');
  await expect.poll(async () => 'folderId' in (await stored(app))[0]).toBe(false);
  expect(await puts(app)).toEqual(['conversations', 'conversations', 'conversations', 'conversations']);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Fish")');
  await expect(app.locator('.msg.user').first()).toContainText('plan the aquarium');
  await expect(app.locator('.msg.assistant').last()).not.toBeEmpty();
});

test('renamed while its reply is written: the name and the whole reply are kept', async ({ app }) => {
  await app.fill('#input', 'LONGTHINK first chat');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await menu(app);
  await app.click('#cm-rename');
  await app.fill('#cm-rename-input', 'Named meanwhile');
  await app.click('#cm-rename-save');
  await expect.poll(async () => (await stored(app))[0]?.title).toBe('Named meanwhile');
  await expect(app.locator('body')).toHaveClass(/streaming/); // still
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await expect.poll(async () => { const m = (await stored(app))[0].messages; return m.length === 2 && !m[1].streaming && !!m[1].content; }).toBe(true);
  expect((await stored(app))[0].title).toBe('Named meanwhile');
});

test('renamed while its reply is written, then the app is closed: your message and the cut-off reply are there', async ({ app }) => {
  // to the background: what is being written is saved at once – the chat whole the first time, then the reply alone
  const hide = () =>
    app.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    });
  await app.fill('#input', 'LONGTHINK first chat');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await hide();
  await expect.poll(async () => (await stored(app))[0]?.messages.length).toBe(2);
  await menu(app);
  await app.click('#cm-rename');
  await app.fill('#cm-rename-input', 'Named meanwhile');
  await app.click('#cm-rename-save');
  await expect.poll(async () => (await stored(app))[0]?.title).toBe('Named meanwhile');
  await hide();
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Named meanwhile")');
  await expect(app.locator('.msg.user').first()).toContainText('LONGTHINK first chat');
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
});

// a saved chat with nothing but the greeting left: another greeting is only on the screen until something saves the chat
const card = (name) => ({ name: `${name}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name, description: name, personality: '', scenario: '', first_mes: `I am ${name}, hello.`, mes_example: '', alternate_greetings: [`Second greeting of ${name}.`] } })) });
for (const [what, change, text, pages] of [
  ['another character picked', (app) => app.click('.greet-picker .persona-pick:has-text("Boris")'), 'I am Boris, hello.', '1/2'],
  ['the greeting swiped', (app) => app.locator('.msg.assistant .pager button').last().click(), 'Second greeting of Alba.', '2/2'],
]) {
  test(`only a greeting in the chat, ${what}, then a pin: after a restart it is the greeting you saw`, async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-personas');
    for (const name of ['Alba', 'Boris']) {
      await app.setInputFiles('#card-file', card(name));
      await expect(app.locator('#persona-list .persona-title', { hasText: name })).toBeVisible();
    }
    await closeSheets(app);
    await app.click('.persona-pick:has-text("Alba")');
    await app.click('#cv-chat');
    await send(app, 'hello');
    app.once('dialog', (d) => d.accept());
    await app.locator('.msg.user .act-more').click();
    await app.click('#mm-delete-after');
    await expect.poll(async () => (await stored(app))[0]?.messages.length).toBe(1);
    await change(app);
    await expect(app.locator('.msg.assistant')).toContainText(text);
    await menu(app);
    await app.click('#cm-pin');
    await expect.poll(async () => (await stored(app))[0].pinned).toBe(true);
    const c = (await stored(app))[0];
    expect([c.messages.length, c.messages[0].content, c.messages[0].personaId]).toEqual([1, text, c.personaId]);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('.conv-item');
    await expect(app.locator('.msg.assistant')).toContainText(text);
    await expect(app.locator('.msg.assistant .pager-num')).toHaveText(pages);
  });
}

test.describe('the assistant', () => {
  test.use({ appSettings: { prefs: { tools: true, toolCreate: true } } });
  test('manage_chats writes only the record of the chats it renames', async ({ app, request }) => {
    await send(app, 'plan the aquarium');
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'hello');
    await app.waitForTimeout(500);
    const id = (await stored(app)).find((c) => c.messages[0].content === 'plan the aquarium').id;
    await watch(app);
    await app.fill('#input', `DOCALLS ${JSON.stringify([['manage_chats', { action: 'rename', chats: [id], titles: ['Fish'] }]])}`);
    await app.click('#send-btn');
    await app.click('#ask-options .menu-item:has-text("Do it")');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    expect(await lastTool(request)).toMatch(/Fish|renamed|1/i);
    const c = (await stored(app)).find((x) => x.id === id);
    expect([c.title, c.messages.length]).toEqual(['Fish', 2]);
    // the running chat's own saves write both stores; the renamed one's only its record
    const all = await puts(app);
    expect(all.filter((s) => s === 'conversations').length - all.filter((s) => s === 'messages').length).toBe(1);
  });
});
