import { zipSync, strToU8 } from 'fflate';
import { test, expect } from './helpers.js';

// A merge from Settings › Restore on a full phone: the first chat is in, the second does not fit. The page still has the
// chats as they were, so writing on in it would save the old one over the merged one. The app starts again.
test('Restore, Merge: a chat does not fit, the app says so and starts again', async ({ app }) => {
  const chat = (id, texts, updatedAt) => ({ id, title: id, createdAt: 1, updatedAt, personaId: 'general', messages: texts.map((content) => ({ role: 'user', content })) });
  await app.evaluate(
    (chats) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          chats.forEach((c) => tx.objectStore('conversations').put(c));
          tx.oncomplete = () => res();
        };
      }),
    [chat('ff1', ['old'], 1), chat('ff2', ['old'], 1)],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => {
    const { put } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.put = function (v, k) {
      if (JSON.stringify(v ?? '').includes('too big for this phone')) throw new DOMException('no room', 'QuotaExceededError');
      return put.call(this, v, k);
    };
  });
  const data = { app: 'chronicle', version: 1, exportedAt: new Date().toISOString(), settings: { personas: [], memories: [] }, conversations: [chat('ff1', ['old', 'from the other phone'], 9e12), chat('ff2', ['old', 'too big for this phone'], 9e12)] };
  const said = [];
  app.on('dialog', (d) => (said.push(d.message()), d.accept().catch(() => {})));
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.setInputFiles('#backup-file', { name: 'b.zip', mimeType: 'application/zip', buffer: Buffer.from(zipSync({ 'backup.json': strToU8(JSON.stringify(data)) })) });
  await expect(app.locator('#restore-merge')).toBeVisible();
  // not while the chats' Linux folders are being exported or imported: it would empty them meanwhile
  await app.evaluate(() => (document.querySelector('#move-export').disabled = true));
  await app.click('#restore-merge');
  await expect(app.locator('#toast')).toContainText('An export or import is still running');
  await app.evaluate(() => (document.querySelector('#move-export').disabled = false));
  await Promise.all([app.waitForEvent('load', { timeout: 20000 }), app.click('#restore-merge')]);
  expect(said.join('\n')).toMatch(/^Restore failed: [\s\S]*Some chats may be merged already[\s\S]*The app starts again now\.$/);
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("ff1")');
  await expect(app.locator('#messages')).toContainText('from the other phone');
});
