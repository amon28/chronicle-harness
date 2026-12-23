import { describe, it, expect } from 'vitest';
import { hasMarks, merge3 } from '../../src/merge3.js';
import { repo } from '../../src/git.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i + 1}`);

describe('two versions of a text put together (decision 611)', () => {
  const base = lines(12).join('\n') + '\n';
  const at = (n, v) => base.replace(`line ${n}\n`, v);
  it('takes what only one side changed, and the same change once', () => {
    expect(merge3(base, at(2, 'A\n'), at(9, 'B\nB2\n'))).toEqual({ text: at(2, 'A\n').replace('line 9\n', 'B\nB2\n'), conflicts: 0 });
    expect(merge3(base, at(5, ''), base).text).toBe(at(5, ''));
    expect(merge3(base, base, at(5, '')).text).toBe(at(5, ''));
    expect(merge3(base, at(5, 'X\n'), at(5, 'X\n'))).toEqual({ text: at(5, 'X\n'), conflicts: 0 });
    expect(merge3(base, base, base + 'more\n').text).toBe(base + 'more\n');
    expect(merge3('', '', 'new').text).toBe('new');
  });
  it('keeps both where both changed the same lines', () => {
    const m = merge3(base, at(5, 'mine\n'), at(5, 'theirs\n'), { us: 'here', them: 'there' });
    expect(m.conflicts).toBe(1);
    expect(m.text).toContain('line 4\n<<<<<<< here\nmine\n=======\ntheirs\n>>>>>>> there\nline 6');
    expect(hasMarks(m.text)).toBe(true);
    expect(hasMarks('# Title\n=======\ntext')).toBe(false);
  });
  it('random edits: a side that changed nothing never wins or loses a line', () => {
    let seed = 7;
    const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 200; k++) {
      const b = Array.from({ length: 8 + rnd(10) }, () => 'l' + rnd(4));
      const e = [...b];
      for (let i = 0; i < 1 + rnd(4); i++) e.splice(rnd(e.length + 1), rnd(3), ...Array.from({ length: rnd(3) }, () => 'n' + rnd(5)));
      expect(merge3(b.join('\n'), e.join('\n'), b.join('\n')).text).toBe(e.join('\n'));
      expect(merge3(b.join('\n'), b.join('\n'), e.join('\n')).text).toBe(e.join('\n'));
      expect(merge3(b.join('\n'), e.join('\n'), e.join('\n')).conflicts).toBe(0);
    }
  });
});

/** A repo whose "origin/main" is a line of commits made in a copy of it, as a fetch leaves it. */
async function split({ ours, theirs }) {
  const w = { files: { 'a.txt': { data: enc(lines(12).join('\n') + '\n') }, 'b.txt': { data: enc('b\n') }, 'gone.txt': { data: enc('x\n') }, 'pic.bin': { data: new Uint8Array([0, 1, 2]) } } };
  const store = {};
  const r = repo(w, store);
  const first = await r.commitAll('first');
  const other = { files: Object.fromEntries(Object.entries(w.files).map(([k, v]) => [k, { data: v.data.slice() }])) };
  const store2 = { git: Object.fromEntries(Object.entries(store.git).map(([k, v]) => [k, v.slice()])) };
  theirs(other.files);
  const their = await repo(other, store2).commitAll('theirs');
  for (const [k, v] of Object.entries(store2.git)) if (k.startsWith('objects/')) store.git[k] = v;
  store.git['refs/remotes/origin/main'] = enc(their + '\n');
  ours(w.files);
  await r.commitAll('ours');
  return { w, store, r, first, their };
}
const put = (files, p, s) => (files[p] = { data: typeof s === 'string' ? enc(s) : s });

describe('Pull when both sides have commits (decision 611)', () => {
  it('different files and different places: merged at once, both sides as parents, and undone with one tap', async () => {
    const { w, store, r } = await split({
      ours: (f) => (put(f, 'a.txt', dec(f['a.txt'].data).replace('line 2\n', 'mine\n')), put(f, 'new.txt', 'n')),
      theirs: (f) => (put(f, 'a.txt', dec(f['a.txt'].data).replace('line 10\n', 'theirs\n')), put(f, 'b.txt', 'B\n'), delete f['gone.txt'], put(f, 'deep/x.txt', 'x')),
    });
    const s = await r.sides();
    expect(s).toMatchObject({ ahead: 1, behind: 1 });
    const m = await r.mergeTheirs({ from: 'github.com/a/b' });
    expect(m.files).toEqual([]);
    expect(m.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(dec(w.files['a.txt'].data)).toMatch(/mine[\s\S]*theirs/);
    expect(dec(w.files['b.txt'].data)).toBe('B\n');
    expect(w.files['gone.txt']).toBeUndefined();
    expect(w.files['deep/x.txt']).toBeTruthy();
    expect(await r.commitAll('nothing')).toBeNull();
    expect((await r.log()).map((c) => c.message)).toEqual(expect.arrayContaining(['Merge the changes from github.com/a/b', 'ours', 'theirs', 'first']));
    expect((await r.sides()).behind).toBe(0); // a push would go through now
    expect(await r.canUndoMerge()).toBe(true);
    await r.undoMerge();
    expect(dec(w.files['a.txt'].data)).toMatch(/mine/);
    expect(dec(w.files['a.txt'].data)).not.toMatch(/theirs/);
    expect(w.files['gone.txt']).toBeTruthy();
    expect(w.files['deep/x.txt']).toBeUndefined();
    expect((await r.log())[0].message).toBe('ours');
    expect(await r.commitAll('nothing')).toBeNull(); // the index went back too
    expect(store.merge).toBeUndefined();
  });
  it('the same lines on both sides: listed, no commit while a file holds both versions, then one that ends the merge', async () => {
    const { w, r } = await split({
      ours: (f) => (put(f, 'a.txt', dec(f['a.txt'].data).replace('line 5\n', 'mine\n')), delete f['b.txt'], put(f, 'gone.txt', 'kept\n'), put(f, 'pic.bin', new Uint8Array([0, 9]))),
      theirs: (f) => (put(f, 'a.txt', dec(f['a.txt'].data).replace('line 5\n', 'theirs\n')), put(f, 'b.txt', 'B\n'), delete f['gone.txt'], put(f, 'pic.bin', new Uint8Array([0, 7]))),
    });
    const m = await r.mergeTheirs({});
    expect(m.commit).toBeNull();
    expect(m.files.sort((a, b) => a.path.localeCompare(b.path)).map((f) => [f.path, f.why])).toEqual([['a.txt', 'both'], ['b.txt', 'we-deleted'], ['gone.txt', 'they-deleted'], ['pic.bin', 'binary']]);
    expect([...w.files['pic.bin'].data]).toEqual([0, 9]);
    expect(dec(w.files['b.txt'].data)).toBe('B\n');
    expect(r.unsettled()).toEqual(['a.txt']);
    await expect(r.commitAll('auto')).rejects.toThrow(/Still both versions in a\.txt/);
    put(w.files, 'a.txt', lines(12).join('\n').replace('line 5', 'mine and theirs') + '\n');
    const c = await r.commitAll('auto');
    expect(c).toMatch(/^[0-9a-f]{40}$/);
    expect((await r.sides()).behind).toBe(0);
    expect(r.merge()).toMatchObject({ done: c, files: [] });
    // a later commit: the merge is history, and Undo says so instead of throwing that work away
    put(w.files, 'z.txt', 'z');
    await r.commitAll('later');
    expect(await r.canUndoMerge()).toBe(false);
    await expect(r.undoMerge()).rejects.toThrow(/committed after the merge/);
  });
  it('compares a commit with another, or with the files now', async () => {
    const { w, r, first } = await split({ ours: (f) => put(f, 'b.txt', 'mine\n'), theirs: (f) => put(f, 'a.txt', 'x') });
    const show = (l) => l.map((x) => [x.path, x.kind, x.after && dec(x.after)]);
    expect(show(await r.compare(first, 'HEAD'))).toEqual([['b.txt', 'changed', 'mine\n']]);
    expect(await r.compare('HEAD')).toEqual([]);
    delete w.files['gone.txt'];
    put(w.files, 'n.txt', 'n');
    expect(show(await r.compare('HEAD'))).toEqual([['gone.txt', 'deleted', null], ['n.txt', 'created', 'n']]);
    expect(await r.find('main')).toMatch(/^[0-9a-f]{40}$/);
    expect(await r.find('nope')).toBe('');
  });
});
