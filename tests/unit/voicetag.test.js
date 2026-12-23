// Decision 568: voice messages in replies
import { describe, it, expect } from 'vitest';
import { clock, guessPeaks, peaksOf, voiceAsSpeech, voiceAsText, withVoiceSlots } from '../../src/voicetag.js';

describe('voice message tags', () => {
  it('a line of its own becomes a slot, its words kept', () => {
    const r = withVoiceSlots('She texts back.\n[voice: "Hey, call me when you can."]\nThen nothing.', 'n');
    expect(r.clips).toEqual(['Hey, call me when you can.']);
    expect(r.text).toContain('<div class="voice-slot" data-clip="n-0"></div>');
    expect(r.text).not.toContain('[voice');
  });
  it('one inside a sentence, in a code block or without words is left as written', () => {
    for (const t of ['Write [voice: hi] in a line.', '```\n[voice: hi]\n```', '[voice: ]']) expect(withVoiceSlots(t).clips).toEqual([]);
  });
  it('is readable text while it streams, also before its end came, and speech when read aloud', () => {
    expect(voiceAsText('[voice: On my w')).toBe('🎤 *On my w*');
    expect(voiceAsSpeech('[voice: On my way]')).toBe('“On my way”');
  });
});
describe('the waveform', () => {
  it('follows the loudness: quiet first half, loud second', () => {
    const s = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i / 5) * (i < 4000 ? 0.1 : 0.8));
    const p = peaksOf(s, 10);
    expect(p).toHaveLength(10);
    expect(p[2]).toBeLessThan(0.2);
    expect(p[7]).toBeGreaterThan(0.9);
    expect(peaksOf(new Float32Array(100), 10).every((v) => v === 0.08)).toBe(true); // silence
  });
  it('has the same stand-in bars each time, and a clock', () => {
    expect(guessPeaks('hello')).toEqual(guessPeaks('hello'));
    expect(clock(75.4)).toBe('1:15');
  });
});
