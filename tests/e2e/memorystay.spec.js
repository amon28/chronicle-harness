// What you wrote or pinned stays, learned facts are counted for each persona and roleplay, and the note under a reply
// says what went for a new one.
import { test, expect, send, closeSheets } from './helpers.js';

const many = (n, id, o) => Array.from({ length: n }, (_, i) => ({ id: id + i, text: `${id} fact ${i}`, scope: 'general', source: 'other', createdAt: 1000 + i, updatedAt: 1000 + i, ...o }));
const HAND = { source: 'manual', scope: 'global' };
// what is saved, not only what is on screen
const savedList = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const g = q.result.transaction('kv').objectStore('kv').get('settings');
          g.onsuccess = () => res(g.result?.memories || []);
        };
      }),
  );
const saved = async (app) => (await savedList(app)).map((m) => m.id);
const reload = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const note = (app) => app.locator('.msg.assistant:last-child .mem-note');

test.describe('the 200 entries of the version before', () => {
  const mine = [...many(120, 'hand', HAND), ...many(80, 'learned')];
  test.use({ appSettings: { memories: mine, prefs: { learn: true, episodes: false } } });
  test('all there after the first start, and after something is learned', async ({ app }) => {
    await app.click('#menu-btn');
    await app.click('#open-memory');
    await expect(app.locator('.mem-item')).toHaveCount(200);
    await closeSheets(app);
    await send(app, 'My name is Ann, nice to meet you');
    await expect(note(app).locator('summary')).toContainText('remembered (1)');
    await expect.poll(async () => (await saved(app)).length).toBe(201);
    await reload(app);
    const ids = await saved(app);
    expect(ids.slice(0, 200)).toEqual(mine.map((m) => m.id));
  });
});

test.describe('a persona that knows 200 facts', () => {
  test.use({ appSettings: { memories: [...many(30, 'hand', HAND), ...many(200, 'learned')], prefs: { learn: true, episodes: false } } });
  test('one more: the oldest learned one goes, the note says so, Undo brings it back', async ({ app }) => {
    await send(app, 'My name is Ann, nice to meet you');
    await note(app).locator('summary').click();
    await expect(note(app).locator('li')).toHaveText(['Learned: I learned his name is Ann.', 'Dropped 1 old one to make room (Undo brings it back)']);
    let ids = await saved(app);
    expect(ids).toHaveLength(230);
    expect(ids).not.toContain('learned0');
    expect(ids.filter((x) => x.startsWith('hand'))).toHaveLength(30);
    await note(app).locator('button:has-text("Undo")').click();
    await expect.poll(async () => (await saved(app)).includes('learned0')).toBe(true);
    ids = await saved(app);
    expect(ids).toHaveLength(230);
    expect(ids.every((x) => /^(hand|learned)\d+$/.test(x))).toBe(true);
  });
});

test.describe('a reply of the version before, which dropped 41 you wrote', () => {
  test.use({ appSettings: { memories: many(200, 'hand', HAND), prefs: { learn: true, episodes: false } } });
  test('Undo under it brings them back, and they stay', async ({ app }) => {
    const chat = {
      id: 'c_old',
      title: 'Before',
      createdAt: 1,
      updatedAt: Date.now(),
      personaId: 'general',
      messages: [
        { role: 'user', content: 'hello' },
        { role: 'assistant', content: 'Hi.', personaId: 'general', memoryNotes: ['Learned: Likes tea'], memoryLog: { added: [], updated: [], removed: many(41, 'lost', HAND) } },
      ],
    };
    await app.evaluate(
      (c) =>
        new Promise((res) => {
          const q = indexedDB.open('chronicle');
          q.onsuccess = () => {
            const t = q.result.transaction('conversations', 'readwrite');
            t.objectStore('conversations').put(c);
            t.oncomplete = res;
          };
        }),
      chat,
    );
    await reload(app);
    await app.click('#menu-btn');
    await app.click('.conv-item:has-text("Before")');
    await note(app).locator('summary').click();
    await note(app).locator('button:has-text("Undo")').click();
    await expect.poll(async () => (await saved(app)).length).toBe(241);
    await send(app, 'My name is Ann, nice to meet you');
    await expect(note(app).locator('summary')).toContainText('remembered (1)');
    await reload(app);
    const ids = await saved(app);
    expect(ids).toHaveLength(242);
    expect(ids.filter((x) => x.startsWith('lost'))).toHaveLength(41);
  });
});

test.describe('a fact you pinned after a reply taught it', () => {
  test.use({ appSettings: { prefs: { learn: true, episodes: false } } });
  test('stays pinned through a retry, an edit of your message and a swipe back', async ({ app }) => {
    const shown = async () => (await savedList(app)).map((m) => `${m.pinned ? 'pinned: ' : ''}${m.text}`);
    const answered = () => app.waitForFunction(() => !document.body.classList.contains('streaming'));
    const stays = ['pinned: I learned his name is Ann.'];
    await send(app, 'My name is Ann, nice to meet you');
    await expect(note(app).locator('summary')).toContainText('remembered (1)');
    await app.click('#menu-btn');
    await app.click('#open-memory');
    await app.click('.mem-item button[aria-label="Always send this memory"]');
    await closeSheets(app);
    await expect.poll(shown).toEqual(stays);
    await app.click('.msg.assistant:last-child .act:has-text("Retry")');
    await answered();
    await app.click('.msg.assistant:last-child .pager-btn >> nth=0'); // back to the reply that taught it
    await expect(note(app)).toHaveCount(1);
    await app.click('.msg.user .act:has-text("Edit")');
    await app.fill('#input', 'Which day is it today, please?'); // teaches nothing
    await app.click('#send-btn');
    await answered();
    await expect(note(app)).toHaveCount(0);
    expect(await shown()).toEqual(stays);
    await app.click('.msg.user .pager-btn >> nth=0');
    await expect(note(app)).toHaveCount(1);
    await reload(app);
    expect(await shown()).toEqual(stays);
  });
});
