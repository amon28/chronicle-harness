import { describe, it, expect } from 'vitest';
import { putLiveBack } from '../../src/livecopy.js';

const you = (n) => ({ role: 'user', content: 'q' + n, at: n });
const reply = (at, more = {}) => ({ role: 'assistant', content: 'r' + at, at, ...more });
const live = (index, msg, versions = 0) => ({ index, msg, versions });

describe('the reply saved on its own goes back into its chat', () => {
  it('into its empty place, or over what was saved of it while it was written', () => {
    for (const stored of [[you(1)], [you(1), reply(2, { streaming: true })]]) {
      expect(putLiveBack(stored, live(1, reply(2, { content: 'more' })))).toBe('back');
      expect(stored).toEqual([you(1), reply(2, { content: 'more', streaming: true })]);
    }
    const versions = [you(1), reply(5, { streaming: true, alts: [{ content: 'old' }, {}], altIndex: 1 })];
    expect(putLiveBack(versions, live(1, reply(5, { content: 'more', altIndex: 1 }), 2))).toBe('back');
    expect(versions[1].alts).toEqual([{ content: 'old' }, {}]);
  });
  it('not over a chat saved after it', () => {
    const unchanged = (stored, l) => {
      const was = structuredClone(stored);
      expect(putLiveBack(stored, l)).toBe('');
      expect(stored).toEqual(was);
    };
    unchanged([you(1), reply(2)], live(1, reply(2))); // finished
    unchanged([you(1), reply(2, { resumed: 1 })], live(1, reply(2, { resumed: 1 })));
    unchanged([you(1), reply(2, { resumed: 1, streaming: true })], live(1, reply(2))); // from before Resume
    unchanged([you(1), reply(9, { streaming: true })], live(1, reply(2))); // of a reply that is gone
    unchanged([you(1), reply(2, { streaming: true }), reply(3)], live(1, reply(2))); // decision 501: a turn after it
    unchanged([you(1), reply(9, { alts: [{}, {}], altIndex: 1 })], live(1, reply(9), 2)); // the retried one is there already
    unchanged([you(1)], live(4, reply(2)));
    for (const x of [null, {}, live(-1, reply(2)), { index: 1 }]) unchanged([you(1)], x);
  });
  it('a resumed reply over the same one as it was cut off, with its versions', () => {
    const alts = [{ content: 'old' }, { content: 'r2' }];
    const stored = [you(1), reply(2, { cut: { reason: 'closed' }, alts, altIndex: 1 })];
    expect(putLiveBack(stored, live(1, reply(2, { resumed: 1, altIndex: 1, rounds: [1, 2] }), 2))).toBe('back');
    expect(stored[1]).toMatchObject({ resumed: 1, rounds: [1, 2], alts, streaming: true });
    expect('cut' in stored[1]).toBe(false);
    // not with a message after it, nor over another reply
    expect(putLiveBack([you(1), reply(2), you(3)], live(1, reply(2, { resumed: 1 })))).toBe('');
    expect(putLiveBack([you(1), reply(7)], live(1, reply(2, { resumed: 1 })))).toBe('');
  });
  it('a retried reply over the version before it, which stays with the messages that followed it', () => {
    const stored = [you(1), reply(2), you(3), reply(4)];
    expect(putLiveBack(stored, live(1, reply(9, { altIndex: 1 }), 2))).toBe('retried');
    expect(stored).toHaveLength(2);
    expect(stored[1]).toMatchObject({ content: 'r9', altIndex: 1, streaming: true });
    expect(stored[1].alts[0]).toMatchObject({ content: 'r2', at: 2, tail: [you(3), reply(4)] });
    expect(stored[1].alts).toHaveLength(2);
  });
  it('…also when an older version was on the screen: each keeps its place', () => {
    const stored = [you(1), reply(2, { alts: [{ content: 'r2', at: 2 }, { content: 'r5', tail: [you(6)] }], altIndex: 0 })];
    expect(putLiveBack(stored, live(1, reply(9, { altIndex: 2 }), 3))).toBe('retried');
    expect(stored[1].alts.map((a) => a.content)).toEqual(['r2', 'r5', undefined]);
    expect(stored[1].alts[1].tail).toEqual([you(6)]);
    expect(stored[1].altIndex).toBe(2);
  });
  it('a copy saved by an earlier version of the app says nothing about versions: refused as before', () => {
    expect(putLiveBack([you(1), reply(2)], { index: 1, msg: reply(9) })).toBe('');
  });
});
