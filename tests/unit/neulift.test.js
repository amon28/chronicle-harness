import { describe, expect, it } from 'vitest';
import { cleanLift, liftCount, liftSample, liftsIn, readLifts, syllable } from '../../src/neulift.js';
import { sentences } from '../../src/neuact.js';

describe('words that go up (decision 661)', () => {
  const at = (marked) => syllable(marked.replace('^', ''), marked.indexOf('^'));
  it('finds the syllable the mark stands after', () => {
    const li = at('dayli^ght');
    expect(li.at).toBeGreaterThan(0.6);
    expect(li.at).toBeLessThan(0.85);
    expect(at('daylight^')).toEqual(li); // after the whole syllable, too
    expect(at('da^ylight').at).toBeLessThan(0.4);
    expect(at('^daylight').at).toBeLessThan(0.4);
    // y: a vowel, and not one before a vowel
    expect(at('happy^').at).toBeGreaterThan(0.75);
    expect(at('beyo^nd').at).toBeGreaterThan(0.5);
    // the e nobody hears
    expect(at('alone^').at).toBeGreaterThan(0.5);
    expect(at('alone^').at).toBeLessThan(0.8);
    expect(at('the^').at).toBeGreaterThan(0.5);
    expect(at('größe^r').at).toBeGreaterThan(0.6);
    expect(at('오늘^')).toEqual({ at: 0.75, wide: 0.5 });
    expect(at('hm^m')).toEqual({ at: -1, wide: 1 });
    for (const w of ['strength^s', 'a^', 'I^', 'queue^', 'rhythm^', "don^'t", 'été^', '7^']) {
      const r = at(w);
      expect(r.at === -1 || (r.at > 0 && r.at < 1), w).toBe(true);
      expect(r.wide > 0 && r.wide <= 1, w).toBe(true);
    }
  });
  it('reads what was written down', () => {
    expect(readLifts('dayli^ght\n\n broad dayli^ght \nnope;\n  ^ ')).toEqual([
      { words: ['daylight'], lifts: [{ i: 0, ...at('dayli^ght') }] },
      { words: ['broad', 'daylight'], lifts: [{ i: 1, ...at('dayli^ght') }] },
      { words: ['nope'], lifts: [{ i: 0, at: -1, wide: 1 }] },
    ]);
    expect(readLifts('u^nbelie^vable')[0].lifts).toHaveLength(2);
    expect(cleanLift({ marks: '  ', up: 4, last: 'yes' })).toEqual({});
    expect(cleanLift({ marks: 'a^', up: 99, last: true })).toEqual({ marks: 'a^', up: 9, last: true });
    expect(liftSample('dayli^ght\nbroad dayli^ght!\nno^')).toBe('daylight. broad daylight! no.');
  });
  it('finds the words in a text', () => {
    const li = at('dayli^ght');
    const text = 'Daylight! In broad daylight, they said. Broad-daylight robbery, by daylights.';
    expect(liftsIn(text, { marks: 'dayli^ght' })).toEqual([0, 1, 2].map((nth) => ({ word: 'daylight', nth, of: 3, near: expect.any(Number), ...li, up: 4 })));
    // a phrase only as that phrase, and a word marked twice is raised once
    expect(liftsIn(text, { marks: 'broad dayli^ght', up: 6 }).map((l) => [l.nth, l.up])).toEqual([[1, 6], [2, 6]]);
    expect(liftsIn(text, { marks: 'broad dayli^ght\ndayli^ght' })).toHaveLength(3);
    expect(liftsIn('Don’t.', { marks: "do^n't" })[0].word).toBe('dont');
    expect(liftsIn(text, { up: 9 })).toEqual([]);
    expect(liftsIn(text, null)).toEqual([]);
  });
  it('the last word that means something, of each sentence', () => {
    const last = (text, lang, marks) => liftsIn(text, { last: true, marks }, lang).map((l) => `${l.word}${l.nth}`);
    expect(last('I walked home with him. The home was cold! Is it? "Go home."')).toEqual(['home0', 'cold0', 'it0', 'home2']);
    expect(last('Ich war es nicht gewesen, du.', 'de')).toEqual(['gewesen0']);
    expect(last('我来了。', 'zh')).toEqual([]);
    expect(liftsIn('In broad daylight.', { last: true, marks: 'dayli^ght' })).toHaveLength(1); // not twice
    expect(last('… 😀')).toEqual([]);
  });

  // decision 662: what the audit found
  it('a comma: a list when each has its ^, else one phrase', () => {
    expect(liftsIn('As well as this.', { marks: 'well, he^llo' })).toEqual([]);
    expect(liftsIn('Well, hello!', { marks: 'well, he^llo' }).map((l) => l.word)).toEqual(['hello']);
    expect(liftsIn('Hello daylight', { marks: 'dayli^ght, he^llo' })).toHaveLength(2);
    expect(liftSample(Array.from({ length: 10 }, (_, i) => `w${i}^`).join('\n'))).toBe('w2. w3. w4. w5. w6. w7. w8. w9.');
    expect(liftCount('a^\n\n^\nb^, c^\nd, e^')).toBe(4);
  });
  it('the ^ of other keyboards', () => {
    for (const m of ['dayliˆght', 'dayli＾ght', 'dayli\u0302ght', 'daylîght']) expect(liftsIn('daylight', { marks: m }), m).toEqual(liftsIn('daylight', { marks: 'dayli^ght' }));
    expect(liftsIn('la forêt', { marks: 'forêt^' }, 'fr')[0]).toMatchObject({ word: 'forêt' }); // a letter of its own there
    expect(liftsIn('größer', { marks: 'grö^ßer' }, 'de')[0]).toMatchObject({ word: 'größer' });
  });
  it('the e that is not heard', () => {
    for (const w of ['people^', 'little^', 'table^', 'apple^', 'wanted^', 'hundred^', 'houses^']) expect(at(w).at, w).toBeGreaterThan(0.7);
    for (const [w, same] of [['sometimes^', 'someti^mes'], ['walked^', 'wa^lked'], ['loved^', 'lo^ved'], ['clothes^', 'clo^thes'], ['whole^', 'who^le']]) expect(at(w).at, w).toBe(at(same).at);
    expect(syllable('heute', 5, 'de').at).toBeGreaterThan(0.75);
    expect(syllable('madre', 5, 'es').at).toBeGreaterThan(0.75);
    expect(syllable('porte', 5, 'fr').at).toBeLessThan(0.6);
    // two vowels, two syllables
    expect(at('go^ing').at).toBeLessThan(at('goi^ng').at);
    expect(at('ide^a').at).toBeLessThan(at('idea^').at);
  });
  it("a word with 's or an article joined to it", () => {
    const [s] = liftsIn('In the daylight’s end', { marks: 'dayli^ght' });
    expect(s).toMatchObject({ word: 'daylights', nth: 0 });
    expect(s.at).toBeLessThan(at('dayli^ght').at);
    const [a] = liftsIn("C'est l'amour.", { marks: 'amou^r' }, 'fr');
    expect(a.word).toBe('lamour');
    expect(a.at).toBeGreaterThan(syllable('amour', 4, 'fr').at);
    expect(liftsIn("don't", { marks: 'do^n' })).toEqual([]);
    expect(liftsIn("Take it, it's for you.", { last: true })[0].word).toBe('take');
  });
  it('says where in the text it is, for what is said in more words than it is written', () => {
    const [l] = liftsIn('It costs $5, that is five dollars.', { marks: 'dol^lars' });
    expect(l).toMatchObject({ word: 'dollars', nth: 0, of: 1 });
    expect(l.near).toBeCloseTo(0.86, 1);
    expect(liftsIn('See you on 3 May 2026.', { last: true })).toMatchObject([{ word: '2026', of: 1, at: -1 }]);
  });
  it('no sentence ends after Mr. or p.m.', () => {
    expect(sentences('Mr. Smith arrived at 5 p.m. on Monday. J. Doe left. It is I. Then? Dr. No! Plan e.g. this.')).toEqual(['Mr. Smith arrived at 5 p.m. on Monday. ', 'J. Doe left. ', 'It is I. ', 'Then? ', 'Dr. No! ', 'Plan e.g. this.']);
    expect(liftsIn('Mr. Smith arrived at 5 p.m. on Monday.', { last: true }).map((l) => l.word)).toEqual(['monday']);
    expect(sentences('He left at 5 p.m. She stayed.\nMr.\nX')).toEqual(['He left at 5 p.m. ', 'She stayed.\n', 'Mr.\n', 'X']);
  });
});
