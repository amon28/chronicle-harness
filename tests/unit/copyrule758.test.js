// The second copy of the chats (decision 758): names, what is missing, what is lost, what may be in it.
import { describe, expect, it } from 'vitest';
import { LIMIT, compare, fileKey, fileName, firstOf, fits, inCopy, inOrder, readName, shed, waitFor } from '../../src/copyrule.js';

const MB = 1 << 20;
const GB = 1024 * MB;
const map = (o) => new Map(Object.entries(o));

describe('the names of the files', () => {
  it('any id comes back from its name, and no id begins another one', () => {
    for (const key of ['settings', 'chat:6f1c-22', 'chat:a.b/c:d é%2E*', 'art:p1', 'asr:9']) {
      expect(readName(fileName(key, 1767052800123))).toEqual({ key, stamp: 1767052800123 });
      expect(fileName(key, 5)).toMatch(/^[a-z]\.[A-Za-z0-9_%-]*\.[0-9a-z]+$/); // what CopyFiles.ours lets in
    }
    expect(fileKey('chat:a.b')).toBe('c.a%2Eb');
    expect(fileKey('pic:x')).toBe('');
    expect(fileKey('chat:' + 'é'.repeat(200))).toBe('');
    for (const n of ['.half', 'c.x', 'z.x.1', 'c.%E0.1', 'c.x.1.2']) expect(readName(n)).toBe(null);
  });
  it('what is in the copy: settings, pictures of characters, transcripts; no secret and no picture of a chat', () => {
    expect(['settings', 'art:1', 'asr:1', 'pic:1', 'box:1', 'git:1', 'live:1', 'unsent', 'settings2'].filter(inCopy)).toEqual(['settings', 'art:1', 'asr:1']);
  });
});

describe('the copy and the database', () => {
  const files = map({ 'chat:same': { stamp: 5 }, 'chat:old': { stamp: 5 }, 'chat:never': { stamp: 0 }, 'chat:lost': { stamp: 7 }, 'chat:mine': { stamp: 7 }, 'art:gone': { stamp: 1 } });
  const have = new Set(['chat:same', 'chat:old', 'chat:never', 'chat:new', 'settings']);
  const marks = map({ 'chat:same': 5, 'chat:old': 6, 'chat:new': 9, 'chat:mine': -1, 'art:gone': -1, settings: 3 });
  it('writes what changed, drops what you deleted, and what nobody deleted was lost', () => {
    expect(compare({ files, have, marks })).toEqual({ write: ['chat:old', 'chat:new', 'settings'], drop: ['chat:mine', 'art:gone'], lost: ['chat:lost'], check: ['chat:old'] });
  });
  it('after "Delete all chats" none comes back, and one begun after it does', () => {
    const f = map({ 'chat:a': { stamp: 0 }, 'chat:b': { stamp: 8 }, 'chat:c': { stamp: 12 }, settings: { stamp: 3 } });
    expect(compare({ files: f, have: new Set(), marks: new Map(), allGone: 10 })).toEqual({ write: [], drop: ['chat:a', 'chat:b'], lost: ['chat:c', 'settings'], check: [] });
  });
  it('review: another version of the app was here: what is gone was deleted, and all is looked at again; a new database has no such note', () => {
    const at = { files, have, marks, whole: 100 };
    expect(compare({ ...at, installed: 200 })).toMatchObject({ write: ['chat:same', 'chat:old', 'chat:never', 'chat:new', 'settings'], drop: ['chat:lost', 'chat:mine', 'art:gone'], lost: [] });
    expect(compare({ files: map({ settings: { stamp: 3 } }), have: new Set(), marks, whole: 100, installed: 200 })).toMatchObject({ drop: [], lost: ['settings'] }); // (no version deletes those)
    for (const x of [{ installed: 100 }, { installed: 0 }, { whole: 0, installed: 200 }]) expect(compare({ ...at, ...x }).lost).toEqual(['chat:lost']);
  });
  it('review: a file with a later mark than the database has is looked at before it is written over', () => {
    const f = map({ 'chat:a': { stamp: 9 }, 'chat:b': { stamp: 5 }, settings: { stamp: 9 } });
    const at = { files: f, have: new Set(f.keys()), marks: map({ 'chat:a': 7, 'chat:b': 6, settings: 7 }) };
    expect(compare({ ...at, whole: 1 }).check).toEqual(['chat:a']);
    expect(compare(at).check).toEqual(['chat:a', 'chat:b']); // (a new database: which of the two is newer is in them)
  });
  it('an empty database without marks: all of it was lost', () => {
    expect(compare({ files, have: new Set(), marks: new Map() }).lost).toHaveLength(6);
  });
});

describe('how big, and when', () => {
  const newest = (k) => ({ 'chat:1': 1, 'chat:2': 2, 'chat:3': 3 })[k];
  const f = (o) => new Map(Object.entries(o).map(([k, size]) => [k, { size: size * MB, stamp: 1 }]));
  const far = { free: 50 * GB, total: 100 * GB };
  it('settings first, then the newest chats, pictures of characters last', () => {
    expect(inOrder(['art:1', 'chat:1', 'asr:1', 'chat:3', 'settings'], newest)).toEqual(['settings', 'chat:3', 'chat:1', 'asr:1', 'art:1']);
    for (const l of [[], ['art:1', 'chat:1', 'chat:3', 'chat:2'], ['asr:1', 'settings', 'chat:3'], ['art:2', 'art:1']]) expect(firstOf(l, newest)).toBe(inOrder(l, newest)[0]);
  });
  it('never above the limit: pictures go for words, then the oldest chats, and an old one goes for none', () => {
    const files = f({ 'chat:1': 100, 'chat:3': 100, 'art:1': 60, settings: 30 });
    expect(fits('chat:2', 9 * MB, files, newest, far)).toEqual({ ok: true, drop: [] });
    expect(fits('chat:2', 50 * MB, files, newest, far)).toEqual({ ok: true, drop: ['art:1'] });
    expect(fits('chat:2', 100 * MB, files, newest, far)).toEqual({ ok: true, drop: ['art:1', 'chat:1'] });
    expect(fits('chat:1', 250 * MB, files, newest, far)).toEqual({ ok: false, drop: [] });
    expect(fits('art:2', 11 * MB, files, newest, far)).toEqual({ ok: false, drop: [] });
    expect(fits('chat:3', 101 * MB, files, newest, far)).toEqual({ ok: true, drop: [] }); // its own old one goes
    expect(LIMIT).toBeLessThan(500 * MB);
  });
  it('pictures of characters are never the reason that Chromium deletes the database; words may be', () => {
    const files = f({ 'chat:1': 40, 'art:1': 10, 'art:2': 10 });
    const at = (free) => ({ used: 3 * GB, free: 2 * GB + free * MB, total: 100 * GB });
    expect(fits('art:3', 5 * MB, files, newest, at(300)).ok).toBe(true);
    expect(fits('art:3', 5 * MB, files, newest, at(60)).ok).toBe(false);
    expect(fits('chat:2', 5 * MB, files, newest, at(3)).ok).toBe(true);
    expect(fits('art:3', 5 * MB, files, newest, at(-1000)).ok).toBe(true); // it would be deleted anyway: then the copy is worth having
    expect(shed(files, at(5))).toEqual([]);
    expect(shed(files, at(-5))).toEqual(['art:1']);
    expect(shed(files, at(-15))).toEqual(['art:1', 'art:2']);
    expect(shed(files, at(-25))).toEqual([]); // would not help
    expect(shed(files, { free: 0 })).toEqual([]);
  });
  it('a big one waits longer, at most 50 KB a second', () => {
    expect(waitFor('chat:1', 20000)).toBeLessThan(16000);
    expect(waitFor('chat:1', 5 * MB)).toBeGreaterThan(100000);
    expect(waitFor('chat:1', 500 * MB)).toBeLessThan(5 * 60000);
  });
});
