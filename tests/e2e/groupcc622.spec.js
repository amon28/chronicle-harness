import { test, expect, MOCK } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 622: a group chat on Claude Code. One session writes every member, one turn each: the sheets of all of them go
// with the session, whose turn it is with each message. A stand-in Linux; the real acp-bridge with the fake agent.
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
const card = (id, name, description, more = {}) => ({ id, name, rp: true, cardMode: true, prompt: '', card: { name, description, ...more } });
const MIRA = card('p_mira', 'Mira', 'Mira guards the old library at night.', { personality: 'dry, patient', scenario: 'The library at closing time.', post_history_instructions: 'MIRA-STYLE short.' });
const TOMAS = card('p_tomas', 'Tomas', 'Tomas mends clocks. He hides a stolen key.', { system_prompt: '{{original}} TOMAS-STYLE stutters.' });
const ODA = card('p_oda', 'Oda', 'Oda sells maps in the market.');
test.use({
  appSettings: {
    personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), MIRA, TOMAS, ODA],
    rpPresets: [{ id: 'rpp_s', name: 'Short', model: '', effort: '', rpMain: 'PRESETMAIN Write vivid scenes.', rpPhi: '' }],
    rpPresetId: 'rpp_s',
  },
});

async function openGroup(app, port, group = {}, more = {}, tab = 'rp') {
  await app.addInitScript(shell, port);
  await app.evaluate(
    ([group, more]) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put({ id: 'g1', title: 'Library group', personaId: 'p_mira', createdAt: 1, updatedAt: Date.now(), group: { members: ['p_mira', 'p_tomas'], mode: 'all', name: '', scenario: '', mainId: null, sceneId: null, ...group }, messages: [{ role: 'user', content: 'Hello you two.', at: 1 }, { role: 'assistant', content: 'We are closed.', personaId: 'p_tomas', model: 'glm-5.3', at: 2 }], ...more });
          t.oncomplete = res;
        };
      }),
    [group, more],
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.evaluate((tab) => document.querySelector(`.mode-tab[data-mode="${tab}"]`).click(), tab);
  await app.evaluate(() => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes('Library group'))?.querySelector('.conv-title')?.click());
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
  await app.evaluate(() => document.querySelector('#model-btn').click());
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
  await expect(app.locator('#model-name')).toContainText('Claude Code');
}
const msgs = (app) => app.locator('.msg.assistant');
// (the last reply is there and done: between two speakers the page is not writing for a moment)
const quiet = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming') && !document.querySelector('.msg.assistant.streaming-msg'), null, { timeout: 30000 });
const say = async (app, text, total) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
  await expect(msgs(app)).toHaveCount(total, { timeout: 30000 });
  await quiet(app);
};

test('everyone answers in one session, each under their own name; Next, Retry and Continue keep to the speaker', async ({ app }) => {
  await openGroup(app, 22042);
  await expect(app.locator('.toast').last()).toContainText('uses three turns of your plan');
  await say(app, 'Who has the key?', 3);
  const [a, b] = [msgs(app).nth(1), msgs(app).nth(2)];
  await expect(a.locator('.md')).toHaveText(/^TURN of Mira in s\d+ \| turns here: 1\s*$/); // the name in front is taken off
  await expect(b.locator('.md')).toHaveText(/^TURN of Tomas in s\d+ \| turns here: 2 \| nothing new\s*$/);
  await expect(a).toContainText('Mira');
  await expect(b).toContainText('Tomas');
  const sid = /in (s\d+)/.exec(await a.innerText())[1];
  expect(await b.innerText()).toContain(`in ${sid} `);

  // ▶ Next: the one after the last speaker, in the same session
  await app.click('.mention-chip.next >> nth=0');
  await expect(msgs(app)).toHaveCount(4, { timeout: 20000 });
  await quiet(app);
  await expect(msgs(app).nth(3).locator('.md')).toHaveText(new RegExp(`^TURN of Mira in ${sid} \\| turns here: 3 \\| nothing new\\s*$`));

  // Retry on it: Mira again, from a copy of the session as it was before – not a new one with the chat as text
  await msgs(app).nth(3).locator('button[aria-label="Retry"]').click();
  await expect(msgs(app).nth(3).locator('.pager')).toContainText('2/2', { timeout: 20000 });
  await quiet(app);
  await expect(msgs(app).nth(3).locator('.md')).toHaveText(new RegExp(`^TURN of Mira in s\\d+ \\| turns here: 3 \\| forked from ${sid} \\| nothing new\\s*$`));
  await expect(app.locator('#messages')).not.toContainText('A new Claude Code session');

  // Continue goes on in Mira's reply
  await msgs(app).nth(3).locator('button[aria-label="Continue"]').click();
  await expect(msgs(app).nth(3)).toContainText('CONTINUED in', { timeout: 20000 });
  await expect(msgs(app)).toHaveCount(4);
});

test('what the session and the message carry: all sheets, the earlier speakers by name, only the speaker’s own style', async ({ app }) => {
  await openGroup(app, 22043);
  await say(app, 'Mind the door. show-prompt', 3);
  const [, session, message] = /SESSION<<([\s\S]*)>>MESSAGE<<([\s\S]*)>>/.exec(await msgs(app).nth(1).innerText());
  expect(session).toContain('This chat is a fiction roleplay with several characters.');
  expect(session).toContain('one at a time: Mira, Tomas.');
  expect(session).toContain('PRESETMAIN Write vivid scenes.');
  expect(session).toContain('Mira guards the old library at night.');
  expect(session).toContain('Tomas mends clocks.');
  expect(session).toContain('How to write Tomas: TOMAS-STYLE stutters.');
  expect(session).not.toContain('Oda');
  expect(session).not.toContain('you play Mira');
  expect(message).toMatch(/Alex: Hello you two\.\s+Tomas: We are closed\./);
  expect(message).toContain('[For Mira only]\nMIRA-STYLE short.');
  expect(message.trim()).toMatch(/\[It is Mira's turn: write only Mira's next message\.\]$/);
});

test('@mention: only the one named answers; somebody who is not in the group comes with their sheet, once', async ({ app, request }) => {
  await openGroup(app, 22044);
  await say(app, '@Tomas and you?', 2);
  await expect(msgs(app).nth(1).locator('.md')).toHaveText(/^TURN of Tomas in s\d+ \| turns here: 1\s*$/);
  await say(app, '@Oda a map please. show-prompt', 3);
  const text = await msgs(app).nth(2).innerText();
  expect(/SESSION<<([\s\S]*)>>MESSAGE/.exec(text)[1]).not.toContain('Oda sells maps');
  expect(/MESSAGE<<([\s\S]*)>>/.exec(text)[1]).toContain('Oda sells maps in the market.');
  await say(app, '@Oda another one. show-prompt', 4);
  expect(/MESSAGE<<([\s\S]*)>>/.exec(await msgs(app).nth(3).innerText())[1]).not.toContain('Oda sells maps');
  // the chat's own model was asked for none of it
  const other = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => JSON.stringify(r.messages || '').includes('group_block') || JSON.stringify(r.messages || '').includes('You are Tomas in a group chat'));
  expect(other).toHaveLength(0);
});

test('Stop ends the round: the next member does not speak', async ({ app }) => {
  await openGroup(app, 22045, { members: ['p_mira', 'p_tomas', 'p_oda'] });
  await app.fill('#input', 'Everyone? slow-turn');
  await app.click('#send-btn');
  await expect(msgs(app)).toHaveCount(2);
  await app.waitForFunction(() => document.body.classList.contains('streaming'));
  await app.waitForTimeout(700); // Mira's turn is with Claude Code
  await app.click('#send-btn'); // ■ while it writes
  await quiet(app);
  await app.waitForTimeout(1500);
  await expect(msgs(app)).toHaveCount(2);
  await expect(app.locator('#messages')).not.toContainText('TURN of Oda');
});

test('a group of assistants: natural mode asks who speaks, and the prompts of all go with the session', async ({ app }) => {
  await openGroup(app, 22046, { members: ['general', 'p_oda'], mode: 'auto', scenario: 'You are my advisory board.' });
  await say(app, 'Oda, what sells? show-prompt', 2);
  const text = await msgs(app).nth(1).innerText();
  expect(text).toContain("It is Oda's turn"); // the stand-in for the small model names nobody: the one you named answers
  expect(text).toContain('You are my advisory board.');
});

test.describe('what is remembered', () => {
  const LEAD = card('p_lead', 'Vera', 'Vera runs the inn.', { system_prompt: 'You are {{char}} now. {{original}}' });
  test.use({
    appSettings: {
      personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), { id: 'p_kai', name: 'Kai', prompt: 'KAI-PROMPT you plan trips.' }, { id: 'p_ben', name: 'Ben', prompt: 'BEN-PROMPT you cook.' }, LEAD, TOMAS],
      memories: [
        { id: 'm1', text: 'The user is allergic to peanuts', scope: 'global', createdAt: 1, updatedAt: 1 },
        { id: 'm2', text: 'Ben promised the user a peanuts free cake', scope: 'p_ben', createdAt: 1, updatedAt: 1 },
      ],
    },
  });
  test('what all know is said once and to nobody alone; what one knows, under their name; /usage is no message to the group', async ({ app }) => {
    await openGroup(app, 22048, { members: ['p_kai', 'p_ben'] }, { messages: [{ role: 'user', content: 'Hi', at: 1 }] }, 'chat');
    await say(app, 'Are peanuts fine? show-all', 2);
    const part = async (i) => /MESSAGE<<([\s\S]*)>>/.exec(await msgs(app).nth(i).innerText())[1];
    const [kai, ben] = [await part(0), await part(1)];
    expect(kai).toContain('allergic to peanuts');
    expect(kai).not.toContain('For Kai only');
    expect(ben).not.toContain('allergic'); // the session has it already
    expect(ben).toMatch(/\[For Ben only – the others do not know it\][\s\S]*Ben promised the user/);
    await app.fill('#input', '/usage');
    await app.click('#send-btn');
    await expect(msgs(app)).toHaveCount(3, { timeout: 20000 });
    await quiet(app);
    await app.waitForTimeout(1000);
    await expect(msgs(app)).toHaveCount(3); // run once; no second member answered it
  });
  test('the main character’s own prompt leads for all, and names whoever speaks', async ({ app }) => {
    await openGroup(app, 22050, { members: ['p_lead', 'p_tomas'], mainId: 'p_lead' }, { messages: [{ role: 'user', content: 'Hi', at: 1 }] });
    await say(app, 'Good evening. show-prompt', 2);
    const session = /SESSION<<([\s\S]*)>>MESSAGE/.exec(await msgs(app).nth(0).innerText())[1];
    expect(session).toContain('You are the one whose turn it is now.');
    expect(session).not.toContain('You are Vera now.');
    expect(session).toContain('Vera is the main character of this story');
  });
});

test('↪ Steer ends the round as Stop does: the next member does not speak before your words', async ({ app }) => {
  await openGroup(app, 22049);
  await app.fill('#input', 'Everyone? long-turn');
  await app.click('#send-btn');
  await expect(msgs(app)).toHaveCount(2);
  await app.waitForTimeout(700);
  await app.fill('#input', 'Wait, listen');
  await app.click('#send-btn');
  await expect(app.locator('#toast')).not.toHaveClass(/show/, { timeout: 8000 }); // it lies over the button
  await app.locator('.queue-steer').first().click({ timeout: 5000 });
  await expect(app.locator('.msg.user').last()).toContainText('Wait, listen', { timeout: 15000 });
  await quiet(app);
  const order = await app.evaluate(() => [...document.querySelectorAll('.msg')].map((m) => (m.classList.contains('user') ? 'U:' + m.innerText.slice(0, 12) : 'A')));
  expect(order.join('|')).toMatch(/^U[^|]*\|A\|U:Everyone[^|]*\|A\|U:Wait/); // one reply between, not two
});

test('the words of a member since deleted are told as Someone’s, not as the first member’s (decision 730)', async ({ app }) => {
  await openGroup(app, 22063, {}, { messages: [{ role: 'user', content: 'Hello you two.', at: 1 }, { role: 'assistant', content: 'We are closed.', personaId: 'p_gone', model: 'glm-5.3', at: 2 }] });
  await say(app, 'Mind the door. show-prompt', 3);
  expect(/MESSAGE<<([\s\S]*)>>/.exec(await msgs(app).nth(1).innerText())[1]).toContain('Someone: We are closed.');
});
