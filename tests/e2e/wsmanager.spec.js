import { test, expect } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });

async function seed(app) {
  await app.evaluate(async () => {
    const put = (store, v) => new Promise((res) => { const r = indexedDB.open('chronicle'); r.onsuccess = () => { const t = r.result.transaction(store, 'readwrite'); t.objectStore(store).put(v); t.oncomplete = res; }; });
    const enc = (s) => new TextEncoder().encode(s);
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
    await put('conversations', { id: 'wc1', title: 'Aquarium build', createdAt: 1, updatedAt: 5, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: 1 }] });
    await put('conversations', { id: 'wc2', title: 'Notes chat', createdAt: 1, updatedAt: 4, personaId: 'general', messages: [{ role: 'user', content: 'yo', at: 1 }] });
    await put('workspaces', { id: 'wc1', files: { 'output/aquarium/index.html': { data: enc('<h1>Fish</h1>'), mtime: Date.now() }, 'output/aquarium/style.css': { data: enc('h1{color:red}'), mtime: Date.now() - 1000 }, 'output/chart.png': { data: png, mtime: Date.now() - 5000 }, 'readme.md': { data: enc('# hello'), mtime: Date.now() - 9000 } } });
    await put('workspaces', { id: 'wc2', files: { 'todo.txt': { data: enc('milk'), mtime: Date.now() } } });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}

test('Workspace manager: browse chats and folders, search, preview, select and delete', async ({ app }) => {
  await seed(app);
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  const rows = app.locator('#wsm-list .wsm-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Notes chat' })).toContainText('1 file');
  await expect(rows.filter({ hasText: 'Aquarium build' })).toContainText('4 files');
  // into the chat, then into folders
  await rows.filter({ hasText: 'Aquarium build' }).locator('.wsm-open').click();
  await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['output', 'readme.md']);
  await app.locator('#wsm-list .wsm-row', { hasText: 'output' }).locator('.wsm-open').click();
  await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['aquarium', 'chart.png']);
  await expect(app.locator('#wsm-crumbs')).toContainText('output');
  await app.locator('#wsm-list .wsm-row', { hasText: 'aquarium' }).locator('.wsm-open').click();
  // preview a page from here
  await app.locator('#wsm-list .wsm-row', { hasText: 'index.html' }).locator('.wsm-open').click();
  await expect(app.locator('#preview-title')).toHaveText('output/aquarium/index.html');
  await expect(app.locator('#preview-html')).toBeVisible();
  await app.click('#preview-sheet [data-close]');
  // search across everything
  await app.fill('#wsm-search', 'chart');
  await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['output/chart.png']); // searches inside this chat
  await app.fill('#wsm-search', '');
  await app.click('.wsm-crumb:has-text("Workspace")');
  await app.fill('#wsm-search', 'todo');
  await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['todo.txt']); // …or across all chats
  await app.fill('#wsm-search', '');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Aquarium build' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'output' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'aquarium' }).locator('.wsm-open').click();
  // select the folder and delete it
  await app.click('#wsm-select');
  await app.locator('#wsm-list .wsm-row', { hasText: 'style.css' }).locator('input').check();
  await expect(app.locator('#wsm-count')).toContainText('1 file selected');
  app.once('dialog', (d) => d.accept());
  await app.click('#wsm-del');
  await expect(app.locator('#wsm-list .wsm-title')).toHaveText(['index.html']);
});

test('a text file can be copied whole from its preview', async ({ app, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await seed(app);
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Aquarium build' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'readme.md' }).locator('.wsm-open').click();
  await expect(app.locator('#preview-copy')).toBeVisible();
  await app.click('#preview-copy');
  await expect(app.locator('#toast')).toContainText('Copied');
  // a picture has no text to copy
  await app.click('#preview-sheet [data-close]');
  await app.locator('#wsm-list .wsm-row', { hasText: 'output' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'chart.png' }).locator('.wsm-open').click();
  await expect(app.locator('#preview-copy')).toBeHidden();
});

test('a file can be kept on the phone: Download into Download/Chronicle, or Save as… anywhere', async ({ app }) => {
  await seed(app);
  await app.evaluate(() => {
    globalThis.__saved = [];
    globalThis.__ocmPhoneFolder = {
      saveToDownloads: async (o) => (globalThis.__saved.push({ how: 'downloads', ...o }), { name: o.name, folder: 'Download/Chronicle' }),
      saveCached: async (o) => (globalThis.__saved.push(o), { saved: true, name: o.name }),
    };
  });
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Notes chat' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'todo.txt' }).locator('.wsm-open').click();
  await app.click('#preview-download');
  await expect(app.locator('.toast').last()).toContainText('Saved to Download/Chronicle/todo.txt');
  await app.click('#preview-saveas');
  await expect(app.locator('.toast').last()).toContainText('Saved todo.txt');
  const saved = await app.evaluate(() => globalThis.__saved);
  expect(saved.map((s) => s.how)).toEqual(['downloads', 'as']);
  expect(saved[0]).toMatchObject({ name: 'todo.txt', mime: 'text/plain' });
  expect(atob(saved[0].data)).toBe('milk');
  // while Android asks where to, the file itself is not in the message (it would count as the app's saved state)
  expect(saved[1]).toEqual({ how: 'as', name: 'todo.txt', mime: 'text/plain', size: 4, path: expect.stringMatching(/^share\/save\//) });
});

// Decision 278: a picture opens in a full-screen viewer – see-through black, centred, buttons below, zoomable
test('a picture opens in a viewer: centred on black, buttons below it, zoom in / out / fit', async ({ app }) => {
  await seed(app);
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Aquarium build' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'output' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'chart.png' }).locator('.wsm-open').click();
  const sheet = app.locator('#preview-sheet');
  await expect(sheet).toHaveClass(/img-view/);
  expect(await sheet.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgba(0, 0, 0, 0.88)');
  const stage = await app.locator('#preview-stage').boundingBox();
  const actions = await app.locator('#preview-actions').boundingBox();
  expect(actions.y).toBeGreaterThan(stage.y + stage.height - 1); // the buttons are below the picture
  await expect(app.locator('#preview-zoom-level')).toHaveText('100%');
  await app.click('#preview-zoom-in');
  await expect(app.locator('#preview-zoom-level')).toHaveText('150%');
  expect(await app.locator('#preview-img').evaluate((e) => e.style.transform)).toContain('scale(1.5)');
  // the mouse wheel zooms too
  const box = await app.locator('#preview-stage').boundingBox();
  await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await app.mouse.wheel(0, -100);
  await expect(app.locator('#preview-zoom-level')).toHaveText('180%');
  await app.click('#preview-zoom-fit');
  await expect(app.locator('#preview-zoom-level')).toHaveText('100%');
  // once the picture is gone (a text file shown), the sheet is the plain one again
  await app.evaluate(() => (document.querySelector('#preview-img').hidden = true));
  await expect(sheet).not.toHaveClass(/img-view/);
  await expect(app.locator('#preview-zoom')).toBeHidden();
});

// Decision 364: a picture in the viewer can be copied to the clipboard; a text file has no such button
test('a picture in the viewer is copied to the clipboard', async ({ app }) => {
  await seed(app);
  await app.evaluate(() => (globalThis.__ocmClip = { copyImage: async (o) => void (globalThis.__copied = o) }));
  await app.click('#menu-btn');
  await app.click('#open-wsm');
  await app.locator('#wsm-list .wsm-row', { hasText: 'Aquarium build' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'output' }).locator('.wsm-open').click();
  await app.locator('#wsm-list .wsm-row', { hasText: 'chart.png' }).locator('.wsm-open').click();
  await expect(app.locator('#preview-copyimg')).toBeVisible();
  await expect(app.locator('#preview-copy')).toBeHidden();
  await app.click('#preview-copyimg');
  await expect(app.locator('#toast')).toContainText('Copied the picture');
  const copied = await app.evaluate(() => globalThis.__copied);
  expect(copied.name).toBe('chart.png');
  expect(atob(copied.base64).slice(1, 4)).toBe('PNG');
  // the phone refusing it says so
  await app.evaluate(() => (globalThis.__ocmClip.copyImage = async () => { throw new Error('no room'); }));
  await app.click('#preview-copyimg');
  await expect(app.locator('#toast')).toContainText('Could not copy the picture: no room');
});
