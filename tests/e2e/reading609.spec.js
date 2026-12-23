// Decision 609: reading, answering, finding what needs you.
import { test, expect, send, lastRequest, closeSheets, MOCK } from './helpers.js';

const waitIdle = (app) => expect(app.locator('.msg.assistant').last().locator('[aria-label="More"]')).toBeVisible({ timeout: 10000 });
const reply = (app) => app.locator('#messages > .msg.assistant').last();
const more = (app) => reply(app).locator('[aria-label="More"]').click();
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
/** Put chats into storage and start the app again with the first one open. */
const put = async (app, ...convs) => {
  await app.evaluate(
    (list) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          for (const c of list) t.objectStore('conversations').put(c);
          t.oncomplete = () => res();
        };
      }),
    convs,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-title', { hasText: title }).click();
};
/** Select the words of the first list point of the newest reply, as holding a finger on them does. */
const select = (app, selector = '.md li') =>
  app.evaluate((sel) => {
    const node = [...document.querySelectorAll(`#messages > .msg.assistant:last-child ${sel}`)][0];
    const r = document.createRange();
    r.selectNodeContents(node);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  }, selector);
const act = (app, name) => app.locator('#select-bar button', { hasText: name });

test('words selected in a reply: quoted as chips, sent as marked quotes', async ({ app, request }) => {
  await send(app, 'hello');
  await waitIdle(app);
  await expect(app.locator('#select-bar')).toBeHidden();
  await select(app);
  await expect(act(app, 'Quote')).toBeVisible();
  await expect(act(app, 'Add to lorebook')).toHaveCount(0); // not a roleplay
  await act(app, 'Quote').click();
  await expect(app.locator('#select-bar')).toBeHidden();
  await expect(app.locator('#attachments .quote-chip')).toHaveText(/one/);
  await select(app, '.md strong');
  await act(app, 'Quote').click();
  await select(app, '.md li:last-child');
  await act(app, 'Quote').click();
  await expect(app.locator('#attachments .quote-chip')).toHaveCount(3);
  await app.locator('#attachments .quote-chip .file-x').last().click();
  await expect(app.locator('#attachments .quote-chip')).toHaveCount(2);
  await send(app, 'Which of these?');
  await waitIdle(app);
  const said = (await lastRequest(request)).messages.filter((m) => m.role === 'user').at(-1).content;
  expect(said).toBe('> [Quoted from your reply]\n>\n> one\n\n> [Quoted from your reply]\n>\n> bold\n\nWhich of these?');
  await expect(app.locator('#attachments .quote-chip')).toHaveCount(0);
  await expect(app.locator('.msg.user').last().locator('blockquote')).toHaveCount(2);
});

test('ask about the selected words beside the chat, and remember them', async ({ app }) => {
  await send(app, 'hello');
  await waitIdle(app);
  await select(app);
  await act(app, 'Ask about this').click();
  await app.fill('#text-input', 'Why that one?');
  await app.click('#text-ok');
  await expect(app.locator('#btw-panel .btw-body')).toContainText('Why that one?');
  await expect(app.locator('.msg.user')).toHaveCount(1); // not added to the chat
  await app.click('#btw-panel .btw-close');
  await select(app);
  await act(app, 'Remember').click();
  await expect(app.locator('#text-input')).toHaveValue('one');
  await app.fill('#text-input', 'Prefers option one');
  await app.click('#text-ok');
  await app.click('#menu-btn');
  await app.click('#open-memory');
  await expect(app.locator('.sheet.open')).toContainText('Prefers option one');
});

test('the versions of a reply in a list: three more, pick one, delete one', async ({ app }) => {
  await send(app, 'hello');
  await waitIdle(app);
  const first = await reply(app).locator('.md').first().innerText();
  await more(app);
  await expect(app.locator('#mm-more-versions')).toContainText('3 replies');
  await app.click('#mm-more-versions');
  await expect(reply(app).locator('.pager-num')).toHaveText('4/4', { timeout: 30000 });
  await waitIdle(app);
  await reply(app).locator('.pager-num').click();
  const rows = app.locator('#versions-list .version-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.last()).toHaveClass(/current/);
  await rows.first().locator('.search-hit-item').click();
  await expect(app.locator('#versions-sheet')).not.toHaveClass(/open/);
  await expect(reply(app).locator('.pager-num')).toHaveText('1/4');
  expect(await reply(app).locator('.md').first().innerText()).toBe(first);
  // the shown one goes: its neighbour takes its place
  await reply(app).locator('.pager-num').click();
  await rows.first().locator('[aria-label="Delete version 1"]').click();
  await app.locator('#choose-list .menu-item', { hasText: 'Delete' }).click();
  await expect(rows).toHaveCount(3);
  await closeSheets(app);
  await expect(reply(app).locator('.pager-num')).toHaveText('1/3');
  expect(await reply(app).locator('.md').first().innerText()).not.toBe(first);
});

test('Stop ends the whole series', async ({ app }) => {
  await send(app, 'LONGTHINK please');
  await waitIdle(app);
  await more(app);
  await app.click('#mm-more-versions');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#send-btn');
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  await app.waitForTimeout(1500);
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  expect((await app.locator('.pager-num').allInnerTexts()).join()).not.toMatch(/\/[34]/); // no third or fourth one
});

test('Needs you: only there while a chat waits, also after a restart, and it opens that chat', async ({ app }) => {
  await app.click('#menu-btn');
  await expect(app.locator('#needs-btn')).toBeHidden();
  await app.evaluate(() => document.getElementById('scrim').click());
  await app.fill('#input', 'LONGTHINK first chat');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#menu-btn')).toHaveClass(/has-dot/, { timeout: 15000 });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await expect(app.locator('#needs-btn')).toContainText('LONGTHINK first chat');
  await app.click('#needs-btn');
  await expect(app.locator('.msg.user').first()).toContainText('LONGTHINK first chat');
  await app.click('#menu-btn');
  await expect(app.locator('#needs-btn')).toBeHidden();
});

test('Needs you: several chats, what each one came to', async ({ app }) => {
  const old = Date.now() - 1000;
  await put(
    app,
    { id: 'c_bad', title: 'Bad one', createdAt: old, updatedAt: old, messages: [{ role: 'user', content: 'a', at: old }, { role: 'assistant', content: '', error: 'No network', at: old }] },
    { id: 'c_ok', title: 'Good one', createdAt: old, updatedAt: old, messages: [{ role: 'user', content: 'a', at: old }, { role: 'assistant', content: 'All set', at: old }] },
  );
  await app.evaluate(() => localStorage.setItem('ocm.unseen', '["c_bad","c_ok","gone"]'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await expect(app.locator('#needs-btn')).toContainText('2 chats');
  await app.click('#needs-btn');
  const rows = app.locator('#choose-list .menu-item');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('No network');
  await expect(rows.nth(1)).toContainText('All set');
  await rows.nth(2).click(); // mark all as seen
  await expect(app.locator('#needs-btn')).toBeHidden();
});

test.describe('a suggested next message', () => {
  test.use({ appSettings: { prefs: { suggestNext: true } } });
  test('one grey line; a tap puts it in the box and sends nothing', async ({ app }) => {
    await send(app, 'hello');
    await expect(app.locator('#suggest-use')).toHaveText('And what is the second step?', { timeout: 10000 });
    await app.click('#suggest-use');
    await expect(app.locator('#input')).toHaveValue('And what is the second step?');
    await expect(app.locator('#suggest-bar')).toBeHidden();
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await app.fill('#input', '');
    await expect(app.locator('#suggest-bar')).toBeVisible();
    await app.click('#suggest-x');
    await expect(app.locator('#suggest-bar')).toBeHidden();
  });
  test('not in a temporary chat', async ({ app, request }) => {
    await app.click('#menu-btn');
    await app.click('#drawer-temp');
    await send(app, 'hello');
    await app.waitForTimeout(2000);
    await expect(app.locator('#suggest-bar')).toBeHidden();
    expect((await requests(request)).some((r) => /^You guess the next message/.test(r.messages[0].content))).toBe(false);
  });
});
test('no suggestion is asked for unless it is switched on', async ({ app, request }) => {
  await send(app, 'hello');
  await app.waitForTimeout(2000);
  expect((await requests(request)).some((r) => /^You guess the next message/.test(r.messages[0].content))).toBe(false);
});

test('a bookmarked message goes along word for word after the chat was summed up', async ({ app, request }) => {
  const at = Date.now() - 1000;
  const messages = [{ role: 'user', content: 'The locker code is 7719', at, star: at }, { role: 'assistant', content: 'Noted', at }, { role: 'user', content: 'plain old words', at }, { role: 'assistant', content: 'Yes', at }];
  await put(app, { id: 'c_star', title: 'Starred', createdAt: at, updatedAt: at, summary: { text: 'They talked.', upto: 4, at }, messages });
  await open(app, 'Starred');
  await send(app, 'hello');
  const sys = (await lastRequest(request)).messages[0].content;
  expect(sys).toContain('The locker code is 7719');
  expect(sys).not.toContain('plain old words');
});

test.describe('/learn', () => {
  test.use({ appSettings: { prefs: { tools: true, toolWeb: false, toolPython: false } } });
  test('proposes a rule and a memory; only what you approve is kept', async ({ app, request }) => {
    await send(app, 'write a page');
    await waitIdle(app);
    await send(app, 'no, use two spaces, never tabs, and shorter answers please');
    await waitIdle(app);
    await app.fill('#input', '/learn');
    await app.click('#send-btn');
    const items = app.locator('#learn-list .learn-item');
    await expect(items).toHaveCount(2, { timeout: 10000 });
    await expect(items.first().locator('.d-add').last()).toContainText('Use two spaces, never tabs');
    await expect(app.locator('.msg.user')).toHaveCount(2); // the command is not a message
    await items.first().locator('button', { hasText: 'Approve' }).click();
    await expect(items.first()).toContainText('Kept');
    await items.last().locator('button', { hasText: 'Skip' }).click();
    await expect(app.locator('#learn-sheet')).not.toHaveClass(/open/);
    await send(app, 'go on');
    const sent = JSON.stringify((await lastRequest(request)).messages);
    expect(sent).toContain('Use two spaces, never tabs');
    expect(sent).not.toContain('Wants short answers');
  });
});

test('Auto in a group: how many replies is a setting', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await expect(app.locator('#pref-auto-turns')).toHaveValue('10');
  await expect(app.locator('#pref-auto-turns option')).toHaveText(['5', '10', '25', '50']);
  await expect(app.locator('#pref-suggest-next')).not.toBeChecked();
});
