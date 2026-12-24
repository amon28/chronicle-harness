import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';
import { FakeCC, idle, last, open, reopen, saved, send, type } from './ccfake.js';

// Decision 650 (the audit, area 04): Claude Code in the phone's Linux. The fake agent runs in the test (ccfake.js); the
// real claude program is never started.
let cc;
let port = 22100;
test.beforeEach(() => (cc = new FakeCC(port++)));
test.afterEach(() => cc.stop());

test('app closed while a reply is written: the next message does not send the whole chat again', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'half of a long answer');
    await new Promise((r) => setTimeout(r, 60000));
  };
  await type(app, 'third question');
  await expect(last(app)).toContainText('half of a long');
  await app.waitForTimeout(500);
  cc.restart();
  cc.onPrompt = null;
  await reopen(app);
  await send(app, cc, 'fourth question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('app closed while a message was being got ready: the next message does not send the whole chat again', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  cc.restart();
  cc.delay.initialize = 8000;
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item').first().click();
  await type(app, 'second question');
  await app.waitForTimeout(1200);
  cc.delay = {};
  await reopen(app);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
  expect(cc.prompts.at(-1)).toContain('second question');
});

test('Retry stopped before it was sent: the next message does not send the whole chat again', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.delay['session/fork'] = 1500;
  await last(app).locator('button[aria-label="Retry"]').click();
  await app.waitForTimeout(400);
  await app.click('#send-btn'); // Stop
  await idle(app);
  cc.delay = {};
  await app.waitForTimeout(2000);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('Retry stopped after the session was copied: the next message does not send the whole chat again', async ({ app }) => {
  await open(app, cc, { pick: 1 });
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.forkModel = 'default';
  cc.delay = { 'session/close': 5000, 'session/set_config_option': 1500 };
  await last(app).locator('button[aria-label="Retry"]').click();
  await expect.poll(() => cc.of('session/set_config_option').length).toBeGreaterThan(1);
  await app.click('#send-btn');
  await idle(app);
  await type(app, 'third question');
  await app.waitForTimeout(9000);
  expect(cc.prompts.at(-1)).toContain('third question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('an edited message stopped before it was sent and swiped back: the next message goes on in a session', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  await app.locator('.msg.user').last().locator('button[aria-label="Edit"]').click();
  cc.delay['session/fork'] = 1500;
  await type(app, 'second question in other words');
  await app.waitForTimeout(500);
  await app.click('#send-btn');
  await idle(app);
  cc.delay = {};
  await app.waitForTimeout(1800);
  await app.locator('.msg.user').last().locator('.pager-btn').first().click();
  await expect(last(app)).toContainText('second question');
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('Earlier in this chat');
});

test('Retry stopped at once and swiped back: Claude Code still knows the reply on screen', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.delay['session/fork'] = 1500;
  await last(app).locator('button[aria-label="Retry"]').click();
  await app.waitForTimeout(400);
  await app.click('#send-btn'); // Stop
  await idle(app);
  cc.delay = {};
  await app.waitForTimeout(2000);
  await last(app).locator('.pager-btn').first().click();
  await expect(last(app)).toContainText('second question');
  await send(app, cc, 'third question');
  const p = cc.prompts.at(-1);
  if (p.includes('Earlier in this chat')) expect(p).toContain('Echo of <second question>');
  else expect(cc.sessions.get(cc.of('session/prompt').at(-1).params.sessionId).hist.length).toBe(3);
});

test('a !command does not make the next message send the whole chat again', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await type(app, '!ls');
  await expect(last(app)).toContainText('SHELL-OUT');
  await idle(app);
  await send(app, cc, 'second question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('Claude Code of one chat was killed: a later message works again', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'half of a long answer');
    await new Promise((r) => setTimeout(r, 60000));
  };
  await type(app, 'second question');
  await expect(last(app)).toContainText('half of a long');
  cc.crash('s2');
  await idle(app);
  cc.onPrompt = null;
  await type(app, 'third question');
  await app.waitForTimeout(3000);
  await idle(app);
  await expect(last(app)).toContainText('Echo of <third question>');
});

test.describe('a roleplay card', () => {
  const card = (d) => ({ id: 'p_mira', name: 'Mira', rp: true, cardMode: true, prompt: '', card: { name: 'Mira', description: d, personality: 'dry, patient', scenario: 'The library at closing time.', first_mes: '*looks up* We are closed.', mes_example: '' } });
  test.use({ appSettings: { personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), card('Mira guards the old library at night. Today she wears {{random:a red scarf,black,the long grey winter coat of her late father}}.')], defaultPersonaId: 'p_mira' } });
  test('a card with {{random}} does not copy the session with every message', async ({ app }) => {
    await app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const t = q.result.transaction('conversations', 'readwrite'); t.objectStore('conversations').put({ id: 'rp1', title: 'Library', personaId: 'p_mira', createdAt: Date.now(), updatedAt: Date.now(), messages: [{ role: 'assistant', personaId: 'p_mira', greeting: true, content: '*looks up* We are closed.', at: Date.now() }, { role: 'user', content: 'Please, one minute.', at: Date.now() }, { role: 'assistant', content: 'Fine.', personaId: 'p_mira', at: Date.now() }] }); t.oncomplete = res; }; }));
    await open(app, cc, { rp: true });
    for (const t of ['one', 'two', 'three', 'four', 'five', 'six']) await send(app, cc, t);
    expect(cc.of('session/fork').length).toBe(0);
  });
});

test('Retry on a reply that was cut off does not ask the same message twice', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'half of a long answer');
    await new Promise((r) => setTimeout(r, 60000));
  };
  await type(app, 'third question');
  await expect(last(app)).toContainText('half of a long');
  await app.waitForTimeout(500);
  cc.restart();
  cc.onPrompt = null;
  await reopen(app);
  await last(app).locator('button[aria-label="Retry"]').click();
  await expect(last(app)).toContainText('Echo of');
  await idle(app);
  const s = [...cc.sessions.entries()].at(-1);
  expect(s[1].hist.filter((h) => h.user.includes('third question')).length).toBe(1);
});

test('deleted messages are gone for Claude Code also after a turn it took by itself', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'wrong secret word');
  await app.waitForTimeout(3000);
  // delete the last two messages
  for (let i = 0; i < 2; i++) {
    await app.locator('.msg').last().locator('button', { hasText: '⋯' }).click().catch(() => {});
    await app.evaluate(() => (globalThis.confirm = () => true));
    await app.locator('#mm-delete').click();
    await app.waitForTimeout(400);
  }
  cc.say('s2', 'I went on by myself.');
  cc.update('s2', { sessionUpdate: 'usage_update', used: 30000, size: 1000000 });
  await expect(last(app)).toContainText('went on by itself');
  await idle(app);
  await app.waitForTimeout(300);
  await send(app, cc, 'third question');
  const s = [...cc.sessions.values()].at(-1);
  expect(JSON.stringify(s.hist)).not.toContain('wrong secret word');
});

test('a prompt changed in its middle, same length, reaches Claude Code', async ({ app }) => {
  const middle = (age) => `You are Mara, a careful helper who likes long walks and quiet mornings by the sea. You are ${age} years old and you always say so when asked. You never use slang, you never hurry, and you like to end with a kind word.`;
  const set = (t) => app.evaluate((v) => ((document.querySelector('#chat-prompt').value = v), document.querySelector('#chat-prompt-save').click()), t);
  await open(app, cc);
  await set(middle(25));
  await send(app, cc, 'hello');
  expect([...cc.sessions.values()].at(-1).sp).toContain('25 years old');
  await set(middle(35));
  await send(app, cc, 'how old are you?');
  const sid = cc.of('session/prompt').at(-1).params.sessionId;
  expect(cc.sessions.get(sid).sp).toContain('35 years old');
});

test('a shorter session after an edit is not taken for a compaction', async ({ app }) => {
  await open(app, cc);
  let used = 200000;
  cc.onPrompt = async (sid, text) => {
    cc.say(sid, 'ok ' + text.split('\n').at(-1));
    cc.update(sid, { sessionUpdate: 'usage_update', used, size: 1000000 });
  };
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  await send(app, cc, 'third question');
  used = 40000;
  await app.locator('.msg.user').nth(1).locator('button[aria-label="Edit"]').click();
  await send(app, cc, 'second question in other words');
  const c = (await saved(app))[0];
  expect(c.acp.cut).toBeFalsy();
});

test('a file that speaks of a background command is no background task', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => {
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read notes.md', kind: 'read', status: 'pending' });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'The tool then says: Command running in background with ID: b7x2. Output is being written to: /tmp/x.output' } }] });
    cc.say(sid, 'read it');
  };
  await send(app, cc, 'read the notes');
  await app.waitForTimeout(500);
  await expect(app.locator('#helpers-btn')).toBeHidden();
});

test('words of a stopped turn that come late are no new turn', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => {
    cc.sessions.get(sid).cancel = () => {};
    cc.say(sid, 'half ');
    await new Promise((r) => setTimeout(r, 12000));
    cc.say(sid, 'LATE WORDS');
  };
  await type(app, 'second question');
  await expect(last(app)).toContainText('half');
  await app.click('#send-btn');
  await idle(app);
  cc.onPrompt = null;
  await app.waitForTimeout(9000);
  await expect(last(app)).not.toContainText('went on by itself');
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 5000 });
});
