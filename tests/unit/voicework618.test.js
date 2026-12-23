// Conversation mode while an agent works (decision 618).
import { describe, expect, it } from 'vitest';
import { doingNow, inSteps, isYou, spokenOrder } from '../../src/voicework.js';
import { turnEnd } from '../../src/turnend.js';

describe('spokenOrder', () => {
  it('"stop" alone ends the work, in the ways it is said', () => {
    for (const t of ['Stop', 'stop.', 'Stop, stop!', 'please stop it', 'okay stop that now', 'cancel', 'Stopp']) expect(spokenOrder(t), t).toBe('stop');
  });
  it('a sentence with the word in it is a message', () => {
    for (const t of ['stop using tabs in that file', 'cancel the second test only', 'add a stop button', 'don’t stop', '']) expect(spokenOrder(t), t).toBe('');
  });
  it('the conversation is ended by its own words', () => {
    for (const t of ['stop voice mode', 'End conversation', 'goodbye', 'exit']) expect(spokenOrder(t), t).toBe('end');
  });
});

describe('whose voice it was', () => {
  it('one far quieter than yours is not you; not known counts as you', () => {
    expect(isYou(0.2, 0.7)).toBe(false);
    expect(isYou(0.5, 0.7)).toBe(true);
    expect(isYou(null, 0.7)).toBe(true);
    expect(isYou(0.2, null)).toBe(true);
  });
  it('turnEnd says how loud the words were, and null when the phone does not', () => {
    const quiet = turnEnd({ now: () => 0 });
    quiet.words('hi');
    expect(quiet.loudness()).toBeNull();
    const e = turnEnd({ now: () => 0 });
    for (let i = 0; i < 12; i++) e.level(0.3);
    e.words('hi');
    e.level(0.9); // a door after the words
    expect(e.loudness()).toBe(0.3);
    e.words('hi there');
    expect(e.loudness()).toBe(0.9);
  });
});

describe('what it is doing', () => {
  const at = (name, status = 'running') => doingNow({ rounds: [{ calls: [{ name: 'shell', status: 'done' }, { name, status, arguments: '{"path":"secret.txt"}' }] }] });
  it('the kind of step only, and nothing between steps', () => {
    expect(at('read_file')).toBe('Reading files');
    expect(at('edit_file')).toBe('Changing files');
    expect(at('tool_sum')).toBe('Running a command');
    expect(at('mcp_x_y')).toBe('Still working');
    expect(at('read_file', 'done')).toBe('');
    expect(doingNow(undefined)).toBe('');
  });
  it('a plain answer is not work in steps', () => {
    expect(inSteps({ streaming: true, content: 'hi' })).toBe(false);
    expect(inSteps({ streaming: true, rounds: [{ calls: [] }] })).toBe(true);
    expect(inSteps({ rounds: [{ calls: [] }] })).toBe(false);
  });
});
