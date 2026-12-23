import { test, expect, send } from './helpers.js';

const pick = (app, n) => app.locator('.empty .persona-pick[data-pid]').nth(n);
const hold = async (app, node) => {
  await app.waitForTimeout(400); // the start screen is drawn once more just after the start
  const b = await node.boundingBox();
  await app.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await app.mouse.down();
  await app.waitForTimeout(500);
  return b;
};
test('held, a character shows its menu; moving on closes it and drags', async ({ app }) => {
  await app.setViewportSize({ width: 390, height: 800 }); // the two stand beside each other in one row
  const name = await pick(app, 1).locator('span').innerText();
  await hold(app, pick(app, 1));
  await expect(app.locator('#hold-menu')).toHaveClass(/open/);
  await expect(app.locator('#hm-title')).toHaveText(name);
  const to = await pick(app, 2).boundingBox();
  await app.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await expect(app.locator('#hold-menu')).not.toHaveClass(/open/);
  await app.mouse.up();
  await expect(pick(app, 2).locator('span')).toHaveText(name);
});
test('let go, the menu stays: duplicate, edit, delete', async ({ app }) => {
  const name = await pick(app, 1).locator('span').innerText();
  const count = await app.locator('.empty .persona-pick[data-pid]').count();
  await hold(app, pick(app, 1));
  await app.mouse.up();
  await expect(app.locator('#hold-menu')).toHaveClass(/open/);
  await app.click('#hm-copy');
  await expect(pick(app, 2).locator('span')).toHaveText(`${name} (copy)`);
  await hold(app, pick(app, 2));
  await app.mouse.up();
  await app.click('#hm-edit');
  await expect(app.locator('#pe-name')).toHaveValue(`${name} (copy)`);
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  app.once('dialog', (d) => d.accept());
  await hold(app, pick(app, 2));
  await app.mouse.up();
  await app.click('#hm-delete');
  await expect(app.locator('.empty .persona-pick[data-pid]')).toHaveCount(count);
});
test('picking a character far down the start screen keeps the place', async ({ app }) => {
  await app.setViewportSize({ width: 390, height: 460 });
  await app.waitForTimeout(400);
  const last = app.locator('.empty .persona-pick[data-pid]').last();
  await last.scrollIntoViewIfNeeded();
  const top = await app.evaluate(() => document.getElementById('messages').scrollTop);
  expect(top).toBeGreaterThan(50);
  const name = await last.locator('span').innerText();
  await last.click();
  await expect(app.locator('.empty-name')).toHaveText(name);
  expect(Math.abs((await app.evaluate(() => document.getElementById('messages').scrollTop)) - top)).toBeLessThan(30);
});
test('a message that pops up is swiped away; a small move keeps it', async ({ app }) => {
  await app.click('#tools-btn');
  await app.click('#tools-switch');
  const t = app.locator('#toast');
  await expect(t).toHaveClass(/show/);
  const b = await t.boundingBox();
  const y = b.y + b.height / 2;
  await app.mouse.move(b.x + 40, y);
  await app.mouse.down();
  await app.mouse.move(b.x + 60, y, { steps: 3 });
  await app.waitForTimeout(3000); // held: it does not run out
  await expect(t).toHaveClass(/show/);
  await app.mouse.move(b.x + 180, y, { steps: 5 });
  await app.mouse.up();
  await expect(t).not.toHaveClass(/show/, { timeout: 500 });
});
test.describe('with every tool on', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('the tools menu has no empty space under it to scroll to', async ({ app }) => {
    await app.click('#tools-btn');
    await app.evaluate(() => {
      const l = document.querySelector('#tools-on-list');
      for (let i = 0; i < 11; i++) l.append(Object.assign(document.createElement('li'), { textContent: `🔍 One more ${i}` })); // as long as with everything on
    });
    await app.waitForTimeout(400);
    const [inner, outer, list, seen] = await app.evaluate(() => {
      const c = document.querySelector('#tools-menu .sheet-card');
      const l = document.querySelector('#tools-on-list');
      return [c.scrollHeight, c.clientHeight, l.scrollHeight, l.clientHeight];
    });
    expect(list).toBeGreaterThan(seen + 20); // the list itself scrolls
    expect(inner).toBeLessThanOrEqual(outer + 1);
  });
});
// decision 595: on the phone the finger's own long press (after ours) selected the words of the menu that had opened
// under it; Android then took the touch away and the icon could not be moved. A real touch, held as long as a finger does
test('held by touch, nothing is selected, and the icon still moves', async ({ app }) => {
  await app.setViewportSize({ width: 390, height: 800 });
  await app.waitForTimeout(400);
  const name = await pick(app, 1).locator('span').innerText();
  const b = await pick(app, 1).boundingBox();
  const to = await pick(app, 2).boundingBox();
  const cdp = await app.context().newCDPSession(app);
  const at = (x, y) => [{ x: Math.round(x), y: Math.round(y) }];
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(x, y) });
  await app.waitForTimeout(500);
  await expect(app.locator('#hold-menu')).toHaveClass(/open/);
  // the menu's words cannot be selected, and a long press that lands on them opens nothing
  const [select, menu] = await app.evaluate(() => {
    const l = document.querySelector('#hm-pin .cm-label');
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    l.dispatchEvent(e);
    return [getComputedStyle(l).userSelect, e.defaultPrevented];
  });
  expect(select).toBe('none');
  expect(menu).toBe(true);
  await app.waitForTimeout(500);
  const [tx, ty] = [to.x + to.width / 2, to.y + to.height / 2];
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(x + ((tx - x) * i) / 8, y + ((ty - y) * i) / 8) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(await app.evaluate(() => String(getSelection()))).toBe('');
  await expect(app.locator('#hold-menu')).not.toHaveClass(/open/);
  await expect(pick(app, 2).locator('span')).toHaveText(name);
  expect(await app.evaluate(() => document.documentElement.classList.contains('holding'))).toBe(false);
});
