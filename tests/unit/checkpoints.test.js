import { describe, it, expect } from 'vitest';
import { snapshotFiles, recordCheckpoint, undoCheckpoint } from '../../src/sandbox.js';

const f = (s) => ({ data: new TextEncoder().encode(s), mtime: 1 });

describe('checkpoints', () => {
  it('records what a turn created, changed and deleted, and undoes all of it', () => {
    const w = { id: 'c1', files: { 'keep.txt': f('keep'), 'edit.txt': f('v1'), 'gone.txt': f('bye') } };
    const before = snapshotFiles(w);
    // the turn: new file, edited file (replaced object), deleted file, untouched file
    w.files['new.png'] = f('png');
    w.files['edit.txt'] = f('v2');
    delete w.files['gone.txt'];
    const ck = recordCheckpoint(w, before);
    expect(ck.changes.map((c) => [c.path, c.kind]).sort()).toEqual([['edit.txt', 'changed'], ['gone.txt', 'deleted'], ['new.png', 'created']]);
    const r = undoCheckpoint(w, ck.id);
    expect(r).toMatchObject({ restored: 2, removed: 1 });
    expect(Object.keys(w.files).sort()).toEqual(['edit.txt', 'gone.txt', 'keep.txt']);
    expect(new TextDecoder().decode(w.files['edit.txt'].data)).toBe('v1');
    expect(w.checkpoints).toHaveLength(0);
    expect(undoCheckpoint(w, ck.id)).toBeNull(); // only once
  });
  it('records nothing when nothing changed, and keeps only the newest checkpoints', () => {
    const w = { id: 'c2', files: { a: f('a') } };
    expect(recordCheckpoint(w, snapshotFiles(w))).toBeNull();
    for (let i = 0; i < 15; i++) {
      const b = snapshotFiles(w);
      w.files['a'] = f('v' + i);
      recordCheckpoint(w, b);
    }
    expect(w.checkpoints.length).toBeLessThanOrEqual(12);
  });
});

import { sessionChanges } from '../../src/sandbox.js';
describe('what the chat changed', () => {
  const f = (t) => ({ data: new TextEncoder().encode(t) });
  it('compares each file with how it was before the oldest change, and leaves out what is back to the same', () => {
    const w = {
      files: { 'a.txt': f('three'), 'new.txt': f('n'), 'same.txt': f('s') },
      // newest first
      checkpoints: [{ changes: [{ path: 'a.txt', before: f('two') }, { path: 'same.txt', before: f('x') }] }, { changes: [{ path: 'a.txt', before: f('one') }, { path: 'new.txt', before: null }, { path: 'same.txt', before: f('s') }, { path: 'gone.txt', before: f('g') }] }],
    };
    const c = sessionChanges(w);
    expect(c.map((x) => [x.path, x.kind])).toEqual([['a.txt', 'changed'], ['gone.txt', 'deleted'], ['new.txt', 'created']]);
    expect(new TextDecoder().decode(c[0].before.data)).toBe('one');
  });
});

describe('a file copied in from the shell keeps its own date', () => {
  it('wsPut takes an mtime, and stamps now without one', async () => {
    const { wsPut } = await import('../../src/sandbox.js');
    const w = { id: 'mt', files: {} };
    wsPut(w, 'old.txt', 'x', { mtime: 1767605400000 });
    wsPut(w, 'new.txt', 'x');
    expect(w.files['old.txt'].mtime).toBe(1767605400000);
    expect(Date.now() - w.files['new.txt'].mtime).toBeLessThan(5000);
  });
});

import { phoneChangesOf, putPhoneBack } from '../../src/sandbox.js';
describe('a rewind and the phone folder (decision 603)', () => {
  const bytes = (t) => new TextEncoder().encode(t);
  const phone = [{ path: 'a.txt', kind: 'replace', before: bytes('v1') }, { path: 'new.txt', kind: 'new', before: null }, { path: 'film.mp4', kind: 'replace', before: null }];
  const turn = () => {
    const w = { id: 'p1', files: { 'work.txt': f('old') } };
    const before = snapshotFiles(w);
    w.files['work.txt'] = f('new');
    return { w, ck: recordCheckpoint(w, before, { phone, folder: { uri: 'content://x', name: 'Projects' } }) };
  };
  it('left alone: the chat files go back, and the phone part can still be undone later', () => {
    const { w, ck } = turn();
    expect(undoCheckpoint(w, ck.id, { keepPhone: true })).toMatchObject({ restored: 1, phoneKept: true });
    expect(new TextDecoder().decode(w.files['work.txt'].data)).toBe('old');
    w.files['work.txt'] = f('newer');
    const r = undoCheckpoint(w, ck.id); // ↩ on the reply, afterwards
    expect(r.phone).toHaveLength(3);
    expect(r.folder.name).toBe('Projects');
    expect(new TextDecoder().decode(w.files['work.txt'].data)).toBe('newer'); // not undone twice
    expect(w.checkpoints).toHaveLength(0);
  });
  it('a turn without phone changes keeps nothing', () => {
    const w = { id: 'p2', files: {} };
    const b = snapshotFiles(w);
    w.files.x = f('x');
    const ck = recordCheckpoint(w, b);
    expect(undoCheckpoint(w, ck.id, { keepPhone: true }).phoneKept).toBeUndefined();
    expect(w.checkpoints).toHaveLength(0);
  });
  it('names the files first, and those too big to be put back', () => {
    const { w, ck } = turn();
    expect(phoneChangesOf(w, [ck.id])).toEqual({ paths: ['a.txt', 'new.txt', 'film.mp4'], tooBig: ['film.mp4'] });
    expect(phoneChangesOf(w, [])).toEqual({ paths: [], tooBig: [] });
  });
  it('puts them back newest first, removes the new ones, and says which could not be', async () => {
    const did = [];
    const io = { write: async (_f, p, b) => did.push(['write', p, new TextDecoder().decode(b)]), remove: async (_f, p) => did.push(['remove', p]) };
    const twice = [{ path: 'a.txt', kind: 'replace', before: bytes('v0') }, ...phone];
    expect(await putPhoneBack({ phone: twice, folder: { uri: 'x' } }, io)).toEqual({ done: 3, left: ['film.mp4'] });
    expect(did).toEqual([['remove', 'new.txt'], ['write', 'a.txt', 'v1'], ['write', 'a.txt', 'v0']]);
    // the folder is not linked any more: nothing is written, and it is said
    did.length = 0;
    expect(await putPhoneBack({ phone, folder: null }, io)).toEqual({ done: 0, left: ['film.mp4', 'new.txt', 'a.txt'] });
    expect(did).toEqual([]);
  });
});
