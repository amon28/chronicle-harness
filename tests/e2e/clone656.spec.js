import { test, expect, send } from './helpers.js';

// A voice made from a recording (decision 656), with a stand-in for the voice engine, the microphone and the speech model
const fake = (o = {}) => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  const addListener = (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) }));
  const g = (globalThis.__neu = { encoder: !!o.encoder, mine: [], made: [], said: [], heard: [], files: 0, mic: false, dropped: 0, emit });
  const pcm = (seconds, rate) => {
    const x = Int16Array.from({ length: seconds * rate }, (_, i) => ((i / rate) % 0.8 < 0.6 ? 9000 * Math.sin(i / 9) : 0));
    let s = '';
    for (const b of new Uint8Array(x.buffer)) s += String.fromCharCode(b);
    return btoa(s);
  };
  globalThis.__ocmNeu = {
    addListener,
    status: async () => ({ engine: true, ready: true, backbone: true, decoder: true, encoder: g.encoder, bytes: 78536544, mine: g.mine.map((m) => ({ ...m })) }),
    pickFiles: async () => ((g.encoder = true), { added: ['neutts-voice-encoder-q8_0.gguf'], other: [] }),
    recordStart: async () => void ((g.mic = true), setTimeout(() => emit('neuMic', { level: 0.3, seconds: 1.2 }), 50)),
    recordStop: async ({ drop } = {}) => ((g.mic = false), drop ? (g.dropped++, {}) : { data: pcm(o.seconds || 7, 48000), rate: 48000 }),
    cloneFile: async ({ data }) => (data ? (g.files++, { path: '/cache/neutts-clone.wav' }) : (g.files--, {})),
    makeVoice: async (x) => {
      g.made.push({ ...x, data: atob(x.data).length / 2 / x.rate });
      if (o.broken) throw new Error('the recording has no speech in it');
      g.mine.unshift({ id: x.id, label: x.label, language: x.lang, manner: x.manner, of: x.of || '' });
      return { warnings: 32 };
    },
    dropVoice: async ({ id }) => void (g.mine = g.mine.filter((m) => m.id !== id)),
    warm: async () => {},
    say: async (x) => (g.said.push(x), void setTimeout(() => emit('neuDone', { id: x.id, how: 'done', firstMs: 50, makeMs: 100, soundMs: 1000 }), 30)),
    stop: async () => {},
  };
  globalThis.__ocmSpeech = {
    addListener,
    speak: async (x) => void setTimeout(() => emit('speechDone', { id: x.id, how: 'done' }), 20),
    stop: async () => {},
    micPermission: async () => ({ granted: !o.noMic }),
    voices: async () => ({ voices: [], engines: [{ name: 'g', label: 'Google' }], engine: 'g' }),
  };
  if (o.asr) {
    globalThis.__ocmAsr = {
      addListener,
      transcribe: async (x) => (g.heard.push({ source: x.source, language: x.language }), { pieces: [{ start: 0, end: 8, text: `Take ${g.heard.length} of the words.` }], seconds: 8 }),
      cancel: async () => {},
    };
  }
};
const begin = async (app, o) => {
  await app.addInitScript(fake, o);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="voice"]');
  await app.click('#vs-neu-clone');
  await expect(app.locator('#clone-sheet')).toHaveClass(/open/);
};
const neu = (app) => app.evaluate(() => ({ ...globalThis.__neu, emit: 0 }));
// words of 0.6 s with pauses of 0.2 s, after 4 s of silence
const wav = (seconds) => {
  const rate = 16000;
  const b = Buffer.alloc(44 + seconds * rate * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(b.length - 44, 40);
  for (let i = 4 * rate; i < seconds * rate; i++) b.writeInt16LE((i / rate) % 0.8 < 0.6 ? Math.round(9000 * Math.sin(i / 5)) : 0, 44 + i * 2);
  return b;
};

test.use({ appSettings: { prefs: { ttsEngine: 'neutts', ttsVoice: 'oscar' } } });

test('read aloud: a voice is made, tried, picked, and deleted', async ({ app }) => {
  await begin(app);
  await expect(app.locator('#cl-main')).toBeHidden();
  await app.click('#cl-pick');
  await expect(app.locator('#cl-main')).toBeVisible();
  await app.selectOption('#cl-lang', 'de');
  await expect(app.locator('#cl-read')).toContainText('Ich glaub es nicht!'); // a lively text first: the manner is copied too (decision 657)
  await app.selectOption('#cl-mood', 'calm');
  await expect(app.locator('#cl-read')).toContainText('Am Sonntag');
  await app.click('#cl-rec');
  await expect(app.locator('#cl-time')).toHaveText('1.2 s');
  await expect(app.locator('#cl-part')).toBeHidden();
  await app.click('#cl-rec');
  await expect(app.locator('#cl-said')).toHaveValue(/^Am Sonntag/);
  await expect(app.locator('#cl-make')).toBeDisabled();
  await app.fill('#cl-name', 'Alex');
  await expect(app.locator('#cl-make')).toBeDisabled(); // not without the speaker's yes
  await app.check('#cl-ok');
  await app.click('#cl-make');
  await expect(app.locator('#cl-status')).toContainText('“Alex” is ready');
  await expect(app.locator('#cl-status')).toContainText('steady noise');
  const g = await neu(app);
  expect(g.made).toEqual([{ id: g.mine[0].id, label: 'Alex', lang: 'de', manner: 'calm', said: expect.stringMatching(/^Am Sonntag/), data: expect.closeTo(6.85, 1), rate: 24000 }]);
  await expect.poll(async () => (await neu(app)).said).toEqual([expect.objectContaining({ voice: g.mine[0].id, lang: 'de' })]);
  await expect(app.locator('#cl-ok')).not.toBeChecked();
  // in the list of voices, first, and the voice picked before is still picked
  await expect(app.locator('#vs-voice option').nth(1)).toHaveText('Alex (cloned) · de');
  await expect(app.locator('#vs-voice')).toHaveValue('oscar');
  await app.click('#cl-list [aria-label="Delete Alex"]');
  await app.locator('#choose-sheet.open').getByText('Delete', { exact: true }).click();
  await expect(app.locator('.cl-item')).toHaveCount(0);
  await expect(app.locator('#vs-voice option', { hasText: 'Alex' })).toHaveCount(0);
});

test('another manner of the same voice is used where the words ask for it (decision 658)', async ({ app }) => {
  await begin(app, { encoder: true });
  await expect(app.locator('#cl-for-row')).toBeHidden(); // nobody to add to yet
  const record = async () => {
    await app.click('#cl-rec');
    await expect(app.locator('#cl-time')).toHaveText('1.2 s');
    await app.click('#cl-rec');
    await expect(app.locator('#cl-part')).toBeVisible();
    await app.check('#cl-ok');
    await app.click('#cl-make');
    await expect(app.locator('#cl-status')).toContainText('is ready');
  };
  await app.selectOption('#cl-mood', 'calm');
  await app.click('#cl-rec');
  await expect(app.locator('#cl-time')).toHaveText('1.2 s');
  await app.click('#cl-rec');
  await app.fill('#cl-name', 'Alex');
  await app.check('#cl-ok');
  await app.click('#cl-make');
  await expect(app.locator('#cl-status')).toContainText('“Alex” is ready');
  await app.selectOption('#cl-for', { label: 'Another manner of Alex' });
  await expect(app.locator('#cl-mood')).toHaveValue('lively'); // the first one it does not have
  await app.selectOption('#cl-mood', 'sad');
  await expect(app.locator('#cl-read')).toContainText('I waited by the window');
  await record();
  await expect(app.locator('#cl-status')).toContainText('“Alex, sad” is ready: used where');
  await expect(app.locator('#cl-named')).toBeHidden();
  let g = await neu(app);
  const main = g.made[0].id;
  expect(g.made[1]).toMatchObject({ label: 'Alex, sad', manner: 'sad', of: main });
  if (process.env.SHOT) await app.locator('#clone-sheet .sheet-card').screenshot({ path: process.env.SHOT });
  // recorded again: one for each manner
  await record();
  g = await neu(app);
  expect(g.mine.map((m) => m.manner)).toEqual(['sad', 'calm']);
  expect(g.mine[0].id).toBe(g.made[2].id);
  await expect(app.locator('.cl-item')).toHaveCount(2);
  await expect(app.locator('#vs-voice option', { hasText: 'Alex' })).toHaveCount(1);
  // the main one goes, and its manner with it
  await app.click('#cl-list [aria-label="Delete Alex"]');
  await expect(app.locator('#choose-sheet')).toContainText('neither can its other manners');
  await app.locator('#choose-sheet.open').getByText('Delete', { exact: true }).click();
  await expect(app.locator('.cl-item')).toHaveCount(0);
  expect((await neu(app)).mine).toEqual([]);
});

test('from a sound file: starts at the first word; the words follow the part until you change them', async ({ app }) => {
  await begin(app, { encoder: true });
  await expect(app.locator('#cl-part')).toBeHidden();
  await app.setInputFiles('#cl-input', { name: 'talk.wav', mimeType: 'audio/wav', buffer: wav(30) });
  await expect(app.locator('#cl-span')).toHaveText(/^3\.[89] s to 11\.[89] s of 30\.0 s – the voice is made from this part only$/);
  await expect(app.locator('#cl-write')).toBeHidden(); // no speech model here: typed by hand
  await app.fill('#cl-name', 'Alex');
  await app.check('#cl-ok');
  await expect(app.locator('#cl-make')).toBeDisabled();
  await app.fill('#cl-said', 'What Alex said.');
  await app.locator('#cl-from').evaluate((x) => ((x.value = '12'), x.dispatchEvent(new Event('input')), x.dispatchEvent(new Event('change'))));
  await expect(app.locator('#cl-status')).toContainText('Another part');
  await expect(app.locator('#cl-said')).toHaveValue('What Alex said.');
  await app.click('#cl-make');
  await expect(app.locator('#cl-status')).toContainText('is ready');
  expect((await neu(app)).made[0]).toMatchObject({ said: 'What Alex said.', data: expect.closeTo(8, 0) });
  await app.setInputFiles('#cl-input', { name: 'x.wav', mimeType: 'audio/wav', buffer: Buffer.from('no sound') });
  await expect(app.locator('#cl-status')).toContainText('This file cannot be used');
});

test('the liveliest part of a long recording is found (decision 659)', async ({ app }) => {
  await begin(app, { encoder: true });
  // 24 s: a buzz that stays where it is, and from 12 to 20 s goes up and down
  const rate = 16000;
  const b = Buffer.concat([wav(24).subarray(0, 44), Buffer.alloc(24 * rate * 2)]);
  let phase = 0;
  for (let i = 0; i < 24 * rate; i++) {
    const t = i / rate;
    phase += (2 * Math.PI * (t > 12 && t < 20 ? 200 * 2 ** (Math.sin(5 * t) / 3) : 200)) / rate;
    b.writeInt16LE(t % 1 < 0.85 ? Math.round(6000 * (Math.sin(phase) + Math.sin(2 * phase) / 2 + Math.sin(3 * phase) / 3)) : 0, 44 + i * 2);
  }
  await app.setInputFiles('#cl-input', { name: 'talk.wav', mimeType: 'audio/wav', buffer: b });
  await expect(app.locator('#cl-span')).toHaveText(/^0\.0 s to 8\.0 s of 24\.0 s/);
  await app.click('#cl-best');
  await expect(app.locator('#cl-status')).toContainText('moves the most');
  const from = Number(await app.locator('#cl-from').inputValue());
  expect(from).toBeGreaterThan(10.4);
  expect(from).toBeLessThan(13.6);
  if (process.env.SHOT) await app.locator('#clone-sheet .sheet-card').screenshot({ path: process.env.SHOT });
  // a short one has nothing to look for
  await app.setInputFiles('#cl-input', { name: 'short.wav', mimeType: 'audio/wav', buffer: wav(9) });
  await expect(app.locator('#cl-best')).toBeHidden();
});

// decision 662: what the audit found
test('another recording has other words, and those of a recording stay when the manner is changed', async ({ app }) => {
  await begin(app, { encoder: true });
  await app.setInputFiles('#cl-input', { name: 'talk.wav', mimeType: 'audio/wav', buffer: wav(9) });
  await app.fill('#cl-said', 'What Alex said in the file.');
  await app.click('#cl-rec');
  await expect(app.locator('#cl-time')).toHaveText('1.2 s');
  await app.click('#cl-rec');
  await expect(app.locator('#cl-said')).toHaveValue(/^Wait, you're really here/);
  await app.selectOption('#cl-mood', 'sad');
  await expect(app.locator('#cl-said')).toHaveValue(/^Wait, you're really here/);
});
test('the voice in use is deleted: what Settings shows is what reads, and nothing is left to add to', async ({ app }) => {
  await begin(app, { encoder: true });
  const make = async () => {
    await app.click('#cl-rec');
    await expect(app.locator('#cl-time')).toHaveText('1.2 s');
    await app.click('#cl-rec');
    await expect(app.locator('#cl-part')).toBeVisible();
  };
  await make();
  await app.fill('#cl-name', 'Alex');
  await app.check('#cl-ok');
  await app.click('#cl-make');
  await expect(app.locator('#cl-status')).toContainText('is ready');
  const id = (await neu(app)).mine[0].id;
  await app.locator('#vs-voice').evaluate((x, id) => ((x.value = id), x.dispatchEvent(new Event('change'))), id);
  await make();
  await app.selectOption('#cl-for', id);
  await app.check('#cl-ok');
  await expect(app.locator('#cl-make')).toHaveText('Add it to the voice');
  await app.evaluate(() => (globalThis.__ocmNeu.dropVoice = async () => { throw new Error('busy'); }));
  const del = async () => {
    await app.click('#cl-list [aria-label="Delete Alex"]');
    await app.locator('#choose-sheet.open').getByText('Delete', { exact: true }).click();
  };
  await del();
  await expect(app.locator('.toast', { hasText: 'busy' })).toBeVisible();
  await expect(app.locator('#vs-voice')).toHaveValue(id);
  await app.evaluate(() => (globalThis.__ocmNeu.dropVoice = async ({ id }) => void (globalThis.__neu.mine = globalThis.__neu.mine.filter((m) => m.id !== id))));
  await del();
  await expect(app.locator('#cl-make')).toHaveText('Make the voice');
  await expect(app.locator('#cl-make')).toBeDisabled();
  await expect(app.locator('#cl-named')).toBeVisible();
  await expect(app.locator('#vs-voice')).toHaveValue('');
  // after a restart, too: the one that is gone is no longer the one that reads
  await app.waitForTimeout(500);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await send(app, 'Hello there');
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-speak');
  await expect.poll(async () => (await neu(app)).said.at(-1)?.voice).toBe('amelia');
});

test('the microphone refused, a failure, and closing while it records', async ({ app }) => {
  await begin(app, { encoder: true, broken: true });
  await app.click('#cl-rec');
  await app.click('#cl-rec');
  await app.fill('#cl-name', 'Alex');
  await app.check('#cl-ok');
  await app.click('#cl-make');
  await expect(app.locator('#cl-status')).toContainText('could not be made: the recording has no speech in it');
  await expect(app.locator('#cl-make')).toBeEnabled(); // tried again with the same
  await app.click('#cl-rec');
  await expect.poll(async () => (await neu(app)).mic).toBe(true);
  await app.click('#clone-sheet [data-close]');
  await expect.poll(async () => (await neu(app)).mic).toBe(false);
  expect((await neu(app)).dropped).toBe(1);
  await app.click('#vs-neu-clone');
  await expect(app.locator('#cl-part')).toBeHidden(); // nothing of it is left
  await app.evaluate(() => (globalThis.__ocmSpeech.micPermission = async () => ({ granted: false })));
  await app.click('#cl-rec');
  await expect(app.locator('#cl-status')).toContainText('may not use the microphone');
});

test.describe('with a speech model on the phone', () => {
  test.use({ appSettings: { prefs: { ttsEngine: 'neutts' }, ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 } } } } });
  test('it writes down the part, and again when the part changes', async ({ app }) => {
    await begin(app, { encoder: true, asr: true });
    await app.selectOption('#cl-lang', 'es');
    await app.setInputFiles('#cl-input', { name: 'talk.wav', mimeType: 'audio/wav', buffer: wav(30) });
    await expect(app.locator('#cl-said')).toHaveValue('Take 1 of the words.');
    const move = (v) => app.locator('#cl-from').evaluate((x, v) => ((x.value = v), x.dispatchEvent(new Event('input')), x.dispatchEvent(new Event('change'))), v);
    await move('12');
    await expect(app.locator('#cl-said')).toHaveValue('Take 2 of the words.');
    await app.fill('#cl-said', 'Take two of the words.');
    await move('15');
    await expect(app.locator('#cl-status')).toContainText('Another part');
    await expect(app.locator('#cl-said')).toHaveValue('Take two of the words.');
    const g = await neu(app);
    expect(g.heard).toEqual([{ source: '/cache/neutts-clone.wav', language: 'Spanish' }, { source: '/cache/neutts-clone.wav', language: 'Spanish' }]);
    expect(g.files).toBe(0); // the part written out for it is deleted
  });
  test('words you type while it writes stay, also when the part is moved (decision 662)', async ({ app }) => {
    await begin(app, { encoder: true, asr: true });
    await app.evaluate(() => {
      globalThis.__late = [];
      globalThis.__ocmAsr.transcribe = () => new Promise((r) => globalThis.__late.push(() => r({ pieces: [{ start: 0, end: 8, text: 'Heard words.' }], seconds: 8 })));
    });
    const answer = () => app.evaluate(() => globalThis.__late.splice(0).forEach((f) => f()));
    const waits = () => expect.poll(() => app.evaluate(() => globalThis.__late.length)).toBe(1);
    await app.setInputFiles('#cl-input', { name: 'talk.wav', mimeType: 'audio/wav', buffer: wav(30) });
    await waits();
    await app.fill('#cl-said', 'My words.');
    await answer();
    await expect(app.locator('#cl-status')).toContainText('You wrote the words yourself');
    await expect(app.locator('#cl-said')).toHaveValue('My words.');
    await app.click('#cl-write'); // asked for: they are replaced
    await waits();
    await app.locator('#cl-from').evaluate((x) => ((x.value = '12'), x.dispatchEvent(new Event('input')), x.dispatchEvent(new Event('change'))));
    await answer(); // of the part before
    await expect(app.locator('#cl-write')).toBeEnabled();
    await expect(app.locator('#cl-said')).toHaveValue('My words.');
    await app.click('#cl-write');
    await waits();
    await answer();
    await expect(app.locator('#cl-said')).toHaveValue('Heard words.');
  });
});
