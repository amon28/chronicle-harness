import { test, expect } from './helpers.js';

// Decision 757: a start with many characters and chats builds what is near the screen; the rest comes when you get there.
const PIC = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const N = 80;
const chars = Array.from({ length: N }, (_, i) => ({ id: 'ch' + i, name: `Avery ${String(i).padStart(2, '0')}`, cardMode: true, rp: true, avatar: { image: PIC }, prompt: '', card: { name: `Avery ${i}`, description: `Number ${i} keeps a small shop by the harbour.`, tags: ['calm'], first_mes: '' } }));
const card = (app, i) => app.locator(`.char-card[data-pid="ch${i}"]`);
const pics = (app) => app.evaluate(() => [...document.querySelectorAll('.cc-art')].filter((a) => a.style.backgroundImage).length);

test.describe('the Roleplay start page', () => {
  test.use({ appSettings: { personas: chars, prefs: { mode: 'rp' } }, viewport: { width: 412, height: 860 } });
  test('starts at its top with the first pictures; the others come when you scroll there, or search for one', async ({ app }) => {
    await expect(card(app, 0)).toBeVisible();
    expect(await app.evaluate(() => document.getElementById('messages').scrollTop)).toBe(0);
    await app.waitForTimeout(400);
    const first = await pics(app);
    expect(first).toBeGreaterThanOrEqual(12);
    expect(first).toBeLessThan(45);
    await expect(app.locator('.char-card[data-pid^="ch"]')).toHaveCount(N);
    await app.fill('.char-search', '79');
    await expect(card(app, 79)).toBeVisible();
    await expect.poll(() => card(app, 79).locator('.cc-art').evaluate((a) => !!a.style.backgroundImage)).toBe(true);
    await app.fill('.char-search', '');
    await app.evaluate(() => (document.getElementById('messages').scrollTop = 1e6));
    await expect(card(app, 75)).toBeInViewport();
    await expect.poll(() => card(app, 75).locator('.cc-art').evaluate((a) => !!a.style.backgroundImage)).toBe(true);
    // the page drawn again: it stays where it was, and its pictures are there at once
    const at = await app.evaluate(() => document.getElementById('messages').scrollTop);
    const now = await app.evaluate(() => {
      const box = document.querySelector('.char-sort');
      box.value = 'name';
      box.dispatchEvent(new Event('change'));
      return [...document.querySelectorAll('.cc-art')].slice(-4).every((a) => a.style.backgroundImage);
    });
    expect(now).toBe(true);
    expect(Math.abs((await app.evaluate(() => document.getElementById('messages').scrollTop)) - at)).toBeLessThan(30);
    // another character picked far down: the page is drawn again, and the card you tapped stays under your finger
    await app.locator('.char-sort').selectOption('own');
    await app.evaluate(() => (document.getElementById('messages').scrollTop = 4000));
    await app.waitForTimeout(300);
    const pid = await app.evaluate(() => [...document.querySelectorAll('.char-card')].find((c) => c.getBoundingClientRect().top > 300).dataset.pid);
    const top = () => app.locator(`.char-card[data-pid="${pid}"]`).evaluate((c) => c.getBoundingClientRect().top);
    const was = await top();
    await app.locator(`.char-card[data-pid="${pid}"]`).click();
    await app.click('#cv-chat');
    await expect(app.locator(`.char-card[data-pid="${pid}"].active`)).toBeVisible();
    await app.waitForTimeout(300);
    expect(Math.abs((await top()) - was)).toBeLessThan(60);
  });
});

test('300 chats outside folders: a shut drawer builds the first rows only; opened and scrolled, every chat is there once', async ({ app }) => {
  await app.setViewportSize({ width: 412, height: 860 });
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite'), at = Date.now() - 90 * 864e5;
      for (let i = 0; i < 300; i++) t.objectStore('conversations').put({ id: 'a' + i, title: `Talk ${i}`, createdAt: at - i * 60e3, updatedAt: at - i * 60e3, messages: [{ role: 'user', content: 'x', at }] });
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(500);
  const rows = () => app.locator('#conv-list .conv-item').count();
  expect(await rows()).toBeLessThanOrEqual(60);
  await app.click('#menu-btn');
  await expect(app.locator('#conv-list .conv-item').first()).toBeInViewport();
  await expect.poll(() => app.evaluate(() => document.getElementById('drawer').getBoundingClientRect().left)).toBe(0); // it has slid in
  // a long way at once, then step by step: never an empty screen, each chat once and in its order
  const seen = await app.evaluate(async () => {
    const list = document.getElementById('conv-list'), frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    const empty = [];
    for (const top of [6000, 0, ...Array.from({ length: 40 }, (_, i) => i * 350)]) {
      list.scrollTop = top;
      await frame();
      await frame();
      const b = list.getBoundingClientRect(), e = document.elementFromPoint(b.left + 60, b.top + b.height / 2);
      if (!e?.closest('.conv-item')) empty.push([top, list.scrollTop, list.scrollHeight, e?.className]);
    }
    return { empty, ids: [...list.querySelectorAll('.conv-item .conv-name')].map((x) => x.textContent.trim()) };
  });
  expect(seen.empty).toEqual([]);
  expect(seen.ids.filter((x) => x.startsWith('Talk'))).toEqual(Array.from({ length: 300 }, (_, i) => `Talk ${i}`));
});

test('the open list is built to its end by itself, and a shut drawer stays with its first rows', async ({ app }) => {
  await app.setViewportSize({ width: 412, height: 860 });
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite'), at = Date.now() - 90 * 864e5;
      for (let i = 0; i < 200; i++) t.objectStore('conversations').put({ id: 'a' + i, title: `Talk ${i}`, createdAt: at - i * 60e3, updatedAt: at - i * 60e3, messages: [{ role: 'user', content: 'x', at }] });
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const rows = () => app.locator('#conv-list .conv-item').count();
  await app.waitForTimeout(1500); // longer than it takes once open
  expect(await rows()).toBeLessThanOrEqual(60);
  await app.click('#menu-btn');
  await expect.poll(rows).toBeGreaterThanOrEqual(200);
  expect(await app.evaluate(() => document.getElementById('conv-list').scrollTop)).toBe(0);
});

// Found by the review: cards of different heights, a big text size, a tap, a search, a chat that must be read first
const mixed = Array.from({ length: N }, (_, i) => ({ ...chars[i], avatar: i % 7 === 5 ? { emoji: '🦊' } : { image: PIC }, card: { ...chars[i].card, description: 'She keeps a small shop by the harbour and sings. '.repeat(4).slice(0, 20 + ((i * 53) % 170)), tags: ['calm', 'harbour', 'slow burn'].slice(0, i % 4) } }));
test.describe('the Roleplay start page, with cards of different heights and the largest text', () => {
  test.use({ appSettings: { personas: mixed, prefs: { mode: 'rp', textSize: 'xl' } }, viewport: { width: 412, height: 860 } });
  const place = (app) => app.evaluate(() => { const m = document.getElementById('messages'); return { top: Math.round(m.scrollTop), end: Math.round(m.scrollHeight - m.scrollTop - m.clientHeight) }; });
  const go = async (app, top) => (await app.evaluate((t) => (document.getElementById('messages').scrollTop = t), top), await app.waitForTimeout(400));
  // where one card stands: in the page, and below the first card (what is said about the character above them can take a line more)
  const stands = (app, pid) => app.evaluate((pid) => [Math.round(document.getElementById('messages').scrollTop), Math.round(document.querySelector(`.char-card[data-pid="${pid}"]`).getBoundingClientRect().top - document.querySelector('.char-grid').getBoundingClientRect().top)], pid);

  test('↓ goes to its end, and what you look at stays when it is drawn again', async ({ app }) => {
    await go(app, 300);
    await app.click('#jump-btn');
    await app.waitForTimeout(500);
    expect((await place(app)).end).toBeLessThanOrEqual(2);
    // jumped to a place far down, then another character is picked: nothing above was ever laid out all at once
    await go(app, 2500);
    const pid = await app.evaluate(() => [...document.querySelectorAll('.char-card')].find((c) => c.getBoundingClientRect().top > 150).dataset.pid);
    const was = await stands(app, pid);
    await app.locator(`.char-card[data-pid="${pid}"]`).click();
    await app.click('#cv-chat');
    await expect(app.locator(`.char-card.active[data-pid="${pid}"]`)).toBeVisible();
    await app.waitForTimeout(400);
    expect(await stands(app, pid)).toEqual(was);
    // another model: only its line changes (hooks.refreshStart)
    const line = await app.locator('.empty-sub').textContent();
    await app.click('#model-btn');
    await app.locator('#model-list .model-item:not(.active)').nth(1).click();
    await expect(app.locator('.empty-sub')).not.toHaveText(line);
    await app.waitForTimeout(400);
    expect(await stands(app, pid)).toEqual(was);
  });

  test('a tap on it leaves it where it is', async ({ app }) => {
    const box = await app.locator('.empty-label').boundingBox();
    await app.touchscreen.tap(box.x + 5, box.y + 5);
    await app.waitForTimeout(1200);
    expect((await place(app)).top).toBe(0);
  });

  test('sorted or searched, the first cards have their pictures at once', async ({ app }) => {
    const first = (sel, value, type) => app.evaluate(([sel, value, type]) => {
      const x = document.querySelector(sel);
      x.value = value;
      x.dispatchEvent(new Event(type));
      return [...document.querySelectorAll('.char-card')].filter((c) => !c.hidden).slice(0, 6).every((c) => c.querySelector('.cc-art').style.backgroundImage || c.querySelector('.cc-art').textContent);
    }, [sel, value, type]);
    expect(await first('.char-sort', 'added', 'change')).toBe(true);
    expect(await first('.char-sort', 'own', 'change')).toBe(true);
    expect(await first('.char-search', '5', 'input')).toBe(true);
  });

  test('a screen reader finds every card by its name, also those off the screen', async ({ app, context }) => {
    const cdp = await context.newCDPSession(app);
    const { nodes } = await cdp.send('Accessibility.getFullAXTree');
    const names = nodes.filter((n) => n.role?.value === 'button').map((n) => n.name?.value || '');
    expect(names.filter((x) => /^Avery \d\d,/.test(x))).toHaveLength(N);
    expect(names.filter((x) => !x)).toEqual([]);
  });
});

test('a chat far down that must be read first: the list is not empty while the drawer slides away', async ({ app }) => {
  await app.setViewportSize({ width: 412, height: 860 });
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction(['conversations', 'messages'], 'readwrite'), at = Date.now() - 90 * 864e5;
      for (let i = 0; i < 300; i++) {
        t.objectStore('conversations').put({ id: 'a' + i, title: `Talk ${i}`, createdAt: at - i * 60e3, updatedAt: at - i * 60e3, split: 1, count: 1 });
        t.objectStore('messages').put([{ role: 'user', content: 'x', at }], 'a' + i);
      }
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  await app.addInitScript(() => {
    const begin = IDBDatabase.prototype.transaction; // a chat's messages take 60 ms to come
    IDBDatabase.prototype.transaction = function (names, mode) {
      const t = begin.call(this, names, mode);
      if (mode !== 'readwrite' && String(names) === 'messages') Object.defineProperty(t, 'oncomplete', { set: (f) => t.addEventListener('complete', () => setTimeout(f, 60)) });
      return t;
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.waitForTimeout(500);
  await app.evaluate(() => (document.getElementById('conv-list').scrollTop = 9000));
  await app.waitForTimeout(200);
  const r = await app.evaluate(async () => {
    const l = document.getElementById('conv-list'), b = l.getBoundingClientRect(), out = [];
    document.elementFromPoint(b.left + 60, b.top + 300).closest('.conv-item').querySelector('.conv-title').click();
    const first = l.querySelector('.conv-item'); // another one once the list is drawn again
    let again = false;
    for (let i = 0; i < 40; i++) {
      await new Promise((f) => requestAnimationFrame(() => setTimeout(f)));
      const b = l.getBoundingClientRect();
      if (b.right < 60) break;
      again ||= !first.isConnected;
      out.push(!!document.elementFromPoint(b.right - 50, b.top + 200)?.closest('.conv-item'));
    }
    return { again, empty: out.filter((x) => !x).length };
  });
  expect(r).toEqual({ again: true, empty: 0 });
});

test('a wide list drawn again and again builds only what is near the screen, and the rest once that stops', async ({ app }) => {
  await app.setViewportSize({ width: 1200, height: 800 });
  await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const t = q.result.transaction('conversations', 'readwrite'), at = Date.now() - 90 * 864e5;
      for (let i = 0; i < 300; i++) t.objectStore('conversations').put({ id: 'a' + i, title: `Talk ${i}`, createdAt: at - i * 60e3, updatedAt: at - i * 60e3, messages: [{ role: 'user', content: 'x', at }] });
      t.oncomplete = () => (q.result.close(), res());
    };
  }));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const rows = () => app.locator('#conv-list .conv-item').count();
  await expect.poll(rows).toBeGreaterThanOrEqual(300);
  const most = await app.evaluate(async () => {
    const list = document.getElementById('conv-list'), out = [];
    list.scrollTop = 6000;
    for (let i = 0; i < 8; i++) {
      document.getElementById('conv-search').dispatchEvent(new Event('input')); // its empty search draws the list anew, after 150 ms
      await new Promise((r) => setTimeout(r, 500));
      const b = list.getBoundingClientRect();
      out.push(document.elementFromPoint(b.left + 60, b.top + 200)?.closest('.conv-item') ? list.querySelectorAll('.conv-item').length : 9999); // what you look at is there
    }
    return Math.max(...out);
  });
  expect(most).toBeLessThan(200);
  await expect.poll(rows).toBeGreaterThanOrEqual(300);
  expect(await app.evaluate(() => document.getElementById('conv-list').scrollTop)).toBe(6000);
});
