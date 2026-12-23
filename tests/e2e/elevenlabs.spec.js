import { test, expect, send } from './helpers.js';

const VOICE = '21m00Tcm4TlvDq8ikWAM';
/** A short beep as a WAV: any sound the page can play stands in for the MP3. */
const beep = () => {
  const n = 1600;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
};
const serve = async (app, { fail = false } = {}) => {
  const said = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  await app.route('https://api.elevenlabs.io/**', async (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const path = new URL(q.url()).pathname;
    said.push({ path, key: q.headers()['xi-api-key'], body: q.postDataJSON?.() });
    if (path === '/v2/voices') return r.fulfill({ headers: cors, json: { voices: [{ voice_id: VOICE, name: 'Rachel', category: 'premade', labels: { gender: 'female' } }], has_more: false } });
    if (path === '/v1/models') return r.fulfill({ headers: cors, json: [{ model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true }, { model_id: 'eleven_flash_v2_5', name: 'Flash', can_do_text_to_speech: true }] });
    if (path === '/v1/user/subscription') return r.fulfill({ headers: cors, json: { character_count: 1200, character_limit: 10000 } });
    if (fail) return r.fulfill({ status: 402, headers: cors, json: { detail: { code: 'insufficient_credits' } } });
    return r.fulfill({ headers: { ...cors, 'content-type': 'audio/mpeg' }, body: beep() });
  });
  return said;
};
const setUp = async (app) => {
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="voice"]');
  await app.selectOption('#vs-engine', 'elevenlabs');
  await app.fill('#vs-eleven-key', 'sk_test');
  await app.locator('#vs-eleven-key').blur();
  await expect(app.locator('#vs-status')).toHaveText('1 voices · 1,200 of 10,000 credits used');
  await app.selectOption('#vs-voice', VOICE);
};
test('the key, a voice and a model are set in Settings; a reply is read with them, once for the same words', async ({ app }) => {
  const said = await serve(app);
  await setUp(app);
  await app.selectOption('#vs-eleven-model', 'eleven_v4');
  await app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
  await send(app, 'hello');
  const speaks = () => said.filter((x) => x.path.startsWith('/v1/text-to-speech/'));
  for (let i = 0; i < 2; i++) {
    await app.locator('.msg.assistant').last().locator('[aria-label="Read aloud"]').click();
    await expect.poll(() => speaks().length).toBe(1);
    await expect(app.locator('#tts-pill')).toBeHidden({ timeout: 5000 });
  }
  expect(speaks()[0]).toMatchObject({ path: '/v1/text-to-speech/' + VOICE, key: 'sk_test', body: { model_id: 'eleven_v4' } });
  expect(speaks()[0].body.text).toContain('Reply');
});
test('without credits the phone’s voice reads, and it says why', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__spoken = [];
    globalThis.__ocmSpeech = { addListener: () => Promise.resolve({ remove() {} }), speak: async (x) => void globalThis.__spoken.push(x), stop: async () => {}, voices: async () => ({ voices: [], engines: [{ name: 'g', label: 'Google' }] }) };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await serve(app, { fail: true });
  await setUp(app);
  await app.click('#vs-test');
  await expect(app.locator('#toast')).toContainText('credits are used up');
  await expect.poll(() => app.evaluate(() => globalThis.__spoken.length)).toBe(1);
  expect(await app.evaluate(() => globalThis.__spoken[0].voice)).toBeUndefined(); // not the ElevenLabs id
});
test('conversation mode sends what was said though the noise never stops', async ({ app }) => {
  await app.addInitScript(() => {
    const ls = {};
    const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
    let turns = 0;
    globalThis.__ocmSpeech = {
      addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
      speak: async ({ id }) => void setTimeout(() => emit('speechDone', { id, how: 'done' }), 20),
      stop: async () => {},
      micPermission: async () => ({ granted: true }),
      startLive: async () => {
        if (turns++) return;
        setInterval(() => emit('liveLevel', { rms: 6 }), 50); // a fan: the recogniser never hears silence, and never ends
        setTimeout(() => emit('livePartial', { text: 'is it' }), 100);
        setTimeout(() => emit('livePartial', { text: 'is it raining' }), 300);
      },
      finishLive: async () => void setTimeout(() => emit('liveResult', { text: 'Is it raining?' }), 50),
      stopLive: async () => {},
      voices: async () => ({ voices: [], engines: [] }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect(app.locator('.msg.user').last()).toContainText('Is it raining?', { timeout: 6000 });
});
// decision 596: tapped while nothing was being said (the reply still being written), the old loop read on into the open microphone
test('conversation mode: interrupted between two sentences, it only listens', async ({ app }) => {
  await app.addInitScript(() => {
    const ls = {};
    const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
    const g = (globalThis.__vm = { turns: 0, spoken: 0 });
    globalThis.__ocmSpeech = {
      addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
      speak: async ({ id }) => (g.spoken++, void setTimeout(() => emit('speechDone', { id, how: 'done' }), 5)),
      stop: async () => {},
      micPermission: async () => ({ granted: true }),
      startLive: async () => {
        if (!g.turns++) setTimeout(() => emit('liveResult', { text: 'STEPSTHENSLOW' }), 50);
      },
      finishLive: async () => {},
      stopLive: async () => {},
      voices: async () => ({ voices: [], engines: [] }),
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__vm.spoken), { timeout: 20000, intervals: [30] }).toBeGreaterThan(0);
  await app.waitForTimeout(60);
  await app.click('#vm-orb');
  await expect(app.locator('#vm-status')).toContainText('say more'); // it listens beside the agent's work, which a tap does not end (decision 618)
  const then = await app.evaluate(() => ({ ...globalThis.__vm }));
  await app.waitForTimeout(2500);
  expect(await app.evaluate(() => ({ ...globalThis.__vm }))).toEqual(then);
  expect(then.turns).toBe(2);
});
