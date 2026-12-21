import { test, expect } from './helpers.js';

// decision 535: the models whose tool results go back as text were only named in the error log – shown in Settings, with
// a way to try the usual form again
const settingsNow = (app) =>
  app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get('settings');
      q.onsuccess = () => res(q.result);
    };
  }));
test.use({ appSettings: { flatToolTurns: { 'glm-5.3': Date.now() - 3600e3, 'old-model': Date.now() - 30 * 86400e3 } } });

test('Settings › Tools & agent: a model sent tool results as text is named, and can go back to the usual form', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  const box = app.locator('#flat-tools');
  await expect(box).toBeVisible();
  await expect(box.locator('.flat-tools-row')).toHaveCount(1); // the one from a month ago is over
  await expect(box).toContainText('greeting you again');
  await box.locator('.flat-tools-reset').click();
  await expect(box).toBeHidden();
  await expect.poll(async () => Object.keys((await settingsNow(app)).flatToolTurns || {}).includes('glm-5.3')).toBe(false);
});
