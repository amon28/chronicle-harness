import { test, expect } from './helpers.js';

// Decision 486 (owner: a chat of ~292 pictures, Claude writing, the app put in the background – "the app has crashed so
// I need to resume claude again"): each picture was a data URL inside its message – the whole chat in the page's
// memory, the WebView process Android ends first in the background. Pictures are now kept apart: a chat saved by the
// earlier version is moved over when it is read, and a picture is read when it is shown.

// a picture of some size, as the image engine makes them (noise: it does not compress to nothing)
const seed = () =>
  new Promise((res) => {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const g = c.getContext('2d');
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `hsl(${(i * 47) % 360},70%,${30 + (i % 40)}%)`;
      g.fillRect((i * 13) % 96, (i * 29) % 96, 7, 7);
    }
    const pic = c.toDataURL('image/jpeg', 0.95);
    const t = Date.now();
    const conv = {
      id: 'pc1', title: 'Pictures', createdAt: t, updatedAt: t, personaId: 'general',
      messages: [
        { role: 'user', content: 'draw it', at: t },
        { role: 'assistant', content: '🎨 *a garden*', at: t, model: 'Anima (on this phone)', shownImages: [{ shown: [{ url: pic, name: 'garden.png', path: '' }], caption: 'a garden' }] },
      ],
    };
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put(conv); // with its messages inside: as an earlier version saved it
      tx.oncomplete = () => res(pic);
    };
  });
const stored = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const d = r.result;
          const g = d.transaction('messages').objectStore('messages').get('pc1');
          g.onsuccess = () => {
            const k = d.transaction('kv').objectStore('kv').getAllKeys(IDBKeyRange.bound('pic:', 'pic:￿'));
            k.onsuccess = () => res({ url: g.result?.[1]?.shownImages?.[0]?.shown?.[0]?.url || '', size: JSON.stringify(g.result || []).length, keys: k.result.map(String) });
          };
        };
      }),
  );
const openChat = async (app) => {
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Pictures")');
  await app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
};

test('a chat saved with its pictures inside is moved over; the picture shows, opens big, and is exported', async ({ app }) => {
  const pic = await app.evaluate(seed);
  expect(pic.length).toBeGreaterThan(4096);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openChat(app);
  await expect(app.locator('.shown-images img')).toHaveCount(1);
  // read, then saved without the picture inside: a reference, the picture in the picture store
  await expect.poll(async () => (await stored(app)).url, { timeout: 15000 }).toMatch(/^ocmpic:[0-9a-f]{32}\.jpg$/);
  const s = await stored(app);
  expect(s.keys).toEqual(['pic:' + s.url.slice(7)]);
  expect(s.size).toBeLessThan(1500);
  // opened again: the picture is read from the store (an object URL), not the chat
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openChat(app);
  const img = app.locator('.shown-images img');
  await expect(img).toHaveAttribute('src', /^blob:/);
  expect(await img.evaluate((i) => new Promise((res) => (i.complete ? res(i.naturalWidth) : (i.onload = () => res(i.naturalWidth)))))).toBe(96);
  // big: the viewer gets the picture itself
  await img.click();
  await expect(app.locator('#preview-sheet')).toHaveClass(/open/);
  expect(await app.locator('#preview-img').getAttribute('src')).toBe(pic);
  await app.evaluate(() => document.querySelectorAll('#preview-sheet [data-close]').forEach((x) => x.click()));
  // exported: the file carries the picture inside it again (a file cannot point into this phone's store)
  await app.click('#chat-more-btn');
  await app.click('#cm-more');
  await app.click('#cm-export');
  const [dl] = await Promise.all([app.waitForEvent('download'), app.click('#cm-export-json')]);
  const file = JSON.parse(await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8'));
  expect(JSON.stringify(file)).toContain(pic.slice(0, 200));
  expect(JSON.stringify(file)).not.toContain('ocmpic:');
});
