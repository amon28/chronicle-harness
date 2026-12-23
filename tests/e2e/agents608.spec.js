import { test, expect, send, MOCK } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 608: what other models' chats had and a chat on Claude Code did not – your hooks around Chronicle's tools, the
// roleplay clean-ups and the prefill, memory, the preset's effort, a mod's editReply, a try again at the limit's reset,
// and manage_mcp. The real acp-bridge with the fake agent.
const shell = (port) => {
  globalThis.__hookRuns = [];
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
      if (cmd.includes('GUARD-MEMORY')) return globalThis.__hookRuns.push('guard'), { output: 'no notes today\n', exit: 2 };
      if (cmd.includes('AFTER-LIST')) return globalThis.__hookRuns.push('after'), { output: 'seen by the hook\n', exit: 0 };
      return { output: '', exit: 0 };
    },
  };
};
const onClaudeCode = async (app, port) => {
  await app.addInitScript(shell, port);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
};
const lastReply = (app) => app.locator('.msg.assistant').last();

test.describe('your hooks', () => {
  test.use({
    appSettings: {
      prefs: { tools: true, toolShell: true },
      hooks: [
        { id: 'h1', name: 'guard', event: 'pre_tool', matcher: 'memory', command: 'echo GUARD-MEMORY; exit 2', enabled: true },
        { id: 'h2', name: 'after', event: 'post_tool', matcher: 'roleplay_presets', command: 'echo AFTER-LIST', enabled: true },
      ],
    },
  });
  test('one before a tool blocks the call with its reason, one after adds its output', async ({ app }) => {
    await onClaudeCode(app, 21920);
    await send(app, 'mcp memory {"action":"add","text":"Alex likes tea"}');
    await expect(lastReply(app)).toContainText('memory ERROR', { timeout: 30000 });
    await expect(lastReply(app)).toContainText('no notes today');
    await send(app, 'mcp roleplay_presets {"action":"list"}');
    await expect(lastReply(app)).toContainText('roleplay_presets ->', { timeout: 30000 });
    await expect.poll(() => app.evaluate(() => globalThis.__hookRuns)).toEqual(['guard', 'after']);
  });
});

const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', card: { name: 'Mira', description: 'Mira guards the old library at night.', first_mes: '*looks up* We are closed.' } };
const RP = {
  prefs: { tracker: true, rpNoEmoji: true },
  personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA],
  rpPresets: [{ id: 'rpp_x', name: 'Deep', model: 'claude-code:default', effort: 'high', rpMain: 'PRESETMAIN', rpPhi: 'Two paragraphs.', rpPrefill: 'She said:' }],
  rpPresetId: 'rpp_x',
};
test.describe('a roleplay', () => {
  test.use({ appSettings: RP });
  test('gets its scene sheet, the prefill as an instruction, and the preset’s effort', async ({ app }) => {
    await app.addInitScript(shell, 21921);
    await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), trackerOn: true, tracker: { text: 'Place: the reading room' }, messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: '*looks up* We are closed.', at: Date.now() }] }); t.oncomplete = res; }; }));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => document.querySelector('#menu-btn').click());
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
    await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('Library'))?.querySelector('.conv-title')?.click());
    await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
    await app.evaluate(() => document.querySelector('#model-btn').click());
    await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
    const say = async (text) => {
      const n = await app.locator('.msg.assistant').count();
      await app.fill('#input', text);
      await app.click('#send-btn');
      await expect(app.locator('.msg.assistant').nth(n)).toContainText('MESSAGE<<', { timeout: 30000 });
      return app.locator('.msg.assistant').nth(n).innerText();
    };
    const first = await say('Hello 🙂 show-prompt');
    expect(first).toContain('EFFORT<<high>>');
    expect(first).toContain('Place: the reading room');
    expect(first).toContain('She said:');
    expect(first).not.toContain('🙂'); // “no emoji” cleans the finished reply (which repeats the message here)
    const second = await say('And now? show-prompt');
    expect(second.split('MESSAGE<<')[1]).not.toContain('Place: the reading room\n'); // unchanged: not sent again
    expect(second).toContain('She said:'); // asked for with every reply
    await expect(app.locator('#effort-btn')).toContainText('high');
  });
});

test.describe('memories', () => {
  test.use({ appSettings: { prefs: { useMemory: true }, memories: [{ id: 'm1', text: 'Alex has a dog called Biscuit.', scope: 'global', createdAt: Date.now(), updatedAt: Date.now() }] } });
  test('one that fits goes with a message once, framed as the app’s', async ({ app }) => {
    await onClaudeCode(app, 21922);
    await send(app, 'What should I feed my dog? show-prompt');
    await expect(lastReply(app)).toContainText('what it remembers that may fit this message', { timeout: 30000 });
    await expect(lastReply(app)).toContainText('Alex has a dog called Biscuit.');
    await send(app, 'And how often does the dog eat? show-prompt');
    await expect(lastReply(app)).toContainText('And how often', { timeout: 30000 });
    await expect(lastReply(app)).not.toContainText('Biscuit');
  });
});

test('a mod’s editReply changes the reply, and the next message goes on in the same session', async ({ app }) => {
  const mod = `/*! @mod ${JSON.stringify({ id: 'ed', name: 'Ed', permissions: ['edit'] })} */\nmod.on('editReply', (r) => r.content + ' THE END');`;
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.click('#open-mods');
  await app.setInputFiles('#mod-file', { name: 'e.js', mimeType: 'text/javascript', buffer: Buffer.from(mod) });
  await expect(app.locator('#mod-install-sheet')).toHaveClass(/open/);
  await app.click('#mi-go');
  await expect(app.locator('#mod-list')).toContainText('Ed');
  await onClaudeCode(app, 21923);
  await send(app, 'echo one');
  await expect(lastReply(app)).toContainText('THE END', { timeout: 30000 });
  const session = async () => /Echo from (\S+)/.exec(await lastReply(app).innerText())[1];
  const was = await session();
  await send(app, 'echo two');
  await expect(lastReply(app)).toContainText('THE END', { timeout: 30000 });
  expect(await session()).toBe(was);
});

test.describe('the plan’s limit', () => {
  test.describe('with its switch on (Settings › Notifications)', () => {
    test.use({ appSettings: { prefs: { autoResumeAgents: true } } });
    test('your message is sent again at the reset; Cancel takes that back', async ({ app }) => {
      await app.clock.install();
      await onClaudeCode(app, 21924);
      await send(app, 'limit-me 60 first');
      const row = app.locator('.msg-resume');
      await expect(row).toContainText('Sends your message again at', { timeout: 30000 });
      await expect(row).toContainText('Claude Code limit resets');
      await app.clock.fastForward(130_000);
      await expect(lastReply(app)).toContainText('LIMIT-OVER', { timeout: 30000 });
      await expect(row).toHaveCount(0);
      await send(app, 'limit-me 3600 second');
      await expect(row).toBeVisible({ timeout: 30000 });
      await row.locator('button').click();
      await expect(row).toHaveCount(0);
      await app.clock.fastForward(3700_000);
      await expect(lastReply(app).locator('.msg-error')).toContainText('session limit');
    });
  });
  test('off (as it comes): the error offers it, and nothing is sent without that tap', async ({ app }) => {
    await app.clock.install();
    await onClaudeCode(app, 21925);
    await send(app, 'limit-me 600 off');
    const row = app.locator('.msg-resume');
    await expect(row).toContainText('Your Claude Code limit resets at', { timeout: 30000 });
    await row.locator('button').click();
    await expect(row).toContainText('Sends your message again at');
    await app.clock.fastForward(700_000);
    await expect(lastReply(app)).toContainText('LIMIT-OVER', { timeout: 30000 });
  });
});

test.describe('manage_mcp', () => {
  test.use({ appSettings: { prefs: { tools: true, toolCreate: true } } });
  test('a server is added after your OK and is in the session from the next message', async ({ app }) => {
    await onClaudeCode(app, 21926);
    await app.fill('#input', `mcp manage_mcp {"action":"add","name":"pics","url":"${MOCK}/mcp-pics"}`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-sheet')).toHaveClass(/open/, { timeout: 30000 });
    await expect(app.locator('#ask-sheet')).toContainText('Add the MCP server “pics”');
    await app.locator('#ask-sheet').getByText('Add it', { exact: true }).click();
    await expect(lastReply(app)).toContainText('Added pics', { timeout: 30000 });
    await send(app, 'mcp-info');
    await expect(lastReply(app)).toContainText('pics:http', { timeout: 30000 });
  });
});
