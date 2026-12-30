import { test, expect } from './helpers.js';

// ⤵ Import chat on a character's page uses the file field of Settings › Data. The Settings form was saved with it although
// Settings was closed: never opened since the start, it was empty (the API key was gone); opened before, it was old.
const ANN = { id: 'c_ann', name: 'Ann', rp: true, cardMode: true, prompt: '', card: { name: 'Ann', description: 'Ann keeps a lighthouse.', first_mes: 'Hi.' } };
test.use({ appSettings: { apiKey: 'good', personas: [ANN], prefs: { mode: 'rp', userName: 'Alex', sttLang: 'de', temperature: 0.4 } } });
const chat = { name: 'talk.jsonl', mimeType: 'application/json', buffer: Buffer.from(['{"user_name":"Alex","character_name":"Ann","create_date":"2026-01-01"}', '{"name":"Ann","is_user":false,"mes":"Hi there."}', '{"name":"Alex","is_user":true,"mes":"Hello."}'].join('\n')) };
const kept = (app) => app.evaluate(() => new Promise((res) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const g = q.result.transaction('kv').objectStore('kv').get('settings');
    g.onsuccess = () => (q.result.close(), res({ key: g.result?.apiKey, name: g.result?.prefs?.userName }));
  };
}));

test('a chat imported on a character’s page leaves the key and the settings alone', async ({ app }) => {
  await app.click('.persona-pick:has-text("Ann")');
  const [pick] = await Promise.all([app.waitForEvent('filechooser'), app.getByRole('button', { name: 'Import chat' }).click()]);
  await pick.setFiles(chat);
  await expect(app.locator('.msg', { hasText: 'Hello.' }).first()).toBeVisible();
  await app.waitForTimeout(900); // the form is saved 350 ms after a change
  expect(await kept(app)).toEqual({ key: 'good', name: 'Alex' });
});
