import { test, expect } from './helpers.js';
import { PAGE_SCRIPT } from '../../src/pagescript.js';

// Decision 602: what the guard looks at is what runs, and a saved password typed on a page is in no picture or list
const V = 'pw-value-that-is-longer-than-forty-characters-12345';
const PAGE = '<form><input id=u value=alex><input id=p type=password><button type=button id=eye onclick="p.type=\'text\'">Show</button></form><p id=out></p>';
const open = async (page) => {
  await page.route('https://shop.example.com/**', (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
  await page.goto('https://shop.example.com/login');
  await page.evaluate(PAGE_SCRIPT);
  expect(await page.evaluate((v) => window.__ocmB.typeSecret({ id: null, selector: '#p', nth: 0 }, v, false, ['shop.example.com']), V)).toBe('typed');
};
const call = (page, js) => page.evaluate(js).then((v) => (typeof v === 'string' && /^[{[]/.test(v) ? JSON.parse(v) : v));

test('“show password” is undone before the page is shown, and the value is in no answer', async ({ page }) => {
  await open(page);
  await page.click('#eye');
  expect(await page.getAttribute('#p', 'type')).toBe('text');
  expect(await call(page, 'window.__ocmB.hideSecret()')).toEqual({ shown: false });
  expect(await page.getAttribute('#p', 'type')).toBe('password');
  expect(await page.inputValue('#p')).toBe(V); // still there for the sign-in
  await page.click('#eye');
  const snap = JSON.stringify(await call(page, 'window.__ocmB.snapshot(0,6000)'));
  expect(snap).not.toContain(V.slice(0, 20));
  expect(snap).toContain('alex'); // other fields as before
  expect(await page.getAttribute('#p', 'type')).toBe('password');
  await page.click('#eye');
  expect(await call(page, 'window.__ocmB.get("value",{id:null,selector:"#p",nth:0},"")')).toBe('(saved password)');
  expect(JSON.stringify(await call(page, 'window.__ocmB.queryAll("input",10)'))).not.toContain(V.slice(0, 20));
});

test('a copy in another field is hidden too; in the page’s own text it is reported, and left out of the text', async ({ page }) => {
  await open(page);
  await page.evaluate((v) => (document.querySelector('#u').value = v), V);
  expect(await call(page, 'window.__ocmB.hideSecret()')).toEqual({ shown: false });
  expect(await page.getAttribute('#u', 'type')).toBe('password');
  await page.evaluate((v) => (document.querySelector('#out').textContent = 'You typed ' + v), V);
  expect(await call(page, 'window.__ocmB.hideSecret()')).toEqual({ shown: true });
  const snap = JSON.stringify(await call(page, 'window.__ocmB.snapshot(0,6000)'));
  expect(snap).toContain('You typed (saved password)');
  expect(await call(page, 'window.__ocmB.html()')).not.toContain(V);
});

test('a page without a saved password is left alone', async ({ page }) => {
  await page.setContent(PAGE);
  await page.evaluate(PAGE_SCRIPT);
  await page.fill('#p', 'my own');
  await page.click('#eye');
  await page.evaluate('window.__ocmB.snapshot(0,6000)');
  expect(await page.getAttribute('#p', 'type')).toBe('text');
});

test.describe('the guard', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true } } });
  const start = async (app) => {
    await app.addInitScript(() => {
      globalThis.__cmds = [];
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: async ({ cmd }) => (globalThis.__cmds.push(cmd), { output: cmd.includes('@@PWD') ? '@@PWD /phone/DCIM\n' : '', exit: 0 }),
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
  };
  const say = async (app, calls) => {
    await app.fill('#input', 'DOCALLS ' + JSON.stringify(calls));
    await app.click('#send-btn');
  };
  const no = async (app, part) => {
    await app.locator('#ask-options button', { hasText: 'Not now' }).click();
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
    expect(await app.evaluate((p) => globalThis.__cmds.some((c) => c.includes(p)), part)).toBe(false);
  };

  test('text around the arguments does not get a dangerous command past the question', async ({ app }) => {
    await start(app);
    await say(app, [['shell', '```json\n{"command":"rm -rf /phone/Pictures"}\n```']]);
    await expect(app.locator('#ask-question')).toContainText('deletes files on your phone (/phone/Pictures)');
    await no(app, 'rm -rf /phone');
  });

  test('a relative rm -rf is judged by the folder an earlier command left the shell in', async ({ app }) => {
    await start(app);
    await say(app, [['shell', { command: 'cd /phone/DCIM' }]]);
    await app.waitForFunction(() => !document.body.classList.contains('streaming') && globalThis.__cmds.some((c) => c.includes('cd /phone/DCIM')), null, { timeout: 30000 });
    await say(app, [['shell', { command: 'rm -rf Holiday' }]]);
    await expect(app.locator('#ask-question')).toContainText('/phone/DCIM/Holiday');
    await no(app, 'rm -rf Holiday');
  });
});
