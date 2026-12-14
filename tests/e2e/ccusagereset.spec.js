import { test, expect } from './helpers.js';

// Decision 479 (owner: "Claude usage meter doesn't update properly"): the drawer kept the figures Claude Code gave
// before its limits reset, with "resets now", until Claude Code was asked again – in the background that happens only
// while it runs. A window whose reset has passed since then is shown at 0 with the time it reset.
test('a usage window that reset since Claude Code was asked shows 0%, not the old figure', async ({ app }) => {
  await app.addInitScript(() => {
    const now = Date.now();
    const H = 36e5;
    try {
      localStorage.setItem('ocm.cache.ccReady', JSON.stringify({ installed: true, auth: 'yes', at: now }));
      localStorage.setItem('ocm.cache.ccUsage', JSON.stringify({ at: now - 6 * H, windows: [{ key: '5h', label: '5-hour limit', pct: 63, resetsAt: now - H }, { key: 'week', label: 'Weekly · all models', pct: 52, resetsAt: now + 50 * H }] }));
    } catch {
      /* no storage */
    }
    globalThis.__ocmShell = { status: async () => ({ available: true, installed: true }), addListener: async () => ({ remove() {} }), kill: async () => {}, exec: async () => ({ output: '', exit: 0 }) };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  const cu = app.locator('#cc-usage-line');
  await expect(cu.locator('.meter')).toHaveCount(2, { timeout: 10000 });
  await expect(cu.locator('.meter').first()).toContainText('5-hour');
  await expect(cu.locator('.meter').first()).toContainText(/0% · reset \d/);
  await expect(cu.locator('.meter').first()).not.toContainText('63%');
  await expect(cu.locator('.meter').first().locator('.meter-bar i')).toHaveAttribute('style', /width: 0%/);
  // the weekly one has not reset: as Claude Code said
  await expect(cu.locator('.meter').nth(1)).toContainText('52% · resets 2d');
});

// Decision 481 (owner: "I hit refresh this is what it showed" – "As of Wed, Dec 9"): the adapter reads the figures from
// Claude Code with a 5-second limit and, past it, passes on Claude Code's own /usage text – which was not read, so every
// Refresh kept the old figures without a word. That text is read now.
test("Refresh reads Claude Code's own /usage text when the adapter passes it on", async ({ app }) => {
  await linux(app, 21853, 'plain');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#cc-usage-line').getByRole('button', { name: 'Details' }).click();
  const sheet = app.locator('#cc-usage-sheet');
  await expect(sheet).toContainText('27% · resets', { timeout: 30000 });
  await expect(sheet).toContainText('Weekly · all models');
  await expect(sheet).toContainText('44% · resets');
  await expect(sheet).not.toContainText('not in a form Chronicle can read');
});

test('an answer that cannot be read is said, and shown as it came – not the old figures as if new', async ({ app }) => {
  await linux(app, 21854, 'junk');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#cc-usage-line').getByRole('button', { name: 'Details' }).click();
  const sheet = app.locator('#cc-usage-sheet');
  await expect(sheet).toContainText('not in a form Chronicle can read', { timeout: 30000 });
  await expect(sheet.locator('.ccu-raw')).toContainText('Usage is shown at claude.ai');
  await expect(sheet.locator('.ccu-raw')).not.toContainText('@');
});

const linux = (app, port, usage) =>
  app.addInitScript(({ port, usage }) => {
    const now = Date.now();
    try {
      localStorage.setItem('ocm.cache.ccReady', JSON.stringify({ installed: true, auth: 'yes', at: now }));
      localStorage.setItem('ocm.cache.ccUsage', JSON.stringify({ at: now - 72 * 36e5, windows: [{ key: '5h', label: '5-hour limit', pct: 63, resetsAt: now - 70 * 36e5 }] }));
    } catch {
      /* no storage */
    }
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => {
        const head = cmd.split('\n')[0];
        if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
        if (head === '# ocm-claude start') {
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&usage=${usage}&secret=${encodeURIComponent(secret)}`);
          return { output: `@@PORT ${port}\n`, exit: 0 };
        }
        return { output: '', exit: 0 };
      },
    };
  }, { port, usage });
