// Decision 650 (the audit, area 12): ways to break mods and Back that held.
import { test, expect } from './helpers.js';

/** Android's side of the app's Back button, for this page: __back() presses it, __calls says what the app asked for. */
const native = () => {
  globalThis.androidBridge = { postMessage() {} };
  addEventListener('unhandledrejection', (e) => /not implemented on android/.test(e.reason?.message) && e.preventDefault()); // the other native parts are not here
  globalThis.__calls = [];
  const on = {};
  const m = (names, rtype = 'promise') => names.map((name) => ({ name, rtype }));
  globalThis.__back = async () => {
    for (const f of on.backButton || []) await f({ canGoBack: false });
  };
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'App', methods: [...m(['addListener'], 'callback'), ...m(['removeListener', 'minimizeApp', 'exitApp', 'getInfo', 'getLaunchUrl', 'getState'])] }],
    nativeCallback: (plugin, method, o, cb) => (method === 'addListener' && (on[o.eventName] ||= []).push(cb), 'cb'),
    nativePromise: async (plugin, method) => (globalThis.__calls.push(method), method === 'getInfo' ? { build: '1' } : {}),
  };
};
const phone = async (app) => {
  await app.addInitScript(native);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.length)).toBeGreaterThan(0);
  await app.waitForTimeout(1500); // the Back listener comes with a module loaded after the start
};

test('Back goes one step at a time: page over page, Settings, the menu – and only then leaves the app', async ({ app }) => {
  await phone(app);
  const at = () => app.evaluate(() => [...[...document.querySelectorAll('.sheet.open')].map((x) => x.id), document.querySelector('#set-title').textContent, globalThis.__calls.includes('minimizeApp') ? 'left' : 'here']);
  const back = () => app.evaluate(() => globalThis.__back());
  await app.evaluate(() => (globalThis.__calls.length = 0));
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="tools"]');
  await app.evaluate(() => document.querySelector('#open-mods').click());
  await app.evaluate(() => document.querySelector('#mod-guide-btn').click());
  const page = '🛠 Tools & agent';
  expect(await at()).toEqual(expect.arrayContaining(['settings-sheet', 'mods-sheet', 'mod-guide-sheet', page, 'here']));
  await back();
  expect(await at()).toEqual(['settings-sheet', 'mods-sheet', page, 'here']);
  await back();
  expect(await at()).toEqual(['settings-sheet', page, 'here']);
  await back();
  expect(await at()).toEqual(['settings-sheet', 'Settings', 'here']);
  await back();
  expect(await at()).toEqual(['Settings', 'here']);
  await back();
  expect(await at()).toEqual(['Settings', 'left']);
});

test('a mod from a link: the update marks what it newly asks for, leaves it switched off, and a link with another mod is refused', async ({ app }) => {
  const now = { id: 'upd', version: '1.9.0', permissions: ['storage'] };
  await app.route('https://mods.example.test/**', (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/javascript', body: `/*! @mod ${JSON.stringify({ name: 'Upd', ...now })} */\nmod.log('v${now.version}');` }));
  await app.evaluate(() => {
    document.querySelector('#open-mods').click();
    document.querySelector('#mod-link').value = 'https://mods.example.test/u.js';
    document.querySelector('#mod-link-go').click();
  });
  await expect(app.locator('#mi-title')).toHaveText('Install “Upd”');
  await app.click('#mi-go');
  await expect(app.locator('#mod-list')).toContainText('running');
  await app.evaluate(() => document.querySelector('#mod-list summary input').click()); // off
  Object.assign(now, { version: '1.10.0', permissions: ['storage', 'chat'] });
  await app.click('#mod-check');
  await expect(app.locator('#mod-list')).toContainText('v1.10.0 is out');
  await app.evaluate(() => [...document.querySelectorAll('#mod-list button')].find((b) => b.textContent.includes('Update to')).click());
  await expect(app.locator('#mi-perms li.new')).toHaveCount(1);
  await expect(app.locator('#mi-perms li.new')).toContainText('Read what you write');
  await app.click('#mi-go');
  await expect(app.locator('#mod-list')).toContainText('v1.10.0 · off');
  now.id = 'other';
  await app.click('#mod-check');
  await expect(app.locator('#toast')).toContainText('its link now holds another mod');
});
