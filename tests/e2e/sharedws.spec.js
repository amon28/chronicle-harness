import { test, expect, send } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });

const openMenuOf = async (app, title) => {
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: title }).locator('.conv-more').click();
};
const pickWs = async (app, label) => {
  await app.click('#ws-where-change');
  await app.locator('#choose-list .menu-item', { hasText: label }).click();
};

// decision 546: "I want to start another agent… I can't go back to the old workspace from the other agent"
test('another chat can work in a chat’s workspace, switch back to its own, and keeps it when the first chat is deleted', async ({ app }) => {
  await send(app, 'first agent hello');
  const titleA = 'first agent hello';
  // ⋮ › New chat in this workspace
  await openMenuOf(app, titleA);
  await app.click('#cm-new-here');
  await expect(app.locator('#messages .msg.user')).toHaveCount(0);
  // the new chat writes a file: it lands in the first chat's workspace
  await send(app, 'SLOWTOOL write me a file');
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  await expect(app.locator('#files-btn')).toContainText('⇄');
  await app.click('#files-btn');
  await expect(app.locator('#ws-where-name')).toContainText(`the workspace of “${titleA}”`);
  await expect(app.locator('#ws-where-note')).toContainText('Shared with 1 other chat');
  await expect(app.locator('#ws-list')).toContainText('slow.txt');
  // back to its own: empty
  await pickWs(app, 'This chat’s own workspace');
  await expect(app.locator('#ws-where-name')).toHaveText('this chat’s own');
  await expect(app.locator('#ws-list')).not.toContainText('slow.txt');
  // and to the first chat's again, from the list
  await pickWs(app, `⇄ ${titleA}`);
  await expect(app.locator('#ws-list')).toContainText('slow.txt');
  await app.click('#files-sheet [data-close]');
  // the first chat sees the file the other one wrote
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: titleA }).locator('.conv-title').click();
  await expect(app.locator('#files-btn')).toContainText('📁 1');
  await expect(app.locator('#files-btn')).not.toContainText('⇄');
  // deleting the first chat keeps the files the other one works in
  let asked = '';
  app.once('dialog', (d) => ((asked = d.message()), d.accept()));
  await openMenuOf(app, titleA);
  await app.click('#cm-delete');
  await expect(app.locator('#conv-list .conv-item', { hasText: titleA })).toHaveCount(0);
  expect(asked).toContain('Its files stay: 1 other chat works in them.');
  await app.locator('#conv-list .conv-item', { hasText: 'SLOWTOOL' }).locator('.conv-title').click();
  await app.click('#files-btn');
  await expect(app.locator('#ws-list')).toContainText('slow.txt');
  await expect(app.locator('#ws-where-name')).toContainText('the workspace of “SLOWTOOL');
});

// decision 547: "let me create my own workspace"
test('a workspace of your own: made by name, kept, renamed, shared and deleted', async ({ app }) => {
  await send(app, 'start here');
  // no files yet, so no 📁 chip: ⋮ › More › Files & workspace…
  await expect(app.locator('#files-btn')).toBeHidden();
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-workspace');
  await app.click('#ws-where-change');
  await expect(app.locator('#choose-list .menu-item').first()).toContainText('New workspace…'); // first, not under the list
  await app.locator('#choose-list .menu-item', { hasText: 'New workspace…' }).click();
  await app.fill('#text-input', 'Website');
  await app.click('#text-ok');
  await expect(app.locator('#ws-where-name')).toHaveText('“Website”');
  await expect(app.locator('#ws-where-rename')).toBeVisible();
  await app.click('#files-sheet [data-close]');
  // the chat writes into it
  await send(app, 'SLOWTOOL write me a file');
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  // kept after a restart, by name (once it is saved)
  await expect.poll(() => app.evaluate(() => new Promise((ok) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const q = r.result.transaction('wsfiles').objectStore('wsfiles').getAllKeys();
      q.onsuccess = () => ok(q.result.some((k) => String(k).startsWith('ws-')));
    };
  }))).toBe(true);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: 'start here' }).locator('.conv-title').click();
  await expect(app.locator('#files-btn')).toContainText('📁 1 ⇄');
  await app.click('#files-btn');
  await expect(app.locator('#ws-where-name')).toHaveText('“Website”');
  await expect(app.locator('#ws-list')).toContainText('slow.txt');
  await app.click('#ws-where-rename');
  await app.fill('#text-input', 'Site');
  await app.click('#text-ok');
  await expect(app.locator('#ws-where-name')).toHaveText('“Site”');
  await app.click('#files-sheet [data-close]');
  // a second chat in it, from the menu
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: 'start here' }).locator('.conv-more').click();
  await app.click('#cm-new-here');
  await send(app, 'second chat here');
  await app.click('#files-btn');
  await expect(app.locator('#ws-where-name')).toHaveText('“Site”');
  await expect(app.locator('#ws-where-note')).toContainText('Shared with 1 other chat');
  await expect(app.locator('#ws-list')).toContainText('slow.txt');
  // in the list of another chat's Change…, with its count, also once deleted chats are gone
  await app.click('#ws-where-change');
  await expect(app.locator('#choose-list .menu-item', { hasText: '🗂 Site' })).toContainText('in use');
  await app.locator('#choose-sheet [data-close]').click(); // back to the files sheet
  // deleted: both chats back to their own (empty) files
  let asked = '';
  app.once('dialog', (d) => ((asked = d.message()), d.accept()));
  await app.click('#ws-where-delete');
  await expect(app.locator('#ws-where-name')).toHaveText('this chat’s own');
  expect(asked).toContain('The 2 chats in it go back to their own files.');
  await expect(app.locator('#ws-list')).not.toContainText('slow.txt');
  await app.click('#ws-where-change');
  await expect(app.locator('#choose-list .menu-item', { hasText: 'Site' })).toHaveCount(0);
});
