// Decision 744: closing the skill editor keeps what was typed: Close, Back, a tap outside, the app closed.
import { test, expect } from './helpers.js';

const skill = (id, name, more = {}) => ({ id, name, description: `About ${name}.`, instructions: 'First line.\nSecond line.', files: { 'style.md': 'Soft light.', 'other.md': 'Other.' }, enabled: true, createdAt: 1, updatedAt: 1, source: 'mine', ...more });
test.use({ appSettings: { agentSkills: [skill('s1', 'ink-style'), skill('s2', 'other-one')], prefs: { tools: true } } });
const item = (app, name = 'ink-style') => app.locator('#askill-list .skill-item', { hasText: name });
const openSkills = (app) => app.evaluate(() => document.querySelector('#open-askills').click());
const file = (app, name = 'style.md') => item(app).locator('.skill-file', { hasText: name });
const text = (app) => item(app).locator('.skill-file-text');
const start = async (app) => {
  await openSkills(app);
  await item(app).locator('summary').click();
};
const again = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const drafts = (app) => app.evaluate(() => localStorage.getItem('ocm_skilldrafts'));

/** Android's side of the app's Back button (as in formskept.spec.js). */
const native = () => {
  globalThis.androidBridge = { postMessage() {} };
  addEventListener('unhandledrejection', (e) => /not implemented on android/.test(e.reason?.message) && e.preventDefault());
  const on = {};
  const m = (names, rtype = 'promise') => names.map((name) => ({ name, rtype }));
  globalThis.__back = async () => {
    for (const f of on.backButton || []) await f({ canGoBack: false });
  };
  globalThis.Capacitor = {
    PluginHeaders: [{ name: 'App', methods: [...m(['addListener'], 'callback'), ...m(['removeListener', 'minimizeApp', 'exitApp', 'getInfo', 'getLaunchUrl', 'getState'])] }],
    nativeCallback: (plugin, method, o, cb) => (method === 'addListener' && (on[o.eventName] ||= []).push(cb), 'cb'),
    nativePromise: async (plugin, method) => (method === 'getInfo' ? { build: '1' } : {}),
  };
};

test('Close keeps the text and says so; opened again it is there; Save ends it', async ({ app }) => {
  await start(app);
  await file(app).click();
  await text(app).fill('Hard rim light.');
  await item(app).locator('.skill-file-close').click();
  await expect(app.locator('#toast')).toContainText('style.md is not saved. What you typed is kept');
  await expect(text(app)).toHaveCount(0);
  await expect(file(app)).toHaveText('📄 style.md – not saved');
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light.');
  await expect(item(app).locator('.skill-file-draft')).toContainText('What you typed here before; it is not saved.');
  await item(app).locator('.skill-file-save').click();
  await expect(item(app).locator('.skill-file-draft')).toHaveCount(0);
  await item(app).locator('.skill-file-close').click();
  await expect(file(app)).toHaveText('📄 style.md');
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light.');
  expect(await drafts(app)).toBe(null);
});
test('a tap outside, Back and the app closed keep it; Throw it away gives the file as it is', async ({ app }) => {
  await app.addInitScript(native);
  await again(app);
  await start(app);
  await file(app).click();
  await text(app).fill('Hard rim light.');
  await app.evaluate(() => globalThis.__back());
  await expect(app.locator('#askills-sheet.open')).toHaveCount(0);
  await openSkills(app);
  await expect(text(app)).toHaveValue('Hard rim light.');
  await app.mouse.click(200, 5);
  await expect(app.locator('#askills-sheet.open')).toHaveCount(0);
  await again(app);
  await openSkills(app);
  await expect(item(app)).toContainText('You typed something here that is not saved yet');
  await expect(item(app, 'other-one')).not.toContainText('not saved yet');
  await item(app).locator('summary').click();
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light.');
  await item(app).locator('.skill-file-undo').click();
  await expect(text(app)).toHaveValue('Soft light.');
  await expect(item(app).locator('.skill-file-draft')).toHaveCount(0);
  await item(app).locator('.skill-file-close').click();
  await expect(file(app)).toHaveText('📄 style.md');
  expect(await drafts(app)).toBe(null);
});
test('a new file, and the description and instructions, after the app was closed', async ({ app }) => {
  await start(app);
  await item(app).locator('textarea').first().fill('Written by me.');
  await item(app).locator('.skill-file-new').click();
  await item(app).locator('.skill-file-name').fill('poses.md');
  await text(app).fill('Sitting.');
  await app.waitForTimeout(600);
  await again(app);
  await start(app);
  await expect(item(app).locator('textarea').first()).toHaveValue('Written by me.');
  await item(app).locator('.skill-file-new').click();
  await expect(item(app).locator('.skill-file-name')).toHaveValue('poses.md');
  await expect(text(app)).toHaveValue('Sitting.');
  await item(app).locator('.skill-file-save').click();
  await expect(file(app, 'poses.md')).toHaveCount(1);
  await item(app).locator('.skill-undo').click();
  await expect(item(app).locator('textarea').first()).toHaveValue('First line.\nSecond line.');
  await expect(item(app).locator('.skill-undo')).toBeHidden();
  expect(await drafts(app)).toBe(null);
});
test('the file changed or was deleted meanwhile: said, and not written over without a question', async ({ app }) => {
  const seen = [];
  let yes = false;
  app.on('dialog', (d) => (seen.push(d.message()), yes ? d.accept() : d.dismiss()));
  await start(app);
  await file(app).click();
  await text(app).fill('Mine.');
  await file(app, 'other.md').click();
  await text(app).fill('Mine too.');
  await item(app).locator('.skill-file-close').click();
  // as if the assistant had written it while the app was closed
  await app.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ocm_skilldrafts'));
    d.s1['style.md'].was = '5:other';
    d.s1['gone.md'] = { ...d.s1['other.md'], name: 'gone.md' };
    localStorage.setItem('ocm_skilldrafts', JSON.stringify(d));
    localStorage.setItem('ocm_words_at', Date.now() + 1000);
  });
  await again(app);
  await start(app);
  await file(app).click();
  await expect(text(app)).toHaveValue('Mine.');
  await expect(item(app).locator('.skill-file-draft')).toContainText('style.md changed meanwhile: Save asks before it replaces that.');
  await item(app).locator('.skill-file-save').click();
  expect(seen).toEqual(['style.md changed while you were writing. Replace it with yours?']);
  await expect(item(app).locator('.skill-file-draft')).toHaveCount(1);
  yes = true;
  await item(app).locator('.skill-file-save').click();
  await expect(app.locator('#toast')).toContainText('Saved style.md');
  await file(app, 'gone.md – deleted, your text is kept').click();
  await expect(item(app).locator('.skill-file-name')).toHaveValue('gone.md');
  await expect(text(app)).toHaveValue('Mine too.');
  await item(app).locator('.skill-file-save').click();
  await expect(file(app, 'gone.md')).toHaveText('📄 gone.md');
  await expect(file(app, 'other.md')).toHaveText('📄 other.md – not saved');
  // a deleted skill takes what was typed in it along
  await item(app).locator('button', { hasText: /^Delete$/ }).click();
  expect(await drafts(app)).toBe(null);
});
// ---- review of 744 ----
test('Save, or Throw away, at once after the last key: nothing is left of the draft', async ({ app }) => {
  await start(app);
  await item(app).locator('textarea').first().fill('Written by me.');
  await item(app).evaluate((d) => [...d.querySelectorAll('button')].find((b) => b.textContent === 'Save').click());
  await expect(item(app)).not.toContainText('not saved yet');
  expect(await drafts(app)).toBe(null);
  await app.waitForTimeout(600);
  expect(await drafts(app)).toBe(null);
  // two in one go: the second one is Delete, and what is typed in another skill stays
  await item(app).locator('summary').click();
  await app.evaluate(() => {
    const type = (name) => {
      const t = [...document.querySelectorAll('#askill-list .skill-item')].find((d) => d.textContent.includes(name)).querySelector('textarea');
      t.value = 'Typed in ' + name;
      t.dispatchEvent(new Event('input'));
    };
    globalThis.confirm = () => true;
    type('other-one');
    type('ink-style');
    [...[...document.querySelectorAll('#askill-list .skill-item')].find((d) => d.textContent.includes('ink-style')).querySelectorAll('button')].find((b) => b.textContent === 'Delete').click();
  });
  expect(Object.keys(JSON.parse(await drafts(app)))).toEqual(['s2']);
});
test('written down while you go on typing, not only at a pause', async ({ app }) => {
  await start(app);
  await item(app).locator('textarea').first().focus();
  for (let i = 0; i < 12; i++) {
    await app.keyboard.type('word ');
    await app.waitForTimeout(100);
  }
  expect(await drafts(app)).toContain('word word');
});
test('the storage is full: the draft is kept by the database; with that full too it says "until the app closes"', async ({ app }) => {
  await app.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (k === 'ocm_skilldrafts') throw new DOMException('full', 'QuotaExceededError');
      return set.call(this, k, v);
    };
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, k) {
      if (k === 'unsent' && globalThis.__full) throw new DOMException('full', 'QuotaExceededError');
      return put.call(this, v, k);
    };
  });
  await again(app);
  await start(app);
  await file(app).click();
  await text(app).fill('Hard rim light.');
  await item(app).locator('.skill-file-close').click();
  await expect(app.locator('#toast')).toContainText('What you typed is kept: open it again');
  await app.waitForTimeout(300);
  await again(app);
  await start(app);
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light.');
  await app.evaluate(() => (globalThis.__full = true));
  await text(app).fill('Hard rim light, and more.');
  await app.waitForTimeout(700);
  await item(app).locator('.skill-file-close').click();
  await expect(app.locator('#toast')).toContainText('What you typed is kept until the app closes: open it again');
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light, and more.');
  await app.evaluate(() => (globalThis.__full = false));
  await item(app).locator('.skill-file-save').click();
  await expect(app.locator('#toast')).toContainText('Saved style.md');
  await app.waitForTimeout(300);
  await again(app);
  await start(app);
  await file(app).click();
  await expect(text(app)).toHaveValue('Hard rim light, and more.');
  await expect(item(app).locator('.skill-file-draft')).toHaveCount(0);
});
