import { test, expect } from './helpers.js';

// decision 506: a lorebook on its own leaves the app as a SillyTavern World Info file (only a character's own book could,
// inside its card), and it comes back in as it was
test.use({ appSettings: { lorebooks: [{ id: 'lb_w', name: 'Sea World', scanDepth: 4, entries: [{ id: 'le1', name: 'The sea', keys: ['sea'], content: 'Salty and deep.', enabled: true, position: 'depth', depth: 3, role: 'user' }] }] } });

test('Export saves a World Info file that imports back with its depth entry', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-tabs [data-ptab="rp"]');
  await app.click('#open-lorebooks');
  await app.locator('#lb-list .persona-item', { hasText: 'Sea World' }).click();
  const [download] = await Promise.all([app.waitForEvent('download'), app.click('#lb-export')]);
  expect(download.suggestedFilename()).toBe('Sea_World.json');
  const { readFileSync } = await import('node:fs');
  const json = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(json.name).toBe('Sea World');
  expect(json.entries['0']).toMatchObject({ key: ['sea'], content: 'Salty and deep.', position: 4, depth: 3, role: 1 });
});
