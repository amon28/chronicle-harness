import { describe, it, expect } from 'vitest';
import { activeLore, importLorebook } from '../../src/lore.js';

const book = (entries, extra = {}) => ({ id: 'b', name: 'B', recursive: false, entries, ...extra });
const entry = (o) => ({ enabled: true, keys: [], content: 'x', position: 'before', order: 100, ...o });

describe('activeLore', () => {
  it('activates entries whose keys appear (whole words, case-insensitive)', () => {
    const r = activeLore([book([entry({ keys: ['dragon'], content: 'Dragons breathe fire.' }), entry({ keys: ['elf'], content: 'Elves.' })])], 'A DRAGON appears! Shelf.');
    expect(r.before).toContain('Dragons breathe fire.');
    expect(r.before).not.toContain('Elves.'); // "Shelf" doesn't match whole word "elf"
  });
  it('supports /regex/ keys and constant entries', () => {
    const r = activeLore([book([entry({ keys: ['/drag(on|oons)/i'], content: 'R' }), entry({ constant: true, content: 'C' })])], 'dragoons');
    expect(r.before).toContain('R');
    expect(r.before).toContain('C');
  });
  it('applies secondary-key logic', () => {
    const e = (logic) => entry({ keys: ['castle'], secondaryKeys: ['night'], selective: true, logic, content: logic });
    const r = activeLore([book([e('and_any'), e('not_any')])], 'the castle at night');
    expect(r.before).toContain('and_any');
    expect(r.before).not.toContain('not_any');
  });
  it('puts entries at their position (after / at a depth)', () => {
    const r = activeLore([book([entry({ keys: ['inn'], position: 'after', content: 'AFTER' }), entry({ keys: ['inn'], position: 'depth', depth: 2, role: 'user', content: 'DEPTH' })])], 'the inn');
    expect(r.after).toContain('AFTER');
    expect(r.depth).toEqual([expect.objectContaining({ depth: 2, role: 'user', content: 'DEPTH' })]);
  });
  it('recursive scanning lets one entry trigger another', () => {
    const entries = [entry({ keys: ['king'], content: 'The king rules from Eldoria.' }), entry({ keys: ['eldoria'], content: 'Eldoria is a city.' })];
    expect(activeLore([book(entries)], 'the king').before).not.toContain('Eldoria is a city.');
    expect(activeLore([book(entries, { recursive: true })], 'the king').before).toContain('Eldoria is a city.');
  });
  it('respects the token budget', () => {
    const big = 'w'.repeat(4000);
    const r = activeLore([book([entry({ constant: true, content: big, order: 1 }), entry({ constant: true, content: big, order: 2 })], { budgetTokens: 1500 })], '');
    expect(r.before.length).toBeLessThan(8000);
  });
  it('holds each book to its own budget, not the smallest one (decision 475)', () => {
    const big = 'w'.repeat(3000);
    const small = book([entry({ constant: true, content: 'Mira is a librarian.', order: 1 })], { budgetTokens: 300 });
    const world = book([entry({ constant: true, content: big, order: 2 }), entry({ constant: true, content: big, order: 3 })], { budgetTokens: 4000 });
    const r = activeLore([small, world], '');
    expect(r.hits).toHaveLength(3); // before: the 300-token book's 1080 characters held the world's entries out
    const tiny = book([entry({ constant: true, content: big, order: 1 })], { budgetTokens: 300 });
    expect(activeLore([tiny, world], '').hits.map((h) => h.book)).toEqual([world, world]); // the tiny one's entry is over its own
  });
});

describe('importLorebook', () => {
  it('imports SillyTavern world info', () => {
    const st = { entries: { 0: { uid: 0, key: ['tavern'], keysecondary: ['night'], selective: true, selectiveLogic: 0, content: 'The tavern.', position: 4, depth: 3, role: 1, order: 50, disable: false } } };
    const b = importLorebook(st, 'World', 'lb_1');
    expect(b.name).toBe('World');
    expect(b.entries).toHaveLength(1);
    expect(b.entries[0]).toMatchObject({ keys: ['tavern'], secondaryKeys: ['night'], content: 'The tavern.' });
  });
});

describe('lorebook timed effects', () => {
  const book = (e) => [{ entries: [{ id: 'x', keys: ['dragon'], content: 'Dragons breathe fire.', enabled: true, ...e }] }];
  it('delay: not before the chat has N messages', async () => {
    const { activeLore } = await import('../../src/lore.js');
    expect(activeLore(book({ delay: 5 }), 'a dragon', { turn: 3 }).hits).toHaveLength(0);
    expect(activeLore(book({ delay: 5 }), 'a dragon', { turn: 5 }).hits).toHaveLength(1);
  });
  it('sticky keeps it on without the keyword, then cooldown blocks it', async () => {
    const { activeLore } = await import('../../src/lore.js');
    const b = book({ sticky: 2, cooldown: 3 });
    let r = activeLore(b, 'a dragon', { turn: 10, timers: {} });
    expect(r.hits).toHaveLength(1);
    expect(r.timers.x).toEqual({ at: 10, sticky: 12, cooldown: 15 });
    r = activeLore(b, 'nothing here', { turn: 11, timers: r.timers });
    expect(r.hits).toHaveLength(1); // sticky
    r = activeLore(b, 'a dragon again', { turn: 13, timers: r.timers });
    expect(r.hits).toHaveLength(0); // cooling down
    r = activeLore(b, 'a dragon again', { turn: 15, timers: r.timers });
    expect(r.hits).toHaveLength(1); // free again
  });
  it('without a turn number nothing is timed (old behaviour)', async () => {
    const { activeLore } = await import('../../src/lore.js');
    expect(activeLore(book({ delay: 50 }), 'a dragon').hits).toHaveLength(1);
  });
});

// decision 561: keys are looked up in the text's words, and regular expressions are kept – the hits are the same as before
describe('matching finds what the regular expressions found', () => {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const plain = (k, text, cs, whole) => {
    const flags = cs ? 'u' : 'iu';
    if (!whole || /\s/.test(k)) return new RegExp(esc(k), flags).test(text);
    return new RegExp(`(^|[^\\p{L}\\p{N}_])${esc(k)}(?=$|[^\\p{L}\\p{N}_])`, flags).test(text);
  };
  it('for letters with odd pairs, signs, spaces and every setting', () => {
    const al = [...'aBksSéÉßẞſ_- .1İıi漢КкΣσς\u212a\u0301\n\''];
    let seed = 11;
    const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const word = (n) => Array.from({ length: n }, () => al[(rnd(99991) >> 3) % al.length]).join('');
    let hits = 0;
    for (let i = 0; i < 3000; i++) {
      const [k, text, cs, whole] = [word(1 + (i % 3)).trim(), word(12), i % 5 === 0, i % 4 !== 0];
      if (!k) continue;
      const got = activeLore([book([entry({ keys: [k], caseSensitive: cs, wholeWords: whole })])], text).hits.length === 1;
      if (got !== plain(k, text, cs, whole)) throw new Error(JSON.stringify({ k, text, cs, whole, got }));
      hits += got;
    }
    expect(hits).toBeGreaterThan(80);
  });
});
