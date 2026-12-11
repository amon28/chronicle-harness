import { test, expect, send, MOCK } from './helpers.js';

// decision 432: a chat that loaded the persona tools before an app update gets their new guidance once
test.use({ appSettings: { prefs: { tools: true } } });
test('an older chat that loaded tools gets their updated guidance with the next message, once', async ({ app, request }) => {
  const t = Date.now() - 60000;
  await app.evaluate(
    (c) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const tx = q.result.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(c);
          tx.oncomplete = resolve;
        };
      }),
    { id: 'old1', title: 'Old persona chat', createdAt: t, updatedAt: t, loadedTools: ['read_persona', 'list_personas'], messages: [{ role: 'user', content: 'Show me Ivy', at: t }, { role: 'assistant', content: 'Here she is.', at: t }] },
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Old persona chat")');
  await request.post(MOCK + '/__reset');
  await send(app, 'And her art style?');
  await expect(app.locator('.msg.assistant')).toHaveCount(2, { timeout: 15000 });
  const users = async () => {
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
    return reqs.at(-1).messages.filter((m) => m.role === 'user').map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)));
  };
  let u = await users();
  expect(u.at(-1)).toContain('The app was updated: new guidance for tools you loaded earlier');
  expect(u.at(-1)).toContain('picture_settings');
  expect(u[0]).not.toContain('The app was updated');
  await send(app, 'Thanks');
  await expect(app.locator('.msg.assistant')).toHaveCount(3, { timeout: 15000 });
  u = await users();
  expect(u.at(-1)).not.toContain('The app was updated');
  expect(u.filter((x) => x.includes('The app was updated'))).toHaveLength(1); // kept with the message it came with
});
