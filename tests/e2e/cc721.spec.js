// Decision 721: Claude Code in the app – steps left open, the to-do list, a process that ends in a reply, a connection that
// was refused, words of its own beside a !command, a message hidden meanwhile, questions nobody can answer any more.
import { test, expect } from './helpers.js';
import { FakeCC, idle, last, open, pickCc, reopen, saved, send, type } from './ccfake.js';

let cc;
let port = 23100;
let sidOf = '';
test.beforeEach(() => (cc = new FakeCC(port++)));
test.afterEach(() => cc.stop());
const tool = (sid, id, more = {}) => cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: id, title: `npm test ${id}`, kind: 'execute', status: 'pending', ...more });
const never = () => new Promise(() => {});
const ask = (sid, id = 'q1', title = 'rm -r build') => {
  tool(sid, id);
  cc.emit({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId: sid, toolCall: { toolCallId: id, title }, options: [{ optionId: 'a', name: 'Always Allow', kind: 'allow_always' }, { optionId: 'o', name: 'Allow', kind: 'allow_once' }, { optionId: 'r', name: 'Reject', kind: 'reject_once' }] } });
};

test('Stop during a step: the step does not run on for good', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => ((sidOf = sid), cc.say(sid, 'I run it.'), tool(sid, 't1'), never());
  await type(app, 'run the tests');
  await expect(last(app)).toContainText('npm test');
  await app.click('#send-btn');
  await idle(app);
  expect(await app.locator('.tool-status.spin').count()).toBe(0);
});
test('Claude Code is killed during a step: the step does not run on for good', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => ((sidOf = sid), cc.say(sid, 'I run it.'), tool(sid, 't1'), never());
  await type(app, 'run the tests');
  await expect(last(app)).toContainText('npm test');
  cc.crash(sidOf);
  await idle(app);
  expect(await app.locator('.tool-status.spin').count()).toBe(0);
});
test('its to-do list stays under the reply while it writes on', async ({ app }) => {
  await open(app, cc);
  // the look every 15 s, sooner
  await app.evaluate(() => {
    const was = globalThis.setInterval;
    globalThis.setInterval = (f, ms, ...a) => was(f, ms === 15000 ? 400 : ms, ...a);
  });
  cc.onPrompt = async (sid) => {
    cc.say(sid, 'Working.');
    cc.update(sid, { sessionUpdate: 'plan', entries: [{ content: 'Read the code', status: 'completed' }, { content: 'Mend it', status: 'in_progress' }] });
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 250));
      cc.say(sid, ` w${i}`);
    }
  };
  await type(app, 'do it');
  await expect(last(app)).toContainText('Mend it');
  await expect(last(app)).toContainText('w7');
  await expect(last(app)).toContainText('Mend it', { timeout: 100 });
});
test('Claude Code is killed in a reply, the app stays open: Retry on the next reply goes back in the session', async ({ app }) => {
  cc.lazyCursor = true;
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => ((sidOf = sid), cc.say(sid, 'half an answer'), never());
  await type(app, 'second question');
  await expect(last(app)).toContainText('half an');
  cc.crash(sidOf);
  await idle(app);
  cc.onPrompt = null;
  await send(app, cc, 'third question');
  await last(app).locator('button[aria-label="Retry"]').click();
  await expect.poll(() => cc.prompts.length).toBe(4);
  await idle(app);
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('the first connection is refused, the next message answers once', async ({ app }) => {
  let n = 0;
  await open(app, cc);
  await app.waitForTimeout(3000);
  cc.restart();
  cc.refuse = (m) => m.method === 'initialize' && n++ < 2;
  await type(app, 'one');
  await app.waitForTimeout(500);
  await idle(app);
  await type(app, 'two');
  await app.waitForTimeout(500);
  await idle(app);
  await type(app, 'three');
  await app.waitForTimeout(500);
  await idle(app);
  const t = await last(app).innerText();
  expect(t.match(/Echo of/g)).toHaveLength(1);
});
test('it goes on by itself while a !command runs', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  const sid = [...cc.sessions].find(([, s]) => s.hist.length && s.hist[0].user.includes('first question'))[0];
  await app.evaluate(() => {
    const was = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = async (o) => (/sleeping/.test(o.cmd) && (await new Promise((r) => setTimeout(r, 4000))), was(o));
  });
  await app.waitForTimeout(2600);
  await type(app, '!sleeping');
  await app.waitForTimeout(500);
  cc.say(sid, 'The tests you asked for are done: 3 failed.');
  await app.waitForTimeout(500);
  cc.say(sid, ' Shall I mend them?');
  await expect(app.locator('#messages')).toContainText('exit code');
  await expect(last(app)).toContainText('are done: 3 failed. Shall I mend them?');
  await app.click('#send-btn'); // (its end would be told by the adapter)
  await idle(app);
  await send(app, cc, 'yes');
  expect(cc.prompts.at(-1)).not.toContain('first question');
});
test('a chat deleted while a question waits: the question goes, and the chat stays deleted', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid, _t, { gone }) => ((sidOf = sid), ask(sid), gone);
  await type(app, 'clean up');
  await expect(app.locator('#ask-sheet.open')).toBeVisible();
  await app.click('#ask-hide');
  await app.click('#menu-btn');
  app.once('dialog', (d) => d.accept());
  await app.click('.conv-item.active .conv-more');
  await app.click('#cm-delete');
  await expect.poll(() => cc.of('session/close').map((c) => c.params.sessionId)).toContain(sidOf);
  await app.waitForTimeout(1500);
  await expect(app.locator('#ask-chip')).toBeHidden();
  await expect(app.locator('#ask-sheet.open')).toHaveCount(0);
  expect(cc.replies.filter((r) => r.result.outcome.outcome === 'selected')).toEqual([]);
  expect(JSON.stringify(await saved(app))).not.toContain('clean up');
});
test('Stop twice during a question, then Send', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid, _t, { gone }) => {
    ask(sid);
    await gone;
    await new Promise((r) => setTimeout(r, 1000));
    return 'cancelled';
  };
  await type(app, 'clean up');
  await expect(app.locator('#ask-sheet.open')).toBeVisible();
  await app.click('#ask-hide');
  // (in the page: on a busy machine two clicks from here came more than 300 ms apart, and the second one is ▶▶ then)
  await app.evaluate(async () => {
    const b = document.getElementById('send-btn');
    b.click();
    await new Promise((r) => setTimeout(r, 100));
    b.click();
  });
  await idle(app);
  cc.onPrompt = null;
  await send(app, cc, 'next');
  expect(cc.prompts.at(-1)).not.toContain('first question');
  await expect(last(app)).toContainText('Echo of <next>');
});

test('a message hidden while a reply is written', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'my secret is 4711');
  await send(app, cc, 'second question');
  let go;
  cc.onPrompt = async (sid) => (cc.say(sid, 'half'), await new Promise((r) => (go = r)), cc.say(sid, ' and whole'), 'end_turn');
  await type(app, 'third question');
  await expect(last(app)).toContainText('half');
  await app.locator('.msg.user').first().locator('button[aria-label="More"]').click();
  await app.click('#mm-hide');
  go();
  await idle(app);
  cc.onPrompt = null;
  await send(app, cc, 'fourth question');
  const s = [...cc.sessions.values()].findLast((x) => x.hist.some((h) => h.user.includes('fourth question')));
  // (the reply that says it again is not hidden)
  expect(s.hist.map((h) => h.user).join('|').replace(/Echo of <[^>]*>/g, '')).not.toContain('my secret');
  // and then it goes on in that session
  await send(app, cc, 'fifth question');
  expect(cc.prompts.at(-1)).not.toContain('second question');
});

test('Linux ends while a question is open: nothing is said of an answer nobody gave', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => (ask(sid), never());
  await type(app, 'clean up');
  await expect(app.locator('#ask-sheet.open')).toBeVisible();
  await app.evaluate(() => {
    globalThis.__said = [];
    new MutationObserver(() => globalThis.__said.push(document.body.innerText.match(/Your answer did not reach[^\n]*/)?.[0] || '')).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  cc.restart();
  await idle(app);
  await expect(app.locator('#ask-sheet.open')).toHaveCount(0);
  await app.waitForTimeout(500);
  expect((await app.evaluate(() => globalThis.__said)).filter(Boolean)).toEqual([]);
});
test('two questions at once: each answer goes to its own, the second waits its turn', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => {
    ask(sid, 'q1', 'first command');
    ask(sid, 'q2', 'second command');
    while (cc.replies.length < 2) await new Promise((r) => setTimeout(r, 50));
    cc.say(sid, 'done');
  };
  await type(app, 'clean up');
  await expect(app.locator('#ask-question')).toContainText('first command');
  await app.locator('#ask-options button', { hasText: 'Reject' }).click();
  await expect(app.locator('#ask-question')).toContainText('second command');
  await app.locator('#ask-options button', { hasText: 'Always Allow' }).click();
  await idle(app);
  expect(cc.replies.map((r) => [r.id, r.result.outcome.optionId])).toEqual([['q1', 'r'], ['q2', 'a']]);
});
test('the session is gone on disk: the chat goes along once, and Retry works after it', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await send(app, cc, 'second question');
  cc.restart();
  for (const k of [...cc.sessions.keys()]) cc.sessions.delete(k);
  await reopen(app);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).toContain('first question');
  await send(app, cc, 'fourth question');
  expect(cc.prompts.at(-1)).not.toContain('first question');
  const n = cc.prompts.length;
  await last(app).locator('button[aria-label="Retry"]').click();
  await expect.poll(() => cc.prompts.length).toBe(n + 1);
  await idle(app);
  expect(cc.prompts.at(-1)).not.toContain('first question');
  await expect(app.locator('.msg.user')).toHaveCount(4);
});
test('updates of an unknown kind, empty, binary and very long: the reply ends whole', async ({ app }) => {
  await open(app, cc);
  cc.onPrompt = async (sid) => {
    cc.update(sid, { sessionUpdate: 'something_new', x: 1 });
    cc.update(sid, null);
    cc.update(sid, { sessionUpdate: 'agent_message_chunk', content: { type: 'image', data: 'AAAA', mimeType: 'image/png' } });
    cc.update(sid, { sessionUpdate: 'agent_message_chunk', content: null });
    cc.update(sid, { sessionUpdate: 'plan' });
    cc.update(sid, { sessionUpdate: 'usage_update', used: null, size: 0 });
    cc.update(sid, { sessionUpdate: 'config_option_update', configOptions: [null, { id: 'model', options: [null, { value: 'x' }] }, { id: 'effort' }] });
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'a', title: null, content: [null, { type: 'terminal', terminalId: 'x' }], rawInput: { a: 1 } });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed', content: [{ type: 'content', content: { type: 'image', data: 'B'.repeat(3e6), mimeType: 'image/png' } }] });
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'b', title: 'cat big', kind: 'execute', status: 'pending' });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed', rawOutput: '\u0000\u0001\ud800<b>x</b>' + 'z'.repeat(2e6) });
    cc.update(sid, { sessionUpdate: 'tool_call_update', toolCallId: 'never-said', status: 'failed', rawOutput: { error: { message: 'boom' } } });
    cc.update(sid, { sessionUpdate: 'tool_call', toolCallId: 'e', title: 'empty', kind: 'edit', status: 'completed', content: [{ type: 'diff', path: '/chats/x/a.txt', oldText: 'a\n'.repeat(1e5), newText: '' }] });
    cc.say(sid, 'All read \ud83d\ude00 \u202eabc');
  };
  await type(app, 'odd');
  await expect(last(app)).toContainText('All read', { timeout: 20000 });
  await idle(app);
  await app.waitForTimeout(500);
  cc.onPrompt = null;
  await send(app, cc, 'next');
  await expect(last(app)).toContainText('Echo of <next>');
});

test('two chats send while the bridge is gone and Linux is slow: it is started once, and the first reply goes on', async ({ app }) => {
  let starts = 0;
  let asked = 0;
  await open(app, cc);
  await send(app, cc, 'chat one');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await pickCc(app);
  await send(app, cc, 'chat two');
  await app.exposeFunction('__started', () => (starts++, (cc.down = false), cc.restart()));
  await app.exposeFunction('__asked', () => new Promise((r) => setTimeout(r, asked++ ? 6000 : 100)));
  await app.evaluate(() => {
    const was = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = async (o) => {
      if (o.cmd.startsWith('# ocm-claude diagnose')) return (await globalThis.__asked(), { output: '', exit: 0 });
      if (o.cmd.startsWith('# ocm-claude start')) {
        await new Promise((r) => setTimeout(r, 2500));
        await globalThis.__started();
      }
      return was(o);
    };
  });
  cc.onPrompt = async (sid, t) => (cc.say(sid, 'begun '), await new Promise((r) => setTimeout(r, 6000)), cc.say(sid, 'and whole'), 'end_turn');
  cc.down = true;
  for (const s of cc.sockets) s.destroy();
  await type(app, 'go on two');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item').nth(1).locator('.conv-title').click();
  await type(app, 'go on one');
  await app.waitForTimeout(3000);
  await expect.poll(async () => JSON.stringify(await saved(app)).match(/and whole/g)?.length || 0, { timeout: 30000 }).toBeGreaterThanOrEqual(2);
  expect(starts).toBe(1);
});

/** The first question answered, the second reply cut off by the end of its Claude Code: the next message loads the session. */
const killedReply = async (app) => {
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid) => ((sidOf = sid), cc.say(sid, 'half an answer'), never());
  await type(app, 'second question');
  await expect(last(app)).toContainText('half an');
  cc.crash(sidOf);
  await idle(app);
  cc.onPrompt = null;
  cc.replay = true;
};
/** The two minutes a session gets to open are 1.5 s. */
const hurry = (app) =>
  app.evaluate(() => {
    const was = globalThis.setTimeout;
    globalThis.setTimeout = (f, ms, ...a) => was(f, ms === 120000 ? 1500 : ms, ...a);
  });
test('Stop while a session is loaded, then a message: its answer is not taken for history', async ({ app }) => {
  await open(app, cc);
  await killedReply(app);
  cc.delay['session/load'] = 5000;
  await type(app, 'third question');
  await expect.poll(() => cc.of('session/load').length).toBe(1);
  await app.waitForTimeout(400);
  await app.click('#send-btn');
  await idle(app);
  const n = cc.of('session/new').length;
  await send(app, cc, 'fourth question');
  await expect(last(app)).toContainText('Echo of', { timeout: 2000 });
  expect(cc.of('session/new').length).toBe(n);
  expect(cc.prompts.at(-1)).not.toContain('first question');
  expect(JSON.stringify(await saved(app))).not.toContain('REPLAYED');
});
test('a session that loads longer than its time, silently: waited for, no second way in beside it', async ({ app }) => {
  await open(app, cc);
  await killedReply(app);
  await hurry(app);
  cc.delay['session/load'] = 2400;
  const n = cc.of('session/new').length;
  await send(app, cc, 'third question');
  await expect(last(app)).toContainText('Echo of <third question>', { timeout: 2000 });
  expect(cc.of('session/new').length).toBe(n);
  expect(JSON.stringify(await saved(app))).not.toContain('REPLAYED');
});
test('a long history that still comes in is waited for: no new session with the whole chat', async ({ app }) => {
  await open(app, cc);
  await killedReply(app);
  await hurry(app);
  cc.replay = 'slowly';
  cc.delay['session/load'] = 6000;
  const n = cc.of('session/new').length;
  await send(app, cc, 'third question');
  await expect(last(app)).toContainText('Echo of <third question>', { timeout: 2000 });
  expect(cc.of('session/new').length).toBe(n);
  expect(JSON.stringify(await saved(app))).not.toContain('REPLAYED');
});

test('a message sent the moment a !command ends: what Claude Code said meanwhile is shown, its task does not run on', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  const sid = [...cc.sessions].find(([, s]) => s.hist[0]?.user.includes('first question'))[0];
  cc.update(sid, { sessionUpdate: 'async_task_spawned', asyncTaskId: 'b1', name: 'build', taskType: 'shell', description: 'npm run build' });
  await expect(app.locator('#helpers-btn')).toContainText('1 background task running');
  await app.evaluate(() => {
    const was = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = async (o) => (/sleeping/.test(o.cmd) && (await new Promise((r) => setTimeout(r, 4000))), was(o));
  });
  await app.waitForTimeout(2700);
  await type(app, '!sleeping');
  await app.waitForTimeout(400);
  cc.update(sid, { sessionUpdate: 'async_task_spawned', asyncTaskId: 'T', name: '', taskType: 'turn', description: 'the build ended' });
  cc.say(sid, 'HELD words.');
  cc.update(sid, { sessionUpdate: 'async_task_state_update', asyncTaskId: 'b1', state: 'completed' });
  cc.update(sid, { sessionUpdate: 'async_task_state_update', asyncTaskId: 'T', state: 'completed' });
  await app.fill('#input', 'second question');
  await app.evaluate(
    () =>
      new Promise((res) => {
        const o = new MutationObserver(() => {
          if (document.body.classList.contains('streaming')) return;
          o.disconnect();
          document.querySelector('#send-btn').click();
          res();
        });
        o.observe(document.body, { attributes: true });
      }),
  );
  await expect.poll(() => cc.prompts.length, { timeout: 15000 }).toBe(2);
  await idle(app);
  await expect(app.locator('#helpers-btn')).not.toContainText('running', { timeout: 2000 });
  await expect(app.locator('#messages')).toContainText('exit code');
  await expect(app.locator('#messages')).toContainText('HELD words.');
  await expect(last(app)).toContainText('Echo of');
});

const hide = async (app, n = 0) => {
  await app.locator('.msg.user').nth(n).locator('button[aria-label="More"]').click();
  await app.click('#mm-hide');
  await app.waitForTimeout(150);
};
/** What the session that got this message has of yours (a reply that says it again is not hidden). */
const toldWith = (text) =>
  [...cc.sessions.values()]
    .findLast((x) => x.hist.some((h) => h.user.includes(text)))
    .hist.map((h) => h.user)
    .join('|')
    .replace(/Echo of <[^>]*>/g, '');
for (const then of ['the next message', 'Retry'])
  test(`a message hidden while another is on its way: ${then} notices`, async ({ app }) => {
    await open(app, cc);
    await send(app, cc, 'my secret is 4711');
    cc.delay.post = 2500;
    await type(app, 'second question');
    await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(2);
    await hide(app);
    cc.delay.post = 0;
    await idle(app);
    await app.waitForTimeout(300);
    if (then === 'Retry') {
      await last(app).locator('button[aria-label="Retry"]').click();
      await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(3);
      await idle(app);
      return expect(toldWith('second question')).not.toContain('my secret');
    }
    await send(app, cc, 'third question');
    expect(toldWith('third question')).not.toContain('my secret');
  });

test('hidden while a reply is written and shown again after it: the same session goes on', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  let go;
  cc.onPrompt = async (sid) => (cc.say(sid, 'half'), await new Promise((r) => (go = r)), 'end_turn');
  await type(app, 'second question');
  await expect(last(app)).toContainText('half');
  await hide(app);
  go();
  await idle(app);
  cc.onPrompt = null;
  await hide(app);
  const n = cc.of('session/new').length;
  await send(app, cc, 'third question');
  expect(cc.of('session/new').length).toBe(n);
  expect(cc.prompts.at(-1)).not.toContain('first question');
});

test('hidden while a quiet check runs that finds nothing: the next message notices', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'my secret is 4711');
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
  let go;
  cc.onPrompt = async (sid) => (await new Promise((r) => (go = r)), cc.say(sid, 'NOTHING_NEW'), 'end_turn');
  await app.click('#sched-btn');
  await app.click('#sched-list button:has-text("Run now")');
  await expect.poll(() => !!go, { timeout: 15000 }).toBe(true);
  await app.click('#sched-sheet [data-close]');
  await hide(app);
  go();
  await idle(app);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  cc.onPrompt = null;
  await app.waitForTimeout(500);
  await send(app, cc, 'third question');
  expect(toldWith('third question')).not.toContain('my secret');
});

test('two quick taps on Stop while the page is busy with the first: the reply stays stopped', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.onPrompt = async (sid, _t, { gone }) => (cc.say(sid, 'half'), gone);
  await type(app, 'second question');
  await expect(last(app)).toContainText('half');
  await app.evaluate(() =>
    document.querySelector('#send-btn').addEventListener('click', () => {
      if (globalThis.__held) return;
      globalThis.__held = true;
      setTimeout(() => {
        const t = performance.now();
        while (performance.now() - t < 700);
      }, 60);
    }),
  );
  const b = await app.locator('#send-btn').boundingBox();
  const at = [b.x + b.width / 2, b.y + b.height / 2];
  const first = app.touchscreen.tap(...at);
  await new Promise((r) => setTimeout(r, 130));
  await app.touchscreen.tap(...at);
  await first;
  await app.waitForTimeout(1500);
  expect(cc.prompts.length).toBe(2);
  await idle(app);
});

test('a message that never went, hidden since: it does not go along with the next one', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.restart();
  cc.delay['session/resume'] = 3000;
  await type(app, 'my secret is 4711');
  await expect.poll(() => cc.of('session/resume').length, { timeout: 15000 }).toBeGreaterThan(0);
  await app.waitForTimeout(400);
  await app.click('#send-btn');
  await idle(app);
  cc.delay['session/resume'] = 0;
  await hide(app, 1);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('my secret');
});
test('the output of a !command, hidden: it is not told with the next message', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await type(app, '!ls');
  await expect(last(app)).toContainText('SHELL-OUT');
  await idle(app);
  await last(app).locator('button[aria-label="More"]').click();
  await app.click('#mm-hide');
  await app.waitForTimeout(150);
  await send(app, cc, 'second question');
  expect(cc.prompts.at(-1)).not.toContain('SHELL-OUT');
});
test('a !command you hid, its output left: the command is not told', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await type(app, '!echo my secret');
  await expect(last(app)).toContainText('SHELL-OUT');
  await idle(app);
  await hide(app, 1);
  await send(app, cc, 'second question');
  expect(cc.prompts.at(-1)).toContain('SHELL-OUT');
  expect(cc.prompts.at(-1)).not.toContain('my secret');
});
test('the output of a !command, hidden after it was told: Claude Code does not keep it, for one new session', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  await type(app, '!ls');
  await expect(last(app)).toContainText('SHELL-OUT');
  await idle(app);
  await send(app, cc, 'second question');
  expect(cc.prompts.at(-1)).toContain('SHELL-OUT');
  await app.locator('.msg.assistant').nth(1).locator('button[aria-label="More"]').click();
  await app.click('#mm-hide');
  await app.waitForTimeout(150);
  const n = cc.of('session/new').length;
  await send(app, cc, 'third question');
  expect(cc.of('session/new').length).toBe(n + 1);
  expect(cc.prompts.at(-1)).not.toContain('SHELL-OUT');
  await send(app, cc, 'fourth question');
  expect(cc.of('session/new').length).toBe(n + 1);
});
test('a message that never went, hidden, then shown again: it goes along, in the same session', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.restart();
  cc.delay['session/resume'] = 2500;
  await type(app, 'my words, 4711');
  await expect.poll(() => cc.of('session/resume').length, { timeout: 15000 }).toBeGreaterThan(0);
  await app.waitForTimeout(400);
  await app.click('#send-btn');
  await idle(app);
  cc.delay['session/resume'] = 0;
  await hide(app, 1);
  await send(app, cc, 'third question');
  expect(cc.prompts.at(-1)).not.toContain('my words');
  await hide(app, 1);
  const n = cc.of('session/new').length;
  await send(app, cc, 'fourth question');
  expect(cc.prompts.at(-1)).toContain('my words');
  expect(cc.of('session/new').length).toBe(n);
});
test('a copy of the chat while a reply is continued has that reply (decision 729)', async ({ app }) => {
  await open(app, cc);
  await send(app, cc, 'first question');
  cc.delay.post = 1500;
  await app.evaluate(() => {
    [...document.querySelectorAll('.msg.assistant button[aria-label="Continue"]')].at(-1).click();
    document.querySelector('#chat-more-btn').click();
    document.querySelector('#cm-fork').click();
  });
  const all = () => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
  await expect.poll(async () => (await all()).length).toBe(2);
  const f = (await all()).find((c) => / \(fork\)$/.test(c.title));
  expect(f.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  expect(f.messages[1].content || f.messages[1].acpParts?.map((p) => p.s).join('')).toBeTruthy();
});
