import { test, expect, MOCK } from './helpers.js';

// decision 520: "can the agent create new sessions? like I want the agent to do something else that is related to the
// one I am doing." – start_chat starts a chat with a brief, in the background, and its first answer comes back here
test.use({ appSettings: { prefs: { tools: true, lazyTools: false } } });

const reqs = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);

test('the assistant starts a chat after you say yes; it answers its brief and the answer comes back', async ({ app, request }) => {
  await app.fill('#input', 'STARTCHATME please split the tests off');
  await app.click('#send-btn');
  // asked first
  await expect(app.locator('#ask-sheet')).toContainText('Start a new chat “Test writer”?', { timeout: 15000 });
  await expect(app.locator('#ask-sheet')).toContainText('CHILDBRIEF 1');
  await app.click('#ask-options .menu-item:has-text("Start it")');
  await expect(app.locator('.tool-card', { hasText: 'Started a chat' })).toBeVisible({ timeout: 15000 });
  await expect(app.locator('.chat-link', { hasText: 'Test writer' })).toBeVisible();
  // the new chat got only the brief (not this conversation), and answered it
  await expect.poll(async () => (await reqs(request)).some((r) => r.messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes('CHILDBRIEF 1')) && !JSON.stringify(r.messages).includes('split the tests off')), { timeout: 20000 }).toBe(true);
  // its answer comes back here as a note from the app, and this chat's assistant answers it
  await expect(app.locator('.msg.app-note')).toContainText('The chat “Test writer” you started with start_chat finished its first reply', { timeout: 20000 });
  await expect(app.locator('.msg.app-note')).toContainText('CHILDANSWER');
  const tool = (await reqs(request)).map((r) => r.messages.find((m) => m.role === 'tool' && /Started the chat/.test(m.content))).find(Boolean);
  expect(tool.content).toContain('Not found here, so not copied: nothere.txt');
  // the new chat: in the list, linked back, its brief and its answer
  await app.locator('.chat-link', { hasText: 'Test writer' }).click();
  await expect(app.locator('.msg.user').first()).toContainText('Started by the assistant in');
  await expect(app.locator('.msg.user').first()).toContainText('CHILDBRIEF 1');
  await expect(app.locator('.msg.assistant').last()).toContainText('CHILDANSWER');
});

test('saying no starts nothing', async ({ app, request }) => {
  await app.fill('#input', 'STARTCHATME please');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/, { timeout: 15000 });
  await app.click('#ask-options .menu-item:has-text("Not now")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const tool = (await reqs(request)).map((r) => r.messages.find((m) => m.role === 'tool' && /new chat/.test(m.content))).find(Boolean);
  expect(tool.content).toContain('The user did not want a new chat now');
  // no chat got the brief as its message
  expect((await reqs(request)).some((r) => r.messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes('CHILDBRIEF')))).toBe(false);
});

test.describe('set to Allow', () => {
  test.use({ appSettings: { prefs: { tools: true, lazyTools: false }, toolPerms: { start_chat: 'allow' } } });
  test('no question, and at most 3 for one message', async ({ app, request }) => {
    await app.fill('#input', 'STARTCHATME MANY please');
    await app.click('#send-btn');
    await expect.poll(async () => (await reqs(request)).map((r) => r.messages.filter((m) => m.role === 'tool' && /start|chats/i.test(m.content)).map((m) => m.content)).find((l) => l.length === 4) || null, { timeout: 20000 }).not.toBeNull();
    const tools = (await reqs(request)).map((r) => r.messages.filter((m) => m.role === 'tool').map((m) => m.content)).find((l) => l.length === 4);
    expect(tools.filter((t) => /^Started the chat/.test(t))).toHaveLength(3);
    expect(tools[3]).toContain('at most 3 new chats for each message from the user');
    await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
  });
});

// Decision 680: the page can be typed in before the chats are read; a tap on Send then threw an error and sent nothing
test('Send tapped before the app is up: sent once, as soon as it is', async ({ app }) => {
  await app.addInitScript(() => {
    // the chats take a while to read
    globalThis.__late = new Promise((r) => (globalThis.__go = r));
    const done = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      ...done,
      set(f) {
        done.set.call(this, this.objectStoreNames.contains('conversations') ? (e) => globalThis.__late.then(() => f.call(this, e)) : f);
      },
    });
  });
  await app.reload();
  await app.fill('#input', 'hello');
  await app.waitForFunction(() => document.querySelector('#send-btn').onclick);
  await app.click('#send-btn');
  await app.click('#send-btn');
  expect(await app.evaluate(() => document.body.dataset.ready)).toBeUndefined();
  await expect(app.locator('#input')).toHaveValue('hello');
  await app.evaluate(() => globalThis.__go());
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await expect(app.locator('.msg.user')).toContainText('hello');
  await expect(app.locator('#input')).toHaveValue('');
});
