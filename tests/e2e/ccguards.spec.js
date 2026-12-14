import { test, expect } from './helpers.js';

// Decision 473 (from a review of Claude Code chats): another model is not picked while Claude Code writes (the reply's
// end needs the session it ran in – the chat was left "writing"), and Send with nothing typed after a message of yours
// that has no reply asks Claude Code for it, not the chat's normal model.
const shell = (port) => {
  // the bridge's health check can be held, so a reply stays "starting Claude Code…" as long as the test needs
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => {
    if (String(u).endsWith('/health') && globalThis.__holdHealth) await globalThis.__holdHealth;
    return realFetch(u, o);
  };
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await realFetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
const last = (app) => app.locator('.msg.assistant').last();
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

test('another model is not picked while Claude Code writes; the reply ends in its session', async ({ app }) => {
  await app.addInitScript(shell, 21850);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.fill('#input', 'echo one');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
  await idle(app);
  const sid = (await last(app).innerText()).match(/Echo from (s\d+)/)[1];

  await app.evaluate(() => {
    globalThis.__holdHealth = new Promise((r) => (globalThis.__releaseHealth = r));
  });
  await app.fill('#input', 'echo two');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('starting Claude Code', { timeout: 15000 });
  await app.click('#model-btn');
  await app.click('#model-list .model-item:not(.cc-model) >> nth=0');
  await expect(app.locator('#toast')).toContainText('Wait for Claude Code to finish');
  await app.click('#model-sheet [data-close]'); // the list stays open: closed by hand
  await expect(app.locator('#model-sheet')).not.toHaveClass(/open/);
  await app.evaluate(() => globalThis.__releaseHealth());
  await expect(last(app)).toContainText(`Echo from ${sid}`, { timeout: 30000 });
  await idle(app);
  // still a Claude Code chat: the next message goes on in the same session
  await app.evaluate(() => (globalThis.__holdHealth = null));
  await app.fill('#input', 'echo three');
  await app.click('#send-btn');
  await expect(last(app)).toContainText(`Echo from ${sid}`, { timeout: 30000 });
  await expect(last(app)).toContainText('echo three');
});

test('Send with nothing typed after your own unanswered message asks Claude Code for the reply', async ({ app }) => {
  await app.addInitScript(shell, 21851);
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'c473', title: 'Unanswered', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'user', content: 'echo waiting for a reply', at: Date.now() }] }); t.oncomplete = res; }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.click('.conv-item:has-text("Unanswered")');
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await app.click('#send-btn'); // nothing typed
  await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
  await idle(app);
  await expect(last(app)).toContainText('Claude Code');
  await expect(app.locator('.msg.user')).toHaveCount(1); // no new message of yours
});
