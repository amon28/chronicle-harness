// What a new person meets with nothing set up (decision 764).
import { test, expect } from './helpers.js';

const SET = '#settings-sheet';
const openAccount = async (page) => {
  await page.evaluate(() => document.querySelector('#open-settings').click());
  await expect(page.locator(SET)).toHaveClass(/open/);
};

test.describe('no key, no endpoint, no model on the phone', () => {
  test.use({ appSettings: { apiKey: '', proxyUrl: 'http://localhost:9' } });

  test('the model list says how to get a model instead of loading for ever', async ({ app: page }) => {
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((b) => b.click()));
    await page.locator('#model-btn').click();
    const list = page.locator('#model-list');
    await expect(list).toContainText('No models yet');
    await expect(list).not.toContainText('Loading models');
    await list.locator('button', { hasText: 'Open settings' }).click();
    await expect(page.locator(SET)).toHaveClass(/open/);
    await expect(page.locator('#set-title')).toContainText('Account & models');
  });

  test('the start screen has the app’s name', async ({ app: page }) => {
    await expect(page.locator('.empty-logo')).toHaveText('chronicle');
  });

  test('buttons with nothing to work on say so', async ({ app: page }) => {
    const toasts = page.locator('#toast, .toast');
    await page.evaluate(() => document.querySelector('#mem-clear').click());
    await expect(toasts.filter({ hasText: 'No memories to delete' })).toHaveCount(1);
    await page.evaluate(() => document.querySelector('#ws-share-all').click());
    await expect(toasts.filter({ hasText: 'No files yet' })).toHaveCount(1);
  });

  test('Claude Code’s Install does not end in a program error where there is no Linux', async ({ app: page }) => {
    await openAccount(page);
    await page.evaluate(() => (document.querySelector('#cc-install').closest('details').open = true));
    await expect(page.locator('#cc-status')).toContainText('Android app');
    await expect(page.locator('#cc-install')).toBeDisabled();
  });
});

test.describe('a list that does not come', () => {
  test.use({ appSettings: { apiKey: 'good' } });

  test('says why, and Try again gets it', async ({ app: page }) => {
    let down = true;
    await page.route('**/v1/models*', (r) => (down ? r.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"message":"Invalid API key"}}' }) : r.continue()));
    await page.evaluate(() => Object.keys(localStorage).filter((k) => /model/i.test(k)).forEach((k) => localStorage.removeItem(k)));
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.locator('#model-btn').click();
    const list = page.locator('#model-list');
    await expect(list).toContainText('The list of models did not come');
    await expect(list).toContainText('Is the API key right?');
    down = false;
    await list.locator('button', { hasText: 'Try again' }).click();
    await expect(list).toContainText('GLM-5.3');
  });
});

for (const [what, answer, said] of [
  ['that does not answer', { status: 500, body: 'no' }, 'Desk did not answer with a list of models'],
  ['with an empty list', { status: 200, contentType: 'application/json', body: '{"data":[]}' }, 'Desk lists no models'],
])
  test.describe(`only an own endpoint ${what}`, () => {
    test.use({ appSettings: { apiKey: '', providers: [{ id: 'p1', name: 'Desk', baseUrl: 'http://localhost:8788/desk/v1', apiKey: 'k', enabled: true }] } });

    test('the model list says so', async ({ app: page }) => {
      await page.route('**/desk/v1/models*', (r) => r.fulfill(answer));
      await page.reload();
      await page.waitForSelector('body[data-ready="1"]');
      await page.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((b) => b.click()));
      await page.locator('#model-btn').click();
      await expect(page.locator('#model-list')).toContainText(said);
      await expect(page.locator('#model-list button', { hasText: 'Try again' })).toBeVisible();
    });
  });

// (the review of 764)
const free = { id: 'zed-free', name: 'Zed Free', type: 'chat', cost: { text: { input: { price: 0 }, output: { price: 0 } } }, api: { 'chat-completions': true } };
// the real site is kept out from the first page on: with a connection (as on GitHub) its list came then and was kept for the next start
const sealed = { page: async ({ page }, use) => (await zen(page, () => false), await use(page)) };
const zen = (page, up) => page.route('https://opencode.ai/zen/v1/models', (r) => (up() ? r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify({ data: [free] }) }) : r.abort()));
test.describe('only the free models, without a connection', () => {
  test.use({ ...sealed, appSettings: { apiKey: '', zenFreeMigrated: true, prefs: { zenFree: true } } });

  test('the model list says so, and Try again gets them', async ({ app: page }) => {
    let up = false;
    await zen(page, () => up);
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((b) => b.click()));
    await page.locator('#model-btn').click();
    await expect(page.locator('#model-list')).toContainText('The list of models did not come');
    up = true;
    await page.locator('#model-list button', { hasText: 'Try again' }).click();
    await expect(page.locator('#model-list')).toContainText('Zed Free');
  });
});
test.describe('the free models beside a key', () => {
  test.use({ ...sealed, appSettings: { apiKey: 'good', zenFreeMigrated: true, prefs: { zenFree: true } } });

  test('a free one that is picked stays picked when only their list does not come', async ({ app: page }) => {
    let up = true;
    await zen(page, () => up);
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.locator('#model-btn').click();
    await page.locator('#model-list .model-item', { hasText: 'Zed Free' }).click();
    await expect(page.locator('#model-name')).toHaveText('Zed Free');
    up = false;
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('body[data-ready="1"]');
    await page.waitForTimeout(1500);
    await expect(page.locator('#model-name')).toHaveText('Zed Free');
  });
});
test('a list that comes with nothing in it: the model list says so', async ({ app: page }) => {
  await page.route('**/v1/models*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[]}' }));
  await page.evaluate(() => Object.keys(localStorage).filter((k) => /model/i.test(k)).forEach((k) => localStorage.removeItem(k)));
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await page.locator('#model-btn').click();
  await expect(page.locator('#model-list')).toContainText('it is empty');
});
test('the list is asked for again by itself: the start screen is not drawn anew under your fingers', async ({ app: page }) => {
  let n = 0;
  await page.route('**/v1/models*', (r) => (n++, r.abort()));
  await page.reload();
  await page.waitForSelector('body[data-ready="1"]');
  await expect.poll(() => n).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  const was = n;
  await page.evaluate(() => (globalThis.__start = document.querySelector('#messages .empty')));
  await expect.poll(() => n, { timeout: 15000 }).toBeGreaterThan(was);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => globalThis.__start.isConnected)).toBe(true);
});

for (const width of [412, 360])
  test(`no field sticks out of its card in the settings, ${width} px`, async ({ app: page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openAccount(page);
    await page.locator(SET).getByRole('button', { name: /Account & models/ }).click();
    const out = await page.evaluate(() => {
      const bad = [];
      let cards = 0;
      for (const card of document.querySelectorAll('#settings-sheet .conn-card')) {
        for (let d = card; d; d = d.parentElement) d.tagName === 'DETAILS' && (d.open = true);
        card.querySelectorAll('[hidden]').forEach((x) => (x.hidden = false));
        const c = card.getBoundingClientRect();
        if (!c.width) continue;
        cards++;
        for (const f of card.querySelectorAll('input,select,textarea,button')) {
          const r = f.getBoundingClientRect();
          if (r.width && (r.right > c.right + 1 || r.left < c.left - 1)) bad.push(`${f.id || f.className} by ${Math.round(r.right - c.right)}`);
        }
      }
      return { bad, cards };
    });
    expect(out.cards).toBeGreaterThan(2);
    expect(out.bad).toEqual([]);
  });

test.describe('the largest text on a small phone', () => {
  test.use({ appSettings: { prefs: { textSize: 'xl' } }, viewport: { width: 360, height: 700 } });

  test('the buttons that open character sites keep their words inside', async ({ app: page }) => {
    await page.evaluate(() => document.querySelector('#open-personas').click());
    await page.locator('#personas-sheet button', { hasText: 'Roleplay' }).first().click();
    await page.evaluate(() => document.querySelectorAll('.browse-row, .browse-row button').forEach((b) => (b.hidden = false))); // shown in the Android app
    await expect(page.locator('#botbooru-browse')).toBeVisible();
    const over = await page.locator('.browse-row button').evaluateAll((l) => l.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.innerText));
    expect(over).toEqual([]);
  });
});
