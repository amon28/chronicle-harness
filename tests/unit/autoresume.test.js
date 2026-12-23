import { describe, it, expect } from 'vitest';
import { agentResumeTime, dueResumes, isAgentLimit, ownMessage, resetTried, resumeTime, sameResumer } from '../../src/autoresume.js';
import { wakePlan } from '../../src/wakeplan.js';

describe('auto-resume', () => {
  const now = 1_000_000;
  it('waits for every limited meter to reset', () => {
    expect(resumeTime({ rolling: { limited: true, resetsAt: now + 5000 }, weekly: { limited: true, resetsAt: now + 9000 }, monthly: { limited: false, resetsAt: now + 1 } }, now)).toBe(now + 9000 + 30000);
  });
  it('plans nothing when no meter is limited or the time is unknown', () => {
    expect(resumeTime({ rolling: { limited: false, resetsAt: now + 5000 } }, now)).toBe(0);
    expect(resumeTime({ rolling: { limited: true, resetsAt: NaN } }, now)).toBe(0);
    expect(resumeTime(null, now)).toBe(0);
  });
  it('picks chats whose time passed and whose last reply still failed', () => {
    const fail = { role: 'assistant', error: 'limit' };
    const convs = [
      { id: 'a', resumeAt: now - 1, messages: [{ role: 'user' }, fail] },
      { id: 'b', resumeAt: now + 1, messages: [fail] },
      { id: 'c', resumeAt: now - 1, messages: [{ role: 'assistant', content: 'ok' }] },
      { id: 'd', messages: [fail] },
    ];
    expect(dueResumes(convs, now).map((c) => c.id)).toEqual(['a']);
  });
});

import { ageNote, isStale, memoryBlock } from '../../src/memory.js';
describe('memory age', () => {
  const now = Date.UTC(2026, 10, 1);
  it('says how old a note is once it is a month old', () => {
    expect(ageNote({ updatedAt: now - 5 * 864e5 }, now)).toBe('');
    expect(ageNote({ updatedAt: now - 95 * 864e5 }, now)).toBe('noted 3 months ago');
    expect(ageNote({ updatedAt: now - 800 * 864e5 }, now)).toBe('noted 2 years ago');
    expect(ageNote({ updatedAt: now - 800 * 864e5, pinned: true }, now)).toBe('');
  });
  it('marks notes not confirmed for half a year', () => {
    expect(isStale({ updatedAt: now - 200 * 864e5 }, now)).toBe(true);
    expect(isStale({ updatedAt: now - 20 * 864e5 }, now)).toBe(false);
  });
  it('puts the age in the prompt', () => {
    const b = memoryBlock([{ id: '1', text: 'Works at a bakery', scope: 'global', updatedAt: Date.now() - 100 * 864e5 }], 'p1', 'c1');
    expect(b).toMatch(/Works at a bakery \(noted 3 months ago\)/);
  });
});

describe('a limit of Claude Code, Antigravity or Codex (decision 608)', () => {
  const now = Date.UTC(2026, 11, 14, 2, 0);
  const err = (message, over = {}) => Object.assign(new Error(message), over);
  it('knows a used-up allowance from a busy provider or another error', () => {
    expect(isAgentLimit(err('Quota exceeded', { code: -32003 }))).toBe(true);
    expect(isAgentLimit(err('Internal error', { code: -32603, data: { errorKind: 'rate_limit' } }))).toBe(true);
    for (const t of ["You've hit your limit · resets 3pm (Asia/Manila)", "You've hit your 5-hour limit · resets 3pm", 'Claude usage limit reached', 'Quota exceeded for this model']) expect(isAgentLimit(err(t))).toBe(true);
    for (const t of ['Overloaded', 'The context limit was reached', 'Authentication required', 'max_tokens limit exceeded', '']) expect(isAgentLimit(err(t))).toBe(false);
  });
  it('takes the reset from the error, then from its text, then from the meter', () => {
    const at = now + 2 * 3600e3;
    expect(agentResumeTime(err('x', { data: { resetsAt: new Date(at).toISOString() } }), [], now)).toBe(at + 30000);
    expect(agentResumeTime(err('x', { data: { resetsAt: at / 1000 } }), [], now)).toBe(at + 30000);
    expect(agentResumeTime(err("You've hit your limit · resets 3pm (Asia/Manila)"), [], now)).toBe(Date.UTC(2026, 11, 14, 7, 0) + 30000);
    const windows = [{ key: '5h', pct: 100, resetsAt: at }, { key: 'week', pct: 100, resetsAt: at + 9e6 }, { key: 'opus', pct: 40, resetsAt: at + 1 }];
    expect(agentResumeTime(err('Quota exceeded'), windows, now)).toBe(at + 9e6 + 30000); // both must clear
    const groups = [{ key: 'week', group: 'Gemini', pct: 100, resetsAt: at + 9e6 }, { key: '5h', group: 'Claude', pct: 100, resetsAt: at }];
    expect(agentResumeTime(err('Quota exceeded'), groups, now)).toBe(at + 30000); // the first group to come back
  });
  it('plans nothing when no time is known or it has passed', () => {
    expect(agentResumeTime(err('Quota exceeded'), [{ key: '5h', pct: 100, resetsAt: null }, { key: 'week', pct: 90, resetsAt: now + 1e6 }], now)).toBe(0);
    expect(agentResumeTime(err('Quota exceeded', { data: { resetsAt: new Date(now - 1000).toISOString() } }), undefined, now)).toBe(0);
  });
  it('one try per reset, only of a message you wrote, only on the same plan', () => {
    expect(resetTried({ resumeTried: now }, now + 60000)).toBe(true);
    expect(resetTried({ resumeTried: now }, now + 5 * 3600e3)).toBe(false);
    expect(resetTried({}, now)).toBe(false);
    expect(ownMessage({ role: 'user', content: 'hi' })).toBe(true);
    for (const m of [undefined, { role: 'assistant' }, { role: 'user', scheduled: true }, { role: 'user', fromApp: true }, { role: 'user', startedBy: { id: 'x' } }]) expect(ownMessage(m)).toBe(false);
    expect(sameResumer({ resumeOf: 'acp_claude_phone', acp: { agentId: 'acp_claude_phone' } })).toBe(true);
    expect(sameResumer({ resumeOf: 'acp_claude_phone' })).toBe(false); // back on a normal model
    expect(sameResumer({ acp: { agentId: 'acp_claude_phone' } })).toBe(false); // planned for OpenCode Go
    expect(sameResumer({})).toBe(true);
  });
  it('the notification names the plan', () => {
    const body = (c) => wakePlan([{ id: 'a', resumeAt: now + 1, ...c }], { now })[0].body;
    expect(body({ resumeOf: 'acp_codex_phone' })).toContain('Codex limit has reset');
    expect(body({ resumeOf: 'acp_claude_phone' })).toContain('Claude Code limit has reset');
    expect(body({})).toContain('OpenCode Go');
  });
});
