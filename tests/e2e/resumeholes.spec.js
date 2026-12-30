import { test, expect } from './helpers.js';

// After decision 666 a step could still be forgotten, and then done again: a script was noted as "only reads", and what a
// resumed or retried reply did in its first seconds was thrown away when the app was closed a second time.
const fakes = () => {
  if (window !== window.top) return; // the mods' frame has no storage
  globalThis.__ocmCutMs = 1e9; // no offer above the message box
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, distro: 'debian' }),
    install: async () => {},
    uninstall: async () => {},
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
    exec: async ({ cmd }) => {
      const what = /git push|make one|make all/.exec(cmd)?.[0];
      if (!what) return { output: '', exit: 0 };
      sessionStorage.setItem('ran', JSON.stringify([...JSON.parse(sessionStorage.getItem('ran') || '[]'), what]));
      if (what === 'make all') return new Promise(() => {}); // never ends: the app is closed in it
      return { output: `${what} went well\n`, exit: 0 };
    },
  };
  // the chats themselves cannot be saved (storage full), or slowly; what is saved on its own still is
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...a) {
    if (this.name === 'messages' && sessionStorage.getItem('full')) return void this.transaction.abort();
    const out = put.apply(this, a);
    if (this.name === 'messages' && sessionStorage.getItem('slow')) {
      sessionStorage.removeItem('slow');
      sessionStorage.setItem('saving', '1');
      this.transaction.addEventListener('complete', () => sessionStorage.removeItem('saving'));
      const until = Date.now() + 3000;
      const wait = () => Date.now() < until && (this.count().onsuccess = wait);
      wait();
    }
    return out;
  };
};
const start = async (app) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const say = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const ran = (app) => app.evaluate(() => JSON.parse(sessionStorage.getItem('ran') || '[]'));
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const flag = (app, k, v) => app.evaluate(([k, v]) => (v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k)), [k, v]);
const closeAndOpen = async (app) => {
  await app.waitForTimeout(500); // well before the first save of the whole chat, 8 s after a reply began
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item').first().click();
};
/** The model from here on: each request gets the next of these ([tool, args], a text, 'HTTP 400', null: no answer, or a
 *  function that says it). → the requests */
const model = async (app, script) => {
  const asked = [];
  await app.unroute('**/chat/completions');
  await app.route('**/chat/completions', async (route) => {
    asked.push(route.request().postDataJSON().messages);
    let next = script[asked.length - 1];
    if (typeof next === 'function') next = await next();
    if (next == null) return; // still thinking when the app is closed
    if (next === 'HTTP 400') return route.fulfill({ status: 400, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: '{"error":{"message":"no"}}' });
    const call = Array.isArray(next);
    const delta = call ? { tool_calls: [{ index: 0, id: 'm' + Date.now(), type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } : { content: next };
    const body = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: call ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n';
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body });
  });
  return asked;
};
const toolResults = (messages) => messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n');
const last = (app) => app.locator('.msg.assistant').last();
const resume = (app) => last(app).locator('.msg-cut button', { hasText: 'Resume' }).click();
const PUSH = ['shell', { command: 'git push' }];
test.use({ appSettings: { prefs: { tools: true, toolShell: true, agentMode: 'auto' } } });

test('a script that was cut off may have changed something: the model is told to look first', async ({ app }) => {
  await start(app);
  const script = ['run_script', { code: 'await tools.shell({ command: "git push" }); await tools.shell({ command: "make all" }); print("done")' }];
  await model(app, [script]);
  await say(app, 'publish it');
  await expect.poll(() => ran(app), { timeout: 20000 }).toEqual(['git push', 'make all']);
  await closeAndOpen(app);
  await expect(last(app).locator('.msg-cut')).toContainText('Not known whether this was done');
  const asked = await model(app, [script, 'It is pushed.']);
  await resume(app);
  await expect(last(app)).toContainText('It is pushed.', { timeout: 20000 });
  expect(toolResults(asked[0])).toContain('Outcome unknown');
  expect(toolResults(asked[1])).toContain('Not run yet'); // the same script, asked for again at once: held back
  expect(await ran(app)).toEqual(['git push', 'make all']);
});

/** A reply cut off in its second call, resumed, and closed again right after it pushed. */
const closedTwice = async (app) => {
  await start(app);
  await model(app, [['shell', { command: 'make one' }], ['shell', { command: 'make all' }]]);
  await say(app, 'publish it');
  await expect.poll(() => ran(app), { timeout: 20000 }).toContain('make all');
  await closeAndOpen(app);
  await model(app, [PUSH, null]);
  await resume(app);
  await expect.poll(() => ran(app), { timeout: 20000 }).toContain('git push');
};
const pushIsKnown = async (app) => {
  await expect(last(app).locator('.msg-cut')).toBeVisible();
  const asked = await model(app, ['All done.']);
  await resume(app);
  await expect(last(app)).toContainText('All done.', { timeout: 20000 });
  expect(toolResults(asked[0])).toContain('git push went well');
  return asked;
};

test('closed twice: what a resumed reply did in its first seconds is still known', async ({ app }) => {
  await closedTwice(app);
  await closeAndOpen(app);
  const asked = await pushIsKnown(app);
  expect(toolResults(asked[0])).toContain('make one went well');
  expect(toolResults(asked[0])).toContain('Outcome unknown');
  expect(await ran(app)).toEqual(['make one', 'make all', 'git push']);
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
});

test('the reply saved on its own is kept until the chat has been saved with it', async ({ app }) => {
  await closedTwice(app);
  await app.waitForTimeout(500);
  await flag(app, 'full', '1');
  await closeAndOpen(app); // this start cannot save the chat
  await expect(last(app)).toContainText('Shell ×3'); // with the push (the steps themselves are drawn when they are opened)
  await flag(app, 'full', '');
  await closeAndOpen(app);
  await pushIsKnown(app);
  await idle(app);
  // over and saved: the copies are gone
  await expect.poll(() => app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const r = q.result.transaction('kv').objectStore('kv').getAllKeys(IDBKeyRange.bound('live', 'livez'));
      r.onsuccess = () => res(r.result);
    };
  }))).toEqual([]);
});

for (const full of [false, true])
  test(`closed right after a retried reply pushed${full ? ', before the chat could be saved' : ''}: the push is known, the version before it and what followed stay`, async ({ app }) => {
    await start(app);
    await model(app, ['The first answer.', 'The second answer.']);
    await say(app, 'first question');
    await idle(app);
    await say(app, 'second question');
    await idle(app);
    await expect(app.locator('.msg.assistant')).toHaveCount(2);
    await app.waitForTimeout(500);
    if (full) await flag(app, 'full', '1');
    await model(app, [PUSH, null]);
    await app.locator('.msg.assistant').first().getByRole('button', { name: 'Retry', exact: true }).click();
    await expect.poll(() => ran(app), { timeout: 20000 }).toContain('git push');
    await app.waitForTimeout(400);
    if (full) await flag(app, 'full', '');
    await closeAndOpen(app);
    await expect(app.locator('.msg.assistant')).toHaveCount(1);
    await pushIsKnown(app);
    await expect(last(app).locator('.pager-num')).toHaveText('2/2');
    await last(app).locator('.pager-btn').first().click();
    await expect(app.locator('.msg.assistant')).toHaveCount(2); // the later messages are back with the version they followed
    await expect(app.locator('.msg.assistant').first()).toContainText('The first answer.');
    await expect(last(app)).toContainText('The second answer.');
  });

test('a script that only read says nothing: the same one asked for again just runs', async ({ app }) => {
  await start(app);
  const script = ['run_script', { code: 'print((await tools.shell({ command: "cat \'make all\'" })).result)' }];
  await model(app, [['shell', { command: 'make one' }], script]);
  await say(app, 'look around');
  await expect.poll(() => ran(app), { timeout: 20000 }).toEqual(['make one', 'make all']);
  await closeAndOpen(app);
  await expect(last(app).locator('.msg-cut')).toBeVisible();
  await expect(last(app)).not.toContainText('Not known whether this was done');
  const asked = await model(app, [script]);
  await resume(app);
  await expect.poll(() => ran(app), { timeout: 20000 }).toEqual(['make one', 'make all', 'make all']);
  expect(toolResults(asked[0])).not.toContain('Outcome unknown');
});

/** The reply ended with an error; ▶ Resume in the same session, no restart in between. */
const failed = async (app, first, flagAtEnd) => {
  await start(app);
  await model(app, [first, async () => (flagAtEnd && (await flag(app, flagAtEnd, '1')), 'HTTP 400')]);
  await say(app, 'publish it');
  await expect(last(app).locator('.msg-error')).toBeVisible({ timeout: 20000 });
  await expect(last(app).getByRole('button', { name: 'Resume' })).toBeVisible();
};
const resumeFailed = (app) => last(app).getByRole('button', { name: 'Resume' }).click();

for (const later of [false, true])
  test(`resumed after an error whose chat save failed, closed ${later ? 'after the first whole save' : 'at once'}: the push is known`, async ({ app }) => {
    await failed(app, ['shell', { command: 'make one' }], 'full');
    await app.waitForTimeout(500);
    await flag(app, 'full', '');
    // (going to the background saves the whole chat now instead of after 8 s)
    const saveNow = async () => {
      await app.evaluate(() => {
        Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        delete document.hidden;
      });
      await app.waitForTimeout(700);
      return PUSH;
    };
    await model(app, [later ? saveNow : PUSH, null]);
    await resumeFailed(app);
    await expect.poll(() => ran(app), { timeout: 20000 }).toContain('git push');
    await closeAndOpen(app);
    await pushIsKnown(app);
    expect(await ran(app)).toEqual(['make one', 'git push']);
  });

test('resumed while the chat was still being saved with the error, closed at once: the push is known', async ({ app }) => {
  await failed(app, ['shell', { command: 'make one' }], 'slow');
  await expect.poll(() => app.evaluate(() => sessionStorage.getItem('saving'))).toBe('1');
  await model(app, [PUSH, null]);
  await resumeFailed(app);
  await expect.poll(() => ran(app), { timeout: 20000 }).toContain('git push');
  expect(await app.evaluate(() => sessionStorage.getItem('saving'))).toBe('1');
  await expect.poll(() => app.evaluate(() => sessionStorage.getItem('saving')), { timeout: 10000 }).toBe(null); // the failed reply is stored
  await closeAndOpen(app);
  await pushIsKnown(app);
  expect(await ran(app)).toEqual(['make one', 'git push']);
});

test('a reply that went on while the chat was being saved: that save does not take its own copy away', async ({ app }) => {
  await failed(app, ['shell', { command: 'make one' }], 'slow');
  await expect.poll(() => app.evaluate(() => sessionStorage.getItem('saving'))).toBe('1');
  await flag(app, 'full', '1'); // the save after the reply fails
  await model(app, [PUSH, 'It is pushed.']);
  await resumeFailed(app);
  await expect(last(app)).toContainText('It is pushed.', { timeout: 20000 });
  await idle(app);
  expect(await app.evaluate(() => sessionStorage.getItem('saving'))).toBe('1'); // the first save is still going on
  await expect.poll(() => app.evaluate(() => sessionStorage.getItem('saving')), { timeout: 10000 }).toBe(null);
  await app.waitForTimeout(300);
  await flag(app, 'full', '');
  await closeAndOpen(app);
  await expect(last(app)).toContainText('git push');
});

test('closed after Resume: ↩ Undo still covers the files of the first part', async ({ app }) => {
  await failed(app, ['write_file', { path: 'a.txt', content: 'one' }]);
  const undo = last(app).getByRole('button', { name: /^Undo \d+ file change/ });
  await expect(undo).toBeVisible();
  // the files and their undo point are saved once nothing was typed for 1.5 s: closed before, they are gone either way
  await expect.poll(() => app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const r = q.result.transaction('workspaces').objectStore('workspaces').getAll();
      r.onsuccess = () => (q.result.close(), res(r.result.flatMap((w) => w.list || []).length));
    };
  })), { timeout: 20000 }).toBe(1);
  await model(app, [['write_file', { path: 'b.txt', content: 'two' }], PUSH, null]);
  await resumeFailed(app);
  await expect.poll(() => ran(app), { timeout: 20000 }).toContain('git push');
  await expect(undo).toHaveCount(0); // not while it is being written
  await closeAndOpen(app);
  await expect(last(app)).toContainText('Wrote file ×2 · Shell'); // with the push
  await expect(undo).toBeVisible();
  app.on('dialog', (d) => d.accept());
  await undo.click();
  await expect(app.locator('.toast', { hasText: /Undone: [12] files? back/ })).toBeVisible(); // its undo point was still there (2: the step after Resume is in it already, decision 714)
});

test('resumed to its end: one ↩ Undo for the files of both parts', async ({ app }) => {
  await failed(app, ['write_file', { path: 'a.txt', content: 'one' }]);
  await model(app, [['write_file', { path: 'b.txt', content: 'two' }], 'Both are there.']);
  await resumeFailed(app);
  await expect(last(app)).toContainText('Both are there.', { timeout: 20000 });
  await expect(last(app).getByRole('button', { name: 'Undo 2 file changes' })).toBeVisible();
});
