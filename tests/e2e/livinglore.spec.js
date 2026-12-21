import { test, expect, send, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

// decision 290: the living lorebook – entries for what the story introduced, updates for what changed, in the chat's own
// lorebook, shown under the reply with Undo
test.use({ appSettings: { prefs: { livingLore: true, storyMemory: false, learn: false } } });
const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const helperCalls = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && String(r.messages[0].content).startsWith("You keep a roleplay's lorebook")).length;

test('the story fills its own lorebook, shows what changed, and Undo takes it back', async ({ app, request }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'Who lives here?');
  expect(await helperCalls(request)).toBe(0); // every second reply
  await send(app, 'Tell me about the miller.');
  const note = app.locator('.msg.assistant').last().locator('.lore-note');
  await expect(note).toContainText('📖 Lorebook: added Daniel', { timeout: 15000 });
  // it is in the chat's own lorebook, which the next replies get
  await app.click('#persona-name-btn');
  await app.click('#living-box summary');
  await expect(app.locator('#living-on')).toBeChecked();
  await expect(app.locator('#living-list')).toContainText('Daniel');
  await expect(app.locator('#living-list')).toContainText('the miller who lives by the river');
  // update now: what changed about him
  await app.click('#living-update');
  await expect(app.locator('#living-list')).toContainText('He hurt his arm at the mill');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await expect(note).toContainText('added Daniel · updated Daniel');
  // Undo puts the lorebook back as it was before this reply's changes
  await note.locator('.act').click();
  await expect(app.locator('.msg.assistant').last().locator('.lore-note')).toHaveCount(0);
  await app.click('#persona-name-btn');
  await app.click('#living-box summary');
  await expect(app.locator('#living-list')).not.toContainText('Daniel');
});

// decision 558: "when I also redo/regenerate/edit previous message in rp. The living lorebook keeps its new details from
// those messages." The lorebook follows the reply you see: retried, its entries go; swiped back, they come back;
// deleted, they go.
test('a retried reply takes its lorebook entries with it; swiped back, they return; deleted, they go', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'Who lives here?');
  await send(app, 'Tell me about the miller.');
  const reply = () => app.locator('#messages > .msg.assistant').last();
  await expect(reply().locator('.lore-note')).toContainText('added Daniel', { timeout: 15000 });
  const lore = async () => {
    await app.click('#persona-name-btn');
    await app.evaluate(() => (document.querySelector('#living-box').open = true)); // open, whether it was or not
    const t = await app.locator('#living-list').innerText();
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    return t;
  };
  expect(await lore()).toContain('Daniel');
  // retried: the new reply has not added him (every second reply), and the old one's entry is gone
  await reply().locator('.act-more').click();
  await app.click('#mm-retry');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await expect(reply().locator('.pager-num')).toHaveText('2/2');
  await expect(reply().locator('.lore-note')).toHaveCount(0);
  expect(await lore()).not.toContain('Daniel');
  // ‹ back to the reply that added him: he is back
  await reply().locator('.pager-btn >> nth=0').click();
  await expect(reply().locator('.pager-num')).toHaveText('1/2');
  await expect(reply().locator('.lore-note')).toContainText('added Daniel');
  expect(await lore()).toContain('Daniel');
  // deleted: gone again
  app.once('dialog', (d) => d.accept());
  await reply().locator('.act-more').click();
  await app.click('#mm-delete');
  await expect.poll(lore).not.toContain('Daniel');
});
