import { test, expect } from './helpers.js';

// Decision 756: what was typed in an editor and not saved, when the app was closed by Android.
const again = async (app) => { await app.waitForTimeout(1000); await app.reload(); await app.waitForSelector('body[data-ready="1"]'); await app.waitForTimeout(300); };
const settings = (app) => app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').getAll(); r.onsuccess = () => (q.result.close(), res(JSON.stringify(r.result))); }; }));
const personas = (app) => app.evaluate(() => (document.querySelector('#open-personas') || document.querySelector('#persona-btn')).click());

test('a character: the text is there again, not saved, and gone once you saved or discarded it', async ({ app }) => {
  const make = async () => { await personas(app); await app.click('#persona-new'); };
  await make();
  await app.fill('#pe-name', 'Avery');
  await app.fill('#pe-prompt', 'You keep the lighthouse on the north cape.');
  await again(app);
  await make();
  expect([await app.inputValue('#pe-name'), await app.inputValue('#pe-prompt')]).toEqual(['Avery', 'You keep the lighthouse on the north cape.']);
  await expect(app.locator('#toast')).toContainText('It is not saved yet');
  await app.click('#persona-editor [data-close]'); // (✕ throws it away, as before)
  await expect(app.locator('#persona-editor')).not.toHaveClass(/open/);
  await again(app);
  await make();
  expect(await app.inputValue('#pe-prompt')).toBe('');
  await app.fill('#pe-name', 'Robin');
  await app.fill('#pe-prompt', 'You bake bread.');
  await app.click('#pe-save');
  await expect.poll(() => settings(app)).toContain('You bake bread.');
  await again(app);
  await make();
  expect(await app.inputValue('#pe-prompt')).toBe('');
  await app.click('#persona-editor [data-close]');
  // one that is here already: only what you changed, and only there
  await personas(app);
  await app.locator('#personas-sheet .persona-item', { hasText: 'Robin' }).click();
  await app.fill('#pe-prompt', 'You bake bread and cakes.');
  await again(app);
  await personas(app);
  await app.locator('#personas-sheet .persona-item', { hasText: 'Robin' }).click();
  expect(await app.inputValue('#pe-prompt')).toBe('You bake bread and cakes.');
  await again(app);
  await make();
  expect(await app.inputValue('#pe-prompt')).toBe('');
});
test('your own persona, and a lorebook with an entry changed and one added', async ({ app }) => {
  await app.evaluate(() => document.querySelector('#open-me').click());
  await app.click('#me-new');
  await app.fill('#me-name', 'Alex');
  await app.fill('#me-desc', 'Tall, and never on time.');
  await again(app);
  await app.evaluate(() => document.querySelector('#open-me').click());
  await app.click('#me-new');
  expect(await app.inputValue('#me-desc')).toBe('Tall, and never on time.');
  await app.click('#me-save');

  const books = () => app.evaluate(() => document.querySelector('#open-lorebooks').click());
  await books();
  await app.click('#lb-new');
  await app.fill('#lb-name', 'Cape');
  await app.click('#lb-add-entry');
  await app.locator('.lore-entry textarea').last().fill('The lamp burns oil.');
  await again(app); // (begun and never saved)
  await books();
  await app.locator('#lb-list .persona-item').last().click();
  expect(await app.inputValue('#lb-name')).toBe('Cape');
  await expect(app.locator('.lore-entry textarea')).toHaveValue('The lamp burns oil.');
  await app.click('#lb-save');
  await expect.poll(() => settings(app)).toContain('The lamp burns oil.');
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  await app.locator('.lore-entry textarea').first().fill('The lamp burns whale oil.');
  await again(app);
  await books();
  await expect(app.locator('#lb-list .persona-item', { hasText: 'Cape' })).toHaveCount(1);
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  await expect(app.locator('.lore-entry textarea')).toHaveValue('The lamp burns whale oil.');
  await app.click('#lb-back');
  await app.locator('.sheet.open button', { hasText: 'Discard' }).click();
  await app.locator('#lb-list .persona-item', { hasText: 'Cape' }).click();
  await expect(app.locator('.lore-entry textarea')).toHaveValue('The lamp burns oil.');
});
