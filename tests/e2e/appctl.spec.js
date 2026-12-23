import { test, expect, MOCK, send } from './helpers.js';

const lastTool = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages.filter((m) => m.role === 'tool').at(-1).content;
const call = async (app, calls, yes) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify(calls)}`);
  await app.click('#send-btn');
  if (yes) await app.click(`#ask-options .menu-item:has-text("${yes}")`);
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
};
const settingsNow = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').getAll().onsuccess = (e) => res(e.target.result.find((x) => x?.personas || x?.value?.personas)));
      }),
  ).then((v) => v.value || v);

// decision 577
test.describe('an agent and the app', () => {
  test.use({ appSettings: { prefs: { tools: true, toolCreate: true, rpNote: 'Keep it short.', maxSteps: 33, accent: '#ec4899' } } });
  test('changes settings after a yes; everything else stays as it was', async ({ app, request }) => {
    await call(app, [['app_settings', { action: 'find', query: 'text size' }]]);
    expect(await lastTool(request)).toContain('textsize – Text size [Appearance');
    expect(await lastTool(request)).toContain('l (Large)');
    const before = await settingsNow(app);
    await call(app, [['app_settings', { action: 'set', changes: [{ id: 'textsize', value: 'l' }, { id: 'theme', value: 'light' }, { id: 'accent', value: '#22c55e' }, { id: 'times', value: false }] }]], 'Change it');
    expect(await lastTool(request)).toContain('Text size = Large');
    expect(await app.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.style.getPropertyValue('--fs'), document.body.classList.contains('hide-times')])).toEqual(['light', '18px', true]);
    const after = await settingsNow(app);
    const diff = Object.keys(after.prefs).filter((k) => k in before.prefs && JSON.stringify(after.prefs[k]) !== JSON.stringify(before.prefs[k]));
    expect(diff.filter((k) => !['textSize', 'theme', 'accent', 'showTimes'].includes(k))).toEqual([]);
    expect(after.prefs).toMatchObject({ textSize: 'l', theme: 'light', accent: '#22c55e', showTimes: false, rpNote: 'Keep it short.', maxSteps: 33 });
    expect(after.apiKey).toEqual(before.apiKey);
  });
  test('cannot change what an agent may do, but can show it', async ({ app, request }) => {
    await call(app, [['app_settings', { action: 'set', changes: [{ id: 'shell-guard', value: false }] }]]);
    expect(await lastTool(request)).toContain('for the user to change');
    await expect(app.locator('#ask-sheet')).not.toHaveClass(/open/);
    await call(app, [['app_settings', { action: 'open', id: 'shell-guard' }]]);
    expect(await lastTool(request)).toContain('Shown to the user');
    await expect(app.locator('#settings-sheet')).toHaveClass(/open/);
    await expect(app.locator('#pref-shell-guard')).toBeInViewport();
    await expect(app.locator('#pref-shell-guard')).toBeChecked();
  });
  test('renames this chat and moves it to a new folder', async ({ app, request }) => {
    await send(app, 'hello');
    await call(app, [['manage_chats', { action: 'rename', chats: ['this'], titles: ['Trip plans'] }]], 'Do it');
    await call(app, [['manage_chats', { action: 'move', chats: ['this'], folder: 'Travel' }]], 'Do it');
    await call(app, [['manage_chats', { action: 'list' }]]);
    expect(await lastTool(request)).toContain('Trip plans (this chat) [Travel]');
    await app.click('#menu-btn');
    await expect(app.locator('.folder-row')).toContainText('Travel');
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await expect(app.locator('.conv-item', { hasText: 'Trip plans' })).toBeVisible();
    await app.click('.conv-item:has-text("Trip plans")');
    await expect(app.locator('.msg.user').first()).toContainText('hello');
  });
});
