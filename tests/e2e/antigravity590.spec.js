import { test, expect, MOCK } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 590: Antigravity in one-on-one roleplays, and as a tool other models hand a task to (its terms permit both).
const MIRA = { id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', card: { name: 'Mira', description: 'Mira guards the old library at night.', personality: 'dry', scenario: 'The library.', first_mes: '*looks up* We are closed.' } };
test.use({ appSettings: { personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA], prefs: { tools: true, toolAntigravity: true } } });
test.beforeEach(async ({ app }) => {
  await app.addInitScript(() => {
    try {
      localStorage.setItem('ocm.cache.agyReady', JSON.stringify({ installed: true, auth: 'yes', at: Date.now() }));
    } catch {
      /* a sandboxed frame */
    }
    globalThis.__ocmCcChatsHost = '/tmp/ocm-agy-chats';
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ id, cmd }) => {
        const head = cmd.split('\n')[0];
        if (id === 'antigravity' && head === '# ocm-agy status') return { output: '@@AGY 1.6.2\n@@AUTH yes\n@@END\n', exit: 0 };
        if (id === 'antigravity' && head === '# ocm-claude start') {
          const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
          await fetch(`${globalThis.__MOCK}/__spawn-acp?port=21891&secret=${encodeURIComponent(secret)}`);
          return { output: '@@PORT 21891\n', exit: 0 };
        }
        return { output: '', exit: 0 };
      },
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});

test('a one-on-one roleplay on Antigravity plays the character', async ({ app }) => {
  await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: '*looks up* We are closed.', at: Date.now() }, { role: 'user', content: 'Please.', at: Date.now() }, { role: 'assistant', personaId: 'p_mira', content: 'One minute.', at: Date.now() }] }); t.oncomplete = res; }; }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
  await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('Library'))?.querySelector('.conv-title')?.click());
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await app.evaluate(() => document.querySelector('#model-btn').click());
  await app.click('#model-list .agy-model >> nth=0');
  await expect(app.locator('#model-name')).toContainText('Antigravity');
  await app.fill('#input', 'Good evening. show-prompt');
  await app.click('#send-btn');
  const reply = app.locator('.msg.assistant').last();
  await expect(reply).toContainText('you play Mira in it', { timeout: 30000 });
  await expect(reply).toContainText('Mira guards the old library at night.');
  await expect(reply).toContainText('Good evening.');
});

test('a normal model hands a task to Antigravity and gets its answer', async ({ app, request }) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify([['antigravity', { task: 'please edit main.py' }]])}`);
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toContainText('Antigravity (in Linux, working for the assistant) wants to: Edit main.py', { timeout: 30000 });
  await app.click('#ask-options .menu-item:has-text("Allow")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  const last = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1);
  expect(last.tools.some((t) => t.function.name === 'antigravity')).toBe(true);
  expect(last.tools.some((t) => t.function.name === 'claude_code')).toBe(false); // its own switch
  expect(last.messages.filter((m) => m.role === 'tool')[0].content).toContain("on the user's Google account; it took 1 step: edit]");
});

// decision 644: said for Claude Code only
test('a helper asked for by an Antigravity model’s name is pointed to its tool; a test reply on it says which switch it needs', async ({ app, request }) => {
  await app.evaluate(() => localStorage.setItem('ocm.cache.agyModels', JSON.stringify({ current: 'neo-1', models: [{ value: 'neo-1', name: 'Neo One' }], effort: {} })));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const told = async (calls) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify(calls)}`);
    await app.click('#send-btn');
    await expect.poll(async () => JSON.stringify((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1)?.messages.at(-1) || ''), { timeout: 20000 }).toContain('Antigravity');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    return (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n');
  };
  expect(await told([['delegate', { task: 'say hi', model: 'Antigravity Neo One' }]])).toContain('give the task to the antigravity tool instead, with model \\"neo-1\\"'.replaceAll('\\', ''));
  expect(await told([['test_roleplay_reply', { character: 'Mira', model: 'agy:neo-1' }]])).toContain('Antigravity cannot make a test reply: that is a background job');
});
