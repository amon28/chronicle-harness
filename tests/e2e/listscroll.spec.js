import { test, expect } from './helpers.js';

// decision 532: "The scroll of agent chat list also affect roleplay chat list. It shouldn't."
test('the Chats and Roleplay tabs each keep their own place in the list', async ({ app }) => {
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite');
      const now = Date.now();
      for (let i = 0; i < 40; i++) {
        t.objectStore('conversations').put({ id: 'a' + i, title: `Agent chat ${i}`, createdAt: now - i * 60e3, updatedAt: now - i * 60e3, messages: [{ role: 'user', content: `task ${i}`, at: now }] });
        t.objectStore('conversations').put({ id: 'r' + i, title: `Roleplay ${i}`, personaId: 'roleplay', createdAt: now - i * 60e3, updatedAt: now - i * 60e3, messages: [{ role: 'user', content: `scene ${i}`, at: now }] });
      }
      t.oncomplete = res;
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  const list = app.locator('#conv-list');
  // by the exact name: "Agent chat 3" before a time like 9:39 reads as "Agent chat 39:39"
  const row = (name) => list.locator('.conv-item', { has: app.locator('.conv-name', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('Agent chat 39')).toHaveCount(1);
  // far down the agent chats
  await list.evaluate((l) => (l.scrollTop = 900));
  const agentTop = await list.evaluate((l) => l.scrollTop);
  expect(agentTop).toBeGreaterThan(500);
  // Roleplay: its own list, from its top
  await app.click('.mode-tab[data-mode="rp"]');
  await expect(row('Roleplay 39')).toHaveCount(1);
  expect(await list.evaluate((l) => l.scrollTop)).toBe(0);
  await list.evaluate((l) => (l.scrollTop = 300));
  const rpTop = await list.evaluate((l) => l.scrollTop);
  // back to Chats: where it was; back to Roleplay: where that was
  await app.click('.mode-tab[data-mode="chat"]');
  await expect(row('Agent chat 39')).toHaveCount(1);
  expect(await list.evaluate((l) => l.scrollTop)).toBe(agentTop);
  await app.click('.mode-tab[data-mode="rp"]');
  expect(await list.evaluate((l) => l.scrollTop)).toBe(rpTop);
});
