import { describe, it, expect } from 'vitest';
import { trimTurn, FULL_EVERY, WORLD_EVERY } from '../../src/rpturn.js';

const LONG = (s) => s + ' ' + 'x'.repeat(400);
const turn = (over = {}) => ({
  pieces: {
    before: [{ k: 'world', t: LONG('The Moonblade hums.') }, { k: 'world', t: 'Short entry.' }, { k: 'author', label: "the author's note", t: "[Author's note: Keep it short.]" }],
    after: [{ k: 'phi', label: 'the instructions above on how to write', t: over.phi || LONG('Write 1-4 paragraphs.') }, { k: 'len', t: 'Length: at most about 300 words.' }],
  },
});

describe('roleplay context on Claude Code, not repeated while unchanged (decision 403)', () => {
  it('the first message of a session gets everything', () => {
    const r = trimTurn(turn(), null, 's1');
    expect(r.before).toContain('[World info for this moment]\nThe Moonblade hums.');
    expect(r.before).toContain('Short entry.');
    expect(r.after).toContain('Write 1-4 paragraphs.');
    expect(r.left).toBe(0);
    expect(r.next).toMatchObject({ sid: 's1', n: 1 });
  });
  it('the next one leaves out the long parts it already has, says they still apply, and keeps the short ones', () => {
    const first = trimTurn(turn(), null, 's1');
    const r = trimTurn(turn(), first.next, 's1');
    expect(r.before).not.toContain('Moonblade');
    expect(r.before).toContain('Short entry.'); // short: always sent
    expect(r.before).toContain("[Author's note: Keep it short.]");
    expect(r.before).toContain('1 world-info entry');
    expect(r.after).not.toContain('Write 1-4 paragraphs.');
    expect(r.after).toContain('Still in force, as given in an earlier message and unchanged since: the instructions above on how to write');
    expect(r.after).toContain('Length: at most about 300 words.');
    expect(r.left).toBe(2);
  });
  it('a changed part goes again at once; an unchanged one every few messages', () => {
    let rec = trimTurn(turn(), null, 's1').next;
    const changed = trimTurn(turn({ phi: LONG('Write in second person.') }), rec, 's1');
    expect(changed.after).toContain('Write in second person.');
    let phiAt = 0;
    let worldAt = 0;
    for (let i = 2; i <= 25; i++) {
      const r = trimTurn(turn(), rec, 's1');
      rec = r.next;
      if (r.after.includes('Write 1-4 paragraphs.')) phiAt = phiAt || i;
      if (r.before.includes('Moonblade')) worldAt = worldAt || i;
    }
    expect(phiAt).toBe(1 + FULL_EVERY);
    expect(worldAt).toBe(1 + WORLD_EVERY);
  });
  it('another session (new, forked or compacted away) gets everything again', () => {
    const first = trimTurn(turn(), null, 's1');
    const r = trimTurn(turn(), first.next, 's2');
    expect(r.before).toContain('Moonblade');
    expect(r.after).toContain('Write 1-4 paragraphs.');
    expect(r.next).toMatchObject({ sid: 's2', n: 1 });
  });
});

// decision 417: how often the unchanged context goes again is a setting
describe('how often it is sent again (Settings › Roleplay, decision 417)', () => {
  it('the setting as intervals: every message, a number (world info a little more often), only when it changes', async () => {
    const { repeatEvery } = await import('../../src/rpturn.js');
    expect(repeatEvery('10')).toEqual({ every: 10, worldEvery: 8 });
    expect(repeatEvery('20')).toEqual({ every: 20, worldEvery: 16 });
    expect(repeatEvery('5')).toEqual({ every: 5, worldEvery: 4 });
    expect(repeatEvery('always')).toEqual({ every: 1, worldEvery: 1 });
    expect(repeatEvery('never')).toEqual({ every: Infinity, worldEvery: Infinity });
    expect(repeatEvery(undefined)).toEqual({ every: FULL_EVERY, worldEvery: WORLD_EVERY });
    expect(repeatEvery('junk')).toEqual({ every: FULL_EVERY, worldEvery: WORLD_EVERY });
  });
  const run = (opts, turns) => {
    let rec = null;
    const at = { phi: [], world: [] };
    for (let i = 1; i <= turns; i++) {
      const r = trimTurn(turn(), rec, 's1', opts);
      rec = r.next;
      if (r.after.includes('Write 1-4 paragraphs.')) at.phi.push(i);
      if (r.before.includes('Moonblade')) at.world.push(i);
    }
    return at;
  };
  it('every 20 messages', () => {
    const at = run({ every: 20, worldEvery: 16 }, 45);
    expect(at.phi).toEqual([1, 21, 41]);
    expect(at.world).toEqual([1, 17, 33]);
  });
  it('with every message: all of it, every time, and no "still in force" line', () => {
    const at = run({ every: 1, worldEvery: 1 }, 5);
    expect(at.phi).toEqual([1, 2, 3, 4, 5]);
    expect(at.world).toEqual([1, 2, 3, 4, 5]);
    let rec = trimTurn(turn(), null, 's1', { every: 1, worldEvery: 1 }).next;
    expect(trimTurn(turn(), rec, 's1', { every: 1, worldEvery: 1 }).after).not.toContain('Still in force');
  });
  it('only when it changes: never again unchanged, even after 50+ messages; a change still goes at once', () => {
    const opts = { every: Infinity, worldEvery: Infinity };
    expect(run(opts, 120)).toEqual({ phi: [1], world: [1] });
    let rec = null;
    for (let i = 0; i < 60; i++) rec = trimTurn(turn(), rec, 's1', opts).next;
    expect(trimTurn(turn({ phi: LONG('Write in second person.') }), rec, 's1', opts).after).toContain('Write in second person.');
    expect(trimTurn(turn(), rec, 's2', opts).after).toContain('Write 1-4 paragraphs.'); // a new session gets it all
  });
});
