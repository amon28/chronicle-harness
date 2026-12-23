import { describe, expect, it } from 'vitest';
import { turnEnd } from '../../src/turnend.js';

const run = (steps, opts = {}) => {
  let t = 0;
  const e = turnEnd({ now: () => t, ...opts });
  for (const [at, what, x] of steps) {
    while (t < at) {
      t += 100;
      if (e.over()) return t;
    }
    e[what](x);
  }
  for (; t < 200000; t += 100) if (e.over()) return t;
  return Infinity;
};
const noise = (from, to, x) => Array.from({ length: (to - from) / 100 }, (_, i) => [from + i * 100, 'level', x]);
const mix = (...l) => l.flat().sort((a, b) => a[0] - b[0]);

describe('when someone is done talking (decision 587)', () => {
  it('ends when the words pause, though the noise goes on', () => {
    const t = run(mix(noise(0, 30000, 0.6), [[1000, 'words', 'turn'], [1500, 'words', 'turn on'], [2000, 'words', 'turn on the light']]));
    expect(t).toBeGreaterThanOrEqual(3800);
    expect(t).toBeLessThan(4100);
  });
  it('a breath in the middle does not end it; a longer pause can be asked for', () => {
    const said = [[1000, 'words', 'I think'], [2500, 'words', 'I think that'], [4000, 'words', 'I think that works']];
    expect(run(said)).toBeGreaterThan(5700);
    expect(run([[1000, 'words', 'well'], [3500, 'words', 'well yes']], { pause: 3000 })).toBeGreaterThan(6400);
  });
  it('a TV further away that keeps talking does not hold it', () => {
    const tv = Array.from({ length: 100 }, (_, i) => [3000 + i * 500, 'words', 'what is the weather ' + 'and '.repeat(i)]);
    const t = run(mix(noise(500, 2500, 0.8), noise(2500, 60000, 0.25), [[1000, 'words', 'what is'], [2000, 'words', 'what is the weather']], tv));
    expect(t).toBeLessThan(5600);
  });
  it('only noise ends as silence', () => expect(run(noise(0, 60000, 0.7))).toBeLessThan(15300));
});
