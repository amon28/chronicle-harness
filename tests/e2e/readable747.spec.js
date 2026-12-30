// Decision 747: a card whose notes are a designed page: the tile, the new chat's header, the lists and the search show
// and find its words, not its code.
import { test, expect } from './helpers.js';

const page = '<div style="background:#111;padding:8px"><style>:root{--theme-main:#fafafa} .box>p{color:red}</style><h2>Avery of the Cape</h2><p>A quiet <b>light</b>house keeper &amp; her gulls. <img src="https://evil.example/x.png" onerror="globalThis.__ran=1"></p><script>globalThis.__ran=1</script></div>';
const card = (o) => JSON.stringify({ spec: 'chara_card_v2', data: { name: 'Avery', description: '{{char}} keeps the lamp for {{user}}.', creator_notes: page, tags: ['sea'], ...o } });
const cards = [
  { name: 'avery.json', mimeType: 'application/json', buffer: Buffer.from(card()) },
  { name: 'bo.json', mimeType: 'application/json', buffer: Buffer.from(card({ name: 'Bo', creator_notes: '<style>:root{--theme-main:#000}</style><div style="height:9px"></div>' })) },
];
const close = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
const CODE = /style|theme|root|script|<|>|&amp;|onerror/;

test('tile, header of a new chat, page, lists and search: words, no code', async ({ app }) => {
  const asked = [];
  app.on('request', (r) => r.url().includes('evil.example') && asked.push(r.url()));
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', cards);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Bo' })).toBeVisible();
  // as a card imported before was kept: 80 characters of code as its line
  await app.evaluate(
    (line) =>
      new Promise((r) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const kv = q.result.transaction('kv', 'readwrite').objectStore('kv');
          kv.get('settings').onsuccess = (e) => {
            const s = e.target.result;
            for (const p of s.personas.filter((x) => x.cardMode)) p.description = p.name === 'Avery' ? line : p.card.creator_notes.slice(0, 80);
            kv.put(s, 'settings').onsuccess = () => r();
          };
        };
      }),
    page.slice(0, 80),
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.click('#persona-tabs [data-ptab="rp"]');
  const list = app.locator('#persona-list .persona-item');
  await expect(list.filter({ hasText: 'Avery' }).locator('.persona-desc').first()).toHaveText('Avery of the Cape A quiet lighthouse keeper & her gulls.');
  await expect(list.filter({ hasText: 'Bo' }).locator('.persona-desc')).toHaveText('Bo keeps the lamp for Alex.');
  await app.fill('#persona-search', 'theme');
  await expect(app.locator('#persona-list')).toContainText('No matches.');
  await app.fill('#persona-search', 'lighthouse');
  await expect(list).toHaveCount(1);
  await close(app);
  await app.click('#menu-btn');
  await app.click('.mode-tab[data-mode="rp"]');
  await app.mouse.click(400, 300); // beside the drawer: closes it
  await expect(app.locator('#drawer')).not.toHaveClass(/open/);
  const blurbs = app.locator('.char-card .cc-blurb');
  await expect(blurbs.filter({ hasText: 'lighthouse keeper & her gulls.' })).toHaveCount(1);
  for (const t of await blurbs.allTextContents()) expect(t).not.toMatch(CODE);
  await app.screenshot({ path: 'test-results/tile747.png' });
  await app.fill('.char-search', 'style');
  await expect(app.locator('.char-none')).toBeVisible();
  await app.fill('.char-search', 'gulls');
  await expect(app.locator('.persona-pick[data-pid]:visible')).toHaveCount(1);
  await app.fill('.char-search', '');
  // the page: notes that are only a style show the description instead
  await app.click('.persona-pick:has-text("Bo")');
  await expect(app.locator('.cv-summary')).toContainText('keeps the lamp');
  await app.click('#cv-chat');
  await expect(app.locator('.empty-sub')).toContainText('Bo keeps the lamp for Alex. ·');
  expect(asked).toEqual([]); // (her own page below shows the notes as they were designed, pictures too)
  await app.click('.persona-pick:has-text("Avery")');
  await app.click('#cv-chat');
  await expect(app.locator('.empty-sub')).toContainText('Avery of the Cape');
  expect(await app.locator('.empty-sub').textContent()).not.toMatch(CODE);
  await app.screenshot({ path: 'test-results/header747.png' });
  await app.evaluate(() => document.querySelector('.persona-pick.add:nth-child(3)').click()); // the group's members
  for (const t of await app.locator('#ge-members .persona-desc').allTextContents()) expect(t).not.toMatch(CODE);
  await expect(app.locator('#ge-members')).toContainText('lighthouse');
  expect(await app.evaluate(() => globalThis.__ran)).toBeUndefined();
});
