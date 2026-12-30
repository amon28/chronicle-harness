import { describe, expect, it } from 'vitest';
import { lookGender, speakersOf, usesQuotes, voicedParts } from '../../src/speakers.js';
import { speechText } from '../../src/speech.js';
import { cleanVoice } from '../../src/voicetag.js';
import { cleanCast } from '../../src/rppics.js';

const people = [
  { key: 'mira', names: ['Mira Vale', 'Mira'], g: 'f' },
  { key: 'tom', names: ['Tom'], g: 'm' },
  { key: 'ash', names: ['Sasen Ashby', 'Sasen', 'Captain Ashby', 'the captain'] },
];
const who = (md, o = {}) => speakersOf(md, { people, self: 'mira', ...o }).filter((p) => /[“"「]/.test(p.text) && p.who).map((p) => p.who);
const voice = (k) => ({ voice: k || 'narrator', engine: null });
const read = (md, o = {}, s = {}) => voicedParts(speakersOf(md, { people, self: 'mira', ...s }), voice, o).parts.map((p) => `${p.voice}: ${p.text}`);

describe('who says what (decision 613)', () => {
  it('a name beside the quote, before it, after it and turned around', () => {
    expect(who('"Come in," Tom says. "It is cold."')).toEqual(['tom', 'tom']);
    expect(who('Tom opens the door. "Come in."')).toEqual(['tom']);
    expect(who('"Halt!" shouted the captain.')).toEqual(['ash']);
    expect(who('"Hola", dijo Tom en voz baja.')).toEqual(['tom']);
    expect(who('“Late again,” Captain Ashby growled.')).toEqual(['ash']);
    expect(who('Tom: "I will go."')).toEqual(['tom']);
  });
  it('someone who is only looked at or spoken to does not speak', () => {
    expect(who('She looks at Tom. "Are you coming?"')).toEqual(['mira']);
    expect(who('"Tom, wait!"')).toEqual(['mira']);
    expect(who('"Hi," she says to Tom.')).toEqual(['mira']);
  });
  it('she and he: by the look, the newest one; a new paragraph without a name is the character’s own', () => {
    expect(who('Tom waves.\n\n"Over here," he calls.')).toEqual(['tom']);
    expect(who('Mira sits. Tom waves.\n\n"Do not mind him," she says.')).toEqual(['mira']);
    expect(who('"Yes."\n\n"No."')).toEqual(['mira', 'mira']);
    expect(who('Tom clears his throat:\n\n"Listen."')).toEqual(['tom']);
  });
  it('two in one paragraph', () => expect(who('"Ready?" Mira asks. "Never," Tom says.')).toEqual(['mira', 'tom']));
  it('a word in quotes in the narration is nobody’s', () => {
    expect(who('The so-called "captain" laughed at them.')).toEqual([]);
    expect(who('She calls it a "gift" and turns away.')).toEqual([]);
  });
  it('no quotes: the plain words are the character’s, the *actions* the narrator’s – unless the chat does quote', () => {
    expect(read('*She smiles.* Hello there!')).toEqual(['narrator: She smiles.', 'mira: Hello there!']);
    expect(read('She smiles and leaves.', {}, { quotes: true })).toEqual(['narrator: She smiles and leaves.']);
    expect(read('**Tom:** Hello.\n\n**Mira:** Hi.')).toEqual(['narrator: Tom:', 'tom: Hello.', 'narrator: Mira:', 'mira: Hi.']);
    expect([usesQuotes('He said "hello there".'), usesQuotes('*waves* Hi')]).toEqual([true, false]);
  });
  it('quotes inside an *action*, and Japanese ones', () => {
    expect(read('*Tom grins. "Got you!"* She sighs.')).toEqual(['narrator: Tom grins.', 'tom: Got you!', 'narrator: She sighs.']);
    expect(read('ミラは笑った。「こんにちは。」')).toEqual(['narrator: ミラは笑った。', 'mira: こんにちは。']);
  });
  it('»…«, as in German books: what is said, not the words between two quotes (decision 722)', () => {
    expect(read('»Hallo«, sagte Tom. »Komm mit!«')).toEqual(['tom: Hallo', 'narrator: , sagte Tom.', 'tom: Komm mit!']);
    expect([usesQuotes('Er sagte: »Hallo.«'), usesQuotes('« Oui », dit-il.')]).toEqual([true, true]);
  });
});

describe('the pieces to read', () => {
  const md = 'Tom opens the door. "Come in," he says. "Sit."\n\n"Thanks!" Mira smiles.';
  it('in order, each in its voice; the quotation marks are not read', () => {
    expect(read(md)).toEqual(['narrator: Tom opens the door.', 'tom: Come in,', 'narrator: he says.', 'tom: Sit.', 'mira: Thanks!', 'narrator: Mira smiles.']);
    expect(read(md, { dialogueOnly: true })).toEqual(['tom: Come in, Sit.', 'mira: Thanks!']);
    expect(read('*She waves.* "Hi!"', { skipActions: true })).toEqual(['mira: Hi!']);
  });
  it('is never more characters than one voice reading it all, and one voice is one piece', () => {
    const n = (t) => t.replace(/\s/g, '').length;
    for (const t of [md, '"A." "B." "C."', '*x* "…" *y* "Hi"']) {
      const total = voicedParts(speakersOf(t, { people, self: 'mira' }), voice).parts.reduce((k, p) => k + p.text.length, 0);
      expect(total).toBeLessThanOrEqual(speechText(t).length);
      expect(n(t)).toBeGreaterThan(0);
    }
    expect(voicedParts(speakersOf(md, { people, self: 'mira' }), () => ({ voice: 'one', engine: null })).parts).toHaveLength(1);
  });
  it('goes on where it was while the reply is still written', () => {
    const a = md.slice(0, md.indexOf('"Sit."'));
    const first = voicedParts(speakersOf(a, { people, self: 'mira' }), voice);
    const next = voicedParts(speakersOf(md, { people, self: 'mira' }), voice, { skip: first.chars });
    expect([...first.parts, ...next.parts].map((p) => p.text)).toEqual(['Tom opens the door.', 'Come in,', 'he says.', 'Sit.', 'Thanks!', 'Mira smiles.']);
  });
});

it('a voice and a look are read safely', () => {
  expect(cleanVoice({ name: 'x', engine: '', label: 'L', other: 1 })).toEqual({ name: 'x', label: 'L' });
  expect([cleanVoice({}), cleanVoice('x'), cleanVoice(null)]).toEqual([undefined, undefined, undefined]);
  // a cast member keeps theirs through every save of the card
  expect(cleanCast([{ name: 'Ren', voice: { name: 'v1', engine: 'e', x: 1 } }, { name: 'Bo', voice: {} }])).toEqual([{ name: 'Ren', voice: { name: 'v1', engine: 'e' } }, { name: 'Bo' }]);
  expect([lookGender('1girl, red hair'), lookGender('1boy'), lookGender('1girl, 1boy'), lookGender('a robot')]).toEqual(['f', 'm', '', '']);
});
