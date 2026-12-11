import { test, expect, send, lastRequest } from './helpers.js';

// decision 342: a chat that used Claude Code (with its tool steps) and went back to a normal model – that model's own
// tool calls still work, and Claude Code's steps do not read as calls it made
const PORT = 21734;
test.use({ appSettings: { prefs: { tools: true } } });
test('after Claude Code with tool steps, a normal model in the same chat calls its own tools', async ({ app, request }) => {
  await app.addInitScript((port) => {
    globalThis.__ocmDevice = { status: async () => ({ batteryFree: true, allFiles: false }), location: async () => ({ lat: 52.52, lon: 13.4, accuracy: 900, address: 'Berlin Mitte', time: Date.now() }) };
    let running = null;
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        const head = cmd.split('\n')[0];
        if (head === '# ocm-claude status') return { output: ['@@NODE v22.11.0', '@@PY yes', '@@CLAUDE 2.1.325 (Claude Code)', '@@ACP yes', '@@AUTH yes claude.ai -', running ? `@@RUNNING 4242 ${running}` : '', '@@END'].join('\n'), exit: 0 };
        if (head === '# ocm-claude start') {
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
          running = port;
          return { output: `@@PORT ${port}\n`, exit: 0 };
        }
        if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
        if (head === '# ocm-claude stop') return (running = null), { output: '@@STOPPED\n', exit: 0 };
        return { output: '', exit: 0 };
      },
    };
  }, PORT);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const reply = app.locator('.msg.assistant').last();

  // 1. Claude Code, with a tool step (Chronicle's list_models over MCP)
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
  await send(app, 'mcp list_models');
  await expect(reply).toContainText('mcp__chronicle__list_models', { timeout: 20000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });

  // 2. a normal model in the same chat: it is offered its tools and its own call goes round
  await app.click('#model-btn');
  await app.click('#model-list .model-item:not(.cc-model) >> nth=0');
  await send(app, 'AFTERCC list the files');
  await expect(reply).toContainText('AFTERCC tool result', { timeout: 20000 });
  const req = await lastRequest(request);
  // every tool result answers a call of this model's, and Claude Code's turn is no call of its own
  const ids = new Set(req.messages.flatMap((m) => (m.tool_calls || []).map((c) => c.id)));
  expect(req.messages.filter((m) => m.role === 'tool').every((m) => ids.has(m.tool_call_id))).toBe(true);
  expect([...ids]).toEqual(['call_acc']);
  // Claude Code's turn: its words, its steps named as its own at the end; the prompt says those tools are not this model's
  const ccTurn = req.messages.find((m) => m.role === 'assistant' && /MCP chronicle/.test(m.content || ''));
  expect(ccTurn.content).toMatch(/\(Claude Code wrote this reply; its steps, done with its own tools – not yours: mcp__chronicle__list_models\)$/);
  expect(ccTurn.content).not.toContain('[Tool:');
  expect(req.messages[0].content).toContain('Those tools are not yours');

  // 3. it copies Claude Code's name for a Chronicle tool: the tool itself runs
  await send(app, 'AFTERCC-ALIAS list them again');
  await expect(reply).toContainText('AFTERCC tool result: The workspace is empty', { timeout: 20000 });
  // …and one of Claude Code's own tools: refused plainly, not "turn it on"
  await send(app, 'AFTERCC-BASH run ls');
  await expect(reply).toContainText("AFTERCC tool result: Bash is not one of your tools – it is Claude Code's", { timeout: 20000 });
});
