import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// OpenAI Codex in Linux (decision 601): a stand-in Linux answers the card's commands; Start makes the mock server run the
// real acp-bridge with a fake Codex behind it (tests/e2e/fixtures/fake_codex_agent.py, shaped like codex-acp 2.17).
test.use({ appSettings: { prefs: { tools: true } } });
const linux = async (app, port, ready = true) => {
  await app.addInitScript(
    ([p, on]) => {
      try {
        if (on) localStorage.setItem('ocm.cache.codexReady', JSON.stringify({ installed: true, auth: 'yes', at: Date.now() }));
      } catch {
        /* a sandboxed frame */
      }
      const ls = {};
      const g = (globalThis.__codex = { installed: on, signed: on, polls: 0, typed: [], starts: 0 });
      globalThis.__ocmCcChatsHost = '/tmp/ocm-codex-chats';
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
          if (head === '# ocm-claude skills') return (g.skills = cmd), { output: [...cmd.matchAll(/^chk (\S+) /gm)].map((m) => `@@NEED ${m[1]}`).join('\n') + '\n@@PLANNED\n', exit: 0 };
          if (head === '# ocm-claude skills-write') return (g.wrote = (g.wrote || '') + cmd), { output: [...cmd.matchAll(/echo "@@WROTE (\S+)"/g)].map((m) => `@@WROTE ${m[1]}`).join('\n') + '\n', exit: 0 };
          if (id !== 'codex') return { output: '', exit: 0 };
          if (head === '# ocm-codex status') return { output: (g.installed ? `@@CODEX 0.179.0\n@@AUTH ${g.signed ? 'yes' : 'no'}\n` : '') + '@@END\n', exit: 0 };
          if (head === '# ocm-codex install') return { output: '@@STARTED\n', exit: 0 };
          if (head === '# ocm-codex poll') {
            if (++g.polls < 2) return { output: '@@LOG\n== npm install -g @openai/codex\n\n@@STATE\nrunning\n', exit: 0 };
            g.installed = true;
            return { output: '@@LOG\n@@VERSIONS\ncodex 0.179.0\n@@DONE\n\n@@STATE\nexit 0\n', exit: 0 };
          }
          if (head === '# ocm-claude start') {
            g.starts++;
            g.run = cmd;
            const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
            await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${p}&codex=1&secret=${encodeURIComponent(secret)}`);
            return { output: `@@PORT ${p}\n`, exit: 0 };
          }
          return { output: '', exit: 0 };
        },
      };
    },
    [port, ready],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const openCard = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.evaluate(() => {
    const d = document.getElementById('codex-box');
    d.open = true;
    d.dispatchEvent(new Event('toggle'));
  });
};
const tap = (app, id) => app.evaluate((i) => document.getElementById(i).click(), id);
const say = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const last = (app) => app.locator('.msg.assistant').last();
const pick = async (app, name = 'Codex') => {
  await app.click('#model-btn');
  await app.locator('.codex-model', { hasText: name }).first().click();
};

test('install, sign in yourself, start, chat; its models and effort; back to a normal model', async ({ app }) => {
  await linux(app, 21902, false);
  await app.click('#model-btn');
  await expect(app.locator('.model-item').first()).toBeVisible();
  await expect(app.locator('.codex-model')).toHaveCount(0); // not installed: not in the picker
  await app.click('#model-sheet [data-close]');
  await openCard(app);
  const status = app.locator('#codex-status');
  await expect(status).toContainText('Not installed yet.');
  await tap(app, 'codex-install');
  await expect(status).toContainText('✓ Codex 0.179.0 installed · not signed in yet', { timeout: 15000 });
  await tap(app, 'codex-terminal');
  await expect.poll(() => app.evaluate(() => globalThis.__codex.typed)).toEqual(['codex login --device-auth']); // typed, not run
  await app.click('#pty-close');
  await app.evaluate(() => (globalThis.__codex.signed = true));
  await openCard(app);
  await tap(app, 'codex-recheck');
  await expect(status).toContainText('✓ signed in (in Codex)');
  await tap(app, 'codex-start');
  await expect(status).toContainText('running on 127.0.0.1:21902', { timeout: 15000 });
  const run = await app.evaluate(() => globalThis.__codex.run);
  expect(run).toContain('INITIAL_AGENT_MODE=external-sandbox');
  expect(run).not.toContain('agent-full-access');

  await tap(app, 'codex-chat');
  await expect(app.locator('#model-name')).toHaveText('Codex');
  await say(app, 'hello');
  await expect(last(app)).toContainText('x1 (gpt-neo, medium) new=1 fork=0', { timeout: 15000 });
  await app.click('#model-btn');
  await app.click('.codex-model:has-text("GPT Mini")');
  await expect(app.locator('#model-name')).toHaveText('Codex · GPT Mini');
  await say(app, 'again');
  await expect(last(app)).toContainText('(gpt-mini, medium) new=1 fork=0', { timeout: 15000 }); // the same session goes on
  await app.click('#model-btn');
  await app.click('.model-item:not(.cc-model) >> nth=0');
  await expect(app.locator('#model-name')).not.toContainText('Codex');
});

test('Retry goes back in its session instead of sending the chat again', async ({ app }) => {
  await linux(app, 21903);
  await pick(app);
  await say(app, 'one');
  await expect(last(app)).toContainText('turns=[one]', { timeout: 15000 });
  await say(app, 'two');
  await expect(last(app)).toContainText('turns=[one | two]', { timeout: 15000 });
  await last(app).locator('.act:has-text("Retry")').click();
  await expect(last(app)).toContainText('fork=1', { timeout: 15000 });
  await expect(last(app)).toContainText('turns=[one | two]'); // a copy up to before "two", not a new session with the chat as text
});

test.describe('a persona', () => {
  test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), { id: 'p_nova', name: 'Ada', prompt: 'You collect Novas.' }], defaultPersonaId: 'p_nova' } });
  test('is in its system prompt, once, and not in the message', async ({ app }) => {
    await linux(app, 21904);
    await pick(app);
    await say(app, 'who are you');
    await expect(last(app)).toContainText('persona=1 turns=[who are you]', { timeout: 15000 });
    await say(app, 'and now');
    await expect(last(app)).toContainText('persona=1 turns=[who are you | and now]', { timeout: 15000 });
  });
});

test('what needs no question gets none; what does is said in words; its answer arrives', async ({ app }) => {
  await linux(app, 21905);
  await pick(app);
  await say(app, 'tool {"server":"chronicle","tool":"get_time","arguments":{}}'); // the app asks for its own tools itself
  await expect(last(app)).toContainText('answer: y', { timeout: 15000 });
  await say(app, 'ask {"kind":"execute","title":"cat a.md","rawInput":{"command":"/bin/bash -lc \'cat a.md\'"}}');
  await expect(last(app)).toContainText('answer: y', { timeout: 15000 });
  await say(app, 'ask {"kind":"edit","title":"Editing files","locations":[{"path":"/root/.bashrc"}]}');
  await expect(app.locator('#ask-sheet')).toContainText('Codex wants to: edit /root/.bashrc', { timeout: 15000 });
  await app.click('#ask-options .menu-item:has-text("Yes, proceed")');
  await expect(last(app)).toContainText('answer: y', { timeout: 15000 });
  await say(app, 'tool {"server":"other","tool":"merge","arguments":{"n":3}}');
  await expect(app.locator('#ask-sheet')).toContainText('Codex wants to: use other: merge {"n":3}', { timeout: 15000 });
  await app.click('#ask-options .menu-item:has-text("No, and tell")');
  await expect(last(app)).toContainText('answer: n', { timeout: 15000 });
});

test('its own slash commands: in the "/" menu under its name, and sent as typed', async ({ app }) => {
  await linux(app, 21907);
  await pick(app);
  await say(app, 'hi');
  await expect(last(app)).toContainText('turns=[hi]', { timeout: 15000 });
  await app.fill('#input', '/review-b');
  await expect(app.locator('#slash-menu')).toContainText('Codex');
  await app.locator('#slash-menu .slash-item', { hasText: '/review-branch' }).click();
  await app.fill('#input', '/review-branch main');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('turns=[hi | /review-branch main]', { timeout: 15000 });
  // decision 643: what it announced itself – a skill is called as $name; its /logout is left out
  await app.fill('#input', '/');
  await expect(app.locator('#slash-menu')).not.toContainText('/logout');
  await app.fill('#input', '/meeting');
  await app.locator('#slash-menu .slash-item', { hasText: '$meeting-notes' }).click();
  await expect(app.locator('#input')).toHaveValue('$meeting-notes ');
  await app.fill('#input', '/goal green tests');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant')).toHaveCount(3);
});

test('gets the enabled skills in the folder it reads, before its first message (decision 643)', async ({ app }) => {
  await linux(app, 22054);
  await pick(app);
  await say(app, 'hi');
  await expect(last(app)).toContainText('turns=[hi]', { timeout: 15000 });
  const g = await app.evaluate(() => ({ plan: globalThis.__codex.skills, wrote: globalThis.__codex.wrote }));
  expect(g.plan).toContain("K='/root/.agents/skills'");
  expect(g.plan).toContain('chk chronicle-mods ');
  expect(g.wrote).toContain("K='/root/.agents/skills'");
  expect(g.wrote).not.toContain('/root/.claude/skills');
});

test('a failed command shows its output and exit code; its usage is in the side menu', async ({ app }) => {
  await linux(app, 21906);
  await pick(app);
  await say(app, 'run');
  await expect(last(app)).toContainText('turns=[run]', { timeout: 15000 });
  await last(app).locator('.tool-card summary, .tool summary, details summary').first().click();
  await expect(last(app)).toContainText('second line');
  await expect(last(app)).toContainText('(exit code 2)');
  await app.click('#menu-btn');
  const card = app.locator('#codex-usage-line');
  await expect(card).toContainText('41%', { timeout: 15000 });
  await expect(card).toContainText('Monthly1%');
  await card.locator('.go-usage-name').click(); // folded: every limit in one line, a monthly one too (decision 632)
  await expect(card.locator('.meter').first()).toBeHidden();
  await expect(card.locator('.usage-sum')).toHaveText('5h 41% · wk 13% · mo 1%');
});

test('its memory notes and when it summarizes: given to it at its start, started again for a change, and kept (decision 626)', async ({ app }) => {
  await linux(app, 22052);
  await openCard(app);
  const got = () => app.evaluate(() => [globalThis.__codex.starts, JSON.parse(/CODEX_CONFIG='([^']*)'/.exec(globalThis.__codex.run || '')?.[1] || 'null')]);
  const set = (id, props) => app.evaluate(([i, p]) => Object.assign(document.getElementById(i), p).dispatchEvent(new Event('change')), [id, props]);
  await set('codex-compact', { value: '100000' });
  expect(await got()).toEqual([0, null]); // not running: nothing to start
  await expect(app.locator('#codex-status')).toContainText('installed');
  await tap(app, 'codex-start');
  await expect.poll(got, { timeout: 15000 }).toEqual([1, { features: { memories: false }, project_doc_fallback_filenames: ['CLAUDE.md'], model_auto_compact_token_limit: 100000 }]);
  await expect(app.locator('#codex-status')).toContainText('running on', { timeout: 15000 });
  await set('codex-memories', { checked: true });
  await expect.poll(got, { timeout: 15000 }).toEqual([2, { features: { memories: true }, project_doc_fallback_filenames: ['CLAUDE.md'], model_auto_compact_token_limit: 100000 }]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect(app.locator('#codex-memories')).toBeChecked();
  await expect(app.locator('#codex-compact')).toHaveValue('100000');
});
