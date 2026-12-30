import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { actsMarks, byPerson, creditsPer, elevenPlan, forModel, lettersOf, soundKind, voiceSettings } from '../../src/elevenstudio.js';
import { epubChapters } from '../../src/epub.js';
import { layout, wavOfMix } from '../../src/voicemix.js';
import { lineName, readTurns, saidAs, speakersIn } from '../../src/voicestudio.js';

const V4 = 'eleven_v4';
const FLASH = 'eleven_flash_v2_5';
const cuts = (t, m) => forModel(t, m).cuts;

describe('ElevenLabs in the Voice Studio (decision 665)', () => {
  it('v3 and v4 get the marks, also ones the phone’s voice does not know', () => {
    expect(actsMarks(V4) && actsMarks('eleven_v3') && actsMarks('eleven_v3_conversational')).toBe(true);
    expect(actsMarks(FLASH) || actsMarks('eleven_multilingual_v2')).toBe(false);
    expect(cuts('Oh [laughs] you! [sad] He left. [normal] Well. [door creaks] Who is it?', V4)).toEqual([{ text: 'Oh [laughs] you! [sad] He left. [neutral] Well. [door creaks] Who is it?', pause: 0 }]);
    expect(cuts('[soft] Come here. [slow] Now. See [Table 3].', V4)[0].text).toBe('[softly] Come here. [slowly] Now. See [Table 3].');
    expect(forModel('That is dayli^ght.', V4)).toEqual({ cuts: [{ text: 'That is DAYLIGHT.', pause: 0 }], left: [] });
  });
  it('the older models get the pauses, and what does nothing is told', () => {
    const r = forModel('Oh [laughs] you! [sad] He le^ft. [door creaks] [pause 1.5] Well, see [Table 3].', FLASH);
    expect(r.cuts).toEqual([{ text: 'Oh you! He left. <break time="1.5s" /> Well, see [Table 3].', pause: 0 }]);
    expect(r.left).toEqual(['[laughs]', '[sad]', '^', '[door creaks]']);
  });
  it('pauses: a tag, a break, or real silence when it is long', () => {
    expect(cuts('One. [pause] Two. [pause 2] Three.', V4)[0].text).toBe('One. [short pause] Two. [long pause] Three.');
    for (const m of [V4, FLASH]) expect(cuts('One. [pause 5] Two. [pause 4]', m)).toEqual([{ text: 'One.', pause: 5000 }, { text: 'Two.', pause: 4000 }]);
    expect(cuts('[laughs]', V4)).toEqual([]);
    expect(cuts('', FLASH)).toEqual([]);
  });
  it('several people: one request on v3 and v4, one for each turn on the others', () => {
    const text = 'Alex: Hello there!\nMira: [laughs] Hi.\nHow are you?\nAlex: Fine.';
    const cast = { Alex: 'v1', Mira: 'v2' };
    expect(elevenPlan(text, { voice: 'v0', model: V4, cast }).plan).toEqual([
      { inputs: [{ text: 'Hello there!', voice_id: 'v1' }, { text: '[laughs] Hi.\nHow are you?', voice_id: 'v2' }, { text: 'Fine.', voice_id: 'v1' }], pause: 0 },
    ]);
    expect(elevenPlan(text, { voice: 'v0', model: FLASH, cast }).plan.map((p) => [p.voice, p.text])).toEqual([['v1', 'Hello there!'], ['v2', 'Hi.\nHow are you?'], ['v1', 'Fine.']]);
    // read by one voice, the names are read too
    expect(elevenPlan(text, { voice: 'v0', model: V4 }).plan).toHaveLength(1);
    expect(elevenPlan('Once upon a time.\nAlex: Hello!', { voice: 'v0', model: V4, cast: { Alex: 'v1' } }).plan[0].inputs.map((x) => x.voice_id)).toEqual(['v0', 'v1']);
  });
  it('a long talk goes in requests it can take, and none of it is lost', () => {
    const said = Array.from({ length: 60 }, (_, i) => `${i % 2 ? 'Mira' : 'Alex'}: This is what number ${i} says, and it takes a while to say all of it, does it not?`);
    const { plan } = elevenPlan(said.join('\n'), { voice: 'v0', model: V4, cast: { Alex: 'v1', Mira: 'v2' } });
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.every((p) => lettersOf([p]) <= 1900)).toBe(true);
    expect(plan.flatMap((p) => p.inputs)).toHaveLength(60);
    const many = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`P${i}`, `v${i}`]));
    const crowd = elevenPlan(Object.keys(many).map((n) => `${n}: Here.`).join('\n'), { voice: 'v0', model: V4, cast: many }).plan;
    expect(crowd.map((p) => new Set(p.inputs.map((x) => x.voice_id)).size)).toEqual([10, 4]);
    const one = elevenPlan('This is a sentence. '.repeat(600), { voice: 'v0', model: V4, max: 10000 }).plan;
    expect(one.every((p) => p.text.length <= 4500)).toBe(true);
    expect(one.map((p) => p.text).join(' ')).toBe('This is a sentence. '.repeat(600).trim());
  });
  it('only what was changed is sent, and only to a model that knows it', () => {
    expect(voiceSettings({ stability: 0.5, similarity: 0.75, style: 0, speed: 1, boost: true }, { model_id: V4 })).toEqual({});
    expect(voiceSettings({ stability: 0.3, similarity: 0.9, style: 0.4, speed: 1.1, boost: false }, { model_id: FLASH, can_use_style: false })).toEqual({ stability: 0.3, similarity_boost: 0.9, speed: 1.1, use_speaker_boost: false });
    expect(voiceSettings({ stability: 0.2 }, { model_id: 'eleven_v3' })).toEqual({ stability: 0 }); // v3 knows 0, 0.5 and 1
  });
  it('what it costs', () => {
    expect(creditsPer({ model_rates: { character_cost_multiplier: 0.3 } })).toBe(0.3);
    expect([creditsPer({ model_id: FLASH }), creditsPer({ model_id: V4 })]).toEqual([0.5, 1]);
  });
  it('who says what in a recording', () => {
    const w = (text, speaker_id, type = 'word') => ({ text, speaker_id, type });
    expect(byPerson([w('Hi', 'a'), w(' ', 'a', 'spacing'), w('you.', 'a'), w(' ', 'b', 'spacing'), w('Hello!', 'b'), w(' ', 'b', 'spacing'), w('(laughs)', 'a', 'audio_event')])).toBe('Speaker 1: Hi you.\nSpeaker 2: Hello!\nSpeaker 1: (laughs)');
    expect(byPerson([w('Hi', 'a')])).toBe('');
  });
  it('knows a sound file by its first bytes', () => {
    const b = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
    expect([b('RIFF....WAVE'), b('ID3.'), Uint8Array.of(0xff, 0xfb, 0x90, 0), b('fLaC'), b('OggS'), b('....ftypM4A '), b('hello')].map(soundKind)).toEqual(['wav', 'mp3', 'mp3', 'flac', 'ogg', 'm4a', '']);
    expect(lineName('Alex', 'Good evening.', 'mp3')).toBe('Alex - Good evening.mp3');
  });
});

describe('the script: people, and words said another way (decision 665)', () => {
  it('who speaks', () => {
    expect(speakersIn('Alex: Hello.\nMira : Hi.\nAlex: Bye.\nhttps://a.example')).toEqual(['Alex', 'Mira']);
    expect(speakersIn('Good evening. It is late: go home.')).toEqual([]);
    expect(readTurns('Before.\nAlex: One.\nTwo.\nMira: [sad]\nAlex: Three.')).toEqual([{ who: '', text: 'Before.' }, { who: 'Alex', text: 'One.\nTwo.' }, { who: 'Alex', text: 'Three.' }]);
  });
  it('whole words, never inside a mark', () => {
    expect(saidAs('SQL and sql, not MySQL. [sad] So sad. C++ too.', 'SQL = sequel\nsad=blue\nC++ = see plus plus\nbroken line')).toBe('sequel and sequel, not MySQL. [sad] So blue. see plus plus too.');
    expect(saidAs('Same.', '')).toBe('Same.');
    expect(saidAs('toString here', 'x = y')).toBe('toString here');
  });
});

describe('a book by its chapters (decision 665)', () => {
  it('in the order of its own list', () => {
    const page = (h, t) => strToU8(`<html><head><title>x</title><style>p{}</style></head><body><h1>${h}</h1><p>${t}</p><p>It&#8217;s &amp; more.</p></body></html>`);
    const z = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="x"/></rootfiles></container>'),
      'OEBPS/book.opf': strToU8('<package><manifest><item id="b" href="text/two.xhtml"/><item href="text/one%20a.xhtml" id="a"/><item id="c" href="cover.xhtml"/></manifest><spine><itemref idref="c"/><itemref idref="a"/><itemref idref="b"/></spine></package>'),
      'OEBPS/text/one a.xhtml': page('The <i>Door</i>', 'It was open.'),
      'OEBPS/text/two.xhtml': page('Outside', 'It rained.'),
      'OEBPS/cover.xhtml': strToU8('<html><body><img src="a.jpg"/></body></html>'),
    });
    expect(epubChapters(z)).toEqual([
      { title: 'The Door', text: 'The Door\n\nIt was open.\n\nIt’s & more.' },
      { title: 'Outside', text: 'Outside\n\nIt rained.\n\nIt’s & more.' },
    ]);
  });
  it('a file that is none', () => expect(() => epubChapters(new Uint8Array(40))).toThrow());
});

describe('several sounds as one (decision 665)', () => {
  it('after each other, together, and under all', () => {
    const r = layout([{ seconds: 20, place: 'under' }, { seconds: 2, place: 'after' }, { seconds: 1, place: 'with', gap: 0.5 }, { seconds: 3, place: 'after', gap: 1 }]);
    expect(r.seconds).toBe(6);
    expect(r.at).toEqual([{ start: 0, stop: 6 }, { start: 0, stop: 2 }, { start: 0.5, stop: 1.5 }, { start: 3, stop: 6 }]);
    expect(layout([{ seconds: 2, place: 'after', gap: -5 }]).at[0].start).toBe(0);
    expect(layout([{ seconds: 9, place: 'under' }]).seconds).toBe(9);
    expect(layout([]).seconds).toBe(0);
  });
  it('too loud for a file: all of it quieter, not cut off', () => {
    const b = wavOfMix([Float32Array.of(2, 1, 0), Float32Array.of(-2, 0, 0)], 44100);
    const v = new DataView(b.buffer);
    expect([44, 46, 48, 50].map((i) => v.getInt16(i, true))).toEqual([32767, -32767, 16384, 0]);
    expect([v.getUint16(22, true), v.getUint32(24, true), b.length]).toEqual([2, 44100, 56]);
  });
});
