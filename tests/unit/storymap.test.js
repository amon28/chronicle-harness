import { describe, it, expect } from 'vitest';
import { alternates, flattenTree, forkTree, keptWith, keptWithNote } from '../../src/storymap.js';

const c = (id, forkOf, n = 3) => ({ id, title: id, forkOf: forkOf && { id: forkOf[0], at: forkOf[1] }, messages: Array(n).fill({}) });
describe('story map', () => {
  const convs = [c('root'), c('a', ['root', 4]), c('b', ['root', 2]), c('a1', ['a', 6]), c('other')];
  it('builds the tree from any chat in it, ordered by fork point', () => {
    const rows = flattenTree(forkTree(convs, convs[3]));
    expect(rows.map((r) => `${' '.repeat(r.depth)}${r.id}`)).toEqual(['root', ' b', ' a', '  a1']);
    expect(rows.find((r) => r.current).id).toBe('a1');
  });
  it('is just the chat itself when it was never forked', () => {
    expect(flattenTree(forkTree(convs, convs[4])).map((r) => r.id)).toEqual(['other']);
  });
  it('survives a loop and a deleted original', () => {
    const loop = [{ ...c('x', ['y', 1]) }, { ...c('y', ['x', 1]) }];
    expect(flattenTree(forkTree(loop, loop[0])).length).toBeGreaterThan(0);
    expect(flattenTree(forkTree([c('z', ['gone', 1])], c('z', ['gone', 1])))[0].id).toBe('z');
  });
  it('lists the forks inside a chat: retried replies and edited messages, with what followed each', () => {
    const conv = {
      messages: [
        { role: 'user', content: 'go north', versions: [{ content: 'go south', tail: [{ role: 'assistant', content: 'You head south.', alts: [{ content: 'a' }, { content: 'b' }] }] }, { content: 'go north', tail: null }], vIndex: 1 },
        { role: 'assistant', content: 'You head north.', alts: [{ content: 'A cold wind.', tail: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] }, { content: 'You head north.' }], altIndex: 1 },
        { role: 'user', content: 'look' },
      ],
    };
    const a = alternates(conv);
    expect(a.map((x) => [x.index, x.kind, x.count, x.shown])).toEqual([[0, 'edit', 2, 2], [1, 'retry', 2, 2]]);
    expect(a[0].options[0]).toEqual({ n: 0, current: false, snippet: 'go south', after: 1, forks: 1 });
    expect(a[0].options[1]).toMatchObject({ current: true, after: 2 });
    expect(a[1].options[0]).toMatchObject({ snippet: 'A cold wind.', after: 2, current: false });
  });
});

describe('what the other versions of deleted messages keep', () => {
  const t = (n) => Array.from({ length: n }, () => ({ role: 'user', content: 'x' }));
  it('counts the messages kept with versions that are not shown, nested ones too', () => {
    const nested = { role: 'assistant', content: 'b', altIndex: 1, alts: [{ content: 'a', tail: t(2) }, { content: 'b' }] };
    const m = { role: 'user', content: 'new', vIndex: 1, versions: [{ content: 'old', tail: [nested, ...t(3)] }, { content: 'new', tail: null }] };
    expect(keptWith([m])).toEqual({ versions: 2, count: 6 });
    expect(keptWithNote([m])).toBe('Its other versions keep 6 later messages. They are deleted too.');
    expect(keptWithNote([{ ...m, versions: [{ content: 'old', tail: t(12) }, { content: 'new' }] }])).toBe('Its other version keeps 12 later messages. They are deleted too.');
    expect(keptWithNote([{ ...m, versions: [{ content: 'old', tail: t(1) }, { content: 'new' }] }, ...t(1)])).toBe('Another version of these messages keeps 1 later message. It is deleted too.');
  });
  it('says nothing when no version keeps anything, and does not count the version shown', () => {
    expect(keptWithNote(t(3))).toBe('');
    expect(keptWithNote([{ role: 'assistant', content: 'a', altIndex: 0, alts: [{ content: 'a', tail: t(4) }, { content: 'b' }] }])).toBe('');
    expect(keptWithNote([undefined])).toBe('');
  });
});
