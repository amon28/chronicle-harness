import { zipSync, strToU8 } from 'fflate';
import { test, expect } from './helpers.js';

// ElevenLabs in the Voice Studio (decision 665): the service is a stand-in, every sound it sends a tone of 0.6 s
const RACHEL = '21m00Tcm4TlvDq8ikWAM';
const MINE = 'mINe0Tcm4TlvDq8ikWAM';
const tone = (seconds = 0.6) => {
  const n = 16000 * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 7)), 44 + i * 2);
  return b;
};
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const serve = async (app, o = {}) => {
  const got = [];
  got.o = o;
  let dubbed = 0;
  let voices = [{ voice_id: RACHEL, name: 'Rachel', category: 'premade', labels: {} }, { voice_id: MINE, name: 'Mira', category: 'cloned', preview_url: 'https://files.example/mira.mp3', labels: {} }];
  await app.route('https://files.example/**', (r) => (got.push({ path: 'file', key: r.request().headers()['xi-api-key'] }), r.request().url().endsWith('.vtt') ? r.fulfill({ headers: cors, body: 'WEBVTT\n\n1\n00:00.000 --> 00:00.500\nBuenas noches.\n' }) : r.fulfill({ headers: { ...cors, 'content-type': 'audio/flac' }, body: tone() })));
  await app.route('https://api.elevenlabs.io/**', async (r) => {
    const q = r.request();
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const u = new URL(q.url());
    const path = u.pathname;
    const raw = q.postDataBuffer()?.toString('latin1') || '';
    const form = Object.fromEntries([...raw.matchAll(/name="(\w+)"(; filename="[^"]*")?\r\n(?:Content-Type: [^\r]*\r\n)?\r\n([\s\S]*?)\r\n--/g)].map((m) => [m[1], m[2] ? `file of ${m[3].length}` : m[3]]));
    const x = { method: q.method(), path, query: Object.fromEntries(u.searchParams), body: raw.startsWith('{') ? JSON.parse(q.postDataBuffer().toString()) : form };
    got.push(x);
    const json = (j, status = 200) => r.fulfill({ status, headers: cors, json: j });
    const sound = () => r.fulfill({ headers: { ...cors, 'content-type': 'audio/mpeg' }, body: tone() });
    if (path === '/v2/voices') return json({ voices, has_more: false });
    if (path === '/v1/models' && got.o.slow) await new Promise((ok) => (got.o.slow = ok));
    if (path === '/v1/models') return json([{ model_id: 'eleven_v4', name: 'Eleven v4', can_do_text_to_speech: true, maximum_text_length_per_request: 10000, languages: [{ language_id: 'de', name: 'German' }] }, { model_id: 'eleven_flash_v2_5', name: 'Flash v2.5', can_do_text_to_speech: true, model_rates: { character_cost_multiplier: 0.5 } }]);
    if (path === '/v1/user/subscription') return json({ character_count: 1200, character_limit: 10000, tier: 'creator', voice_slots_used: 1, voice_limit: 30 });
    if (got.o.hold) await new Promise((ok) => got.o.hold.push(ok)); // until the test lets it go
    if (got.o.fail === path || (got.o.failAt && got.filter((g) => g.path.startsWith('/v1/text-to-speech/')).length === got.o.failAt)) return json({ detail: { message: 'the line broke' } }, 500);
    if (got.o.wait) await new Promise((ok) => setTimeout(ok, got.o.wait));
    if (path === '/v1/voices/add') return (voices = [...voices, { voice_id: 'nEWe0Tcm4TlvDq8ikWAM', name: form.name, category: 'cloned', labels: {} }]), json({ voice_id: 'nEWe0Tcm4TlvDq8ikWAM', requires_verification: false });
    if (x.method === 'DELETE') return (voices = voices.filter((v) => !path.endsWith(v.voice_id))), json({ status: 'ok' });
    if (path === '/v1/text-to-voice/design' || path.endsWith('/remix')) return json({ previews: [1, 2, 3].map((i) => ({ generated_voice_id: `g${i}`, audio_base_64: tone().toString('base64'), media_type: 'audio/mpeg' })) });
    if (path === '/v1/text-to-voice') return (voices = [...voices, { voice_id: 'dESn0Tcm4TlvDq8ikWAM', name: x.body.voice_name, category: 'generated', labels: {} }]), json({ voice_id: 'dESn0Tcm4TlvDq8ikWAM' });
    if (path === '/v1/shared-voices') return json({ has_more: u.searchParams.get('page') === '0', voices: [{ public_owner_id: 'own', voice_id: `lib${u.searchParams.get('page')}`, name: `Captain ${u.searchParams.get('page')}`, gender: 'male', age: 'old', accent: 'scottish', use_case: 'characters_animation', free_users_allowed: false }] });
    if (path.startsWith('/v1/voices/add/')) return json({ voice_id: MINE });
    if (path === '/v1/speech-to-text') return json({ text: 'Hi. Hello!', language_code: 'eng', words: [{ text: 'Hi.', type: 'word', speaker_id: 'a' }, { text: ' ', type: 'spacing', speaker_id: 'a' }, { text: 'Hello!', type: 'word', speaker_id: 'b' }] });
    if (path === '/v1/history') return json({ has_more: false, history: [{ history_item_id: 'h1', date_unix: 1700000000, voice_name: 'Rachel', text: 'Said last week.' }] });
    if (path === '/v1/dubbing/project') return json({ project_id: 'd1', status: 'queued' });
    if (path === '/v1/dubbing/project/d1') return json({ project_id: 'd1', status: ++dubbed > 1 ? 'ready' : 'preparing', language_ids: ['l1'] });
    if (path === '/v1/dubbing/project/d1/language/l1') return json({ status: 'completed', outputs: { lossless_audio: 'https://files.example/d.flac', subtitles: 'https://files.example/d.vtt' } });
    return sound();
  });
  got.to = (p) => got.filter((g) => g.path.startsWith(p));
  return got;
};
const fakePhone = () => {
  globalThis.SpeechRecognition ||= class {}; // may the microphone be used? the web version asks for this
  globalThis.__mic = [];
  globalThis.__steps = []; // what happens to a sound that came
  // __full: no room for another sound; __noUnpack: a sound this phone cannot open
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (v, k) {
    if (String(k).startsWith('voiceline:')) {
      if (globalThis.__atSave && k !== 'voiceline:list') globalThis.__atSave();
      if (globalThis.__full === true || globalThis.__full === k) throw new DOMException('', 'QuotaExceededError');
      if (k !== 'voiceline:list') globalThis.__steps.push('saved');
    }
    return put.call(this, v, k);
  };
  const unpack = OfflineAudioContext.prototype.decodeAudioData;
  OfflineAudioContext.prototype.decodeAudioData = function (...a) {
    globalThis.__steps.push('unpacked');
    if (globalThis.__slowUnpack) return new Promise((ok) => (globalThis.__slowUnpack = ok)).then(() => unpack.apply(this, a));
    return globalThis.__noUnpack ? Promise.reject(new Error('unknown')) : unpack.apply(this, a);
  };
  globalThis.__ocmDubMs = 50;
  globalThis.__ocmNeu = {
    addListener: () => Promise.resolve({ remove: () => {} }),
    status: async () => ({ engine: true, ready: true, backbone: true, decoder: true, encoder: true, bytes: 1, mine: [] }),
    clip: async (x) => ((globalThis.__asked ||= []).push(x), { data: globalThis.__tone }),
    warm: async () => {}, stop: async () => {}, say: async () => {},
    recordStart: async () => {
      if (globalThis.__slowMic) await new Promise((ok) => (globalThis.__slowMic = ok));
      globalThis.__mic.push('start');
    },
    recordStop: async ({ drop }) => (globalThis.__mic.push(drop ? 'dropped' : 'kept'), drop ? {} : { data: btoa('\0'.repeat(4800)), rate: 24000 }),
  };
};
const begin = async (app, o = {}) => {
  const got = await serve(app, o);
  await app.addInitScript(fakePhone);
  await app.addInitScript((t) => (globalThis.__tone = t), tone().toString('base64'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-voice-studio');
  if (o.here) return got;
  await app.selectOption('#vst-by', 'eleven');
  await expect(app.locator('#ves-need')).toBeVisible();
  await expect(app.locator('#vst-main')).toBeHidden();
  await app.fill('#ves-key', 'sk_test');
  await app.locator('#ves-key').blur();
  await expect(app.locator('#ves-used')).toHaveText('1,200 of 10,000 credits used · creator plan');
  await expect(app.locator('#vst-voice')).not.toHaveValue('');
  await expect(app.locator('#ves-model')).toHaveValue('eleven_v4');
  return got;
};
const tool = (app, name) => app.locator('#vst-tools .chip-btn', { hasText: name }).click();
const page = (app) => app.locator('#ves-page');
const f = (app, name) => app.locator(`#ves-page [data-f="${name}"]`);
const lines = (app) => app.locator('#vst-list .vst-line');
const wavFile = (name = 'me.wav', seconds = 0.5) => ({ name, mimeType: 'audio/wav', buffer: tone(seconds) });

test('a script is said by an ElevenLabs voice: marks go along, the line is kept and exported', async ({ app }) => {
  const got = await begin(app);
  await app.selectOption('#vst-voice', RACHEL);
  await app.fill('#vst-text', 'Oh [laughs] you! [soft] Come here.');
  await expect(app.locator('#vst-long')).toContainText('about 36 credits');
  await expect(app.locator('#vst-cannot')).toHaveText('');
  await app.locator('#ves-how summary').click();
  await app.locator('#ves-stability').fill('0.2');
  await app.selectOption('#ves-lang', 'de');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  const [x] = got.to('/v1/text-to-speech/');
  expect(x.path).toBe(`/v1/text-to-speech/${RACHEL}`);
  expect(x.query).toEqual({ output_format: 'mp3_44100_128' });
  expect(x.body).toEqual({ text: 'Oh [laughs] you! [softly] Come here.', model_id: 'eleven_v4', language_code: 'de', voice_settings: { stability: 0 } });
  await expect(lines(app).first()).toContainText('Rachel');
  await expect(app.locator('#vst-status')).toContainText('of speech, made in');
  // the same words again are another try, asked for anew
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(2);
  await expect(lines(app).first()).toContainText('try 2');
  const [file] = await Promise.all([app.waitForEvent('download'), (async () => { await lines(app).first().getByText('Export').click(); await app.locator('#choose-list').getByText('Save to Downloads').click(); })()]);
  expect(file.suggestedFilename()).toMatch(/^Rachel - .*\.wav$/); // the stand-in's sound is a WAV
  // an older model: what does nothing is told, and its price is another
  await app.selectOption('#ves-model', 'eleven_flash_v2_5');
  await expect(app.locator('#vst-cannot')).toContainText('[laughs], [soft]: this model does not act on them');
  await expect(app.locator('#vst-long')).toContainText('about 9 credits');
});

test('people with a voice each, and words said another way', async ({ app }) => {
  const got = await begin(app);
  await app.selectOption('#vst-voice', RACHEL);
  await app.fill('#vst-text', 'Alex: I know SQL.\nMira: [laughs] Me too.');
  await expect(app.locator('#vst-cast')).toBeHidden();
  await app.locator('#vst-people-row').click();
  await app.locator('#vst-cast').getByLabel('Voice of Mira').selectOption(MINE);
  await app.getByText('Words said another way').click();
  await app.fill('#vst-saidas', 'SQL = sequel');
  await app.locator('#vst-saidas').blur();
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  expect(got.to('/v1/text-to-dialogue')[0].body.inputs).toEqual([{ text: 'I know sequel.', voice_id: RACHEL }, { text: '[laughs] Me too.', voice_id: MINE }]);
  await expect(lines(app).first()).toContainText('Alex, Mira');
  await expect(app.locator('#vst-text')).toHaveValue(/SQL/);
  // the phone's own voices do it too, one after the other
  await app.selectOption('#vst-by', 'here');
  await expect(app.locator('#vst-voice')).not.toHaveValue(RACHEL);
  const other = await app.locator('#vst-voice option').nth(1).getAttribute('value');
  await app.locator('#vst-cast').getByLabel('Voice of Mira').selectOption(other);
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(2);
  const asked = await app.evaluate(() => globalThis.__asked.map((a) => [a.voice, a.pieces[0].text]));
  expect(asked.map((a) => a[1])).toEqual(['I know sequel.', 'Me too.']);
  expect(asked[1][0]).toBe(other);
  expect(asked[0][0]).not.toBe(other);
});

test('what is paid is kept: after an error only the rest is asked for', async ({ app }) => {
  const got = await begin(app, { failAt: 2 });
  await app.selectOption('#vst-voice', RACHEL);
  await app.fill('#vst-text', 'One. [pause 5] Two.');
  await app.click('#vst-make');
  await expect(app.locator('#vst-status')).toContainText('It could not be made: ElevenLabs: the line broke');
  await expect(lines(app)).toHaveCount(0);
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  expect(got.to('/v1/text-to-speech/').map((x) => x.body.text)).toEqual(['One.', 'Two.', 'Two.']);
  await expect(app.locator('#vst-status')).toContainText('0:06 of speech'); // with the silence between
});

test('much text is asked about first', async ({ app }) => {
  const got = await begin(app);
  await app.fill('#vst-text', 'This is a sentence. '.repeat(300));
  await app.click('#vst-make');
  await expect(app.locator('#choose-sheet')).toContainText('8,800 are left');
  await app.locator('#choose-sheet').getByText('Not now').click();
  await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
  expect(got.to('/v1/text-to-speech/')).toHaveLength(0);
});

test('another voice, a cleaned recording, a sound effect and music land in the lines', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Change a voice');
  await page(app).getByText('Change it').click();
  await expect(f(app, 'status')).toHaveText('It did not work: pick or record something first');
  await page(app).locator('input[type=file]').setInputFiles(wavFile());
  await f(app, 'voice').selectOption(MINE);
  await f(app, 'accent').fill('0.5');
  await f(app, 'melody').fill('0.25');
  await f(app, 'target').selectOption('scottish');
  await page(app).getByText('Take out background noise').click();
  await page(app).getByText('Change it').click();
  await expect(lines(app)).toHaveCount(1);
  const [c] = got.to('/v1/voice-changer/');
  expect(c.path).toContain(MINE);
  expect(c.body).toEqual({ audio: 'file of 16044', model_id: 'eleven_voice_changer_v2', remove_background_noise: 'true', accent_strength: '0.5', target_accent: 'scottish', melody_strength: '0.25' });
  await f(app, 'mode').selectOption('singing');
  await f(app, 'pitch').fill('12');
  await page(app).getByText('Change it').click();
  await expect(lines(app)).toHaveCount(2);
  expect(got.to('/v1/voice-changer/')[1].body).toEqual({ audio: 'file of 16044', model_id: 'eleven_voice_changer_v2', voice_changer_mode: 'singing', remove_background_noise: 'true', pitch_shift_semitones: '12' });
  await tool(app, 'Clean up');
  await page(app).locator('input[type=file]').setInputFiles(wavFile('talk.wav', 3));
  await expect(page(app)).toContainText('about 50 credits');
  await page(app).getByText('Clean it').click();
  await expect(lines(app)).toHaveCount(3);
  await tool(app, 'Sound effect');
  await f(app, 'text').fill('Rain on a tin roof');
  await f(app, 'seconds').fill('4');
  await expect(page(app)).toContainText('about 160 credits');
  await page(app).getByText('Make it').click();
  await expect(lines(app)).toHaveCount(4);
  expect(got.to('/v1/sound-generation')[0].body).toEqual({ text: 'Rain on a tin roof', model_id: 'eleven_text_to_sound_v3', prompt_influence: 0.3, duration_seconds: 4 });
  await tool(app, 'Music');
  await f(app, 'text').fill('Slow piano');
  await page(app).getByText('Make it').click();
  await expect(lines(app)).toHaveCount(5);
  expect(got.to('/v1/music')[0].body).toEqual({ prompt: 'Slow piano', model_id: 'music_v2_5', music_length_ms: 30000, force_instrumental: true });
});

test('Stop does not lose what was paid for', async ({ app }) => {
  await begin(app, { wait: 700 });
  await tool(app, 'Sound effect');
  await f(app, 'text').fill('A door');
  await page(app).getByText('Make it').click();
  await page(app).getByText('Stop').click();
  await expect(f(app, 'status')).toContainText('Stopped waiting');
  await expect(page(app).getByText('Make it')).toBeVisible();
  await expect(lines(app)).toHaveCount(1);
});

const full = (app, on) => app.evaluate((on) => void (globalThis.__full = on), on);
const said = (got) => got.to('/v1/text-to-speech/').map((x) => x.body.text);
const sounds = (app) => // the sounds in the app's database, not only what the list says
  app.evaluate(() => new Promise((ok) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').getAllKeys(IDBKeyRange.bound('voiceline:', 'voiceline:\uffff')); r.onsuccess = () => (q.result.close(), ok(r.result.filter((k) => k !== 'voiceline:list').length)); }; }));

test('Stop while a part is on its way: the same words again wait for it, and do not pay for it twice', async ({ app }) => {
  const hold = [];
  const got = await begin(app, { hold });
  const make = app.locator('#vst-make');
  await app.fill('#vst-text', 'One. [pause 5] Two. [pause 5] Three.');
  for (const s of ['Making part 1 of 3…', 'Waiting for part 1 of 3: it was asked for before you stopped…', 'Waiting for part 1 of 3: it was asked for before you stopped…']) {
    await make.click();
    await expect.poll(() => said(got).length).toBe(1);
    await expect(app.locator('#vst-status')).toHaveText(s);
    await make.click();
    await expect(make).toHaveText('▶ Say it');
  }
  got.o.hold = null;
  hold.forEach((f) => f());
  await make.click();
  await expect(lines(app)).toHaveCount(1);
  expect(said(got)).toEqual(['One.', 'Two.', 'Three.']);
  // the same words again, on purpose: another try, asked for anew
  await expect(make).toHaveText('▶ Say it');
  await make.click();
  await expect(lines(app)).toHaveCount(2);
  expect(said(got)).toEqual(['One.', 'Two.', 'Three.', 'One.', 'Two.', 'Three.']);
});

test('a request that never answers: after a minute it can be asked for again, and only by choice', async ({ app }) => {
  const got = await begin(app, { hold: [] });
  const make = app.locator('#vst-make');
  await app.fill('#vst-text', 'One.');
  await make.click();
  await expect.poll(() => said(got).length).toBe(1);
  got.o.hold = null; // the service is well again; the first one hangs on
  const again = async () => {
    await make.click();
    await expect(make).toHaveText('▶ Say it');
    await make.click();
  };
  await again();
  await expect(app.locator('#vst-status')).toHaveText('Waiting for it: it was asked for before you stopped…');
  await app.evaluate(() => { const now = Date.now; Date.now = () => now() + 61000; });
  await again();
  await app.locator('#choose-sheet').getByText('Keep waiting').click();
  await expect(app.locator('#vst-status')).toHaveText('Waiting for it: it was asked for before you stopped…');
  expect(said(got)).toEqual(['One.']);
  await again();
  await app.locator('#choose-sheet').getByText('Ask again', { exact: true }).click();
  await expect(lines(app)).toHaveCount(1);
  expect(said(got)).toEqual(['One.', 'One.']);
});

test('a sound that is saved is ready, also while it is still being unpacked: nothing to stop, nothing promised', async ({ app }) => {
  const got = await begin(app);
  const make = app.locator('#vst-make');
  await app.evaluate(() => (globalThis.__slowUnpack = true));
  await app.fill('#vst-text', 'One.');
  await make.click();
  await expect.poll(() => app.evaluate(() => typeof globalThis.__slowUnpack)).toBe('function');
  await expect(lines(app)).toHaveCount(1);
  await expect(make).toHaveText('▶ Say it');
  await expect(app.locator('#vst-status')).toContainText('0:00 of speech, made in');
  await app.evaluate(() => { const go = globalThis.__slowUnpack; globalThis.__slowUnpack = false; go(); });
  await tool(app, 'Music');
  await app.evaluate(() => (globalThis.__slowUnpack = true));
  await f(app, 'text').fill('Slow piano');
  await page(app).getByText('Make it').click();
  await expect(lines(app)).toHaveCount(2);
  await expect(page(app).getByText('Make it')).toBeVisible();
  await expect(f(app, 'status')).toContainText('0:00 long. It is in “Your lines” below.');
  expect(said(got)).toEqual(['One.']);
});

test('sounds that wait to be unpacked are not held in memory: one deleted meanwhile is not unpacked at all', async ({ app }) => {
  await begin(app);
  const unpacked = () => app.evaluate(() => globalThis.__steps.filter((x) => x === 'unpacked').length);
  await app.evaluate(() => (globalThis.__slowUnpack = true));
  await tool(app, 'Sound effect');
  for (const n of [1, 2, 3]) {
    await f(app, 'text').fill(`Door ${n}`);
    await page(app).getByText('Make it').click();
    await expect(lines(app)).toHaveCount(n);
  }
  expect(await unpacked()).toBe(1); // one at a time
  await lines(app).nth(1).getByRole('button', { name: /delete/i }).click();
  await app.locator('#choose-sheet').getByText('Delete', { exact: true }).click();
  await expect(lines(app)).toHaveCount(2);
  await app.evaluate(() => { const go = globalThis.__slowUnpack; globalThis.__slowUnpack = false; go(); });
  await expect.poll(unpacked).toBe(2);
  await app.waitForTimeout(300);
  expect(await unpacked()).toBe(2);
});

test('Stop while the line is being saved: the line is there, and the page says so', async ({ app }) => {
  const got = await begin(app);
  await app.evaluate(() => (globalThis.__atSave = () => { globalThis.__atSave = null; document.querySelector('#vst-make').click(); globalThis.__said = document.querySelector('#vst-status').textContent; }));
  await app.fill('#vst-text', 'One.');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  expect(await app.evaluate(() => globalThis.__said)).toContain('Stopped.');
  await expect(app.locator('#vst-status')).toHaveText('It was ready already: it is in “Your lines” below.');
  await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
  expect(said(got)).toEqual(['One.']);
});

test('a part that fails after Stop is dropped quietly, and asked for again', async ({ app }) => {
  const hold = [];
  const got = await begin(app, { hold, failAt: 1 });
  await app.fill('#vst-text', 'One.');
  await app.click('#vst-make');
  await expect.poll(() => hold.length).toBe(1);
  await app.click('#vst-make');
  got.o.hold = null;
  const answer = app.waitForResponse('**/v1/text-to-speech/**');
  hold[0]();
  expect((await answer).status()).toBe(500);
  await expect(app.locator('#vst-status')).toContainText('Stopped.');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  expect(said(got)).toEqual(['One.', 'One.']);
});

test('another script in between: the parts of the first are still there', async ({ app }) => {
  const hold = [];
  const got = await begin(app, { hold });
  await app.fill('#vst-text', 'One. [pause 5] Two.');
  await app.click('#vst-make');
  await expect.poll(() => hold.length).toBe(1);
  hold[0]();
  await expect.poll(() => hold.length).toBe(2);
  await app.click('#vst-make');
  got.o.hold = null;
  hold[1]();
  await app.fill('#vst-text', 'Other.');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
  await app.fill('#vst-text', 'One. [pause 5] Two.');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(2);
  expect(said(got)).toEqual(['One.', 'Two.', 'Other.']);
});

test('the phone is full: a script is not paid for twice, and nothing of it is left behind', async ({ app }) => {
  const got = await begin(app);
  await app.fill('#vst-text', 'One. [pause 5] Two.');
  for (const what of [true, 'voiceline:list']) {
    await full(app, what);
    await app.click('#vst-make');
    await expect(app.locator('#vst-status')).toContainText('It is there, but could not be saved: there is no room left on the phone');
    await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
    await expect(lines(app)).toHaveCount(0);
    expect(await sounds(app)).toBe(0); // also when only the list did not fit
  }
  await full(app, false);
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  expect(said(got)).toEqual(['One.', 'Two.']);
});

test('the phone is full: music that was paid for stays on the page, to be saved again or exported', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Music');
  await f(app, 'text').fill('Slow piano');
  await full(app, true);
  await page(app).getByText('Make it').click();
  await expect(f(app, 'status')).toContainText('It is there, but could not be saved: there is no room left on the phone');
  const line = lines(app).first();
  const again = line.getByRole('button', { name: 'Try to keep it again' });
  await expect(line).toContainText('Not saved: there is no room left on the phone. It is gone when the app is closed.');
  await again.click();
  await expect(app.locator('.toast', { hasText: 'Still not saved: there is no room left on the phone' })).toBeVisible();
  // it is still there after the page was closed, and can be exported as it is
  await app.locator('#voice-studio [data-close]').first().click();
  await app.click('#open-voice-studio');
  await expect(lines(app)).toHaveCount(1);
  const [file] = await Promise.all([app.waitForEvent('download'), (async () => { await line.getByRole('button', { name: '⬇ Export' }).click(); await app.locator('#choose-list').getByText('Save to Downloads').click(); })()]);
  expect(file.suggestedFilename()).toBe('Music - Slow piano.wav');
  await full(app, false);
  await again.click();
  await expect(again).toHaveCount(0);
  await expect(line).not.toContainText('Not saved');
  expect(await sounds(app)).toBe(1);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-voice-studio');
  await expect(lines(app)).toHaveCount(1);
  expect(got.to('/v1/music')).toHaveLength(1);
});

test('a sound kept again right after the page was opened stays in the list, before the voices have come', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Sound effect');
  await full(app, true);
  await f(app, 'text').fill('Door');
  await page(app).getByText('Make it').click();
  const again = lines(app).getByRole('button', { name: 'Try to keep it again' });
  await expect(again).toBeVisible();
  await app.locator('#voice-studio [data-close]').first().click();
  await full(app, false);
  got.o.slow = true;
  await app.click('#open-voice-studio');
  await expect.poll(() => typeof got.o.slow).toBe('function');
  await again.click();
  await expect(app.locator('.toast', { hasText: 'It is saved now' })).toBeVisible();
  const go = got.o.slow;
  got.o.slow = null;
  await Promise.all([app.waitForResponse('**/v1/models'), go()]);
  await app.waitForTimeout(500); // the page is filled now
  await expect(lines(app)).toHaveCount(1);
  await expect(again).toHaveCount(0);
  expect(await sounds(app)).toBe(1);
  expect(got.to('/v1/sound-generation')).toHaveLength(1);
});

test('no more than three sounds wait to be saved: then nothing more is paid for', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Sound effect');
  await full(app, true);
  const make = page(app).getByText('Make it');
  for (let i = 1; i <= 3; i++) {
    await f(app, 'text').fill(`Door ${i}`);
    await make.click();
    await expect(lines(app)).toHaveCount(i);
    await expect(make).toBeVisible();
  }
  await make.click();
  await expect(f(app, 'status')).toContainText('there are sounds below that are not saved yet');
  expect(got.to('/v1/sound-generation')).toHaveLength(3);
  await lines(app).first().getByLabel('Delete this line').click();
  await app.locator('#choose-sheet').getByText('Delete', { exact: true }).click();
  await expect(lines(app)).toHaveCount(2);
  await full(app, false);
  await make.click();
  await expect(lines(app)).toHaveCount(3);
  expect(got.to('/v1/sound-generation')).toHaveLength(4);
});

test('a dub that could not be saved can be fetched again', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Dub');
  await f(app, 'url').fill('https://video.example/talk.mp4');
  await full(app, true);
  await page(app).getByText('Dub it').click();
  const again = lines(app).getByRole('button', { name: 'Try to keep it again' });
  await expect(again).toBeVisible();
  await expect(page(app).getByText('Look for the last one')).toBeVisible();
  await full(app, false);
  await again.click();
  await expect(again).toHaveCount(0);
  await expect(page(app).getByText('Look for the last one')).toHaveCount(0);
  expect(got.to('/v1/dubbing/project').filter((x) => x.method === 'POST')).toHaveLength(1);
});

test('a paid sound is saved before it is unpacked; one that cannot be unpacked is a line all the same', async ({ app }) => {
  await begin(app);
  await tool(app, 'Music');
  await f(app, 'text').fill('Slow piano');
  await page(app).getByText('Make it').click();
  await expect(f(app, 'status')).toContainText('long. It is in “Your lines” below.');
  await expect.poll(() => app.evaluate(() => globalThis.__steps)).toEqual(['saved', 'unpacked']);
  const shapes = () => app.evaluate(() => new Promise((ok) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').get('voiceline:list'); r.onsuccess = () => (q.result.close(), ok(r.result.map((l) => [l.peaks?.length || 0, Math.round(l.seconds * 10)]))); }; }));
  await expect.poll(shapes).toEqual([[48, 6]]);
  await app.evaluate(() => (globalThis.__noUnpack = true));
  await page(app).getByText('Make it').click();
  await expect(lines(app)).toHaveCount(2);
  await expect.poll(shapes).toEqual([[0, 6], [48, 6]]);
  await expect(lines(app).first().locator('.vc-wave i')).toHaveCount(48);
});

test('parts are put together without a loss: nothing for a pause at the end, and at their own rate', async ({ app }) => {
  await begin(app);
  await app.locator('#ves-how summary').click();
  await app.selectOption('#ves-model', 'eleven_flash_v2_5'); // a request for each person
  await app.fill('#vst-text', 'Alex: One.\nMira: Two. [pause 5]');
  await app.locator('#vst-people-row').click();
  await app.locator('#vst-cast').getByLabel('Voice of Mira').selectOption(MINE);
  const size = async (n) => {
    await app.click('#vst-make');
    await expect(lines(app)).toHaveCount(n);
    await expect(app.locator('#vst-make')).toHaveText('▶ Say it');
    return app.evaluate(() => new Promise((ok) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').get('voiceline:list'); r.onsuccess = () => (q.result.close(), ok(r.result[0].bytes)); }; }));
  };
  const one = 44 + 16000 * 0.6 * 2;
  expect(await size(1)).toBe(2 * one); // MP3s: one after the other as they came
  await app.selectOption('#ves-format', 'wav_24000');
  expect(await size(2)).toBe(2 * one - 44); // WAVs: at the stand-in's 16,000 a second, not at 44,100
  await app.fill('#vst-text', 'Alex: One. [pause 5]\nMira: Two.');
  expect(await size(3)).toBe(2 * one - 44 + 5 * 32000);
});

test('the microphone goes off on every way out of the page', async ({ app }) => {
  await begin(app);
  const mic = () => app.evaluate(() => globalThis.__mic);
  const record = async (n) => {
    await tool(app, 'Clean up');
    await page(app).getByRole('button', { name: '🎤 Record' }).click();
    await expect.poll(mic).toHaveLength(n);
    await expect(page(app).getByText('⏹ Stop')).toBeVisible();
  };
  const off = async (n, how = 'dropped') => {
    await expect.poll(mic).toHaveLength(n);
    expect((await mic()).at(-1)).toBe(how);
  };
  await record(1);
  await tool(app, 'Say');
  await off(2);
  await record(3);
  await tool(app, 'Music');
  await off(4);
  await record(5);
  await app.locator('#voice-studio [data-close]').first().click();
  await off(6);
  await app.click('#open-voice-studio');
  await record(7);
  await app.locator('#voice-studio').click({ position: { x: 5, y: 5 } }); // the way Android's Back closes it too
  await expect(app.locator('#voice-studio')).not.toHaveClass(/open/);
  await off(8);
  await app.click('#open-voice-studio');
  await record(9);
  await app.selectOption('#vst-by', 'here');
  await off(10);
  await app.selectOption('#vst-by', 'eleven');
  // out of the app: what was said until then is kept
  await record(11);
  await app.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await off(12, 'kept');
  await expect(page(app)).toContainText('Recording 1.wav');
  await app.evaluate(() => Object.defineProperty(document, 'hidden', { value: false, configurable: true }));
  // left while the microphone was still being opened
  await app.evaluate(() => (globalThis.__slowMic = true));
  await page(app).getByRole('button', { name: '🎤 Record' }).click();
  await expect.poll(() => app.evaluate(() => typeof globalThis.__slowMic)).toBe('function');
  await tool(app, 'Say');
  await app.evaluate(() => globalThis.__slowMic());
  await off(14);
});

test('voices: cloned with permission, described, found in the library, deleted', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Voices');
  await expect(page(app)).toContainText('1 of 30 places used');
  await page(app).getByText('Clone a voice', { exact: false }).first().click();
  await page(app).locator('input[type=file]').setInputFiles([wavFile('a.wav'), wavFile('b.wav')]);
  await f(app, 'cloneName').fill('Alex');
  await page(app).getByRole('button', { name: 'Clone it' }).click();
  await expect(f(app, 'status')).toContainText('tick that you may clone this voice');
  expect(got.to('/v1/voices/add')).toHaveLength(0);
  await page(app).getByText('the speaker allowed me').click();
  await page(app).getByRole('button', { name: 'Clone it' }).click();
  await expect(f(app, 'status')).toContainText('Alex is ready');
  await expect(f(app, 'ok')).not.toBeChecked();
  await expect(app.locator('#vst-voice')).toHaveValue('nEWe0Tcm4TlvDq8ikWAM');
  await page(app).getByText('Describe a voice').click();
  await f(app, 'about').fill('A warm, low voice of an old sea captain');
  await page(app).getByText('Make three tries').click();
  await expect(page(app).getByText('Try 3')).toBeVisible();
  await page(app).getByText('Keep this one').nth(1).click();
  await app.fill('#text-input', 'Captain');
  await app.locator('#text-sheet').getByText('Keep it').click();
  await expect(app.locator('#vst-voice')).toHaveValue('dESn0Tcm4TlvDq8ikWAM');
  expect(got.to('/v1/text-to-voice').at(-1).body).toEqual({ voice_name: 'Captain', voice_description: 'A warm, low voice of an old sea captain', generated_voice_id: 'g2' });
  await f(app, 'of').selectOption(MINE);
  await page(app).getByText('Make three tries').click();
  await expect.poll(() => got.to(`/v1/text-to-voice/${MINE}/remix`).length).toBe(1);
  await page(app).getByText('Voice library').click();
  await f(app, 'search').fill('captain');
  await page(app).getByText('Search', { exact: false }).last().click();
  await expect(page(app).getByText('Captain 0')).toBeVisible();
  await page(app).getByText('Show more').click();
  await expect(page(app).getByText('Captain 1')).toBeVisible();
  await expect(page(app).getByText('Show more')).toHaveCount(0);
  await page(app).getByText('Add').first().click();
  await expect(page(app).getByText('Added')).toBeVisible();
  await page(app).locator('.ves-item', { hasText: 'Mira' }).getByText('🗑').click();
  await app.locator('#choose-sheet').getByText('Delete', { exact: true }).click();
  await expect.poll(() => got.filter((g) => g.method === 'DELETE').map((g) => g.path)).toEqual([`/v1/voices/${MINE}`]);
  await expect(page(app).locator('.ves-item', { hasText: 'Mira' })).toHaveCount(0);
});

test('dubbed into another language, and fetched later when the page was closed', async ({ app }) => {
  const got = await begin(app);
  await tool(app, 'Dub');
  await f(app, 'url').fill('https://video.example/talk.mp4');
  await f(app, 'to').selectOption('es');
  await page(app).getByText('Dub it').click();
  await expect(lines(app)).toHaveCount(1);
  expect(got.to('/v1/dubbing/project')[0].body).toEqual({ source_url: 'https://video.example/talk.mp4', target_language: 'es' });
  await expect(lines(app).first()).toContainText('Buenas noches.');
  expect(got.to('file').every((x) => !x.key)).toBe(true); // the key goes to ElevenLabs alone
  await lines(app).first().getByText('Export').click();
  await expect(app.locator('#choose-list')).toContainText('Save its subtitles');
});

test('a recording written down becomes a script with a voice for each; the history comes back', async ({ app }) => {
  await begin(app);
  await tool(app, 'Write down');
  await page(app).locator('input[type=file]').setInputFiles(wavFile());
  await page(app).locator('.primary-btn').click();
  await expect(f(app, 'words')).toHaveValue('Speaker 1: Hi.\nSpeaker 2: Hello!');
  await page(app).getByText('Say it in other voices').click();
  await expect(app.locator('#vst-text')).toHaveValue('Speaker 1: Hi.\nSpeaker 2: Hello!');
  await expect(app.locator('#vst-cast select')).toHaveCount(2);
  await tool(app, 'Made before');
  await page(app).getByText('Put in').click();
  await expect(lines(app)).toHaveCount(1);
  await expect(lines(app).first()).toContainText('Said last week.');
});

test('the mix is made on the phone, from lines and files, without ElevenLabs', async ({ app }) => {
  const got = await begin(app, { here: true });
  await expect(app.locator('#vst-main')).toBeVisible();
  await expect(app.locator('#vst-tools .chip-btn')).toHaveText(['🗣 Say', '🎚 Mix']);
  await app.fill('#vst-text', 'Good evening.');
  await app.click('#vst-make');
  await expect(lines(app)).toHaveCount(1);
  await tool(app, 'Mix');
  await page(app).getByText('One of your lines').click();
  await app.locator('#choose-list .menu-item').click();
  await page(app).locator('input[type=file]').setInputFiles([wavFile('door.wav', 1), wavFile('music.wav', 0.3)]);
  await expect(page(app).locator('.ves-track')).toHaveCount(3);
  await page(app).getByLabel('Where music.wav is').selectOption('under');
  await expect(page(app).locator('.ves-track').nth(2)).toContainText('20%');
  await page(app).locator('.ves-track').nth(1).locator('[data-f="gap"]').fill('1.5');
  await page(app).getByText('Make one sound').click();
  await expect(lines(app)).toHaveCount(2);
  await expect(f(app, 'status')).toContainText('0:03 long'); // 0.6 + 1.5 + 1
  await expect(lines(app).first()).toContainText('Good evening. + door.wav + music.wav');
  expect(got).toHaveLength(0);
});

test('text from a book’s chapter; feelings from a model, but never other words', async ({ app }) => {
  await begin(app);
  const book = zipSync({
    'META-INF/container.xml': strToU8('<container><rootfile full-path="b.opf"/></container>'),
    'b.opf': strToU8('<package><manifest><item id="a" href="a.html"/><item id="b" href="b.html"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>'),
    'a.html': strToU8('<html><body><h1>One</h1><p>First.</p></body></html>'),
    'b.html': strToU8('<html><body><h1>Two</h1><p>He left.</p></body></html>'),
  });
  await app.locator('#vst-file + input[type=file]').setInputFiles({ name: 'b.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(book) });
  await app.locator('#choose-list').getByText('Two').click();
  await expect(app.locator('#vst-text')).toHaveValue('Two\n\nHe left.');
  let answer = 'Two\n\n[sad] He left.';
  await app.route('**/chat/completions', (r) => r.fulfill({ headers: { 'content-type': 'text/event-stream', ...cors }, body: `data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n` }));
  await app.click('#vst-feel');
  await expect(app.locator('#vst-text')).toHaveValue('Two\n\n[sad] He left.');
  await app.click('#vst-unfeel');
  await expect(app.locator('#vst-text')).toHaveValue('Two\n\nHe left.');
  answer = 'Two\n\n[sad] She left.';
  await app.click('#vst-feel');
  await expect(app.locator('#vst-status')).toContainText('The model changed your words');
  await expect(app.locator('#vst-text')).toHaveValue('Two\n\nHe left.');
});

test('how it looks', async ({ app }) => {
  test.skip(!process.env.SHOT, 'only to look at');
  await app.setViewportSize({ width: 360, height: 780 });
  await begin(app);
  await app.fill('#vst-text', 'Alex: Oh [laughs] you!\nMira: [soft] Come here.');
  await app.locator('#vst-people-row').click();
  const card = app.locator('#voice-studio .sheet-card');
  await app.screenshot({ path: `${process.env.SHOT}-top.png` });
  await app.locator('#vst-text').scrollIntoViewIfNeeded();
  await app.locator('#vst-make').scrollIntoViewIfNeeded();
  await app.screenshot({ path: `${process.env.SHOT}-say.png` });
  for (const [name, n] of [['Change a voice', 'change'], ['Voices', 'voices'], ['Mix', 'mix'], ['Dub', 'dub']]) {
    await tool(app, name);
    if (n === 'voices') for (const s of await page(app).locator('summary').all()) await s.click();
    if (n === 'mix') await page(app).locator('input[type=file]').setInputFiles([wavFile('door.wav', 1), wavFile('music.wav', 0.3)]);
    await app.waitForTimeout(300);
    await card.evaluate((c) => { c.style.maxHeight = 'none'; });
    await page(app).screenshot({ path: `${process.env.SHOT}-${n}.png` });
    await card.evaluate((c) => { c.style.maxHeight = ''; });
  }
  expect(await app.evaluate(() => { const c = document.querySelector('#voice-studio .sheet-card'); return c.scrollWidth - c.clientWidth; })).toBe(0);
});
