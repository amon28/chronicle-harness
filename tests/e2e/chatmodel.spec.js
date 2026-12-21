import { test, expect, send, lastRequest } from './helpers.js';

// decision 303: one answer to "which model does this chat use" – the header, the 🧠 chip, the picker and the request agree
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
const pick = (app, label) => app.click(`#choose-list .menu-item:has(> span:text-is("${label}"))`);

test.describe('a character with its own model', () => {
  test.use({ appSettings: { personas: [{ id: 'ivy', name: 'Ivy', description: 'my assistant', prompt: 'You are Ivy.', model: 'grok-4.7' }], defaultPersonaId: 'ivy' } });

  test('the header, the 🧠 chip and the reply use it; picking another model keeps it for this chat only', async ({ app, request }) => {
    // the header names Ivy's model, not the app's (glm-5.3)
    await expect(app.locator('#model-name')).toHaveText('Grok 4.7');
    await expect(app.locator('#model-btn')).toHaveAttribute('title', 'Ivy’s own model');
    // 🧠 lists Grok's levels in one sheet; the pick is kept for Grok, and the reply asks for it
    await app.click('#effort-btn');
    await expect(app.locator('#choose-title')).toHaveText('🧠 Thinking – Grok 4.7');
    await expect(app.locator('#choose-list .menu-item > span:first-child')).toHaveText(['Default', 'Low', 'Medium', 'High', 'Xhigh']);
    await pick(app, 'High');
    await expect(app.locator('#effort-btn')).toHaveText('🧠 high');
    expect((await settingsNow(app)).effort).toEqual({ 'grok-4.7': 'high' });
    await send(app, 'hello');
    let req = await lastRequest(request);
    expect(req.model).toBe('grok-4.7');
    expect(req.reasoning).toEqual({ effort: 'high' }); // Grok is listed only under the Responses API (decision 551)
    expect(req).not.toHaveProperty('messages');
    // the picker: Kimi K3 for this chat – the app's model and Ivy's stay as they were
    await app.click('#model-btn');
    await app.click('#model-list .model-item:has(.model-title:text-is("Kimi K3"))');
    await expect(app.locator('#model-name')).toHaveText('Kimi K3');
    await expect(app.locator('#model-btn')).toHaveAttribute('title', 'Picked for this chat');
    await send(app, 'again');
    req = await lastRequest(request);
    expect(req.model).toBe('kimi-k3');
    const s = await settingsNow(app);
    expect(s.model).toBe('glm-5.3');
    expect(s.personas.find((p) => p.id === 'ivy').model).toBe('grok-4.7');
    // Ivy's own model again: the pick is gone
    await app.click('#model-btn');
    await app.click('#model-list .model-item:has(.model-title:text-is("Grok 4.7"))');
    await expect(app.locator('#model-btn')).toHaveAttribute('title', 'Ivy’s own model');
    // a new chat with Ivy starts on her model, and the app's model was never switched to the chat's
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await expect(app.locator('#model-name')).toHaveText('Grok 4.7');
    expect((await settingsNow(app)).model).toBe('glm-5.3');
  });
});

test('🧠 opens a list of the model’s levels and marks the one in use', async ({ app }) => {
  await app.click('#effort-btn');
  await expect(app.locator('#choose-list .menu-item.current')).toContainText('Default');
  await pick(app, 'Max');
  await expect(app.locator('#effort-btn')).toHaveText('🧠 max');
  await app.click('#effort-btn');
  await expect(app.locator('#choose-list .menu-item.current')).toContainText('Max');
});

test('a sheet opened from Settings opens over it, and Settings shows what was changed there', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#set-nav .set-item[data-page="memory"]');
  await expect(app.locator('#pref-memory')).toBeChecked();
  await app.click('#settings-memory');
  await expect(app.locator('#memory-sheet')).toHaveClass(/open/);
  await expect(app.locator('#settings-sheet')).toHaveClass(/open/); // still under it
  await app.locator('#mem-use').uncheck();
  await app.click('#memory-sheet [data-close]');
  // back on Settings › Memory, which now shows memory off – and a change there does not switch it back on
  await expect(app.locator('#pref-memory')).not.toBeChecked();
  await app.click('#pref-learn');
  await app.waitForTimeout(600);
  expect((await settingsNow(app)).prefs.useMemory).toBe(false);
});

test.describe('a character whose model is not in the list right now', () => {
  test.use({ appSettings: { personas: [{ id: 'ivy', name: 'Ivy', description: 'my assistant', prompt: 'You are Ivy.', model: 'retired-model-9', avatar: { emoji: '🌿', bg: '#335' } }], defaultPersonaId: 'ivy' } });
  test('keeps it when saved in the editor (it was dropped before)', async ({ app }) => {
    await app.click('#persona-name-btn');
    await app.click('#chat-sheet #chat-manage');
    await app.locator('#persona-list .persona-item', { hasText: 'Ivy' }).first().click();
    await expect(app.locator('#pe-model option:checked')).toHaveText('retired-model-9 (not available now)');
    await app.click('#pe-save');
    expect((await settingsNow(app)).personas.find((p) => p.id === 'ivy').model).toBe('retired-model-9');
  });
});

test.describe('the roleplay presets page', () => {
  test.use({ appSettings: { rpPresets: [{ id: 'rpp_a', name: 'Alpha' }, { id: 'rpp_b', name: 'Beta' }], rpPresetId: 'rpp_a' } });
  test('keeps the preset being edited when a sheet opened from it closes', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('#set-nav .set-item[data-page="rppreset"]');
    await expect(app.locator('#rp-preset-sel')).toHaveValue('rpp_a');
    await app.locator('#rp-preset-sel').evaluate((s) => {
      s.value = 'rpp_b';
      s.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await app.click('#open-regex');
    await expect(app.locator('#rules-sheet')).toHaveClass(/open/);
    await app.click('#rules-sheet [data-close]');
    await expect(app.locator('#rp-preset-sel')).toHaveValue('rpp_b');
  });
});
