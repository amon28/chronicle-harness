// Decision 709: Restart on an agent's card, while it writes a reply, asks first.
import { test, expect } from './helpers.js';
import { FakeCC, last, open, type } from './ccfake.js';

test.use({ appSettings: { prefs: { tools: true } } });

test('Claude Code writes a reply: Restart asks, Cancel lets it go on, Restart restarts', async ({ app }) => {
  const cc = new FakeCC(22460);
  await open(app, cc);
  let finish;
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'Half of it ');
    await new Promise((r) => (finish = r));
    cc.say(sid, 'and the rest.');
  };
  await type(app, 'write');
  await expect(last(app)).toContainText('Half of it', { timeout: 20000 });
  const starts = () => app.evaluate(() => globalThis.__starts);
  await app.evaluate(() => {
    globalThis.__starts = 0;
    const was = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (o) => (String(o.cmd).startsWith('# ocm-claude start') && globalThis.__starts++, was(o));
  });
  await app.evaluate(() => {
    document.getElementById('open-settings').click();
    const d = document.getElementById('cc-box');
    d.open = true;
    d.dispatchEvent(new Event('toggle'));
  });
  await expect(app.locator('#cc-start')).toBeEnabled({ timeout: 15000 });
  const tap = () => app.evaluate(() => document.getElementById('cc-start').click());
  const ask = app.locator('#choose-sheet');
  await tap();
  await expect(ask).toHaveClass(/open/, { timeout: 3000 });
  await expect(ask).toContainText('writing a reply');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await app.waitForTimeout(500);
  expect(await starts()).toBe(0);
  finish();
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(last(app)).toContainText('Half of it and the rest.');
  // nothing is written now: no question
  await tap();
  await expect.poll(starts).toBe(1);
  await expect(ask).not.toHaveClass(/open/);
  await cc.stop();
});
