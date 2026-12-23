import { describe, expect, it } from 'vitest';
import { AMBIENT, ambientLoop, sceneSound } from '../../src/ambient.js';

// decision 613: background sounds made out of noise
describe('which sound a scene asks for', () => {
  it('by what is heard there', () => {
    expect(sceneSound('Rain drums on the roof. The fireplace is cold, the rain does not let up.')).toBe('rain');
    expect(sceneSound('Location: the beach\nTime: evening')).toBe('sea');
    expect(sceneSound('*She sits by the campfire and warms her hands.*')).toBe('fire');
    expect(sceneSound('A cold wind blows over the pass.')).toBe('wind');
    expect(sceneSound('*Crickets sing under the moonlight.*')).toBe('night');
  });
  it('not by words that only look like it', () => {
    for (const t of ['*She waves at you.*', '"Fire him!" he shouts and fires his gun.', '"Goodnight. I slept badly last night."', '*He trains hard.*', 'The rain has stopped.', 'There is no wind today.', '', null]) expect(sceneSound(t), String(t)).toBe(null);
  });
});

describe('the loops', () => {
  for (const [kind] of AMBIENT)
    it(`${kind}: sound all along, quiet, no jump where it starts again`, () => {
      const rate = 22050;
      const a = ambientLoop(kind, rate, 8);
      expect(a).toHaveLength(rate * 8);
      let sum = 0;
      let peak = 0;
      let step = 0;
      for (let i = 0; i < a.length; i++) {
        sum += a[i] * a[i];
        peak = Math.max(peak, Math.abs(a[i]));
        if (i) step = Math.max(step, Math.abs(a[i] - a[i - 1]));
      }
      expect(a.every(Number.isFinite)).toBe(true);
      const rms = Math.sqrt(sum / a.length);
      expect(rms).toBeGreaterThan(0.05);
      expect(rms).toBeLessThan(0.16);
      expect(peak).toBeLessThan(0.9);
      expect(Math.abs(a[0] - a.at(-1))).toBeLessThanOrEqual(step);
      expect([...ambientLoop(kind, rate, 1).slice(0, 50)]).toEqual([...ambientLoop(kind, rate, 1).slice(0, 50)]);
    });
});
