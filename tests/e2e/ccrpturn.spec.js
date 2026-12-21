import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 403: in a roleplay on Claude Code, the context that goes with each message (world info, notes, how to write)
// is not sent again while it is unchanged – Claude Code keeps every message, so each copy stayed in its context.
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
const LORE = 'The Moonblade is an old sword that hums. ' + 'It was forged in the north. '.repeat(14);
const PHI = 'Write 1-4 short paragraphs. ' + 'Keep the prose tight and concrete. '.repeat(10);
const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', lorebookId: 'lb_t', card: { name: 'Mira', description: 'Mira guards the old library at night.', personality: 'dry', scenario: 'The library.', first_mes: '*looks up* We are closed.' } };
const SETTINGS = {
    personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA],
    lorebooks: [{ id: 'lb_t', name: 'Things', scanDepth: 4, entries: [{ id: 'le1', name: 'The sword', keys: ['Moonblade'], content: LORE, enabled: true }] }],
    rpPresets: [{ id: 'rpp_l', name: 'Long', model: '', effort: '', rpMain: 'PRESETMAIN', rpPhi: PHI, rpNote: '', samplers: { max_tokens: 400 } }],
    rpPresetId: 'rpp_l',
};
test.use({ appSettings: SETTINGS });

/** The roleplay with Mira, on Claude Code; message(text) → what Claude Code got. */
async function openRp(app, port) {
  await app.addInitScript(shell, port);
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: '*looks up* We are closed.', at: Date.now() }] }); t.oncomplete = res; }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
  await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('Library'))?.querySelector('.conv-title')?.click());
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await app.evaluate(() => document.querySelector('#model-btn').click());
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await expect(app.locator('#model-name')).toContainText('Claude Code');
  return async (text) => {
    const n = await app.locator('.msg.assistant').count();
    await app.fill('#input', text);
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').nth(n);
    await expect(reply).toContainText('SESSION<<', { timeout: 30000 });
    return /MESSAGE<<([\s\S]*)>>/.exec(await reply.innerText())[1];
  };
}

// decision 417: how often it goes again is a setting
test.describe('sent with every message (Settings › Roleplay)', () => {
  test.use({ appSettings: { ...SETTINGS, prefs: { ccRpRepeat: 'always' } } });
  test('the second message has all of it again, and the sheet says so', async ({ app }) => {
    const message = await openRp(app, 21821);
    await message('I found the Moonblade. show-prompt');
    const second = await message('Is the Moonblade yours? show-prompt');
    expect(second).toContain('The Moonblade is an old sword that hums.');
    expect(second).toContain('Keep the prose tight and concrete.');
    expect(second).not.toContain('Still in force');
    await app.click('#ctx-btn');
    await expect(app.locator('#ctx-rows')).toContainText('Sent in full with every message (Settings › Roleplay)');
  });
});

test('the second message leaves out the world info and instructions the session already has; the sheet says so', async ({ app }) => {
  await app.addInitScript(shell, 21817);
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: '*looks up* We are closed.', at: Date.now() }] }); t.oncomplete = res; }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
  await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('Library'))?.querySelector('.conv-title')?.click());
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await app.evaluate(() => document.querySelector('#model-btn').click());
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await expect(app.locator('#model-name')).toContainText('Claude Code');

  const message = async (text) => {
    const n = await app.locator('.msg.assistant').count();
    await app.fill('#input', text);
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').nth(n);
    await expect(reply).toContainText('SESSION<<', { timeout: 30000 });
    return /MESSAGE<<([\s\S]*)>>/.exec(await reply.innerText())[1];
  };
  const first = await message('I found the Moonblade. show-prompt');
  expect(first).toContain('The Moonblade is an old sword that hums.');
  expect(first).toContain('Keep the prose tight and concrete.');

  const second = await message('Is the Moonblade yours? show-prompt');
  expect(second).not.toContain('The Moonblade is an old sword that hums.');
  expect(second).not.toContain('Keep the prose tight and concrete.');
  expect(second).toContain('1 world-info entry');
  expect(second).toContain('Still in force, as given in an earlier message and unchanged since: the instructions above on how to write');
  expect(second).toContain('Length: at most about 300 words.');

  // the context sheet says how big it is and that it is not repeated
  await app.click('#ctx-btn');
  await expect(app.locator('#ctx-rows')).toContainText('Sent again only when it changes, and in full every 10 messages');
});

// decision 552: the real date and time (decision 289's "[Sent …]" line) are not sent in a roleplay – they are the
// owner's, not the story's
test('a roleplay message to Claude Code does not say when it was sent', async ({ app }) => {
  const message = await openRp(app, 21823);
  await message('Hello. show-prompt');
  await message('Is anyone here? show-prompt'); // a message into the running session: before 552 it began with the time
  await expect(app.locator('.msg.assistant').last()).toContainText('SENT<<none>>');
});
