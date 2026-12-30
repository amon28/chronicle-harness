// Decision 731: Codex and Antigravity in the app – two chats at once, Stop at every stage, a model changed in the middle, the
// app closed in a reply.
import { test, expect } from './helpers.js';
import { FakeCC, idle, last, open, reopen, saved, type } from './ccfake.js';
import { FakeAgent, openAgent, pickAgent } from './agentfake.js';

let cc;
let port = 23600;
test.use({ appSettings: { prefs: { tools: true } } });
test.afterEach(() => cc.stop());
/** Sends it and waits until the reply is over. A !command is over in a moment, so that there was a reply is noted, not looked for. */
const send = async (app, text) => {
  await app.evaluate(() => {
    globalThis.__on = 0;
    const o = new MutationObserver((l) => l.some((r) => /streaming/.test(`${r.oldValue} ${document.body.className}`)) && ((globalThis.__on ||= performance.now()), document.body.classList.contains('streaming') || (o.disconnect(), (globalThis.__off = performance.now()))));
    o.observe(document.body, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });
  await type(app, text);
  await app.waitForFunction(() => globalThis.__on);
  await idle(app);
  await app.waitForTimeout(150);
};

test('two Codex chats send while its bridge is gone and Linux is slow: it is started once, and the first reply goes on', async ({ app }) => {
  cc = new FakeAgent(port++, 'codex');
  await openAgent(app, cc);
  await send(app, 'chat one');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await pickAgent(app, cc);
  await send(app, 'chat two');
  cc.onStart = () => ((cc.down = false), cc.restart());
  await app.evaluate(() => {
    globalThis.__agent.starts = 0;
    globalThis.__agent.wait = { '# ocm-claude diagnose': [100, 8000], '# ocm-claude start': 1500 };
  });
  cc.onPrompt = async (sid) => (cc.say(sid, 'begun '), await new Promise((r) => setTimeout(r, 8000)), cc.say(sid, 'and whole'), 'end_turn');
  cc.down = true;
  for (const s of cc.sockets) s.destroy();
  await type(app, 'go on two');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item').nth(1).locator('.conv-title').click();
  await type(app, 'go on one');
  await expect.poll(async () => JSON.stringify(await saved(app)).match(/begun and whole/g)?.length || 0, { timeout: 40000 }).toBeGreaterThanOrEqual(2);
  expect(await app.evaluate(() => globalThis.__agent.starts)).toBe(1);
});

test('the reply of a model picked in the middle of a Codex chat is labelled with that model', async ({ app }) => {
  cc = new FakeAgent(port++, 'codex');
  await openAgent(app, cc);
  await send(app, 'one');
  await pickAgent(app, cc, 'gpt-mini');
  await send(app, 'two');
  await expect(app.locator('.msg.assistant').first().locator('.msg-model')).toHaveText(/· Codex\d/);
  await expect(last(app).locator('.msg-model')).toContainText('Codex · gpt-mini');
});

for (const how of ['Retry', 'Edit'])
  test(`Antigravity, the app closed in a reply, then ${how}: the answer of before does not stay in the session unsaid`, async ({ app }) => {
    cc = new FakeAgent(port++, 'agy');
    await openAgent(app, cc);
    await send(app, 'one');
    cc.onPrompt = async (sid) => (cc.say(sid, 'half an answer'), new Promise(() => {}));
    await type(app, 'two');
    await expect(last(app)).toContainText('half an');
    await reopen(app);
    cc.onPrompt = null;
    if (how === 'Retry') await last(app).locator('button[aria-label="Retry"]').click();
    else {
      await app.locator('.msg.user').last().locator('.act', { hasText: 'Edit' }).click();
      await type(app, 'two, better');
    }
    await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(3);
    // it has "two" and what came of the answer: told to answer anew, not sent the message a second time as if nothing was
    expect(cc.prompts[2]).toContain('Your answer to it so far was taken out of the chat');
  });

/** The open chat gets a quiet check every hour; the app is opened again on it. */
const withCheck = async (app) => {
  await app.waitForTimeout(800);
  await app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          const o = tx.objectStore('conversations');
          o.getAll().onsuccess = (e) => {
            const t = Date.now();
            o.put({ ...e.target.result.find((x) => x.acp), schedules: [{ id: 'st_q1', prompt: 'QUIETCHECK the lamp', next: t + 3600000, every: 60, quiet: true, created: t }] });
          };
          tx.oncomplete = res;
        };
      }),
  );
  await reopen(app);
};
for (const kind of ['claude', 'codex'])
  test(`a quiet check that finds nothing leaves the ${kind} chat as it was, also when a new session had to be started for it`, async ({ app }) => {
    if (kind === 'claude') await open(app, (cc = new FakeCC(port++)));
    else await openAgent(app, (cc = new FakeAgent(port++, kind)));
    await send(app, 'hello');
    cc.sessions.clear(); // its session is gone (deleted in the terminal, Linux installed again)
    await withCheck(app);
    cc.onPrompt = async (sid) => (cc.say(sid, 'NOTHING_NEW'), 'end_turn');
    const n = cc.prompts.length;
    await app.click('#sched-btn');
    await app.click('#sched-list button:has-text("Run now")');
    await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(n + 1);
    await app.click('#sched-sheet [data-close]');
    await idle(app);
    await app.waitForTimeout(500);
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await expect(app.locator('.msg.assistant')).toHaveCount(1);
  });

test('/compact after a !command is still the command', async ({ app }) => {
  await open(app, (cc = new FakeCC(port++)));
  await send(app, 'hello');
  await send(app, '!ls'); // told with the next message
  const n = cc.prompts.length;
  await send(app, '/compact');
  expect(cc.prompts[n]).toBe('/compact'); // with words in front of it Claude Code answers it as a message, and compacts nothing
  await send(app, 'and now');
  expect(cc.prompts[n + 1]).toContain('SHELL-OUT');
  await send(app, 'then');
  expect(cc.prompts[n + 2]).not.toContain('SHELL-OUT');
  expect(cc.prompts[n + 1]).not.toContain('hello'); // the chat did not "change": it was not sent again
});

test('/compact after a message that was stopped before it went is still the command, and that message goes with the next one', async ({ app }) => {
  await open(app, (cc = new FakeCC(port++)));
  await send(app, 'hello');
  cc.restart();
  cc.delay['session/resume'] = 3000;
  await type(app, 'never went');
  await expect.poll(() => cc.of('session/resume').length, { timeout: 15000 }).toBeGreaterThan(0);
  await app.waitForTimeout(400);
  await app.click('#send-btn'); // ■
  await idle(app);
  cc.delay['session/resume'] = 0;
  const n = cc.prompts.length;
  await send(app, '/compact');
  expect(cc.prompts[n]).toBe('/compact');
  await send(app, 'and now');
  expect(cc.prompts[n + 1]).toContain('never went');
  expect(cc.prompts[n + 1]).not.toContain('hello');
  await send(app, 'then');
  expect(cc.prompts[n + 2]).not.toContain('never went');
  expect(cc.prompts[n + 2]).not.toContain('hello');
});

for (const how of ['words', 'a step'])
  test(`the app closed while Claude Code goes on by itself (${how}): the next message goes on in the same session`, async ({ app }) => {
    await open(app, (cc = new FakeCC(port++)));
    await send(app, 'hello');
    const sid = (await saved(app))[0].acp.sessionId;
    const says = (u) => cc.update(sid, u);
    says({ sessionUpdate: 'async_task_spawned', asyncTaskId: 'T', name: '', taskType: 'turn', description: 'the build ended' });
    if (how === 'a step') {
      says({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'npm test', kind: 'execute', status: 'pending' });
      says({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' });
    }
    cc.say(sid, 'It BUILT fine.');
    await expect.poll(async () => JSON.stringify((await saved(app))[0].messages), { timeout: 15000 }).toContain('BUILT');
    await reopen(app);
    const n = cc.prompts.length;
    await send(app, 'and now');
    expect(cc.prompts[n]).not.toContain('hello'); // the whole chat was sent again, to a new session
    expect((await saved(app))[0].acp.sessionId).toBe(sid);
    await expect(app.locator('#messages')).toContainText('BUILT');
    await send(app, 'then');
    expect(cc.prompts[n + 1]).not.toContain('hello');
  });

test('a skill after a !command is told what that command said', async ({ app }) => {
  await open(app, (cc = new FakeCC(port++)));
  await send(app, 'hello');
  cc.update((await saved(app))[0].acp.sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'fix-tests', description: 'Mend them' }] });
  await app.waitForTimeout(300);
  await send(app, '!npm test');
  await send(app, '/fix-tests the errors above');
  expect(cc.prompts.at(-1)).toContain('SHELL-OUT');
});
for (const words of ['', ' and the rest'])
  test(`the page loaded anew in a reply while Claude Code went on (${words ? 'more words' : 'nothing more said'}): the next message goes on in its session`, async ({ app }) => {
    await open(app, (cc = new FakeCC(port++)));
    await send(app, 'hello');
    const sid = (await saved(app))[0].acp.sessionId;
    cc.onPrompt = async (s) => (cc.say(s, 'half an answer'), new Promise(() => {}));
    await type(app, 'two');
    await expect(last(app)).toContainText('half an');
    await reopen(app);
    cc.onPrompt = null;
    await expect.poll(() => cc.of('session/load').length + cc.of('session/resume').length, { timeout: 15000 }).toBeGreaterThan(0);
    await app.waitForTimeout(500);
    cc.update(sid, { sessionUpdate: 'async_task_spawned', asyncTaskId: 'T', name: '', taskType: 'turn', description: 'the build ended' });
    if (words) cc.say(sid, words);
    await app.waitForTimeout(500);
    cc.update(sid, { sessionUpdate: 'async_task_state_update', asyncTaskId: 'T', state: 'completed' });
    await idle(app);
    await send(app, 'and now');
    expect(cc.prompts.at(-1)).not.toContain('hello');
    expect((await saved(app))[0].acp.sessionId).toBe(sid);
  });
