import { test, expect } from './helpers.js';

// Claude Code's background work (decision 284, owner: "it said it is running something in the background but no
// tell"). The real acp-bridge with the fake agent: a command left running is on the ⏳ chip; when it ends Claude Code
// goes on by itself, and that turn is a reply in the chat instead of updates that land nowhere.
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
async function ccChat(app, port) {
  await app.addInitScript(shell, port);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
}
const chip = (app) => app.locator('#helpers-btn');

test('a command Claude Code leaves running is shown, and the turn it takes by itself when it ends is a reply', async ({ app }) => {
  await ccChat(app, 21810);
  await app.fill('#input', 'bg-task');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('The search runs in the background.', { timeout: 60000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await expect(chip(app)).toHaveText('⏳ 1 background task running');
  await chip(app).click();
  await expect(app.locator('#helpers-items .bg-card')).toContainText('python3 search.py');
  await expect(app.locator('#helpers-items .bg-card')).toContainText('/tmp/tasks/bx7.output');
  await app.locator('#helpers-sheet [data-close]').click();
  // it ends, and Claude Code goes on by itself: a new reply, marked as one nobody asked for
  await expect(chip(app)).toHaveText('⏳ 1 background task done', { timeout: 20000 });
  const auto = app.locator('.msg.assistant').last();
  await expect(auto).toContainText('269 songs matched.', { timeout: 20000 });
  await expect(auto).toContainText('Claude Code went on by itself');
  await expect(auto).toContainText('python3 search.py');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  // the next message goes on in the same session (the chat is as the session knows it, decision 252)
  await app.fill('#input', 'echo next');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('prompt lines: 1', { timeout: 30000 }); // not a new session given the chat again
  await expect(app.locator('.msg.assistant').last()).not.toContainText('A new Claude Code session');
});

test('a background task can be stopped from its card; an older adapter is still shown', async ({ app }) => {
  await ccChat(app, 21811);
  await app.fill('#input', 'bg-task-long');
  await app.click('#send-btn');
  await expect(chip(app)).toHaveText('⏳ 1 background task running', { timeout: 60000 });
  await chip(app).click();
  await app.locator('#helpers-items .bg-card .helper-cancel').click();
  await expect(app.locator('#helpers-items .bg-card')).toContainText('stopped', { timeout: 10000 });
  await app.locator('#helpers-sheet [data-close]').click();
  // an adapter that reports no tasks: the command's own result is enough to show it, and its turn after still lands
  await app.fill('#input', 'bg-task-old');
  await app.click('#send-btn');
  await expect(chip(app)).toContainText('1 background task running', { timeout: 30000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('269 songs matched.', { timeout: 20000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('Claude Code went on by itself');
});

// Decision 501 (owner: "This session has finished responding earlier. I closed the app and the new replies suddenly
// disappeared"): a turn Claude Code took by itself that is text alone went on in its note's part – one part – and was
// taken out when it ended as one where "nothing came after the note". It stays, on screen and after a restart.
test('a turn Claude Code took by itself with text alone stays when it ends, and after the app starts again', async ({ app }) => {
  await ccChat(app, 21858);
  await app.fill('#input', 'bg-task-old');
  await app.click('#send-btn');
  const auto = app.locator('.msg.assistant').last();
  await expect(auto).toContainText('269 songs matched.', { timeout: 40000 });
  await expect(auto).toContainText('Claude Code went on by itself');
  // it ends (the adapter's usage after the turn): still there
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 70000 });
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(app.locator('.msg.assistant').last()).toContainText('269 songs matched.');
  // and saved with the chat
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('.conv-item', { hasText: 'bg-task-old' }).first().click();
  await expect(app.locator('.msg.assistant')).toHaveCount(2);
  await expect(app.locator('.msg.assistant').last()).toContainText('269 songs matched.');
});

// Decision 649 (owner: "It stopped responding?"): the chat of such a turn was looked for in the saved chats only, and a
// temporary chat is not among them – its ⏳ stayed "running" and what Claude Code went on to say was dropped
test('in a temporary chat too, the turn Claude Code takes by itself is a reply', async ({ app }) => {
  await app.addInitScript(shell, 22062);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await expect(app.locator('#temp-bar')).toBeVisible();
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await app.fill('#input', 'bg-task');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('The search runs in the background.', { timeout: 60000 });
  const auto = app.locator('.msg.assistant').last();
  await expect(auto).toContainText('269 songs matched.', { timeout: 20000 });
  await expect(auto).toContainText('Claude Code went on by itself');
  await expect(chip(app)).toHaveText('⏳ 1 background task done');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
  await expect(app.locator('#temp-bar')).toBeVisible();
  // left: it is gone, and nothing of it is written into another chat
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('.msg.assistant')).toHaveCount(0);
});
