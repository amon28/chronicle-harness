import { test, expect, send } from './helpers.js';

test('a chat keeps writing while you use another one; spinner while busy, blue dot when it finishes', async ({ app }) => {
  // chat A: a slow reply
  await app.fill('#input', 'LONGTHINK first chat');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  // leave it: new chat B, ask something there
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('body')).not.toHaveClass(/streaming/); // this (new) chat is idle: the send button is normal
  await send(app, 'hello from chat B');
  await expect(app.locator('.msg.assistant').last()).not.toBeEmpty();
  const usageB = await app.locator('#usage').textContent(); // B's numbers: A finishing in the background must not change them (256)
  // A is still busy: spinner beside its name
  await app.click('#menu-btn');
  const a = app.locator('#conv-list .conv-item', { hasText: 'LONGTHINK first chat' });
  await expect(a.locator('.run-spin')).toBeVisible();
  await app.evaluate(() => document.getElementById('scrim').click());
  await expect(app.locator('#menu-btn')).not.toHaveClass(/has-dot/); // still writing: nothing new yet
  // when it finishes while we are in B: blue dot – on ☰ too (decision 531), without opening the list
  await expect(app.locator('#menu-btn')).toHaveClass(/has-dot/, { timeout: 15000 });
  await expect(app.locator('#menu-btn')).not.toHaveClass(/dot-ask/);
  await app.click('#menu-btn');
  await expect(a.locator('.unseen-dot')).toBeVisible();
  await expect(a.locator('.run-spin')).toHaveCount(0);
  expect(await app.locator('#usage').textContent()).toBe(usageB);
  // open A: its reply is complete and the dot goes away
  await a.locator('.conv-title').click();
  await expect(app.locator('#messages > .msg.assistant')).toHaveCount(1);
  await expect(app.locator('.msg.assistant').last()).not.toBeEmpty();
  await expect(app.locator('.msg.user').first()).toContainText('LONGTHINK first chat');
  await expect(app.locator('#menu-btn')).not.toHaveClass(/has-dot/); // seen: gone from ☰
  await app.click('#menu-btn');
  await expect(a.locator('.unseen-dot')).toHaveCount(0);
});

// decision 531: "Sometimes when the agent is working I go to the roleplay section" – the dot on ☰ says it finished
test('an agent chat that finishes while you are in Roleplay puts a dot on the menu button', async ({ app }) => {
  await app.fill('#input', 'LONGTHINK agent work');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.evaluate(() => document.getElementById('scrim').click());
  await expect(app.locator('body')).toHaveClass(/mode-rp/);
  await expect(app.locator('#menu-btn')).toHaveClass(/has-dot/, { timeout: 15000 });
  await expect(app.locator('#menu-btn')).toHaveAttribute('aria-label', 'Menu – a chat has a new reply');
});

// decision 545: "when a chat replied but it is in a folder there is no circle" – a shut folder shows its chat's mark,
// and the Chats / Roleplay tab holding the chat has the dot too
test('a chat in a shut folder that finishes elsewhere marks the folder and its tab', async ({ app }) => {
  await app.fill('#input', 'LONGTHINK folder work');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
  await app.click('#cm-folder');
  await app.fill('#cm-folder-new', 'Work');
  await app.click('#cm-folder-add');
  const folder = app.locator('.folder-row', { hasText: 'Work' });
  await folder.locator('.folder-title').click(); // shut it
  await expect(app.locator('.conv-item.in-folder')).toHaveCount(0);
  await expect(folder.locator('.run-spin')).toBeVisible(); // writing, seen on the shut folder
  // go to Roleplay while it works, from another chat (the one left open there would be opened again: decision 750)
  await app.click('#drawer-new');
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.evaluate(() => document.getElementById('scrim').click());
  await expect(app.locator('#menu-btn')).toHaveClass(/has-dot/, { timeout: 15000 });
  await app.click('#menu-btn');
  await expect(app.locator('.mode-tab[data-mode="chat"]')).toHaveClass(/has-dot/);
  await expect(app.locator('.mode-tab[data-mode="rp"]')).not.toHaveClass(/has-dot/);
  await app.click('.mode-tab[data-mode="chat"]');
  await expect(folder.locator('.unseen-dot')).toBeVisible();
  // opened, the folder's chats show their own marks instead
  await folder.locator('.folder-title').click();
  await expect(folder.locator('.unseen-dot')).toHaveCount(0);
  await expect(app.locator('.conv-item.in-folder .unseen-dot')).toBeVisible();
  // seen: every dot goes
  await app.locator('.conv-item.in-folder .conv-title').click();
  await expect(app.locator('#menu-btn')).not.toHaveClass(/has-dot/);
  await expect(app.locator('.mode-tab.has-dot')).toHaveCount(0);
});
