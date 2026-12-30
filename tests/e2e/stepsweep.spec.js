import { test, expect } from './helpers.js';

// Every drawing of a step that changed a file is remembered, for comments on its lines. Those no longer on the screen were
// let go only after 3 seconds without a new one: a busy agent never gave them (400,000 elements after a minute of steps).
test.use({ appSettings: { prefs: { tools: true } } });
test('steps drawn before are let go also while new ones keep coming', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const add = Set.prototype.add;
    Set.prototype.add = function (v) {
      if (v?.draw && v.node instanceof Element) globalThis.__kept = this;
      return add.call(this, v);
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', `DOCALLS ${JSON.stringify([1, 2].map((i) => ['write_file', { path: `n${i}.txt`, content: 'one\ntwo\n' }]))}`);
  await app.click('#send-btn');
  await app.waitForFunction(() => globalThis.__kept?.size && !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const seen = await app.evaluate(async () => {
    const sizes = [];
    for (let i = 0; i < 36; i++) {
      document.querySelector('.conv-item .conv-title').click(); // draws the chat again
      await new Promise((r) => setTimeout(r, 250));
      sizes.push(globalThis.__kept.size);
    }
    return sizes;
  });
  const drew = seen[8] - seen[4]; // in one second
  expect(drew, 'the chat is drawn again each time').toBeGreaterThan(3);
  expect(seen.at(-1), seen.join(' ')).toBeLessThan(drew * 7); // at most two clean-ups of 3 s apart, not 9 s of drawings
});

// The cards of a reply that is still arriving are kept as built, to be copied. They stayed for as long as the chat did.
test('a finished reply keeps no built copies of its steps', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const set = Map.prototype.set;
    globalThis.__built = [];
    Map.prototype.set = function (k, v) {
      if (v?.tpl) globalThis.__built.push(new WeakRef(v.tpl));
      return set.call(this, k, v);
    };
  });
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant .msg-actions')).toHaveCount(1);
  await app.waitForTimeout(700);
  await app.reload(); // the chat comes from the database now
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-item .conv-title').first().click();
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await app.fill('#input', 'STEPSWITHWORDS please'); // slow enough to be drawn between its steps
  await app.click('#send-btn');
  await app.waitForFunction(() => globalThis.__built.length > 4 && !document.body.classList.contains('streaming'), null, { timeout: 40000 });
  const cdp = await app.context().newCDPSession(app);
  const left = async () => (await cdp.send('HeapProfiler.collectGarbage'), app.evaluate(() => globalThis.__built.filter((r) => r.deref()).length));
  await expect.poll(left, { timeout: 15000 }).toBe(0);
});
