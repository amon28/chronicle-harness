import { test, expect } from './helpers.js';

test.use({ appSettings: { prefs: { tools: true } } });

test('git history: a reply that changes files becomes a commit, and Restore brings the old files back', async ({ app }) => {
  // first reply: writes app.py etc. – then switch history on (the files now = the first commit)
  await app.fill('#input', 'PATCHME please');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.click('#files-btn');
  await app.click('#git-box summary');
  await app.check('#git-auto');
  await expect(app.locator('#git-log .git-row')).toHaveCount(1);
  await expect(app.locator('#git-log')).toContainText('Start of the history');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  // second reply changes files again: one more commit, named after the request
  await app.fill('#input', 'PATCHME again');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.click('#files-btn');
  await expect(app.locator('#git-log .git-row')).toHaveCount(2, { timeout: 5000 }).catch(async () => {
    await app.click('#git-box summary');
    await app.click('#git-box summary');
    await expect(app.locator('#git-log .git-row')).toHaveCount(2);
  });
  await expect(app.locator('#git-log .git-row').first()).toContainText('PATCHME again');
  // restore the first: recorded as a third commit
  app.once('dialog', (d) => d.accept());
  await app.locator('#git-log .git-row').nth(1).locator('.act').click();
  await expect(app.locator('#git-log .git-row')).toHaveCount(3);
  await expect(app.locator('#git-log .git-row').first()).toContainText('Restore');
});

test('"What this chat changed" shows one diff of everything since the chat started', async ({ app }) => {
  await app.fill('#input', 'PATCHME please');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.click('#files-btn');
  await app.click('#ws-changes');
  await expect(app.locator('#ws-changes-box .changes-card > summary').first()).toContainText('2 files changed');
  await expect(app.locator('#ws-changes-box')).toContainText('app.py');
});

// decision 288: the git Claude Code keeps in the chat's Linux folder (it stays there) is shown on request
test("the Linux folder's own git history is shown in the panel", async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__gitRepo = false;
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        if (!cmd.includes('git rev-parse --is-inside-work-tree')) return { output: '', exit: 0 };
        if (!globalThis.__gitRepo) return { output: '', exit: 0 };
        return { output: '@@GIT\n@@BRANCH main\n@@DIRTY 2\n@@C\tab12cd3\t1764600000\tAdd the song list\n@@C\t9f00e11\t1764590000\tFirst commit\n', exit: 0 };
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', 'PATCHME please'); // a file in the chat: the 📁 chip shows
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.click('#files-btn');
  await app.click('#git-box summary');
  await app.click('#git-linux-btn');
  await expect(app.locator('#git-linux-log')).toContainText('No git repository in this chat');
  await app.evaluate(() => (globalThis.__gitRepo = true));
  await app.click('#git-linux-btn');
  await expect(app.locator('#git-linux-log .git-row')).toHaveCount(2);
  await expect(app.locator('#git-linux-log')).toContainText('Branch main · 2 commits · 2 files changed since the last commit');
  await expect(app.locator('#git-linux-log .git-row').first()).toContainText('Add the song list');
});
