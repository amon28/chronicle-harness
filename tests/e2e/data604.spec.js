// Decision 604: a review of the user's data. What only the app on the screen can show; the rest is in
// tests/unit/{data604,chatimport604,cardround604,tokenize604}.test.js
import { test, expect, closeSheets } from './helpers.js';

const kv = (app, key) =>
  app.evaluate(
    (key) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get(key);
          q.onsuccess = () => res(q.result ?? null);
        };
      }),
    key,
  );
const put = (app, store, value, key) =>
  app.evaluate(
    ({ store, value, key }) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction(store, 'readwrite');
          const s = t.objectStore(store);
          if (key) s.put(value, key);
          else s.put(value);
          t.oncomplete = res;
        };
      }),
    { store, value, key },
  );
const press = (app, sel) => app.evaluate((s) => document.querySelector(s).click(), sel);
const pick = (app, name) => app.locator('.empty .persona-pick[data-pid]', { hasText: name }).first();
const hold = async (app, node) => {
  await app.waitForTimeout(400); // the start screen is drawn once more just after the start
  const b = await node.boundingBox();
  await app.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await app.mouse.down();
  await app.waitForTimeout(500);
  await app.mouse.up();
  await expect(app.locator('#hold-menu')).toHaveClass(/open/);
};

test.describe('the menu of a held character', () => {
  const look = { cast: [{ name: 'Rose', words: 'red hair', pics: ['cp_rose0001'] }] };
  test.use({
    appSettings: {
      personas: [
        { id: 'ivy', name: 'Ivy', description: 'first', prompt: 'You are Ivy.', avatar: { emoji: '🌿', bg: '#335' } },
        { id: 'wren', name: 'Wren', description: 'second', prompt: 'You are Wren.', look, avatar: { emoji: '🐦', bg: '#533' } },
      ],
      defaultPersonaId: 'ivy',
    },
  });
  test('⭐ Use for new chats: a new chat does start with it, also after a restart', async ({ app }) => {
    await hold(app, pick(app, 'Wren'));
    await expect(app.locator('#hm-default')).toHaveText('⭐ Use for new chats');
    await app.click('#hm-default');
    await expect.poll(async () => (await kv(app, 'settings'))?.defaultPersonaId).toBe('wren');
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect(app.locator('#persona-name')).toContainText('Wren');
    await hold(app, pick(app, 'Wren'));
    await expect(app.locator('#hm-default')).toHaveText('⭐ Used for new chats');
  });
  test('Duplicate, then delete the copy: the original keeps its cast’s pictures', async ({ app }) => {
    await put(app, 'kv', 'data:image/png;base64,AAAA', 'art:cp_rose0001');
    await hold(app, pick(app, 'Wren'));
    await app.click('#hm-copy');
    await expect(pick(app, 'Wren (copy)')).toBeVisible();
    app.once('dialog', (d) => d.accept());
    await hold(app, pick(app, 'Wren (copy)'));
    await app.click('#hm-delete');
    await expect(pick(app, 'Wren (copy)')).toHaveCount(0);
    await app.waitForTimeout(500); // the pictures go after it
    expect(await kv(app, 'art:cp_rose0001')).toBeTruthy();
  });
});

test.describe('the workspace manager', () => {
  test.use({ appSettings: { prefs: { tools: true }, workspaces: [{ id: 'ws-site1', name: 'Website', createdAt: 1 }] } });
  const seed = async (app) => {
    await app.evaluate(async () => {
      const put = (store, v) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction(store, 'readwrite'); t.objectStore(store).put(v); t.oncomplete = res; }; });
      const f = (s) => ({ data: new TextEncoder().encode(s), mtime: Date.now() });
      await put('conversations', { id: 'wc1', title: 'Two files', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: 1 }] });
      await put('workspaces', { id: 'wc1', files: { 'a.txt': f('mine'), 'workspace/a.txt': f('unzipped') } });
      await put('workspaces', { id: 'ws-site1', files: { 'index.html': f('<h1>Hi</h1>') } });
      await put('workspaces', { id: 'gone1', files: { 'left.txt': f('left') } });
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('#open-wsm');
  };
  const row = (app, text) => app.locator('#wsm-list .wsm-row', { hasText: text });
  test('a file in a folder called workspace: deleting it leaves the one beside it', async ({ app }) => {
    await seed(app);
    await row(app, 'Two files').locator('.wsm-open').click();
    await row(app, 'workspace').locator('.wsm-open').click();
    await app.click('#wsm-select');
    await row(app, 'a.txt').locator('input').check();
    app.once('dialog', (d) => d.accept());
    await app.click('#wsm-del');
    await app.locator('.wsm-crumb', { hasText: 'Two files' }).click();
    await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['a.txt']);
  });
  test('a workspace you made has its name and no chat to open; only a deleted chat’s files say so', async ({ app }) => {
    await seed(app);
    await expect(row(app, 'Website')).toHaveCount(1);
    await expect(row(app, 'Deleted chat')).toHaveCount(1);
    await row(app, 'Website').locator('.wsm-open').click();
    await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['index.html']);
    await expect(app.locator('#wsm-chat')).toBeHidden();
  });
});

test.describe('an editor in a sheet asks before it throws away what you typed', () => {
  test.use({
    appSettings: {
      lorebooks: [{ id: 'lb1', name: 'Glade', scanDepth: 4, budgetTokens: 2048, recursive: true, entries: [{ id: 'le_1', name: '', keys: ['glade'], secondaryKeys: [], content: 'A clearing.', enabled: true }] }],
    },
  });
  // [what opens the sheet, the sheet, what opens the editor, a field, its Back button, the list]
  const EDITORS = [
    ['#open-providers', '#prov-sheet', '#prov-add-custom', '#pv-name', '#pv-back', '#prov-main'],
    ['#open-me', '#me-sheet', '#me-new', '#me-desc', '#me-back', '#me-main'],
    ['#settings-lorebooks', '#lore-sheet', '#lb-list .persona-item', '#lb-entries textarea', '#lb-back', '#lb-main'],
    ['#settings-snippets', '#snippets-sheet', '#snip-new', '#snip-text', '#snip-back', '#snip-main'],
    ['#settings-recipes', '#recipes-sheet', '#rc-new', '#rc-text', '#rc-back', '#rc-main'],
  ];
  const answer = (app, what) => app.locator('#choose-list .menu-item', { hasText: what }).click();
  for (const [open, sheet, edit, field, back, list] of EDITORS) {
    test(`${sheet}: Back, ✕ and a tap outside`, async ({ app }) => {
      await press(app, open);
      await expect(app.locator(sheet)).toHaveClass(/open/);
      // nothing typed: Back just goes to the list
      await press(app, edit);
      await app.waitForTimeout(500);
      await app.click(back);
      await expect(app.locator(list)).toBeVisible();
      // typed: Back asks, Keep editing keeps it
      await press(app, edit);
      await app.fill(field, 'something long that Alex typed');
      await app.click(back);
      await expect(app.locator('#choose-title')).toHaveText('Discard your changes?');
      await answer(app, 'Keep editing');
      await expect(app.locator(field)).toHaveValue('something long that Alex typed');
      // so do ✕ and a tap outside
      await app.click(`${sheet} [data-close]`);
      await answer(app, 'Keep editing');
      await expect(app.locator(sheet)).toHaveClass(/open/);
      await app.locator(sheet).click({ position: { x: 5, y: 5 } });
      await answer(app, 'Keep editing');
      await expect(app.locator(field)).toHaveValue('something long that Alex typed');
      // Discard: the list, and what was typed is gone
      await app.click(back);
      await answer(app, 'Discard');
      await expect(app.locator(list)).toBeVisible();
      await press(app, edit);
      await expect(app.locator(field)).not.toHaveValue('something long that Alex typed');
      await closeSheets(app);
      await expect(app.locator(sheet)).not.toHaveClass(/open/);
    });
  }
  test('Save does not ask', async ({ app }) => {
    await press(app, '#settings-lorebooks');
    await app.click('#lb-list .persona-item');
    await app.fill('#lb-entries textarea', 'A wide clearing.');
    await app.click('#lb-save');
    await expect(app.locator('#lb-main')).toBeVisible();
    await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
    await expect.poll(async () => (await kv(app, 'settings'))?.lorebooks?.[0]?.entries?.[0]?.content).toBe('A wide clearing.');
  });
});
