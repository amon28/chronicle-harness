import { describe, it, expect } from 'vitest';
import { acpRounds, agentReplyText, agentTurnForModel } from '../../src/acp.js';
import { endOpenParts, partsFrom, unsureCalls, withSteps } from '../../src/cutstep.js';

const done = (id = 'a') => ({ t: 'tool', id, title: 'npm test', kind: 'execute', status: 'completed', output: 'ok' });
const push = (status) => ({ t: 'tool', id: 'p', title: 'git push', kind: 'execute', status });
const cut = (parts) => (endOpenParts(parts), { parts, ...acpRounds(parts) });

describe("an agent's steps in a reply the closed app cut off", () => {
  for (const status of ['pending', 'in_progress'])
    for (const [where, before, after] of [['alone', [], []], ['after finished steps', [done()], []], ['in an earlier round', [], [{ t: 'text', s: 'Meanwhile:' }, done('b')]]])
      it(`${status}, ${where}: its outcome is unknown, to you and to a model`, () => {
        const { parts, rounds } = cut([...before, push(status), ...after]);
        const c = rounds.flatMap((r) => r.calls).find((x) => x.id === 'p');
        expect(c).toMatchObject({ status: 'cancelled', unsure: true });
        expect(c.statusText).toBeUndefined();
        expect(c.result).toMatch(/Outcome unknown/);
        expect(c.result).not.toMatch(/Not run/);
        expect(unsureCalls(rounds, true)).toEqual([c]);
        expect(agentTurnForModel(parts)).toContain('ran git push (outcome unknown)');
        expect(agentReplyText(parts)).toContain('[Ran: git push (outcome unknown)]');
      });
  it('a reply that was stopped or failed in a step says so, not that the app was closed (decision 721)', () => {
    const parts = [done(), push('in_progress')];
    endOpenParts(parts, { over: true });
    const c = acpRounds(parts).rounds.flatMap((r) => r.calls).find((x) => x.id === 'p');
    expect(c).toMatchObject({ status: 'cancelled', unsure: true });
    expect(c.result).toContain('the reply was over before it said how it ended');
  });
  it('what ended stays as it was', () => {
    const list = () => [{ t: 'text', s: 'Hi' }, done(), { ...push('failed') }, { t: 'tool', title: 'no status' }];
    const { parts, rounds } = cut(list());
    expect(parts).toEqual(list());
    expect(unsureCalls(rounds, true)).toEqual([]);
    endOpenParts(undefined);
  });
  it('the steps saved last go over the reply saved before them', () => {
    const parts = [{ t: 'text', s: 'I test' }, done(), push('pending'), { t: 'text', s: 'Mean' }];
    expect(partsFrom(parts)).toBe(2);
    expect(partsFrom([{ t: 'text', s: 'a' }, done()])).toBe(1);
    expect(partsFrom([])).toBe(0);
    expect(partsFrom([push('unknown'), done(), done('b')])).toBe(0); // its end may still be told, after Continue
    const live = { index: 1, at: 100, msg: { at: 7, content: '', rounds: [{ n: 1 }], acpParts: parts } };
    const late = [push('completed'), { t: 'text', s: 'Meanwhile' }, push('pending')];
    const steps = { index: 1, at: 120, replyAt: 7, from: 1, rounds: [], partsFrom: 2, parts: late, content: '' };
    expect(withSteps(live, steps).msg.acpParts).toEqual([...parts.slice(0, 2), ...late]);
    expect(withSteps(live, { ...steps, partsFrom: 5 })).toBe(live);
    expect(withSteps(live, { ...steps, at: 90 })).toBe(live);
  });
});
