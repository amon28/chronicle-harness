import { test, expect, MOCK } from './helpers.js';

// Decision 500 (owner: "pressing save on this takes a long time … I set context to 60k but why in the model picker it
// shows 33k?"): Save closes at once, the model list is read after it; a context typed for an endpoint beats the one its
// model list states, and an empty field lets the list say it.
const PV = (id, path, extra = {}) => ({ id, kind: 'openai', name: 'OpenAI-compatible', baseUrl: MOCK + path, apiKey: '', auth: 'bearer', via: 'native', models: '', context: 32768, tools: true, vision: false, enabled: true, ...extra });
test.use({ appSettings: { providers: [PV('pvL', '/localpc/v1')] } });
// one at a time: a test here turns the mock endpoint's list off for everyone (/__localpc-down)
test.describe.configure({ mode: 'serial' });

async function editEndpoint(app, i) {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="account"]');
  await app.click('#open-providers');
  await app.locator('#prov-list .mcp-item').nth(i).locator('button[aria-label="Edit"]').click();
}
const chip = (app, name) => app.locator('#model-list .model-item', { hasText: name }).locator('.badge', { hasText: 'ctx' });

test('a typed context beats the server list, and an empty field lets it say it', async ({ app }) => {
  // the list says 32K, the field is empty: 33K in the picker
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('33K ctx', { timeout: 15000 });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await editEndpoint(app, 0);
  await expect(app.locator('#pv-context')).toHaveValue(''); // nothing typed yet: the server decides
  await app.fill('#pv-context', '60000');
  await app.click('#pv-save');
  await expect(app.locator('#toast')).toContainText(/saved|in the model picker/); // the list may answer before this is read
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('60K ctx', { timeout: 15000 });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  // shown again as typed; emptied, the server's figure is back
  await editEndpoint(app, 0);
  await expect(app.locator('#pv-context')).toHaveValue('60000');
  await app.fill('#pv-context', '');
  await app.click('#pv-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('33K ctx', { timeout: 15000 });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
});

// decision 502 (owner: "you didn't fix the local pc context?"): the server's list answered once (32K), then does not –
// the picker keeps its entry from that list, and that kept entry takes the context typed too
test('a model kept from an endpoint whose list no longer answers takes the typed context', async ({ app, request }) => {
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('33K ctx', { timeout: 15000 });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await request.get(MOCK + '/__localpc-down');
  await editEndpoint(app, 0);
  await app.fill('#pv-context', '60000');
  await app.click('#pv-save');
  await expect(app.locator('#toast')).toContainText(/saved|in the model picker/); // the list may answer before this is read
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('60K ctx', { timeout: 15000 });
  // and after a restart, from the cached list, before the endpoint is asked again
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#model-btn');
  await expect(chip(app, 'local-pc')).toHaveText('60K ctx', { timeout: 15000 });
});

// an endpoint whose model list answers after 6 s: Save is done long before (on its own – the browser's few connections
// to one server would make every other refresh in the same test wait behind it)
test.describe('a slow model list', () => {
  test.use({ appSettings: { providers: [PV('pvS', '/slowpc/v1')] } });
  test('Save does not wait for it', async ({ app }) => {
    await editEndpoint(app, 0);
    await app.fill('#pv-models', 'slow-pc');
    const t0 = Date.now();
    await app.click('#pv-save');
    await expect(app.locator('#toast')).toContainText('OpenAI-compatible saved – reading its models', { timeout: 3000 });
    await expect(app.locator('#prov-list')).toBeVisible({ timeout: 3000 });
    expect(Date.now() - t0).toBeLessThan(3000);
    await expect(app.locator('#toast')).toContainText('1 model in the model picker', { timeout: 15000 });
  });
});

// the owner: "ctx for it is now 90k, I hit save. still 33k here. Is it the favorite keeping cache?" – a favourite, an
// endpoint saved with a context before, a new one typed, seen in the Favorites tab
test.describe('a favourite', () => {
  test.use({ appSettings: { providers: [PV('pvL', '/localpc/v1', { context: 60000, contextSet: true })], favModels: ['pvL:local-pc'] } });
  test('shows the context typed last in the Favorites tab', async ({ app }) => {
    await app.click('#model-btn');
    await app.locator('.filter-chip.fav').click();
    await expect(chip(app, 'local-pc')).toHaveText('60K ctx', { timeout: 15000 });
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    await editEndpoint(app, 0);
    await app.fill('#pv-context', '90000');
    await app.click('#pv-save');
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    await app.click('#model-btn');
    await expect(app.locator('.filter-chip.fav')).toHaveClass(/active/);
    await expect(chip(app, 'local-pc')).toHaveText('90K ctx', { timeout: 15000 });
  });
});

// decision 507: the endpoint's other settings reach its kept models too, a removed endpoint leaves the picker, and a
// limit learned from an earlier refusal gives way to a context typed anew
const settingsNow = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const q = r.result.transaction('kv').objectStore('kv').get('settings');
          q.onsuccess = () => res(q.result);
        };
      }),
  );

test('Vision switched on while the endpoint does not answer reaches the model kept from its list', async ({ app, request }) => {
  await app.click('#model-btn');
  const eye = app.locator('#model-list .model-item', { hasText: 'local-pc' }).locator('.vision-toggle');
  await expect(eye).toHaveAttribute('aria-pressed', 'false');
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await request.get(MOCK + '/__localpc-down');
  await editEndpoint(app, 0);
  await app.check('#pv-vision');
  await app.click('#pv-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await app.click('#model-btn');
  await expect(eye).toHaveAttribute('aria-pressed', 'true', { timeout: 15000 });
  await expect(eye).not.toHaveClass(/own/); // from the endpoint's switch, not set on the row
});

test('a context typed anew replaces a limit learned from an earlier refusal', async ({ app }) => {
  await editEndpoint(app, 0);
  await app.fill('#pv-context', '60000');
  await app.click('#pv-save');
  await expect.poll(async () => (await settingsNow(app))?.providers?.[0]?.context).toBe(60000);
  // a limit was learned for it (as a "too long" refusal leaves it), then a bigger context is typed
  await app.evaluate(async () => {
    const s = await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const q = r.result.transaction('kv').objectStore('kv').get('settings');
        q.onsuccess = () => res(q.result);
      };
    });
    s.learnedLimits = { 'pvL:local-pc': 16000, 'other:x': 8000 };
    await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const tx = r.result.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(s, 'settings');
        tx.oncomplete = res;
      };
    });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await editEndpoint(app, 0);
  await app.fill('#pv-context', '90000');
  await app.click('#pv-save');
  await expect.poll(async () => (await settingsNow(app))?.learnedLimits).toEqual({ 'other:x': 8000 });
});

test.describe('the last endpoint removed, with no OpenCode Go key', () => {
  test.use({ appSettings: { apiKey: '', providers: [PV('pvL', '/localpc/v1')] } });
  test('its models leave the picker', async ({ app }) => {
    await app.click('#model-btn');
    await expect(app.locator('#model-list .model-item', { hasText: 'local-pc' })).toHaveCount(1, { timeout: 15000 });
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    app.on('dialog', (d) => d.accept());
    await app.click('#menu-btn');
    await app.click('#open-settings');
    // without a key Settings may open on its account page already
    if (await app.locator('.set-item[data-page="account"]').isVisible()) await app.click('.set-item[data-page="account"]');
    await app.click('#open-providers');
    await app.locator('#prov-list .mcp-item').nth(0).locator('button[aria-label="Edit"]').click();
    await app.click('#pv-delete');
    await expect(app.locator('#prov-list .mcp-item')).toHaveCount(0);
    await expect.poll(() => app.evaluate(() => JSON.parse(localStorage.getItem('ocm.cache.models') || '[]').length), { timeout: 15000 }).toBe(0);
  });
});
