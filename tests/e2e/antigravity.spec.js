import { test, expect } from './helpers.js';

// Google Antigravity in Linux (decision 589): a stand-in Linux answers the card's commands; Start makes the mock server
// run the real acp-bridge with a fake ACP agent behind it.
test.use({ appSettings: { prefs: { tools: true } } });
test.beforeEach(async ({ app }) => {
  await app.addInitScript(() => {
    const ls = {};
    const g = (globalThis.__agy = { installed: false, signed: false, polls: 0, cmds: [], typed: [] });
    globalThis.__ocmCcChatsHost = '/tmp/ocm-agy-chats';
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async (n, f) => ((ls[n] ||= []).push(f), { remove() {} }),
      kill: async () => {},
      ptyStart: async () => {},
      ptyWrite: async ({ data }) => void g.typed.push(data),
      ptyResize: async () => {},
      ptyKill: async () => {},
      exec: async ({ id, cmd }) => {
        const head = cmd.split('\n')[0];
        if (id !== 'antigravity') return { output: '', exit: 0 };
        g.cmds.push(head);
        if (head === '# ocm-agy status') return { output: (g.installed ? `@@AGY 1.6.2\n@@AUTH ${g.signed ? 'yes' : 'no'}\n` : '') + '@@END\n', exit: 0 };
        if (head === '# ocm-agy install') return { output: '@@STARTED\n', exit: 0 };
        if (head === '# ocm-agy poll') {
          if (++g.polls < 2) return { output: "@@LOG\n== Google's installer\n\n@@STATE\nrunning\n", exit: 0 };
          g.installed = true;
          return { output: '@@LOG\n@@VERSIONS\nagy 1.6.2\n@@DONE\n\n@@STATE\nexit 0\n', exit: 0 };
        }
        if (head === '# ocm-claude start') {
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          g.run = / -- (.*?) >/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=21788&secret=${encodeURIComponent(secret)}`);
          return { output: '@@PORT 21788\n', exit: 0 };
        }
        return { output: '', exit: 0 };
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});
const openCard = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.evaluate(() => {
    const d = document.getElementById('agy-box');
    d.open = true;
    d.dispatchEvent(new Event('toggle'));
  });
};
const tap = (app, id) => app.evaluate((i) => document.getElementById(i).click(), id);

test('Antigravity: install, sign in yourself, start, chat, its models, and back to a normal model', async ({ app }) => {
  await openCard(app);
  const status = app.locator('#agy-status');
  await expect(status).toContainText('Not installed yet.');
  await expect(app.locator('#agy-start')).toBeDisabled();
  await tap(app, 'agy-install');
  await expect(status).toContainText('✓ Antigravity 1.6.2 installed · not signed in yet', { timeout: 15000 });
  // the user's own terminal: the sign-in is typed at the prompt, not run
  await tap(app, 'agy-terminal');
  await expect.poll(() => app.evaluate(() => globalThis.__agy.typed)).toEqual(['agy login --no-browser']);
  await app.click('#pty-close');
  await app.evaluate(() => (globalThis.__agy.signed = true));
  await openCard(app);
  await tap(app, 'agy-recheck');
  await expect(status).toContainText('✓ signed in (in Antigravity)');
  await tap(app, 'agy-start');
  await expect(status).toContainText('running on 127.0.0.1:21788', { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__agy.run)).toBe('"$A" acp');

  // a chat: the header, the permission question and the reply all carry its name, not Claude Code's
  await tap(app, 'agy-chat');
  await expect(app.locator('#model-name')).toHaveText('Antigravity');
  await app.fill('#input', 'fix the bug');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toContainText('Antigravity wants to: Edit main.py', { timeout: 15000 });
  await app.click('#ask-options .menu-item:has-text("Allow")');
  const reply = app.locator('.msg.assistant').last();
  await expect(reply).toContainText('Done (allow) for:', { timeout: 15000 });
  await expect(reply).toContainText('fix the bug');
  await expect(reply).not.toContainText('Claude Code');

  // the models its session offered are in the picker now; one of them, with its thinking level
  await app.click('#model-btn');
  await app.click('.agy-model:has-text("Antigravity · Sonnet")');
  await expect(app.locator('#model-name')).toHaveText('Antigravity · Sonnet');
  await app.fill('#input', 'echo hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('sonnet', { timeout: 15000 });

  // Chronicle's own tools reach it over the bridge
  await app.fill('#input', 'mcp-info');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('chronicle:http | meta: {} |', { timeout: 15000 }); // and none of Claude Code's own options

  // a normal model picked: a normal chat again
  await app.click('#model-btn');
  await app.click('.model-item:not(.cc-model) >> nth=0');
  await expect(app.locator('#model-name')).not.toContainText('Antigravity');
});

test('Antigravity is in the picker only when it is installed', async ({ app }) => {
  await app.click('#model-btn');
  await expect(app.locator('.model-item').first()).toBeVisible();
  await expect(app.locator('.agy-model')).toHaveCount(0);
  await app.click('#model-sheet [data-close]');
  await app.evaluate(() => (globalThis.__agy.installed = true));
  await openCard(app);
  await expect(app.locator('#agy-status')).toContainText('installed');
  await app.click('#settings-sheet [data-close]');
  await app.click('#model-btn');
  await expect(app.locator('.agy-model')).toHaveCount(1);
});
