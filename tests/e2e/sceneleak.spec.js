import { test, expect } from './helpers.js';
import { picTags } from '../../src/rppics.js';

// With the Scene background, every chat opened left picture addresses behind (blob:… – a picture stays in memory until
// its address is let go): the background and the reply both asked for the same picture and one address was lost, and
// a big picture's screen-sized copy was made anew each time. Counted here: addresses made minus addresses let go.
const REPLY = '![scene: The hall](imagine: a hall, no people)\n\nWe walk in.';
const KEY = picTags(REPLY)[0].key;
const who = { id: 'c_ann', name: 'Ann', rp: true, cardMode: true, prompt: 'You are Ann.', card: { name: 'Ann', description: 'Ann', first_mes: 'Hi.' } };
// [title, colour of its scene, width, height]: one bigger than the screen, one not, and a fork of that one (the same picture)
const CHATS = [
  ['Red hall', '#e00000', 2048, 3072],
  ['Green hall', '#00c000', 640, 960],
  ['Green fork', '#00c000', 640, 960],
];
test.use({ appSettings: { personas: [who], prefs: { rpBg: 'scene', mode: 'rp' } } });

async function start(app, chats) {
  await app.addInitScript(() => {
    const live = (globalThis.__live = new Set());
    const { createObjectURL: make, revokeObjectURL: free } = URL;
    URL.createObjectURL = (b) => {
      const u = make.call(URL, b);
      if (/^image\//.test(b.type)) live.add(u);
      return u;
    };
    URL.revokeObjectURL = (u) => (live.delete(u), free.call(URL, u));
  });
  await app.evaluate(
    async ([chats, key, content]) => {
      const convs = chats.map(([title, colour, w, h], i) => {
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const g = c.getContext('2d');
        g.fillStyle = colour;
        g.fillRect(0, 0, w, h);
        // (some pattern: a plain picture is so small that it stays inside its message)
        for (let k = 0; k < 400; k++) {
          g.fillStyle = `rgba(0,0,0,${(k % 7) / 20})`;
          g.fillRect((k * 37) % w, (k * 91) % h, 9, 9);
        }
        return {
          id: 's' + i, title, createdAt: 9000 - i, updatedAt: 9000 - i, personaId: 'c_ann',
          messages: [
            { role: 'user', content: 'go on', at: 1 },
            { role: 'assistant', content, personaId: 'c_ann', at: 2, pics: { [key]: { url: c.toDataURL('image/jpeg', 0.9), scene: true } } },
          ],
        };
      });
      await new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          for (const c of convs) t.objectStore('conversations').put(c);
          t.oncomplete = res;
        };
      });
    },
    [chats, KEY, REPLY],
  );
  // twice: the first start moves the pictures out of the chats into the picture store
  for (let i = 0; i < 2; i++) {
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    for (const [title] of chats) await open(app, title);
  }
}
const click = (app, title) => app.evaluate((t) => [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(t)).querySelector('.conv-title').click(), title);
/** The colour of the background now: read from its address, so one let go too early shows as nothing. */
const background = (app) =>
  app.evaluate(async () => {
    const box = document.getElementById('chat-bg');
    const u = box.style.getPropertyValue('--bg-url').replace(/^url\("?|"?\)$/g, '');
    if (box.hidden || !u) return 'none';
    const img = new Image();
    img.src = u;
    if (!(await img.decode().then(() => true, () => false))) return 'let go too early';
    const g = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    g.drawImage(img, 0, 0, 1, 1);
    const [r, gr] = g.getImageData(0, 0, 1, 1).data;
    return r > gr ? 'Red' : 'Green';
  });
async function open(app, title) {
  await click(app, title);
  await expect(app.locator('.rp-pic-card img')).toHaveJSProperty('complete', true);
  await expect.poll(() => background(app)).toBe(title.split(' ')[0]);
}
const live = (app) => app.evaluate(() => globalThis.__live.size);

test('two chats with a scene, opened in turn: picture addresses do not pile up, and the background is the chat’s own', async ({ app }) => {
  await start(app, CHATS.slice(0, 2));
  const counts = [await live(app)];
  for (let i = 0; i < 10; i++) {
    await open(app, CHATS[i % 2][0]);
    await app.waitForTimeout(150); // (the screen-sized copy)
    counts.push(await live(app));
  }
  console.log('picture addresses held after each opening:', counts.join(' '));
  expect(Math.max(...counts.slice(3))).toBeLessThanOrEqual(Math.max(...counts.slice(0, 3)));
  expect(Math.max(...counts)).toBeLessThanOrEqual(8);
});

test('opened quickly one after the other, and a fork with the same picture: the background still shows, nothing piles up', async ({ app }) => {
  await start(app, CHATS);
  const before = await live(app);
  for (let i = 0; i < 12; i++) await click(app, CHATS[i % 3][0]);
  await open(app, 'Red hall');
  for (const t of ['Green hall', 'Green fork', 'Green hall', 'Red hall']) {
    await open(app, t);
    await app.waitForTimeout(150);
    expect(await background(app)).toBe(t.split(' ')[0]);
  }
  const after = await live(app);
  console.log(`picture addresses held: ${before} before, ${after} after 16 more openings`);
  expect(after).toBeLessThanOrEqual(before + 2);
});
