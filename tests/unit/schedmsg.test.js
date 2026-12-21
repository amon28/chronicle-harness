import { describe, expect, it } from 'vitest';
import { schedParts, whenWords } from '../../src/schedmsg.js';

describe('a scheduled message read back for the screen (decision 521)', () => {
  it('a quiet check: its prompt, without the note only the model needs', () => {
    const t = '⏰ Scheduled check (st_oa3zzo, every 7 min): Pose panel tester loop (user said "keep continuing"): retest.\nSecond line.\n\n[Quiet check: if there is nothing new worth telling the user, answer with exactly NOTHING_NEW and nothing else. Otherwise say briefly what is new.]';
    expect(schedParts(t)).toEqual([{ kind: 'check', id: 'st_oa3zzo', when: 'every 7 min', prompt: 'Pose panel tester loop (user said "keep continuing"): retest.\nSecond line.', detail: '' }]);
  });
  it('several tasks due at once, and one with no repeat', () => {
    const t = '⏰ Scheduled task (st_a, every 60 min): check the build\n\n⏰ Scheduled task (st_b): remind me (to call)';
    expect(schedParts(t).map((p) => [p.kind, p.id, p.when, p.prompt])).toEqual([
      ['task', 'st_a', 'every 60 min', 'check the build'],
      ['task', 'st_b', '', 'remind me (to call)'],
    ]);
  });
  it('a trigger: its prompt, then what happened', () => {
    const [p] = schedParts('⚡ Trigger (st_t, when I arrive at Home): turn on the lights\nThe phone arrived at Home at 18:02.');
    expect(p).toMatchObject({ kind: 'trigger', id: 'st_t', when: 'when I arrive at Home', prompt: 'turn on the lights', detail: 'The phone arrived at Home at 18:02.' });
  });
  it('anything else is not one', () => {
    expect(schedParts('hello')).toBeNull();
    expect(schedParts('I wrote ⏰ Scheduled task (x): y in the middle')).toBeNull();
  });
  it('how often, in words', () => {
    expect(whenWords('every 7 min')).toBe('every 7 min');
    expect(whenWords('every 90 min')).toBe('every 1 h 30 min');
    expect(whenWords('every 1440 min')).toBe('every day');
    expect(whenWords('')).toBe('');
  });
});
