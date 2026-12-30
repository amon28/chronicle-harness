import { describe, expect, it } from 'vitest';
import { captionFigures, captionMessages, captionModel, captionModels, captionPace, captionRecord, captionState, captionText, cleanCaption, nextCaption, quickEffort, sameTongue, translationFigures } from '../../src/captions.js';
import { ASR_MODELS } from '../../src/asr.js';

describe('live captions (decision 651)', () => {
  it('offers the models that can be kept loaded, and picks the fastest', () => {
    const can = captionModels(ASR_MODELS);
    expect(can.every((m) => m.runtime === 'llama')).toBe(true);
    expect(can.some((m) => m.id === 'asr-ja-1.7b')).toBe(true);
    const have = can.filter((m) => /^asr-qwen3/.test(m.id));
    expect(captionModel(have, '').id).toBe('asr-qwen3-0.6b');
    expect(captionModel(have, 'asr-qwen3-1.7b').id).toBe('asr-qwen3-1.7b');
    expect(captionModel([], 'x')).toBe(null);
    // one tuned for a language is smaller, and wrong for every other (decision 653)
    const all = can.filter((m) => /^asr-(qwen3|ja)/.test(m.id));
    expect(captionModel(all, '').id).toBe('asr-qwen3-0.6b');
    expect(captionModel(all, '', 'Korean').id).toBe('asr-qwen3-0.6b');
    expect(captionModel(all, '', 'Japanese').id).toBe('asr-ja-anime-0.6b');
    expect(captionModel(all, 'asr-qwen3-1.7b', 'Japanese').id).toBe('asr-qwen3-1.7b');
  });
  it('says what is going on', () => {
    expect(captionState({ supported: false })).toContain('Android 10');
    expect(captionState({ phase: 'on', count: 0 })).toContain('Listening');
    expect(captionState({ phase: 'on', count: 4, blocked: true })).toContain('does not get through');
    expect(captionState({ phase: 'off', ended: 'Android ended it' })).toBe('Ended: Android ended it.');
    expect(captionState({ phase: 'off', ended: '' })).toBe('');
  });
  it('gives the figures of a test', () => {
    expect(captionFigures({ heard: 0.4 })).toBe('');
    expect(captionFigures({ heard: 12, sound: 0 })).toBe('Listened for 12 s · no sound in it');
    const s = { heard: 95, sound: 80, wrote: 60, workMs: 20000, behind: 2.34, skipped: 1 };
    expect(captionPace(s)).toBe(3);
    expect(captionPace({ wrote: 2, workMs: 100 })).toBe(0);
    expect(captionFigures(s)).toBe('Listened for 1 min 35 s · sound in 1 min 20 s of it · written 3.0× as fast as it plays · 2.3 s behind · 1 piece left out: the phone did not keep up');
  });
  it('makes a transcript of a run, when its text is kept (decision 654)', () => {
    const lines = [{ n: 1, start: 4, end: 6, language: 'Japanese', text: '雨だ' }, { n: 0, start: 1, end: 3.5, language: 'Japanese', text: '駅に着いた' }, { n: 2, start: 7, end: 8, language: '', text: ' ' }];
    const tr = new Map([[1, { of: '雨だ', out: 'It rains.' }]]);
    const r = captionRecord({ began: 1700000000000, heard: 12, lines, tr, to: 'English', trModel: 'm' });
    expect(r).toMatchObject({ id: 'cap-1700000000000', seconds: 12, language: 'Japanese', done: true });
    expect(r.name).toMatch(/^Live captions, /);
    expect(r.pieces.map((p) => p.text)).toEqual(['駅に着いた', '雨だ']);
    expect(r.translation).toMatchObject({ to: 'English', model: 'm', text: 'It rains.', pieces: [{ start: 4, end: 6, text: 'It rains.' }] });
    expect(captionRecord({ began: 1, lines, tr }).translation).toBe(undefined); // not translated now
    expect(captionRecord({ began: 1, lines: [] })).toBe(null);
  });
  it('keeps what was translated before the language was switched off or changed', () => {
    const lines = ['eins', 'zwei', 'drei', 'vier'].map((text, n) => ({ n, start: n, end: n + 1, language: 'German', text }));
    const older = new Map([[1, { out: 'deux', to: 'French', model: 'f' }], [0, { out: 'one', to: 'English', model: 'e' }], [2, { out: 'three', to: 'English', model: 'e' }], [3, { out: '?', to: '' }]]);
    const record = (o) => captionRecord({ began: 1, lines, older, ...o }).translation;
    // switched off: all of it, named after the last language
    expect(record({})).toMatchObject({ to: 'English', model: 'e', text: 'one\n\ndeux\n\nthree' });
    // changed: the new one stands before the old, and gives the name once it has a line
    expect(record({ to: 'Spanish', trModel: 's' })).toMatchObject({ to: 'English', model: 'e' });
    const t = record({ to: 'Spanish', trModel: 's', tr: new Map([[2, { of: 'drei', out: 'tres' }], [3, { of: 'vier', out: 'cuatro' }]]) });
    expect(t).toMatchObject({ to: 'Spanish', model: 's' });
    expect(t.pieces.map((p) => p.text)).toEqual(['one', 'deux', 'tres', 'cuatro']);
    expect(t.pieces.map((p) => p.start)).toEqual([0, 1, 2, 3]);
    expect(captionRecord({ began: 1, lines, older: new Map([[0, { out: 'x', to: '' }]]) }).translation).toBe(undefined);
  });
  it('copies the lines', () => expect(captionText([{ text: ' a ' }, { text: '' }, { text: 'b' }])).toBe('a\nb'));
});

describe('their translation (decision 652)', () => {
  const lines = ['one', 'two', 'three', 'four', 'five'].map((text, n) => ({ n, text }));
  it('takes the oldest of the newest three that has none', () => {
    const tr = new Map();
    expect(nextCaption(lines, tr, new Map()).n).toBe(2);
    expect(nextCaption(lines, tr, new Map([[2, 1]])).n).toBe(3);
    for (const n of [2, 3, 4]) tr.set(n, { of: lines[n].text, out: 'x' });
    expect(nextCaption(lines, tr, new Map())).toBe(null);
    // the last line grew: once more
    expect(nextCaption([...lines.slice(0, 4), { n: 4, text: 'five and six' }], tr, new Map()).n).toBe(4);
    expect(nextCaption([], tr, new Map())).toBe(null);
  });
  it('knows what is in that language already', () => {
    expect(sameTongue('English', 'English')).toBe(true);
    expect(sameTongue('Chinese', 'Chinese (Simplified)')).toBe(true);
    expect(sameTongue('Chinese', 'Chinese (Traditional)')).toBe(false);
    expect(sameTongue('', 'English')).toBe(false);
  });
  it('asks for the words only, with the lines before', () => {
    const [s, u] = captionMessages('そうですね', 'Japanese', 'English', [{ text: '雨だ', out: 'It rains.' }]);
    expect(s.content).toContain('spoken in Japanese');
    expect(s.content).toContain('雨だ\n→ It rains.');
    expect(u.content).toBe('そうですね');
    expect(captionMessages('x', '', 'English')[0].content).not.toContain('spoken in');
    expect(cleanCaption('→ "Yes,\n that is so."', 'そうですね')).toBe('Yes, that is so.');
  });
  it('thinks as little as the model lets it', () => {
    expect(quickEffort(['off', 'low', 'high'])).toBe('off');
    expect(quickEffort(['low', 'medium'])).toBe('low');
    expect(quickEffort(['high', 'max'])).toBe(undefined);
    expect(quickEffort([])).toBe(undefined);
  });
  it('says how long it takes and what came too late, and copies both languages', () => {
    const tr = new Map([[0, { of: 'one', out: 'uno' }], [1, { of: 'two', out: 'two' }]]);
    expect(translationFigures([800, 1000], lines, tr)).toBe('translated in 0.9 s');
    tr.delete(1);
    expect(translationFigures([], lines, tr)).toBe('1 line not translated in time');
    expect(captionText(lines.slice(0, 2), tr)).toBe('one\n→ uno\ntwo');
  });
});
