import { test, expect } from './helpers.js';
import { FakeCC, idle, last, reopen, type } from './ccfake.js';

// After an app start a Claude Code that was there at the last look is started at once; what is installed and signed in
// is read later (speed switch cc-fast-start). A stand-in Linux writes down the order of the app's commands.
let port = 21960;
let cc;
test.beforeEach(async () => {
  cc = new FakeCC(port++);
  await cc.start();
});
test.afterEach(() => cc.stop());

const READY = { installed: true, auth: 'yes', claude: '2.1.325', at: 1 };
const linux = ({ port, ready, off, start, status, slow = 0 }) => {
  if (window !== top) return; // the app's sandboxed frames have no storage
  if (!sessionStorage.getItem('seeded')) {
    sessionStorage.setItem('seeded', '1');
    if (ready) localStorage.setItem('ocm.cache.ccReady', JSON.stringify(ready));
    if (off) localStorage.setItem('speed:cc-fast-start', '0');
  }
  globalThis.__ocmCcLateMs = 300;
  const L = (globalThis.__linux = { cmds: [], start: start || `@@PORT ${port}`, status: status ?? '@@NODE v22.11.0\n@@CLAUDE 2.1.330 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END' });
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const what = /^# ocm-claude (\S+)/.exec(cmd)?.[1];
      if (what) L.cmds.push(what);
      if (what === 'status' && slow) await new Promise((r) => setTimeout(r, slow));
      return { output: (what === 'status' || what === 'start' ? L[what] : what === 'install' ? '@@STARTED' : what === 'poll' ? '@@LOG\n\n@@STATE\nrunning' : '') + '\n', exit: 0 };
    },
  };
};
const go = async (app, o = {}) => {
  await app.addInitScript(linux, { port: cc.port, ready: READY, ...o });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const cmds = (app) => app.evaluate(() => globalThis.__linux.cmds.filter((c) => c === 'status' || c === 'start'));
const ready = (app) => app.evaluate(() => JSON.parse(localStorage.getItem('ocm.cache.ccReady')));
const MODEL = { ccPick: 'default' }; // new chats are on Claude Code, as picked in an earlier run
test.use({ appSettings: MODEL });

test('the first message starts Claude Code at once; the status is read once, after the reply', async ({ app }) => {
  await go(app);
  let release;
  cc.onPrompt = async (sid) => {
    await new Promise((r) => (release = r));
    cc.say(sid, 'Hello.');
  };
  await type(app, 'hi');
  await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(1);
  await app.waitForTimeout(1200); // several looks: a reply is being written, so nothing is read
  expect(await cmds(app)).toEqual(['start']);
  release();
  await idle(app);
  await expect(last(app)).toContainText('Hello.');
  await expect.poll(() => cmds(app)).toEqual(['start', 'status']);
  await expect.poll(async () => (await ready(app)).claude).toBe('2.1.330'); // updated in the terminal meanwhile: known now
  cc.onPrompt = null;
  await type(app, 'again');
  await expect.poll(() => cc.prompts.length).toBe(2);
  await idle(app);
  await app.waitForTimeout(1000);
  expect(await cmds(app)).toEqual(['start', 'status']); // once an app run
});

test('switched off: the status first, as before, and none afterwards', async ({ app }) => {
  await go(app, { off: true });
  await type(app, 'hi');
  await expect(last(app)).toContainText('Echo of', { timeout: 20000 });
  await idle(app);
  await app.waitForTimeout(1000);
  const got = await cmds(app);
  expect(got[0]).toBe('status');
  expect(got.filter((c) => c === 'start')).toHaveLength(1);
  expect(got.at(-1)).toBe('start');
});

for (const [what, r] of [['signed out', { ...READY, auth: 'no' }], ['an update that did not end', { ...READY, unsure: true }]])
  test(`the status comes first when the last look said: ${what}`, async ({ app }) => {
    await go(app, { ready: r });
    await type(app, 'hi');
    await expect(last(app)).toContainText('Echo of', { timeout: 20000 });
    expect((await cmds(app))[0]).toBe('status');
    expect(await ready(app)).toMatchObject({ installed: true, auth: 'yes' });
    expect((await ready(app)).unsure).toBeUndefined();
  });

test('Claude Code is gone (another Linux): the status is read, the error is the one from before, and it is not "ready" any more', async ({ app }) => {
  await go(app, { start: '@@FAIL not-installed', status: '@@NODE v22.11.0\n@@PY yes\n@@END' });
  await type(app, 'hi');
  await expect(last(app)).toContainText('Claude Code is not installed in Linux yet – Settings › Account & models › Claude Code', { timeout: 20000 });
  expect((await cmds(app)).slice(0, 2)).toEqual(['start', 'status']);
  expect((await ready(app)).installed).toBe(false);
});

test('a start that fails with Claude Code there: its own error, not tried twice; a busy Linux says so', async ({ app }) => {
  await go(app, { start: '@@FAIL start\nTraceback: no port' });
  await type(app, 'hi');
  await expect(last(app)).toContainText('the bridge did not start', { timeout: 20000 });
  await expect(last(app)).toContainText('Traceback: no port');
  await idle(app);
  expect(await cmds(app)).toEqual(['start', 'status']);
  await go(app, { start: 'nothing', status: '' });
  await type(app, 'hi');
  await expect(last(app)).toContainText("The app's Linux did not answer the Claude Code check", { timeout: 20000 });
  expect((await ready(app)).installed).toBe(true); // no answer is not "gone": a new chat stays on Claude Code
});

for (const off of [true, false])
  test(`a chat opened and written in at once, switch ${off ? 'off: two status checks before the start' : 'on: only the start'}`, async ({ app }) => {
    await go(app, { off, slow: 1500 });
    await type(app, 'hi');
    await expect(last(app)).toContainText('Echo of', { timeout: 20000 });
    await idle(app);
    cc.restart(); // the app was closed, its Linux with it
    await reopen(app);
    await type(app, 'again');
    await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBe(2);
    const got = await cmds(app);
    expect(got.slice(0, got.indexOf('start') + 1)).toEqual(off ? ['status', 'status', 'start'] : ['start']);
  });

test('a later look that finds Claude Code gone says so, and it is not offered as ready', async ({ app }) => {
  await go(app, { status: '@@NODE v22.11.0\n@@PY yes\n@@END' });
  await type(app, 'hi');
  await expect(last(app)).toContainText('Echo of', { timeout: 20000 });
  await expect(app.locator('#toast')).toContainText('Claude Code is not installed in Linux any more', { timeout: 10000 });
  expect((await ready(app)).installed).toBe(false);
});

test('Update on the card: until its end the next app start looks first', async ({ app }) => {
  await go(app);
  await app.evaluate(() => document.getElementById('cc-install').click());
  await expect.poll(async () => (await ready(app)).unsure).toBe(true);
  expect(await ready(app)).toMatchObject({ installed: true, claude: '2.1.325' }); // still offered
  await app.reload(); // the app was closed halfway
  await app.waitForSelector('body[data-ready="1"]');
  await type(app, 'hi');
  await expect(last(app)).toContainText('Echo of', { timeout: 20000 });
  expect((await cmds(app))[0]).toBe('status');
});

test('Linux itself was removed: the picker does not offer Claude Code any more', async ({ app }) => {
  await go(app);
  await app.evaluate(() => (globalThis.__ocmShell.status = async () => ({ available: true, installed: false })));
  await app.click('#model-btn');
  await expect.poll(() => ready(app)).toBe(null);
  await expect(app.locator('#model-list .cc-model')).toHaveCount(0);
});
