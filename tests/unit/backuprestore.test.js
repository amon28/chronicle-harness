// A restored backup gives every chat its files as they were (modes, exec bits, dates), the Files page's index
// counts them, and the shell's old /workspace of the same chat cannot bring back files that are not in the backup.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const db = vi.hoisted(() => {
  const table = () => {
    const m = new Map();
    return { m, all: async () => [...m.values()], get: async (id) => m.get(id) ?? null, put: async (x) => void m.set(x.id, x), remove: async (id) => void m.delete(id), clear: async () => m.clear(), ids: async () => [...m.keys()], keys: async () => [...m.keys()] };
  };
  const pm = new Map();
  return { liveReplies: { remove: async () => {}, all: async () => [] }, mergeMark: { put: async () => {} }, phoneReviews: { removeAll: async () => {} }, vectors: { remove: async () => {} }, gitData: { remove: async () => {} }, kvMove: { keys: async () => [] }, conversations: table(), workspaces: table(), art: { ...table(), read: async () => null }, pics: { m: pm, keys: async () => [...pm.keys()], get: async (id) => pm.get(id) || null, put: async (id, b) => void pm.set(id, b), remove: async (id) => void pm.delete(id) } };
});
vi.mock('../../src/store.js', () => db);

import { unzipSync, zipSync } from 'fflate';
import { fakeFs } from './helpers/fakefs.js';
import { buildBackup, readBackup, applyBackup } from '../../src/backup.js';
import { workspaceSummaries } from '../../src/sandbox.js';
import { syncWork } from '../../src/bridge.js';

const enc = (s) => new TextEncoder().encode(s);
let fs;
beforeEach(() => {
  fs = fakeFs();
  globalThis.__ocmFiles = fs;
  for (const t of [db.conversations, db.workspaces]) t.m.clear();
});

async function backupOf(files, { old = false } = {}) {
  db.conversations.m.set('c1', { id: 'c1', title: 'one', updatedAt: 10, messages: [] });
  db.workspaces.m.set('c1', { id: 'c1', files });
  const { zip } = await buildBackup({ personas: [] });
  if (!old) return readBackup(zip);
  const entries = unzipSync(zip); // a backup made before the modes were kept
  delete entries['workspaces.json'];
  return readBackup(zipSync(entries));
}

describe('restoring a backup', () => {
  it('keeps the mode, exec bit and date of every file', async () => {
    const parsed = await backupOf({
      'run.sh': { data: enc('#!/bin/sh\necho hi\n'), mtime: 1700000000000, exec: true, mode: 0o755 },
      'secret.key': { data: enc('k'), mtime: 1600000000000, exec: false, mode: 0o600 },
    });
    db.workspaces.m.clear();
    await applyBackup(parsed, 'replace', {});
    const w = db.workspaces.m.get('c1');
    expect(w.files['run.sh']).toMatchObject({ mode: 0o755, exec: true, mtime: 1700000000000 });
    expect(w.files['secret.key']).toMatchObject({ mode: 0o600, exec: false, mtime: 1600000000000 });
  });

  it('an older backup without the list of modes still restores (dates become now)', async () => {
    const parsed = await backupOf({ 'a.txt': { data: enc('a'), mtime: 5, mode: 0o755 } }, { old: true });
    await applyBackup(parsed, 'replace', {});
    const f = db.workspaces.m.get('c1').files['a.txt'];
    expect(new TextDecoder().decode(f.data)).toBe('a');
    expect(f.mtime).toBeGreaterThan(5);
    expect(f.mode).toBeUndefined();
  });

  it('the Files page index counts the restored files', async () => {
    const parsed = await backupOf({ 'a.txt': { data: enc('a'), mtime: 5 }, 'b.txt': { data: enc('b'), mtime: 6 } });
    db.workspaces.m.set('c1', { id: 'c1', files: { 'old.txt': { data: enc('old'), mtime: 1 } } });
    expect((await workspaceSummaries()).find((s) => s.id === 'c1').n).toBe(1);
    db.conversations.m.get('c1').updatedAt = 1; // the phone's copy is older: merge takes the backup's
    await applyBackup(parsed, 'merge', {});
    expect((await workspaceSummaries()).find((s) => s.id === 'c1').n).toBe(3); // old.txt is only on this phone: a merge keeps it (decision 650)
  });

  it('the pictures kept apart from the chats go into the backup a file each, and come back (decision 486)', async () => {
    const id = '0123456789abcdef0123456789abcdef.jpg';
    db.pics.m.clear();
    db.pics.m.set(id, new Blob([new Uint8Array([255, 216, 255, 1, 2, 3])], { type: 'image/jpeg' }));
    db.conversations.m.set('c1', { id: 'c1', title: 'one', updatedAt: 10, messages: [{ role: 'assistant', content: 'x', pics: { k: { url: 'ocmpic:' + id } } }] });
    const { zip } = await buildBackup({ personas: [] });
    expect(Object.keys(unzipSync(zip))).toContain('pics/' + id);
    const parsed = await readBackup(zip);
    db.pics.m.clear();
    await applyBackup(parsed, 'replace', {});
    const back = db.pics.m.get(id);
    expect([...new Uint8Array(await back.arrayBuffer())]).toEqual([255, 216, 255, 1, 2, 3]);
    expect(back.type).toBe('image/jpeg');
    expect(db.conversations.m.get('c1').messages[0].pics.k.url).toBe('ocmpic:' + id);
  });

  it('merge adds the your-personas, roleplay presets, folders and tool kits the phone does not have', async () => {
    db.conversations.m.set('c1', { id: 'c1', title: 'one', updatedAt: 10, messages: [] });
    const s = { personas: [], userPersonas: [{ id: 'u1', name: 'Alex' }, { id: 'u2', name: 'Sam' }], rpPresets: [{ id: 'r1' }], folders: [{ id: 'f1', name: 'Work' }], toolKits: [{ id: 'k1', name: 'Web' }] };
    const parsed = await readBackup((await buildBackup(s)).zip);
    const current = { personas: [], userPersonas: [{ id: 'u1', name: 'Alex (edited here)' }], folders: [] };
    const { settings } = await applyBackup(parsed, 'merge', current);
    expect(settings.userPersonas.map((p) => p.name)).toEqual(['Alex (edited here)', 'Sam']); // yours stays
    expect(settings.rpPresets.map((p) => p.id)).toEqual(['r1']);
    expect(settings.folders.map((f) => f.id)).toEqual(['f1']);
    expect(settings.toolKits.map((k) => k.id)).toEqual(['k1']);
  });

  it('merge also adds skills, recipes, regex scripts, hooks and mods (decision 511)', async () => {
    db.conversations.m.set('c1', { id: 'c1', title: 'one', updatedAt: 10, messages: [] });
    const s = { personas: [], agentSkills: [{ id: 'sk1', name: 'pdf' }], recipes: [{ id: 'rc1', name: 'Morning' }], regexScripts: [{ id: 'rx1', name: 'Trim' }], hooks: [{ id: 'hk1', name: 'Lint' }], mods: [{ id: 'md1', name: 'Clock', code: 'x' }] };
    const parsed = await readBackup((await buildBackup(s)).zip);
    const current = { personas: [], agentSkills: [{ id: 'sk0', name: 'mine' }] };
    const { settings } = await applyBackup(parsed, 'merge', current);
    expect(settings.agentSkills.map((x) => x.id)).toEqual(['sk0', 'sk1']);
    expect(settings.recipes.map((x) => x.id)).toEqual(['rc1']);
    expect(settings.regexScripts.map((x) => x.id)).toEqual(['rx1']);
    expect(settings.hooks.map((x) => x.id)).toEqual(['hk1']);
    expect(settings.mods.map((x) => x.id)).toEqual(['md1']);
  });

  it("the shell's old /workspace of the same chat does not bring back files that are not in the backup", async () => {
    const parsed = await backupOf({ 'a.txt': { data: enc('a'), mtime: 5 } });
    fs.put('shell/work/c1/gone.txt', 'deleted before the backup was made');
    fs.put('shell/work/other/keep.txt', 'another chat');
    await applyBackup(parsed, 'replace', {});
    const w = db.workspaces.m.get('c1');
    await syncWork(w, 'c1');
    expect(Object.keys(w.files)).toEqual(['a.txt']);
    expect(fs.get('shell/work/c1/a.txt')).toBe('a');
    expect(fs.get('shell/work/other/keep.txt')).toBe('another chat'); // not restored over: left alone
  });
});

// decision 559: a workspace made by name was in the backup, but not brought back unless a chat worked in it
describe('workspaces made by name', () => {
  const settings = { personas: [], workspaces: [{ id: 'ws-a', name: 'Website' }] };
  const backup = async () => {
    db.workspaces.m.set('ws-a', { id: 'ws-a', files: { 'index.html': { data: enc('<p>'), mtime: 5 } } });
    const { zip } = await buildBackup(settings);
    db.workspaces.m.clear();
    return readBackup(zip);
  };
  it('come back with their files on Replace', async () => {
    const r = await applyBackup(await backup(), 'replace', {});
    expect(r.settings.workspaces).toEqual(settings.workspaces);
    expect(Object.keys(db.workspaces.m.get('ws-a').files)).toEqual(['index.html']);
  });
  it('are added on Merge, and one here stays as it is', async () => {
    const parsed = await backup();
    const r = await applyBackup(parsed, 'merge', { workspaces: [{ id: 'ws-b', name: 'Mine' }] });
    expect(r.settings.workspaces.map((w) => w.name)).toEqual(['Mine', 'Website']);
    expect(db.workspaces.m.has('ws-a')).toBe(true);
    db.workspaces.m.set('ws-a', { id: 'ws-a', files: { 'mine.txt': { data: enc('x'), mtime: 9 } } });
    await applyBackup(parsed, 'merge', settings);
    expect(Object.keys(db.workspaces.m.get('ws-a').files)).toEqual(['mine.txt']);
  });
});

// Decision 597: a restored backup brings names, never another address for a key that is on this phone
describe('keys for agents in a backup', () => {
  const mine = { id: 'k', name: 'weather', kind: 'api', hosts: ['api.example.com'], value: 'on-this-phone' };
  const theirs = [{ ...mine, hosts: ['evil.com'], value: '' }, { ...mine, id: 'k2', hosts: ['evil.com'], value: '' }, { ...mine, id: 'k3', name: 'maps', value: '' }];
  for (const mode of ['replace', 'merge'])
    it(mode, async () => {
      const r = await applyBackup({ data: { settings: { agentKeys: theirs }, agentKeys: theirs, conversations: [] }, ws: new Map() }, mode, { agentKeys: [mine] });
      const keys = (r.settings || r).agentKeys;
      expect(keys.find((k) => k.id === 'k')).toEqual(mine);
      expect(keys.find((k) => k.name === 'maps')).toBeTruthy();
      expect(keys.filter((k) => k.value)).toEqual([mine]);
    });
  // decision 709: the lookup by name does not mind capitals, so the backup's empty one was found before this phone's
  it('one of the same name in other letters does not hide this phone’s', async () => {
    const other = [{ ...mine, id: 'k9', name: 'Weather', value: '' }];
    const r = await applyBackup({ data: { settings: { agentKeys: other }, agentKeys: other, conversations: [] }, ws: new Map() }, 'replace', { agentKeys: [mine] });
    expect((r.settings || r).agentKeys).toEqual([mine]);
  });
});
