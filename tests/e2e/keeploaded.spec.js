import { test, expect } from './helpers.js';

// "Keep a model loaded after its reply" says what the switch keep-in-background adds, and only while that is on
test('the Models sheet: after you leave the app a text model stays for 10 minutes at most', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__ocmLlama = { addListener: async () => ({ remove() {} }), unload: async () => {} }));
  const small = async () => {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => document.querySelector('#open-models-2').click());
    return app.locator('.od-set-row', { hasText: 'Keep a model loaded after its reply' }).locator('small');
  };
  await expect(await small()).toContainText('After you leave the app, a text model stays for 10 minutes at most.');
  await app.evaluate(() => localStorage.setItem('speed:keep-in-background', '0'));
  await expect(await small()).toHaveText('A loaded model answers at once; letting it go sooner gives the memory back to other apps.');
});
