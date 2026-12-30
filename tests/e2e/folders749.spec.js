import { test, expect } from './helpers.js';

// decision 749: "opening a folder shows all its chats at once, which makes the drawer very long. Show the newest 5"
const FOLDERS = [
  { id: 'f_5', name: 'Five', mode: 'chat', collapsed: true },
  { id: 'f_6', name: 'Six', mode: 'chat', collapsed: true },
  { id: 'f_big', name: 'Big', mode: 'chat', collapsed: true },
  { id: 'f_rp', name: 'Tales', mode: 'rp', collapsed: true },
];
test.use({ appSettings: { folders: FOLDERS }, viewport: { width: 412, height: 860 } });

/** groups: [prefix, how many, what each record has besides]; the newest is number 0. */
async function seed(app, groups, unseen = []) {
  await app.evaluate(([groups, unseen]) => {
    localStorage.setItem('ocm.unseen', JSON.stringify(unseen));
    return new Promise((res) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => {
        const t = q.result.transaction('conversations', 'readwrite');
        const now = Date.now();
        groups.forEach(([p, n, x], g) => {
          for (let i = 0; i < n; i++) t.objectStore('conversations').put({ id: p + i, title: `${p} ${i}.`, createdAt: now - i * 6e4 - g, updatedAt: now - i * 6e4 - g, messages: [{ role: 'user', content: `words of ${p} ${i}.`, at: now }, { role: 'assistant', content: 'fine', at: now }], ...x });
        });
        t.oncomplete = res;
      };
    });
  }, [groups, unseen]);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
}
const head = (app, name) => app.locator('.folder-title', { hasText: name });
const names = (app) => app.locator('.conv-rows .conv-name').allTextContents();
const five = (p, ...more) => [0, 1, 2, 3, 4, ...more].map((i) => `${p} ${i}.`);
const inView = (app, sel) => app.locator(sel).evaluate((x) => {
  const v = document.querySelector('#conv-list').getBoundingClientRect();
  const r = x.getBoundingClientRect();
  return r.top >= v.top - 1 && r.bottom <= v.bottom + 1;
});

test('5, 6 and 100 chats in a folder: the newest 5, Show all and Show less', async ({ app }) => {
  await seed(app, [['five', 5, { folderId: 'f_5' }], ['six', 6, { folderId: 'f_6' }], ['big', 100, { folderId: 'f_big' }]]);
  const all = app.locator('.conv-all');
  await head(app, 'Five').click();
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(5);
  await expect(all).toHaveCount(0);
  await head(app, 'Five').click();
  await head(app, 'Six').click();
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(6);
  await expect(all).toHaveCount(0);
  await head(app, 'Six').click();
  await expect(head(app, 'Big')).toHaveAttribute('aria-expanded', 'false');
  await head(app, 'Big').click();
  await expect(head(app, 'Big')).toHaveAttribute('aria-expanded', 'true');
  expect(await names(app)).toEqual(five('big'));
  await expect(all).toHaveText('Show all (100)');
  await expect(all).toHaveAttribute('aria-expanded', 'false');
  // the rest comes in right there: the list does not move
  const top = () => app.locator('#conv-list').evaluate((l) => l.scrollTop);
  const was = await top();
  await all.click();
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(100);
  expect(await top()).toBe(was);
  await expect(all).toHaveText('Show less');
  expect(await app.evaluate(() => document.activeElement.querySelector('.conv-name')?.textContent)).toBe('big 5.'); // the first new row
  // far down, Show less: back to the folder's name
  await app.waitForTimeout(400);
  await all.scrollIntoViewIfNeeded();
  expect(await inView(app, '.folder-title:has-text("Big")')).toBe(false);
  await all.click();
  expect(await names(app)).toEqual(five('big'));
  expect(await inView(app, '.folder-title:has-text("Big")')).toBe(true);
  await expect(head(app, 'Big')).toBeFocused();
  // shut and opened again: 5
  await all.click();
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(100);
  await head(app, 'Big').click();
  await expect(app.locator('.conv-rows')).toHaveCount(0);
  await head(app, 'Big').click();
  expect(await names(app)).toEqual(five('big'));
});

test('Show all stays while a chat is opened from it; the open chat and one with a new reply show besides the 5', async ({ app }) => {
  await seed(app, [['big', 30, { folderId: 'f_big' }]], ['big20']);
  await head(app, 'Big').click();
  expect(await names(app)).toEqual(five('big', 20));
  await expect(app.locator('.conv-all')).toHaveText('Show all (30)');
  await app.click('.conv-all');
  const row = (n) => app.locator('.conv-title', { has: app.locator('.conv-name', { hasText: `big ${n}.` }) });
  await row(25).click();
  await expect(app.locator('body')).not.toHaveClass(/drawer-open/);
  const top = await app.locator('#conv-list').evaluate((l) => l.scrollTop);
  await app.click('#menu-btn');
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(30);
  expect(await app.locator('#conv-list').evaluate((l) => l.scrollTop)).toBe(top);
  await app.click('.conv-all');
  expect(await names(app)).toEqual(five('big', 20, 25));
  // the unread one is opened: the row you left stays until the list is opened again, then only the open chat is extra
  await row(20).click();
  expect(await names(app)).toEqual(five('big', 20, 25));
  await expect(app.locator('body')).not.toHaveClass(/drawer-open/);
  await app.waitForTimeout(300);
  await app.click('#menu-btn');
  expect(await names(app)).toEqual(five('big', 20));
});

test('a chat that writes shows besides the 5, and stays when its reply ends while you look', async ({ app }) => {
  const later = Date.now() + 36e5; // (chats of another phone, its clock ahead: what you write now is not the newest)
  await seed(app, [['soon', 8, { folderId: 'f_big', updatedAt: later }], ['big', 30, { folderId: 'f_big' }], ['new', 1, {}]]);
  await head(app, 'Big').click();
  await app.click('.conv-all');
  await app.locator('.conv-title', { hasText: 'big 12.' }).click();
  await app.fill('#input', 'LONGTHINK tell me');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await app.click('#menu-btn');
  await app.click('.conv-all');
  await app.locator('.conv-title', { hasText: 'new 0.' }).click();
  await app.waitForTimeout(300);
  await app.click('#menu-btn');
  const want = [...five('soon'), 'big 12.'];
  expect(await names(app)).toEqual(want);
  await expect(app.locator('.conv-rows .run-spin')).toHaveCount(1);
  await expect(app.locator('.conv-rows .unseen-dot')).toHaveCount(1, { timeout: 30000 });
  expect(await names(app)).toEqual(want);
  // a shut folder still says that a chat in it has a new reply, also one that is not among the 5
  await head(app, 'Big').click();
  await expect(head(app, 'Big').locator('.unseen-dot')).toHaveCount(1);
});

test('move, pin, archive and delete: the next chat moves up into the 5', async ({ app }) => {
  await seed(app, [['big', 9, { folderId: 'f_big' }]]);
  await head(app, 'Big').click();
  const menu = async (name, ...steps) => {
    await app.locator('.conv-rows .conv-item', { hasText: name }).locator('.conv-more').click();
    for (const s of steps) await app.click(s);
  };
  const now = (...l) => expect.poll(() => names(app)).toEqual(l.map((i) => `big ${i}.`));
  await menu('big 0.', '#cm-folder', '#cm-folder-list .menu-item:has-text("Five")');
  await now(1, 2, 3, 4, 5);
  await expect(app.locator('.conv-all')).toHaveText('Show all (8)');
  await menu('big 1.', '#cm-pin');
  await now(2, 3, 4, 5, 6);
  await expect(app.locator('.conv-all')).toHaveText('Show all (7)');
  await menu('big 3.', '#cm-archive');
  await now(2, 4, 5, 6, 7, 8); // 6 are left: all of them, no button
  await expect(app.locator('.conv-all')).toHaveCount(0);
  app.once('dialog', (d) => d.accept());
  await menu('big 4.', '#cm-delete');
  await now(2, 5, 6, 7, 8);
  await expect(head(app, 'Big').locator('.folder-count')).toHaveText('5');
});

test('a roleplay folder and Archived do the same; the search finds what is not shown', async ({ app }) => {
  await seed(app, [['tale', 40, { folderId: 'f_rp', personaId: 'roleplay' }], ['old', 40, { archived: true }]]);
  await app.click('.archived-toggle');
  expect(await names(app)).toEqual(five('old'));
  await app.click('.conv-all');
  await expect(app.locator('.conv-item.archived')).toHaveCount(40);
  await app.waitForTimeout(400); // (the robot's next click may land in the same place: that is a double tap)
  await app.click('.conv-all');
  expect(await names(app)).toEqual(five('old'));
  await expect(app.locator('.archived-toggle')).toBeFocused();
  await app.click('.archived-toggle');
  await app.click('.mode-tab[data-mode="rp"]');
  await head(app, 'Tales').click();
  expect(await names(app)).toEqual(five('tale'));
  await expect(app.locator('.conv-all')).toHaveText('Show all (40)');
  await app.fill('#conv-search', 'words of tale 33.');
  await expect(app.locator('.search-hit-item')).toHaveCount(1);
  await app.fill('#conv-search', '');
  await expect(app.locator('.conv-all')).toHaveText('Show all (40)');
});

test('1,000 chats, all shown: only what is near the screen is built, and a redraw keeps the place', async ({ app }) => {
  const rp = { folderId: 'f_rp', personaId: 'roleplay' };
  // every second one of the first 600 is a group: its faces are 2 px higher
  await seed(app, [['big', 700, rp], ['gr', 300, { ...rp, group: { name: 'All', members: ['roleplay', 'general'] } }], ['old', 1, { personaId: 'roleplay', archived: true }]]);
  await app.click('.mode-tab[data-mode="rp"]');
  await head(app, 'Tales').click();
  await app.click('.conv-all');
  const built = () => app.locator('.conv-rows .conv-item').count();
  expect(await built()).toBeLessThan(260);
  const list = app.locator('#conv-list');
  const first = () => list.evaluate((l) => {
    const t = l.getBoundingClientRect().top;
    const r = [...l.querySelectorAll('.conv-item')].find((x) => x.getBoundingClientRect().bottom > t + 1);
    return r && r.querySelector('.conv-name').textContent + Math.round(r.getBoundingClientRect().top - t);
  });
  await list.evaluate(async (l) => { // by hand, so the parts on the way are built
    for (let y = 0; y <= 20000; y += 800) (l.scrollTop = y), await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
  });
  await expect.poll(async () => String(await first())).toMatch(/^(big|gr) [12]\d\d\./);
  const place = await first();
  await app.evaluate(() => document.querySelector('.archived-toggle').click()); // the whole list is drawn again
  expect(await first()).toBe(place);
  expect(await built()).toBeLessThan(260);
  // the end: the oldest chat, then Show less, and back to the folder's name
  await list.evaluate((l) => (l.scrollTop = 1e6));
  await expect(app.locator('.conv-item', { hasText: 'big 699.' })).toBeVisible();
  await app.click('.conv-all:has-text("Show less")');
  expect(await names(app)).toEqual(['big 0.', 'gr 0.', 'big 1.', 'gr 1.', 'big 2.', 'old 0.']);
  expect(await inView(app, '.folder-title:has-text("Tales")')).toBe(true);
});

test('a wide screen, where the drawer is always there: the row you left goes once you work in the chat', async ({ app }) => {
  await seed(app, [['big', 30, { folderId: 'f_big' }], ['new', 1, {}]], ['big20']);
  await app.locator('#scrim').dispatchEvent('click');
  await app.setViewportSize({ width: 1100, height: 860 });
  await head(app, 'Big').click();
  await app.locator('.conv-title', { hasText: 'big 20.' }).click();
  await app.locator('.conv-title', { hasText: 'new 0.' }).click();
  await expect(app.locator('.conv-item.active')).toContainText('new 0.');
  expect(await names(app)).toEqual(five('big', 20));
  await app.click('#input');
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await expect.poll(() => names(app)).toEqual(five('big'));
});

// two clicks, each counted as a first one (detail 1), as a phone's WebView may do it
test('a double tap on Show all or Show less does not open the chat that came under the finger; a real tap soon after works', async ({ app }) => {
  await seed(app, [['big', 30, { folderId: 'f_big' }], ['new', 30, {}]]);
  await head(app, 'Big').click();
  const spot = async () => {
    const b = await app.locator('.conv-all').boundingBox();
    return [b.x + 60, b.y + b.height / 2];
  };
  const nothingOpened = async () => {
    await app.waitForTimeout(300);
    await expect(app.locator('body')).toHaveClass(/drawer-open/);
    await expect(app.locator('.conv-item.active')).toHaveCount(0);
  };
  let at = await spot();
  await app.mouse.click(...at);
  await app.mouse.click(...at);
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(30);
  await nothingOpened();
  await app.locator('.conv-all').evaluate((b) => b.scrollIntoView({ block: 'center' }));
  at = await spot();
  await app.mouse.click(...at);
  await app.mouse.click(...at);
  await expect(app.locator('.conv-rows .conv-item')).toHaveCount(5);
  await nothingOpened();
  at = await spot();
  await app.mouse.click(...at);
  await app.mouse.click(at[0], at[1] - 60); // another row, at once
  await expect(app.locator('body')).not.toHaveClass(/drawer-open/);
  await expect(app.locator('.conv-item.active')).toHaveCount(1);
});

test('a search lists 80 chats, and Show more the others; a redraw keeps them, typing starts at 80 again', async ({ app }) => {
  await seed(app, [['big', 300, { folderId: 'f_big' }]]);
  const hits = app.locator('.search-hit-item');
  const more = app.locator('.conv-all');
  await app.fill('#conv-search', 'words of');
  await expect(app.locator('.conv-section').first()).toHaveText('300 chats');
  await expect(hits).toHaveCount(80);
  await expect(more).toHaveText('Show more (220)');
  await more.scrollIntoViewIfNeeded();
  const top = () => app.locator('#conv-list').evaluate((l) => l.scrollTop);
  const was = await top();
  await more.click();
  await expect(hits).toHaveCount(240);
  await expect(more).toHaveText('Show more (60)');
  expect(await top()).toBe(was);
  await expect(hits.nth(80)).toBeFocused();
  await hits.nth(200).click(); // opened from there, and back: the same list
  await expect(app.locator('body')).not.toHaveClass(/drawer-open/);
  await app.click('#menu-btn');
  await expect(hits).toHaveCount(240);
  await more.click();
  await expect(hits).toHaveCount(300);
  await expect(more).toHaveCount(0);
  await expect(hits.last()).toContainText('big 299.');
  await app.fill('#conv-search', 'words');
  await expect(more).toHaveText('Show more (220)');
});

test('Archived, shut: the mark of a new reply in it, until that chat is read', async ({ app }) => {
  await seed(app, [['new', 2, {}], ['old', 30, { archived: true }]], ['old20']);
  const t = app.locator('.archived-toggle');
  await expect(t.locator('.unseen-dot')).toHaveCount(1);
  await expect(t).toContainText('a chat in it has a new reply');
  await t.click();
  await expect(t.locator('.unseen-dot')).toHaveCount(0); // open: on the chat itself
  expect(await names(app)).toEqual(five('old', 20));
  await app.locator('.conv-title', { hasText: 'old 20.' }).click();
  await expect(app.locator('body')).not.toHaveClass(/drawer-open/);
  await app.click('#menu-btn');
  await t.click();
  await expect(t).toHaveAttribute('aria-expanded', 'false');
  await expect(t.locator('.unseen-dot')).toHaveCount(0);
});

test('Export chats: "Select all" says that it takes the chats that are not listed too', async ({ app }) => {
  await seed(app, [['big', 320, { folderId: 'f_big' }]]);
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#chats-export');
  await expect(app.locator('#many-all')).toHaveText('Select all 320');
  await expect(app.locator('#many-list')).toContainText('20 more are not listed');
  await app.click('#many-all');
  await expect(app.locator('#many-go')).toContainText('320');
});
