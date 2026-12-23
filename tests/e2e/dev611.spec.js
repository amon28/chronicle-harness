import { test, expect, MOCK } from './helpers.js';

// Decision 611: scheduled tasks you can edit and pause, watches, /review with cards, comments on lines, a pull when both
// sides have commits, failed jobs run again, and a reply the closed app cut off.
const T = Date.now();
const CHAT = (more = {}) => ({ id: 'd611', title: 'Alex’s project', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'Hi.', personaId: 'general', model: 'glm-5.3', at: T }], ...more });
const seed = async (app, conv) => {
  await app.evaluate((c) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put(c);
      tx.oncomplete = res;
    };
  }), conv);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const open = async (app, title = 'Alex’s project') => {
  await app.click('#menu-btn');
  await app.click(`.conv-title:has-text("${title}")`);
  await expect(app.locator('#messages > .msg').first()).toBeVisible();
};
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const say = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const chats = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);

test('a scheduled task is edited in its place, paused and resumed', async ({ app }) => {
  await seed(app, CHAT({ schedules: [{ id: 'st_a', prompt: 'read the news', next: T + 3600000, every: 60, created: T }] }));
  await open(app);
  await app.click('#sched-btn');
  const row = app.locator('#sched-list .sched-row').first();
  await row.locator('.sched-edit').click();
  await app.fill('.sched-f-prompt', 'read the weather');
  await app.fill('.sched-f-every', '2');
  await app.click('.sched-f-save');
  await expect(row).toContainText('read the weather');
  await expect(row).toContainText('every 2 h');
  await row.locator('.sched-pause').click();
  await expect(app.locator('#sched-list .sched-row.paused')).toHaveCount(1);
  await expect(app.locator('#sched-btn')).toContainText('paused');
  await app.locator('.sched-pause').click();
  await expect(app.locator('#sched-list .sched-row.paused')).toHaveCount(0);
});

test.describe('with tools', () => {
  test.use({ appSettings: { prefs: { tools: true } } });

  test('a watched file: the model runs only when it is different, and is told what changed', async ({ app, request }) => {
    await seed(app, CHAT());
    await open(app);
    await say(app, `DOCALLS ${JSON.stringify([['write_file', { path: 'list.txt', content: 'milk\n' }], ['schedule_task', { action: 'add', prompt: 'say what is new on my list', every_minutes: 60, watch: { file: 'list.txt' } }]])}`);
    await idle(app);
    await app.click('#sched-btn');
    const before = (await chats(request)).length;
    await app.click('#sched-list button:has-text("Run now")');
    await expect(app.locator('#sched-list .sched-history')).toContainText('no change', { timeout: 15000 });
    expect((await chats(request)).length).toBe(before); // looked at, no model asked
    await app.click('#sched-sheet [data-close]');
    await say(app, `DOCALLS ${JSON.stringify([['write_file', { path: 'list.txt', content: 'milk\nbread\n' }]])}`);
    await idle(app);
    await app.click('#sched-btn');
    await app.click('#sched-list button:has-text("Run now")');
    await expect.poll(async () => JSON.stringify((await chats(request)).at(-1).messages), { timeout: 15000 }).toContain('bread');
    expect(JSON.stringify((await chats(request)).at(-1).messages)).toContain('what-changed');
  });

  test('/review: findings as cards, REVIEW.md read, Fix puts the request in the chat', async ({ app, request }) => {
    await seed(app, CHAT());
    await open(app);
    await say(app, `DOCALLS ${JSON.stringify([['write_file', { path: 'app.js', content: 'while (true) {}\n' }], ['write_file', { path: 'REVIEW.md', content: 'Loops need a limit\n' }]])}`);
    await idle(app);
    await app.fill('#input', '/review');
    await expect(app.locator('#slash-menu .slash-item', { hasText: '/review' })).toHaveCount(1); // not the old snippet as well
    await app.click('#send-btn');
    const cards = app.locator('.msg.assistant').last().locator('.finding');
    await expect(cards).toHaveCount(2, { timeout: 20000 });
    await expect(app.locator('.findings-sum')).toHaveText('Loops need a limit');
    await expect(cards.first()).toHaveClass(/high/);
    await expect(cards.first()).toContainText('It never ends');
    await expect(cards.nth(1).locator('.finding-at')).toHaveCount(0); // a file that is not there is no place
    const n = (await chats(request)).length;
    await cards.first().locator('.finding-go').click();
    await expect(app.locator('.msg.user').last()).toContainText('Please fix this from the review');
    await expect.poll(async () => (await chats(request)).length).toBeGreaterThan(n);
    await idle(app);
    // code after it: the snippet, as before
    await say(app, '/review const a = 1;');
    await expect(app.locator('.msg.user').last()).toContainText('Review this code for bugs');
  });

  test('comments on lines of what changed go out together', async ({ app }) => {
    await seed(app, CHAT());
    await open(app);
    await say(app, `DOCALLS ${JSON.stringify([['write_file', { path: 'app.js', content: 'one\ntwo\nthree\n' }]])}`);
    await idle(app);
    const card = app.locator('.msg.assistant').last().locator('.changes-card');
    await card.locator('> summary').click();
    await card.locator('.ch-file > summary').click();
    for (const [line, note] of [['two', 'why two?'], ['three', 'drop this']]) {
      await card.locator('.tool-diff .d-add', { hasText: line }).click();
      await app.fill('#text-input', note);
      await app.click('#text-ok');
    }
    await expect(card.locator('.line-note')).toHaveCount(2);
    await card.locator('.notes-send').click();
    const sent = app.locator('.msg.user').last();
    await expect(sent).toContainText('My comments on your changes');
    await expect(sent).toContainText('line 2');
    await expect(sent).toContainText('drop this');
    await expect(app.locator('.line-note')).toHaveCount(0);
  });

  test('a reply cut off by a closed app is offered on the next start, one tap goes on', async ({ app }) => {
    await app.addInitScript(() => (globalThis.__ocmCutMs = 300));
    const cut = CHAT();
    cut.messages[1] = { role: 'assistant', content: 'Half of the ans', personaId: 'general', model: 'glm-5.3', at: T, streaming: true };
    await seed(app, cut);
    await expect(app.locator('#cut-offer')).toContainText('Alex’s project', { timeout: 15000 });
    await app.click('#cut-offer .primary-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText('and here is the rest of it', { timeout: 15000 });
    await expect(app.locator('#cut-offer')).toHaveCount(0);
  });
});

test.describe('the switch', () => {
  test.use({ appSettings: { prefs: { continueCut: true } } });
  test('goes on by itself, once', async ({ app }) => {
    await app.addInitScript(() => (globalThis.__ocmCutMs = 300));
    const cut = CHAT();
    cut.messages[1] = { role: 'assistant', content: 'Half of the ans', personaId: 'general', model: 'glm-5.3', at: T, streaming: true };
    await seed(app, cut);
    await expect.poll(() => app.evaluate(() => new Promise((res) => {
      const g = globalThis.__ocmChatReq('d611');
      g.onsuccess = () => res(g.result.messages.at(-1).content);
    })), { timeout: 15000 }).toContain('and here is the rest of it');
  });
});

test.describe('the CI card', () => {
  test.use({ appSettings: { githubToken: 'gho_mocktoken1234567890', githubUser: { login: 'tester' }, prefs: { tools: true, toolShell: true } } });
  test('git push -q is followed too, and the failed jobs run again when you tap it', async ({ app, request }) => {
    const run = (status, conclusion, run_attempt = 1) => ({ id: 9, name: 'CI', head_sha: 'def5678aabbcc', head_branch: 'main', status, conclusion, run_attempt, html_url: 'https://github.com/tester/demo/actions/runs/9', created_at: new Date().toISOString() });
    await request.post(MOCK + '/__ci', { data: { runs: [run('completed', 'failure')], jobs: [], log: '' } });
    await app.addInitScript(() => {
      globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
      globalThis.__ocmCiMs = 300;
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true }),
        addListener: async () => ({ remove() {} }),
        kill: async () => {},
        exec: async ({ cmd }) => ({ output: /refs\/remotes/.test(cmd) ? 'To https://github.com/tester/demo.git\n   def5678..def5678  main -> main\n' : '', exit: 0 }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await say(app, `DOCALLS ${JSON.stringify([['shell', { command: 'git push -q' }]])}`);
    await expect(app.locator('#ci-btn')).toHaveText('❌ CI failed', { timeout: 20000 });
    await app.click('#ci-btn');
    await app.click('.ci-rerun');
    await expect(app.locator('#ci-list')).toContainText('Running…'); // GitHub still shows the old result: not read as the new one
    await request.post(MOCK + '/__ci', { data: { runs: [run('completed', 'success', 2)] } });
    await expect(app.locator('#ci-btn')).toHaveText('✅ CI passed', { timeout: 10000 });
  });
});
