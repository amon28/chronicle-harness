// What is in a closed sheet is not laid out (src/closed-sheets.css), and nobody can tell: a sheet slides in and fades
// out with its contents, keeps its scroll position, can be measured and scrolled while closed, takes the focus at once.
import { test, expect } from './helpers.js';

/** Which closed sheets have contents that the browser still lays out and paints. */
const laidOut = (app) => app.evaluate(() => [...document.querySelectorAll('.sheet:not(.open)')].filter((s) => s.querySelector('.sheet-head, .sheet-card > *:not([hidden])')?.checkVisibility()).map((s) => s.id));
const closed = (app) => app.evaluate(() => document.querySelectorAll('.sheet:not(.open)').length);

/** Opens (as a tap does) and closes a sheet frame by frame, with what a frame shows of it. */
const watch = (app, id, open) =>
  app.evaluate(
    async ([id, open]) => {
      const s = document.querySelector(id);
      const card = s.querySelector('.sheet-card');
      const head = s.querySelector('.sheet-head');
      const seen = [];
      document.querySelector(open ? '#open-settings' : id + ' [data-close]').click();
      for (let t0 = performance.now(); performance.now() - t0 < 500; ) {
        await new Promise(requestAnimationFrame);
        seen.push({ opacity: Number(getComputedStyle(s).opacity), y: new DOMMatrix(getComputedStyle(card).transform).f, height: card.getBoundingClientRect().height, shown: head.checkVisibility() });
      }
      return seen;
    },
    [id, open],
  );

test('closed: skipped; open: there; the switch turns it off at once and for the next start', async ({ app }) => {
  expect(await closed(app)).toBeGreaterThan(80);
  expect(await laidOut(app)).toEqual([]);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await expect(app.locator('#set-nav')).toBeVisible();
  await app.click('.set-item[data-page="data"]');
  await app.click('#speed-box > summary');
  await app.locator('[data-speed="closed-sheets"]').uncheck();
  expect((await laidOut(app)).length).toBeGreaterThan(80);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect((await laidOut(app)).length).toBeGreaterThan(80);
  await app.evaluate(() => localStorage.setItem('speed:closed-sheets', '1'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect(await laidOut(app)).toEqual([]);
});

test('every sheet, opened for the first time, moves and measures the same both ways', async ({ app }) => {
  const all = () =>
    app.evaluate(async () => {
      const frame = () => new Promise(requestAnimationFrame);
      const out = {};
      for (const s of document.querySelectorAll('.sheet')) {
        const card = s.querySelector('.sheet-card');
        card.getAnimations().forEach((a) => a.startTime == null && a.finish()); // as openSheet does (chatlist.js)
        s.classList.add('open');
        await frame();
        await frame();
        // how far it still has to go: a card that was never styled has nothing to start from, unless it is told
        const moves = card.getAnimations().some((a) => a.transitionProperty === 'transform');
        s.getAnimations({ subtree: true }).forEach((a) => a instanceof CSSTransition && a.finish());
        await frame();
        const r = card.getBoundingClientRect();
        out[s.id] = { moves, top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width), scroll: card.scrollHeight };
        s.classList.remove('open');
      }
      return out;
    });
  const now = await all();
  expect(Object.keys(now).length).toBeGreaterThan(80);
  expect(now['text-sheet'].moves).toBe(true);
  await app.evaluate(() => localStorage.setItem('speed:closed-sheets', '0'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  expect(now).toEqual(await all());
});

for (const way of ['new', 'old']) {
  test.describe(way + ' way', () => {
    test.beforeEach(async ({ app }) => {
      if (way === 'new') return;
      await app.evaluate(() => localStorage.setItem('speed:closed-sheets', '0'));
      await app.reload();
      await app.waitForSelector('body[data-ready="1"]');
    });

    test('a sheet opened for the first time slides in, and fades out with its contents', async ({ app }) => {
      const opening = await watch(app, '#settings-sheet', true);
      expect(opening[0].shown).toBe(true); // not an empty card first
      expect(opening.some((f) => f.y > 1 && f.y < 29), 'slides').toBe(true);
      expect(opening.at(-1)).toMatchObject({ opacity: 1, y: 0, shown: true });
      const closing = await watch(app, '#settings-sheet', false);
      const fading = closing.filter((f) => f.opacity > 0.02);
      expect(fading.length).toBeGreaterThan(2);
      expect(fading.every((f) => f.shown && f.height === opening.at(-1).height), 'whole until it is gone').toBe(true);
      expect(closing.at(-1)).toMatchObject({ opacity: 0, shown: way === 'old' });
    });

    test('scroll positions, sizes and the focus of a sheet that is closed or about to open', async ({ app }) => {
      const r = await app.evaluate(async () => {
        const wait = (ms) => new Promise((f) => setTimeout(f, ms));
        const s = document.querySelector('#settings-sheet');
        const card = s.querySelector('.sheet-card');
        const box = s.querySelector('#set-search');
        const out = { height: card.getBoundingClientRect().height, scroll: card.scrollHeight, box: box.offsetHeight };
        s.classList.add('open');
        box.focus({ preventScroll: true }); // in the same task, before a frame
        out.focus = document.activeElement === box;
        await wait(400);
        out.heightOpen = card.getBoundingClientRect().height;
        out.scrollOpen = card.scrollHeight;
        out.boxOpen = box.offsetHeight;
        card.scrollTop = 200;
        s.classList.remove('open');
        await wait(500);
        out.kept = card.scrollTop;
        s.classList.add('open');
        await wait(400);
        out.keptOpen = card.scrollTop;
        s.classList.remove('open');
        await wait(500);
        card.scrollTop = 0; // charview.js and settings.js do this to a closed sheet
        s.classList.add('open');
        await wait(100);
        out.reset = card.scrollTop;
        return out;
      });
      expect(r.focus).toBe(true);
      expect(r.height).toBeGreaterThan(300);
      expect([r.height, r.scroll, r.box]).toEqual([r.heightOpen, r.scrollOpen, r.boxOpen]);
      expect([r.kept, r.keptOpen, r.reset]).toEqual([200, 200, 0]);
    });

    test('a sheet over a sheet: the one below keeps its contents and its place', async ({ app }) => {
      await app.click('#menu-btn');
      await app.click('#open-settings');
      await app.click('.set-item[data-page="rppreset"]');
      const card = app.locator('#settings-sheet .sheet-card');
      await card.evaluate((c) => (c.scrollTop = 150));
      const below = await card.evaluate((c) => c.scrollTop);
      expect(below).toBeGreaterThan(0);
      await app.evaluate(() => document.querySelector('#open-mods').click());
      await expect(app.locator('#mods-sheet .sheet-head')).toBeVisible();
      await expect(app.locator('#settings-sheet .sheet-head')).toBeVisible();
      await app.locator('#mods-sheet [data-close]').first().click();
      await expect(app.locator('#mods-sheet')).not.toHaveClass(/open/);
      expect(await card.evaluate((c) => c.scrollTop)).toBe(below);
      await expect(app.locator('#settings-sheet .sheet-head')).toBeVisible();
    });
  });
}
