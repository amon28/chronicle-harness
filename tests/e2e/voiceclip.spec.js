import { test, expect, MOCK } from './helpers.js';

// decision 568: a voice message in a reply, played with its waveform; and the hands-free conversation one tap away
const fake = () => {
  globalThis.__clips = [];
  // two seconds: a quiet second, then a loud one
  const wav = () => {
    const n = 16000;
    const b = new DataView(new ArrayBuffer(44 + n * 2));
    const s = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.sin(i / 4) * (i < 8000 ? 2000 : 28000), true);
    return btoa(String.fromCharCode(...new Uint8Array(b.buffer)));
  };
  globalThis.__ocmSpeech = {
    addListener: () => Promise.resolve({ remove() {} }),
    speak: async () => {},
    stop: async () => {},
    clip: async (o) => (globalThis.__clips.push(o), { data: wav() }),
    micPermission: async () => ({ granted: true }),
    startLive: async () => {},
    stopLive: async () => {},
    voices: async () => ({ voices: [], engines: [] }),
  };
};
const open = async (app, conv) => {
  await app.addInitScript(fake);
  await app.evaluate(async (c) => {
    await new Promise((res) => {
      const r = indexedDB.open('chronicle');
      r.onsuccess = () => {
        const tx = r.result.transaction('conversations', 'readwrite');
        tx.objectStore('conversations').put(c);
        tx.oncomplete = res;
      };
    });
  }, conv);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};

test('a [voice: …] line is a voice message: real waveform, plays, pauses, jumps, shows its words', async ({ app }) => {
  const t = Date.now();
  await open(app, { id: 'vc', title: 'Voice note', createdAt: t, updatedAt: t, messages: [{ role: 'user', content: 'hi', at: t }, { role: 'assistant', content: 'She sends you something.\n\n[voice: "Hey, *call me* when you can."]', at: t }] });
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("Voice note")');
  const clip = app.locator('.voice-clip');
  await expect(clip).toHaveCount(1);
  await expect(app.locator('.msg.assistant')).not.toContainText('[voice');
  // the waveform is the sound's: the first half quiet, the second loud
  await expect(clip.locator('.vc-time')).toHaveText('0:02');
  const bars = await clip.locator('.vc-wave i').evaluateAll((l) => l.map((x) => parseInt(x.style.height)));
  expect(bars[5]).toBeLessThan(20);
  expect(bars[30]).toBeGreaterThan(80);
  expect(await app.evaluate(() => globalThis.__clips.map((c) => c.text))).toEqual(['Hey, call me when you can.']);
  await clip.locator('.vc-play').click();
  await expect(clip).toHaveClass(/playing/);
  await expect(clip.locator('.vc-wave i.past').nth(3)).toBeVisible();
  await clip.locator('.vc-play').click();
  await expect(clip).not.toHaveClass(/playing/);
  const box = await clip.locator('.vc-wave').boundingBox();
  await app.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
  await expect.poll(() => clip.locator('.vc-wave i.past').count()).toBeGreaterThan(28);
  await clip.locator('.vc-aa').click();
  await expect(clip.locator('.vc-text')).toBeVisible();
  // played to the end: ready to play again, and made only once
  await expect(clip).not.toHaveClass(/playing/, { timeout: 6000 });
  expect(await app.evaluate(() => globalThis.__clips.length)).toBe(1);
  if (process.env.SHOT) await app.screenshot({ path: process.env.SHOT });
});

test.describe('in a voice paid by the character', () => {
  test.use({ appSettings: { elevenKey: 'k', prefs: { ttsEngine: 'elevenlabs', ttsVoice: '21m00Tcm4TlvDq8ikWAM' } } });
  test('no sound is asked for before a tap: guessed bars until then, its own after', async ({ app }) => {
    let asked = 0;
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    let sound = null;
    await app.route('https://api.elevenlabs.io/**', async (r) => {
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
      asked++;
      return r.fulfill({ headers: { ...cors, 'content-type': 'audio/mpeg' }, body: sound });
    });
    const t = Date.now();
    const lines = Array.from({ length: 12 }, (_, i) => `${'Some words between them. '.repeat(20)}\n\n[voice: "Message number ${i}, call me when you can."]`);
    await open(app, { id: 'vc', title: 'Voice note', createdAt: t, updatedAt: t, messages: [{ role: 'user', content: 'hi', at: t }, { role: 'assistant', content: lines.join('\n\n'), at: t }] });
    sound = Buffer.from(await app.evaluate(async () => (await globalThis.__ocmSpeech.clip({})).data), 'base64');
    const look = async () => {
      await app.click('#menu-btn');
      await app.click('.conv-title:has-text("Voice note")');
      await expect(app.locator('.voice-clip')).toHaveCount(12);
      for (let i = 0; i < 12; i++) {
        await app.locator('.voice-clip').nth(i).scrollIntoViewIfNeeded();
        await app.waitForTimeout(60);
      }
    };
    await look();
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await look();
    const clip = app.locator('.voice-clip').last();
    await expect(clip.locator('.vc-time')).toHaveText(/^~0:/);
    expect(asked).toBe(0);
    await clip.locator('.vc-play').click();
    await expect(clip).toHaveClass(/playing/);
    await expect(clip).not.toHaveClass(/playing/, { timeout: 6000 });
    const loud = () => clip.locator('.vc-wave i').nth(30).evaluate((x) => parseInt(x.style.height));
    expect(await loud()).toBeGreaterThan(80);
    expect(asked).toBe(1);
    // drawn anew: the sound made before is used, without a request
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await expect(app.locator('.voice-clip')).toHaveCount(0);
    await look();
    await expect(clip.locator('.vc-time')).toHaveText('0:02');
    expect(asked).toBe(1);
  });
});

test.describe('an agent', () => {
  test.use({ appSettings: { model: 'kimi-k3', prefs: { tools: true, toolWeb: false, toolPython: false } } });
  test('sends a sound file with send_audio: a player with its waveform, spoken messages off', async ({ app, request }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.setInputFiles('#file-input', { name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(await app.evaluate(async () => (await globalThis.__ocmSpeech.clip({})).data), 'base64') });
    await expect(app.locator('#attachments .file-chip')).toHaveCount(1);
    await app.fill('#input', 'cut it\nDOCALLS [["list_files",{}],["send_audio",{"path":"beep.wav"}],["send_audio",{"path":"nothing.wav"}]]');
    await app.click('#send-btn');
    const reply = app.locator('.msg.assistant').last();
    await expect(reply).toContainText('Not sent: nothing.wav (not found)');
    await expect(reply.locator('.voice-clip')).toHaveCount(1);
    await expect(reply.locator('.voice-clip .vc-time')).toHaveText('0:02');
    // the message is drawn again when the reply ends: guessed bars first, the sound's own a moment later
    const bar = (n) => reply.locator('.vc-wave i').nth(n).evaluate((x) => parseInt(x.style.height));
    await expect.poll(() => bar(5)).toBeLessThan(20);
    await expect.poll(() => bar(30)).toBeGreaterThan(80);
    // the phone's voice was not used, and the tool does not offer it
    expect(await app.evaluate(() => globalThis.__clips.length)).toBe(1); // the one this test made itself
    const reqs = (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.tools);
    const tool = reqs.at(-1).tools.find((x) => x.function?.name === 'send_audio').function;
    expect(Object.keys(tool.parameters.properties)).toEqual(['path']);
  });
});

test('hands-free is one tap away while nothing is typed', async ({ app }) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect(app.locator('#talk-btn')).toBeVisible();
  await app.fill('#input', 'x');
  await expect(app.locator('#talk-btn')).toBeHidden();
  await app.fill('#input', '');
  await app.click('#talk-btn');
  await expect(app.locator('#voice-mode')).toBeVisible();
  await expect(app.locator('#voice-mode')).toHaveAttribute('data-phase', 'listening');
});
