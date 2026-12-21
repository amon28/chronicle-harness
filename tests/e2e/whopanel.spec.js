import { test, expect, send } from './helpers.js';
import { fileURLToPath } from 'node:url';

// decision 523: "when a character is mentioned in a roleplay. I can tap them to view information about them and their
// image. The window slides from right to left. A button on to hide it back."
const seraphina = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));

test('a name in a roleplay reply opens who they are; the tab hides it', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  // a cast member and a look for her
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await app.fill('#pe-look-box .look-words', '1girl, auburn hair, green cloak');
  await app.click('#pe-look-box .look-cast > summary');
  await app.click('#pe-look-box .cast-add');
  await app.locator('#pe-look-box .cast-row .cast-name').fill('Ren');
  await app.locator('#pe-look-box .cast-row .cast-words').fill('1boy, grey hoodie');
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'WHOREPLY');
  const reply = app.locator('.msg.assistant').last();
  await expect(reply.locator('.nm')).toHaveText(['Seraphina', 'Ren']); // not the one in code
  // her: the card's picture, look and description
  await reply.locator('.nm', { hasText: 'Seraphina' }).click();
  const panel = app.locator('.who-panel');
  await expect(panel).toHaveClass(/on/);
  await expect(panel.locator('.who-tag')).toHaveText('In this story');
  await expect(panel.locator('.who-cap h2')).toHaveText('Seraphina');
  await expect(panel.locator('.who-chip')).toHaveText(['1girl', 'auburn hair', 'green cloak']);
  await expect(panel.locator('.who-h', { hasText: 'About' })).toBeVisible();
  await expect(panel.locator('.who-facts')).toContainText('the last message');
  // it slid in from the right: its left edge is inside the screen, its right edge at the screen's
  const vw = await app.evaluate(() => innerWidth);
  await expect.poll(async () => { const b = await panel.boundingBox(); return Math.round(b.x + b.width); }).toBe(vw);
  // › hides it
  await panel.locator('.who-tab').click();
  await expect(panel).not.toHaveClass(/on/);
  // the cast member: their own look, from the card's cast
  await reply.locator('.nm', { hasText: 'Ren' }).click();
  await expect(panel).toHaveClass(/on/);
  await expect(panel.locator('.who-tag')).toHaveText("In Seraphina's cast");
  await expect(panel.locator('.who-chip')).toHaveText(['1boy', 'grey hoodie']);
  await expect(panel.locator('.who-hero')).toHaveClass(/empty/); // no picture of him yet: his initial
  // the dimmed chat hides it too
  await app.mouse.click(10, 300);
  await expect(panel).not.toHaveClass(/on/);
});

test.describe('switched off', () => {
  test.use({ appSettings: { prefs: { rpNameLinks: false } } });
  test('names are plain text', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-personas');
    await app.setInputFiles('#card-file', seraphina);
    await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
    await app.click('#pe-save');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await app.click('.persona-pick:has-text("Seraphina")');
    await app.click('#cv-chat');
    await send(app, 'WHOREPLY');
    await expect(app.locator('.msg.assistant').last()).toContainText('Seraphina smiles');
    await expect(app.locator('.msg.assistant .nm')).toHaveCount(0);
  });
});

// decision 526: a cast of dozens – each row folds to its name and the start of its look
test('a long cast opens folded: names and looks in a short list, a tap opens one', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await app.click('#pe-look-box .look-cast > summary');
  for (const [n, w] of [['Ren', '1boy, grey hoodie'], ['Mio', '1girl, twin tails'], ['Kai', '1boy, scar'], ['Lin', '1girl, braid']]) {
    await app.click('#pe-look-box .cast-add');
    const row = app.locator('#pe-look-box .cast-row').last();
    await row.locator('.cast-name').fill(n);
    await row.locator('.cast-words').fill(w);
    await expect(row.locator('.cast-sum b')).toHaveText(n); // the folded line follows what is typed
  }
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  const rows = app.locator('#pe-look-box .cast-row');
  await expect(rows).toHaveCount(4);
  await expect(app.locator('#pe-look-box .cast-row[open]')).toHaveCount(0);
  await expect(app.locator('#pe-look-box .cast-sum b')).toHaveText(['Ren', 'Mio', 'Kai', 'Lin']);
  await expect(rows.nth(1).locator('.cast-sum span')).toHaveText('1girl, twin tails');
  await rows.nth(1).locator('.cast-sum').click();
  await expect(rows.nth(1)).toHaveAttribute('open', '');
  await expect(rows.nth(1).locator('.cast-name')).toHaveValue('Mio');
});

// decision 527: "I am creating chars I am also doing their images in different pose"
test("a cast member's pictures: added in the editor, kept, the main one shown in who's who", async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await app.click('#pe-look-box .look-cast > summary');
  await app.click('#pe-look-box .cast-add');
  const row = app.locator('#pe-look-box .cast-row').last();
  await row.locator('.cast-name').fill('Ren');
  await row.locator('.cast-words').fill('1boy, grey hoodie');
  await row.locator('.cast-pic-file').setInputFiles([seraphina, seraphina]); // two poses
  await expect(row.locator('.cast-pic')).toHaveCount(2);
  await expect(row.locator('.cast-pic.main')).toHaveCount(1);
  await expect(row.locator('.cast-thumb')).toBeVisible(); // the folded line shows the main one
  // ✕ takes the second out
  await row.locator('.cast-pic').nth(1).locator('.cast-pic-x').click();
  await expect(row.locator('.cast-pic')).toHaveCount(1);
  await app.click('#pe-save');
  // the one taken out leaves the picture store with the save
  const castKeys = () => app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').getAllKeys();
      q.onsuccess = () => res(q.result.filter((k) => String(k).startsWith('art:cp_')).length);
    };
  }));
  await expect.poll(castKeys).toBe(1);
  // kept
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await expect(app.locator('#pe-look-box .cast-row .cast-pic')).toHaveCount(1);
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  // in a roleplay: his panel shows it, not his initial
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'WHOREPLY');
  await app.locator('.msg.assistant').last().locator('.nm', { hasText: 'Ren' }).click();
  const panel = app.locator('.who-panel');
  await expect(panel).toHaveClass(/on/);
  await expect(panel.locator('.who-hero')).not.toHaveClass(/empty/);
  await expect.poll(() => panel.locator('.who-hero img').evaluate((i) => i.src.startsWith('data:image') || i.src.startsWith('blob:'))).toBe(true);
});

// decision 530: "add aliases on cast too. Sometimes characters have titles. In the cast: Sasen Ashby. In the chat: captain Ashby"
test('a cast member found under another name: the title in a reply opens them', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await app.click('#pe-look-box .look-cast > summary');
  await app.click('#pe-look-box .cast-add');
  const row = app.locator('#pe-look-box .cast-row').last();
  await row.locator('.cast-name').fill('Sasen Ashby');
  await row.locator('.cast-aliases').fill('captain Ashby, the captain');
  await row.locator('.cast-words').fill('1man, naval coat, scar');
  await app.click('#pe-save');
  // kept after reopening
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await expect(app.locator('#pe-look-box .cast-row .cast-aliases')).toHaveValue('captain Ashby, the captain');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'WHOALIAS');
  const reply = app.locator('.msg.assistant').last();
  // "Captain Ashby" (any case) is him; "Captain" alone is not a name of his
  await expect(reply.locator('.nm')).toHaveText(['Captain Ashby', 'Seraphina']);
  await reply.locator('.nm', { hasText: 'Captain Ashby' }).click();
  const panel = app.locator('.who-panel');
  await expect(panel).toHaveClass(/on/);
  await expect(panel.locator('.who-cap h2')).toHaveText('Sasen Ashby');
  await expect(panel.locator('.who-sub')).toHaveText('Also called captain Ashby, the captain');
  await expect(panel.locator('.who-chip')).toHaveText(['1man', 'naval coat', 'scar']);
});

// decision 557: "when it is a single character card. I can't add more images since that char is not a cast. Adding the
// char as a cast prioritizes the char card." A cast row with the card's own character's name is that character's
// pictures: tapping their name shows them first, the card's art beside them – one panel, not two people of one name.
test("the card's own character's pictures: a cast row with their name, shown first in their panel", async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', seraphina);
  await app.locator('#persona-list .persona-item', { hasText: 'Seraphina' }).click();
  await app.evaluate(() => (document.querySelector('#pe-look-box').open = true));
  await app.click('#pe-look-box .look-cast > summary');
  await app.click('#pe-look-box .cast-add');
  const row = app.locator('#pe-look-box .cast-row').last();
  await row.locator('.cast-name').fill('Seraphina');
  await row.locator('.cast-pic-file').setInputFiles([seraphina, seraphina]);
  await expect(row.locator('.cast-pic')).toHaveCount(2);
  await app.click('#pe-save');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
  await send(app, 'WHOREPLY');
  const reply = app.locator('.msg.assistant').last();
  await reply.locator('.nm', { hasText: 'Seraphina' }).click();
  const panel = app.locator('.who-panel');
  await expect(panel).toHaveClass(/on/);
  await expect(panel.locator('.who-tag')).toHaveText('In this story'); // still the card's character
  // her pictures first (main, 2), then the card's art
  await expect(panel.locator('.who-pics .who-mood span')).toHaveText(['main', '2', 'card']);
  await expect(panel.locator('.who-hero')).not.toHaveClass(/empty/);
  const names = await app.evaluate(() => [...document.querySelectorAll('.msg.assistant .nm')].map((b) => b.dataset.who));
  expect(names.filter((k) => k.startsWith('c:'))).toEqual([]); // no second "Seraphina" from the cast
});
