import { test, expect } from './helpers.js';

// Decision 728: a chat whose messages could not be read at the start (the database failed once) has a task that is due. The
// message could not be added: an error ended the round, the task counted as done, and nothing was said.
test('a task in a chat that could not be read waits for it, and runs; the next chat’s runs at once', async ({ app }) => {
  await app.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      if (this.name === 'messages' && k === 'bad' && localStorage.unreadable) throw new DOMException('Internal error reading the record', 'UnknownError');
      return get.call(this, k);
    };
  });
  await app.evaluate(() => new Promise((res) => {
    const T = Date.now();
    indexedDB.open('chronicle').onsuccess = (e) => {
      const t = e.target.result.transaction(['conversations', 'messages'], 'readwrite');
      const chat = (id, title, ago) => {
        t.objectStore('conversations').put({ id, title, split: true, createdAt: T, updatedAt: T - ago, personaId: 'general', schedules: [{ id: 'st_' + id, prompt: `look at the ${id} lamp`, next: T + 1000, created: T }] });
        t.objectStore('messages').put([{ role: 'user', content: 'Hello', at: T }, { role: 'assistant', content: 'Hi.', personaId: 'general', at: T }], id);
      };
      chat('bad', 'First', 0);
      chat('good', 'Second', 1000);
      t.oncomplete = res;
    };
    localStorage.unreadable = '1';
  }));
  await app.clock.install();
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(500);
  const chat = (id) => app.evaluate((id) => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const t = e.target.result.transaction(['conversations', 'messages']);
    const out = {};
    t.objectStore('conversations').get(id).onsuccess = (x) => (out.tasks = x.target.result.schedules?.length || 0);
    t.objectStore('messages').getAll(id).onsuccess = (x) => (out.text = JSON.stringify(x.target.result));
    t.oncomplete = () => res(out);
  })), id);
  await app.clock.fastForward(35_000);
  await expect.poll(async () => (await chat('good')).text).toContain('look at the good lamp');
  expect((await chat('bad')).tasks).toBe(1);
  await app.evaluate(() => delete localStorage.unreadable);
  await app.clock.fastForward(35_000);
  await app.waitForTimeout(500);
  await app.clock.fastForward(35_000);
  await expect.poll(async () => (await chat('bad')).text).toContain('look at the bad lamp');
  expect((await chat('bad')).text).toContain('Hello');
});
