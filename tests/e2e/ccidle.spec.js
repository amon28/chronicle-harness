import { test, expect } from './helpers.js';

// Decision 404: each open Claude Code session is a Claude Code process in Linux (a few hundred MB). A chat you left,
// with nothing running in it, lets its session go after a while (here 1.5 s instead of 2 minutes); opening the chat
// again picks the session up, and its next message goes on in it. The real acp-bridge with the fake agent.
const shell = ([port, store]) => {
  globalThis.__ocmCcIdleMs = 1500;
  const cc = (globalThis.__cc = { posts: [] });
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}${store ? '&store=' + encodeURIComponent(store) : ''}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      // the memory report's look at /proc (decision 404)
      if (cmd.includes('/proc/meminfo')) return { output: '402000\t901\tnode\tnode /usr/local/bin/claude \n160000\t880\tnode\tnode /usr/local/bin/claude-agent-acp \n@@ALL 700000 9\n@@MemTotal 11534336\n@@MemAvailable 2097152\n', exit: 0 };
      return { output: '', exit: 0 };
    },
  };
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => {
    if (o?.method === 'POST' && /^http:\/\/127\.0\.0\.1:\d+\/send$/.test(String(url))) cc.posts.push(JSON.parse(o.body));
    return real(url, o);
  };
};
const reply = (app) => app.locator('.msg.assistant').last();
const sidOf = async (app) => {
  await expect(reply(app)).toContainText('Echo from s', { timeout: 20000 });
  return /Echo from (s\d+)/.exec(await reply(app).innerText())[1];
};
async function sendCc(app, text) {
  await app.fill('#input', text);
  await app.click('#send-btn');
  await app.waitForFunction(() => document.body.classList.contains('streaming') || document.querySelector('.msg.assistant:last-child .msg-actions'), null, { timeout: 10000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 60000 });
}
async function startCcChat(app, port, store) {
  await app.addInitScript(shell, [port, store]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
}
const closed = (app) => app.evaluate(() => globalThis.__cc.posts.filter((m) => m.method === 'session/close').map((m) => m.params.sessionId));
async function leave(app) {
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate(() => document.querySelector('#drawer-new').click());
}

test('a Claude Code chat you left lets its session go, and picks it up again when you come back', async ({ app }) => {
  const store = `/tmp/fake-acp-${Date.now()}-${Math.random().toString(36).slice(2)}.json`;
  await startCcChat(app, 41818, store);
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  // the open chat keeps its session, however long you stay
  await app.waitForTimeout(2500);
  expect(await closed(app)).not.toContain(sid);
  await leave(app);
  await expect.poll(() => closed(app), { timeout: 10000 }).toContain(sid);
  // back in the chat: the next message goes on in the same session, not in a new one with the whole chat
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item', { hasText: 'echo one' }).first().click();
  await sendCc(app, 'echo two');
  expect(await sidOf(app)).toBe(sid);
  await expect(reply(app)).not.toContainText('A new Claude Code session');
  await expect(reply(app)).toContainText('prompt lines: 1');
  // picked up with session/resume, which sends nothing back – not session/load, which replays the whole chat
  const ways = await app.evaluate((s) => globalThis.__cc.posts.filter((m) => ['session/load', 'session/resume'].includes(m.method) && m.params.sessionId === s).map((m) => m.method), sid);
  expect(ways).toEqual(['session/resume']);
});

test('a Claude Code that cannot reopen sessions keeps them open', async ({ app }) => {
  await startCcChat(app, 41819, '');
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await leave(app);
  await app.waitForTimeout(3000);
  expect(await closed(app)).not.toContain(sid);
});

test('Settings › Claude Code in Linux › Memory says what the programs hold and which chats keep a session', async ({ app }) => {
  await startCcChat(app, 41820, '');
  await sendCc(app, 'echo one');
  await sidOf(app);
  await app.evaluate(() => document.querySelector('#cc-mem').click());
  const out = app.locator('#cc-mem-out');
  await expect(out).toContainText('Phone: 2.0 GB free of 11.0 GB');
  await expect(out).toContainText('Claude Code processes: 1, 393 MB');
  await expect(out).toContainText('Chats with an open Claude Code session: 1 – echo one');
  await expect(out).toContainText('Claude Code adapter (pid 880)');
});
