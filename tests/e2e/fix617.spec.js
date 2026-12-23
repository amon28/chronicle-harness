import { test, expect, send, MOCK } from './helpers.js';

// Decision 617: where two of the new things met. A planned retry off screen kept no versions, a locked chat's name was in a
// watch's notice and in the "cut off" offer, a queued message went out untranslated, a task saved after it ran kept its old
// words, and a review made an agent's session start anew.
const T = Date.now();
const chat = (id, title, messages, more = {}) => ({ id, title, createdAt: T, updatedAt: T, personaId: 'general', messages, ...more });
const seed = async (app, ...list) => {
  await app.evaluate((cs) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      for (const c of cs) tx.objectStore('conversations').put(c);
      tx.oncomplete = res;
    };
  }), list);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const saved = (app, id) => app.evaluate((i) => new Promise((res) => {
  const g = globalThis.__ocmChatReq(i);
  g.onsuccess = () => res(g.result);
}), id);
const openChat = async (app, title) => {
  await app.click('#menu-btn');
  await app.click(`.conv-title:has-text("${title}")`);
};
const lock = () => {
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
  globalThis.__notes = [];
  globalThis.__ocmKeepAlive = {
    start: async () => ({ started: true }), update: async () => ({}), stop: async () => {}, status: async () => ({ running: true }), requestPermission: async () => ({ granted: true }),
    notify: async (o) => void globalThis.__notes.push(o), clear: async () => {}, pendingActions: async () => ({ actions: [] }), addListener: async () => ({ remove() {} }),
  };
};

test('a retry planned for a limit’s reset, in a chat that is not on screen, keeps the earlier versions', async ({ app }) => {
  const good = { content: 'The good answer', model: 'glm-5.3', at: T, tail: [{ role: 'user', content: 'and then?', at: T }, { role: 'assistant', content: 'The later words', at: T }] };
  await seed(app, chat('r1', 'Retried', [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: '', error: 'usage limit', at: T, alts: [good, {}], altIndex: 1 }], { resumeAt: T - 1000 }));
  await app.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(async () => (await saved(app, 'r1')).messages[1]?.content || '', { timeout: 20000 }).not.toBe('');
  await expect.poll(async () => (await saved(app, 'r1')).messages[1].streaming || false).toBe(false);
  const m = (await saved(app, 'r1')).messages[1];
  expect(m.error).toBeFalsy();
  expect(m.alts).toHaveLength(3); // the good one, the failed one, this one – as on screen
  expect(m.alts[0].tail.map((x) => x.content)).toEqual(['and then?', 'The later words']);
});

test('a locked chat: no name in the offer to go on, nor in a watch’s notice', async ({ app }) => {
  await app.addInitScript(lock);
  await app.addInitScript(() => (globalThis.__ocmCutMs = 300));
  await seed(
    app,
    chat('l1', 'Secret diary', [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'Half of the ans', model: 'glm-5.3', at: T, streaming: true }], {
      locked: true,
      schedules: [{ id: 'st_w', prompt: 'tell me about the doctor', next: T - 1000, every: 60, created: T, failed: 2, watch: { kind: 'page', url: 'https://nothing.invalid/x' } }],
    }),
  );
  await app.evaluate(() => Object.defineProperty(document, 'hidden', { get: () => true, configurable: true }));
  await expect(app.locator('#cut-offer')).toContainText('Locked chat', { timeout: 15000 });
  await expect(app.locator('#cut-offer')).not.toContainText('diary');
  await expect.poll(() => app.evaluate(() => globalThis.__notes.length), { timeout: 60000 }).toBeGreaterThan(0);
  const said = JSON.stringify(await app.evaluate(() => globalThis.__notes));
  expect(said).toContain('A locked chat');
  expect(said).not.toMatch(/diary|doctor/i);
});

test('a task that runs while you edit it takes the edit all the same', async ({ app }) => {
  await seed(app, chat('t1', 'Alex’s tasks', [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'hi', at: T }], { schedules: [{ id: 'st_a', prompt: 'read the news', next: Date.now() + 3600000, every: 60, created: T, runNow: false }] }));
  await openChat(app, 'Alex’s tasks');
  await app.click('#sched-btn');
  const row = app.locator('#sched-list .sched-row').first();
  await row.locator('button:has-text("Run now")').click();
  await row.locator('.sched-edit').click(); // before the list is drawn again: the form holds the task as it was
  await app.waitForTimeout(1500);
  if (!(await app.locator('.sched-f-prompt').count())) await app.locator('#sched-list .sched-edit').first().click();
  await app.fill('.sched-f-prompt', 'read the weather');
  await app.click('.sched-f-save');
  await expect(app.locator('#sched-list')).toContainText('read the weather');
  await expect.poll(async () => (await saved(app, 't1')).schedules[0].prompt).toBe('read the weather');
});

test('with translation on, a message queued before you leave the chat goes out in the character’s language', async ({ app, request }) => {
  await seed(app, chat('x1', 'By the sea', [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'hi', at: T }], { translate: { on: true, mine: 'English', theirs: 'Spanish' } }), chat('x2', 'Elsewhere', [{ role: 'user', content: 'a', at: T }, { role: 'assistant', content: 'b', at: T }]));
  await openChat(app, 'By the sea');
  await app.fill('#input', 'STEPSTHENSLOW tell me');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/, { timeout: 15000 });
  await app.fill('#input', 'where is the boat');
  await app.click('#send-btn');
  await expect(app.locator('#queue-bar')).toContainText('where is the boat');
  await openChat(app, 'Elsewhere');
  await expect.poll(async () => (await saved(app, 'x1')).messages.filter((m) => m.role === 'user').at(-1).content, { timeout: 40000 }).toBe('[Spanish] where is the boat');
  expect((await saved(app, 'x1')).messages.filter((m) => m.role === 'user').at(-1).tr.text).toBe('where is the boat');
  const asked = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages && !/^You translate/.test(String(r.messages[0].content)));
  expect(JSON.stringify(asked)).not.toContain('"where is the boat"');
});

test.describe('a review in an agent chat', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  test('the session goes on, and is told what was found', async ({ app }) => {
    await app.addInitScript((port) => {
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
          if (head === '# ocm-claude skills') return { output: '@@PLANNED\n', exit: 0 };
          return { output: '', exit: 0 };
        },
      };
    }, 22001);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await send(app, `DOCALLS ${JSON.stringify([['write_file', { path: 'app.js', content: 'while (true) {}\n' }]])}`);
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 20000 });
    await send(app, 'first words show-prompt');
    await expect(app.locator('.msg.assistant').last()).toContainText('MESSAGE<<', { timeout: 30000 });
    await app.fill('#input', '/review');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last().locator('.finding').first()).toBeVisible({ timeout: 30000 });
    await send(app, 'thanks show-prompt');
    const last = app.locator('.msg.assistant').last();
    await expect(last).toContainText('MESSAGE<<', { timeout: 30000 });
    await expect(last).toContainText('had it review the code meanwhile');
    await expect(last).not.toContainText('first words'); // the chat was not sent over again
    await send(app, 'once more show-prompt');
    await expect(app.locator('.msg.assistant').last()).toContainText('once more', { timeout: 30000 });
    await expect(app.locator('.msg.assistant').last()).not.toContainText('had it review the code'); // told once
  });
});
