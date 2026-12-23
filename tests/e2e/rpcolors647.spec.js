import { test, expect, closeSheets } from './helpers.js';

// decision 647: the sample under Text colours showed *actions* in the plain text colour, whatever you picked
const card = { name: 'Mara.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: 'Mara', description: 'Mara keeps the lighthouse.', personality: '', scenario: '', first_mes: '*Mara looks up.* "Hello."', mes_example: '' } })) };
const pick = (app, id, v) =>
  app.evaluate(([i, c]) => {
    const el = document.querySelector(i);
    el.value = c;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [id, v]);

test('the sample shows both roleplay colours you picked, and so does the chat', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="rp"]');
  const em = app.locator('#rp-color-preview em').first();
  await pick(app, '#pref-rp-action', '#909090');
  await pick(app, '#pref-rp-quote', '#ffff00');
  await expect(em).toHaveCSS('color', 'rgb(144, 144, 144)');
  await expect(app.locator('#rp-color-preview .rp-q').first()).toHaveCSS('color', 'rgb(255, 255, 0)');
  await closeSheets(app);
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Mara' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Mara")');
  await app.click('#cv-chat');
  await expect(app.locator('.msg.assistant .md em').first()).toHaveCSS('color', 'rgb(144, 144, 144)');
  await expect(app.locator('.msg.assistant .rp-q').first()).toHaveCSS('color', 'rgb(255, 255, 0)');
});
