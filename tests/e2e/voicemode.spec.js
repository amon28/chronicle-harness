import { test, expect } from './helpers.js';

const fake = () => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  globalThis.__spoken = [];
  globalThis.__heard = ['hello there', '', ''];
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ text, id }) => {
      globalThis.__spoken.push(text);
      setTimeout(() => emit('speechDone', { id, how: 'done' }), 30);
    },
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => {
      const t = globalThis.__heard.shift() ?? '';
      setTimeout(() => {
        if (t) emit('livePartial', { text: t.split(' ')[0] });
        setTimeout(() => (t ? emit('liveResult', { text: t }) : emit('liveEnd', { error: 'silence' })), 40);
      }, 40);
    },
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async () => ({ voices: [], engines: [] }),
    keepScreen: async ({ on }) => void (globalThis.__screen ||= []).push(on),
  };
};
const screen = (app) => app.evaluate(() => globalThis.__screen || []);

test('voice mode: hears you, sends it, reads the reply aloud as it comes, listens again, pauses after silence', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect(app.locator('#voice-mode')).toBeVisible();
  await expect(app.locator('.msg.user').last()).toContainText('hello there');
  await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 20000 });
  const spoken = await app.evaluate(() => globalThis.__spoken);
  expect(spoken.join(' ')).toContain('Reply 1.');
  // the screen was kept on all the while, and let go when it paused; a tap goes on, and the end lets go again
  expect(await screen(app)).toEqual([true, false]);
  await app.evaluate(() => (globalThis.__heard = ['', '', '', '', '', '', '', '']));
  await app.click('#vm-orb');
  expect(await screen(app)).toEqual([true, false, true]);
  await app.click('#vm-end');
  await expect(app.locator('#voice-mode')).toBeHidden();
  expect(await screen(app)).toEqual([true, false, true, false]);
});

test('the app lock ends it, and the screen may go dark', async ({ app }) => {
  await app.addInitScript(fake);
  await app.addInitScript(() => {
    globalThis.__heard = ['STEPSTHENSLOW'];
    let on = null;
    globalThis.__ocmLock = { state: async () => ({ possible: true, on: true, after: 0, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async (n, f) => ((on = f), { remove() {} }) };
    globalThis.__lockApp = () => on({ locked: true });
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', /thinking|speaking/, { timeout: 15000 });
  expect(await screen(app)).toEqual([true]);
  await app.evaluate(() => globalThis.__lockApp());
  await expect(app.locator('#voice-mode')).toBeHidden();
  expect(await screen(app)).toEqual([true, false]);
});

// the screen goes dark while an agent works and nothing listens, and under a question that waits for your hand
test.describe('the screen beside a working agent', () => {
  test.use({ appSettings: { prefs: { tools: true } } }); // (it listens beside the work only on a tap)
  const begin = async (app, words) => {
    await app.addInitScript(fake);
    await app.addInitScript((w) => (globalThis.__heard = [w]), words);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.fill('#input', '/voice');
    await app.click('#send-btn');
  };
  test('it may go dark once it listens no more, and is on again when it speaks', async ({ app }) => {
    await begin(app, 'SLOWTOOL write a file');
    await expect(app.locator('#vm-status')).toContainText('Working… – tap to talk', { timeout: 15000 });
    expect(await screen(app)).toEqual([true, false]);
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 30000 });
    expect(await app.evaluate(() => globalThis.__spoken.length)).toBeGreaterThan(0);
    const all = await screen(app);
    expect(all.slice(0, 3)).toEqual([true, false, true]); // (and off again between two steps)
    expect(all.at(-1)).toBe(false);
  });
  test('a question of the agent’s keeps no screen on', async ({ app }) => {
    await begin(app, 'ASKME build a page');
    await expect(app.locator('#ask-sheet')).toHaveClass(/open/, { timeout: 15000 });
    await expect.poll(async () => (await screen(app)).at(-1)).toBe(false);
    await app.click('#ask-options .menu-item:has-text("Grid")');
    await expect.poll(async () => (await screen(app)).filter(Boolean).length).toBe(2);
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 30000 });
    expect((await screen(app)).at(-1)).toBe(false);
  });
});

// decision 509: in a roleplay, "read only dialogue" holds in voice mode too – the reply was filtered a sentence at a
// time, so narration with no quotes in it was read, and an *action* over two sentences kept its words
test.describe('voice mode in a roleplay', () => {
  test.use({ appSettings: { prefs: { ttsDialogue: true, ttsSkipActions: true } } });
  test('reads only the dialogue of a reply that streams in', async ({ app }) => {
    await app.addInitScript(fake);
    await app.addInitScript(() => (globalThis.__heard = ['VOICERP go on', '', '']));
    const t = Date.now();
    await app.evaluate(async (conv) => {
      await new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(conv);
          tx.oncomplete = res;
        };
      });
    }, { id: 'vrp', title: 'Voice RP', createdAt: t, updatedAt: t, personaId: 'roleplay', messages: [] });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.click('#menu-btn');
    await app.click('.mode-tab[data-mode="rp"]');
    await app.click('.conv-title:has-text("Voice RP")');
    await app.fill('#input', '/voice');
    await app.click('#send-btn');
    await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'paused', { timeout: 20000 });
    const spoken = (await app.evaluate(() => globalThis.__spoken)).join(' | ');
    expect(spoken).toContain('Fine, suit yourself.');
    expect(spoken).not.toContain('walks to the door');
    expect(spoken).not.toContain('shrugs');
    expect(spoken).not.toContain('gone');
  });
});
