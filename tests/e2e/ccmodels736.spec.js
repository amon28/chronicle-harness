// Decision 736: DISABLE_TELEMETRY in Claude Code's settings makes its model list shorter. The models it leaves out stay in
// the picker, with why; a chat on one of them goes on with it; one that Claude Code does not have is said, not swapped.
import { test, expect } from './helpers.js';
import { FakeCC, idle, last, open, send } from './ccfake.js';

const SHORT = [{ value: 'default', name: 'Default (recommended)', description: 'Opus 5.6' }, { value: 'opus', name: 'Opus 5.6', description: 'Opus 5.6 · For complex work' }, { value: 'haiku', name: 'Haiku 5.5', description: 'Haiku 5.5 · Fastest' }];
const FULL = [...SHORT, { value: 'mythos', name: 'Mythos 5.2', description: 'Mythos 5.2' }, { value: 'claude-opus-5-5', name: 'Opus 5.5', description: 'Opus 5.5 · Previous' }];
let cc;
let port = 23830;
test.beforeEach(() => (cc = new FakeCC(port++)));
test.afterEach(() => cc.stop());
/** The settings.json of the stand-in Linux: what the status command says of it. */
const quietLinux = (app, line) =>
  app.addInitScript((l) => {
    const was = Object.getOwnPropertyDescriptor(globalThis, '__ocmShell');
    let sh = was?.value;
    const wrap = (s) => s && { ...s, exec: async (o) => {
      const r = await s.exec(o);
      return o.cmd.startsWith('# ocm-claude status') && l ? { ...r, output: r.output.replace('@@END', `${l}\n@@END`) } : r;
    } };
    Object.defineProperty(globalThis, '__ocmShell', { configurable: true, get: () => sh, set: (v) => (sh = wrap(v)) });
  }, line);
const keepList = (app, models, more = {}) => app.addInitScript(([m, x]) => {
  if (window === window.top && !localStorage.getItem('ocm.cache.ccModels')) localStorage.setItem('ocm.cache.ccModels', JSON.stringify({ models: m, effort: { default: ['low', 'high'] }, at: Date.now() - 864e5, ...x }));
}, [models, more]);
const chip = async (app) => {
  await app.click('#model-btn');
  await app.locator('#model-filters .filter-chip', { hasText: 'Claude' }).click();
};
const names = (app) => app.locator('#model-list .cc-model .model-title').allTextContents();

test('the models it leaves out stay, with why, and one of them answers', async ({ app }) => {
  cc.models = SHORT;
  cc.unlisted = ['mythos', 'claude-opus-5-5'];
  await quietLinux(app, '@@QUIET DISABLE_TELEMETRY settings');
  await keepList(app, FULL);
  await open(app, cc);
  await chip(app);
  await expect(app.locator('#model-list .cc-note')).toContainText('DISABLE_TELEMETRY is set in Claude Code’s settings.json', { timeout: 20000 });
  await expect.poll(() => cc.of('session/new').length).toBeGreaterThan(0); // the shorter list has come
  await expect.poll(() => names(app)).toEqual(['Default – Opus 5.6', 'Haiku 5.5', 'Mythos 5.2', 'Opus 5.5', 'Opus 5.6']);
  await expect(app.locator('#model-list .cc-model', { hasText: 'Mythos' })).toContainText('Not in Claude Code’s own list now');
  await app.locator('#model-list .cc-model', { hasText: 'Mythos' }).click();
  await send(app, cc, 'hello');
  await idle(app);
  expect(cc.of('session/set_config_option').filter((c) => c.params.configId === 'model').map((c) => c.params.value)).toEqual(['mythos']);
  await expect(last(app)).toContainText('Echo of <hello>');
  await expect(last(app)).not.toContainText('not offered');
  await expect(app.locator('#model-btn')).toContainText('Mythos 5.2');
});

test('one that Claude Code does not have: said once, not asked again in the session, and gone from the list', async ({ app }) => {
  cc.models = SHORT;
  await quietLinux(app, '@@QUIET DISABLE_TELEMETRY settings');
  await keepList(app, FULL);
  await open(app, cc);
  await chip(app);
  await expect(app.locator('#model-list .cc-note')).toBeVisible({ timeout: 20000 });
  await app.locator('#model-list .cc-model', { hasText: 'Mythos' }).click();
  await send(app, cc, 'hello');
  await idle(app);
  await expect(last(app)).toContainText('Mythos 5.2 not available · Default (recommended) answers');
  await send(app, cc, 'again');
  await idle(app);
  expect(cc.of('session/set_config_option').filter((c) => c.params.value === 'mythos')).toHaveLength(1);
  await chip(app);
  expect(await names(app)).toEqual(['Default – Opus 5.6', 'Haiku 5.5', 'Opus 5.5', 'Opus 5.6']);
});

test('a limit while it looks for the model is that error, and no other model answers', async ({ app }) => {
  cc.models = SHORT;
  cc.checkFails = 'API error: 429 limit reached · model not changed';
  await quietLinux(app, '@@QUIET DISABLE_TELEMETRY settings');
  await keepList(app, FULL);
  await open(app, cc);
  await chip(app);
  await app.locator('#model-list .cc-model', { hasText: 'Mythos' }).click();
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect(last(app)).toContainText('429 limit reached · model not changed', { timeout: 20000 });
  expect(cc.prompts).toEqual([]);
});

test('no such setting: the shorter list is right as it is', async ({ app }) => {
  cc.models = SHORT;
  await quietLinux(app, '');
  await keepList(app, FULL);
  await open(app, cc);
  await expect.poll(() => cc.of('session/new').length).toBeGreaterThan(0);
  await chip(app);
  await expect.poll(() => names(app)).toEqual(['Default – Opus 5.6', 'Haiku 5.5', 'Opus 5.6']);
  await expect(app.locator('#model-list .cc-note')).toHaveCount(0);
  // Linux was asked why, and what is gone is gone
  await expect.poll(() => app.evaluate(() => JSON.parse(localStorage.getItem('ocm.cache.ccModels')).lost || null)).toBe(null);
});

test('one it refused and then ran is asked for by name again when it goes from the list once more', async ({ app }) => {
  cc.models = SHORT;
  await quietLinux(app, '@@QUIET DISABLE_TELEMETRY settings');
  await keepList(app, FULL);
  await open(app, cc);
  await chip(app);
  await app.locator('#model-list .cc-model', { hasText: 'Mythos' }).click();
  await send(app, cc, 'one');
  await expect(last(app)).toContainText('Mythos 5.2 not available');
  const asked = () => cc.of('session/set_config_option').filter((c) => c.params.value === 'mythos').length;
  const [sid, s] = [...cc.sessions].find(([, x]) => x.hist.some((h) => h.user.includes('one')));
  const tell = async () => {
    cc.update(sid, { sessionUpdate: 'config_option_update', configOptions: cc.config(s) });
    await app.waitForTimeout(500);
  };
  cc.models = FULL;
  await tell();
  await send(app, cc, 'two');
  expect(asked()).toBe(2);
  cc.models = SHORT;
  cc.unlisted = ['mythos'];
  s.model = 'default';
  await tell();
  await send(app, cc, 'three');
  expect(asked()).toBe(3);
  await expect(last(app)).not.toContainText('not available');
});

test('settings that cannot be read are not “no such setting”: the models stay, with what was known', async ({ app }) => {
  cc.models = SHORT;
  await quietLinux(app, '@@QUIET unreadable');
  await keepList(app, FULL);
  await app.addInitScript(() => window === window.top && localStorage.setItem('ocm.cache.ccReady', JSON.stringify({ installed: true, auth: 'yes', claude: '2.1.325', quiet: { name: 'DISABLE_TELEMETRY', where: 'settings' }, at: 1 })));
  await open(app, cc);
  await expect.poll(() => cc.of('session/new').length).toBeGreaterThan(0);
  await expect.poll(() => app.evaluate(() => JSON.parse(localStorage.getItem('ocm.cache.ccReady')).at)).toBeGreaterThan(1); // Linux was asked
  await chip(app);
  await expect.poll(() => names(app)).toEqual(['Default – Opus 5.6', 'Haiku 5.5', 'Mythos 5.2', 'Opus 5.5', 'Opus 5.6']);
  await expect(app.locator('#model-list .cc-note')).toContainText('DISABLE_TELEMETRY');
});
