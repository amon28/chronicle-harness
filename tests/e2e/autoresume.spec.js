import { test, expect, send } from './helpers.js';

test('a usage-limit error tries again by itself once the allowance resets', async ({ app }) => {
  await app.clock.install();
  await app.addInitScript(() => (globalThis.__ocmUsageUrl = `${globalThis.__MOCK}/usage`));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'LIMITME hello');
  await app.click('#send-btn');
  const last = app.locator('.msg.assistant').last();
  await expect(last.locator('.msg-error')).toContainText('usage limit');
  await expect(last.locator('.msg-resume')).toContainText('Tries again at');
  await app.clock.fastForward(90_000); // past the reset
  await expect(app.locator('.msg.assistant').last().locator('.msg-error')).toHaveCount(0, { timeout: 15000 });
  await expect(app.locator('.msg-resume')).toHaveCount(0);
});

test('the planned retry can be cancelled', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__ocmUsageUrl = `${globalThis.__MOCK}/usage`));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'LIMITME again');
  await app.click('#send-btn');
  const row = app.locator('.msg-resume');
  await expect(row).toBeVisible();
  await row.locator('button').click();
  await expect(row).toHaveCount(0);
});

// Decision 727: the time of the planned try stayed when there was nothing to try again, and "never in the past" made it a
// minute from now, every minute: Android woke the phone each time, and told of a message that waits to be sent.
const plans = (app) => app.evaluate(() => globalThis.__plans.at(-1)?.filter((x) => x.kind === 'resume') ?? null);
const setUp = async (app) => {
  await app.addInitScript(() => {
    globalThis.__ocmUsageUrl = `${globalThis.__MOCK}/usage`;
    globalThis.__plans = [];
    globalThis.__ocmScheduler = { plan: async ({ items }) => void globalThis.__plans.push(items), addListener: async () => ({}), ack: async () => {} };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
test('the failed reply is deleted: nothing is planned any more', async ({ app }) => {
  await setUp(app);
  await app.fill('#input', 'LIMITME hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg-resume')).toContainText('Tries again at');
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  app.once('dialog', (d) => d.accept());
  await app.click('#mm-delete');
  const chat = () => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result[0]))));
  await expect.poll(async () => (await chat()).messages.length).toBe(1);
  expect((await chat()).resumeAt).toBeUndefined();
});
test('its time passed while another version of the reply is shown: the phone is not woken for it every minute', async ({ app }) => {
  await app.clock.install();
  await setUp(app);
  await send(app, 'A good answer, please');
  await app.evaluate(() => new Promise((res) => {
    globalThis.__ocmChatsReq().onsuccess = (e) => {
      const c = e.target.result[0];
      indexedDB.open('chronicle').onsuccess = (d) => {
        const t = d.target.result.transaction('conversations', 'readwrite');
        t.objectStore('conversations').put({ ...c, split: undefined, resumeAt: Date.now() + 120_000 });
        t.oncomplete = res;
      };
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.clock.fastForward(65_000);
  await expect.poll(async () => (await plans(app))?.length).toBe(1);
  for (let i = 0; i < 6; i++) await app.clock.fastForward(31_000);
  await expect.poll(async () => (await plans(app))?.length).toBe(0);
});
test('sent again while the usage was still being read: the new reply is not planned to be tried again', async ({ app }) => {
  await setUp(app);
  const held = [];
  await app.route('**/usage', (r) => void held.push(r));
  await app.fill('#input', 'LIMITME hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg-error')).toContainText('usage limit');
  await expect.poll(() => held.length).toBeGreaterThan(0);
  await app.waitForTimeout(500);
  await send(app, 'Something else');
  for (const r of held) await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ usage: { rolling: { status: 'rate-limited', percent: 100, resetsAt: Date.now() + 3600e3 }, weekly: { status: 'ok', percent: 5 }, monthly: { status: 'ok', percent: 5 } } }) });
  await app.waitForTimeout(800);
  const [c] = await app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
  expect(c.resumeAt).toBeUndefined();
});
