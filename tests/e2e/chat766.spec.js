import { test, expect, send } from './helpers.js';
// a bug hunt in the chat, the models, the mods and the look (decision 766)

test.describe('the Context sheet higher than the screen', () => {
  test.use({ viewport: { width: 360, height: 640 }, appSettings: { prefs: { textSize: 'xl', tools: true } } });
  test('“Compact now” and “Inspect the prompt” are under the rest, not in a second column beside the screen', async ({ app }) => {
    await app.locator('#ctx-btn').click();
    await expect(app.locator('#ctx-sheet')).toHaveClass(/open/);
    for (const id of ['#ctx-compact', '#ctx-inspect']) {
      await app.locator(id).scrollIntoViewIfNeeded();
      const b = await app.locator(id).boundingBox();
      expect(b.x, id).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, id).toBeLessThanOrEqual(360);
    }
    expect(await app.evaluate(() => document.querySelector('#ctx-sheet .sheet-card').scrollWidth)).toBeLessThanOrEqual(360);
  });
});

const rewind = async (app, n) => {
  await app.locator('.msg.user').nth(n).locator('.act-more').click();
  await app.click('#mm-rewind');
  await app.click('#mm-rewind-chat');
};
const pencil = (app, n) => app.locator('.msg.user').nth(n).locator('.act[title="Edit"]');
test('Rewind: the words are in the box and stored before the chat is saved, not in a chat opened meanwhile', async ({ app }) => {
  await send(app, 'first question');
  await send(app, 'second question');
  await app.fill('#input', 'half typed');
  // (a chat that is saved slowly)
  await app.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) {
      const r = put.apply(this, a);
      if (this.name === 'conversations') (function on(s, n) { if (n) s.get('x').onsuccess = () => on(s, n - 1); })(this, 4000);
      return r;
    };
  });
  await rewind(app, 1);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://new'));
  await expect(app.locator('.msg.user')).toHaveCount(0);
  await app.waitForTimeout(3000);
  await expect(app.locator('#input')).toHaveValue('');
  expect(await app.evaluate(() => localStorage.getItem('ocm_chatstate') || '')).toContain('second question');
});
test('Rewind to the message you are editing does not put it in the box twice', async ({ app }) => {
  await send(app, 'one');
  await pencil(app, 0).click();
  await app.fill('#input', 'one, changed');
  await rewind(app, 0);
  await expect(app.locator('.msg.user')).toHaveCount(0);
  await expect(app.locator('#input')).toHaveValue('one, changed');
});
for (const changed of [false, true])
  test(`Rewind to the message you are editing${changed ? ', changed' : ''}: its words stay when you leave the chat, and after a restart`, async ({ app }) => {
    await send(app, 'one');
    await send(app, 'two');
    await app.fill('#input', 'half typed');
    await pencil(app, 1).click();
    if (changed) await app.fill('#input', 'two, changed');
    await rewind(app, 1);
    await expect(app.locator('.msg.user')).toHaveCount(1);
    const words = `two${changed ? ', changed' : ''}\n\nhalf typed`;
    await expect(app.locator('#input')).toHaveValue(words);
    await expect(app.locator('#edit-bar')).toBeHidden(); // (there is no message any more that sending would change)
    const back = async () => {
      await app.evaluate(() => document.querySelector('.conv-item .conv-title').click());
      await expect(app.locator('.msg.user')).toHaveCount(1);
      await expect(app.locator('#input')).toHaveValue(words);
    };
    await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://new'));
    await expect(app.locator('.msg.user')).toHaveCount(0);
    await back();
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await back();
  });
test('Rewind while you edit a message further up leaves the edit as it is; the words come behind it', async ({ app }) => {
  await send(app, 'one');
  await send(app, 'two');
  await app.fill('#input', 'half typed');
  await pencil(app, 0).click();
  await app.fill('#input', 'one, changed');
  await rewind(app, 1);
  await expect(app.locator('.msg.user')).toHaveCount(1);
  await expect(app.locator('#input')).toHaveValue('one, changed');
  await app.click('#edit-cancel');
  await expect(app.locator('#input')).toHaveValue('two\n\nhalf typed');
});

for (const [what, url] of [['a tapped “reply ready” notification', 'chronicle://open?conv=aaa&reply=1'], ['the “New chat” shortcut', 'chronicle://new'], ['a character’s own shortcut', 'chronicle://talk?persona=general']])
  test(`${what} over an editor with something unsaved asks first`, async ({ app }) => {
    await app.evaluate(
      () =>
        new Promise((res) => {
          indexedDB.open('chronicle').onsuccess = (e) => {
            const t = e.target.result.transaction('conversations', 'readwrite');
            t.objectStore('conversations').put({ id: 'aaa', title: 'Harbour', personaId: 'general', createdAt: 1, updatedAt: 1, messages: [{ role: 'user', content: 'hi', at: 1 }, { role: 'assistant', content: 'Hello there', at: 2 }] });
            t.oncomplete = () => (e.target.result.close(), res());
          };
        }),
    );
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.click('#persona-new');
    await app.fill('#pe-name', 'Mira');
    await app.waitForTimeout(500); // (an editor fills some fields a moment later: guardForm)
    const link = () => app.evaluate((u) => void globalThis.__ocmDeepLink(u), url);
    await link();
    await expect(app.locator('#choose-sheet')).toContainText('Discard your changes?');
    await app.locator('#choose-sheet button', { hasText: 'Keep editing' }).click();
    await expect(app.locator('#persona-editor')).toHaveClass(/open/);
    await expect(app.locator('#pe-name')).toHaveValue('Mira');
    await link();
    await app.locator('#choose-sheet button', { hasText: 'Discard' }).click();
    await expect(app.locator('.sheet.open')).toHaveCount(0);
    if (url.includes('conv=')) await expect(app.locator('#messages')).toContainText('Hello there');
    // nothing unsaved: at once, as before
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await link();
    await expect(app.locator('.sheet.open')).toHaveCount(0);
  });

test('✎ tapped again on the message you are editing leaves what you changed', async ({ app }) => {
  await send(app, 'first words');
  const pencil = app.locator('.msg.user .act[title="Edit"]');
  await pencil.click();
  await app.fill('#input', 'first words, and many more');
  await pencil.click();
  await expect(app.locator('#input')).toHaveValue('first words, and many more');
  await expect(app.locator('#edit-bar')).toBeVisible();
  await app.click('#edit-cancel');
  await expect(app.locator('#input')).toHaveValue('');
  await pencil.click();
  await expect(app.locator('#input')).toHaveValue('first words');
});

for (const [w, textSize] of [[412, 'm'], [320, 'xl']])
  test.describe(`${w} wide, text ${textSize}`, () => {
    test.use({ viewport: { width: w, height: 760 }, appSettings: { prefs: { textSize } } });
    test('the line of “On-device models” in the model list stays on its card', async ({ app }) => {
      await app.addInitScript(() => {
        globalThis.__ocmModelStore = { device: async () => ({ totalMem: 8e9, availMem: 3e9, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 8e10 }), addListener: async () => ({ remove() {} }), list: async () => ({ models: [] }), temp: async () => ({ bytes: 0, items: [] }) };
        globalThis.__ocmLocalLlm = { addListener: async () => ({ remove() {} }) };
      });
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
      await app.click('#model-btn');
      await app.locator('#model-sheet button', { hasText: 'Local' }).first().click();
      const inside = (box, inner) => app.evaluate(([box, inner]) => { const r = document.createRange(); r.selectNodeContents(document.querySelector(inner)); return document.querySelector(box).getBoundingClientRect().right - r.getBoundingClientRect().right; }, [box, inner]);
      await expect(app.locator('#model-local-manage')).toBeVisible();
      await app.waitForTimeout(400);
      expect(await inside('#model-local-manage', '#model-local-manage small')).toBeGreaterThan(0);
    });
    test('a model with a long name stays in the box of the prompt creator', async ({ app }) => {
      await app.click('#menu-btn');
      await app.click('#open-personas');
      await app.click('#persona-new');
      await app.waitForTimeout(400);
      const over = await app.evaluate(() => { const s = document.querySelector('#pe-gen-model'); s.append(new Option('A model with a very long name indeed, by a maker with a long name')); return document.querySelector('.gen-box').getBoundingClientRect().right - s.getBoundingClientRect().right; });
      expect(over).toBeGreaterThan(0);
    });
  });
