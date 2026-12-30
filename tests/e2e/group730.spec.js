// Decision 730: a member of a group is deleted; what they said stays theirs.
import { test, expect, MOCK } from './helpers.js';

const ch = (id, name) => ({ id, name, prompt: `You are ${name}.`, description: `${name}, a sailor`, avatar: { emoji: '⚓', bg: '#334155' }, mode: 'chat' });
test.use({ appSettings: { personas: [ch('p_ann', 'Ann'), ch('p_cid', 'Cid')] } }); // Bo was deleted

test('the words of a deleted member are not shown, nor told to a model, as another member’s', async ({ app, request }) => {
  const T = Date.now();
  const say = (personaId, content) => ({ role: 'assistant', content, personaId, model: 'glm-5.3', at: T });
  await app.evaluate((conv) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put(conv);
      tx.oncomplete = res;
    };
  }), { id: 'g1', title: 'On deck', createdAt: T, updatedAt: T, personaId: 'p_ann', group: { members: ['p_ann', 'p_bo', 'p_cid'], mode: 'all', name: 'Crew' }, messages: [{ role: 'user', content: 'who took the map?', at: T }, say('p_ann', 'Not me, says Ann.'), say('p_bo', 'I burned it.')] });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("On deck")');
  await expect(app.locator('.msg.assistant .msg-model b')).toHaveText(['Ann', 'Someone']);
  await app.fill('#input', '/polish thats bad');
  await app.click('#send-btn');
  const asked = async () => JSON.stringify((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).map((r) => r.messages));
  await expect.poll(asked).toContain('I burned it');
  expect(await asked()).not.toContain('Ann: I burned it');
  expect(await asked()).toContain('Someone: I burned it');
});

test('▶ Next and ⏵ Auto in a group whose members are all deleted ask nobody, and say so', async ({ app, request }) => {
  const T = Date.now();
  await app.evaluate((conv) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put(conv);
      tx.oncomplete = res;
    };
  }), { id: 'g2', title: 'Below deck', createdAt: T, updatedAt: T, personaId: 'p_x', group: { members: ['p_x', 'p_y'], mode: 'all', name: 'Gone' }, messages: [{ role: 'user', content: 'anyone here?', at: T }] });
  await app.evaluate(() => (globalThis.__ocmAutoGap = 50));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Below deck")');
  await app.click('.mention-chip:has-text("Next")');
  await expect(app.locator('#toast')).toContainText('Nobody is left in this group');
  await app.click('#auto-talk');
  await app.waitForTimeout(1500);
  expect((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages)).toEqual([]);
  await expect(app.locator('.msg.assistant')).toHaveCount(0);
});
