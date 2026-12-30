import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test, expect } from './helpers.js';

// Decision 234: after Claude Code was started again (Android stops the app's Linux in the background, or the app was
// restarted), the chat's session is reopened instead of starting over with the whole chat – and when it cannot be, the
// reply says why. A stand-in Linux; the real acp-bridge with the fake agent (FAKE_ACP_STORE keeps its sessions on disk).
const shell = ([port, store]) => {
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}${store ? '&store=' + encodeURIComponent(store) : ''}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
// a port for each worker: two copies of this file at once (--repeat-each) took each other's Claude Code away
const port = (n) => 24310 + 20 * (Number(process.env.TEST_PARALLEL_INDEX) || 0) + n;
const storeFile = () => `/tmp/fake-acp-${Date.now()}-${Math.random().toString(36).slice(2)}.json`;
const reply = (app) => app.locator('.msg.assistant').last();
const sidOf = async (app) => {
  await expect(reply(app)).toContainText('Echo from s');
  return /Echo from (s\d+)/.exec(await reply(app).innerText())[1];
};
// until THIS message's reply is over: the reply before it has its buttons too, and a restart came before this one was sent
async function sendCc(app, text) {
  const n = await app.locator('.msg.assistant').count();
  await app.fill('#input', text);
  await app.click('#send-btn');
  await app.waitForFunction((n) => document.querySelectorAll('.msg.assistant').length > n, n, { timeout: 10000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-child .msg-actions'), null, { timeout: 45000 });
}
/** Asks the last message again, and waits for the other reply. */
async function retry(app) {
  await reply(app).locator('button[aria-label="Retry"]').click();
  await expect(reply(app).locator('.pager')).toContainText('2/2', { timeout: 15000 });
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 60000 });
}
/** The app closes just as the next reply ends: the save that says so, and all after it, never reach the disk. */
const closesAtItsEnd = (app) =>
  app.evaluate(() => {
    let sent = false;
    let closed = false;
    for (const f of ['put', 'delete']) {
      const real = IDBObjectStore.prototype[f];
      IDBObjectStore.prototype[f] = function (v, ...more) {
        const chat = f === 'put' && this.name === 'conversations' ? v : null;
        if (chat?.acp?.open) sent = true;
        else if (chat && sent) closed = true;
        return closed ? this.count() : real.call(this, v, ...more);
      };
    }
    globalThis.__closed = () => closed;
  });
async function startCcChat(app, port, store) {
  await app.addInitScript(shell, [port, store]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
}
async function restartAndReopen(app) {
  // the app restarts: its connection and the bridge's secret are gone, so Claude Code is started again on the next send
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => document.querySelector('#menu-btn').click());
  await app.locator('.conv-item').first().click();
}

test('Claude Code started again: the chat goes on in its own session (resumed), not a new one with the whole chat', async ({ app }) => {
  const store = storeFile();
  await startCcChat(app, port(1), store);
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await restartAndReopen(app);
  await sendCc(app, 'echo two');
  expect(await sidOf(app)).toBe(sid);
  await expect(reply(app)).not.toContainText('A new Claude Code session');
  await expect(reply(app)).toContainText('prompt lines: 1'); // only the new message went to it – not the chat again
});

test('when the session cannot be reopened, the reply says why a new one started – not "the chat changed"', async ({ app }) => {
  await startCcChat(app, port(2), '');
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await restartAndReopen(app);
  await sendCc(app, 'echo two');
  expect(await sidOf(app)).not.toBe(sid);
  // (decision 694: a notice above the name, with the reason and what may be lost after a tap)
  await expect(reply(app).locator('.app-notice-line')).toHaveText('Claude Code restarted · chat restored');
  await expect(reply(app).locator('.app-notice-more')).toContainText("Why: Claude Code had been restarted (Android stops the app's Linux after a while in the background) and could not reopen this chat's session – this Claude Code cannot reopen sessions.");
  await expect(reply(app).locator('.app-notice-more')).toContainText('may be lost');
  await expect(reply(app).locator('.msg-col > .md')).not.toContainText('session:');
  await expect(reply(app)).not.toContainText('the chat changed');
});

test.describe('with Chronicle tools (its own MCP server, whose address changes with every restart)', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('a restart does not count as "MCP servers changed": the session is reopened', async ({ app }) => {
    const store = storeFile();
    await startCcChat(app, port(3), store);
    await sendCc(app, 'mcp-info');
    await expect(reply(app)).toContainText('servers: chronicle:http');
    await sendCc(app, 'echo one');
    const sid = await sidOf(app);
    await restartAndReopen(app);
    await sendCc(app, 'echo two');
    expect(await sidOf(app)).toBe(sid);
    await expect(reply(app)).not.toContainText('A new Claude Code session');
  });
});

test.describe('a chat saved by an earlier version', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('its setup record (one piece, with "|" in it) is taken as it is: no new session after the update', async ({ app }) => {
    const store = storeFile();
    await startCcChat(app, port(4), store);
    await sendCc(app, 'echo one');
    const sid = await sidOf(app);
    // as the earlier version saved it: the persona's part, then the folder, tools and servers as ONE fingerprint
    await app.evaluate(
      () =>
        new Promise((resolve) => {
          const q = indexedDB.open('chronicle');
          q.onsuccess = () => {
            const t = q.result.transaction('conversations', 'readwrite');
            const os = t.objectStore('conversations');
            os.getAll().onsuccess = (e) => {
              for (const c of e.target.result) if (c.acp?.promptSig) os.put({ ...c, acp: { ...c.acp, promptSig: c.acp.promptSig.split('#')[0] + '#120:/root/chats/x|ask_model,list_models,web_search|chronicle,…|ask_model,list_models,web_search|chronicle' } });
              t.oncomplete = resolve;
            };
          };
        }),
    );
    await restartAndReopen(app);
    await sendCc(app, 'echo two');
    expect(await sidOf(app)).toBe(sid);
    await expect(reply(app)).not.toContainText('A new Claude Code session');
  });
});

// Decision 534: the first turn in a reopened session gets no cursor before its prompt (claude-agent-acp has nothing to
// anchor it to), only the one at the end of the turn – Retry on its reply copied the session with that reply in it
test('after a restart, Retry on the first reply goes back to before its message – the end of the reply before it', async ({ app }) => {
  const store = storeFile();
  await startCcChat(app, port(5), store);
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await sendCc(app, 'echo two');
  await restartAndReopen(app);
  await sendCc(app, 'echo three');
  expect(await sidOf(app)).toBe(sid); // reopened, not a new session
  await retry(app);
  await expect(reply(app)).toContainText('echo three |');
  await expect(reply(app)).toContainText(`forked from ${sid} with 2 earlier turns`); // "echo one" and "echo two" – not the first "echo three"
  await expect(reply(app)).not.toContainText('A new Claude Code session');
});

// Decision 705: closed just as a reply ended, that reply never learnt where it ended in the session – and the first message
// after the restart had no cursor before it either. Retry on its reply started a new session, with the chat as text
for (const [when, before] of [['the first reply', 0], ['a later reply', 1], ['the first reply after a restart', 2]])
  test(`the app closed as ${when} ended: the session goes on, and Retry on the next reply copies it up to there`, async ({ app }) => {
    await startCcChat(app, port(8 + before), storeFile());
    if (before) await sendCc(app, 'echo zero');
    if (before === 2) await restartAndReopen(app);
    await closesAtItsEnd(app);
    await sendCc(app, 'echo one');
    const sid = await sidOf(app);
    await expect.poll(() => app.evaluate(() => globalThis.__closed())).toBe(true);
    await restartAndReopen(app);
    await sendCc(app, 'echo two');
    expect(await sidOf(app)).toBe(sid);
    await expect(reply(app)).toContainText('prompt lines: 1');
    await retry(app);
    await expect(reply(app)).toContainText('echo two |');
    await expect(reply(app)).toContainText(`forked from ${sid} with ${before ? 2 : 1} earlier turns`); // never with the first "echo two"
    await expect(reply(app)).not.toContainText('New Claude Code session');
  });

test('the app closed as a reply ended, and Retry on that reply: the session is copied up to before its message', async ({ app }) => {
  await startCcChat(app, port(11), storeFile());
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await closesAtItsEnd(app);
  await sendCc(app, 'echo two');
  await expect.poll(() => app.evaluate(() => globalThis.__closed())).toBe(true);
  await restartAndReopen(app);
  await retry(app);
  await expect(reply(app)).toContainText('echo two |');
  await expect(reply(app)).toContainText(`forked from ${sid} with 1 earlier turns`);
  await expect(reply(app)).not.toContainText('New Claude Code session');
});

// …and a chat that was changed after that is another story than the session's: a new one, as ever
for (const how of ['deleted', 'edited'])
  test(`the app closed as a reply ended, and that reply ${how} after: a new session with the chat as it is now`, async ({ app }) => {
    await startCcChat(app, port(how === 'deleted' ? 12 : 13), storeFile());
    await sendCc(app, 'echo one');
    const sid = await sidOf(app);
    await closesAtItsEnd(app);
    await sendCc(app, 'echo two');
    await expect.poll(() => app.evaluate(() => globalThis.__closed())).toBe(true);
    await restartAndReopen(app);
    if (how === 'deleted') {
      app.on('dialog', (d) => d.accept());
      await reply(app).locator('button[aria-label="More"]').click();
      await app.click('#mm-delete');
      await expect(app.locator('.msg.assistant')).toHaveCount(1);
    } else {
      await reply(app).locator('button[aria-label="Edit"]').click();
      await app.locator('textarea.edit-reply').fill('other words');
      await app.locator('.edit-box .primary-btn').click();
      await expect(reply(app)).toContainText('other words');
    }
    await sendCc(app, 'echo three');
    expect(await sidOf(app)).not.toBe(sid);
    await expect(reply(app)).not.toContainText('forked from');
    await expect(reply(app).locator('.app-notice-line')).toHaveText('New Claude Code session · chat restored');
    await expect(reply(app).locator('.app-notice-more')).toContainText('The chat changed');
  });

test('the app closed as another version of a reply ended, and you go back to the first one: the session is copied as it was after that', async ({ app }) => {
  await startCcChat(app, port(14), storeFile());
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await sendCc(app, 'echo two');
  await closesAtItsEnd(app);
  await retry(app);
  await expect.poll(() => app.evaluate(() => globalThis.__closed())).toBe(true);
  await restartAndReopen(app);
  await expect(reply(app).locator('.pager')).toContainText('2/2');
  await reply(app).locator('.pager .pager-btn').first().click();
  await expect(reply(app).locator('.pager')).toContainText('1/2');
  await sendCc(app, 'echo three');
  await expect(reply(app)).toContainText('echo three |');
  await expect(reply(app)).toContainText(`forked from ${sid} with 2 earlier turns`); // the first version's session, not the other's
});

// The replay of a long chat may be more than the app can read, and the connection with every other chat on it was closed
// then: tried once for a reply, not at each start
const opened = (store) => (existsSync(store + '.opened') ? readFileSync(store + '.opened', 'utf8').trim().split('\n') : []);
test('the app closed as a reply ended, and its session cannot be loaded: resumed, and not loaded again at the next start', async ({ app }) => {
  const store = storeFile();
  await startCcChat(app, port(15), store);
  await closesAtItsEnd(app);
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await expect.poll(() => app.evaluate(() => globalThis.__closed())).toBe(true);
  writeFileSync(store + '.noload', '');
  await restartAndReopen(app);
  await expect.poll(() => opened(store)).toEqual(['load', 'resume']);
  await restartAndReopen(app);
  await expect.poll(() => opened(store)).toEqual(['load', 'resume', 'resume']);
  await sendCc(app, 'echo two');
  expect(await sidOf(app)).toBe(sid);
  await expect(reply(app)).toContainText('prompt lines: 1');
});

test('the app closed in the middle of a reply: the half reply stays, the session goes on, and Retry on the next reply copies it up to there', async ({ app }) => {
  await startCcChat(app, port(16), storeFile());
  await sendCc(app, 'echo one');
  const sid = await sidOf(app);
  await app.fill('#input', 'mend it please');
  await app.click('#send-btn');
  await expect(app.locator('.perm-card, .modal, .sheet').filter({ hasText: 'main.py' }).first()).toBeVisible({ timeout: 15000 }); // it waits for an answer
  await app.waitForTimeout(1500); // its words so far are saved
  await restartAndReopen(app);
  await expect(reply(app)).toContainText('I will edit it.');
  await sendCc(app, 'echo two');
  expect(await sidOf(app)).toBe(sid);
  await retry(app);
  await expect(reply(app)).toContainText(`forked from ${sid} with 2 earlier turns`);
});

// Decision 536: "If it decided to do a model fall back. Does it update the currently used model in the session?"
test('Claude Code falls back to another model: the reply says which wrote it, and the next one is back on your pick', async ({ app }) => {
  await startCcChat(app, port(6), '');
  await sendCc(app, 'echo one');
  const picked = await reply(app).locator('.msg-model').innerText();
  expect(picked).not.toContain('instead of');
  await sendCc(app, 'echo fallback please');
  await expect(reply(app)).toContainText('Model fallback');
  await expect(reply(app).locator('.msg-model')).toContainText('Claude Code · Sonnet (instead of Claude Code · Default');
  // the next message: the model you picked is set again, and the reply says it is back
  await sendCc(app, 'echo two');
  await expect(reply(app)).toContainText('set: model=default');
  await expect(reply(app).locator('.msg-model')).toContainText('(back from the Sonnet fallback)');
  await expect(reply(app).locator('.msg-model')).not.toContainText('instead of');
  // and the one after it is plain again
  await sendCc(app, 'echo three');
  await expect(reply(app).locator('.msg-model')).not.toContainText('back from');
});


// Decision 538: idle compaction goes with each session by the kind of chat – an agent chat yes, a roleplay no
test('an agent chat\'s Claude Code session is started with idle compaction on', async ({ app }) => {
  await startCcChat(app, port(7), '');
  await sendCc(app, 'mcp-info');
  await expect(reply(app)).toContainText('"settings": {"idleCompaction": true}');
});
