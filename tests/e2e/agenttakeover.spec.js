import http from 'node:http';
import { test, expect } from './helpers.js';

// A reply an agent (Claude Code…) began and a normal model went on with (the chat was moved to that model): what the model
// adds – its steps, its words – goes to the next request and is still there after the app was closed again.
const PORT = 21874;
let server;
let asked; // the requests, as sent
let answers; // one per request: lists of chunks; the last one 'hold' leaves the answer open
test.beforeEach(async () => {
  asked = [];
  answers = [];
  server = http.createServer((q, r) => {
    let body = '';
    q.on('data', (d) => (body += d));
    q.on('end', () => {
      r.writeHead(200, { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' });
      asked.push(JSON.parse(body));
      const list = answers.shift() || [{ content: 'ok' }];
      for (const delta of list) if (delta !== 'hold') r.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      if (list.at(-1) === 'hold') return;
      r.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: list[0].tool_calls ? 'tool_calls' : 'stop' }] })}\n\ndata: [DONE]\n\n`);
    });
  });
  await new Promise((f) => server.listen(PORT, '127.0.0.1', f));
});
test.afterEach(() => {
  server.closeAllConnections();
  return new Promise((f) => server.close(f));
});
test.use({ appSettings: { prefs: { tools: true, toolShell: true, agentMode: 'auto' } } });

const fakes = () => {
  if (window !== window.top) return;
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, distro: 'debian' }),
    install: async () => {},
    uninstall: async () => {},
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
    exec: async ({ cmd }) => (/make all/.test(cmd) ? new Promise(() => {}) : { output: /git push/.test(cmd) ? 'git push went well\n' : '', exit: 0 }),
  };
};
const shell = (id, command) => [{ tool_calls: [{ index: 0, id, type: 'function', function: { name: 'shell', arguments: JSON.stringify({ command }) } }] }];
const PARTS = [
  { t: 'text', s: 'I test it first.' },
  { t: 'tool', id: 'a1', title: 'npm test', kind: 'execute', status: 'completed', output: '12 passed' },
  { t: 'text', s: 'The first half' },
];
const seed = async (app, half) => {
  await app.addInitScript(fakes);
  await app.evaluate(async ({ parts, half }) => {
    const at = Date.now();
    const rounds = [{ content: 'I test it first.', reasoning: '', calls: [{ id: 'a1', name: 'shell', arguments: '{"path":"npm test"}', result: '12 passed', status: 'done', acp: true }] }];
    const reply = { role: 'assistant', content: half, model: 'Claude Code', personaId: 'general', at, acpParts: parts, rounds, cut: { reason: 'closed' } };
    const conv = { id: 'over', title: 'Taken over', createdAt: at, updatedAt: at, personaId: 'general', messages: [{ role: 'user', content: 'ship it', at }, reply] };
    await new Promise((res) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => {
        const tx = q.result.transaction('conversations', 'readwrite');
        tx.objectStore('conversations').put(conv);
        tx.oncomplete = res;
      };
    });
  }, { parts: half ? PARTS : PARTS.slice(0, 2), half });
  await reopen(app);
  await app.route('**/chat/completions', (route) => route.continue({ url: `http://127.0.0.1:${PORT}/` }));
};
const reopen = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-title', { hasText: 'Taken over' }).click();
};
/** Android kills the app: no event tells the page. */
const kill = async (app) => {
  await app.evaluate(() => window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true));
  await reopen(app);
};
const last = (app) => app.locator('.msg.assistant').last();
const stored = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatReq('over').onsuccess = (e) => res(e.target.result.messages.at(-1)))));

test("Resume: the model's own steps go to it, and survive the app being closed again", async ({ app }) => {
  await seed(app, '');
  answers = [shell('n1', 'git push'), shell('n2', 'make all')];
  await last(app).locator('.msg-cut button', { hasText: 'Resume' }).click();
  await expect.poll(() => asked.length, { timeout: 20000 }).toBe(2);
  const text = JSON.stringify(asked[1].messages);
  expect(text).toContain('npm test'); // what the agent did, as text
  expect(asked[1].messages.filter((m) => m.role === 'tool').map((m) => m.content.trim())).toEqual([expect.stringContaining('git push went well')]);
  await app.waitForTimeout(1200);
  await kill(app);
  await expect(last(app).locator('.msg-cut')).toContainText('make all');
  const calls = (await stored(app)).rounds.flatMap((r) => r.calls.map((c) => c.id));
  expect(calls).toEqual(['a1', 'n1', 'n2']);
});

test('Continue: what was added stays when the app is closed in it, and later models read it', async ({ app }) => {
  await seed(app, 'The first half');
  answers = [[{ content: ' and THE CONTINUED PART' }, 'hold']];
  await app.locator('.msg.assistant .msg-cut button', { hasText: 'Continue' }).click();
  await expect(last(app)).toContainText('THE CONTINUED PART', { timeout: 20000 });
  await app.waitForTimeout(9500); // the save every few seconds
  await kill(app);
  await expect(last(app)).toContainText('The first half and THE CONTINUED PART');
  await app.fill('#input', 'and now?');
  await app.click('#send-btn');
  await expect.poll(() => asked.findLast((r) => JSON.stringify(r.messages).includes('and now?')) != null, { timeout: 20000 }).toBe(true);
  expect(JSON.stringify(asked.findLast((r) => JSON.stringify(r.messages).includes('and now?')).messages)).toContain('The first half and THE CONTINUED PART');
});
