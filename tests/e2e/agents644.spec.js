import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 644: what worked for Claude Code and not for Codex or Antigravity. The stand-in Linux and Codex are codex.spec.js's.
const shell = ([port, version]) => {
  try {
    localStorage.setItem('ocm.cache.codexReady', JSON.stringify({ installed: true, auth: 'yes', version, at: Date.now() }));
  } catch {
    /* a sandboxed frame */
  }
  globalThis.__ocmNpmHttp = async (u) => ({ status: 200, body: JSON.stringify({ version: u.includes('@openai/codex') ? '0.200.0' : '0.0.1' }) });
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ id, cmd }) => {
      const head = cmd.split('\n')[0];
      if (id !== 'codex') return { output: '', exit: 0 };
      if (head === '# ocm-codex status') return { output: `@@CODEX ${version}\n@@AUTH yes\n@@END\n`, exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&codex=1&secret=${encodeURIComponent(secret)}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
const linux = async (app, port, version = '0.200.0') => {
  await app.addInitScript(shell, [port, version]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const last = (app) => app.locator('.msg.assistant').last();
const settings = async (app, name) => {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.evaluate((n) => document.querySelector(`.set-item[data-page="${n}"]`).click(), name);
};
const close = (app) => app.evaluate(() => { document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()); document.body.classList.contains('drawer-open') && document.getElementById('scrim').click(); });
const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', card: { name: 'Mira', description: 'Mira guards the old library at night.', first_mes: 'We are closed.' } };
const CODY = { id: 'p_cody', name: 'Cody', prompt: 'You are Cody.', model: 'codex:default' };

test.describe('a preset or a persona on Codex', () => {
  test.use({
    appSettings: {
      personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA, CODY],
      defaultPersonaId: 'p_cody',
      rpPresets: [{ id: 'rpp_cx', name: 'On Codex', model: 'codex:default', effort: 'high', rpMain: 'PRESETMAIN Write vivid scenes.' }],
      rpPresetId: 'rpp_cx',
    },
  });
  test('a new roleplay starts on Codex, with the preset’s effort; a normal model picked in one still wins', async ({ app }) => {
    for (const [id, title] of [['rpn', 'Night shift'], ['rpd', 'Day shift']])
      await app.evaluate(
        ([id, title]) => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id, title, personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: 'We are closed.', at: Date.now() }] }); t.oncomplete = res; }; }),
        [id, title],
      );
    await linux(app, 22056);
    await settings(app, 'rppreset');
    await expect(app.locator('#rp-preset-model')).toHaveValue('codex:default');
    await expect(app.locator('#rp-preset-model optgroup[label="Codex (your ChatGPT account)"] option').first()).toHaveText('Codex');
    await expect(app.locator('#rp-preset-effort')).toHaveValue('high');
    await close(app);
    const open = async (title) => {
      await app.evaluate(() => document.querySelector('#menu-btn').click());
      await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
      await app.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t))?.querySelector('.conv-title')?.click(), title);
      await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
    };
    await open('Night shift');
    await expect(app.locator('#model-name')).toHaveText('Codex');
    await expect(app.locator('#effort-btn')).toHaveText('🧠 high');
    await app.fill('#input', 'Please, one minute.');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('(gpt-neo, high)', { timeout: 30000 });
    await open('Day shift');
    await expect(app.locator('#model-name')).toHaveText('Codex');
    await app.evaluate(() => document.querySelector('#model-btn').click());
    await app.click('#model-list .model-item:not(.cc-model) >> nth=0');
    await expect(app.locator('#model-name')).not.toContainText('Codex');
    await expect(app.locator('#toast')).toContainText('its preset “On Codex” picks Codex elsewhere');
  });
  test('a persona’s own Codex model: its new chat starts there, and its page keeps it', async ({ app }) => {
    await linux(app, 22057);
    await expect(app.locator('#model-name')).toHaveText('Codex');
    await app.fill('#input', 'hi');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('turns=[hi]', { timeout: 30000 });
    // the context sheet: Codex has /compact, so it is offered (it was Claude Code's only)
    await app.evaluate(() => document.querySelector('#ctx-btn').click());
    await expect(app.locator('#ctx-compact')).toBeVisible();
    await expect(app.locator('#ctx-compact')).toHaveText('📝 Compact now – Codex’s /compact');
  });
});

test.describe('only Codex is set up, no key', () => {
  test.use({ appSettings: { apiKey: '' } });
  test('the start screen says to pick it, and Settings does not open by itself', async ({ app }) => {
    await linux(app, 22058);
    await app.waitForTimeout(1500); // Settings opened by itself once the models were loaded
    await expect(app.locator('#settings-sheet')).not.toHaveClass(/open/);
    await expect(app.locator('.empty')).toContainText('Pick Codex for this chat to start.');
    await app.click('.empty .primary-btn');
    await app.locator('.codex-model').first().click();
    await expect(app.locator('.empty')).not.toContainText('to start');
    await expect(app.locator('.empty')).toContainText('Codex'); // the model's name on the start screen follows a pick
    await app.fill('#input', 'hi');
    await app.click('#send-btn');
    await expect(last(app)).toContainText('turns=[hi]', { timeout: 30000 });
  });
});

test('a temporary chat on Codex says that Codex keeps it', async ({ app }) => {
  await linux(app, 22060);
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await expect(app.locator('#temp-bar')).toContainText('not saved, gone when you leave it');
  await app.click('#model-btn');
  await app.locator('.codex-model').first().click();
  await expect(app.locator('#temp-bar')).toContainText('not saved here, but Codex keeps it in its own history');
});

test('a newer Codex is said once and on its card', async ({ app }) => {
  await linux(app, 22059, '0.179.0');
  await settings(app, 'account');
  await app.evaluate(() => { const d = document.getElementById('codex-box'); d.open = true; d.dispatchEvent(new Event('toggle')); });
  await expect(app.locator('#codex-install')).toHaveText('Update to 0.200.0', { timeout: 15000 });
  await expect(app.locator('#codex-status')).toContainText('Update available: 0.200.0');
  await expect(app.locator('#toast')).toContainText('Codex 0.200.0 is out (you have 0.179.0)');
});

// decision 645: it came as a reply nobody asked for, with a failed tool card and the dots still running
test('an MCP server Codex could not start is a short notice, not a reply', async ({ app }) => {
  await linux(app, 22061);
  await app.click('#model-btn');
  await app.locator('.codex-model').first().click();
  await app.fill('#input', 'deadmcp');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('turns=[deadmcp]', { timeout: 30000 });
  await expect(app.locator('#toast')).toContainText('Codex could not start the MCP server “comfy ui”', { timeout: 15000 });
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  await expect(app.locator('#messages')).not.toContainText('went on by itself');
});
