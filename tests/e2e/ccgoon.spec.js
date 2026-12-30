import { test, expect, MOCK } from './helpers.js';

// Send with nothing typed in a Claude Code chat (decision 287, owner: "I pressed the send button without writing
// anything … Why did it use a different model?"): it carries on in the chat's Claude Code session, not with the preset's
// own model, and adds no message of yours.
const shell = (port) => {
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
const last = (app) => app.locator('.msg.assistant').last();
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

test('carry on with nothing typed goes to Claude Code, in the same session, with no new message of yours', async ({ app }) => {
  await app.addInitScript(shell, 21812);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.fill('#input', 'echo hello');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
  await idle(app);
  const sid = (await last(app).innerText()).match(/Echo from (s\d+)/)[1];
  await app.waitForTimeout(400); // a second tap within 0.3 s does nothing (709)
  await app.click('#send-btn'); // nothing typed: carry on
  await expect(last(app)).toContainText(`CARRY-ON in ${sid} | prompt lines: 1`, { timeout: 30000 });
  await idle(app);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(last(app)).toContainText('Claude Code');
  // /guide steers the carry-on the same way
  await app.fill('#input', '/guide she hangs up first');
  await app.click('#send-btn');
  await expect(last(app)).toContainText(`CARRY-ON in ${sid} with guidance`, { timeout: 30000 });
  await idle(app);
  // Write for me: written by the chat's Claude Code model in a session of its own, not by the preset's model
  await app.evaluate(() => document.getElementById('cmp-impersonate').click());
  await expect(app.locator('#input')).toHaveValue(/^CC-JOB\(model default, /, { timeout: 30000 });
  await app.fill('#input', '');
  // the next message still goes on in the same session
  await app.fill('#input', 'echo after');
  await app.click('#send-btn');
  await expect(last(app)).toContainText(`Echo from ${sid}`, { timeout: 30000 });
});

// decision 396: Continue on a Claude Code reply goes on in its session and adds to that reply (it was refused with
// "send continue" – outdated since the carry-on of decision 287)
test('Continue on a Claude Code reply adds to it, from the same session', async ({ app }) => {
  await app.addInitScript(shell, 21814);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.fill('#input', 'echo hello');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
  await idle(app);
  const sid = (await last(app).innerText()).match(/Echo from (s\d+)/)[1];
  await last(app).locator('button[aria-label="Continue"]').click();
  await expect(last(app)).toContainText(`CONTINUED in ${sid}`, { timeout: 30000 });
  await idle(app);
  await expect(last(app)).toContainText(`Echo from ${sid}`); // the same reply, added to
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  // the session has the whole reply: the next message goes on in it, not in a new session
  await app.fill('#input', 'echo after');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('echo after |', { timeout: 30000 });
  await idle(app);
  await expect(last(app)).toContainText(`Echo from ${sid}`);
  await expect(last(app)).not.toContainText('A new Claude Code session');
});

// decision 400 (owner's choice): a Claude Code chat's title (and its story memory and scene tracker) is written by
// Claude Code, in a job session of its own – it was never set by itself in a Claude Code chat
test.describe('titles', () => {
  test.use({ appSettings: { prefs: { autoTitle: true } } });
  test('a Claude Code chat names itself with Claude Code, not the normal model', async ({ app, request }) => {
    await app.addInitScript(shell, 21816);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
    const api = async () => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && /title/i.test(String(r.messages[0]?.content))).length;
    const before = await api();
    await app.fill('#input', 'echo hello');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
    await idle(app);
    await app.evaluate(() => document.querySelector('#menu-btn').click());
    await expect(app.locator('.conv-item.active .conv-name')).toContainText('CC-JOB(model default', { timeout: 30000 });
    expect(await api()).toBe(before); // no title request to the normal API
  });
});

// decision 392: a Claude Code chat allowed to write first does so in its own session (it never wrote first before)
test.describe('writing first', () => {
  test.use({ appSettings: { prefs: { proactive: true, quietFrom: '00:00', quietTo: '00:00', proactiveCap: 3 } } });
  test('a Claude Code chat writes first in its session after the quiet stretch, once', async ({ app }) => {
    await app.clock.install();
    await app.addInitScript(shell, 21815);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
    await app.fill('#input', 'echo hello');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
    await idle(app);
    const sid = (await last(app).innerText()).match(/Echo from (s\d+)/)[1];
    await app.click('#persona-name-btn');
    await app.selectOption('#chat-proactive', '2');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.clock.fastForward('02:10:00');
    await expect(app.locator('.proactive-note')).toHaveCount(1, { timeout: 30000 });
    await expect(last(app)).toContainText(`WROTE-FIRST in ${sid}`, { timeout: 30000 }); // in the chat's own session
    await expect(app.locator('.msg.user')).toHaveCount(1); // no message of yours
    await idle(app);
    await app.clock.fastForward('04:00:00');
    await app.waitForTimeout(1000);
    await expect(app.locator('.proactive-note')).toHaveCount(1); // once per silence
  });
});

// decision 289: Claude Code is told the date, not the time – each message says when it was sent, in the user's zone
test.describe('the time of day', () => {
  test.use({ timezoneId: 'Asia/Manila' });
  test('each message to Claude Code says when it was sent, in the user’s time zone', async ({ app }) => {
    await app.addInitScript(shell, 21813);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
    await app.fill('#input', 'what-time');
    await app.click('#send-btn');
    await expect(last(app)).toContainText(/TIME \[Sent .+ – the user's local time \(Asia\/Manila\)\]/, { timeout: 60000 });
  });
});
