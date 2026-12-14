import { test, expect, send } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 499 (owner: "I only enabled 1 tool under its dropdown. my context goes to 13k to 23k … same 23k [with all]"):
// a persona's single tools (toolPicks) count for Claude Code and PC agents too – the "chronicle" MCP server lists only
// them, and a call to one taken away is refused. The real acp-bridge with the fake agent, which lists and calls.
const PORT = 21857;
const CREATOR = ['test_roleplay_reply', 'edit_persona', 'edit_lorebook', 'picture_settings', 'list_personas', 'read_persona', 'save_character', 'save_lorebook', 'save_persona', 'shortcuts', 'manage_mcp'];
const ILA = { id: 'p_ila', name: 'Ila (light)', prompt: 'You are Ila.', tools: true, toolset: { image: false, autonomy: false }, toolPicks: { off: CREATOR, on: ['schedule_task'] } };
test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), ILA], defaultPersonaId: 'p_ila' } });

test("a persona's single tools: Claude Code is given only those of a group, and the others are refused", async ({ app }) => {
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
  await send(app, 'mcp roleplay_presets {"action":"list"}');
  await expect(reply).toContainText('roleplay_presets ->', { timeout: 30000 });
  const listed = /tools: ([^|]*)\|/.exec(await reply.innerText())[1].split(',').map((s) => s.trim());
  expect(listed).toContain('roleplay_presets');
  for (const n of CREATOR) expect(listed).not.toContain(n);
  expect(listed).toContain('memory'); // the other groups stay as they are
  // a group off for the persona gives nothing, except a tool given from it on its own
  expect(listed).toContain('schedule_task');
  expect(listed).not.toContain('search_chats');
  expect(listed).not.toContain('make_image');
  await expect(reply).not.toContainText('roleplay_presets ERROR');
  // one taken away is refused if it is called all the same
  await send(app, 'mcp save_persona {"name":"X","prompt":"Y"}');
  await expect(app.locator('.msg.assistant').last()).toContainText('save_persona ERROR', { timeout: 30000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('not available in this chat');
});
