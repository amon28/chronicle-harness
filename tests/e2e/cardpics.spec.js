import { test, expect, MOCK } from './helpers.js';

// decision 430: pictures from the phone inside a character's greeting and description, kept in the app's store
const HASH = '0123456789abcdef';
const GONE = 'fedcba9876543210';
const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#00ff00"/></svg>').toString('base64');
const ivy = {
  id: 'c_ivy',
  name: 'Ivy',
  rp: true,
  cardMode: true,
  prompt: '',
  avatar: { emoji: '🌿', bg: '#333' },
  card: { name: 'Ivy', description: `A gardener. ![her greenhouse](card-pic:${HASH})\n\n![an old photo](card-pic:${GONE})`, personality: '', scenario: '', first_mes: `*She opens the door.* ![the old door](card-pic:${HASH})` },
};
test.use({ appSettings: { prefs: { mode: 'rp' }, personas: [ivy] } });

test('show on the character page and in the greeting; the model reads a note instead', async ({ app, request }) => {
  await app.evaluate(
    ([key, url]) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('kv', 'readwrite');
          t.objectStore('kv').put(url, key);
          t.oncomplete = resolve;
        };
      }),
    [`art:cardpic.${HASH}`, svg],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('.persona-pick:has-text("Ivy")');
  await expect(app.locator('#char-sheet')).toHaveClass(/open/);
  const sum = app.locator('.cv-summary');
  await expect(sum.locator('img.card-pic')).toHaveAttribute('src', svg);
  await expect(sum.locator('img.card-pic')).toHaveAttribute('alt', 'her greenhouse');
  // a picture that is no longer kept: a note, not a broken picture
  await expect(sum.locator('.card-pic-missing')).toContainText('an old photo');
  await app.click('#cv-chat');
  const greet = app.locator('.msg.assistant').first();
  await expect(greet).toContainText('She opens the door.');
  await expect(greet.locator('img.card-pic')).toHaveAttribute('src', svg);
  await request.post(MOCK + '/__reset');
  await app.fill('#input', 'Hello, Ivy.');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
  const sent = JSON.stringify(reqs[0].messages);
  expect(sent).toContain('[picture: the old door]');
  expect(sent).toContain('[picture: her greenhouse]');
  expect(sent).not.toContain('card-pic:');
});
