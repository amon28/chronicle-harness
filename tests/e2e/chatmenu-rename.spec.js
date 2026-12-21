import { test, expect, send } from './helpers.js';

// decision 537: "remove folder here, write my next message, rename it with AI move it to rename. When I rename there will
// be a textbox right? right inside there will be like a star symbol or ai symbol. Pressing it will generate a new name."
test("the chat's ⋮: no folder, no write-my-next-message, no separate AI name – ✨ in the rename box suggests one", async ({ app }) => {
  await send(app, 'NAMEME plan my aquarium');
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  for (const id of ['#cm-folder', '#cm-impersonate', '#cm-autoname']) await expect(app.locator(id)).toHaveCount(id === '#cm-folder' ? 1 : 0);
  await expect(app.locator('#cm-folder')).toBeHidden(); // still in the chat list's menu
  await expect(app.locator('#chat-menu .cm-item:visible', { hasText: 'Write my next message' })).toHaveCount(0);
  // rename: ✨ inside the box puts a suggestion in it; nothing is saved until Save
  await app.click('#cm-rename');
  const box = app.locator('#cm-rename-input');
  const before = await box.inputValue();
  await expect(app.locator('#cm-rename-ai')).toBeEnabled();
  await app.click('#cm-rename-ai');
  await expect(box).toHaveValue('Aquarium Planning Notes');
  await expect(app.locator('#chat-title, .head-text').first()).not.toContainText('Aquarium Planning Notes');
  await app.click('#cm-rename-save');
  await app.click('#menu-btn');
  await expect(app.locator('.conv-item.active')).toContainText('Aquarium Planning Notes');
  expect(before).not.toBe('Aquarium Planning Notes');
  // the chat list's menu keeps "move to a folder"
  await app.click('.conv-item.active .conv-more');
  await expect(app.locator('#cm-folder')).toBeVisible();
});

test('✨ waits for a reply to name the chat from', async ({ app }) => {
  await app.click('#chat-more-btn');
  await app.click('#cm-rename');
  await expect(app.locator('#cm-rename-ai')).toBeDisabled();
});
