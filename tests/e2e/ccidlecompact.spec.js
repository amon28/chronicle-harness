import { test, expect } from './helpers.js';

// Decision 492 (owner: "it does idle auto compact so I want to stop it in chronicles"): a switch on the Claude Code card
// sets Claude Code's own idleCompaction in its settings.json in Linux. A stand-in Linux keeps the file's one value.
const shell = (start) => {
  const cc = (globalThis.__cc = { idle: start, mem: '', cmds: [] });
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: `@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n${cc.idle ? '@@IDLECOMPACT ' + cc.idle + '\n' : ''}${cc.mem ? '@@AUTOMEMORY ' + cc.mem + '\n' : ''}@@END\n`, exit: 0 };
      if (head === '# ocm-claude idle-compact') {
        cc.cmds.push(cmd);
        if (globalThis.__ccIdleFail) return { output: '@@IDLEFAIL its settings.json is not valid JSON\n', exit: 0 };
        cc.idle = / on idleCompaction$/.test(cmd.trim()) ? 'default' : 'off';
        return { output: `@@IDLECOMPACT ${cc.idle}\n`, exit: 0 };
      }
      if (head === '# ocm-claude auto-memory') {
        cc.cmds.push(cmd);
        cc.mem = / on autoMemoryEnabled$/.test(cmd.trim()) ? 'default' : 'off';
        return { output: `@@SET ${cc.mem}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
async function openCard(app, start) {
  await app.addInitScript(shell, start);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="account"]');
  await app.locator('#cc-box summary').click();
  await expect(app.locator('#cc-status')).toContainText('✓ Claude Code 2.1.325 installed');
}
const box = (app) => app.locator('#cc-idle-compact');

test('the switch turns Claude Code’s idle compaction off and on again, and shows what the file says', async ({ app }) => {
  await openCard(app, '');
  await expect(app.locator('#cc-idle-row')).toBeVisible();
  await expect(box(app)).toBeChecked(); // not in the file: Claude Code's default, on
  await box(app).uncheck();
  await expect(app.locator('#toast')).toContainText('Claude Code no longer compacts chats left alone.');
  await expect(box(app)).not.toBeChecked();
  const cmds = await app.evaluate(() => globalThis.__cc.cmds);
  expect(cmds).toHaveLength(1);
  expect(cmds[0]).toContain('${CLAUDE_CONFIG_DIR:-$HOME/.claude}/settings.json');
  expect(cmds[0].trim()).toMatch(/ off idleCompaction$/);
  // read back from Linux when the card is checked again
  await app.click('#cc-recheck');
  await expect(box(app)).not.toBeChecked();
  await box(app).check();
  await expect(app.locator('#toast')).toContainText('Claude Code compacts long chats left alone again.');
  expect((await app.evaluate(() => globalThis.__cc.cmds)).at(-1).trim()).toMatch(/ on idleCompaction$/);
});

test('set off by hand, it shows off; a settings.json that is not JSON is not touched', async ({ app }) => {
  await openCard(app, 'off');
  await expect(box(app)).not.toBeChecked();
  await app.evaluate(() => (globalThis.__ccIdleFail = true));
  await box(app).click(); // not check(): it goes back to unchecked
  await expect(app.locator('#toast')).toContainText('Could not change it: its settings.json is not valid JSON');
  await expect(box(app)).not.toBeChecked(); // back to what the file says
  await app.evaluate(() => (globalThis.__cc.idle = 'unreadable'));
  await app.click('#cc-recheck');
  await expect(box(app)).toBeDisabled();
  await expect(app.locator('#cc-idle-note')).toContainText('could not be read');
});

// decision 498: Claude's own memory (auto memory) switched the same way, beside idle compaction
test('the switch turns Claude Code’s own memory off and on again, apart from idle compaction', async ({ app }) => {
  await openCard(app, '');
  const mem = app.locator('#cc-automem');
  await expect(app.locator('#cc-automem-row')).toBeVisible();
  await expect(mem).toBeChecked();
  await mem.uncheck();
  await expect(app.locator('#toast')).toContainText('Claude Code no longer keeps or reads its own memory notes.');
  let cmds = await app.evaluate(() => globalThis.__cc.cmds);
  expect(cmds).toHaveLength(1);
  expect(cmds[0]).toContain('# ocm-claude auto-memory');
  expect(cmds[0].trim()).toMatch(/ off autoMemoryEnabled$/);
  // idle compaction is untouched, and both read back from Linux
  await expect(box(app)).toBeChecked();
  await app.click('#cc-recheck');
  await expect(mem).not.toBeChecked();
  await expect(box(app)).toBeChecked();
  await mem.check();
  await expect(app.locator('#toast')).toContainText('Claude Code keeps its own memory notes again.');
  cmds = await app.evaluate(() => globalThis.__cc.cmds);
  expect(cmds.at(-1).trim()).toMatch(/ on autoMemoryEnabled$/);
});
