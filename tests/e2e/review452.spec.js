import { test, expect, send, lastRequest, closeSheets } from './helpers.js';

const settingsNow = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get('settings');
          q.onsuccess = () => res(q.result || {});
        };
      }),
  );
const openPersonaEditor = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-list .persona-item:has-text("Assistant")');
  await expect(app.locator('#persona-editor')).toHaveClass(/open/);
};

test('a pasted document that starts with a "# Title" line is sent, not remembered (decision 452)', async ({ app, request }) => {
  await send(app, '# My project\n\nIt does things.\n\n## Install\nnpm i');
  await expect(app.locator('.msg.user')).toHaveCount(1);
  const req = await lastRequest(request);
  expect(req.messages.some((m) => String(m.content).includes('## Install'))).toBe(true);
  expect((await settingsNow(app)).memories || []).toHaveLength(0);
  // one short line is still remembered
  await app.fill('#input', '# Alex likes tea');
  await app.click('#send-btn');
  await expect.poll(async () => ((await settingsNow(app)).memories || []).map((m) => m.text)).toContain('Alex likes tea');
  await expect(app.locator('.msg.user')).toHaveCount(1);
});

test('the persona editor asks before Back or a tap outside throws away what you typed (decision 452)', async ({ app }) => {
  await openPersonaEditor(app);
  // nothing changed: a tap outside just closes it
  await app.locator('#persona-editor').click({ position: { x: 5, y: 5 } });
  await expect(app.locator('#persona-editor')).not.toHaveClass(/open/);
  await closeSheets(app);
  await openPersonaEditor(app);
  await app.fill('#pe-desc', 'a long description I do not want to lose');
  await app.locator('#persona-editor').click({ position: { x: 5, y: 5 } });
  await expect(app.locator('#choose-title')).toHaveText('Discard your changes?');
  await app.locator('#choose-list .menu-item', { hasText: 'Keep editing' }).click();
  await expect(app.locator('#persona-editor')).toHaveClass(/open/);
  await expect(app.locator('#pe-desc')).toHaveValue('a long description I do not want to lose');
  await app.locator('#persona-editor').click({ position: { x: 5, y: 5 } });
  await app.locator('#choose-list .menu-item', { hasText: 'Discard' }).click();
  await expect(app.locator('#persona-editor')).not.toHaveClass(/open/);
  await closeSheets(app);
});

test.describe('a character that speaks first', () => {
  test.use({ appSettings: { personas: [{ id: 'wren', name: 'Wren', description: 'a guide', prompt: 'You are Wren.', card: { first_mes: 'Hello, traveller.' }, avatar: { emoji: '🌿', bg: '#335' } }], defaultPersonaId: 'wren' } });
  test("a chat carried on after the greeting is named after the character, not \"Image\" (decision 452)", async ({ app }) => {
    await expect(app.locator('.msg.assistant')).toHaveCount(1);
    await app.click('#send-btn'); // nothing typed: carry on
    await app.waitForFunction(() => document.querySelectorAll('.msg.assistant').length === 2 && !document.body.classList.contains('streaming'));
    await app.click('#menu-btn');
    await expect(app.locator('.conv-item.active .conv-title')).toContainText('Wren');
    await expect(app.locator('.conv-item.active .conv-title')).not.toContainText('Image');
  });
});

test.describe('two assistants', () => {
  test.use({ appSettings: { personas: [{ id: 'ivy', name: 'Ivy', description: 'my other assistant', prompt: 'You are Ivy.', avatar: { emoji: '🌿', bg: '#335' } }] } });
  test('Settings › Done keeps the persona picked for a chat not started yet (decision 452)', async ({ app }) => {
    await app.click('#persona-name-btn');
    await app.click('#chat-persona-current button:has-text("Change")');
    await app.click('#chat-persona-list .persona-item:has-text("Ivy")');
    await closeSheets(app);
    await expect(app.locator('#persona-name')).toContainText('Ivy');
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('#save-settings');
    await expect(app.locator('#persona-name')).toContainText('Ivy');
  });
});
