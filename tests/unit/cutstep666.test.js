import { describe, it, expect } from 'vitest';
import { sameCall, settleCut, unsureCalls, withSteps } from '../../src/cutstep.js';
import { QUIET_MS, workGoingOn } from '../../src/awake.js';
import { backgroundRow, stallNote } from '../../src/bgstate.js';

const done = (name = 'shell') => ({ id: 'a', name, arguments: '{"command":"git push"}', status: 'done', result: 'pushed' });
const open = (more = {}) => ({ id: 'b', name: 'shell', arguments: '{"command":"make"}', status: 'running', ...more });

describe('the step the closed app cut off (decision 666)', () => {
  it('what ended is kept, a call that ran is not known, one that waited was not run', () => {
    const rounds = [{ calls: [done()] }, { calls: [done(), open({ began: 5 }), open({ began: 5, reads: true }), open()] }];
    expect(settleCut(rounds)).toBe(true);
    const [a, b, c, d] = rounds[1].calls;
    expect(a).toEqual(done());
    expect(b.result).toMatch(/Outcome unknown/);
    expect(c.result).toMatch(/It only reads/);
    expect(d.result).toMatch(/Not run/);
    for (const x of [b, c, d]) expect(x).toMatchObject({ status: 'cancelled' });
    expect('began' in b || 'reads' in c).toBe(false);
    expect(unsureCalls(rounds)).toEqual([b]);
    expect(settleCut(rounds)).toBe(false); // once
  });
  it('a first step with one call that ran is kept too; one that only read, or waited for your OK, is left out as before', () => {
    expect(settleCut([{ calls: [open({ began: 5 })] }])).toBe(true);
    for (const calls of [[open({ began: 5, reads: true })], [open()], [], [done()]]) expect(settleCut([{ calls }])).toBe(false);
    expect(settleCut(undefined)).toBe(false);
  });
  it('knows the same call again, whatever the order of its arguments', () => {
    const list = [{ name: 'mcp_x', arguments: '{"a":1,"b":{"c":2,"d":3}}' }];
    expect(sameCall(list, 'mcp_x', '{"b":{"d":3,"c":2},"a":1}')).toBe(true);
    expect(sameCall(list, 'mcp_x', '{"a":2,"b":{"c":2,"d":3}}')).toBe(false);
    expect(sameCall(list, 'mcp_y', '{"a":1,"b":{"c":2,"d":3}}')).toBe(false);
  });
  it('puts the steps saved last over the reply saved before them', () => {
    const live = { index: 3, at: 100, msg: { at: 7, content: 'Now I push:', rounds: [{ n: 1 }, { n: 2 }] } };
    const steps = { index: 3, at: 120, replyAt: 7, from: 1, content: '', rounds: [{ n: 'two' }, { n: 3 }] };
    expect(withSteps(live, steps).msg).toMatchObject({ content: '', rounds: [{ n: 1 }, { n: 'two' }, { n: 3 }] });
    // older than the reply, of another reply, or with a gap: left alone
    for (const x of [{ at: 90 }, { replyAt: 8 }, { index: 4 }, { from: 3 }]) expect(withSteps(live, { ...steps, ...x })).toBe(live);
    expect(withSteps(live, null)).toBe(live);
    expect(withSteps(null, steps)).toBe(null);
  });
});

describe('what keeps the phone awake (decision 666)', () => {
  const now = 10 * QUIET_MS;
  const on = (o) => workGoingOn(o, now);
  it('a reply does, not one that waits for your answer', () => {
    expect(on({ runs: ['a'] })).toBe('a reply');
    expect(on({ runs: ['a'], asking: new Set(['a']) })).toBe('');
    expect(on({ runs: ['a', 'b'], asking: new Set(['a']) })).toBe('a reply');
    expect(on({})).toBe('');
  });
  it('a job does, silent for up to an hour (a build), not a server nobody talks to', () => {
    expect(on({ jobs: [{ started: now - QUIET_MS / 2, outAt: 0 }] })).toBe('a shell job');
    expect(on({ jobs: [{ started: 1, outAt: now - 1000 }] })).toBe('a shell job');
    expect(on({ jobs: [{ started: 1, outAt: now - QUIET_MS - 1 }] })).toBe('');
    expect(on({ tasks: [{ startedAt: 1, lastAt: 2 }] })).toBe('');
    expect(on({ tasks: [{ startedAt: now - 5 }] })).toBe('a background task');
    expect(on({ models: 1 })).toBe('a helper model');
    expect(on({ after: 1 })).toBe('what follows a reply');
    expect(on({ after: 0 })).toBe('');
  });
  it('work on the phone does, but for what holds a lock of its own', () => {
    expect(on({ local: new Map([['image', 1]]) })).toBe('image');
    expect(on({ local: new Map([['reading', 1], ['download', 2], ['image', 0]]) })).toBe('');
  });
  it('doctor and the note say it', () => {
    expect(backgroundRow({ awakeMs: 90000, awake: true }).detail).toContain('kept awake for work 90 s in all, also now');
    expect(backgroundRow({ awakeMs: 90000, awakeLow: true }).detail).toContain('the battery is at 15% or less');
    expect(stallNote({}, { asleepMs: 60000, awakeLow: true })).toContain('not kept awake while the battery');
    expect(stallNote({}, { asleepMs: 60000 })).not.toContain('battery');
  });
});
