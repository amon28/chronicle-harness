import { test, expect, send } from './helpers.js';

// Decision 480 (owner: "I just connected a phone folder and it resent the whole session?"): the session's prompt said
// which phone folder was linked, so linking one changed the prompt – and a changed prompt started a new session with
// the whole chat (182 messages) sent again. Now the prompt does not name it; the next message says it, in the same session.
const PORT = 21852;
test.use({ appSettings: { prefs: { tools: true } } });
test('linking a phone folder in a Claude Code chat: same session, the next message says which folder', async ({ app }) => {
  await app.addInitScript((port) => {
    globalThis.__ocmPhoneFolder = { pick: async () => ({ uri: 'content://x', name: 'Projects' }), list: async () => ({ entries: [] }) };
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
        if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
        return { output: '', exit: 0 };
      },
    };
  }, PORT);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const reply = app.locator('.msg.assistant').last();
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
  await send(app, 'echo one');
  await expect(reply).toContainText('Echo from s', { timeout: 30000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  const sid = /Echo from (s\d+)/.exec(await reply.innerText())[1];

  await send(app, 'show-prompt');
  await expect(reply).toContainText('SESSION<<', { timeout: 30000 });
  await expect(reply).toContainText('A phone folder can be linked to this chat');
  await expect(reply).not.toContainText('is now linked');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

  // the folder is linked from the chat's 📁 sheet
  await app.evaluate(() => document.getElementById('phone-link').click());
  await expect(app.locator('#toast')).toContainText('Linked “Projects”');
  await send(app, 'show-prompt');
  await expect(reply).toContainText('SESSION<<', { timeout: 30000 });
  await expect(reply).not.toContainText('A new Claude Code session');
  await expect(reply).toContainText('the phone folder "Projects" is now linked to this chat');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  // said once: the next message does not repeat it, and it is still the same session
  await send(app, 'show-prompt');
  await expect(reply).toContainText('SESSION<<', { timeout: 30000 });
  await expect(reply).not.toContainText('is now linked');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await send(app, 'echo two');
  await expect(reply).toContainText(`Echo from ${sid}`, { timeout: 30000 });
});
