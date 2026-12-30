// Phone changes that wait for your review (decision 714): their records, how a staged change is held against what the
// phone has by then, and how often the undo points are saved.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import './helpers/fakeidb.js';
import { phoneReviews } from '../../src/store.js';
import { againstPhone, saveToPhone } from '../../src/phonetools.js';
import { undoWait } from '../../src/sandbox.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => b && new TextDecoder().decode(b);
const f = { uri: 'content://one', name: 'One' };
let disk;
beforeEach(() => {
  disk = {};
  globalThis.__ocmPhoneFolder = {
    read: async ({ path }) => ({ base64: btoa(disk[path]) }),
    exists: async ({ path }) => ({ exists: path in disk, isDir: false, size: disk[path]?.length || 0 }),
  };
});
afterEach(() => delete globalThis.__ocmPhoneFolder);
const stage = async (path, text) => {
  const ctx = { phone: { mode: () => 'ask', stage: new Map(), folder: () => f } };
  await saveToPhone(ctx, f, path, enc(text));
  return { ctx, st: () => ctx.phone.stage.get(path) };
};
const held = async (path, st) => {
  const { before, ...r } = await againstPhone(f, path, st);
  return { ...r, before: dec(before) ?? null };
};

describe('a staged change against the phone', () => {
  it('a new file, and one of yours made since', async () => {
    const { st } = await stage('a.txt', 'one');
    expect(await held('a.txt', st())).toEqual({ kind: 'new', before: null, since: '' });
    disk['a.txt'] = 'mine';
    expect(await held('a.txt', st())).toEqual({ kind: 'replace', before: 'mine', since: 'made' });
  });
  it('a file there already: the same, changed with the same size, deleted; staged twice', async () => {
    disk['a.txt'] = 'old';
    const { ctx, st } = await stage('a.txt', 'one');
    expect(await held('a.txt', st())).toEqual({ kind: 'replace', before: 'old', since: '' });
    disk['a.txt'] = 'OLD';
    await saveToPhone(ctx, f, 'a.txt', enc('two'));
    expect(await held('a.txt', st())).toEqual({ kind: 'replace', before: 'OLD', since: 'changed' });
    delete disk['a.txt'];
    expect(await held('a.txt', st())).toEqual({ kind: 'new', before: null, since: 'deleted' });
    expect((await held('a.txt', { kind: 'delete', after: null })).kind).toBe('');
  });
  it('there, and it cannot be read: no guess either, it would be written over without ↩ Undo', async () => {
    const { st } = await stage('a.txt', 'one');
    disk['a.txt'] = 'mine';
    globalThis.__ocmPhoneFolder.read = async () => { throw new Error('No access'); };
    await expect(againstPhone(f, 'a.txt', st())).rejects.toThrow('No access');
  });
  it('the phone does not say: no guess', async () => {
    const { st } = await stage('a.txt', 'one');
    globalThis.__ocmPhoneFolder.exists = async () => { throw new Error('gone'); };
    await expect(againstPhone(f, 'a.txt', st())).rejects.toThrow('gone');
  });
});

it('the records of chats that are gone are swept, the others stay', async () => {
  await phoneReviews.put('a', 1, 'x/y:2:z.txt', { at: 1 });
  await phoneReviews.put('b', 1, 'x.txt', { at: 1 });
  await phoneReviews.sweep(new Set(['a']));
  expect([(await phoneReviews.of('a')).length, (await phoneReviews.of('b')).length]).toEqual([1, 0]);
  await phoneReviews.remove('a', 1, 'x/y:2:z.txt');
  expect(await phoneReviews.of('a')).toEqual([]);
});

it('the bigger the undo points, the longer the wait between two saves of them', () => {
  expect([0, 199e3, 200e3, 3.9e6, 4e6, 60e6].map(undoWait)).toEqual([0, 0, 10000, 10000, 60000, 60000]);
});
