import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ctl } from './helpers/fakeidb.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';
import { putLiveBack } from '../../src/livecopy.js';
import { encodeValue } from '../../src/movedata.js';
import { fourChats, scene } from './helpers/replacescene.js';

// Restore › Replace (decision 691): the app's own git histories (Files › Git), search indexes and half-written replies.
// c1 to c3 are in the backup, c4 is not.
const { conversations, gitData, kvMove, liveReplies, vectors } = store;
const never = new Promise(() => {});
const bytes = (s) => new TextEncoder().encode(s);
/** As git.js keeps one: the branch names a commit; the index changes without one. */
const history = (commit, index = 'i') => ({ git: { HEAD: bytes('ref: refs/heads/main'), 'refs/heads/main': bytes(commit), index: bytes(index) } });
let s, parsed;
beforeEach(async () => {
  for (const k of await kvMove.keys()) await (k.startsWith('git:') ? gitData : vectors).remove(k.slice(4));
  s = await scene({ store, sandbox, bridge, backup });
  parsed = await fourChats(s);
});
afterEach(() => (vi.restoreAllMocks(), s.drop()));
const replace = (last = async () => {}) => backup.applyBackup(parsed, 'replace', {}, last);
const keys = async () => (await kvMove.keys()).sort();

describe('before it, the question knows', () => {
  it('the histories the backup has an older one of, and those that go with their chat', async () => {
    parsed.extra = { kv: { 'git:c1': encodeValue(history('a')), 'git:c2': async () => encodeValue(history('a')) }, local: {} };
    await gitData.put('c1', history('made after the backup'));
    await gitData.put('c2', history('a', 'a file was touched')); // no commit since
    await gitData.put('c3', history('b')); // the backup has none: it stays
    await gitData.put('c4', history('c'));
    expect(await backup.gitBefore(parsed.data, parsed.extra)).toMatchObject({ older: ['c1'], lost: ['c4'] });
  });
  it('one that is damaged in the zip is not put back, and not named; one that cannot be read here is', async () => {
    parsed.extra = { kv: { 'git:c1': async () => null, 'git:c2': '{broken', 'git:c3': encodeValue(history('a')) }, local: {} };
    for (const id of ['c1', 'c2', 'c3']) await gitData.put(id, history('b'));
    const get = kvMove.get;
    vi.spyOn(kvMove, 'get').mockImplementation((k) => (k === 'git:c3' ? Promise.reject(new Error('damaged')) : get(k)));
    expect(await backup.gitBefore(parsed.data, parsed.extra)).toMatchObject({ older: ['c3'], lost: [] });
  });
  it('an ordinary backup has none: nothing is replaced', async () => {
    await gitData.put('c1', history('b'));
    expect(await backup.gitBefore(parsed.data)).toMatchObject({ older: [], lost: [] });
  });
});

describe('after it', () => {
  it('nothing of a chat that went is left: no history, no index with pieces of its text', async () => {
    await gitData.put('c4', history('c'));
    await vectors.put('c4', { words: 'said in c4' });
    await gitData.put('c1', history('a'));
    await gitData.put('ghost', history('a')); // its chat and files were deleted long ago
    await replace();
    expect(await keys()).toEqual(['git:c1']);
  });
  it('nor the index of a chat whose workspace a chat of the backup works in, closed before that', async () => {
    await vectors.put('old', { words: 'of a chat that is gone' });
    await vectors.put('c1', { words: 'stays' });
    await new Promise((res) => void replace(() => (res(), never)));
    sandbox.cancelReplace();
    await sandbox.finishReplace();
    expect(await keys()).toEqual(['vec:c1']);
  });
  it('a delete that the full phone aborts does not hold everything up', async () => {
    await gitData.put('c4', history('c'));
    const remove = gitData.remove;
    vi.spyOn(gitData, 'remove').mockImplementation((id) => ((ctl.fail = 1), remove(id)));
    await replace();
    expect((await conversations.ids()).sort()).not.toContain('c4');
  });
  it('also when the app was closed before that: the next start does it', async () => {
    await gitData.put('c4', history('c'));
    await vectors.put('c4', { words: 'said in c4' });
    await new Promise((res) => void replace(() => (res(), never)));
    sandbox.cancelReplace(); // as after a start
    expect(await keys()).toContain('git:c4');
    await sandbox.finishReplace();
    expect(await keys()).toEqual([]);
  });
});

describe('a reply this phone was still writing', () => {
  const half = { index: 1, at: 9, versions: 0, msg: { role: 'assistant', content: 'half a reply of this phone', at: 8 } };
  it('is not laid over the restored chat when the app is closed in between', async () => {
    await liveReplies.put('c1', half);
    const put = conversations.put;
    // closed at the first moment that c1 is the backup's
    await new Promise((res) => {
      vi.spyOn(conversations, 'put').mockImplementation((...a) => put(...a).then(() => (res(), never)));
      vi.spyOn(liveReplies, 'remove').mockImplementation(() => never);
      void replace();
    });
    sandbox.cancelReplace();
    const [live] = await liveReplies.all();
    const c = await conversations.get('c1');
    expect(live ? putLiveBack(c.messages, live) : false).toBe(false);
    expect(JSON.stringify(c.messages)).not.toContain('half a reply');
  });
  it('is there again when the restore failed and was taken back, in the same moment as its chat', async () => {
    const steps = { index: 1, at: 10, replyAt: 8, from: 0, rounds: [] };
    await liveReplies.put('c1', half);
    await liveReplies.putSteps('c1', steps);
    const [before] = await liveReplies.all(), chat = await conversations.get('c1');
    const put = conversations.put, seen = [];
    vi.spyOn(conversations, 'put').mockImplementation(async (...a) => {
      if (a[0].id === 'c2') throw new Error('full');
      await put(...a);
      if (a[0].id === 'c1') seen.push([(await conversations.get('c1')).messages.length, (await liveReplies.all()).length]);
    });
    await expect(replace()).rejects.toThrow('full');
    expect(await liveReplies.all()).toEqual([before]);
    expect(await conversations.get('c1')).toEqual(chat);
    expect(seen.map(([, n]) => n)).toEqual([0, 1]);
  });
});
