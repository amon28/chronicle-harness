import { test, expect } from './helpers.js';

// decision 517: "The bottom is not attached. Move to folder and delete is too long … just put icons here"
test('the Storage bar sits on the bottom edge, and its buttons are icons with names', async ({ app }) => {
  await app.addInitScript(() => {
    const GB = 1024 ** 3;
    globalThis.__ocmModelStore = {
      list: async () => ({ models: [] }),
      remove: async () => ({}),
      temp: async () => ({ bytes: 0, items: [] }),
      device: async () => ({}),
      addListener: async () => ({ remove() {} }),
      usage: async () => ({ total: 34 * GB, free: 11 * GB, linux: { installed: false }, areas: { models: Array.from({ length: 14 }, (_, i) => ({ name: `model-${i}.gguf`, bytes: (i + 1) * 0.3 * GB })), cache: [], claude: [], chatFolders: [], other: [] } }),
      removeUsage: async () => ({}),
      copyOut: async () => ({ copied: [], failed: [] }),
    };
    globalThis.__ocmPhoneFolder = { pick: async () => null, write: async () => ({}), remove: async () => ({}) };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  // Android's navigation bar under the page, as on the phone
  await app.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-bottom', '48px'));
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  await app.locator('.set-page[data-page="storage"] .storage-row input').first().check();
  const gap = () => app.evaluate(() => document.querySelector('#settings-sheet .sheet-card').getBoundingClientRect().bottom - document.querySelector('#stg-bar').getBoundingClientRect().bottom);
  await expect.poll(gap).toBeLessThan(1);
  // and at the end of the list too
  await app.evaluate(() => {
    const c = document.querySelector('#settings-sheet .sheet-card');
    c.scrollTop = c.scrollHeight;
  });
  await expect.poll(gap).toBeLessThan(1);
  for (const [id, name] of [['#stg-move', 'Move to a folder'], ['#stg-delete', 'Delete selected'], ['#stg-refresh', 'Measure again']]) {
    await expect(app.locator(id)).toHaveAttribute('aria-label', name);
    expect((await app.locator(id).innerText()).replace(/[^a-z]/gi, '')).toBe('');
  }
  await expect(app.locator('#save-settings')).toBeHidden(); // nothing to save here
});

test.describe('a narrow phone', () => {
  test.use({ viewport: { width: 390, height: 860 } });
  test("a roleplay preset's buttons fit on one line with its picker, with Android's text 15% bigger", async ({ app }) => {
  await app.addStyleTag({ content: 'html { font-size: 115% !important; }' });
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="rppreset"]');
  const tops = await app.evaluate(() => ['#rp-preset-new', '#rp-preset-dup', '#rp-preset-rename', '#rp-preset-del', '#rp-preset-export', '#rp-preset-import'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top + document.querySelector(s).getBoundingClientRect().height / 2)));
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(4);
  await expect(app.getByRole('button', { name: 'Duplicate' })).toBeVisible();
});
});
