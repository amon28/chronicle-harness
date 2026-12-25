import { test, expect } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// What the audit of the phone's own voices found (decision 662): personas, a long reading, voice messages
const fake = () => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  const addListener = (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove() {} }));
  const g = (globalThis.__neu = { said: [], clips: [], hold: null, rates: [] });
  const wav = () => {
    const n = 16000;
    const b = new DataView(new ArrayBuffer(44 + n * 2));
    const s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true);
    return btoa(String.fromCharCode(...new Uint8Array(b.buffer)));
  };
  globalThis.__ocmNeu = {
    addListener,
    status: async () => ({ engine: true, ready: true, backbone: true, decoder: true, bytes: 1, mine: [{ id: 'my-aaaaaa1', label: 'Alex', language: 'en', manner: 'calm' }] }),
    warm: async () => {},
    say: async (x) => (g.said.push(x), void setTimeout(() => emit('neuDone', { id: x.id, how: 'done', firstMs: 50, makeMs: 100, soundMs: 1000 }), 30)),
    clip: async (x) => (g.clips.push(x), { data: wav() }),
    stop: async () => {},
  };
  globalThis.__ocmSpeech = {
    addListener,
    speak: async () => {},
    stop: async () => {},
    voices: async (o) => {
      if (g.hold) await new Promise((r) => g.hold.push(r)); // answers when it is let
      return { voices: o?.engine === 'x' ? [{ name: 'x-one', lang: 'en', network: false }] : [], engines: [{ name: 'g', label: 'Google' }, { name: 'x', label: 'Another' }], engine: 'g', defaultEngine: 'g' };
    },
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    g.rates.push(this.playbackRate);
    return play.call(this);
  };
};
const start = async (app, convs = []) => {
  await app.addInitScript(fake);
  await app.evaluate(async (convs) => {
    await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const tx = r.result.transaction('conversations', 'readwrite');
        for (const c of convs) tx.objectStore('conversations').put(c);
        tx.oncomplete = res;
      };
    });
  }, convs);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const neu = (app) => app.evaluate(() => ({ ...globalThis.__neu, hold: 0 }));
const persona = (id, name, voice) => ({ id, name, avatar: { emoji: '⭐', bg: '#eab308' }, prompt: 'Be brief.', ...(voice ? { voice } : {}) });

test.describe('the voice of a persona', () => {
  test.use({
    appSettings: {
      prefs: {},
      personas: [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), persona('p1', 'Anna', { name: 'my-aaaaaa1', engine: 'neutts', label: 'Alex (cloned) · en' }), persona('p2', 'Berta', { name: 'x-one', engine: 'x' }), persona('p3', 'Carla', { name: 'my-gone999', engine: 'neutts', label: 'Sam (cloned) · en' })],
    },
  });
  const open = async (app, name) => {
    if (!(await app.locator('#personas-sheet.open').count())) {
      await app.click('#menu-btn');
      await app.click('#open-personas');
    }
    await app.click(`#persona-list .persona-item:has-text("${name}")`);
  };
  test('stays when it is saved before the list is there, when it is not in the list, and is not given to another', async ({ app }) => {
    await start(app);
    // saved while the voices load
    await app.evaluate(() => (globalThis.__neu.hold = []));
    await open(app, 'Anna');
    await app.click('#pe-voice-box summary');
    await expect(app.locator('#pe-voice-status')).toHaveText('Loading voices…');
    await app.click('#pe-save');
    await open(app, 'Anna');
    await expect(app.locator('#pe-voice-sum')).toHaveText('– Alex (cloned) · en');
    // the list of Anna's engine comes when Berta is open
    await app.click('#pe-voice-box summary');
    await app.click('#pe-save');
    await open(app, 'Berta');
    await app.evaluate(() => globalThis.__neu.hold.splice(0).forEach((f) => f()));
    await app.waitForTimeout(200);
    await expect(app.locator('#pe-voice option')).toHaveCount(0);
    await app.click('#pe-save');
    await app.evaluate(() => (globalThis.__neu.hold = null));
    await open(app, 'Berta');
    await expect(app.locator('#pe-voice-sum')).toHaveText('– x-one');
    await app.click('#pe-voice-box summary');
    await expect(app.locator('#pe-voice')).toHaveValue('x-one');
    await expect(app.locator('#pe-voice-engine')).toHaveValue('x');
    await app.click('#pe-save');
    // a voice that was deleted: named, and kept until another is picked
    await open(app, 'Carla');
    await app.click('#pe-voice-box summary');
    await expect(app.locator('#pe-voice')).toHaveValue('my-gone999');
    await expect(app.locator('#pe-voice option:checked')).toHaveText('Sam (cloned) · en (not found)');
    await app.click('#pe-save');
    await open(app, 'Carla');
    await expect(app.locator('#pe-voice-sum')).toHaveText('– Sam (cloned) · en');
    await app.click('#pe-voice-box summary');
    await app.selectOption('#pe-voice', 'my-aaaaaa1');
    await app.click('#pe-save');
    await open(app, 'Carla');
    await expect(app.locator('#pe-voice-sum')).toHaveText('– Alex (cloned) · en');
  });
});

test.describe('with the phone’s own voice', () => {
  test.use({ appSettings: { prefs: { ttsEngine: 'neutts', ttsVoice: 'oscar', ttsRate: 1.5 } } });
  const t = Date.now();
  const chat = (id, content) => ({ id, title: id, createdAt: t, updatedAt: t, messages: [{ role: 'user', content: 'hi', at: t }, { role: 'assistant', content, at: t }] });
  const go = async (app, title) => {
    await app.click('#menu-btn');
    await app.click(`.conv-title:has-text("${title}")`);
  };
  test('a long chat is read without a word about credits', async ({ app }) => {
    await start(app, [chat('Long one', 'This is a sentence of the story that goes on. '.repeat(160))]);
    await go(app, 'Long one');
    await app.locator('.msg.user').first().locator('[aria-label="More"]').click();
    await app.click('#mm-speak-from');
    await expect.poll(async () => (await neu(app)).said.length).toBeGreaterThan(1);
    await expect(app.locator('#choose-sheet.open')).toHaveCount(0);
  });
  test('a voice message is played at the set speed, and made anew once the voice is tuned', async ({ app }) => {
    await start(app, [chat('Voice note', '[voice: "In broad daylight."]')]);
    await go(app, 'Voice note');
    const play = app.locator('.voice-clip .vc-play');
    await play.click();
    await expect.poll(async () => (await neu(app)).rates).toEqual([1.5]);
    await play.click();
    await play.click();
    await expect.poll(async () => (await neu(app)).rates.length).toBe(2);
    await play.click();
    expect((await neu(app)).clips).toHaveLength(1);
    await app.click('#menu-btn');
    await app.click('#open-settings');
    await app.click('.set-item[data-page="voice"]');
    await app.click('#vs-lift summary');
    await app.fill('#vs-lift-words', 'dayli^ght');
    await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
    await play.click();
    await expect.poll(async () => (await neu(app)).clips.length).toBe(2);
    expect((await neu(app)).clips[1].pieces[0].lifts).toHaveLength(1);
  });
});
