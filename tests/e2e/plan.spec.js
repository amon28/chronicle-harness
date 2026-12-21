import { test, expect, send, MOCK, lastRequest } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);

test('ask_user stops the agent with tappable choices and passes your answer back', async ({ app, request }) => {
  await app.fill('#input', 'ASKME build a page');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-question')).toHaveText('Which layout do you want?');
  await expect(app.locator('#ask-options .menu-item')).toHaveText(['Grid', 'List']);
  await app.click('#ask-options .menu-item:has-text("Grid")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(app.locator('.tool-card', { hasText: 'Asked you' })).toBeVisible();
  const tool = (await requests(request)).at(-1).messages.find((m) => m.role === 'tool');
  expect(tool.content).toContain('The user answered: Grid');
});

test('ask_user can be skipped, which tells the model to decide', async ({ app, request }) => {
  await app.fill('#input', 'ASKME build a page');
  await app.click('#send-btn');
  await app.click('#ask-skip');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const tool = (await requests(request)).at(-1).messages.find((m) => m.role === 'tool');
  expect(tool.content).toContain('decide for yourself');
});

test('todo_write shows a progress chip and the list', async ({ app }) => {
  await app.route('**/chat/completions', async (route) => {
    // this test looks at the list as the model left it: the app's to-do check (decision 280) is answered with plain text
    const body = route.request().postDataJSON?.() || {};
    const last = [...(body.messages || [])].reverse().find((m) => m.role === 'user');
    if (/^\[To-do check/.test(String(last?.content || ''))) return route.fulfill({ status: 200, contentType: 'text/event-stream', body: 'data: {"choices":[{"delta":{"content":"Still going."}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' });
    return route.continue();
  });
  await send(app, 'PLANME build a page');
  await expect(app.locator('#todo-btn')).toContainText('1/3');
  await expect(app.locator('#todo-btn')).toContainText('Write the page');
  await expect(app.locator('.tool-card .todo-list li')).toHaveCount(3);
  await app.click('#todo-btn');
  await expect(app.locator('#todo-items li')).toHaveText(['☑ Look at the site', '▶ Write the page', '☐ Test on a phone']);
  await app.click('#todo-clear');
  await expect(app.locator('#todo-btn')).toBeHidden();
});

// Decision 280: a model that finishes with items still open is sent back once to bring the list in line
test('finishing with open to-do items: sent back once, the list is closed, and the chat says why', async ({ app, request }) => {
  await send(app, 'PLANME build a page');
  await expect(app.locator('.steer-note.check-note')).toContainText('📋 2 to-do items were still open – sent back once to update the list');
  await expect(app.locator('#todo-btn')).toBeHidden(); // all done: the chip goes away
  const req = await lastRequest(request);
  const sent = JSON.stringify(req.messages);
  expect(sent).toContain('[To-do check – from the app, not from the user] You are finishing, but your to-do list still has 2 open items');
  // the list in the chat shows it closed
  await expect(app.locator('.msg.assistant').last().locator('.tool-card .todo-list').last()).not.toContainText('▶');
});

test('several questions come as pages with back / next arrows, and one answer goes back', async ({ app, request }) => {
  await app.fill('#input', 'ASKMULTI build a page');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-page')).toHaveText('1 / 3');
  await app.click('#ask-options .menu-item:has-text("Grid")'); // answers and moves on
  await expect(app.locator('#ask-page')).toHaveText('2 / 3');
  await app.click('#ask-prev'); // back: the first answer is still marked
  await expect(app.locator('#ask-options .menu-item.current')).toHaveText('Grid');
  await app.click('#ask-next');
  await app.click('#ask-options .menu-item:has-text("Dark")');
  await expect(app.locator('#ask-page')).toHaveText('3 / 3');
  await app.fill('#ask-other', 'My Site');
  await expect(app.locator('#ask-send')).toHaveText('Send answers');
  await app.click('#ask-send');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const tool = (await requests(request)).at(-1).messages.find((m) => m.role === 'tool');
  expect(tool.content).toContain('Answer: Grid');
  expect(tool.content).toContain('Answer: Dark');
  expect(tool.content).toContain('Answer: My Site');
});

test('a tap outside does not answer; hiding keeps the question, and it belongs to its own chat', async ({ app, request }) => {
  await app.fill('#input', 'ASKME build a page');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  // a tap on the dim area does nothing
  await app.evaluate(() => document.getElementById('ask-sheet').click());
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  // hide it, go to another chat: no question there, the first chat is marked in the list
  await app.click('#ask-hide');
  await expect(app.locator('#ask-chip')).toBeVisible();
  await app.click('#menu-btn');
  await expect(app.locator('#conv-list .ask-mark')).toHaveCount(1);
  await app.click('#drawer-new');
  await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#ask-chip')).toBeHidden();
  // decision 531: ☰ has the question's dot while we are in another chat
  await expect(app.locator('#menu-btn')).toHaveClass(/dot-ask/);
  // back in the first chat the chip is there, and it still works
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-title').first().click();
  await app.click('#ask-chip');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await app.click('#ask-options .menu-item:has-text("List")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const tool = (await requests(request)).at(-1).messages.find((m) => m.role === 'tool');
  expect(tool.content).toContain('The user answered: List');
});
