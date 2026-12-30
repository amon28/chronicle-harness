import { describe, it, expect, vi, afterEach } from 'vitest';
import { lineDiff, wordDiff, diffStats, collapseDiff } from '../../src/diff.js';
import { merge3 } from '../../src/merge3.js';
import * as old from './helpers/before/diff-table.js'; // both comparing everything, with the table
import * as table from './helpers/before/diff-ends.js'; // both comparing the changed part, with the table

describe('line diff', () => {
  it('finds added, removed and unchanged lines', () => {
    const ops = lineDiff('a\nb\nc', 'a\nc\nd');
    expect(ops.map((o) => o.t + o.s)).toEqual([' a', '-b', ' c', '+d']);
    expect(diffStats(ops)).toEqual({ added: 1, removed: 1 });
  });
  it('same text → no changes; completely different → all replaced', () => {
    expect(diffStats(lineDiff('x\ny', 'x\ny'))).toEqual({ added: 0, removed: 0 });
    expect(diffStats(lineDiff('x', 'y'))).toEqual({ added: 1, removed: 1 });
  });
  it('collapses long unchanged stretches', () => {
    const a = Array.from({ length: 30 }, (_, i) => 'line ' + i).join('\n');
    const b = a.replace('line 15', 'LINE 15');
    const c = collapseDiff(lineDiff(a, b), 2);
    expect(c.some((o) => o.t === '…')).toBe(true);
    expect(c.filter((o) => o.t === '+')).toHaveLength(1);
    expect(c.length).toBeLessThan(12);
  });
});

describe('only the changed part is compared', () => {
  // the same "random" texts every time
  let seed = 1;
  const rnd = (n) => (seed = (Math.imul(seed, 48271) >>> 0) % 2147483647) % n;
  const pick = (from, max) => Array.from({ length: rnd(max) }, () => from[rnd(from.length)]);
  const edited = (list, from) => {
    const b = list.slice();
    for (let c = rnd(3); c >= 0; c--) b.splice(rnd(b.length + 1), rnd(3), ...pick(from, 3));
    return b;
  };
  const LINES = ['a', 'b', 'c', '', '}', '  }']; // few, so that they repeat
  const WORDS = ['a', 'b', 'the', ' ', '  ', '\n'];
  const pairs = (n, from, glue) =>
    Array.from({ length: n }, (_, k) => {
      const a = pick(from, 14);
      return [a, k % 2 ? edited(a, from) : pick(from, 14)].map((x) => x.join(glue));
    });
  const without = (ops, t) => ops.filter((o) => o.t !== t).map((o) => o.s);
  const changed = (ops) => ops.filter((o) => o.t !== ' ').length;
  // wordDiff joins neighbours: count the words and spaces in them
  const pieces = (ops) => ops.filter((o) => o.t !== ' ').reduce((n, o) => n + o.s.split(/(\s+)/).filter(Boolean).length, 0);
  const big = Array.from({ length: 3000 }, (_, i) => `line ${i % 40}`);

  it('random texts: the diff gives back both, and is as short as with everything compared', () => {
    const bad = [];
    for (const [a, b] of pairs(4000, LINES, '\n')) {
      const ops = lineDiff(a, b);
      const was = old.lineDiff(a, b);
      if (without(ops, '+').join('\n') !== a || without(ops, '-').join('\n') !== b || changed(ops) !== changed(was)) bad.push([a, b]);
    }
    expect(bad).toEqual([]);
  });
  it('the same for words', () => {
    const bad = [];
    for (const [a, b] of pairs(4000, WORDS, '')) {
      const ops = wordDiff(a, b);
      const was = old.wordDiff(a, b);
      if (without(ops, '+').join('') !== a || without(ops, '-').join('') !== b || pieces(ops) !== pieces(was)) bad.push([a, b]);
      if (ops.some((o, i) => !o.s || o.t === ops[i + 1]?.t)) bad.push([a, b]); // neighbours are merged
    }
    expect(bad).toEqual([]);
  });

  it('one line changed in a text of 3,000 lines is one line in the diff', () => {
    const a = big.join('\n');
    const b = big.with(1500, 'new').join('\n');
    expect(diffStats(lineDiff(a, b))).toEqual({ added: 1, removed: 1 });
  });
  it('one line changed in a long text is one place in the word diff', () => {
    const a = big.join(' ');
    const b = big.with(1500, 'new').join(' ');
    expect(wordDiff(a, b).filter((o) => o.t !== ' ')).toEqual([{ t: '-', s: 'line 20' }, { t: '+', s: 'new' }]);
  });

  it('a merge of three texts is the same as with everything compared', async () => {
    const three = Array.from({ length: 4000 }, () => {
      const base = pick(LINES, 14);
      return [base, edited(base, LINES), edited(base, LINES)].map((x) => x.join('\n'));
    });
    vi.resetModules();
    vi.doMock('../../src/diff.js', () => old);
    const was = (await import('../../src/merge3.js')).merge3;
    vi.doUnmock('../../src/diff.js');
    expect(was).not.toBe(merge3);
    const now = three.map((x) => merge3(...x));
    expect(now.some((m) => m.conflicts)).toBe(true);
    expect(now.some((m) => !m.conflicts)).toBe(true);
    expect(now).toEqual(three.map((x) => was(...x)));
  });
});

describe('long texts with edits far apart', () => {
  afterEach(() => vi.unstubAllGlobals());
  // the same "random" texts every time
  let seed = 5;
  const rnd = (n) => {
    let t = (seed = (seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const lines = (n, kinds) => Array.from({ length: n }, () => 'x' + rnd(kinds));
  const edited = (list, count, kinds) => {
    const b = list.slice();
    for (let c = 0; c < count; c++) b.splice(rnd(b.length + 1), rnd(4), ...lines(rnd(4), kinds));
    return b;
  };
  /** How many numbers a comparison holds: in tables, in rows. */
  const held = (f) => {
    const n = { table: 0, rows: 0 };
    const count = (C, k) => new Proxy(C, { construct: (T, [size]) => ((n[k] += size), new T(size)) });
    vi.stubGlobal('Uint32Array', count(Uint32Array, 'table'));
    vi.stubGlobal('Int32Array', count(Int32Array, 'rows'));
    f();
    vi.unstubAllGlobals();
    return n;
  };
  const code = Array.from({ length: 3000 }, (_, i) => (i % 9 === 8 ? '}' : i % 9 === 7 ? '' : `line ${i}`));

  it('random texts: the very same diff as with the table, for lines and words', () => {
    const bad = [];
    let noTable = 0;
    for (let k = 0; k < 3000; k++) {
      const kinds = 1 + rnd(k % 3 ? 8 : 300);
      const a = lines(rnd(k % 4 ? 20 : 200), kinds);
      const b = k % 5 ? edited(a, 1 + rnd(5), kinds) : lines(rnd(20), kinds);
      for (const [name, glue] of [['lineDiff', '\n'], ['wordDiff', ' ']]) {
        const [x, y] = [a.join(glue), b.join(glue)];
        const is = (name === 'lineDiff' ? lineDiff : wordDiff)(x, y);
        if (JSON.stringify(is) !== JSON.stringify(table[name](x, y))) bad.push([name, x, y]);
      }
      if (a.length > 20 && !held(() => lineDiff(a.join('\n'), b.join('\n'))).table) noTable++;
    }
    expect(bad).toEqual([]);
    expect(noTable).toBeGreaterThan(50); // the rows were tried here, not only the table
  });

  it('two edits far apart in a long text are two edits, not nearly all of it replaced', () => {
    const a = code.join('\n');
    const b = code.with(4, 'new 4').with(2990, 'new 2990').join('\n');
    expect(lineDiff(a, b).filter((o) => o.t !== ' ')).toEqual([{ t: '-', s: 'line 4' }, { t: '+', s: 'new 4' }, { t: '-', s: 'line 2990' }, { t: '+', s: 'new 2990' }]);
    expect(collapseDiff(lineDiff(a, b), 2)).toHaveLength(15); // the card: two places with two lines around them
  });
  it('the same for words', () => {
    const a = code.map((_, i) => 'w' + i);
    const b = a.with(4, 'four').with(2990, 'other');
    expect(wordDiff(a.join(' '), b.join(' ')).filter((o) => o.t !== ' ').map((o) => o.t + o.s)).toEqual(['-w4', '+four', '-w2990', '+other']);
  });

  it('long texts give what a table without a limit would give', () => {
    const bad = [];
    let changes = 0;
    for (const [n, count, kinds] of [[1500, 40, 5], [1700, 300, 40], [1600, 10, 2], [2000, 200, 1000], [2500, 500, 2000]]) {
      const a = ['first', ...lines(n, kinds), 'last'];
      const b = ['1st', ...edited(a.slice(1, -1), count, kinds), 'end'];
      const is = lineDiff(a.join('\n'), b.join('\n'));
      const want = table.lineDiff(a.join('\n'), b.join('\n'), Infinity);
      if (JSON.stringify(is) !== JSON.stringify(want)) bad.push([n, count, kinds]);
      changes = Math.max(changes, diffStats(is).added + diffStats(is).removed);
    }
    expect(bad).toEqual([]);
    expect(changes).toBeGreaterThan(1000);
  });

  it('holds little: a few numbers for a few edits, none for texts with nothing in common, never more than the largest table', () => {
    const text = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
    expect(held(() => lineDiff(code.join('\n'), code.with(4, 'x').with(2990, 'y').join('\n')))).toEqual({ table: 0, rows: 15 });
    for (const n of [1500, 5000, 100_000]) {
      const [a, b] = ['old', 'new'].map((w) => text(n, (i) => `${w} ${i}`));
        let ops;
      expect(held(() => (ops = lineDiff(a, b)))).toEqual({ table: 0, rows: 0 });
      expect(ops.length).toBe(2 * n);
      expect(ops[n - 1].t + ops[n].t).toBe('-+');
    }
    // only blank lines in common: it tries, and gives up in time
    const [a, b] = ['old', 'new'].map((w) => text(9000, (i) => (i % 3 ? `${w} ${i}` : '')));
    let ops;
    const n = held(() => (ops = lineDiff(a + '\nz', b + '\ny')));
    expect(n.table).toBe(0);
    expect(n.rows).toBeGreaterThan(100_000);
    expect(n.rows).toBeLessThanOrEqual(2_000_000);
    for (const [no, whole] of [['+', a + '\nz'], ['-', b + '\ny']]) expect(ops.filter((o) => o.t !== no).map((o) => o.s).join('\n') === whole).toBe(true);
    // far more lines on one side: known without a try
    expect(held(() => lineDiff(text(1000, (i) => 'a' + i), 'b\n' + text(1000, (i) => 'a' + i) + text(9000, (i) => '\nc' + i))).rows).toBe(0);
  });

  it('a merge of long texts: edits of both sides far apart are both taken', () => {
    const base = code.join('\n');
    const ours = code.with(4, 'ours').with(2980, 'ours too').join('\n');
    const theirs = code.with(1000, 'theirs').with(2990, 'theirs too').join('\n');
    expect(merge3(base, ours, theirs)).toEqual({ text: code.with(4, 'ours').with(1000, 'theirs').with(2980, 'ours too').with(2990, 'theirs too').join('\n'), conflicts: 0 });
  });
});
