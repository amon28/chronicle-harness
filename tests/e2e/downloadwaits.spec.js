import { test, expect } from './helpers.js';

// a model download that waits for the network, or for Wi-Fi: its row says so, no next file begins over mobile data by
// itself, and how it ended is said in a notification when the app is not on screen. The waiting itself is Java's
// (SplitDownloadTest, DownloadNetTest); here a stand-in ModelStore says what the phone would.
const fakes = () => {
  const GB = 1024 ** 3;
  const subs = {};
  const files = [];
  const partial = [];
  globalThis.__asked = [];
  globalThis.__notes = [];
  globalThis.__emit = (name, e) => [...(subs[name] || [])].forEach((fn) => fn(e));
  globalThis.__partial = partial;
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 12 * GB, availMem: 6 * GB, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 80 * GB, opencl: true }),
    addListener: async (name, fn) => ((subs[name] ||= []).push(fn), { remove: async () => (subs[name] = subs[name].filter((f) => f !== fn)) }),
    download: async (o) => void globalThis.__asked.push(o),
    cancel: async ({ id }) => setTimeout(() => globalThis.__emit('finished', { id, ok: false, cancelled: true, error: 'cancelled', unmetered: true }), 0),
    remove: async ({ name }) => void partial.splice(0, partial.length, ...partial.filter((f) => f.name !== name)),
    list: async () => ({ models: files.slice(), partial: partial.slice() }),
    temp: async () => ({ bytes: 0, items: [] }),
  };
  globalThis.__ocmKeepAlive = { start: async () => {}, update: async () => {}, stop: async () => {}, requestPermission: async () => ({ granted: true }), notify: async (o) => globalThis.__notes.push(o), clear: async () => {}, addListener: async () => ({ remove() {} }), pendingActions: async () => ({ actions: [] }), status: async () => ({ running: true }) };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};
const openOnDevice = async (app) => {
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
};
const emit = (app, name, e) => app.evaluate(([n, x]) => globalThis.__emit(n, x), [name, e]);

test('the row says what a download waits for, and Pause leaves it to be resumed or deleted', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-text-list .od-row[data-id="gemma-4-e2b"]');
  await row.locator('.od-acts .ghost-btn').first().click();
  const [o] = await app.evaluate(() => globalThis.__asked);
  expect(o.unmetered).toBeUndefined(); // your tap: the network of that moment counts
  await emit(app, 'progress', { id: o.id, done: o.size / 4, total: o.size });
  await expect(row.locator('.od-size')).toHaveText(/25%$/);
  await emit(app, 'waiting', { id: o.id, for: 'network' });
  await expect(row.locator('.od-size')).toHaveText(/25% · waiting for the network$/);
  await emit(app, 'waiting', { id: o.id, for: 'unmetered' });
  await expect(row.locator('.od-size')).toContainText('waiting for Wi-Fi – to use this network, tap Pause and start it again');
  await emit(app, 'waiting', { id: o.id, for: '' });
  await expect(row.locator('.od-size')).toHaveText(/25%$/);
  await emit(app, 'waiting', { id: o.id, for: 'unmetered' });
  await app.evaluate((f) => globalThis.__partial.push(f), { name: o.name, bytes: o.size / 4 });
  await row.getByText('Pause', { exact: true }).click();
  await expect(row.getByText(/Resume · .* to go/)).toBeVisible();
  await expect(row.locator('.od-size')).not.toContainText('waiting');
  app.once('dialog', (d) => d.accept());
  await row.getByText(/Delete the .* downloaded/).click();
  await expect(row.getByText(/⬇ Download/)).toBeVisible();
});

test("a model's next file goes by the network its first one began on", async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet [data-tab="image"]');
  const row = app.locator('#od-image-list .od-row[data-id="dit-zimage-turbo"]');
  for (const unmetered of [true, false]) {
    await app.evaluate(() => (globalThis.__asked.length = 0));
    await row.locator('.od-acts .ghost-btn', { hasText: /Download|Resume/ }).first().click();
    await expect.poll(() => app.evaluate(() => globalThis.__asked.length)).toBe(1);
    const first = await app.evaluate(() => globalThis.__asked[0]);
    expect(first.unmetered).toBeUndefined();
    await emit(app, 'finished', { id: first.id, ok: true, unmetered });
    await expect.poll(() => app.evaluate(() => globalThis.__asked.length)).toBe(2);
    const second = await app.evaluate(() => globalThis.__asked[1]);
    expect(second.unmetered).toBe(unmetered);
    await emit(app, 'waiting', { id: second.id, for: 'unmetered' });
    await expect(row.locator('.od-size')).toContainText('waiting for Wi-Fi');
    await row.getByText('Pause', { exact: true }).click();
    await expect(row.getByText('Pause', { exact: true })).toHaveCount(0);
  }
});

test('how a download ended is a notification when the app is not on screen', async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const row = app.locator('#od-text-list .od-row[data-id="gemma-4-e2b"]');
  const start = async () => {
    await row.locator('.od-acts .ghost-btn').first().click();
    return app.evaluate(() => globalThis.__asked.at(-1));
  };
  const notes = () => app.evaluate(() => globalThis.__notes.filter((n) => n.kind === 'download').map((n) => `${n.title} | ${n.body}`));
  let o = await start();
  await emit(app, 'finished', { id: o.id, ok: false, error: 'the disk is full' });
  await expect(row.getByText(/⬇ Download/)).toBeVisible();
  expect(await notes()).toEqual([]); // on screen: the toast is enough
  o = await start();
  await app.evaluate(() => (globalThis.__away = true));
  await emit(app, 'finished', { id: o.id, ok: false, error: 'it began on Wi-Fi and only mobile data is there' });
  await expect.poll(notes).toEqual([expect.stringMatching(/^❌ Download stopped \| .*: it began on Wi-Fi/)]);
  await app.evaluate(() => (globalThis.__away = false));
  o = await start();
  await app.evaluate(() => (globalThis.__away = true));
  await emit(app, 'finished', { id: o.id, ok: false, cancelled: true, error: 'cancelled' }); // the notification's own Stop
  await app.evaluate(() => (globalThis.__away = false));
  o = await start();
  await app.evaluate(() => (globalThis.__away = true));
  await emit(app, 'finished', { id: o.id, ok: true, path: '/models/x' });
  await expect.poll(notes).toEqual([expect.anything(), expect.stringMatching(/^✅ Download ready \| .* is ready/)]);
});

test('an NPU build and an upscaler say what they wait for, and have a Pause of their own', async ({ app }) => {
  await app.addInitScript(fakes);
  // the upscalers' list is there only with an image engine that can upscale
  await app.addInitScript(() => (globalThis.__ocmLocalDream = new Proxy({ upscale: async () => ({}), addListener: async () => ({ remove() {} }) }, { get: (o, k) => (k === 'then' ? undefined : o[k] || (async () => ({}))) })));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  await app.click('#models-sheet [data-tab="image"]');
  const line = app.locator('#od-image-list .od-row[data-id="sd-qteamix"] .od-npu');
  await line.locator('button').click();
  await expect.poll(() => app.evaluate(() => globalThis.__asked.length)).toBe(1);
  const npu = await app.evaluate(() => globalThis.__asked[0]);
  await emit(app, 'progress', { id: npu.id, done: npu.size / 4, total: npu.size });
  await emit(app, 'waiting', { id: npu.id, for: 'unmetered' });
  const waits = 'NPU build 25% · waiting for Wi-Fi – to use this network, tap Pause and start it again';
  await expect(line.locator('.od-npu-status')).toHaveText(waits);
  // the list drawn again (another download began): the reason is still there, though nothing more comes in to say it
  const up = app.locator('#od-up-list .od-row[data-id="up-anime"]');
  await emit(app, 'finished', { id: 'gemma-4-e2b', ok: false, cancelled: true });
  await expect(line.locator('.od-npu-status')).toHaveText(waits);
  await app.evaluate((n) => globalThis.__partial.push({ name: n.name, bytes: n.size / 4 }), npu);
  await line.getByText('Pause', { exact: true }).click();
  await expect(line.getByText('⚡ Resume the NPU build · 756 MB to go')).toBeEnabled();

  await up.locator('.od-acts button').click();
  await expect.poll(() => app.evaluate(() => globalThis.__asked.length)).toBe(2);
  const u = await app.evaluate(() => globalThis.__asked[1]);
  await emit(app, 'waiting', { id: u.id, for: 'unmetered' });
  await expect(up.locator('.od-size')).toHaveText('0% · waiting for Wi-Fi – to use this network, tap Pause and start it again');
  await up.getByText('Pause', { exact: true }).click();
  await expect(up.getByText('⬇ Download 8 MB')).toBeEnabled();
});

test("a LoRA from Civitai that waits is said: its line knows only what came in", async ({ app }) => {
  await app.addInitScript(fakes);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openOnDevice(app);
  const toast = app.locator('.toast', { hasText: 'LoRA download' });
  await expect.poll(() => emit(app, 'waiting', { id: 'civ-7', for: 'unmetered' }).then(() => toast.count())).toBeGreaterThan(0);
  await expect(toast.last()).toContainText('waiting for Wi-Fi. To use this network, tap Stop, then Download.');
});
