import { describe, expect, it } from 'vitest';
import { foldedSteps, foldText, stepsRecord, stepsTranscript } from '../../src/foldcontext.js';

// Decision 628: the steps of a long reply as a record
const call = (name, args, result, status = 'done') => ({ id: name, name, arguments: JSON.stringify(args), result, status });
const rounds = [
  { content: 'I will look first.', calls: [call('read_file', { path: 'a.js' }, 'const a = 1')] },
  { content: '', calls: [call('ask_user', { question: 'Keep the old API?' }, 'The user answered: yes, keep it\n[surface=ui ok=1]')], steer: 'and add tests please' },
  { content: '', calls: [call('edit_file', { path: 'a.js' }, 'Edited'), call('shell', { command: 'npm test' }, 'exit code 1\n1 failed', 'error')], steer: '[Goal check 1/3] go on', auto: 'goal' },
  { content: 'Now the rest.', calls: [call('write_file', { path: 'b.js', content: 'x' }, 'Wrote b.js')] },
];

describe('a long reply, folded', () => {
  it('keeps the words of the user, the files, the commands and the errors of those steps only', () => {
    const t = stepsRecord(rounds, 3, { goal: { text: 'ship it', status: 'active' } });
    expect(t).toContain('#2 (added while you worked): and add tests please');
    expect(t).toContain('#2 (asked): The user answered: yes, keep it');
    expect(t).not.toContain('surface=');
    expect(t).not.toContain('Goal check'); // the app's own nudges are no words of the user
    expect(t).toContain('changed: a.js');
    expect(t).toContain('#3 $ npm test → exit 1, failed');
    expect(t).toContain('#1: I will look first.');
    expect(t).toContain('ship it');
    expect(t).not.toContain('b.js');
    expect(t).not.toContain('Structured record of messages');
  });
  it('knows how far a reply is folded, from the steps themselves', () => {
    expect(foldedSteps(rounds)).toBe(0);
    expect(foldedSteps(undefined)).toBe(0);
    const r = rounds.map((x, i) => (i === 2 ? { ...x, fold: 'text' } : x));
    expect(foldedSteps(r)).toBe(3);
    expect(foldedSteps(r.slice(0, 2))).toBe(0); // replayed from an earlier step: that fold is gone with its step
  });
  it('says what it is and how to read more', () => {
    expect(foldText(3, 'REC', 'SHORT')).toMatch(/Its first 3 steps .* do not do them again[\s\S]*id "steps"[\s\S]*In short: SHORT\n\nREC/);
    expect(foldText(3, 'REC', '', { readable: false })).not.toContain('read_chat');
  });
  it('reads the steps back, page by page', () => {
    const all = stepsTranscript(rounds, 3);
    expect(all).toContain('#1 I will look first.\n[read_file {"path":"a.js"}]\nconst a = 1');
    expect(all).toContain('[shell {"command":"npm test"}] FAILED');
    expect(all).not.toContain('b.js');
    const page = stepsTranscript(rounds, 3, { maxChars: 60 });
    expect(page).toContain('from=2');
    expect(stepsTranscript(rounds, 3, { from: 3 })).not.toContain('#1');
  });
});
