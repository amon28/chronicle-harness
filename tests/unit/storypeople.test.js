import { describe, expect, it } from 'vitest';
import { lastMention, mentionMatcher, nameForms } from '../../src/storypeople.js';

describe('names in a roleplay (decision 523)', () => {
  const m = mentionMatcher([
    { key: 'p:card', names: ['Mari & Midori'] },
    { key: 'c:midori', names: nameForms('Midori Aoyama') },
    { key: 'c:mari', names: nameForms('Mari') },
    { key: 'l:tower', names: ['the black tower', '/tow.r/i', 'x'] },
    { key: 'c:dup', names: ['Mari'] }, // a name shared: the first one keeps it
  ]);
  it('finds full names, first names, any case, whole words only; the longest wins', () => {
    const hits = m.find('Midori Aoyama waved. midori laughed; Marianne and Mari ran to The Black Tower.');
    expect(hits.map((h) => [h.text, h.key])).toEqual([
      ['Midori Aoyama', 'c:midori'],
      ['midori', 'c:midori'],
      ['Mari', 'c:mari'],
      ['The Black Tower', 'l:tower'],
    ]);
  });
  it('the card name as a whole is found too', () => {
    expect(m.find('Mari & Midori are late.').map((h) => h.key)).toEqual(['p:card']);
  });
  it('no names: nothing', () => {
    expect(mentionMatcher([]).find('Mari')).toEqual([]);
    expect(nameForms('Al')).toEqual(['Al']);
    expect(nameForms('Ren Ito')).toEqual(['Ren Ito', 'Ren']);
    expect(nameForms('Jo Smith')).toEqual(['Jo Smith']);
  });
  it('when a name last came up', () => {
    const msgs = [{ content: 'Ren is here' }, { content: 'nothing' }, { content: 'still nothing' }];
    expect(lastMention(msgs, ['Ren'])).toBe(2);
    expect(lastMention(msgs, ['Mari'])).toBe(-1);
  });
});
