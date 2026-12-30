import { describe, expect, it } from 'vitest';
import { joinParts, lineName, plainScript, readScript } from '../../src/voicestudio.js';
import { neuParts, setNeuLifts, setNeuTunes } from '../../src/neutts.js';
import { inlineLifts } from '../../src/neulift.js';

const short = (t) => readScript(t).parts.map((p) => [p.text, p.way, p.pause]);

describe('the text of the Voice Studio (decision 664)', () => {
  it('a mark holds until the next one', () => {
    expect(short('Hello. [sad] He left. And she too. [normal] Well.')).toEqual([['Hello.', '', 0], ['He left. And she too.', 'sad', 0], ['Well.', '', 0]]);
    expect(short('[Whispers] Come here. [/whispers] Now.')).toEqual([['Come here.', 'soft', 0], ['Now.', '', 0]]);
    expect(short('')).toEqual([]);
    expect(short('[sad]')).toEqual([]);
  });
  it('pauses, in the ways people write them', () => {
    expect(short('One. [pause 2] Two. [pause 1.5s] Three. [pause] Four. [long pause] Five.').map((p) => p[2])).toEqual([2000, 1500, 700, 1500, 0]);
    expect(short('One. <break time="1.2s" /> Two. <break time="300ms"/> Three.').map((p) => p[2])).toEqual([1200, 300, 0]);
    expect(short('One. [pause 99] Two.')[0][2]).toBe(10000);
    expect(short('One.\n\nTwo.')).toEqual([['One.', '', 450], ['Two.', '', 0]]);
    expect(short('[pause 3] One.')).toEqual([['One.', '', 0]]);
  });
  it('slow and fast stay with the feeling', () => {
    const { parts } = readScript('[sad] [slow] Bye. [fast] Go! [normal] Fine.');
    expect(parts.map((p) => [p.way, p.pace])).toEqual([['sad', 0.82], ['sad', 1.2], ['', 1]]);
  });
  it('sounds it cannot make are left out and told; other brackets are words', () => {
    const r = readScript('Oh [laughs] you! See [1] and [Table 3] and [the red one].');
    expect(r.cannot).toEqual(['[laughs]']);
    expect(r.parts.map((p) => p.text)).toEqual(['Oh', 'you! See [1] and [Table 3] and [the red one].']);
  });
  it('the words alone, and a name for the file', () => {
    expect(plainScript('[happy] Broad dayli^ght! [pause 2]\n\nx^2')).toBe('Broad daylight! x^2');
    expect(lineName('Alex', '[happy] What? A: “yes/no”.')).toBe('Alex - What A “yes no”.wav');
  });
  it('sounds are joined with their pauses and their loudness', () => {
    const out = new Int16Array(joinParts([{ pcm: Int16Array.of(100, 200), gain: 0.5, pause: 2000 }, { pcm: Int16Array.of(7), gain: 1, pause: 900 }], 1).buffer);
    expect([...out]).toEqual([50, 100, 0, 0, 7]);
  });
});

describe('what the engine is told', () => {
  it('a mark changes how a part is said, more with more strength', () => {
    const of = (t, o) => neuParts(readScript(t).parts, 'oscar', o);
    const [a] = of('[sad] The bus came at nine.');
    expect(a.piece).toMatchObject({ voice: 'oscar', pace: 0.9, pauses: 1.25, takes: 1, detail: 1 });
    expect(of('[sad] The bus came at nine.', { strong: 2 })[0].piece.pace).toBeCloseTo(0.81, 2);
    expect(of('[soft] Come here. [normal] Go.').map((p) => p.gain)).toEqual([0.75, 1]);
    expect(of('[sad] [slow] Bye now.')[0].piece.pace).toBeCloseTo(0.738, 2);
    expect(of('Hi there.', { best: true })[0].piece).toMatchObject({ takes: 4, detail: 2 });
  });
  it('without a mark the words tell, as when read aloud', () => {
    const out = neuParts(readScript('The bus came at nine, and I took it. I cannot believe you really did it!').parts, 'oscar');
    expect(out.map((p) => p.piece.live)).toEqual([1, 1.3]);
  });
  it('the pause stands after the last piece of its part', () => {
    const long = 'This is a sentence that is said here for a while. '.repeat(14);
    const out = neuParts(readScript(`${long}[pause 2] End.`).parts, 'oscar');
    expect(out.length).toBeGreaterThan(2);
    expect(out.map((p) => p.pause)).toEqual([...Array(out.length - 2).fill(0), 2000, 0]);
  });
  it('a ^ in the text raises that one word, once, over what is written down', () => {
    expect(inlineLifts('In dayli^ght, 2^3')).toEqual({ text: 'In daylight, 2^3', own: [{ i: 1, at: expect.any(Number), wide: expect.any(Number) }] });
    const [p] = neuParts(readScript('Broad dayli^ght and daylight.').parts, 'oscar');
    expect(p.piece.text).toBe('Broad daylight and daylight.');
    expect(p.piece.lifts).toEqual([{ word: 'daylight', nth: 0, of: 2, near: expect.any(Number), at: expect.any(Number), wide: expect.any(Number), up: 4 }]);
    setNeuLifts(() => ({ oscar: { marks: 'day^light', up: 6 } }));
    setNeuTunes(() => ({ oscar: { live: 1.2 } }));
    const [q] = neuParts(readScript('Broad dayli^ght and daylight.').parts, 'oscar');
    expect(q.piece.live).toBe(1.2);
    expect(q.piece.lifts.map((l) => [l.nth, l.up])).toEqual([[0, 6], [1, 6]]);
    expect(q.piece.lifts[0].at).not.toBe(q.piece.lifts[1].at);
    setNeuLifts(() => null);
    setNeuTunes(() => null);
  });
});
