import { test, expect, lastRequest, closeSheets } from './helpers.js';

// decision 304: UI clean-up phase 2 – group chats have "This chat", Settings search reaches the sheets it opens,
// a sheet opened over another stacks on it, lorebooks are a tap away, and the prefs that had no setting have one
const putConv = (app, conv) =>
  app.evaluate(async (conv) => {
    await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const tx = r.result.transaction('conversations', 'readwrite');
        tx.objectStore('conversations').put(conv);
        tx.oncomplete = res;
      };
    });
  }, conv);
const settingsNow = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get('settings');
          q.onsuccess = () => res(q.result);
        };
      }),
  );
const openSettings = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
};

test('a group chat has its own settings: from the chat menu and from the group editor; its author’s note is sent', async ({ app, request }) => {
  const t = Date.now();
  await putConv(app, { id: 'g1', title: 'Group RP', createdAt: t, updatedAt: t, personaId: 'roleplay', group: { members: ['roleplay', 'narrator'], mode: 'all', name: '', scenario: '' }, messages: [{ role: 'user', content: 'hi all', at: t }, { role: 'assistant', content: 'hello', personaId: 'roleplay', model: 'glm-5.3', at: t }] });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.click('.conv-title:has-text("Group RP")');
  // the name button still opens the group editor, which links to the chat's settings
  await app.click('#persona-name-btn');
  await expect(app.locator('#group-sheet')).toHaveClass(/open/);
  await app.click('#ge-chat');
  await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
  await expect(app.locator('#chat-persona-box')).toBeHidden(); // a group has members, not one persona
  await expect(app.locator('#chat-prompt-box')).toBeHidden();
  await expect(app.locator('#chat-make-group')).toHaveText('👥 Members');
  await expect(app.locator('#group-sheet')).toHaveClass(/open/); // still under it, as it was
  await expect(app.locator('#chat-proactive')).toBeHidden(); // a group never writes first
  await app.click('#chat-make-group'); // back to the members
  await expect(app.locator('#chat-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#group-sheet')).toHaveClass(/open/);
  await closeSheets(app);
  // the chat menu's settings item opens the same page
  await app.click('#chat-more-btn');
  await app.click('#cm-settings');
  await expect(app.locator('#chat-sheet')).toHaveClass(/open/);
  await expect(app.locator('#chat-persona-box')).toBeHidden();
  await app.click('#chat-sheet summary:has-text("Author\'s note")');
  await app.fill('#an-text', 'GROUPNOTE keep it short');
  await app.dispatchEvent('#an-text', 'change');
  await closeSheets(app);
  await app.fill('#input', 'go on');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  const req = await lastRequest(request);
  expect(JSON.stringify(req.messages)).toContain('GROUPNOTE keep it short');
});

test('Settings search finds settings inside the sheets Settings opens, and opens them over Settings', async ({ app }) => {
  await openSettings(app);
  await app.fill('#set-search', 'token budget');
  const hit = app.locator('#set-results .set-result', { hasText: 'Daily token budget' });
  await expect(hit).toContainText('📊 Usage');
  await hit.click();
  await expect(app.locator('#usage-sheet')).toHaveClass(/open/);
  await expect(app.locator('#settings-sheet')).toHaveClass(/open/); // still under it
  // the newest sheet is on top
  const z = await app.evaluate(() => [getComputedStyle(document.querySelector('#usage-sheet')).zIndex, getComputedStyle(document.querySelector('#settings-sheet')).zIndex].map(Number));
  expect(z[0]).toBeGreaterThan(z[1]);
  await app.click('#usage-sheet [data-close]');
  await app.click('#set-back'); // the result opened its page; the search is on the menu
  await app.fill('#set-search', 'facts sent');
  await app.locator('#set-results .set-result', { hasText: 'Facts sent per message' }).click();
  await expect(app.locator('#memory-sheet')).toHaveClass(/open/);
});

test('📚 Lorebooks opens over the persona editor without losing its edits; a new lorebook shows in its list', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-new');
  await expect(app.locator('#persona-editor')).toHaveClass(/open/);
  await app.fill('#pe-name', 'Unsaved Wren');
  await app.click('#pe-lore-edit');
  await expect(app.locator('#lore-sheet')).toHaveClass(/open/);
  await expect(app.locator('#persona-editor')).toHaveClass(/open/);
  // on top though later in the page: what Back closes first is the highest layer
  const z = await app.evaluate(() => ['#lore-sheet', '#persona-editor'].map((x) => Number(getComputedStyle(document.querySelector(x)).zIndex)));
  expect(z[0]).toBeGreaterThan(z[1]);
  await app.click('#lb-new');
  await app.fill('#lb-name', 'Wren World');
  await app.click('#lb-save');
  // Save goes back to the character (decision 442), and the lorebook made for it is its lorebook now
  await expect(app.locator('#lore-sheet')).not.toHaveClass(/open/);
  await expect(app.locator('#pe-name')).toHaveValue('Unsaved Wren');
  await expect(app.locator('#pe-lorebook option', { hasText: 'Wren World' })).toHaveCount(1);
  await expect(app.locator('#pe-lorebook option:checked')).toContainText('Wren World');
  await expect(app.locator('#pe-lore-edit')).toHaveText('📚 Edit “Wren World”…');
  // the button opens the character's own lorebook, not the list
  await app.click('#pe-lore-edit');
  await expect(app.locator('#lb-edit')).toBeVisible();
  await expect(app.locator('#lb-name')).toHaveValue('Wren World');
  await app.click('#lb-back');
  await expect(app.locator('#lb-main')).toBeVisible();
  await app.click('#lore-sheet [data-close]');
  // with no lorebook chosen it opens the list
  await app.selectOption('#pe-lorebook', '');
  await expect(app.locator('#pe-lore-edit')).toHaveText('📚 Lorebooks…');
  await app.click('#pe-lore-edit');
  await expect(app.locator('#lb-main')).toBeVisible();
  await expect(app.locator('#lb-edit')).toBeHidden();
});

test('Settings: Image Studio and Transcribe audio are under On-device studio, not App (decisions 450, 454)', async ({ app }) => {
  await openSettings(app);
  const groups = await app.evaluate(() => {
    const out = {};
    let g = '';
    for (const n of document.querySelectorAll('#set-nav > .set-group, #set-nav > .set-item')) {
      if (n.classList.contains('set-group')) g = n.textContent;
      else (out[g] ||= []).push(n.querySelector('b')?.textContent);
    }
    return out;
  });
  expect(groups['On-device studio']).toEqual(['Image Studio', 'Voice Studio', 'Transcribe audio']); // no "On-device models" item (decision 454)
  expect(groups.App).not.toContain('Image Studio');
});

test('Settings › Roleplay links to Lorebooks; persona notes and the Python time limit have settings', async ({ app }) => {
  await openSettings(app);
  await app.click('.set-item[data-page="rp"]');
  await app.click('#settings-lorebooks');
  await expect(app.locator('#lore-sheet')).toHaveClass(/open/);
  await app.click('#lore-sheet [data-close]');
  await expect(app.locator('#settings-sheet')).toHaveClass(/open/);
  await app.click('#set-back');
  await app.click('.set-item[data-page="memory"]');
  await app.selectOption('#pref-episode-every', '32');
  await app.click('#set-back');
  await app.click('.set-item[data-page="tools"]');
  await app.click('.set-fold summary:has-text("Limits")'); // decision 584
  await app.selectOption('#pref-py-timeout', '300');
  await app.click('#settings-sheet [data-close]');
  await expect.poll(async () => (await settingsNow(app)).prefs).toMatchObject({ episodeEvery: 32, pyTimeout: 300 });
});

test('opening and closing sheets over Settings many times keeps them low, under the toasts', async ({ app }) => {
  await openSettings(app);
  await app.click('.set-item[data-page="memory"]');
  for (let i = 0; i < 25; i++) {
    await app.click('#settings-memory');
    await app.click('#memory-sheet [data-close]');
  }
  await app.click('#settings-memory');
  const z = await app.evaluate(() => ['#memory-sheet', '#settings-sheet'].map((x) => Number(getComputedStyle(document.querySelector(x)).zIndex)));
  expect(z[0]).toBe(z[1] + 1);
  expect(z[0]).toBeLessThan(60);
});

test.describe('a saved value that is not one of the choices', () => {
  test.use({ appSettings: { prefs: { pyTimeout: 900, episodeEvery: 12 } } });
  test('shows as its own choice and is kept when Settings saves', async ({ app }) => {
    await openSettings(app);
    await app.click('.set-item[data-page="tools"]');
    await expect(app.locator('#pref-py-timeout option:checked')).toHaveText('15 minutes');
    await app.click('#set-back');
    await app.click('.set-item[data-page="memory"]');
    await expect(app.locator('#pref-episode-every option:checked')).toHaveText('12 messages');
    await app.click('#pref-episodes'); // a change, so Settings saves
    await app.click('#settings-sheet [data-close]');
    await expect.poll(async () => (await settingsNow(app)).prefs).toMatchObject({ pyTimeout: 900, episodeEvery: 12 });
  });
});
