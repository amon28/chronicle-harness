import { test, expect, send } from './helpers.js';

// Decision 650 (the audit of every feature): tools, files, Git and schedules. Each of these failed before it.
const T = Date.now();
const chat = (id, title, more = {}) => ({ id, title, createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hello', at: T }, { role: 'assistant', content: 'Hi.', personaId: 'general', model: 'glm-5.3', at: T }], ...more });
const seed = async (app, ...convs) => {
  await app.evaluate((list) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      for (const c of list) tx.objectStore('conversations').put(c);
      tx.oncomplete = res;
    };
  }), convs);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const stored = (app, id) => app.evaluate((id) => new Promise((res) => {
  const g = globalThis.__ocmChatReq(id);
  g.onsuccess = () => res(g.result);
}), id);
const open = async (app, title) => {
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item', { hasText: title }).locator('.conv-title').click();
  await expect(app.locator('#messages > .msg').first()).toBeVisible();
};
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const calls = (list) => `DOCALLS ${JSON.stringify(list)}`;
const fakePhone = () => {
  const disks = { 'content://one': {}, 'content://two': {} };
  globalThis.__disks = disks;
  const b64 = (u8) => btoa(String.fromCharCode(...u8));
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://one', name: 'One' }),
    list: async ({ uri }) => ({ entries: Object.entries(disks[uri]).map(([path, d]) => ({ path, isDir: false, size: d.length })) }),
    read: async ({ uri, path }) => ({ base64: b64(disks[uri][path]) }),
    write: async ({ uri, path, base64 }) => ((disks[uri][path] = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))), { existed: false }),
    remove: async ({ uri, path }) => (delete disks[uri][path], {}),
    exists: async ({ uri, path }) => ({ exists: !!disks[uri]?.[path], isDir: false, size: 0 }),
  };
};
const one = { uri: 'content://one', name: 'One' };
const two = { uri: 'content://two', name: 'Two' };
const due = (id, path) => [{ id, prompt: calls([['phone_write', { path, content: 'made by a task' }]]), next: T - 1000, created: T }];

test.use({ appSettings: { prefs: { tools: true, toolPhone: true } } });

test('“Auto-accept from now on in this chat” is set for the chat whose changes are shown, not for the one on screen', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await seed(app, chat('a8', 'Alpha chat', { phoneFolder: one }), chat('b8', 'Beta chat', { phoneFolder: two, schedules: due('st_b', 'b.txt') }));
  await open(app, 'Alpha chat');
  await expect(app.locator('#review-sheet')).toHaveClass(/open/, { timeout: 30000 }); // Beta's scheduled task, in the background
  await expect(app.locator('#review-intro')).toContainText('Two');
  await app.locator('#review-auto').evaluate((x) => (x.checked = true));
  await app.click('#review-apply');
  await expect.poll(async () => (await stored(app, 'b8')).agentMode, { timeout: 5000 }).toBe('auto');
  expect((await stored(app, 'a8')).agentMode).toBeUndefined();
});

test('two chats with phone changes to review at once: the first one’s are still offered, not dropped', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await seed(app, chat('a8', 'Alpha chat', { phoneFolder: one, schedules: due('st_a', 'a.txt') }), chat('b8', 'Beta chat', { phoneFolder: two, schedules: due('st_b', 'b.txt') }), chat('c8', 'Gamma chat'));
  await open(app, 'Gamma chat');
  await expect(app.locator('#review-sheet')).toHaveClass(/open/, { timeout: 30000 });
  await expect.poll(async () => (await stored(app, 'a8')).messages.length + (await stored(app, 'b8')).messages.length, { timeout: 20000 }).toBe(8);
  await app.waitForTimeout(1500);
  // accept whatever is offered, as often as something is
  for (let i = 0; i < 4; i++) {
    if (await app.locator('#review-sheet.open').count()) await app.click('#review-apply');
    await app.waitForTimeout(500);
  }
  expect(await app.evaluate(() => [Object.keys(globalThis.__disks['content://one']), Object.keys(globalThis.__disks['content://two'])])).toEqual([['a.txt'], ['b.txt']]);
});

test('⏰ in a temporary chat lists its scheduled task, so it can be stopped', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await expect(app.locator('#temp-bar')).toBeVisible();
  await send(app, calls([['schedule_task', { prompt: 'look again', in_minutes: 60, every_minutes: 60 }]]));
  await expect(app.locator('#sched-btn')).toHaveText('⏰ 1');
  await app.click('#sched-btn');
  await expect(app.locator('#sched-list')).toContainText('look again', { timeout: 3000 });
});

test('↩ Undo takes back what the reply changed, not a file another chat wrote in the same workspace meanwhile', async ({ app }) => {
  await seed(app, chat('a8', 'Alpha chat'), chat('b8', 'Beta chat', { workspace: 'a8' }));
  await open(app, 'Alpha chat');
  await app.fill('#input', 'SLOWTOOL write me a file');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await open(app, 'Beta chat');
  await send(app, calls([['write_file', { path: 'beta.txt', content: 'by Beta' }]]));
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  await open(app, 'Alpha chat');
  await idle(app);
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible(); // its own, not the other chat's too
  await expect(app.locator('#files-btn')).toHaveText('📁 2');
  app.once('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' }).click();
  await expect(app.locator('#toast')).toContainText('Undone');
  await expect(app.locator('#files-btn')).toHaveText('📁 1', { timeout: 3000 }); // beta.txt is still there
});

test('Stop: phone changes the reply had already made are offered, or you are told they were dropped', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await seed(app, chat('a8', 'Alpha chat', { phoneFolder: one }));
  await open(app, 'Alpha chat');
  await app.fill('#input', calls([['phone_write', { path: 'a.txt', content: 'x' }], ['ask_user', { question: 'Go on?', options: ['Yes', 'No'] }]]));
  await app.click('#send-btn');
  await expect(app.locator('#ask-question')).toContainText('Go on?');
  await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
  await app.evaluate(() => document.querySelector('#stop-btn, #send-btn.stop, #send-btn')?.click());
  await idle(app);
  await app.waitForTimeout(1000);
  const offered = await app.locator('#review-sheet.open').count();
  const said = await app.locator('.msg.assistant').last().innerText();
  expect(offered > 0 || /not saved|were not|dropped/i.test(said), said).toBe(true);
});

test('↩ Undo that could not put a phone file back says so, and can be tried again', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await seed(app, chat('a8', 'Alpha chat', { phoneFolder: one, agentMode: 'auto' }));
  await app.evaluate(() => (globalThis.__disks['content://one']['a.txt'] = new TextEncoder().encode('hello')));
  await open(app, 'Alpha chat');
  await send(app, calls([['phone_write', { path: 'a.txt', content: 'changed' }]]));
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  await app.evaluate(() => (globalThis.__ocmPhoneFolder.write = async () => { throw new Error('the folder is not available'); }));
  app.once('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' }).click();
  await expect(app.locator('#toast')).toHaveClass(/show/);
  await app.waitForTimeout(500);
  expect(await app.evaluate(() => new TextDecoder().decode(globalThis.__disks['content://one']['a.txt']))).toBe('changed');
  await expect(app.locator('#toast')).not.toContainText('back as before', { timeout: 1000 });
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo' })).toBeVisible();
});

test('📥 Bring files in asks before it replaces a file of this chat', async ({ app }) => {
  await app.addInitScript(fakePhone);
  await seed(app, chat('a8', 'Alpha chat', { phoneFolder: one }));
  await app.evaluate(() => (globalThis.__disks['content://one']['notes.txt'] = new TextEncoder().encode('old text from the phone')));
  await open(app, 'Alpha chat');
  await send(app, calls([['write_file', { path: 'notes.txt', content: 'two hours of work' }]]));
  let asked = false;
  app.on('dialog', (d) => ((asked = true), d.dismiss()));
  await app.click('#files-btn');
  await app.click('#phone-more');
  await app.click('#phone-in');
  await app.waitForTimeout(1500);
  if (await app.locator('#choose-sheet.open').count()) asked = true;
  expect(asked).toBe(true);
});

test.describe('Files › Git', () => {
  test.use({ appSettings: { githubToken: 'gho_mocktoken1234567890', githubUser: { login: 'tester' }, prefs: { tools: true } } });

  const files = async (app, title, path) => {
    await open(app, title);
    await send(app, calls([['write_file', { path, content: 'x' }]]));
    await app.click('#files-btn');
    if (!(await app.locator('#git-box[open]').count())) await app.click('#git-box > summary');
  };
  test('another chat’s history is not left in the Git section', async ({ app }) => {
    await seed(app, chat('a8', 'Alpha chat'), chat('b8', 'Beta chat'));
    await files(app, 'Alpha chat', 'a.txt');
    await expect(app.locator('#git-sum')).toHaveText('· off');
    await app.check('#git-auto');
    await expect(app.locator('#git-log .git-row')).toHaveCount(1);
    await app.click('#files-sheet [data-close]');
    await files(app, 'Beta chat', 'b.txt'); // Beta has no history
    await expect(app.locator('#git-log .git-row')).toHaveCount(0, { timeout: 3000 });
    await expect(app.locator('#git-auto')).not.toBeChecked();
  });

  test('another chat’s repository address is not left in the field: Push would send this chat’s files there', async ({ app }) => {
    const asked = [];
    // answered here in the test: nothing leaves the machine
    await app.context().route(/git\.example/, (r) => (asked.push(r.request().url()), r.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '' })));
    await seed(app, chat('a8', 'Alpha chat'), chat('b8', 'Beta chat'));
    await files(app, 'Alpha chat', 'a.txt');
    await app.fill('#git-remote', 'https://git.example/alex/alpha.git');
    await app.click('#files-sheet [data-close]');
    await files(app, 'Beta chat', 'b.txt');
    app.on('dialog', (d) => d.accept('Changes'));
    await app.click('#git-commit');
    await app.click('#text-ok');
    await expect(app.locator('#git-status')).toContainText('Committed');
    await app.click('#git-push');
    await expect(app.locator('#git-status')).toContainText('✗', { timeout: 15000 });
    expect(asked).toEqual([]);
  });

  test('the GitHub sign-in is sent to GitHub only, not to any server a repository address names', async ({ app }) => {
    const sent = [];
    // answered here in the test: nothing leaves the machine
    await app.context().route(/git\.example/, (r) => {
      sent.push({ url: r.request().url(), auth: r.request().headers().authorization || '' });
      return r.fulfill({ status: 401, headers: { 'www-authenticate': 'Basic realm="x"', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, body: '' });
    });
    await seed(app, chat('a8', 'Alpha chat', { workspace: '' }));
    await open(app, 'Alpha chat');
    await app.click('#chat-more-btn');
    await app.click('#cm-more');
    await app.click('#cm-workspace');
    await app.click('#git-box > summary');
    await app.fill('#git-remote', 'https://git.example/mara/tool.git');
    await app.click('#git-clone');
    await expect(app.locator('#git-status')).toContainText('✗', { timeout: 15000 });
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.filter((x) => x.auth).map((x) => atob(x.auth.replace(/^Basic /, '')))).toEqual([]);
  });
});
