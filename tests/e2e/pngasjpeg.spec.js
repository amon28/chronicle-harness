import { test, expect } from './helpers.js';

// A picture made on the phone is a PNG of a megabyte or more, kept twice: in the chat's files (images/) and again under
// the reply. The one under the reply is a JPEG now, as roleplay pictures already were; the file stays the exact PNG.
test.use({ appSettings: { prefs: { tools: true }, ondevice: { installed: { 'sd-anythingv5': { at: 1, bytes: 1191044427 } } } } });

/** Starts the app with a phone that draws this kind of picture. */
const begin = async (app, kind = 'photo') => {
  await app.addInitScript((kind) => {
    const none = async () => ({ remove: async () => {} });
    globalThis.__ocmModelStore = {
      addListener: none,
      device: async () => ({ totalMem: 12e9, availMem: 6e9, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 80e9, opencl: true }),
      list: async () => ({ models: [{ name: 'sd-anythingv5', bytes: 1191044427, folder: true }] }),
      temp: async () => ({ bytes: 0, items: [] }),
    };
    const draw = () => {
      const c = document.createElement('canvas');
      c.width = c.height = 640;
      const g = c.getContext('2d');
      const d = g.createImageData(640, 640);
      let x = 1;
      for (let i = 0; i < d.data.length; i += 4) {
        x = (x * 1103515245 + 12345) % 2147483648; // grain, as a drawn picture has: a big PNG
        const n = kind === 'small' ? 0 : (x >> 16) % 24;
        const p = i / 4;
        d.data.set([90 + n + (p % 640) / 8, 120 + n, 60 + n + p / 6400, 255], i);
      }
      if (kind === 'see-through') d.data[4 * 1234 + 3] = 128; // one pixel is enough
      g.putImageData(d, 0, 0);
      return c.toDataURL('image/png').split(',')[1];
    };
    globalThis.__ocmLocalDream = {
      addListener: none,
      status: async () => ({ running: false, model: '' }),
      stop: async () => {},
      embeddings: async () => ({ embeddings: [] }),
      listLoras: async () => ({ loras: [] }),
      generate: async (o) => ({ png: (globalThis.__png = draw()), width: o.width, height: o.height, seed: 42, ms: 1000, backend: 'cpu' }),
    };
  }, kind);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const viaTool = async (app) => {
  await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse"}]]');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS:', { timeout: 20000 });
};
const viaMenu = async (app) => {
  await app.fill('#input', 'tell me about a garden');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-child .msg-actions'), null, { timeout: 20000 });
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-picture');
};
/** What is kept: the picture under the reply (its name, path and kind) and the file in images/. */
const kept = async (app) => {
  const img = app.locator('.shown-images img').last();
  await expect(img).toBeVisible({ timeout: 20000 });
  await expect.poll(() => img.evaluate((i) => i.naturalWidth)).toBe(640);
  const path = await img.evaluate((i) => i.title);
  await img.click();
  const title = app.locator('#preview-title');
  await expect(title).toHaveText(/image-42/);
  await expect.poll(() => inFiles(app, path)).toBe(true); // the drawn picture, byte for byte
  return app.evaluate(
    (path) => {
      const src = document.querySelector('#preview-img').src;
      const png = 'data:image/png;base64,' + globalThis.__png;
      return { path, name: document.querySelector('#preview-title').textContent, kind: /^data:(image\/\w+)/.exec(src)[1], exact: src === png, share: src.length / png.length };
    },
    path,
  );
};
const inFiles = (app, path) =>
  app.evaluate(
    (path) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const files = q.result.transaction('wsfiles').objectStore('wsfiles');
          const keys = files.getAllKeys();
          keys.onsuccess = () => {
            const key = keys.result.find((k) => k[1] === path);
            if (!key) return res(false);
            const f = files.get(key);
            f.onsuccess = () => {
              const want = atob(globalThis.__png);
              const d = f.result.data;
              res(d.length === want.length && d.every((b, i) => b === want.charCodeAt(i)));
            };
          };
        };
      }),
    path,
  );

for (const [way, make] of [['make_image', viaTool], ['Picture this', viaMenu]]) {
  test(`${way}: the chat's copy is a small JPEG, called one; the file in images/ is the exact PNG`, async ({ app }) => {
    await begin(app);
    await make(app);
    const k = await kept(app);
    console.log(`COUNT ${way}: the chat's copy is ${Math.round(k.share * 100)}% of the PNG`);
    expect(k).toMatchObject({ kind: 'image/jpeg', name: 'image-42.jpg', path: 'images/image-42.png' });
    expect(k.share).toBeLessThan(0.5);
  });
  test(`${way}: a see-through picture stays exact`, async ({ app }) => {
    await begin(app, 'see-through');
    await make(app);
    expect(await kept(app)).toMatchObject({ kind: 'image/png', name: 'image-42.png', exact: true });
  });
}

test('a small picture stays as it is', async ({ app }) => {
  await begin(app, 'small');
  await viaTool(app);
  expect(await kept(app)).toMatchObject({ kind: 'image/png', name: 'image-42.png', exact: true });
});

test('switched off, it is as before: the PNG', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('speed:png-as-jpeg', '0'));
  await begin(app);
  await viaTool(app);
  expect(await kept(app)).toMatchObject({ kind: 'image/png', name: 'image-42.png', exact: true });
  await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
  await viaMenu(app);
  await expect(app.locator('.msg.assistant').last().locator('.shown-images img')).toHaveCount(1, { timeout: 20000 });
  expect(await kept(app)).toMatchObject({ kind: 'image/png', exact: true });
});
