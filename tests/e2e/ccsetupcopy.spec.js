import { test, expect, send } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 556 (owner: "everytime I edit/add/modify stuff like persona or mcp, etc. it always says in claude code that
// it will resend"): a changed persona, tools or MCP servers started a new Claude Code session with the whole chat pasted
// in as text. Now the session is copied whole with the new setup, and the conversation goes on in the copy.
const PORT = 21860;
const ILA = { id: 'p_ila', name: 'Ila', prompt: 'You are Ila.', tools: true };
const NOVA = { id: 'p_nova', name: 'Nova', prompt: 'You are Nova.', tools: true };
test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), ILA, NOVA], defaultPersonaId: 'p_ila' } });

test('a new persona in a Claude Code chat: the session is copied with the new prompt, not started over with the chat as text', async ({ app }) => {
  await app.addInitScript((port) => {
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
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
  const reply = app.locator('.msg.assistant').last();
  const idle = () => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await send(app, 'echo one');
  await expect(reply).toContainText('Echo from s', { timeout: 30000 });
  await idle();
  const sid = /Echo from (s\d+)/.exec(await reply.innerText())[1];
  await send(app, 'echo two');
  await expect(reply).toContainText(`Echo from ${sid}`, { timeout: 30000 });
  await idle();

  // the chat's persona changed
  await app.click('#persona-name-btn');
  await app.click('#chat-persona-current button:has-text("Change")');
  await app.check('#chat-persona-all');
  await app.click('#chat-persona-list .persona-item:has-text("Nova")');
  await expect(app.locator('#chat-persona-current .persona-title')).toHaveText('Nova');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));

  await send(app, 'echo three');
  // a copy of the whole session (its 2 earlier turns kept), the message alone – not the chat as text
  await expect(reply).toContainText(`forked from ${sid} with 2 earlier turns`, { timeout: 30000 });
  await expect(reply).toContainText('prompt lines: 1');
  await expect(reply).toContainText('the session was copied with the new setup – it keeps the conversation');
  await expect(reply).not.toContainText('given the chat so far');
  await idle();
  const copy = /Echo from (s\d+)/.exec(await reply.innerText())[1];
  expect(copy).not.toBe(sid);
  // the copy has the new persona's prompt, and the next message goes on in it with no copying
  await send(app, 'show-prompt');
  await expect(reply).toContainText('You are Nova.', { timeout: 30000 });
  await expect(reply).not.toContainText('You are Ila.');
  await expect(reply).not.toContainText('copied with the new setup');
  await idle();
  await send(app, 'echo four');
  await expect(reply).toContainText(`Echo from ${copy}`, { timeout: 30000 });
});
