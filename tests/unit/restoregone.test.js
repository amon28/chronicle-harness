// The picked backup goes away (Android cleared the app's cache), or one file of it cannot be read, when the chats are written already
import { it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import './helpers/fakeidb.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import { applyBackup, buildBackup, readBackupFile } from '../../src/backup.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const enc = (t) => new TextEncoder().encode(t);
const src = fs.readFileSync(new URL('../../src/app/settings.js', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('let restoring = false;\nhooks.restoreRuns'), src.indexOf("$('#restore-merge').onclick"));
/** file whose reads fail while bad(from,to) */
const file = (zip) => { const f = { bad: () => false, size: zip.length, slice: (a = 0, b = zip.length) => ({ arrayBuffer: async () => { if (f.bad(a, b)) throw new Error('NotReadable'); return zip.slice(a, b).buffer; } }), arrayBuffer: async () => zip.slice().buffer }; return f; };
async function restore(parsed, mode, { onSaved = () => {}, restoreHistory = async () => 0 } = {}) {
  const out = { said: [], half: [], saved: null };
  const hooks = { moveRuns: () => false, halfRestored: (h) => out.half.push(h) };
  const env = { fitsHere: async () => true, mergeMark: { done: async () => {} }, hooks, pendingRestore: parsed, state: { settings: { personas: [{ id: 'phone' }] } }, confirm: () => true, alert: (t) => out.said.push(t), toast: (t) => out.said.push(t), gitQuestion: async () => '', stopForRestore: async () => {}, applyBackup, ensurePersonas: () => {}, pictures: store.pictures, restoreHistory, someNames: String, saveRestoredSettings: async (s) => { out.saved = s.personas.map((p) => p.id); }, location: { reload: () => out.said.push('RELOAD') }, setTimeout: (f) => f() };
  await new Function(...Object.keys(env), `${fn}; return doRestore;`)(...Object.values(env))(mode);
  return out;
}
async function phone(everything) {
  for (const id of await store.conversations.ids()) await store.conversations.remove(id);
  for (const id of await store.workspaces.ids()) await sandbox.deleteWorkspace(id);
  for (const id of await store.pics.keys()) await store.pics.remove(id);
  await store.conversations.put({ id: 'b1', title: 'b', updatedAt: 5, messages: [{ role: 'user', content: 'backup' }] });
  await store.workspaces.put({ id: 'b1', files: { 'a.txt': { data: enc('aaaa'), mtime: 1 }, 'big.bin': { data: crypto.getRandomValues(new Uint8Array(5000)), mtime: 1 } } });
  if (everything === 'pics') await store.pics.put('0123456789abcdef0123456789abcdef.png', new Blob([new Uint8Array(3000)], { type: 'image/png' }));
  if (everything === 'git') await store.kvMove.put('git:b1', { commits: [1, 2, 3] });
  const { zip } = await buildBackup({ personas: [{ id: 'bk' }] }, { everything: everything === 'git' });
  for (const id of await store.pics.keys()) await store.pics.remove(id);
  if (everything === 'git') await store.kvMove.put('git:b1', 'old one');
  await store.conversations.remove('b1'); await sandbox.deleteWorkspace('b1');
  await store.conversations.put({ id: 'mine', title: 'mine', updatedAt: 1, messages: [{ role: 'user', content: 'only here' }] });
  return file(zip);
}
beforeEach(() => vi.restoreAllMocks());
it('A: cache cleared after the chats are written, before the pictures', async () => {
  const f = await phone('pics');
  const parsed = await readBackupFile(f);
  expect(Object.keys(parsed.pics)).toHaveLength(1);
  const rm = store.conversations.remove;
  vi.spyOn(store.conversations, 'remove').mockImplementation(async (id) => { await rm(id); f.bad = () => true; });
  const r = await restore(parsed, 'replace');
  expect(await store.conversations.ids()).toEqual(['b1']);
  expect(r.saved).toEqual(['bk']); // the settings all the same, and the picture is named
  expect(r.said.join('\n')).toMatch(/1 file was damaged in the backup and left out:\n\n.*0123456789abcdef.* could not be read/);
  expect(r.said.join('\n')).not.toMatch(/No chat of this phone was deleted/);
});
it('B: Export everything, gone before the git histories', async () => {
  const f = await phone('git');
  const parsed = await readBackupFile(f);
  expect(Object.keys(parsed.extra.kv)).toContain('git:b1');
  const rm = store.conversations.remove;
  vi.spyOn(store.conversations, 'remove').mockImplementation(async (id) => { await rm(id); f.bad = () => true; });
  const r = await restore(parsed, 'replace');
  expect(r.saved).toEqual(['bk']);
  expect(r.said.join('\n')).toMatch(/left out/); // said, not silent
});
it('C: one file of the backup cannot be read, the rest can', async () => {
  const f = await phone('');
  const parsed = await readBackupFile(f);
  f.bad = (a, b) => b - a > 4000; // e.g. no memory for one big file
  const r = await restore(parsed, 'replace');
  expect(await store.conversations.ids()).toEqual(['b1']);
  expect(Object.keys((await store.workspaces.get('b1')).files)).toEqual(['a.txt']);
  expect(r.said.join('\n')).toMatch(/big\.bin could not be read/);
});
it('D: the rest fails after the chats are written: said so, and no automatic backup of the mixture', async () => {
  const f = await phone('');
  const parsed = await readBackupFile(f);
  parsed.history = { pictures: [{ id: 'x', file: 'pictures/x.png' }], get: async (n) => { throw Object.assign(new Error('the backup file cannot be read any more'), { unread: true }); } };
  const { restoreHistory } = { restoreHistory: async (h) => { let n = 0; for (const r of h.pictures) { const b = await h.get(r.file); if (b) n++; } return n; } };
  const r = await restore(parsed, 'replace', { restoreHistory });
  expect(r.half).toEqual([true]);
  expect(r.said.join('\n')).toMatch(/Restored, but not the settings/);
});
