import { test, expect } from './helpers.js';

// Decision 594: background text jobs on Antigravity, the user's own choice – off by default, with the risk said at the switch.
test.use({ appSettings: { prefs: { tools: true } } });
test.beforeEach(async ({ app }) => {
  await app.addInitScript(() => {
    try {
      localStorage.setItem('ocm.cache.agyReady', JSON.stringify({ installed: true, auth: 'yes', at: Date.now() }));
    } catch {
      /* a sandboxed frame */
    }
    globalThis.__agyStarts = 0;
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ id, cmd }) => {
        const head = cmd.split('\n')[0];
        if (id === 'antigravity' && head === '# ocm-agy status') return { output: '@@AGY 1.6.2\n@@AUTH yes\n@@END\n', exit: 0 };
        if (id === 'antigravity' && head === '# ocm-claude start') {
          globalThis.__agyStarts++;
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=21892&secret=${encodeURIComponent(secret)}`);
          return { output: '@@PORT 21892\n', exit: 0 };
        }
        return { output: '', exit: 0 };
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});
const page = async (app, name) => {
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.evaluate((n) => document.querySelector(`.set-item[data-page="${n}"]`).click(), name);
};
const flip = async (app) => {
  await page(app, 'account');
  await app.evaluate(() => (document.querySelector('#agy-box').open = true));
  await app.click('label:has(#pref-agy-jobs)');
};
const close = async (app) => {
  await app.waitForTimeout(600); // auto-save
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
};

test('off until you switch it on; then a job runs on it; off again sets the job back', async ({ app }) => {
  await page(app, 'tools');
  await expect(app.locator('#pref-helper option[value^="agy:"]')).toHaveCount(0);
  await flip(app);
  await expect(app.locator('label:has(#pref-agy-jobs)')).toContainText("May be against Google's terms");
  await page(app, 'tools');
  for (const id of ['#pref-helper', '#pref-advisor', '#pref-learn-model']) await expect(app.locator(`${id} option[value="agy:default"]`)).toHaveCount(1);
  await expect(app.locator('#pref-fallback option[value^="agy:"]')).toHaveCount(0);
  await app.locator('#pref-helper').selectOption('agy:default');
  await close(app);
  await app.fill('#input', '/polish i has went to the shop yesterday');
  await app.click('#send-btn');
  await expect(app.locator('#input')).toHaveValue(/^CC-JOB\(.*i has went to the shop/, { timeout: 25000 });
  expect(await app.evaluate(() => globalThis.__agyStarts)).toBe(1);

  // both stay after a restart
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect(app.locator('#pref-agy-jobs')).toBeChecked();
  await page(app, 'tools');
  await expect(app.locator('#pref-helper')).toHaveValue('agy:default');
  await flip(app);
  await page(app, 'tools');
  await expect(app.locator('#pref-helper')).toHaveValue('auto');
  await expect(app.locator('#pref-helper option[value^="agy:"]')).toHaveCount(0);
  await close(app);
  await app.fill('#input', '/polish i has went');
  await app.click('#send-btn');
  await expect(app.locator('#input')).not.toHaveValue(/polish/, { timeout: 15000 });
  expect(await app.evaluate(() => globalThis.__agyStarts)).toBe(0); // a normal model did it
});

test('Write for me in its chat: on its own model once the switch is on, and off it says where the switch is (decision 643)', async ({ app }) => {
  await app.click('#model-btn');
  await app.locator('.agy-model').first().click();
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toContainText('Antigravity wants to: Edit main.py', { timeout: 20000 });
  await app.click('#ask-options .menu-item:has-text("Allow")');
  await expect(app.locator('#stop-btn, #send-btn.stop')).toHaveCount(0);
  await app.fill('#input', '/impersonate');
  await app.click('#send-btn');
  await expect(app.locator('#toast')).toContainText('switch those on for Antigravity');
  await flip(app);
  await close(app);
  await app.fill('#input', '/impersonate');
  await app.click('#send-btn');
  await expect(app.locator('#input')).toHaveValue(/^CC-JOB\(/, { timeout: 25000 });
});
