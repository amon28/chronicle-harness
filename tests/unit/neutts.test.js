import { describe, expect, it, vi } from 'vitest';

const ls = {};
const emit = (n, e) => ls[n](e);
const neu = (globalThis.__ocmNeu = {
  addListener: (n, f) => ((ls[n] = f), Promise.resolve({ remove() {} })),
  status: vi.fn(async () => ({ engine: true, ready: true })),
  say: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  warm: vi.fn(async () => {}),
  clip: vi.fn(async () => ({ data: 'UklGRg==' })),
});
const phone = (globalThis.__ocmSpeech = {
  addListener: () => Promise.resolve({ remove() {} }),
  speak: vi.fn(async () => {}),
  stop: vi.fn(async () => {}),
  voices: async () => ({ engines: [{ name: 'g', label: 'Google' }], voices: [], engine: 'g' }),
});
const { cleanTune, neuDrop, neuFigures, neuHow, neuLang, neuLast, neuMake, neuPieces, neuPlan, neuStatus, neuVoiceFor, neuVoices, setNeuAct, setNeuLifts, setNeuTunes } = await import('../../src/neutts.js');
const { byApp, listVoices, makeClip, phoneVoice, setVoiceFallback, speak, speakParts, stopSpeaking, warmVoice } = await import('../../src/speech.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
const lastSaid = () => neu.say.mock.calls.at(-1)[0];

describe('NeuTTS, the voice made on the phone (decision 655)', () => {
  it('knows the language by the script, and who speaks it', () => {
    expect(neuLang('Hello there', 'en')).toBe('en');
    expect(neuLang('Guten Tag', 'de')).toBe('de');
    expect(neuLang('你好，世界', 'en')).toBe('zh');
    expect(neuLang('안녕하세요', 'en')).toBe('ko');
    expect(neuLang('こんにちは世界', 'en')).toBe('');
    expect(neuLang('Привет, как дела', 'en')).toBe('');
    expect(neuLang('She said 你好 to everyone in the room', 'en')).toBe('en');
    expect(neuLang('42', 'en')).toBe('en');
    expect(neuLang('Hello there', 'zh')).toBe('en');
    expect(neuVoiceFor('Hello there', 'mei')).toEqual({ voice: 'amelia', lang: 'en' });
    expect(neuVoiceFor('Hello', 'oscar')).toEqual({ voice: 'oscar', lang: 'en' });
    expect(neuVoiceFor('你好，世界', 'oscar')).toEqual({ voice: 'hao', lang: 'zh' });
    expect(neuVoiceFor('Hello', null)).toEqual({ voice: 'amelia', lang: 'en' });
    expect(() => neuVoiceFor('こんにちは', 'amelia')).toThrow(/does not speak/);
  });
  it('asks for no more than the engine says in one go', () => {
    const p = neuPieces(Array.from({ length: 60 }, (_, i) => `This is sentence ${i}.`).join(' '), 'en');
    expect(p.length).toBeGreaterThan(3);
    expect(p.every((x) => x.length <= 300 && x.endsWith('.'))).toBe(true);
    expect(neuPieces('你'.repeat(200), 'zh').every((x) => x.length <= 90)).toBe(true);
  });
  it('says it, and is stopped', async () => {
    const how = vi.fn();
    await speak('Hello there.', { engine: 'neutts', voice: 'oscar', rate: 1.2, onEnd: how });
    await tick();
    expect(lastSaid()).toMatchObject({ pieces: [{ text: 'Hello there.', voice: 'oscar', live: 1, rhythm: 1, like: 1, pace: 1, pauses: 1, detail: 1, takes: 1 }], voice: 'oscar', lang: 'en', rate: 1.2 });
    emit('neuDone', { id: lastSaid().id, how: 'done', firstMs: 80 });
    expect(how).toHaveBeenCalledWith('done');
    how.mockClear();
    await speak('Again.', { engine: 'neutts', onEnd: how });
    await tick();
    const { id } = lastSaid();
    stopSpeaking();
    expect(neu.stop).toHaveBeenCalledWith({ id });
    emit('neuDone', { id, how: 'stopped', firstMs: 80 }); // the engine's own word for it comes later, and counts no more
    expect(how.mock.calls).toEqual([['stopped']]);
    expect(phone.speak).not.toHaveBeenCalled();
  });
  it('is spoken the way that was set for the voice picked (decision 657)', async () => {
    expect(cleanTune({ live: 9, rhythm: 1, like: 'x', other: 2 })).toEqual({ live: 2.5 });
    expect(cleanTune({ live: 0, like: null })).toEqual({ live: 0.5 });
    expect(cleanTune(undefined)).toEqual({});
    setNeuTunes(() => ({ oscar: { live: 1.6, like: 2 }, amelia: { rhythm: 1.2 } }));
    const said = async (o, words = 'Hello.') => {
      await speak(words, { engine: 'neutts', ...o });
      await tick();
      stopSpeaking();
      return lastSaid();
    };
    expect((await said({ voice: 'oscar' })).pieces).toEqual([{ text: 'Hello.', voice: 'oscar', live: 1.6, rhythm: 1, like: 2, pace: 1, pauses: 1, detail: 1, takes: 1 }]);
    expect((await said({})).pieces[0]).toMatchObject({ live: 1, rhythm: 1.2, like: 1 });
    expect((await said({ voice: 'lena' })).pieces[0]).toMatchObject({ live: 1, rhythm: 1, like: 1 });
    expect(await said({ voice: 'oscar' }, '你好，世界')).toMatchObject({ voice: 'hao', pieces: [{ voice: 'hao', live: 1.6 }] });
    await makeClip('Hello', { engine: 'neutts', voice: 'oscar' });
    expect(neu.clip.mock.calls.at(-1)[0].pieces[0]).toMatchObject({ live: 1.6, rhythm: 1, like: 2 });
    setNeuTunes(() => null);
  });
  it('pace, pauses and finer sound; a slow voice gets shorter pieces (decision 658)', () => {
    const who = { voice: 'oscar', lang: 'en' };
    const long = Array.from({ length: 30 }, (_, i) => `The bus number ${i} came at nine.`).join(' ');
    expect(cleanTune({ pace: 9, pauses: 0.1, fine: true, best: 1 })).toEqual({ pace: 1.45, pauses: 0.5, fine: true });
    expect(cleanTune({ fine: 'yes' })).toEqual({});
    const own = neuPlan(long, 'oscar', who);
    setNeuTunes(() => ({ oscar: { pace: 0.7, pauses: 1.5, fine: true } }));
    const slow = neuPlan(long, 'oscar', who);
    expect(slow[0]).toMatchObject({ pace: 0.7, pauses: 1.5, detail: 2 });
    expect(Math.max(...own.map((p) => p.text.length))).toBeGreaterThan(210);
    expect(Math.max(...slow.map((p) => p.text.length))).toBeLessThanOrEqual(210); // 30 seconds is all the engine says in one go
    expect(slow.map((p) => p.text).join(' ')).toBe(long);
    // the best of several takes (decision 659): in pieces short enough to be made more than once before the first is heard
    setNeuTunes(() => ({ oscar: { best: true } }));
    const best = neuPlan(long, 'oscar', who);
    expect(best.every((p) => p.takes === 4 && p.text.length <= 130 && p.text.endsWith('.'))).toBe(true);
    expect(best[0].text.length).toBeLessThanOrEqual(70); // decision 660: short, so that there is time for more takes of it
    const one = 'When the last of the guests had gone and the lamps were out, Alex sat down on the stairs with the letter, and for a long while did nothing but hold it and listen to the rain. Then it was late.';
    expect(neuPlan(one, 'oscar', who).map((p) => p.text)).toEqual([one.slice(0, one.indexOf(' Then')), 'Then it was late.']); // never in the middle of a sentence
    expect(best.map((p) => p.text).join(' ')).toBe(long);
    expect(neuFigures({ firstMs: 900, soundMs: 4000, makeMs: 2000, takes: 3 })).toContain('the best of 3 tries');
    setNeuTunes(() => null);
  });
  it('hands on the words that go up (decision 661)', () => {
    const who = { voice: 'oscar', lang: 'en' };
    const text = `In broad daylight, they said. ${'And so it went on for a while. '.repeat(12)}Daylight?`;
    setNeuTunes(() => null);
    setNeuLifts(() => ({ oscar: { marks: 'broad dayli^ght', up: 6 }, amelia: { last: true } }));
    const said = neuPlan(text, 'oscar', who);
    expect(said.filter((p) => p.lifts).map((p) => p.lifts)).toEqual([[{ word: 'daylight', nth: 0, of: 1, near: expect.any(Number), at: expect.any(Number), wide: expect.any(Number), up: 6 }]]);
    expect(said[0].lifts).toBeTruthy();
    expect(said.every((p) => p.text.length <= 130 && p.takes === 1)).toBe(true); // short: each has to be made as a whole
    expect(neuPlan(text, 'amelia', { voice: 'amelia', lang: 'en' }).at(-1).lifts.at(-1)).toMatchObject({ word: 'daylight', at: -1, up: 4 });
    expect(neuPlan(text, 'lena', { voice: 'lena', lang: 'de' }).some((p) => p.lifts)).toBe(false); // each voice has its own
    setNeuLifts(() => null);
    const f = { firstMs: 900, soundMs: 4000, makeMs: 2000 };
    expect(neuFigures({ ...f, lifts: 1, lifted: 1 })).toContain('1 word went up');
    expect(neuFigures({ ...f, lifts: 3, lifted: 2 })).toContain('2 of 3 words went up');
    expect(neuFigures(f)).not.toContain('went up');
  });
  it('a manner made anew takes the place of the voice’s own; what shapes the sound is known (decision 662)', async () => {
    const mine = [{ id: 'my-aaaaaa', label: 'Alex', language: 'en', manner: 'lively' }, { id: 'my-bbbbbb', label: 'Alex, lively', language: 'en', manner: 'lively', of: 'my-aaaaaa' }];
    neu.status.mockImplementation(async () => ({ engine: true, ready: true, mine }));
    await neuStatus(true);
    expect(neuPlan('Look at that, how wonderful!', 'my-aaaaaa', { voice: 'my-aaaaaa', lang: 'en' })[0].voice).toBe('my-bbbbbb');
    setNeuTunes(() => null);
    setNeuLifts(() => null);
    const was = neuHow('oscar');
    setNeuLifts(() => ({ oscar: { marks: 'a^' } }));
    expect(neuHow('oscar')).not.toBe(was);
    expect(neuHow('lena')).toBe(was);
    setNeuLifts(() => null);
  });
  it('says how many tries there were; what comes next is got ready (decision 660)', async () => {
    setNeuTunes(() => ({ oscar: { best: true } }));
    const say = async (o, takes) => {
      await speak('Hello there.', { engine: 'neutts', voice: 'oscar', ...o });
      await tick();
      const x = lastSaid();
      emit('neuDone', { id: x.id, how: 'done', firstMs: 900, makeMs: 900, soundMs: 1500, takes });
      return x;
    };
    expect(await say({}, 3)).toMatchObject({ patience: 4000 });
    expect(neuFigures(neuLast())).toContain('the best of 3 tries');
    await say({}, 1);
    expect(neuFigures(neuLast())).toContain('only one try');
    const x = await say({ patience: 0, next: { text: 'And then?', voice: 'lena', engine: 'neutts', mood: 'sad' } }, 1);
    expect(x.patience).toBe(0);
    expect(x.next).toMatchObject({ lang: 'de', pieces: [{ text: 'And then?', voice: 'lena', takes: 1, pace: 0.9 }] });
    expect((await say({ next: { text: 'Hi', voice: null, engine: 'g' } }, 1)).next).toBeUndefined(); // the phone's voice
    expect((await say({ next: { text: 'こんにちは', voice: 'oscar', engine: 'neutts' } }, 1)).next).toBeUndefined();
    setNeuTunes(() => null);
    await say({}, 1);
    expect(neuFigures(neuLast())).not.toContain('try');
    // several voices: each is got ready while the one before it is heard, with the very pieces it is then asked for
    speakParts([{ text: 'One, he said.', voice: 'oscar', engine: 'neutts' }, { text: 'Two, she said.', voice: 'amelia', engine: 'neutts' }], {});
    await tick();
    const first = lastSaid();
    emit('neuDone', { id: first.id, how: 'done', firstMs: 80 });
    await tick();
    const { patience, pieces, lang } = lastSaid();
    expect(patience).toBe(0);
    expect({ pieces, lang }).toEqual(first.next);
    stopSpeaking();
  });
  it('acts out the words on top of what is set, unless that is off', async () => {
    const who = { voice: 'oscar', lang: 'en' };
    const words = 'I cannot believe you really did it! The bus came at nine and I took it to town.';
    setNeuTunes(() => ({ oscar: { live: 1.2, pace: 1.45 } }));
    const p = neuPlan(words, 'oscar', who);
    expect(p).toHaveLength(2);
    expect(p[0].live).toBeCloseTo(1.56);
    expect(p[0].pace).toBe(1.45); // never past the slider's end
    expect(p[1]).toMatchObject({ live: 1.2, voice: 'oscar' });
    setNeuAct(() => false);
    expect(neuPlan(words, 'oscar', who)).toEqual([expect.objectContaining({ text: words, live: 1.2 })]);
    setNeuAct(() => true);
    setNeuTunes(() => null);
    await speak('Goodbye then, take care of the house.', { engine: 'neutts', voice: 'oscar', mood: 'sad' });
    await tick();
    stopSpeaking();
    expect(lastSaid().pieces[0].pace).toBeLessThan(1);
  });
  it('a cloned voice says it in the recording whose manner fits; those are no voices of their own', async () => {
    const dropped = [];
    const mine = [
      { id: 'my-main00', label: 'Alex', language: 'en', manner: 'calm' },
      { id: 'my-glad00', label: 'Alex, lively', language: 'en', manner: 'lively', of: 'my-main00' },
      { id: 'my-lost00', label: 'Kim, sad', language: 'en', manner: 'sad', of: 'my-gone00' },
    ];
    neu.status.mockImplementation(async () => ({ engine: true, ready: true, mine }));
    neu.dropVoice = async ({ id }) => void dropped.push(id);
    await neuStatus(true);
    expect(neuVoices().filter((v) => v.own).map((v) => v.name)).toEqual(['my-main00']);
    setNeuTunes(() => ({ 'my-main00': { like: 1.5 } }));
    const who = neuVoiceFor('Hello', 'my-main00');
    const p = neuPlan('I cannot believe you really did it! The bus came at nine and I took it to town.', 'my-main00', who);
    expect(p.map((x) => [x.voice, x.like])).toEqual([['my-glad00', 1.5], ['my-main00', 1.5]]);
    expect(neuPlan('Goodbye then, take care of the house.', 'my-main00', who, { mood: 'sad' })[0].voice).toBe('my-main00'); // no sad one: itself
    expect(neuVoiceFor('Hello', 'my-glad00')).toEqual({ voice: 'my-glad00', lang: 'en' }); // listened to by itself
    await neuDrop('my-main00');
    expect(dropped).toEqual(['my-glad00', 'my-main00']);
    setNeuTunes(() => null);
    neu.status.mockImplementation(async () => ({ engine: true, ready: true }));
    await neuStatus(true);
  });
  it('a stop before the engine was asked: it is not asked', async () => {
    neu.say.mockClear();
    speak('Hello.', { engine: 'neutts' });
    stopSpeaking();
    await tick();
    expect(neu.say).not.toHaveBeenCalled();
  });
  it('the phone’s voice reads what it could not say, and the rest without trying again', async () => {
    const why = vi.fn();
    setVoiceFallback(why);
    phone.speak.mockClear();
    neu.say.mockClear();
    speakParts([{ text: 'One.', voice: 'amelia', engine: 'neutts' }, { text: 'Two.', voice: 'oscar', engine: 'neutts' }], {});
    await tick();
    emit('neuDone', { id: lastSaid().id, how: 'error', message: 'no room', firstMs: -1 });
    await tick();
    expect(why).toHaveBeenCalledWith('NeuTTS: no room');
    expect(phone.speak.mock.calls[0][0]).toMatchObject({ text: 'One.', voice: undefined, engine: undefined });
    expect(neu.say).toHaveBeenCalledTimes(1);
    stopSpeaking();
  });
  it('a failure after its first words is an end, not a second reading', async () => {
    phone.speak.mockClear();
    const how = vi.fn();
    await speak('One. Two.', { engine: 'neutts', onEnd: how });
    await tick();
    emit('neuDone', { id: lastSaid().id, how: 'error', message: 'x', firstMs: 90 });
    expect(how).toHaveBeenCalledWith('error');
    expect(phone.speak).not.toHaveBeenCalled();
  });
  it('another app took the sound: said once, to the one who reads', async () => {
    const held = vi.fn();
    await speak('One.', { engine: 'neutts', onHeld: held });
    await tick();
    emit('neuHeld', { id: 'n0' });
    emit('neuHeld', { id: lastSaid().id });
    expect(held).toHaveBeenCalledTimes(1);
    stopSpeaking();
  });
  it('a character’s phone voice stays the phone’s, whichever engine reads the others', async () => {
    expect(byApp('neutts', 'en-us-x-iol-local')).toBe(false);
    expect(byApp('neutts', 'amelia')).toBe(true);
    expect(phoneVoice({ voice: 'amelia', engine: 'neutts' })).toEqual({ voice: null, engine: null });
    expect(phoneVoice({ voice: 'en-us-x-iol-local', engine: 'g' })).toEqual({ voice: 'en-us-x-iol-local', engine: 'g' });
    phone.speak.mockClear();
    await speak('Hi.', { engine: 'neutts', voice: 'en-us-x-iol-local' });
    expect(phone.speak.mock.calls[0][0]).toMatchObject({ voice: 'en-us-x-iol-local', engine: undefined });
    stopSpeaking();
  });
  it('is listed with its voices, makes a sound file, and is loaded ahead', async () => {
    const r = await listVoices('neutts');
    expect(r.engines.map((e) => e.name)).toEqual(['g', 'neutts', 'elevenlabs']);
    expect(r.voices).toHaveLength(20);
    expect(r.error).toBeUndefined();
    expect([...(await makeClip('Hello', { engine: 'neutts' }))]).toEqual([82, 73, 70, 70]);
    warmVoice({ engine: 'neutts', voice: 'lena' });
    warmVoice({ engine: 'g' });
    await tick();
    expect(neu.warm.mock.calls).toEqual([[{ voice: 'lena' }]]);
  });
  it('a cloned voice is made, listed first, speaks other languages itself, and is told apart after it is gone (decision 656)', async () => {
    const mine = [];
    neu.status.mockImplementation(async () => ({ engine: true, ready: true, mine: [...mine] }));
    neu.makeVoice = vi.fn(async (o) => (mine.push({ id: o.id, label: o.label, language: o.lang }), { warnings: 32 }));
    neu.dropVoice = vi.fn(async ({ id }) => void mine.splice(mine.findIndex((m) => m.id === id), 1));
    const r = await neuMake({ label: 'Alex', lang: 'es', said: 'Hola', data: '', rate: 24000 });
    expect(r).toEqual({ name: expect.stringMatching(/^my-[a-z0-9]{10}$/), warnings: 32 });
    expect((await listVoices('neutts')).voices[0]).toMatchObject({ name: r.name, label: 'Alex (cloned)', lang: 'es', own: true });
    expect(byApp('neutts', r.name)).toBe(true);
    expect(phoneVoice({ voice: r.name, engine: 'neutts' })).toEqual({ voice: null, engine: null });
    expect(neuVoiceFor('Hola', r.name)).toEqual({ voice: r.name, lang: 'es' });
    expect(neuVoiceFor('你好，世界', r.name)).toEqual({ voice: r.name, lang: 'zh' });
    await neuDrop(r.name);
    expect(() => neuVoiceFor('Hola', r.name)).toThrow(/no longer on this phone/);
    expect((await listVoices('neutts')).voices).toHaveLength(20);
  });
  it('without its files it says so and asks for nothing', async () => {
    neu.status.mockResolvedValue({ engine: true, ready: false });
    await neuStatus(true);
    expect((await listVoices('neutts')).error).toMatch(/not on this phone yet/);
    neu.say.mockClear();
    const why = vi.fn();
    setVoiceFallback(why);
    await speak('Hello.', { engine: 'neutts' });
    await tick();
    expect(neu.say).not.toHaveBeenCalled();
    expect(why.mock.calls[0][0]).toMatch(/model files are not on this phone/);
    stopSpeaking();
  });
  it('tells the speed in words', () => {
    expect(neuFigures({ loadMs: 310, firstMs: 84, makeMs: 500, soundMs: 4200 })).toBe('First sound after 0.08 s · 4.2 s of speech made in 0.50 s (8.4× faster than it is said) · the model took 0.31 s to load before that');
    expect(neuFigures({ loadMs: 0, firstMs: 900, makeMs: 5000, soundMs: 4000 })).toMatch(/slower than it is said/);
    expect(neuFigures(null)).toBe('');
  });
});
