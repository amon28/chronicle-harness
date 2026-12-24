// Decision 650 (the audit of every feature): roleplay. Each of these failed before it.
import { test, expect, send, lastRequest, closeSheets, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));

async function startRoleplay(app) {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
}
const sse = (text) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
});
/** Answers the helper whose system prompt starts with `start` through `answer(route)`; everything else goes to the mock. */
const helper = (app, start, answer) =>
  app.route(`${MOCK}/**`, (route) => {
    let body;
    try {
      body = route.request().postDataJSON();
    } catch {
      body = null;
    }
    if (body?.messages && String(body.messages[0]?.content).startsWith(start)) return answer(route);
    return route.continue();
  });
const chat = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const g = globalThis.__ocmChatsReq();
        g.onsuccess = () => res(g.result[0] || null);
      }),
  );
const openChatSheet = async (app, box) => {
  await app.click('#persona-name-btn');
  await app.click(`#${box} > summary`);
};
const TRACKER = 'You keep the scene state';
const STORY = 'You keep the "story memory"';

test.describe('scene sheet', () => {
  test.use({ appSettings: { prefs: { tracker: true, storyMemory: false } } });

  test('a retried reply does not get the scene sheet written from the reply it replaces', async ({ app, request }) => {
    let n = 0;
    await helper(app, TRACKER, (r) => r.fulfill(sse(++n === 1 ? 'Location: the old mill' : 'Location: the burning tower')));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(async () => (await chat(app))?.tracker?.text || '').toContain('old mill');
    await send(app, 'I follow her.');
    await expect.poll(async () => (await chat(app))?.tracker?.text || '').toContain('burning tower');
    await app.locator('.msg.assistant').last().locator('.act-more').click();
    await app.click('#mm-retry');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
    // the request for the new reply (the mock's log holds only what was not answered by the route above)
    const req = await lastRequest(request);
    expect(JSON.stringify(req.messages)).toContain('[Current scene');
    expect(JSON.stringify(req.messages)).not.toContain('burning tower');
  });

  test('a scene sheet you edit while it is being updated is not overwritten', async ({ app }) => {
    let held = null;
    await helper(app, TRACKER, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(() => !!held).toBe(true);
    await openChatSheet(app, 'tracker-box');
    await app.fill('#tracker-text', 'Location: MY OWN PLACE');
    await app.locator('#tracker-text').blur();
    await held.fulfill(sse('Location: the old mill'));
    await app.waitForTimeout(600);
    expect((await chat(app)).tracker.text).toContain('MY OWN PLACE');
  });
});

test.describe('story memory', () => {
  test.use({ appSettings: { prefs: { storyEvery: 2 } } });

  test('"Rebuild from whole chat" that fails keeps the story memory you had', async ({ app }) => {
    let fail = false;
    await helper(app, STORY, (r) => (fail ? r.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '{"error":{"message":"down"}}' }) : r.fulfill(sse('- The first story.'))));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(async () => (await chat(app))?.story?.text || '').toContain('first story');
    await openChatSheet(app, 'story-box');
    await app.fill('#story-text', '- Something I wrote by hand.');
    await app.locator('#story-text').blur();
    await expect.poll(async () => (await chat(app)).story.text).toContain('by hand');
    fail = true;
    app.once('dialog', (d) => d.accept());
    await app.click('#story-rebuild');
    await expect(app.locator('#toast')).toContainText('failed');
    await expect(app.locator('#story-text')).toHaveValue(/by hand/);
  });

  test('a story memory you edit while it is being updated is not overwritten', async ({ app }) => {
    let held = null;
    await helper(app, STORY, (r) => (held = r));
    await startRoleplay(app);
    await send(app, 'I look around.');
    await expect.poll(() => !!held).toBe(true);
    await openChatSheet(app, 'story-box');
    await app.fill('#story-text', '- Something I wrote by hand.');
    await app.locator('#story-text').blur();
    await held.fulfill(sse('- The helper version.'));
    await app.waitForTimeout(800);
    expect((await chat(app)).story.text).toContain('by hand');
  });
});

const entry = (o) => ({ id: 'le_1', name: 'Tower', keys: ['tower'], secondaryKeys: [], content: 'TOWERFACT the tower is black.', enabled: true, position: 'before', order: 100, probability: 100, ...o });
const withBook = (o) => ({ lorebooks: [{ id: 'lb_1', name: 'World', entries: [entry(o)], scanDepth: 4, budgetTokens: 2048, recursive: true }], userPersonas: [{ id: 'u1', name: 'Alex', description: '', lorebookId: 'lb_1' }], defaultUserPersonaId: 'u1' });

test.describe('lorebook cooldown', () => {
  test.use({ appSettings: withBook({ cooldown: 5 }) });
  test('retrying a reply sends the same lorebook entry again', async ({ app, request }) => {
    await send(app, 'Look at the tower.');
    expect(JSON.stringify((await lastRequest(request)).messages)).toContain('TOWERFACT');
    await app.locator('.msg.assistant').last().locator('.act-more').click();
    await app.click('#mm-retry');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
    expect(JSON.stringify((await lastRequest(request)).messages)).toContain('TOWERFACT');
  });
});

test.describe('lorebook keys', () => {
  test.use({ appSettings: withBook({ keys: ['nothing'] }) });
  test('a /regex/ key with a comma, typed in the editor, works', async ({ app, request }) => {
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="rp"]');
    await app.click('#settings-lorebooks');
    await app.click('#lb-list .persona-item:has-text("World")');
    await app.locator('#lb-entries .lore-entry input.field').first().fill('/to{1,3}wer/i');
    await app.click('#lb-save');
    await closeSheets(app);
    await send(app, 'Look at the tower.');
    expect(JSON.stringify((await lastRequest(request)).messages)).toContain('TOWERFACT');
  });
});

test('a group whose members were all deleted says so instead of not answering', async ({ app }) => {
  await app.evaluate(async () => {
    const db = await new Promise((ok) => (indexedDB.open('chronicle').onsuccess = (e) => ok(e.target.result)));
    const t = db.transaction('conversations', 'readwrite');
    t.objectStore('conversations').put({ id: 'g0', title: 'Empty group', createdAt: 1, updatedAt: Date.now(), personaId: 'gone', group: { members: ['gone', 'gone2'], mode: 'all', name: '', scenario: '' }, messages: [{ role: 'user', content: 'hi', at: 1 }, { role: 'assistant', content: 'hello', personaId: 'gone', at: 2 }] });
    await new Promise((ok) => (t.oncomplete = ok));
    db.close();
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Empty group")');
  await app.fill('#input', 'anyone?');
  await app.click('#send-btn');
  await expect(app.locator('body')).toContainText('Nobody is left in this group', { timeout: 4000 });
});

test('"+ New lorebook" then Back without typing leaves no empty lorebook behind', async ({ app }) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="rp"]');
  await app.click('#settings-lorebooks');
  await app.click('#lb-new');
  await app.click('#lb-back');
  await expect(app.locator('#lb-list')).not.toContainText('New lorebook');
});
