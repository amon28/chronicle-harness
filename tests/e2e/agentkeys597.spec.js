import { test, expect, MOCK } from './helpers.js';
import { PAGE_SCRIPT } from '../../src/pagescript.js';

// Decision 597: a key the agent asks for goes into a form; it is used without the model, the chat or the stored chat
// ever holding it
test.use({ appSettings: { prefs: { tools: true, toolWeb: true } } });
const V = 'wk-9f8e7d6c5b4a';
const say = async (app, calls) => {
  await app.fill('#input', 'DOCALLS ' + JSON.stringify(calls));
  await app.click('#send-btn');
};
const done = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });

test('asked for, entered, used, taken back – and never in a request to the model', async ({ app, request }) => {
  await app.evaluate(() => {
    globalThis.sent = [];
    globalThis.__ocmKeyHttp = async (url, method, headers) => (globalThis.sent.push({ url, headers }), { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify({ temp: 21, you: headers.Authorization }) });
  });
  await say(app, [['saved_keys', { action: 'request', kind: 'api', name: 'weather', host: 'api.example.com', reason: 'Read the forecast' }]]);
  await expect(app.locator('#ask-sheet')).toContainText('It is sent only to api.example.com');
  await app.click('#ask-options .menu-item:has-text("Enter it")');
  await expect(app.locator('#key-sheet')).toHaveClass(/open/);
  await expect(app.locator('#key-host')).toHaveValue('api.example.com');
  await app.click('#key-save');
  await expect(app.locator('#key-error')).toContainText('Too short');
  await app.fill('#key-value', V);
  await app.click('#key-save');
  await done(app);
  await expect(app.locator('#key-value')).toHaveValue('');

  await say(app, [['api_request', { key: 'weather', url: 'https://api.example.com/now' }]]);
  await expect(app.locator('#ask-sheet')).toContainText('GET https://api.example.com/now');
  await app.click('#ask-options .menu-item:has-text("Allow in this chat")');
  await done(app);
  expect(await app.evaluate(() => globalThis.sent)).toMatchObject([{ url: 'https://api.example.com/now', headers: { Authorization: 'Bearer ' + V } }]);

  const log = JSON.stringify(await (await request.get(MOCK + '/__requests')).json());
  expect(log).toContain('[key weather]');
  expect(log).not.toContain(V);
  expect(await app.evaluate(() => document.body.innerHTML)).not.toContain(V);

  await app.click('#grants-btn');
  await expect(app.locator('#grants-items')).toContainText('Use your key weather');
  await app.click('#grants-items .grant-x');
  await expect(app.locator('#grants-btn')).toBeHidden();
});

test('closing the form tells the agent; the list changes, switches off and deletes', async ({ app }) => {
  await say(app, [['saved_keys', { action: 'request', name: 'maps', host: 'maps.example.com' }]]);
  await app.click('#ask-options .menu-item:has-text("Enter it")');
  await app.locator('#key-sheet [data-close]').click();
  await done(app);
  await app.click('#menu-btn');
  await app.evaluate(() => document.querySelector('#open-keys').click());
  await app.click('#key-add');
  await app.selectOption('#key-kind', 'env');
  await expect(app.locator('#key-about')).toContainText('any program or agent there can read it');
  await expect(app.locator('#key-host-box')).toBeHidden();
  await app.fill('#key-name', 'MY_KEY');
  await app.fill('#key-value', V);
  await app.click('#key-save');
  await app.click('#keys-list .menu-item');
  await expect(app.locator('#key-value')).toHaveValue('');
  await app.fill('#key-note', 'for tests');
  await app.click('#key-save');
  const saved = () => app.evaluate(() => new Promise((res) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const db = q.result; const r = db.transaction('kv').objectStore('kv').get('settings'); r.onsuccess = () => res((typeof r.result === 'string' ? JSON.parse(r.result) : r.result).agentKeys); }; }));
  await expect.poll(async () => (await saved())?.[0]).toMatchObject({ name: 'MY_KEY', value: V, note: 'for tests' }); // the web build has no Keystore
  await app.click('#keys-list .menu-item');
  await app.click('#key-delete');
  await app.click('#choose-list .menu-item:has-text("Delete")');
  await expect(app.locator('#keys-list')).toContainText('Nothing saved yet');
});

test('in the page: only a password field, only on the right site', async ({ page }) => {
  await page.route('https://shop.example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: '<form><input id=u><input id=p type=password></form>' }));
  await page.goto('https://shop.example.com/login');
  await page.evaluate(PAGE_SCRIPT);
  const type = (sel, hosts) => page.evaluate(([s, h]) => { try { return window.__ocmB.typeSecret({ id: null, selector: s, nth: 0 }, 'pw-value', false, h); } catch (e) { return String(e.message); } }, [sel, hosts]);
  expect(await type('#u', ['shop.example.com'])).toMatch(/only typed into a password field/);
  expect(await type('#p', ['other.example.com'])).toMatch(/nothing was typed/);
  expect(await page.inputValue('#p')).toBe('');
  expect(await type('#p', ['shop.example.com'])).toBe('typed');
  expect(await page.inputValue('#p')).toBe('pw-value');
});
