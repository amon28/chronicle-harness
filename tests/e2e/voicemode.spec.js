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
  };
};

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
  await app.click('#vm-end');
  await expect(app.locator('#voice-mode')).toBeHidden();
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
