// The model picker with a long list (an own endpoint such as OpenRouter has some hundred models): the rows off screen
// are not laid out and the search shows the letter before it draws the list – with an off switch, and a short list as before.
import { test, expect, MOCK } from './helpers.js';

const many = (app, n) =>
  app.route(MOCK + '/v1/models', async (route) => {
    const r = await route.fetch();
    const own = await r.json();
    const like = own.data[0];
    await route.fulfill({ response: r, json: { ...own, data: [...own.data, ...Array.from({ length: n }, (_, i) => ({ ...like, id: `long-${i}`, name: `Long Model ${String(i).padStart(3, '0')}` }))] } });
  });
const rows = (app) => app.locator('#model-list .model-item');
const open = async (app, n) => {
  await many(app, n);
  await app.click('#model-btn');
  await expect.poll(() => rows(app).count()).toBeGreaterThan(n);
};
/** Types quickly, all in one go of the page → how often the list was drawn: at once, and in all. */
const type = (app, text) =>
  app.evaluate(async (text) => {
    const box = document.querySelector('#model-search');
    let draws = 0;
    const watch = new MutationObserver((l) => (draws += l.filter((r) => r.removedNodes.length > 1).length));
    watch.observe(document.querySelector('#model-list'), { childList: true });
    for (const c of text) {
      box.value += c;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    }
    const now = draws;
    await new Promise((r) => setTimeout(r, 500));
    watch.disconnect();
    return { now, all: draws };
  }, text);

test('a long list: the letters come before the list, drawn once for all of them, and every row can be reached and tapped', async ({ app }) => {
  await open(app, 400);
  expect(await type(app, 'long model 3')).toEqual({ now: 0, all: 1 });
  await expect(rows(app)).toHaveCount(100);
  const last = rows(app).last();
  // what is off screen is not laid out, but it is there: for the keyboard and for a screen reader
  expect(await last.evaluate((r) => [getComputedStyle(r).contentVisibility, r.querySelector('.model-title').checkVisibility({ contentVisibilityAuto: true })])).toEqual(['auto', false]);
  await expect(rows(app).and(app.getByRole('button', { name: /^Long Model 399/ }))).toHaveCount(1);
  await last.focus();
  await expect(last).toBeInViewport();
  // the whole ☆ can be tapped, to its edges
  const star = last.locator('.fav-star');
  await last.scrollIntoViewIfNeeded();
  expect(
    await star.evaluate((s) => {
      const b = s.getBoundingClientRect();
      return [[b.left + 1, b.top + 1], [b.right - 1, b.top + 1], [b.left + 1, b.bottom - 1], [b.right - 1, b.bottom - 1]].map(([x, y]) => document.elementFromPoint(x, y) === s);
    }),
  ).toEqual([true, true, true, true]);
  await star.click();
  await expect(app.locator('#model-filters .filter-chip.fav')).toHaveText('★ Favorites 1');
  await rows(app).last().focus();
  await app.keyboard.press('Enter');
  await expect(app.locator('#model-name')).toHaveText('Long Model 399');
});

test('a chip draws at once, and nothing is drawn after it for the letters before', async ({ app }) => {
  await open(app, 400);
  expect(
    await app.evaluate(async () => {
      const box = document.querySelector('#model-search');
      box.value = 'long model 01';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#model-filters .filter-chip').click();
      const first = document.querySelector('#model-list .model-item');
      const n = document.querySelectorAll('#model-list .model-item').length;
      await new Promise((r) => setTimeout(r, 300));
      return [n, first.isConnected];
    }),
  ).toEqual([10, true]);
});

test('a short list is as before', async ({ app }) => {
  await app.click('#model-btn');
  await expect(rows(app).first()).toBeVisible();
  await expect(app.locator('#model-list')).not.toHaveClass(/quick/);
  const r = await type(app, 'glm');
  expect(r.now).toBeGreaterThan(0);
  expect(r.all).toBe(r.now);
});

test('switched off, a long list is as before', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('speed:picker-short-list', '0'));
  await open(app, 400);
  expect(await type(app, 'long model 3')).toEqual({ now: 12, all: 12 });
  await expect(rows(app)).toHaveCount(100);
  expect(await rows(app).last().evaluate((r) => getComputedStyle(r).contentVisibility)).toBe('visible');
});

test('a ☆ in the middle of a long list: the list stays where it is under your finger', async ({ app }) => {
  // with a row of Claude Code's above it, higher than most (a Linux that has it, but never starts it)
  await app.addInitScript(() => {
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true }),
      addListener: async () => ({ remove() {} }),
      kill: async () => {},
      exec: async ({ cmd }) => ({ output: cmd.startsWith('# ocm-claude status') ? '@@NODE v22.11.0\n@@PY yes\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END' : '', exit: 0 }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await open(app, 400);
  await expect(app.locator('#model-list .cc-model')).toHaveCount(1, { timeout: 15000 });
  await expect(app.locator('#model-list .cc-model')).toContainText('loads when Claude Code answers'); // (asked, no answer: nothing is drawn again by itself)
  const card = app.locator('#model-sheet .sheet-card');
  // down in steps, as a finger does it; then a jump, over rows that were never laid out
  for (const jump of [false, true]) {
    await card.evaluate(async (c, jump) => {
      const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      if (jump) c.scrollTop = c.scrollHeight * 0.95;
      else for (c.scrollTop = 0; c.scrollTop < c.scrollHeight * 0.6; c.scrollTop += 400) await frame();
      for (let i = 0; i < 10; i++) await frame();
    }, jump);
    const got = await card.evaluate(async (c) => {
      const box = c.getBoundingClientRect();
      const at = (id) => Math.round([...c.querySelectorAll('.model-item')].find((r) => r.dataset.id === id).getBoundingClientRect().top);
      const row = [...c.querySelectorAll('.model-item')].find((r) => r.getBoundingClientRect().top > box.top + 150);
      const id = row.dataset.id;
      const before = at(id);
      row.querySelector('.fav-star').click();
      const tops = [];
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r)), tops.push(at(id));
      const starred = [...c.querySelectorAll('.model-item')].find((r) => r.dataset.id === id).querySelector('.fav-star').textContent;
      return { moved: Math.max(...tops.map((t) => Math.abs(t - before))), starred };
    });
    expect(got).toEqual({ moved: 0, starred: '★' });
  }
});
