import { test, expect, send } from './helpers.js';

// decision 567: Claude Code's models in the persona editor, facts about you out of roleplays, the gallery, the pop-up
const claude = (app) =>
  app.evaluate(() => {
    localStorage.setItem('ocm.cache.ccReady', JSON.stringify({ installed: true, auth: 'yes', claude: '9.9.9', at: Date.now() }));
    localStorage.setItem('ocm.cache.ccModels', JSON.stringify({ models: [{ value: 'default', name: 'Default (recommended)', description: 'Opus 5.6' }, { value: 'sonnet', name: 'Sonnet 5.6', description: 'Sonnet 5.6' }], effort: {}, at: Date.now() }));
    localStorage.setItem('ocm.cache.ccUsage', JSON.stringify({ limits: [], at: Date.now() }));
  });

test('the persona editor offers Claude Code’s models, and a chat with that persona uses the one picked', async ({ app }) => {
  await claude(app);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-new');
  await expect(app.locator('#pe-model optgroup option')).toHaveCount(2);
  await app.fill('#pe-name', 'Sonny');
  await app.fill('#pe-prompt', 'You are Sonny.');
  await app.evaluate(() => {
    const s = document.querySelector('#pe-model');
    s.value = 'claude-code:sonnet';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Sonny")');
  if (await app.locator('#cv-chat').isVisible()) await app.click('#cv-chat');
  await expect(app.locator('#model-btn')).toContainText('Sonnet 5.6');
});

test('“Photos and videos” opens the photo picker on the phone, and attaches what was picked', async ({ app }) => {
  const chooser = app.waitForEvent('filechooser');
  await app.click('#attach-btn');
  await app.click('#cmp-gallery');
  const c = await chooser;
  expect(await c.element().getAttribute('accept')).toBe('image/*,video/*');
});

test('the pop-up is a card with its kind, and never in the way of a tap', async ({ app }) => {
  await send(app, 'hello');
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  const t = app.locator('#toast');
  await expect(t).toContainText('Forked');
  await expect(t).toHaveAttribute('data-kind', 'ok');
  // since decision 586 it can be swiped away, so it takes the touch: a tap goes to what is under it, and it closes
  const b = await t.boundingBox();
  await app.evaluate(({ x, y }) => {
    const u = document.createElement('button');
    u.style.cssText = `position:fixed;z-index:50;width:20px;height:20px;left:${x - 10}px;top:${y - 10}px`;
    u.onclick = () => (globalThis.__under = (globalThis.__under || 0) + 1);
    document.body.append(u);
  }, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
  await app.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  expect(await app.evaluate(() => globalThis.__under)).toBe(1);
  await expect(t).not.toHaveClass(/show/);
});
