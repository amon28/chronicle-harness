// Idea this-chat-kept (forms-kept): long texts typed in "This chat" and in the memory lists are not lost by a tap
// outside, by the other form's Save, or by the app's own update.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const long = (what) => `${what} ` + 'word '.repeat(600);
const sse = (delta, reason = 'stop') => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
  body: `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: reason }] })}\n\ndata: [DONE]\n\n`,
});
/** Requests that `is` answers yes to go through answer(route); everything else to the mock. */
const helper = (app, is, answer) =>
  app.route(`${MOCK}/**`, (route) => {
    let body = null;
    try {
      body = route.request().postDataJSON();
    } catch {}
    return body?.messages && is(body) ? answer(route, body) : route.continue();
  });
/** Android's side of the app's Back button (as in mods650.spec.js). */
const native = () => {
  globalThis.androidBridge = { postMessage() {} };
  addEventListener('unhandledrejection', (e) => /not implemented on android/.test(e.reason?.message) && e.preventDefault());
  const on = {};
  const m = (names, rtype = 'promise') => names.map((name) => ({ name, rtype }));
  globalThis.__back = async () => {
    for (const f of on.backButton || []) await f({ canGoBack: false });
  };
  globalThis.__link = (url) => on.appUrlOpen.forEach((f) => f({ url }));
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'App', methods: [...m(['addListener'], 'callback'), ...m(['removeListener', 'minimizeApp', 'exitApp', 'getInfo', 'getLaunchUrl', 'getState'])] }],
    nativeCallback: (plugin, method, o, cb) => (method === 'addListener' && (on[o.eventName] ||= []).push(cb), 'cb'),
    nativePromise: async (plugin, method) => (method === 'getInfo' ? { build: '1' } : {}),
  };
};
const TRACKER = (b) => String(b.messages[0]?.content).startsWith('You keep the scene state');
const chat = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const g = globalThis.__ocmChatsReq();
        g.onsuccess = () => res(g.result[0] || null);
      }),
  );
async function startRoleplay(app) {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
}
const openBox = async (app, ...boxes) => {
  await app.click('#persona-name-btn');
  await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
  for (const b of boxes) if (!(await app.locator('#' + b).evaluate((d) => d.open))) await app.click(`#${b} > summary`);
};
const outside = (app, sheet = '#chat-sheet') => app.locator(sheet).click({ position: { x: 5, y: 5 } });
const asks = async (app, what) => {
  await expect(app.locator('#choose-title')).toHaveText('Discard your changes?');
  await app.locator('#choose-list .menu-item', { hasText: what }).click();
  await expect(app.locator('#choose-list .menu-item', { hasText: what })).toBeHidden();
};

test.describe('This chat: the two forms with a Save button', () => {
  for (const [box, field] of [['chat-prompt-box', '#chat-prompt'], ['chat-card-box', '#cc-description']]) {
    test(`${field}: a tap outside, ✕ and Manage ask first`, async ({ app }) => {
      await startRoleplay(app);
      await openBox(app, box);
      const was = await app.inputValue(field);
      const mine = long('Mine:');
      await app.fill(field, mine);
      await outside(app);
      await asks(app, 'Keep editing');
      await app.click('#chat-sheet [data-close]');
      await asks(app, 'Keep editing');
      await app.evaluate(() => document.querySelector('#chat-me-manage').click());
      await asks(app, 'Keep editing');
      await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
      await expect(app.locator('#me-sheet')).not.toHaveClass(/open/);
      await expect(app.locator(field)).toHaveValue(mine);
      await outside(app);
      await asks(app, 'Discard');
      await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
      await openBox(app, box);
      await expect(app.locator(field)).toHaveValue(was);
      // nothing typed: no question
      await outside(app);
      await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
    });
  }

  test('saving one form keeps what is typed in the other', async ({ app }) => {
    await startRoleplay(app);
    await openBox(app, 'chat-prompt-box', 'chat-card-box');
    await app.fill('#chat-prompt', long('My prompt:'));
    await app.fill('#cc-description', long('My description:'));
    await app.click('#cc-save');
    await expect(app.locator('#chat-prompt')).toHaveValue(long('My prompt:'));
    await app.fill('#cc-personality', long('My personality:'));
    await app.click('#chat-prompt-save');
    await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
    await expect(app.locator('#cc-personality')).toHaveValue(long('My personality:'));
    await app.click('#cc-save');
    await outside(app); // all saved: no question
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
    await send(app, 'I look around.');
    await expect.poll(async () => (await chat(app))?.systemPrompt || '').toContain('My prompt:');
    const c = await chat(app);
    expect(c.cardOverride.description).toContain('My description:');
    expect(c.cardOverride.personality).toContain('My personality:');
  });

  test('the prompt alone: Save closes the sheet as before', async ({ app }) => {
    await startRoleplay(app);
    await openBox(app, 'chat-prompt-box');
    await app.fill('#chat-prompt', 'Short.');
    await app.click('#chat-prompt-save');
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
  });
});

test.describe('the scene sheet', () => {
  test.use({ appSettings: { prefs: { tracker: true, storyMemory: false } } });
  async function heldUpdate(app) {
    const held = [];
    await helper(app, TRACKER, (r) => held.push(r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(() => held.length).toBe(1);
    await openBox(app, 'tracker-box');
    return () => held[0].fulfill(sse({ content: 'Location: the old mill' }));
  }
  test('words you are typing stay when the update comes in, and are saved when you leave the box', async ({ app }) => {
    const update = await heldUpdate(app);
    await app.click('#tracker-text');
    await app.keyboard.type('Location: MY OWN PLACE');
    await update();
    await expect.poll(async () => (await chat(app)).tracker?.text || '').toContain('old mill');
    await app.waitForTimeout(200);
    await expect(app.locator('#tracker-text')).toHaveValue('Location: MY OWN PLACE');
    await outside(app);
    await expect.poll(async () => (await chat(app)).tracker.text).toBe('Location: MY OWN PLACE');
  });
  test('Android’s Back while you type saves them too, in this chat', async ({ app }) => {
    await app.addInitScript(native);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.waitForTimeout(1500); // the Back listener comes with a module loaded after the start
    await startRoleplay(app);
    await send(app, 'I look around.');
    await openBox(app, 'tracker-box');
    await app.click('#tracker-text');
    await app.keyboard.type('Location: MY OWN PLACE');
    await app.evaluate(() => globalThis.__back());
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
    await expect.poll(async () => (await chat(app)).tracker?.text || '').toBe('Location: MY OWN PLACE');
  });
  test('a chat opened from a notification while you type: the words are saved in the chat they were typed in', async ({ app }) => {
    await app.addInitScript(native);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.waitForTimeout(1500);
    await startRoleplay(app);
    await send(app, 'I look around.');
    await openBox(app, 'goal-box');
    await app.click('#goal-text');
    await app.keyboard.type('They find the lost ring');
    await app.evaluate(() => globalThis.__link('chronicle://new'));
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
    await expect.poll(async () => (await chat(app)).quest?.goal || '').toBe('They find the lost ring');
    await openBox(app);
    await expect(app.locator('#goal-text')).toHaveValue('');
  });
  test('steps of a story goal written before the goal stay', async ({ app }) => {
    await startRoleplay(app);
    await send(app, 'I look around.');
    await openBox(app, 'goal-box');
    await app.click('#goal-box .lore-adv > summary');
    await app.fill('#goal-steps-text', 'Find the map\nReach the mill');
    await app.click('#goal-text');
    await app.waitForTimeout(100);
    await expect(app.locator('#goal-steps-text')).toHaveValue('Find the map\nReach the mill');
    await app.keyboard.type('Home');
    await app.locator('#goal-text').blur();
    await expect.poll(async () => (await chat(app)).quest).toMatchObject({ goal: 'Home', steps: [{ text: 'Find the map' }, { text: 'Reach the mill' }] });
  });
  test('a box only tapped shows the update once it is left', async ({ app }) => {
    const update = await heldUpdate(app);
    await app.click('#tracker-text');
    await update();
    await expect.poll(async () => (await chat(app)).tracker?.text || '').toContain('old mill');
    await app.locator('#tracker-text').blur();
    await expect(app.locator('#tracker-text')).toHaveValue(/Location: the old mill/);
    expect((await chat(app)).tracker.text).toContain('old mill');
  });
});

test.describe('memories', () => {
  const mem = (id, text, more = {}) => ({ id, text, scope: 'global', source: 'manual', createdAt: 1e12, updatedAt: Date.now(), ...more });
  test.use({ appSettings: { memories: [mem('m1', 'Alex likes tea.'), mem('m2', 'Alex has a cat.')], prefs: { tools: true } } });
  const openMemories = async (app) => {
    await app.click('#menu-btn');
    await app.click('#open-memory');
    await expect(app.locator('#memory-sheet')).toHaveClass(/open/);
  };
  const editFirst = async (app, item, text) => {
    await app.locator(item, { hasText: 'Alex likes tea.' }).locator('[aria-label="Edit memory"]').click();
    await app.locator(`${item} textarea`).fill(text);
  };

  test('This chat: another row’s pin keeps the open edit, and closing asks', async ({ app }) => {
    await openBox(app, 'chat-mem-box');
    await editFirst(app, '.cm-item', 'Alex likes green tea.');
    await expect(app.locator('.cm-item textarea')).toHaveAttribute('maxlength', '300');
    await app.locator('.cm-item', { hasText: 'cat' }).locator('.mem-btn').first().click();
    await expect(app.locator('.cm-item textarea')).toHaveValue('Alex likes green tea.');
    await outside(app);
    await asks(app, 'Keep editing');
    await app.locator('.cm-edit button', { hasText: 'Save' }).click();
    await expect(app.locator('.cm-text', { hasText: 'green tea' })).toHaveCount(1);
    await outside(app);
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
  });

  test('Memory: another row’s pin keeps the open edit, and closing asks; discarded is gone', async ({ app }) => {
    await openMemories(app);
    await editFirst(app, '.mem-item', 'Alex likes green tea.');
    await expect(app.locator('.mem-item textarea')).toHaveAttribute('maxlength', '300');
    await app.locator('.mem-item', { hasText: 'cat' }).locator('[aria-label="Always send this memory"]').click();
    await expect(app.locator('.mem-item textarea')).toHaveValue('Alex likes green tea.');
    await outside(app, '#memory-sheet');
    await asks(app, 'Discard');
    await expect(app.locator('#memory-sheet')).not.toHaveClass(/open/);
    await openMemories(app);
    await expect(app.locator('.mem-item textarea')).toHaveCount(0);
    await expect(app.locator('.mem-text', { hasText: 'Alex likes tea.' })).toHaveCount(1);
  });

  test('This chat: the prompt’s Save keeps an open memory edit; another persona and Discard throw it away', async ({ app }) => {
    await openBox(app, 'chat-mem-box', 'chat-prompt-box');
    await editFirst(app, '.cm-item', 'Alex likes green tea.');
    await app.fill('#chat-prompt', 'Short.');
    await app.click('#chat-prompt-save');
    await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
    await expect(app.locator('.cm-item textarea')).toHaveValue('Alex likes green tea.');
    await app.locator('#chat-persona-current button', { hasText: 'Change' }).click();
    await app.locator('#chat-persona-picker .persona-item:not(.active)').first().click();
    await asks(app, 'Discard');
    await expect(app.locator('.cm-item textarea')).toHaveCount(0);
    await outside(app);
    await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
  });

  test('Memory: the persona filter asks before it hides a changed edit', async ({ app }) => {
    await openMemories(app);
    await editFirst(app, '.mem-item', 'Alex likes green tea.');
    const other = await app.locator('#mem-filter option').evaluateAll((l) => l.map((o) => o.value).find((v) => v !== 'all' && v !== 'global'));
    await app.selectOption('#mem-filter', other);
    await asks(app, 'Keep editing');
    await expect(app.locator('#mem-filter')).toHaveValue('all');
    await expect(app.locator('.mem-item textarea')).toHaveValue('Alex likes green tea.');
  });

  for (const words of ['', 'Alex likes green tea.'])
    test(`Memory: the assistant changes the one you ${words ? 'are rewriting: your words stay' : 'only opened: the new text shows'}`, async ({ app }) => {
      let held = null;
      await helper(app, (b) => !!b.tools && JSON.stringify(b.messages).includes('REMEMBERIT'), (r) => (held ? r.fulfill(sse({ content: 'Done.' })) : (held = r)));
      await app.fill('#input', 'REMEMBERIT please');
      await app.click('#send-btn');
      await expect.poll(() => !!held).toBe(true);
      await openMemories(app);
      await app.locator('.mem-item', { hasText: 'Alex likes tea.' }).locator('[aria-label="Edit memory"]').click();
      if (words) await app.locator('.mem-item textarea').fill(words);
      await held.fulfill(sse({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'memory', arguments: JSON.stringify({ action: 'edit', id: 'm1', text: 'Alex hates tea now.' }) } }] }, 'tool_calls'));
      await app.waitForFunction(() => !document.body.classList.contains('streaming'));
      await app.locator('.mem-item', { hasText: 'cat' }).locator('[aria-label="Always send this memory"]').click();
      await expect(app.locator('.mem-item textarea')).toHaveValue(words || 'Alex hates tea now.');
      await outside(app, '#memory-sheet');
      if (words) await asks(app, 'Discard');
      await expect(app.locator('#memory-sheet')).not.toHaveClass(/open/);
    });

  test('Memory: the assistant saves one while you edit: your words and the keyboard stay', async ({ app }) => {
    let held = null;
    await helper(app, (b) => !!b.tools && JSON.stringify(b.messages).includes('REMEMBERIT'), (r) => (held ? r.fulfill(sse({ content: 'Done.' })) : (held = r)));
    await app.fill('#input', 'REMEMBERIT please');
    await app.click('#send-btn');
    await expect.poll(() => !!held).toBe(true);
    await openMemories(app);
    await editFirst(app, '.mem-item', 'Alex likes green tea.');
    await held.fulfill(sse({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'memory', arguments: JSON.stringify({ action: 'add', text: 'Alex plays the drums.' }) } }] }, 'tool_calls'));
    await expect.poll(() => app.evaluate(() => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const q = r.result.transaction('kv').objectStore('kv').get('settings'); q.onsuccess = () => res(q.result?.memories?.length); }; }))).toBe(3);
    await app.waitForTimeout(200);
    await expect(app.locator('.mem-item textarea')).toHaveValue('Alex likes green tea.');
    await expect(app.locator('.mem-item textarea')).toBeFocused();
    await app.locator('.mem-item button', { hasText: 'Save' }).click();
    await expect(app.locator('.mem-text', { hasText: 'green tea' })).toHaveCount(1);
    await expect(app.locator('.mem-text', { hasText: 'drums' })).toHaveCount(1);
  });
});
