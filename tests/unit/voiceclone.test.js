import { describe, expect, it } from 'vitest';
import { CLONE_LANGS, firstSound, fromBase64, liveliest, LONGEST, partOf, pitchOf, quietNear, RATE, toBase64, warningsOf, wavOf } from '../../src/voiceclone.js';
import { MANNERS } from '../../src/neuact.js';
import { NEU_VOICES } from '../../src/neutts.js';

// words of 0.6 s with pauses of 0.2 s, after `lead` seconds of a quiet room
const talk = (n, lead = 0) =>
  Float32Array.from({ length: Math.round((lead + n * 0.8) * RATE) }, (_, i) => {
    const t = i / RATE - lead;
    return t >= 0 && t % 0.8 < 0.6 ? 0.4 * Math.sin(i / 7) : 0.002 * Math.sin(i / 3);
  });
const word = (samples, lead = 0) => (((samples / RATE - lead) % 0.8) + 0.8) % 0.8 < 0.6;

describe('a voice from a recording (decision 656)', () => {
  it('cuts between words, not in the middle of one', () => {
    const x = talk(20);
    for (const at of [1.0, 2.3, 5.1, 7.77]) {
      const cut = quietNear(x, at * RATE);
      expect(word(cut)).toBe(false);
      expect(Math.abs(cut / RATE - at)).toBeLessThanOrEqual(0.36);
    }
    expect(quietNear(x, 0)).toBe(0);
    expect(quietNear(x, x.length + 5)).toBe(x.length);
    expect(Math.abs(quietNear(new Float32Array(5 * RATE), 2 * RATE) / RATE - 2)).toBeLessThan(0.02); // silence: where it was asked
  });
  it('starts where the talking starts', () => {
    expect(firstSound(talk(5, 3))).toBeCloseTo(2.85, 1);
    expect(firstSound(talk(5))).toBe(0);
    expect(firstSound(new Float32Array(100))).toBe(0);
  });
  it('takes the part asked for, never more than the engine does', () => {
    const x = talk(40);
    const p = partOf(x, 4, 8);
    expect(p.length / RATE).toBeGreaterThan(7);
    expect(p.length / RATE).toBeLessThan(9);
    expect(partOf(x, 0, 20).length).toBeLessThanOrEqual(LONGEST * RATE);
    expect(partOf(x, 30, 8).length).toBeGreaterThan(0);
    expect(partOf(talk(3), 0, 2.4).length).toBe(talk(3).length); // all of a short one
  });
  it('goes to the plugin and back as 16-bit sound', () => {
    const b = fromBase64(toBase64(Float32Array.of(0, 1, -1, 2, 0.5)));
    expect([...new Int16Array(b.buffer)]).toEqual([0, 32767, -32767, 32767, 16384]);
    const w = new DataView(wavOf(b, 48000).buffer);
    expect([w.getUint32(24, true), w.getUint32(40, true), w.byteLength]).toEqual([48000, 10, 54]);
  });
  it('has words to read in every language that has a voice, and says what the engine noticed', () => {
    expect(CLONE_LANGS.map((l) => l.code).sort()).toEqual([...new Set(NEU_VOICES.map((v) => v.lang))].sort());
    for (const l of CLONE_LANGS) for (const m of MANNERS) expect(l.read[m[0]].length, `${l.code} ${m[0]}`).toBeGreaterThan(30);
    expect(warningsOf(0)).toEqual([]);
    expect(warningsOf(16 | 128)).toHaveLength(2);
    expect(warningsOf(16)[0]).toMatch(/every word counts/);
  });
  it('finds the part where the voice goes up and down the most (decision 659)', () => {
    // a buzz at a pitch, with a pause each second
    const voice = (seconds, hz) => {
      const x = new Float32Array(seconds * RATE);
      let phase = 0;
      for (let i = 0; i < x.length; i++) {
        const t = i / RATE;
        phase += (2 * Math.PI * hz(t)) / RATE;
        if (t % 1 < 0.85) for (let k = 1; k < 8; k++) x[i] += (0.2 * Math.sin(k * phase)) / k;
      }
      return x;
    };
    const near = pitchOf(voice(1, () => 200)).filter((v) => !Number.isNaN(v));
    expect(near.length).toBeGreaterThan(35);
    for (const v of near) expect(v).toBeCloseTo(12, 0);
    // flat for 10 s, lively for 8, flat again
    const at = liveliest(voice(26, (t) => (t > 10 && t < 18 ? 200 * 2 ** (Math.sin(5 * t) / 3) : 200)), 8);
    expect(at).toBeGreaterThan(8.4);
    expect(at).toBeLessThan(11.6);
    expect(liveliest(new Float32Array(20 * RATE), 8)).toBe(-1);
    // all of a short one
    expect(liveliest(voice(5, (t) => 200 + 20 * Math.sin(5 * t)), 8)).toBe(0);
  });
});
