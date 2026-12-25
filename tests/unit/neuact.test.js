import { describe, expect, it } from 'vitest';
import { delivery, MANNERS } from '../../src/neuact.js';

const ways = (t, o) => delivery(t, o).map((p) => [p.text, p.manner]);

describe('acting out the words (decision 658)', () => {
  it('a plain text stays one stretch, as it was', () => {
    const t = 'Hello there. The bus came at nine, and I took it to town.\n\nIt was a long ride for me.';
    expect(delivery(t)).toEqual([{ text: t, manner: 'calm', how: {} }]);
    expect(delivery('Version 3.5 is out now. It is 2.4 GB.')).toHaveLength(1);
    expect(delivery('')).toEqual([]);
    expect(delivery(' \n ')).toEqual([]);
  });
  it('an exclamation, a question and a sentence that trails off are said another way', () => {
    const [a, b, c, d] = delivery('I cannot believe you really did it! The bus came at nine and I took it to town. Will you come with me to the station tonight? I waited for you the whole night…');
    expect(a).toMatchObject({ text: 'I cannot believe you really did it!', manner: 'lively' });
    expect(a.how.live).toBeGreaterThan(1);
    expect(b).toMatchObject({ manner: 'calm', how: {} });
    expect(c.text).toBe('Will you come with me to the station tonight?');
    expect(c.how.live).toBeGreaterThan(1);
    expect(d.how.pace).toBeLessThan(1);
    expect(d.how.pauses).toBeGreaterThan(1);
  });
  it('nothing is lost, and a few words are no stretch of their own', () => {
    const t = 'Oh! No? Well… “Stop it!” she said. Then the door closed behind her, and it was quiet again.';
    const p = delivery(t);
    expect(p.map((x) => x.text).join(' ')).toBe(t);
    expect(p.map((x) => x.manner)).toEqual(['lively', 'calm']);
    expect(delivery('Well… The bus came at nine, and I took it to town.')).toEqual([{ text: 'Well… The bus came at nine, and I took it to town.', manner: 'calm', how: {} }]); // the longer one leads
  });
  it('the mood of the reply holds where a sentence does not say otherwise', () => {
    expect(ways('Goodbye then. Take care of the house for me.', { mood: 'sad' })).toEqual([['Goodbye then. Take care of the house for me.', 'sad']]);
    expect(ways('Get out of my house right now!', { mood: 'angry' })[0][1]).toBe('angry');
    expect(ways('Goodbye then. Take care of the house for me.')[0][1]).toBe('calm');
  });
  it('the … the app puts between bits of dialogue is nobody trailing off', () => {
    expect(delivery('The bus came at nine, I took it. … It was a long ride for all of us.')).toHaveLength(1);
    expect(delivery('The bus came at nine, I took it. … It was a long ride for all of us.')[0].how).toEqual({});
    expect(ways('I cannot believe you did it! … The bus came at nine and I took it.')[0][1]).toBe('lively');
  });
  it('Chinese is read by its own signs', () => {
    const p = delivery('我真的不敢相信你居然做到了！公共汽车九点钟到了，我坐车去了城里。');
    expect(p.map((x) => x.manner)).toEqual(['lively', 'calm']);
  });
  it('only manners a voice can be recorded in, and factors that stay small', () => {
    for (const mood of ['happy', 'surprised', 'angry', 'sad', 'scared', 'embarrassed', 'thinking', 'smug', '']) {
      for (const p of delivery('The bus came at nine, and I took it.', { mood })) {
        if (p.manner) expect(MANNERS.map(([id]) => id)).toContain(p.manner);
        for (const f of Object.values(p.how)) expect(f > 0.7 && f < 1.5).toBe(true);
      }
    }
  });
});
