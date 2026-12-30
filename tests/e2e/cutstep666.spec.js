import { test, expect, MOCK } from './helpers.js';

// Decision 666: the app closed in the middle of a step. What ended is kept and told, what ran is "not known", and the
// same call is not simply done again. And the phone is kept awake for work, not for a chat that waits.
const fakes = () => {
  if (window !== window.top) return; // the mods' frame has no storage
  globalThis.__ran = JSON.parse(sessionStorage.getItem('ran') || '[]');
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true, distro: 'debian' }),
    install: async () => {},
    uninstall: async () => {},
    kill: async () => {},
    addListener: async () => ({ remove() {} }),
    exec: async ({ cmd }) => {
      const what = /git push|make all/.exec(cmd)?.[0];
      if (!what) return { output: '', exit: 0 };
      globalThis.__ran.push(what);
      sessionStorage.setItem('ran', JSON.stringify(globalThis.__ran));
      if (what === 'make all' && !sessionStorage.getItem('fast')) return new Promise(() => {}); // never ends: the app is closed in it
      return { output: `${what} went well\n`, exit: 0 };
    },
  };
  globalThis.__awake = [];
  globalThis.__ocmAwakeEnd = 50;
  globalThis.__ocmAwakeBeat = 300;
  globalThis.__ocmKeepAlive = {
    start: async () => ({ started: true }),
    update: async () => ({ updated: true }),
    stop: async () => {},
    awake: async (o) => (globalThis.__awake.push(o.on), { held: o.on }),
    status: async () => ({ running: true, notifications: true, batteryFree: true }),
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async () => ({ remove() {} }),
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
const ran = (app) => app.evaluate(() => globalThis.__ran);
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
const lastAsked = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages;
test.use({ appSettings: { prefs: { tools: true, toolShell: true, agentMode: 'auto' } } });

const closeInStep = async (app, calls) => {
  await start(app);
  await say(app, `DOCALLS ${JSON.stringify(calls)}`);
  await expect.poll(() => ran(app), { timeout: 20000 }).toContain('make all');
  await app.waitForTimeout(700); // the save of the periodic kind comes after 8 s: this one is the step's own
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item').first().click();
};

test('closed in a step: Resume keeps the push that went through, and says what is not known', async ({ app, request }) => {
  await closeInStep(app, [['shell', { command: 'git push' }], ['shell', { command: 'make all' }], ['write_file', { path: 'later.txt', content: 'x' }]]);
  const last = app.locator('.msg.assistant').last();
  await expect(last.locator('.msg-cut')).toContainText('Not known whether this was done');
  await expect(last.locator('.msg-cut')).toContainText('make all');
  await expect(last.locator('.msg-cut')).not.toContainText('git push');
  await expect(last.locator('.tool-group > summary')).toContainText('2 not finished');
  if (process.env.SHOT) await app.screenshot({ path: process.env.SHOT });
  await last.locator('.msg-cut button', { hasText: 'Resume' }).click();
  await idle(app);
  const results = (await lastAsked(request)).filter((m) => m.role === 'tool').map((m) => m.content);
  expect(results).toHaveLength(3);
  expect(results[0]).toContain('git push went well');
  expect(results[1]).toContain('Outcome unknown');
  expect(results[2]).toContain('Not run');
  expect(await ran(app)).toEqual(['git push', 'make all']); // nothing was done twice
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
});

test('the same call right after Resume waits for a look; asked for again it runs', async ({ app, request }) => {
  await closeInStep(app, [['shell', { command: 'make all' }]]);
  await app.evaluate(() => sessionStorage.setItem('fast', '1'));
  let n = 0;
  await app.route('**/chat/completions', async (route) => {
    const again = ++n <= 2;
    const delta = again ? { tool_calls: [{ index: 0, id: 'again' + n, type: 'function', function: { name: 'shell', arguments: '{"command": "make all"}' } }] } : { content: 'Built.' };
    const body = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: again ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n';
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body });
  });
  await app.locator('.msg.assistant').last().locator('.msg-cut button', { hasText: 'Resume' }).click();
  await expect(app.locator('.msg.assistant').last()).toContainText('Built.', { timeout: 20000 });
  expect(await ran(app)).toEqual(['make all', 'make all']); // before the app was closed, and the second time it was asked for
  await app.locator('.tool-group > summary').last().click(); // the cards are built when the box is opened
  await app.locator('.tool-card.error > summary').last().click();
  await expect(app.locator('.msg.assistant').last()).toContainText('look first whether it was done');
});

test('the phone is kept awake while a reply works, not while it waits for you or when it is over', async ({ app }) => {
  await start(app);
  await say(app, `DOCALLS ${JSON.stringify([['ask_user', { question: 'Red or blue?', options: ['Red', 'Blue'] }]])}`);
  await expect(app.locator('#ask-sheet')).toBeVisible({ timeout: 20000 });
  const now = () => app.evaluate(() => globalThis.__awake.at(-1));
  await expect.poll(now).toBe(false);
  expect(await app.evaluate(() => globalThis.__awake[0])).toBe(true);
  await app.evaluate(() => (globalThis.__awake = []));
  await app.click('#ask-options .menu-item:has-text("Red")');
  await idle(app);
  await expect.poll(now).toBe(false);
  expect(await app.evaluate(() => globalThis.__awake)).toContain(true);
});

test('it is said again and again while the work goes on, and not at all with the switch off', async ({ app }) => {
  await start(app);
  await say(app, 'STEPSTHENSLOW please');
  await expect.poll(() => app.evaluate(() => globalThis.__awake.filter(Boolean).length), { timeout: 20000 }).toBeGreaterThan(2);
  await idle(app);
  await expect.poll(() => app.evaluate(() => globalThis.__awake.at(-1))).toBe(false);
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.click('.set-item[data-page="notify"]');
  await expect(app.locator('#pref-keep-awake')).toBeChecked();
  await app.locator('label:has(#pref-keep-awake)').click({ position: { x: 5, y: 5 } });
  await app.click('#save-settings');
  await app.evaluate(() => (globalThis.__awake = []));
  await say(app, 'hello');
  await app.waitForTimeout(300);
  await idle(app);
  expect(await app.evaluate(() => globalThis.__awake)).toEqual([]);
});
