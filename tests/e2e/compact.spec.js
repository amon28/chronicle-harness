import { test, expect, send, MOCK } from './helpers.js';

test('/compact with a focus summarizes now and tells the summary what to keep', async ({ app, request }) => {
  for (const t of ['one', 'two', 'three', 'four']) await send(app, t);
  await app.fill('#input', '/compact the cat names');
  await app.click('#send-btn');
  await expect
    .poll(async () => (await (await request.get(MOCK + '/__requests')).json()).some((r) => r.messages && String(r.messages[0].content).includes('keep, in particular: the cat names')))
    .toBe(true);
  await expect(app.locator('#input')).toHaveValue('');
});

test.describe('auto-compact threshold', () => {
  test.use({ appSettings: { prefs: { compactAt: 0.8 }, compactAtModel: { 'glm-5.3': 2000 } } });
  test('a per-model token threshold compacts a chat long before the model is full', async ({ app, request }) => {
    const long = 'word '.repeat(700);
    for (let i = 0; i < 5; i++) await send(app, `${i} ${long}`);
    await expect
      .poll(async () => (await (await request.get(MOCK + '/__requests')).json()).some((r) => r.messages && /summar/i.test(String(r.messages[0].content)) && !String(r.messages[0].content).includes('keep, in particular')), { timeout: 15000 })
      .toBe(true);
  });
  // decision 398: auto-compaction was a foreground run – leaving the chat while it summarized cancelled it, and the
  // reply to your message never came
  test('leaving the chat while it compacts: the summary and the reply still come', async ({ app, request }) => {
    const long = 'SLOWSUM word '.repeat(350);
    const summaries = async () => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && /summar/i.test(String(r.messages[0].content))).length;
    for (let i = 0; i < 6 && !(await summaries()); i++) {
      await app.fill('#input', `${i} ${long}`);
      await app.click('#send-btn');
      // a summary is being written: leave the chat for a new one
      const compacting = await app.locator('.compact-note').waitFor({ timeout: 2000 }).then(() => true, () => false);
      if (compacting) {
        await app.evaluate(() => document.querySelector('#drawer-new').click());
        await expect(app.locator('.msg')).toHaveCount(0);
        await app.waitForTimeout(3500); // the summary takes 2.5 s
        await app.evaluate(() => document.querySelector('#menu-btn').click());
        await app.evaluate(() => [...document.querySelectorAll('.conv-item .conv-title')].find((x) => /SLOWSUM/.test(x.textContent))?.click());
        await expect(app.locator('.msg.user').first()).toBeVisible({ timeout: 10000 });
        await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
        const users = await app.locator('.msg.user').count();
        await expect(app.locator('.msg.assistant')).toHaveCount(users, { timeout: 10000 }); // the last message got its reply
        return;
      }
      await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    }
    throw new Error('the chat never compacted');
  });
});
