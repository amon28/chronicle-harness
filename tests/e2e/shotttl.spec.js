import { test, expect } from './helpers.js';

// decision 518: "Screenshots taken by the agent while it worked should only be temporary and will be automatically
// deleted after some time."
const H = 3600 * 1000;
const seed = (H) =>
  new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const now = Date.now();
      const t = r.result.transaction(['conversations', 'messages', 'workspaces', 'wsfiles'], 'readwrite');
      const jpg = 'data:image/jpeg;base64,' + 'A'.repeat(8000);
      const call = (n) => ({ id: 'c' + n, name: 'browser', arguments: '{"action":"screenshot"}', status: 'done', result: `Screenshot. Saved as /workspace/output/screenshots/browser-shot1-${n}.jpg`, images: [{ url: jpg, path: `/workspace/output/screenshots/browser-shot1-${n}.jpg` }] });
      const messages = [
        { role: 'user', content: 'look at the site', at: now - 30 * H },
        { role: 'assistant', content: 'I looked.', at: now - 30 * H, rounds: [{ content: '', calls: [call(1)] }] },
        { role: 'user', content: 'and again', at: now - H },
        { role: 'assistant', content: 'Done.', at: now - H, rounds: [{ content: '', calls: [call(2)] }] },
      ];
      t.objectStore('conversations').put({ id: 'shot1', title: 'Browsing', createdAt: now - 30 * H, updatedAt: now - H, personaId: 'general', split: 1 });
      t.objectStore('messages').put(messages, 'shot1');
      t.objectStore('workspaces').put({ id: 'shot1', split: 1 });
      const f = (mtime) => ({ data: new Uint8Array(5000), mtime });
      t.objectStore('wsfiles').put(f(now - 30 * H), ['shot1', 'output/screenshots/browser-shot1-1.jpg']);
      t.objectStore('wsfiles').put(f(now - H), ['shot1', 'output/screenshots/browser-shot1-2.jpg']);
      t.objectStore('wsfiles').put(f(now - 30 * H), ['shot1', 'output/screenshots/preview-index.html-mobile.jpg']);
      t.objectStore('wsfiles').put(f(now - 30 * H), ['shot1', 'output/kept-screenshot.jpg']); // moved out: kept
      t.oncomplete = res;
    };
  });
const stored = () =>
  new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const t = r.result.transaction(['messages', 'wsfiles']);
      const m = t.objectStore('messages').get('shot1');
      const k = t.objectStore('wsfiles').getAllKeys();
      t.oncomplete = () => res({ calls: m.result.filter((x) => x.rounds).map((x) => x.rounds[0].calls[0]).map((c) => ({ images: c.images?.length || 0, gone: c.imagesGone || 0 })), files: k.result.filter((x) => x[0] === 'shot1').map((x) => x[1]).sort() });
    };
  });

test("the assistant's screenshots older than a day go from the chat's files and its messages; newer and moved ones stay", async ({ app }) => {
  await app.evaluate(seed, H);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  await expect.poll(() => app.evaluate(stored), { timeout: 15000 }).toEqual({
    calls: [{ images: 0, gone: 1 }, { images: 1, gone: 0 }],
    files: ['output/kept-screenshot.jpg', 'output/screenshots/browser-shot1-2.jpg'],
  });
});

test('"Keep them" keeps them', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await expect(app.locator('#pref-shot-hours')).toHaveValue('24');
  await app.selectOption('#pref-shot-hours', '0');
  await app.click('#save-settings');
  await app.evaluate(seed, H);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await expect(app.locator('#pref-shot-hours')).toHaveValue('0');
  await app.click('.set-item[data-page="storage"]');
  await expect(app.locator('#stg-total')).not.toContainText('Measuring');
  expect((await app.evaluate(stored)).files).toHaveLength(4);
  expect((await app.evaluate(stored)).calls[0]).toEqual({ images: 1, gone: 0 });
});
