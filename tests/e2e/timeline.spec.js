import { test, expect, MOCK } from './helpers.js';

// Decision 593: the timeline of a reply, and a replay from its second step in a copy of the chat.
test.use({ appSettings: { prefs: { tools: true, toolPython: false } } });
test('steps with times and tokens; a replay keeps the steps before and puts the files back', async ({ app, request }) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify([['list_files', {}], ['write_file', { path: 'a.txt', content: 'one' }]])}`);
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelectorAll('.msg.assistant').length === 1);
  await app.evaluate(() => new Promise((r) => setTimeout(r, 300)));
  await app.locator('.msg.assistant [aria-label*="ore"]').last().click();
  await app.click('#mm-timeline');
  await expect(app.locator('#tl-list .tl-step')).toHaveCount(2);
  await expect(app.locator('#tl-sum')).toContainText('2 steps, 2 tool calls');
  await expect(app.locator('#tl-sum')).toContainText(/model \d/);
  await expect(app.locator('#tl-list .tl-step').first()).toContainText('write_file – a.txt');
  await expect(app.locator('#tl-list .tl-step').last()).toContainText('Answer');
  const before = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).length;
  await app.locator('#tl-list .tl-step').last().locator('button').click(); // the answer again: the tool step is kept
  await expect(app.locator('#toasts, .toast').first()).toContainText('Replaying from step 2');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'));
  await expect.poll(async () => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).length).toBeGreaterThan(before);
  const last = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages)[before];
  expect(last.messages.at(-1).role).toBe('tool'); // it goes on from the kept step
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await expect(app.locator('.msg.assistant')).not.toContainText('Error');
  // from the first step: the file it made is gone again in the copy, so the list before the write does not show it
  const write = async (n) => JSON.stringify((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages)[n].messages.at(-2).content);
  const n = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).length;
  await app.locator('.msg.assistant [aria-label*="ore"]').last().click();
  await app.click('#mm-timeline');
  await app.locator('#tl-list .tl-step').first().locator('button').click();
  await expect.poll(async () => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).length).toBeGreaterThan(n + 1);
  const again = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages)[n];
  expect(again.messages.at(-1).role).toBe('user'); // nothing of the reply is kept
  expect(await write(1)).not.toContain('a.txt');
  expect(await write(n + 1)).not.toContain('a.txt');
  // three chats: the original and two copies
  await expect.poll(() => app.evaluate(() => new Promise((res) => { const o = indexedDB.open('chronicle'); o.onsuccess = () => { const q = o.result.transaction('conversations').objectStore('conversations').getAll(); q.onsuccess = () => res(q.result.filter((c) => /\(fork/.test(c.title)).length); }; }))).toBe(2);
});
