// Decision 709: the rows marked "odd" in the audit (decision 650) that a user would notice. Each failed before.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';
import { HELPERS, VISIONS, fileName } from '../../src/ondevice.js';

const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const T = Date.now();
const chat = (id, title, more = {}) => ({ id, title, createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'Hi.', at: T }], ...more });
const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
/** Records put into the app's database, then the app started with them: { conversations: [value], kv: [[value, key]], … } */
const seed = async (app, stores) => {
  await app.evaluate(
    (st) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction(Object.keys(st), 'readwrite');
          for (const [s, list] of Object.entries(st)) for (const a of list) t.objectStore(s).put(...(Array.isArray(a) ? a : [a]));
          t.oncomplete = () => (q.result.close(), res());
        };
      }),
    stores,
  );
  await ready(app);
};
const chats = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
const kept = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').get('settings').onsuccess = (e) => res(e.target.result));
      }),
  );
const fileCount = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => (q.result.transaction('wsfiles').objectStore('wsfiles').count().onsuccess = (e) => res(e.target.result));
      }),
  );
const page = async (app, name) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  if (name) await app.click(`.set-item[data-page="${name}"]`);
};
const sse = (text) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
});
/** Answers the helper whose system prompt starts with `start` through `answer(route)`; everything else goes to the mock. */
const helper = (app, start, answer) =>
  app.route(`${MOCK}/**`, (route) => {
    let body;
    try {
      body = route.request().postDataJSON();
    } catch {
      body = null;
    }
    if (body?.messages && String(body.messages[0]?.content).startsWith(start)) return answer(route);
    return route.continue();
  });
async function startRoleplay(app) {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
}
const openChatSheet = async (app, box) => {
  await app.click('#persona-name-btn');
  await app.click(`#${box} > summary`);
};
const LIVING = "You keep a roleplay's lorebook";
const GOAL = 'You plan roleplay stories';
const TRACKER = 'You keep the scene state';

test.describe('Storage says what goes', () => {
  test.use({ appSettings: { prefs: { tools: true, toolWeb: false, toolPython: false } } });
  test('files two chats work in: the other chat is named, and its files stay when only the chat goes', async ({ app }) => {
    await send(app, `one\nDOCALLS ${JSON.stringify([['write_file', { path: 'plan.txt', content: 'the plan' }]])}`);
    await expect.poll(async () => (await chats(app))[0]?.messages.length || 0).toBeGreaterThan(1);
    await expect.poll(() => fileCount(app)).toBe(1);
    const [a] = await chats(app);
    await seed(app, { conversations: [chat('b8', 'Second chat', { workspace: a.id })] });
    await page(app, 'storage');
    const pg = app.locator('.set-page[data-page="storage"]');
    const files = pg.locator('.storage-group', { hasText: 'Chat files (1' });
    await files.locator('summary').click();
    await files.locator('.storage-row').first().locator('input').check();
    let asked = '';
    app.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
    await app.click('#stg-delete');
    await expect.poll(() => asked).toContain('1 other chat works in these files');
    await files.locator('.storage-row').first().locator('input').uncheck();
    // the chat alone: its files stay, and the page still lists them
    const list = pg.locator('.storage-group', { hasText: 'Chats (2)' });
    await list.locator('summary').click();
    const row = list.locator('.storage-row').filter({ hasNotText: 'Second chat' });
    await row.locator('input').check();
    app.once('dialog', (d) => ((asked = d.message()), d.accept()));
    await app.click('#stg-delete');
    await expect(pg.locator('.storage-group', { hasText: 'Chats (1)' })).toBeVisible();
    expect(asked).toContain('Its files stay: 1 other chat works in them');
    await expect(files.locator('.storage-row')).toHaveCount(1);
  });

  /** A chat with a file, two more that work in its files, and one that works in a workspace of your own. → the ticker of the page's rows */
  async function sharing(app, more = []) {
    await send(app, `one\nDOCALLS ${JSON.stringify([['write_file', { path: 'plan.txt', content: 'the plan' }]])}`);
    await expect.poll(async () => (await chats(app))[0]?.messages.length || 0).toBeGreaterThan(1);
    await expect.poll(() => fileCount(app)).toBe(1);
    const [a] = await chats(app);
    await seed(app, { conversations: [chat('b8', 'Second chat', { workspace: a.id }), ...more.map((f) => f(a))] });
    await page(app, 'storage');
    const pg = app.locator('.set-page[data-page="storage"]');
    const list = pg.locator('.storage-group', { hasText: `Chats (${2 + more.length})` });
    await list.locator('summary').click();
    return { a, pg, list, second: list.locator('.storage-row', { hasText: 'Second chat' }), owner: list.locator('.storage-row').filter({ hasNotText: /Second chat|Third chat|Site chat/ }) };
  }
  for (const [name, order] of Object.entries({ 'the one that borrows them first': ['second', 'owner'], 'their own chat first': ['owner', 'second'] })) {
    test(`both chats that share files ticked, ${name}: the question says the files go, and they do`, async ({ app }) => {
      const it = await sharing(app);
      for (const k of order) await it[k].locator('input').check();
      let asked = '';
      app.once('dialog', (d) => ((asked = d.message()), d.accept()));
      await app.click('#stg-delete');
      await expect.poll(async () => (await chats(app)).length).toBe(0);
      expect(asked).toContain('Its files go too');
      expect(asked).not.toContain('files stay');
      await expect.poll(() => fileCount(app)).toBe(0);
      await expect(it.pg.locator('.storage-group', { hasText: 'Chat files (0' })).toHaveCount(1);
    });
    test(`the same for Move, ${name}`, async ({ app }) => {
      await app.addInitScript(() => {
        globalThis.__written = [];
        globalThis.__ocmPhoneFolder = {
          pick: async () => ({ uri: 'content://sdcard/tree/Backup', name: 'Backup' }),
          write: async ({ path }) => (globalThis.__written.push(path), { name: path.split('/').pop() }),
          remove: async () => ({}),
        };
      });
      await ready(app);
      const it = await sharing(app);
      for (const k of order) await it[k].locator('input').check();
      let asked = '';
      app.once('dialog', (d) => ((asked = d.message()), d.accept()));
      await app.click('#stg-move');
      await expect.poll(async () => (await chats(app)).length).toBe(0);
      expect(asked).toContain('Its files go too');
      expect(asked).not.toContain('files stay');
      await expect.poll(() => fileCount(app)).toBe(0);
      expect((await app.evaluate(() => globalThis.__written)).filter((p) => p.endsWith('/plan.txt'))).toHaveLength(1);
    });
  }
  test('only the chats that are not ticked are counted, for the chat and for the files', async ({ app }) => {
    const it = await sharing(app, [(a) => chat('c8', 'Third chat', { workspace: a.id })]);
    const says = async () => {
      let asked = '';
      app.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
      await app.click('#stg-delete');
      await expect.poll(() => asked).not.toBe('');
      return asked;
    };
    await it.second.locator('input').check();
    await it.owner.locator('input').check();
    expect(await says()).toContain('Its files stay: 1 other chat works in them');
    const files = it.pg.locator('.storage-group', { hasText: 'Chat files (1' });
    await files.locator('summary').click();
    await files.locator('.storage-row input').check();
    const both = await says();
    expect(both).toContain('1 other chat works in these files, and loses them');
    expect(both).not.toContain('files stay'); // they are ticked themselves
    await it.list.locator('.storage-row', { hasText: 'Third chat' }).locator('input').check();
    expect(await says()).not.toContain('loses them');
  });
  test('a chat that works in files that are not its own does not say that they go', async ({ app }) => {
    const it = await sharing(app, [() => chat('n8', 'Site chat', { workspace: 'ws-site' })]);
    for (const row of [it.second, it.list.locator('.storage-row', { hasText: 'Site chat' })]) {
      await expect(row).toContainText('the files it works in stay');
      await expect(row).not.toContainText('its files and their history');
    }
  });
  test('nor does the chat’s own Delete', async ({ app }) => {
    await seed(app, { conversations: [chat('n8', 'Site chat', { workspace: 'ws-site' })] });
    await ready(app);
    let asked = '';
    app.once('dialog', (d) => ((asked = d.message()), d.dismiss()));
    await app.click('#menu-btn');
    await app.locator('.conv-item', { hasText: 'Site chat' }).locator('.conv-more').click();
    await app.click('#cm-delete');
    await expect.poll(() => asked).toContain('The files it works in stay.');
  });

  test('a locked chat’s pictures in the history are named; a moved chat’s tasks too', async ({ app }) => {
    await app.addInitScript(() => {
      globalThis.__ocmPhoneFolder = { pick: async () => null };
      globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
    });
    await seed(app, { conversations: [chat('l1', 'Secret', { locked: true, lockName: 'Private' }), chat('s1', 'Tasks', { schedules: [{ id: 't', prompt: 'news', next: T + 9e8 }] })] });
    await page(app, 'storage');
    const list = app.locator('.set-page[data-page="storage"] .storage-group', { hasText: 'Chats (2)' });
    await list.locator('summary').click();
    const row = (t) => list.locator('.storage-row', { hasText: t }).locator('input');
    let asked = '';
    app.on('dialog', (d) => ((asked = d.message()), d.dismiss()));
    await row('Private').check();
    await app.click('#stg-delete');
    await expect.poll(() => asked).toContain('pictures in the Image Studio’s history go too');
    await row('Private').uncheck();
    await row('Tasks').check();
    await app.click('#stg-move');
    await expect.poll(() => asked).toContain('without its scheduled tasks');
  });

  test('deleting a vision or helper model says what stops working, as the model list does', async ({ app }) => {
    const [v, h] = [VISIONS[0], HELPERS[0]];
    await app.addInitScript((files) => {
      globalThis.__ocmModelStore = {
        list: async () => ({ models: files }),
        remove: async () => ({}),
        temp: async () => ({ bytes: 0, items: [] }),
        device: async () => ({}),
        addListener: async () => ({ remove() {} }),
        usage: async () => ({ total: 9e9, free: 9e9, webview: 0, codeCache: 0, linux: { installed: false }, areas: { models: files } }),
      };
    }, [v, h].map((m) => ({ name: fileName(m), bytes: m.size })));
    await ready(app);
    await page(app, 'storage');
    const pg = app.locator('.set-page[data-page="storage"]');
    let asked = '';
    app.on('dialog', (d) => ((asked = d.message()), d.dismiss()));
    for (const [m, says] of [[v, 'no longer read pictures'], [h, 'writes without it']]) {
      const row = pg.locator('.storage-row', { hasText: m.name }).first();
      await row.evaluate((x) => (x.closest('details').open = true));
      await row.locator('input').check();
      await app.click('#stg-delete');
      await expect.poll(() => asked).toContain(says);
      await row.locator('input').uncheck();
    }
  });
});

test('Delete all chats clears their notifications and unsent messages', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__cleared = [];
    const no = async () => ({});
    globalThis.__ocmKeepAlive = { start: no, update: no, stop: no, status: async () => ({ running: false }), requestPermission: async () => ({ granted: true }), notify: no, clear: async ({ id }) => void globalThis.__cleared.push(id), pendingActions: async () => ({ actions: [] }), addListener: async () => ({ remove() {} }) };
  });
  await seed(app, { conversations: [chat('c1', 'One'), chat('c2', 'Two')] });
  await page(app, 'data');
  app.on('dialog', (d) => d.accept());
  await app.click('#clear-all');
  await expect.poll(async () => (await chats(app)).length).toBe(0);
  expect(await app.evaluate(() => globalThis.__cleared)).toEqual(expect.arrayContaining(['c1', 'c2']));
});

test.describe('an endpoint', () => {
  test.use({ appSettings: { providers: [{ id: 'pvB', name: 'Beam', baseUrl: MOCK + '/v1', apiKey: 'k', enabled: true, models: 'glm' }], learnedLimits: { 'pvB:acme/model:free': 8000 } } });
  test('saved again, what its models once refused is tried again; learned limits have a readable name', async ({ app }) => {
    await app.evaluate(() => localStorage.setItem('ocm_unsupported_params', JSON.stringify({ 'pvB:glm': ['min_p'], 'pvC:x': ['top_k'] })));
    await ready(app);
    await page(app, 'account');
    await expect(app.locator('#learned-sum')).toContainText('acme/model:free 8K');
    await app.evaluate(() => document.getElementById('open-providers').click());
    await app.locator('#prov-list .mcp-item', { hasText: 'Beam' }).locator('button[aria-label="Edit"]').click();
    await app.click('#pv-save');
    expect(await app.evaluate(() => JSON.parse(localStorage.getItem('ocm_unsupported_params')))).toEqual({ 'pvC:x': ['top_k'] });
  });
});

test('a pasted address without a workspace in it is not kept as the workspace “https:”', async ({ app }) => {
  await page(app, 'account');
  const set = (v) =>
    app.evaluate((x) => {
      const i = document.getElementById('workspace-id');
      i.value = x;
      i.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
  await set('https://opencode.ai/workspace/wrk_01ABC/usage');
  await expect.poll(async () => (await kept(app)).workspaceId).toBe('wrk_01ABC');
  await set('https://opencode.ai/zen');
  await expect.poll(async () => (await kept(app)).workspaceId).toBe('');
  await set('https://opencode.ai/console/wrk_9/activity');
  await expect.poll(async () => (await kept(app)).workspaceId).toBe('wrk_9');
  await set('wrk_plain');
  await expect.poll(async () => (await kept(app)).workspaceId).toBe('wrk_plain');
});

test.describe('the daily token budget', () => {
  test.use({ appSettings: { prefs: { dailyBudgetM: 1 } } });
  test('raised after its warning, it warns again when that is passed too', async ({ app }) => {
    await app.evaluate(() => {
      const d = new Date();
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      localStorage.setItem('ocm.usageLog', JSON.stringify({ [day]: { 'glm-5.3': { in: 3e6, out: 10, cached: 0, reqs: 1, kinds: { chat: 1 } } } }));
    });
    await ready(app);
    await send(app, 'one');
    await expect(app.locator('#toast')).toContainText('token budget (1M)');
    await app.evaluate(() => {
      document.getElementById('open-usage').click();
      const b = document.getElementById('uh-budget');
      b.value = '2';
      b.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await closeSheets(app);
    await expect.poll(async () => (await kept(app)).prefs.dailyBudgetM).toBe(2);
    await send(app, 'two');
    await expect(app.locator('#toast')).toContainText('token budget (2M)');
  });
});

test('GitHub: Cancel, then Sign in at once shows a new code, and that one signs in', async ({ app }) => {
  await app.evaluate(() => {
    globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
    window.open = () => null;
  });
  await page(app, 'connect');
  await app.click('#gh-box > summary');
  await app.click('#gh-signin');
  await app.fill('#gh-client-id', 'Ov23test');
  await app.locator('#gh-client-id').dispatchEvent('change');
  await app.click('#gh-signin');
  await expect(app.locator('#gh-code-box')).toBeVisible();
  await app.click('#gh-code-cancel');
  await expect(app.locator('#gh-code-box')).toBeHidden();
  await app.click('#gh-signin');
  await expect(app.locator('#gh-code-box')).toBeVisible({ timeout: 900 }); // the first one's next look is a second away
  await expect(app.locator('#gh-status')).toContainText('Connected as @tester', { timeout: 10000 });
  await expect(app.locator('#gh-code-box')).toBeHidden();
});

test('GitHub: approved in the moment you cancel, it does not sign you in', async ({ app }) => {
  await app.evaluate(() => {
    globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
    window.open = () => null;
  });
  let held = null;
  let n = 0;
  await app.route('**/gh/login/oauth/access_token', (r) => (++n === 2 ? (held = r) : r.continue()));
  await page(app, 'connect');
  await app.click('#gh-box > summary');
  await app.click('#gh-signin');
  await app.fill('#gh-client-id', 'Ov23test');
  await app.locator('#gh-client-id').dispatchEvent('change');
  await app.click('#gh-signin');
  await expect.poll(() => !!held, { timeout: 8000 }).toBe(true); // GitHub is giving the token now
  await app.click('#gh-code-cancel');
  await held.continue();
  await app.waitForTimeout(1500);
  await expect(app.locator('#gh-sum')).toContainText('Not connected');
});

test('GitHub: cancelled while it is asked who you are, it does not sign you in either', async ({ app }) => {
  await app.evaluate(() => {
    globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
    window.open = () => null;
  });
  let held = null;
  await app.route('**/ghapi/user', (r) => (held = r));
  await page(app, 'connect');
  await app.click('#gh-box > summary');
  await app.click('#gh-signin');
  await app.fill('#gh-client-id', 'Ov23test');
  await app.locator('#gh-client-id').dispatchEvent('change');
  await app.click('#gh-signin');
  await expect.poll(() => !!held, { timeout: 10000 }).toBe(true); // the token is there, GitHub is asked whose it is
  await app.click('#gh-code-cancel');
  await held.continue();
  await app.waitForTimeout(1500);
  await expect(app.locator('#gh-sum')).toContainText('Not connected');
  expect((await kept(app))?.githubToken || '').toBe('');
});

test.describe('memories', () => {
  test.use({ appSettings: { memories: [{ id: 'm1', text: 'Keeps bees behind the mill', scope: 'roleplay', conv: 'c9', source: 'auto', createdAt: 1, updatedAt: T }] } });
  test('one noted in a roleplay, moved to an assistant, is sent there', async ({ app, request }) => {
    await app.evaluate(() => document.getElementById('open-memory').click());
    const row = app.locator('#mem-list .mem-item', { hasText: 'Keeps bees' });
    await row.getByRole('button', { name: 'Edit memory' }).click();
    await app.locator('#mem-list select').selectOption('general');
    await app.locator('#mem-list button', { hasText: 'Save' }).click();
    await closeSheets(app);
    await send(app, 'hello there');
    const reqs = await (await request.get(MOCK + '/__requests')).json();
    expect(JSON.stringify(reqs.filter((r) => r.messages).map((r) => r.messages))).toContain('Keeps bees behind the mill');
  });
});

test.describe('the living lorebook', () => {
  test.use({ appSettings: { prefs: { livingLore: true, livingEvery: 1, storyMemory: false } } });
  const NEW = JSON.stringify({ changes: [{ op: 'add', name: 'Daniel', keys: ['Daniel', 'the miller'], content: 'Daniel is the miller who lives by the river.' }] });
  test('“Update now” while one runs says so; switched off meanwhile, nothing is written', async ({ app }) => {
    let held = null;
    await helper(app, LIVING, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'Who lives here?');
    await expect.poll(() => !!held).toBe(true);
    await openChatSheet(app, 'living-box');
    await app.click('#living-update');
    await expect(app.locator('#toast')).toContainText('being updated already');
    await app.locator('#living-on').uncheck();
    await held.fulfill(sse(NEW));
    await app.waitForTimeout(1500);
    expect(((await kept(app)).lorebooks || []).filter((b) => b.chatId)).toEqual([]);
    // on, it is written as always (the same answer)
    await app.locator('#living-on').check();
    held = null;
    await app.click('#living-update');
    await expect.poll(() => !!held).toBe(true);
    await held.fulfill(sse(NEW));
    await expect.poll(async () => JSON.stringify(((await kept(app)).lorebooks || []).filter((b) => b.chatId))).toContain('Daniel');
  });
});

test.describe('the scene sheet', () => {
  test.use({ appSettings: { prefs: { tracker: true, storyMemory: false } } });
  test('“Update now” while one runs says so; switched off meanwhile, nothing is written', async ({ app }) => {
    let held = null;
    await helper(app, TRACKER, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(() => !!held).toBe(true);
    await openChatSheet(app, 'tracker-box');
    await app.click('#tracker-update');
    await expect(app.locator('#toast')).toContainText('being updated already');
    await app.locator('#tracker-on').uncheck();
    await held.fulfill(sse('Location: the old mill'));
    await app.waitForTimeout(1200);
    expect((await chats(app))[0].tracker?.text || '').toBe('');
  });
});

test.describe('the story goal', () => {
  test.use({ appSettings: { prefs: { storyMemory: false } } });
  test('cleared or changed while its steps are planned: no steps for a goal that is gone, no raw error', async ({ app }) => {
    let held = null;
    await helper(app, GOAL, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await openChatSheet(app, 'goal-box');
    const goal = async (t) => {
      await app.fill('#goal-text', t);
      await app.locator('#goal-text').dispatchEvent('change');
    };
    await goal('Find the miller');
    await app.click('#goal-plan');
    await expect.poll(() => !!held).toBe(true);
    await goal('');
    await held.fulfill(sse('1. Ask at the mill\n2. Follow the river'));
    await expect(app.locator('#toast')).toContainText('the goal is another one now');
    held = null;
    await goal('Find the miller');
    await app.click('#goal-plan');
    await expect.poll(() => !!held).toBe(true);
    await goal('Leave the valley');
    await held.fulfill(sse('1. Ask at the mill\n2. Follow the river'));
    await expect(app.locator('#goal-plan')).toBeEnabled();
    await expect.poll(async () => (await chats(app))[0].quest).toEqual({ goal: 'Leave the valley', steps: [] });
  });
  test('steps you wrote yourself while they are planned are kept', async ({ app }) => {
    let held = null;
    await helper(app, GOAL, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await openChatSheet(app, 'goal-box');
    await app.fill('#goal-text', 'Find the miller');
    await app.locator('#goal-text').dispatchEvent('change');
    await app.click('#goal-plan');
    await expect.poll(() => !!held).toBe(true);
    await app.evaluate(() => (document.getElementById('goal-steps-text').closest('details').open = true));
    await app.fill('#goal-steps-text', 'My own step');
    await app.locator('#goal-steps-text').blur();
    await held.fulfill(sse('1. Ask at the mill\n2. Follow the river'));
    await expect(app.locator('#goal-plan')).toBeEnabled();
    await expect(app.locator('#toast')).toContainText('your own steps are kept');
    await expect(app.locator('#goal-steps-text')).toHaveValue('My own step');
    await expect.poll(async () => (await chats(app))[0].quest).toEqual({ goal: 'Find the miller', steps: [{ text: 'My own step' }] });
  });
});

test('more than 30 transcripts: all of them can be reached', async ({ app }) => {
  await seed(app, { kv: Array.from({ length: 34 }, (_, i) => [{ id: 't' + i, name: `Talk ${i}`, at: T - i * 1000, seconds: 5, pieces: [{ start: 0, end: 5, text: 'words' }] }, 'asr:t' + i]) });
  await app.evaluate(() => document.getElementById('open-transcribe').click());
  const rows = app.locator('#asr-hist .asr-hist-item');
  await expect(rows).toHaveCount(30);
  await app.locator('#asr-hist button', { hasText: 'Show all 34' }).click();
  await expect(rows).toHaveCount(34);
  app.on('dialog', (d) => d.accept());
  await rows.last().locator('button[title="Delete this transcript"]').click();
  await expect(rows).toHaveCount(33);
});

test('update check: a release that names no build, and a request that hangs, are “could not check”', async ({ app }) => {
  test.setTimeout(60000);
  let hang = false;
  await app.route('https://api.github.com/**', (r) => (hang ? undefined : r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ body: 'A release text', assets: [] }) })));
  await page(app);
  const check = () => app.evaluate(() => document.getElementById('update-check').click());
  await check();
  await expect(app.locator('#update-status')).toContainText('Could not check: the release does not say which build it is');
  hang = true;
  await check();
  await expect(app.locator('#update-status')).toHaveText('Checking…');
  await expect(app.locator('#update-status')).toContainText('Could not check', { timeout: 25000 });
});

test('“My photo…” without a photo picked keeps the background you had', async ({ app }) => {
  await page(app, 'look');
  const was = await app.locator('#pref-bg').inputValue();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.selectOption('#pref-bg', 'image')]);
  await expect(app.locator('#pref-bg')).toHaveValue(was);
  expect((await kept(app))?.prefs?.chatBg || was).toBe(was);
  await chooser.setFiles(card);
  await expect(app.locator('#pref-bg')).toHaveValue('image');
  await expect.poll(async () => (await kept(app)).prefs.chatBg).toBe('image');
  await expect(app.locator('#bg-photo-row')).toBeVisible();
});

test('a photo for the roleplay background alone', async ({ app }) => {
  await page(app, 'look');
  const was = await app.locator('#pref-bg').inputValue();
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.selectOption('#pref-bg-rp', 'image')]);
  await chooser.setFiles(card);
  await expect(app.locator('#pref-bg-rp')).toHaveValue('image');
  await expect(app.locator('#pref-bg')).toHaveValue(was);
});

test('the inspector: after another tab, the button says what it does', async ({ app }) => {
  await send(app, 'hello');
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-inspect');
  const b = app.locator('#insp-expand');
  await b.click();
  await expect(b).toHaveText('Collapse all');
  await app.locator('#insp-tabs [data-insp]:not(.active)').first().click();
  await expect(b).toHaveText('Expand all');
});

test('a fork of a temporary chat says that the copy is saved', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await send(app, 'just for now');
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect(app.locator('#toast')).toContainText('the copy is saved');
  await expect.poll(async () => (await chats(app)).length).toBe(1);
});

test('Send tapped twice at once sends once, and does not stop the reply', async ({ app }) => {
  await app.fill('#input', 'SLOWCODE please');
  await app.evaluate(async () => {
    const b = document.getElementById('send-btn');
    b.click();
    for (let i = 0; i < 100 && !document.body.classList.contains('streaming'); i++) await new Promise((r) => setTimeout(r, 5));
    b.click();
  });
  await app.waitForTimeout(400);
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await app.click('#send-btn'); // a moment later it is Stop
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
});

test('Stop works when the phone’s clock was set back since Send', async ({ app }) => {
  await app.fill('#input', 'SLOWCODE please');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() - 3600e3;
  });
  await app.waitForTimeout(400);
  await app.click('#send-btn');
  await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 1500 });
  await expect(app.locator('.msg.user')).toHaveCount(1);
});

test('deleting a skill that came with the app says that it cannot be got back', async ({ app }) => {
  await app.evaluate(() => document.getElementById('open-askills').click());
  const item = app.locator('#askill-list .skill-item').first();
  await item.locator('summary').first().click();
  let asked = '';
  app.on('dialog', (d) => ((asked = d.message()), d.dismiss()));
  await item.getByRole('button', { name: 'Delete', exact: true }).click();
  expect(asked).toContain('came with the app');
  expect(asked).toContain('Put away');
});
