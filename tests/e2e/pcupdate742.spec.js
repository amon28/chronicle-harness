import { test, expect, send, lastRequest, offeredTools, closeSheets } from './helpers.js';

// Decision 742: Settings › Connections › Files on my PC says when a computer has an older pc-files.py than the one in the app, and
// updates it after a tap and a question. The computer is a stand-in that signs as version 11 and up does; the real script is
// tested in tests/unit/pcupdate742.test.js.
test.use({ appSettings: { prefs: { tools: true, lazyTools: false } } });

const SECRET = 'a-secret-of-some-length';
/** version: what the computer has; full; ends: "done" or "back"; away: it does not answer. */
const computer = ({ version = 14, full = true, ends = 'done', secret = SECRET } = {}) => [
  ({ version, full, ends, secret }) => {
    const enc = new TextEncoder();
    const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
    const mac = async (...p) => hex(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(p.join('\n'))));
    const pc = (globalThis.__pc = { version, full, ends, away: false, calls: [], update: null, polls: 0 });
    globalThis.__ocmPcUpdatePace = 0.05;
    globalThis.__ocmPcHttp = async (url, o) => {
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      pc.calls.push(path);
      if (pc.away) throw new Error('Network error');
      if (path.startsWith('/hello') && pc.version < 11) return { status: 401, body: '{"error":"wrong secret"}', headers: {} };
      if (path.startsWith('/hello')) {
        const s = `${Math.floor(Date.now() / 1000)}.0123456789abcdef`;
        return { status: 200, body: JSON.stringify(secret.length < 16 ? { app: 'pc-files', version: pc.version, short: true } : { app: 'pc-files', version: pc.version, s, on: 0, p: await mac('pc-files hello 1', path.split('c=')[1], s, 0) }) };
      }
      const n = /n="([^"]+)"/.exec(o.headers.Authorization)?.[1];
      let status = 200;
      let out = {};
      if (path === '/health') {
        if (pc.update?.state === 'trying' && ++pc.polls > 2) {
          pc.update.state = pc.ends;
          if (pc.ends === 'done') pc.version = pc.update.to;
          else pc.update.why = 'The new one did not answer within 60 s.';
        }
        out = { app: 'pc-files', version: pc.version, write: true, full: pc.full, dotfiles: true, os: 'Windows 11', host: 'desk', folders: [{ name: 'home' }], ...(pc.update ? { update: pc.update } : {}) };
      } else if (path === '/update' && pc.refuse) {
        [status, out] = [409, { error: pc.refuse }];
      } else if (path === '/update') {
        pc.sent = JSON.parse(o.body);
        pc.polls = 0;
        pc.update = { id: pc.sent.id, to: pc.sent.to, state: 'trying', why: '' };
        out = { started: true };
      } else [status, out] = [404, { error: 'not found' }];
      const body = JSON.stringify(out);
      return { status, body, headers: { 'x-pc-proof': await mac('pc-files answer 1', n, status, hex(await crypto.subtle.digest('SHA-256', enc.encode(body)))) } };
    };
  },
  { version, full, ends, secret },
];
const openCard = async (app) => {
  await app.evaluate(() => document.querySelector('#open-settings').click());
  await app.click('.set-item[data-page="connect"]');
  if (!(await app.locator('#pcf-box').evaluate((d) => d.open))) await app.click('#pcf-box > summary');
};
const V = 98; // the app's own version in these tests: the copy in the bundle is given another number on its way
const connect = async (app, opts) => {
  await app.addInitScript(() => window === top && (navigator.serviceWorker.register = async () => {})); // it would load the bundle itself, past app.route
  await app.evaluate(async () => Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister())));
  await app.route(/pc-files[^/]*\.js/, async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: (await r.text()).replace(/VERSION = \d+/, `VERSION = ${V}`) });
  });
  await app.addInitScript(...computer(opts));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openCard(app);
  await app.fill('#pcf-name', 'Desk');
  await app.fill('#pcf-url', 'http://192.168.1.20:8766');
  await app.fill('#pcf-secret', opts?.secret || SECRET);
  await app.click('#pcf-add');
  await expect(app.locator('#pcf-list .pcf-item')).toHaveCount(1);
};
const row = (app) => app.locator('#pcf-list .pcf-item');
const button = (app) => row(app).getByRole('button', { name: 'Update it' });

test('an older version is said, and updated after a question', async ({ app, request }) => {
  await app.setViewportSize({ width: 412, height: 860 });
  await connect(app);
  await expect(row(app).locator('.pcf-ver')).toHaveText(`pc-files.py: version 14, this app has ${V}.⬆ Update it`);
  await row(app).scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await app.screenshot({ path: `${process.env.SHOTS}/pcup-row.png` });

  // a click made by a script does nothing, also when it presses "Update" on the sheet
  await button(app).evaluate((b) => b.click());
  await app.locator('#choose-list .menu-item').first().evaluate((b) => b.click());
  await expect(app.locator('#choose-sheet')).not.toHaveClass(/open/);
  await app.waitForTimeout(300);
  expect(await app.evaluate(() => globalThis.__pc.calls.filter((c) => !/^\/(hello|health)/.test(c)))).toEqual([]);

  // "Not now"
  await button(app).click();
  await expect(app.locator('#choose-title')).toHaveText('Update pc-files.py on “Desk”?');
  await expect(app.locator('#choose-hint')).toContainText(`Version ${V}, which came with this app, takes the place of version 14. Folders, secret and all other settings stay.`);
  await expect(app.locator('#choose-hint')).toContainText('the old one goes on by itself');
  if (process.env.SHOTS) await app.waitForTimeout(400).then(() => app.screenshot({ path: `${process.env.SHOTS}/pcup-ask.png` }));
  await app.locator('#choose-list .menu-item', { hasText: 'Not now' }).click();
  expect(await app.evaluate(() => globalThis.__pc.calls.includes('/update'))).toBe(false);

  // nothing about it anywhere else, and no tool for it
  await closeSheets(app);
  await send(app, 'update pc-files.py on my computer');
  expect(offeredTools(await lastRequest(request)).filter((n) => /update/.test(n) && /pc/.test(n))).toEqual([]);
});

for (const ends of ['done', 'back'])
  test(`the computer takes it: ${ends}`, async ({ app }) => {
    await app.setViewportSize({ width: 412, height: 860 });
    await connect(app, { ends });
    await button(app).click();
    await app.locator('#choose-list .menu-item').first().click();
    await expect(row(app).locator('.pcf-told')).toHaveText(ends === 'done' ? `✓ Desk has version ${V} now.` : 'Version 14 is running on Desk again, nothing was changed. The new one did not answer within 60 s.');
    expect(await app.evaluate(() => [globalThis.__pc.sent.to, /^#!.*VERSION = 98/s.test(new TextDecoder().decode(Uint8Array.from(atob(globalThis.__pc.sent.data), (c) => c.charCodeAt(0))))])).toEqual([V, true]);
    await expect(button(app)).toHaveCount(ends === 'done' ? 0 : 1);
    if (process.env.SHOTS) await row(app).screenshot({ path: `${process.env.SHOTS}/pcup-${ends}.png` });
  });

test('no button without full control or for a newer one; one that does not answer says nothing', async ({ app }) => {
  await connect(app, { version: 13, full: false });
  await expect(row(app).locator('.pcf-ver')).toContainText('Only a computer with full control (--full) can be updated from here. Copy the new scripts/pc-files.py');
  await expect(button(app)).toHaveCount(0);
  if (process.env.SHOTS) await row(app).screenshot({ path: `${process.env.SHOTS}/pcup-hand.png` });
  await app.evaluate(() => Object.assign(globalThis.__pc, { full: true, version: 99 }));
  await row(app).getByRole('button', { name: 'Test the connection' }).click();
  await expect(row(app).locator('.pcf-ver')).toHaveCount(0);
  // looked at by itself when the card is opened
  await app.evaluate(() => (globalThis.__pc.version = 13));
  await app.click('#pcf-box > summary');
  await app.click('#pcf-box > summary');
  await expect(button(app)).toHaveCount(1);
  // …and gone when it does not answer
  await app.evaluate(() => (globalThis.__pc.away = true));
  await row(app).getByRole('button', { name: 'Test the connection' }).click();
  await expect(app.locator('#pcf-status')).toContainText('did not answer');
  await expect(row(app).locator('.pcf-ver')).toHaveCount(0);
});

test('one that never proved itself is not asked when the card is opened: it would be sent the secret', async ({ app }) => {
  const again = async () => {
    await app.evaluate(() => (globalThis.__pc.calls = []));
    await app.click('#pcf-box > summary');
    await app.click('#pcf-box > summary');
    await app.waitForTimeout(400);
    return app.evaluate(() => globalThis.__pc.calls);
  };
  await connect(app, { version: 10 });
  expect(await again()).toEqual([]);
  await row(app).getByRole('button', { name: 'Test the connection' }).click(); // the user's own tap still asks it
  await expect(row(app).locator('.pcf-ver')).toContainText('That version is too old to be updated from here.');
  expect(await again()).toEqual([]);
});

test('the first update says what a cut in the middle means; a computer that answers with a very long text does not fill the screen', async ({ app }) => {
  await app.setViewportSize({ width: 412, height: 860 });
  await connect(app);
  await button(app).click();
  await expect(app.locator('#choose-hint')).toContainText('The computer takes no work for about 20 seconds, and internet shared over the cable breaks off');
  await expect(app.locator('#choose-hint')).not.toContainText('Do this first one');
  await app.evaluate(() => (globalThis.__pc.refuse = '<b>no</b> ' + 'x'.repeat(50000)));
  await app.locator('#choose-list .menu-item').first().click();
  await expect(row(app).locator('.pcf-told')).toContainText('Desk was not updated. <b>no</b> xxx');
  expect((await row(app).locator('.pcf-told').textContent()).length).toBeLessThan(450);
  await app.evaluate(() => (globalThis.__pc.version = 13));
  await row(app).getByRole('button', { name: 'Test the connection' }).click();
  await expect(row(app).locator('.pcf-ver')).toContainText('version 13');
  await button(app).click();
  await expect(app.locator('#choose-hint')).toContainText('Do this first one when you can get to Desk');
  if (process.env.SHOTS) await app.waitForTimeout(400).then(() => app.screenshot({ path: `${process.env.SHOTS}/pcup-first.png` }));
});
