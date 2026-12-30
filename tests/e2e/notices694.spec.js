import { test, expect, lastRequest } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';
import { FakeCC, idle, last, open, saved, send, type } from './ccfake.js';
import { CHATS, PEOPLE, openSaved, putChats } from './noticechats.js';

// Decision 694: "(A new Claude Code session: …)" stood in italics under the character's picture and name, as if they had
// said it. The app's own notes are notices now, also in chats saved before.
const personas = [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), ...PEOPLE];
test.use({ appSettings: { personas, prefs: { notifyDone: true } } });
const NOTE = /Claude Code session|stopped|restarted|went on by itself|offered|copied/i;
const at = (app, i) => app.locator(`#messages > .msg[data-mi="${i}"]`);
const lines = (box) => box.locator('.app-notice-line').allInnerTexts();
async function load(app, title) {
  await putChats(app);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await openSaved(app, title);
}
const chatOf = (app, id) => saved(app).then((l) => l.find((c) => c.id === id));

test('an old roleplay: above the name, in the middle and at the end; a note alone has no picture and no name', async ({ app }) => {
  await load(app, 'The library');
  // the rows are still the messages, one for one
  expect(await app.locator('#messages > .msg').evaluateAll((l) => l.map((n) => Number(n.dataset.mi)))).toEqual([0, 1, 2, 3, 4, 5]);
  expect(await app.locator('#messages').evaluate((m) => [...m.children].every((n, i) => Number(n.dataset.mi) === i))).toBe(true);
  // the start: above the picture and the name, across the whole row
  const first = at(app, 1);
  expect(await lines(first)).toEqual(['Claude Code restarted · chat restored']);
  const box = await first.locator('.app-notice').boundingBox();
  const name = await first.locator('.msg-model').boundingBox();
  const pic = await first.locator('.msg-avatar').boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(Math.min(name.y, pic.y) + 1);
  expect(Math.abs(box.x + box.width / 2 - 412 / 2)).toBeLessThan(3); // in the middle of the screen
  expect(await first.locator('.msg-col').innerText()).not.toMatch(NOTE);
  expect(await first.locator('.msg-col > .md').innerText()).toBe('A lamp moves between the shelves. “Only me, Alex. And I was hoping it was you.”');
  // the middle and the end: where they stood
  const order = await at(app, 3).locator('.msg-col').evaluate((c) => [...c.children].filter((x) => x.matches('.md, .app-notice')).map((x) => (x.matches('.md') ? x.innerText : x.querySelector('.app-notice-line').innerText)));
  expect(order).toEqual(['She unrolls it on the desk. “Here is the harbour, and here', 'Stopped · length limit reached', 'is the tower.”', 'Stopped']);
  // nobody spoke
  const alone = at(app, 5);
  expect(await lines(alone)).toEqual(['Stopped before it was sent']);
  await expect(alone.locator('.msg-avatar')).toBeHidden();
  await expect(alone.locator('.msg-model')).toBeHidden();
  await expect(alone.locator('.msg-col > .md')).toBeHidden();
  await expect(alone.locator('.msg-actions [aria-label="Retry"]')).toBeVisible();
  await expect(alone.locator('.msg-actions [aria-label="Copy"]')).toHaveCount(0);
  // looking at the chat rewrote nothing
  expect((await chatOf(app, 'n_rp')).messages).toEqual(CHATS[0].messages);
});

test('one line; a tap opens the reason, also for TalkBack; it stays open when the message is drawn again', async ({ app }) => {
  await load(app, 'The library');
  const n = at(app, 1).locator('.app-notice');
  await expect(n.locator('.app-notice-more')).toBeHidden();
  const line = n.locator('summary');
  await expect(line).toHaveAttribute('aria-label', 'Note from the app: Claude Code restarted · chat restored');
  expect((await line.boundingBox()).height).toBeLessThan(44);
  expect((await line.boundingBox()).height).toBeGreaterThanOrEqual(36);
  await line.click();
  await expect(n.locator('.app-notice-more')).toBeVisible();
  await expect(n.locator('.app-notice-more')).toContainText("Android stops the app's Linux");
  await expect(n.locator('.app-notice-more')).toContainText('may be lost');
  // smaller and quieter than what the character says
  const look = await at(app, 1).evaluate((m) => ['.app-notice-line', '.msg-col > .md'].map((q) => getComputedStyle(m.querySelector(q))).map((s) => [parseFloat(s.fontSize), s.color]));
  expect(look[0][0]).toBeLessThan(look[1][0]);
  expect(look[0][1]).not.toBe(look[1][1]);
  // the keyboard and TalkBack open and close it as any folded box
  await line.focus();
  await app.keyboard.press('Enter');
  await expect(n.locator('.app-notice-more')).toBeHidden();
});

test('Copy, Read aloud and Edit have the character’s words only', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => [{ name: 'Alice', lang: 'en-US', localService: true }], speak: (u) => (globalThis.__spoken.push(u.text), setTimeout(() => u.onend?.(), 5)), cancel: () => {} } });
    window.SpeechSynthesisUtterance = function (t) {
      this.text = t;
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (globalThis.__clip = t) } });
  });
  await load(app, 'The library');
  await at(app, 1).locator('[aria-label="Copy"]').click();
  await expect.poll(() => app.evaluate(() => globalThis.__clip)).toBe('*A lamp moves between the shelves.* “Only me, Alex. And I was hoping it was you.”');
  await at(app, 3).locator('[aria-label="Copy"]').click();
  await expect.poll(() => app.evaluate(() => globalThis.__clip)).toBe('*She unrolls it on the desk.* “Here is the harbour, and here\n\nis the tower.”');
  await at(app, 3).locator('[aria-label="Read aloud"]').click();
  await expect.poll(() => app.evaluate(() => globalThis.__spoken.join(' '))).toContain('is the tower');
  expect(await app.evaluate(() => globalThis.__spoken.join(' '))).not.toMatch(NOTE);
  // edited: the box has no note in it, and after Save the note is still a notice; what a model reads has both
  await at(app, 1).locator('[aria-label="Edit"]').click();
  await expect(app.locator('.edit-reply')).toHaveValue('*A lamp moves between the shelves.* “Only me, Alex. And I was hoping it was you.”');
  await app.locator('.edit-reply').fill('“Only me.”');
  await app.click('.edit-box .primary-btn');
  await expect(at(app, 1).locator('.msg-col > .md')).toHaveText('“Only me.”');
  expect(await lines(at(app, 1))).toEqual(['Claude Code restarted · chat restored']);
  await expect.poll(async () => (await chatOf(app, 'n_rp')).messages[1].content).toMatch(/^_\(A new Claude Code session: [\s\S]*\)_\n\n“Only me\.”$/);
  // edited where a note stands in the middle: one box for all of it
  await at(app, 3).locator('[aria-label="Edit"]').click();
  await expect(app.locator('.edit-reply')).toHaveValue(/harbour, and here\n\nis the tower/);
  await expect(at(app, 3).locator('.msg-col > .md')).toHaveCount(0);
  await app.click('.edit-box .ghost-btn');
  await expect.poll(() => lines(at(app, 3))).toEqual(['Stopped · length limit reached', 'Stopped']); // (its text is there once it is drawn again)
});

for (const [title, size] of [['Two at the library', '16px'], ['Two at the library', '30px'], ['The library', '30px'], ['Fix the build', '30px']])
  test(`${title}, text ${size}: whole on the screen, dark and light`, async ({ app }) => {
    await load(app, title);
    await app.evaluate((s) => document.documentElement.style.setProperty('--fs', s), size);
    for (const theme of ['dark', 'light']) {
      await app.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      const got = await app.locator('.app-notice').evaluateAll((l) =>
        l.map((d) => {
          d.open = true;
          const r = [d, ...d.querySelectorAll('.app-notice-line, .app-notice-more')].map((x) => [x.getBoundingClientRect(), x]);
          const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map((v) => ((v /= 255), v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
          const [a, b] = [rgb(getComputedStyle(d).color), rgb(getComputedStyle(document.body).backgroundColor)].sort((x, y) => y - x);
          return { fits: r.every(([b2, x]) => b2.left >= 0 && b2.right <= innerWidth + 0.5 && x.scrollWidth <= x.clientWidth + 1), contrast: (a + 0.05) / (b + 0.05) };
        }),
      );
      expect(got.length).toBeGreaterThan(1);
      for (const g of got) expect(g, theme).toMatchObject({ fits: true });
      for (const g of got) expect(g.contrast, theme).toBeGreaterThan(4.5);
    }
    if (title.startsWith('Two')) {
      expect(await lines(at(app, 1))).toEqual(['New setup · conversation kept']);
      expect(await lines(at(app, 2))).toEqual(['Opus not available · Sonnet answers']);
      await expect(at(app, 2).locator('.msg-model')).toContainText('Tomas');
      await expect(at(app, 2).locator('.msg-col > .md')).toHaveText('Tomas looks at his watch. “By four minutes.”');
    }
  });

test('an agent chat: before the first step, a turn nobody asked for, the PC, and a message of the app to the model', async ({ app }) => {
  await load(app, 'Fix the build');
  expect(await lines(at(app, 1))).toEqual(['Claude Code restarted · chat restored']);
  await expect(at(app, 1).locator('.round-text')).toHaveText('I start them.');
  expect(await lines(at(app, 2))).toEqual(['Claude Code went on by itself']);
  await expect(at(app, 2).locator('.app-notice-more')).toContainText('npm test ended');
  expect(await lines(at(app, 4))).toEqual(['New session on the PC · earlier turns not remembered']);
  // from the app to the model: not typed by you, so no bubble and none of your buttons
  const app3 = at(app, 3);
  expect(await lines(app3)).toEqual(['Ask model job done']);
  await expect(app3.locator('.bubble, .msg-actions, .msg-avatar')).toHaveCount(0);
  await app3.locator('summary').click();
  await expect(app3.locator('.app-notice-more')).toContainText('Your ask_model job job_ab12cd is done.');
});

test('not in a title made for the chat, nor in the search', async ({ app, request }) => {
  await load(app, 'The library');
  await app.click('#chat-more-btn');
  await app.click('#cm-rename');
  await app.click('#cm-rename-ai');
  await expect.poll(async () => JSON.stringify((await lastRequest(request))?.messages || '')).toContain('Only me, Alex');
  expect(JSON.stringify((await lastRequest(request)).messages)).not.toMatch(NOTE);
  // the search over all chats: the words of the characters are found, a note is not one of them
  await app.evaluate(() => (document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()), document.querySelector('#menu-btn').click()));
  await app.fill('#conv-search', 'lamp moves');
  await expect(app.locator('.search-hit-item')).toHaveCount(1);
  await app.fill('#conv-search', 'given the chat so far');
  await expect(app.locator('.search-hit-item')).toHaveCount(0);
});

test.describe('while Claude Code answers', () => {
  let cc;
  let port = 22940;
  test.beforeEach(() => (cc = new FakeCC(port++)));
  test.afterEach(() => cc.stop());

  test('the session is gone: the notice stands above the name from the start; what the app is doing is quiet and goes when the words come', async ({ app }) => {
    await open(app, cc);
    await send(app, cc, 'one');
    cc.restart();
    cc.sessions.clear(); // …and not on disk any more
    let go;
    const hold = new Promise((r) => (go = r));
    cc.onPrompt = async (sid, text) => {
      await hold;
      cc.say(sid, 'Here I am');
      await new Promise((r) => setTimeout(r, 900));
      cc.say(sid, ' again.');
      return text ? 'max_tokens' : '';
    };
    const n = cc.prompts.length;
    await type(app, 'two');
    await expect.poll(() => cc.prompts.length, { timeout: 20000 }).toBeGreaterThan(n);
    const now = last(app).locator('.app-progress');
    await expect(now).toContainText('earlier message');
    await expect(now).toHaveAttribute('role', 'status');
    expect(await lines(last(app))).toEqual(['Claude Code restarted · chat restored']);
    await expect(last(app).locator('.dots')).toBeVisible(); // nothing is said yet
    await last(app).locator('.app-notice summary').click();
    go();
    await expect(last(app).locator('.msg-col > .md')).toContainText('Here I am');
    await expect(now).toHaveCount(0);
    await idle(app);
    expect(await lines(last(app))).toEqual(['Claude Code restarted · chat restored', 'Stopped · length limit reached']);
    await expect(last(app).locator('.app-notice-more').first()).toBeVisible(); // opened while it was written: still open
    await expect(last(app).locator('.msg-col > .md')).toHaveText('Here I am again.');
    // the chat is kept as before: the notes are parts of their own, and in the text
    const m = (await saved(app)).flatMap((c) => c.messages).at(-1);
    expect(m.acpParts.filter((p) => p.app)).toHaveLength(2);
    expect(m.content).toMatch(/^_\(A new Claude Code session: [\s\S]+\)_\n\nHere I am again\.\n\n_\(stopped: max_tokens\)_$/);
    // the session goes on: the notes in the text are what it knows the chat by
    cc.onPrompt = null;
    const sid = [...cc.sessions.keys()].at(-1);
    await send(app, cc, 'three');
    await expect(last(app)).toContainText(`from ${sid}`);
    await expect(last(app).locator('.app-notice')).toHaveCount(0);
  });

  test('the notification of a finished reply has the words only', async ({ app }) => {
    await app.addInitScript(() => {
      globalThis.__notes = [];
      globalThis.__ocmKeepAlive = { start: async () => {}, stop: async () => {}, update: async () => {}, requestPermission: async () => ({ granted: true }), notify: async (o) => globalThis.__notes.push(o), clear: async () => {}, pendingActions: async () => ({ actions: [] }), addListener: async () => ({ remove() {} }) };
      Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
    });
    await open(app, cc);
    await send(app, cc, 'one');
    cc.restart();
    cc.sessions.clear();
    cc.onPrompt = async (sid) => {
      await new Promise((r) => setTimeout(r, 600));
      cc.say(sid, 'It is done.');
      return 'end_turn';
    };
    await type(app, 'two');
    await expect(last(app).locator('.app-notice')).toHaveCount(1, { timeout: 20000 });
    await app.evaluate(() => (globalThis.__away = true));
    await expect.poll(() => app.evaluate(() => globalThis.__notes.length), { timeout: 20000 }).toBeGreaterThan(0);
    expect((await app.evaluate(() => globalThis.__notes.at(-1))).body).toBe('It is done.');
  });
});
