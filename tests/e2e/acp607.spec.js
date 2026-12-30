import { test, expect } from './helpers.js';

// Decision 607: what the review found in chats with an agent (Claude Code here, the real bridge and a stand-in agent).
const shell = (port) => {
  // the bridge's health check can be held, so a reply can be stopped while it is still "starting Claude Code…"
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
const say = async (app, t) => {
  await app.fill('#input', t);
  await app.click('#send-btn');
};
async function ccChat(app, port) {
  await app.addInitScript(shell, port);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
}

test('Retry on a reply it carried on with carries on again – your last message is not answered twice', async ({ app }) => {
  await ccChat(app, 21908);
  await say(app, 'echo hello');
  await expect(last(app)).toContainText('Echo from s', { timeout: 60000 });
  await idle(app);
  await app.waitForTimeout(350); // (the stand-in can answer within 0.3 s of Send: a tap then is the second half of a double tap, decision 709)
  await app.click('#send-btn'); // nothing typed: carry on
  await expect(last(app)).toContainText('CARRY-ON in', { timeout: 30000 });
  await idle(app);
  const was = await last(app).innerText();
  await last(app).locator('.act-more').click();
  await app.click('#mm-retry');
  await expect(last(app)).not.toHaveText(was, { timeout: 30000 });
  await idle(app);
  await expect(last(app)).toContainText('CARRY-ON in');
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(last(app)).toContainText('CARRY-ON');
  await expect(last(app).locator('.pager-num')).toHaveText('2/2');
});

test('words typed as the answer to its question are a no, and your next message', async ({ app }) => {
  await ccChat(app, 21909);
  await say(app, 'edit the file');
  await expect(app.locator('#ask-question')).toContainText('Edit main.py', { timeout: 60000 });
  await app.fill('#ask-other', 'echo use the other file');
  await app.click('#ask-send');
  await expect(app.locator('.msg.user').last()).toContainText('use the other file', { timeout: 30000 });
  await expect(last(app)).toContainText('Echo from s', { timeout: 30000 });
  await idle(app);
  await expect(app.locator('.msg.assistant').first()).not.toContainText('stopped: cancelled');
});

test('what it does by itself while your message is got ready does not leave the chat writing for good', async ({ app }) => {
  await ccChat(app, 21910);
  await say(app, 'bg-task');
  await expect(last(app)).toContainText('The search runs in the background.', { timeout: 60000 });
  await idle(app);
  await app.evaluate(() => {
    globalThis.__holdHealth = new Promise((r) => (globalThis.__releaseHealth = r));
  });
  await say(app, 'echo second');
  await app.waitForTimeout(5500); // the background command ends now, and it goes on by itself
  await app.evaluate(() => {
    globalThis.__holdHealth = null;
    globalThis.__releaseHealth();
  });
  await expect(last(app)).toContainText('Echo from s', { timeout: 30000 });
  await idle(app);
  await say(app, 'echo third');
  await expect(app.locator('.msg.user')).toHaveCount(3);
  await expect(last(app)).toContainText('Echo from s', { timeout: 30000 });
  await idle(app);
});

test('a picked model that is not offered any more: the reply says which one answered', async ({ app }) => {
  await app.addInitScript(shell, 21911);
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'cc1', title: 'Old model', createdAt: Date.now(), updatedAt: Date.now(), acp: { agentId: 'acp_claude_phone', cc: true, model: 'opus-gone' }, messages: [{ role: 'user', content: 'hi', at: Date.now() }, { role: 'assistant', content: 'hello', at: Date.now() }] }); t.oncomplete = res; }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: 'Old model' }).click();
  await say(app, 'echo hello');
  await expect(last(app)).toContainText('is not offered by Claude Code now', { timeout: 60000 });
  await expect(last(app)).toContainText('Default (recommended) answers');
  await idle(app);
});
