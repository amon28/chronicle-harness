import { test, expect, closeSheets } from './helpers.js';

// A long memory list draws its newest 200 rows; the others are one tap away

const memories = Array.from({ length: 250 }, (_, i) => ({ id: 'm' + i, text: `Fact number ${i}`, scope: 'global', source: 'manual', createdAt: 1, updatedAt: Date.now() }));
test.use({ appSettings: { memories } });

test('the newest 200, then all of them, and it stays so while the list is open', async ({ app }) => {
  const rows = app.locator('#mem-list .mem-item');
  const all = app.locator('#mem-list button', { hasText: 'Show all 250' });
  await app.click('#menu-btn');
  await app.click('#open-memory');
  await expect(app.locator('#mem-count')).toContainText('250 memories');
  await expect(rows).toHaveCount(200);
  await expect(rows.first()).toContainText('Fact number 249');
  await expect(rows.last()).toContainText('Fact number 50');
  await rows.last().locator('[aria-label="Always send this memory"]').click(); // drawn again: still 200
  await expect(rows.last().locator('[aria-label="Unpin memory"]')).toBeVisible();
  await expect(rows).toHaveCount(200);
  await all.click();
  await expect(rows).toHaveCount(250);
  await expect(rows.last()).toContainText('Fact number 0');
  await expect(all).toHaveCount(0);
  await rows.last().locator('[aria-label="Delete memory"]').click();
  await app.click('#choose-list .menu-item.danger'); // asked first (decision 709)
  await expect(rows).toHaveCount(249);
  await closeSheets(app);
  await app.click('#menu-btn');
  await app.click('#open-memory');
  await expect(rows).toHaveCount(200);
  await expect(app.locator('#mem-list button', { hasText: 'Show all 249' })).toBeVisible();
});

test('up to 200 there is no button', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-memory');
  for (let i = 0; i < 50; i++) {
    await app.locator('#mem-list [aria-label="Delete memory"]').first().click();
    await app.click('#choose-list .menu-item.danger');
    await expect(app.locator('#mem-count')).toContainText(`${249 - i} memories`);
  }
  await expect(app.locator('#mem-list .mem-item')).toHaveCount(200);
  await expect(app.locator('#mem-list button', { hasText: 'Show all' })).toHaveCount(0);
});
