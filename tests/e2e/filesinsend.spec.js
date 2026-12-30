import { test, expect, lastRequest } from './helpers.js';

// A chat's files are read after its words show, and again after they were let go from memory: what a message needs of them
// is waited for (the slow read is made here, in place of a chat with many pictures).
test('a project’s own command and output style count right after a chat is opened', async ({ app, request }) => {
  await app.evaluate(async () => {
    const db = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
    const t = db.transaction(['conversations', 'workspaces', 'wsfiles'], 'readwrite');
    const at = Date.now();
    t.objectStore('conversations').put({ id: 'cmd', title: 'Chat cmd', createdAt: at, updatedAt: at, outputStyle: 'pirate', messages: [{ role: 'user', content: 'hi', at }, { role: 'assistant', content: 'words of cmd', at }] });
    t.objectStore('workspaces').put({ id: 'cmd', split: 1 });
    const put = (path, text) => t.objectStore('wsfiles').put({ data: new TextEncoder().encode(text), mtime: 1, by: 'you' }, ['cmd', path]);
    put('.chronicle/commands/hey.md', 'Say hello to $ARGUMENTS politely.');
    put('.chronicle/styles/pirate.md', '---\nname: pirate\ndescription: d\n---\nPIRATESTYLE: talk like a pirate.');
    await new Promise((res) => (t.oncomplete = res));
    db.close();
  });
  await app.addInitScript(() => {
    const { transaction } = IDBDatabase.prototype;
    IDBDatabase.prototype.transaction = function (names, mode, ...a) {
      const t = transaction.call(this, names, mode, ...a);
      if ([names].flat().includes('wsfiles') && mode !== 'readwrite') Object.defineProperty(t, 'oncomplete', { set: (f) => t.addEventListener('complete', () => setTimeout(f, 1500)) });
      return t;
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Chat cmd") .conv-title');
  await expect(app.locator('.msg.assistant').last()).toContainText('words of cmd');
  await app.fill('#input', '/hey Alex');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user').last()).toContainText('Say hello to Alex politely.');
  await expect.poll(async () => JSON.stringify(await lastRequest(request)), { timeout: 15000 }).toContain('Say hello to Alex politely.');
  expect(JSON.stringify(await lastRequest(request))).toContain('PIRATESTYLE');
});
