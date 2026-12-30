import { test, expect } from './helpers.js';
import { fileURLToPath } from 'node:url';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

test.use({ appSettings: { prefs: { tools: true } } });

test('the assistant can make a roleplay character with a lorebook, after you approve', async ({ app }) => {
  await app.fill('#input', 'MAKECHAR please');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-question')).toContainText('Mira');
  await app.click('#ask-options .menu-item:has-text("Add it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(app.locator('.tool-card', { hasText: 'Made a character' })).toBeVisible();
  const saved = await app.evaluate(async () => {
    const db = await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => res(r.result);
    });
    const v = await new Promise((res) => {
      const q = db.transaction('kv').objectStore('kv').getAll();
      q.onsuccess = () => res(JSON.stringify(q.result));
    });
    return v;
  });
  expect(saved).toContain('Mira');
  expect(saved).toContain('The old library');
});

test('declining adds nothing', async ({ app }) => {
  await app.fill('#input', 'MAKECHAR please');
  await app.click('#send-btn');
  await app.click('#ask-skip');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  // the safety copy of the reply (kv 'live:…') holds the question's words and goes only once the chat is saved
  const saved = () => app.evaluate(async () => {
    const db = await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => res(r.result);
    });
    return new Promise((res) => {
      const q = db.transaction('kv').objectStore('kv').getAll();
      q.onsuccess = () => res(JSON.stringify(q.result));
    });
  });
  await expect.poll(saved).not.toContain('Mira');
});

test('asking to change the Persona Maker updates it instead of making a second one', async ({ app }) => {
  await app.fill('#input', 'UPDATEPM improve yourself');
  await app.click('#send-btn');
  await expect(app.locator('#ask-question')).toContainText('Update the persona');
  await app.click('#ask-options .menu-item:has-text("Add it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const found = await app.evaluate(async () => {
    const db = await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => res(r.result);
    });
    const all = await new Promise((res) => {
      const q = db.transaction('kv').objectStore('kv').getAll();
      q.onsuccess = () => res(q.result);
    });
    const ps = JSON.parse(JSON.stringify(all)).flatMap((x) => x.value?.personas || x.personas || []).filter((x) => x.name === 'Persona Maker');
    return ps.map((x) => x.prompt);
  });
  expect(found).toEqual(['You are the improved Persona Maker.']);
});

test.describe('with a picture', () => {
test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true } } }); // a model that can see pictures
test('a picture you sent becomes the character’s picture', async ({ app }) => {
  await app.setInputFiles('#file-input', fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url)));
  await expect(app.locator('#attachments .thumb img')).toHaveCount(1);
  await app.fill('#input', 'MAKECHAR WITHPIC use this look');
  await app.click('#send-btn');
  await expect(app.locator('#ask-question')).toContainText('the picture you sent');
  await app.click('#ask-options .menu-item:has-text("Add it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  const p = await app.evaluate(async () => {
    const db = await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => res(r.result);
    });
    const all = await new Promise((res) => {
      const q = db.transaction('kv').objectStore('kv').getAll();
      q.onsuccess = () => res(q.result);
    });
    const s = JSON.stringify(all);
    const mira = JSON.parse(s).flatMap((x) => x.value?.personas || x.personas || []).find((x) => x.name === 'Mira');
    return { avatar: mira?.avatar?.image?.slice(0, 22), hasArt: mira?.hasArt };
  });
  expect(p.avatar).toMatch(/^data:image\//);
  expect(p.hasArt).toBe(true);
});
});

test('the assistant can add a snippet for you, after you approve; it works as a /command at once', async ({ app }) => {
  await app.fill('#input', 'MAKESNIP make me a standup command');
  await app.click('#send-btn');
  await expect(app.locator('#ask-question')).toContainText('Add the snippet /standup');
  await expect(app.locator('#ask-question')).toContainText('Write my standup from these notes');
  await app.click('#ask-options .menu-item:has-text("Add it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await app.fill('#input', '/stand');
  await expect(app.locator('#slash-menu')).toContainText('Standup');
});

test('the assistant can add an MCP server after you approve; its tools are offered in the same reply (decision 213)', async ({ app }) => {
  await app.fill('#input', 'MAKEMCP add the pictures server');
  await app.click('#send-btn');
  await expect(app.locator('#ask-question')).toContainText('Add the MCP server “pics”');
  await expect(app.locator('#ask-question')).toContainText('Add only servers you trust');
  await app.click('#ask-options .menu-item:has-text("Add it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(app.locator('.msg.assistant').last()).toContainText('MCP-OFFERED');
  await expect(app.locator('.tool-card', { hasText: 'MCP servers' }).last()).toContainText('Connected: 2 tools');
  await app.evaluate(() => document.querySelector('#open-mcp').click());
  await expect(app.locator('#mcp-list')).toContainText('pics');
});

// Decision 261: the assistant makes, changes and deletes roleplay presets – after you approve
test('the assistant can make a roleplay preset and make it the default, after you approve', async ({ app }) => {
  await app.fill('#input', 'MAKEPRESET please');
  await app.click('#send-btn');
  await expect(app.locator('#ask-sheet')).toHaveClass(/open/);
  await expect(app.locator('#ask-question')).toContainText('Make a roleplay preset “Noir”, a copy of the “Slow burn” starter');
  await app.click('#ask-options .menu-item:has-text("Make it")');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
  await expect(app.locator('.tool-card', { hasText: 'Roleplay presets' })).toContainText('Made the preset “Noir”');
  const s = await app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get('settings');
          q.onsuccess = () => res(q.result);
        };
      }),
  );
  const noir = s.rpPresets.find((p) => p.name === 'Noir');
  expect(noir.rpNote).toBe('Rain, always rain.');
  expect(noir.rpPhi).toMatch(/Let the story breathe/);
  expect(s.rpPresetId).toBe(noir.id);
  // Settings was never opened: saving the presets left the rest of the settings as they were (the key, the prefs)
  expect(s.apiKey).toBe('good');
  expect(s.prefs.userName).toBe('Alex');
});

// Decision 265: a roleplay persona that is not a full card – its greeting and extra greetings can be changed too
test.describe('a roleplay persona', () => {
  const LIA = { id: 'p_lia', name: 'Lia', rp: true, prompt: 'You are Lia, a witch.', card: { first_mes: 'Hi.', alternate_greetings: ['Hello again.'] } };
  test.use({ appSettings: { prefs: { tools: true }, personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), LIA] } });
  test('the assistant changes its greeting and adds one, after you approve', async ({ app }) => {
    await app.fill('#input', 'GREETLIA give Lia a better greeting');
    await app.click('#send-btn');
    await expect(app.locator('#ask-question')).toContainText('Change the persona “Lia”: greeting, +1 greeting');
    await expect(app.locator('#ask-question')).toContainText('Greeting: *looks up from her spellbook* Welcome to my tower.');
    await app.click('#ask-options .menu-item:has-text("Change it")');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    const lia = await app.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('chronicle');
          r.onsuccess = () => {
            const q = r.result.transaction('kv').objectStore('kv').get('settings');
            q.onsuccess = () => res(q.result.personas.find((p) => p.id === 'p_lia'));
          };
        }),
    );
    expect(lia.card.first_mes).toBe('*looks up from her spellbook* Welcome to my tower.');
    expect(lia.card.alternate_greetings).toEqual(['Hello again.', '*adjusts her hat* Oh, a visitor.']);
    expect(lia.prompt).toBe('You are Lia, a witch.');
  });
});

// Decision 387: the assistant tries a roleplay reply with a character and a preset, in a chat that is never saved
test.describe('test_roleplay_reply', () => {
  test.use({ appSettings: { prefs: { tools: true }, rpPresets: [{ id: 'rpp_tight', name: 'Tight', model: '', effort: '', samplers: { max_tokens: 300 }, rpPhi: 'Keep replies short: two paragraphs at most.' }] } });
  test('a reply made as a real chat makes it: the card, its greeting, the preset; its length and what shapes it', async ({ app }) => {
    await app.fill('#input', 'MAKECHAR please');
    await app.click('#send-btn');
    await app.click('#ask-options .menu-item:has-text("Add it")');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    await app.fill('#input', 'TESTRP why are her replies so long?');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('Tested: Test of Mira with the preset "Tight"');
    // the prompt was the card (description, greeting as her first reply) with the preset's max length
    await expect(last).toContainText('SAW-CARD SAW-GREETING MAX-300');
    await expect(last).toContainText('max_tokens 300');
    await expect(last).toContainText('Max reply length (max_tokens) from the preset "Tight"');
    await expect(last).toContainText('greeting 5 words');
    await expect(last).toContainText('instructions after the chat (rpPhi): “Keep replies short: two paragraphs at most.”');
    await expect(last).toContainText('It was CUT OFF at the max length (max_tokens 300)');
    await expect(last).toContainText('She talks on and on.');
    await expect(app.locator('.tool-card', { hasText: 'Tried a roleplay reply' })).toBeVisible();
    // nothing of the test is kept: no chat, and the chat list has only this one
    const ids = await app.evaluate(
      () =>
        new Promise((res) => {
          const r = indexedDB.open('chronicle');
          r.onsuccess = () => {
            const q = r.result.transaction('conversations').objectStore('conversations').getAllKeys();
            q.onsuccess = () => res(q.result.map(String));
          };
        }),
    );
    expect(ids.some((id) => id.startsWith('rptest-'))).toBe(false);
    expect(ids.length).toBe(1);
  });
});

// Decision 418: a preset on Claude Code is tested on Claude Code – what a new roleplay session gets, in a one-off session
test.describe('test_roleplay_reply on Claude Code', () => {
  const standIn = (port) => {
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
  test.use({ appSettings: { prefs: { tools: true }, rpPresets: [{ id: 'rpp_tight', name: 'Tight', model: 'claude-code:default', effort: '', samplers: { max_tokens: 300 }, rpPhi: 'Keep replies short: two paragraphs at most.' }] } });
  test("the reply is Claude Code's, from the session prompt and the message with its context; no samplers", async ({ app }) => {
    await app.addInitScript(standIn, 21822);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', 'MAKECHAR please');
    await app.click('#send-btn');
    await app.click('#ask-options .menu-item:has-text("Add it")');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 20000 });
    await app.fill('#input', 'TESTRP why are her replies so long?');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 40000 });
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('model claude-code:default');
    await expect(last).toContainText("Made by Claude Code on the user's Claude plan, in a one-off session");
    await expect(last).toContainText('CC-RPTEST sp-roleplay=True msg=True phi=True tools=[]');
    await expect(last).toContainText('Max reply length (max_tokens) from nobody: Claude Code takes no samplers');
    await expect(last).not.toContainText('which the test cannot call');
  });
});
