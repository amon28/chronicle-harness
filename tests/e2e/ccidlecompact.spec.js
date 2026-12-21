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
const settingsNow = (app) =>
  app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get('settings');
      q.onsuccess = () => res(q.result);
    };
  }));
const agentBox = (app) => app.locator('#cc-idle-agent');
const rpBox = (app) => app.locator('#cc-idle-rp');

// Decision 538 (owner: "can we do selective auto idle compaction? Claude code in agent chat, yes. Claude code roleplay chat
// no. settings for these too."): two switches, Chronicle's own – sent with each chat's session, settings.json not touched
test('idle compaction: on for agent chats and off for roleplays by default, each switched on its own', async ({ app }) => {
  await openCard(app, 'off'); // what settings.json says no longer decides it
  await expect(app.locator('#cc-idle-row')).toBeVisible();
  await expect(agentBox(app)).toBeChecked();
  await expect(rpBox(app)).not.toBeChecked();
  await rpBox(app).check();
  await expect(app.locator('#toast')).toContainText('Idle compaction on for roleplays.');
  await agentBox(app).uncheck();
  await expect(app.locator('#toast')).toContainText('Idle compaction off for agent chats.');
  await expect.poll(async () => { const p = (await settingsNow(app)).prefs; return [p.ccIdleAgent, p.ccIdleRp]; }).toEqual([false, true]);
  expect(await app.evaluate(() => globalThis.__cc.cmds)).toEqual([]); // nothing written in Linux
  await app.click('#cc-recheck');
  await expect(agentBox(app)).not.toBeChecked();
  await expect(rpBox(app)).toBeChecked();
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
  // idle compaction is untouched (it is Chronicle's own now), and memory reads back from Linux
  await expect(agentBox(app)).toBeChecked();
  await app.click('#cc-recheck');
  await expect(mem).not.toBeChecked();
  await expect(agentBox(app)).toBeChecked();
  await mem.check();
  await expect(app.locator('#toast')).toContainText('Claude Code keeps its own memory notes again.');
  cmds = await app.evaluate(() => globalThis.__cc.cmds);
  expect(cmds.at(-1).trim()).toMatch(/ on autoMemoryEnabled$/);
});
