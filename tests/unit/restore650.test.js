// Decision 650 (audit of every feature, chat list and data): a restore that goes wrong, and a merge that says nothing here is deleted.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => {
    const m = new Map();
    return { m, failOn: null, all: async () => [...m.values()], get: async (id) => m.get(id) ?? null, put: async function (x) { if (this.failOn === x.id) throw new Error('QuotaExceededError'); m.set(x.id, structuredClone(x)); }, remove: async (id) => void m.delete(id), clear: async () => m.clear(), ids: async () => [...m.keys()], keys: async () => [...m.keys()] };
  };
  return { liveReplies: { remove: async () => {}, all: async () => [] }, mergeMark: { put: async () => {} }, conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, pics: { keys: async () => [], get: async () => null, put: async () => {} }, kvMove: { keys: async () => [], get: async () => null, put: async () => {} }, gitData: { remove: async () => {} }, vectors: { remove: async () => {} } };
});
vi.mock('../../src/store.js', () => db);

import { fakeFs } from './helpers/fakefs.js';
import { buildBackup, readBackup, applyBackup } from '../../src/backup.js';

const enc = (s) => new TextEncoder().encode(s);
const chat = (id, updatedAt, more = {}) => ({ id, title: id, updatedAt, messages: [{ role: 'user', content: 'words of ' + id }], ...more });
beforeEach(() => {
  globalThis.__ocmFiles = fakeFs();
  for (const t of [db.conversations, db.workspaces]) (t.m.clear(), (t.failOn = null));
});

/** A backup of these chats and files; the database is emptied again. */
async function backupOf(chats, files = {}) {
  for (const c of chats) db.conversations.m.set(c.id, c);
  for (const [id, f] of Object.entries(files)) db.workspaces.m.set(id, { id, files: f });
  const { zip } = await buildBackup({ personas: [] });
  db.conversations.m.clear();
  db.workspaces.m.clear();
  return readBackup(zip);
}

describe('restoring and merging a backup keep what is on the phone', () => {
  it('Replace that fails part of the way keeps the chats that were on the phone', async () => {
    const parsed = await backupOf([chat('b1', 2), chat('b2', 1)]);
    db.conversations.m.set('mine', chat('mine', 50));
    db.workspaces.m.set('mine', { id: 'mine', files: { 'work.txt': { data: enc('my work'), mtime: 1 } } });
    db.conversations.failOn = 'b2'; // the storage fills up at the second chat
    await expect(applyBackup(parsed, 'replace', {})).rejects.toThrow();
    expect([...db.conversations.m.keys()]).toContain('mine');
    expect(db.workspaces.m.get('mine')?.files['work.txt']).toBeTruthy();
  });

  it('Merge keeps a file that is only on this phone (the button says nothing here is deleted)', async () => {
    const parsed = await backupOf([chat('c1', 20)], { c1: { 'shared.txt': { data: enc('a'), mtime: 1 } } });
    db.conversations.m.set('c1', chat('c1', 10));
    db.workspaces.m.set('c1', { id: 'c1', files: { 'shared.txt': { data: enc('a'), mtime: 1 }, 'only-here.txt': { data: enc('mine'), mtime: 2 } } });
    await applyBackup(parsed, 'merge', {});
    expect(Object.keys(db.workspaces.m.get('c1').files)).toContain('only-here.txt');
  });

  it('Merge does not replace a good file with nothing when the zip’s copy is damaged', async () => {
    const parsed = await backupOf([chat('c2', 20)]);
    parsed.ws = async () => ({}); // readBackupFile: every file of the chat failed its checksum
    db.conversations.m.set('c2', chat('c2', 10));
    db.workspaces.m.set('c2', { id: 'c2', files: { 'report.txt': { data: enc('good copy'), mtime: 2 } } });
    await applyBackup(parsed, 'merge', {});
    expect(db.workspaces.m.get('c2')?.files['report.txt']).toBeTruthy();
  });

  it('Merge keeps a chat locked when the newer copy was made without the lock', async () => {
    const parsed = await backupOf([chat('c1', 20)]); // the other phone went on with it
    db.conversations.m.set('c1', chat('c1', 10, { locked: true, lockName: 'Private' }));
    await applyBackup(parsed, 'merge', {});
    expect(db.conversations.m.get('c1').locked).toBe(true);
  });
});
