// Decision 650 (the audit, area 11): ways to break on-device pictures and speech that held.
import { test, expect, send } from './helpers.js';

const ready = async (app, ...scripts) => {
  for (const s of scripts) await app.addInitScript(s);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const tap = (app, sel) => app.evaluate((s) => document.querySelector(s).click(), sel);

// ---- speech stand-in: live recogniser that waits to be told, counted ----
const speech = () => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  globalThis.__starts = 0;
  globalThis.__spoken = [];
  globalThis.__say = (text) => emit('liveResult', { text });
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ text, id }) => {
      globalThis.__spoken.push(text);
      setTimeout(() => emit('speechDone', { id, how: 'done' }), globalThis.__speakMs || 200);
    },
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => void globalThis.__starts++,
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async ({ engine } = {}) => {
      if (engine === 'slow.engine') await new Promise((r) => setTimeout(r, 1500));
      const name = engine === 'slow.engine' ? 'SlowVoice' : 'PhoneVoice';
      return { voices: [{ name, lang: 'en-US' }, { name: `${name}-fr`, lang: 'fr-FR' }, { name: `${name}-es`, lang: 'es-ES' }], engines: [{ name: 'slow.engine', label: 'Slow engine' }], defaultEngine: '' };
    },
  };
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !!globalThis.__hidden });
  let onLock = null;
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: true, after: 0, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async (n, f) => ((onLock = f), { remove() {} }) };
  globalThis.__lockApp = (locked) => onLock?.({ locked });
};

test('leaving a temporary chat ends the reading aloud of it', async ({ app }) => {
  await ready(app, speech, () => (globalThis.__speakMs = 60000));
  await tap(app, '#drawer-temp');
  await send(app, 'hello');
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-speak');
  await expect(app.locator('#tts-pill')).toBeVisible();
  await tap(app, '#drawer-new');
  await expect(app.locator('#temp-bar')).toBeHidden();
  await expect(app.locator('#tts-pill')).toBeHidden({ timeout: 3000 });
});

