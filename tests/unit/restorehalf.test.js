// Replace: chats written, the settings do not fit. The phone is "half of each", as after a restore that was cut off there –
// but the mark that holds back the automatic backup is not set.
import { it, expect } from 'vitest';
import fs from 'node:fs';
import './helpers/fakeidb.js';
import * as store from '../../src/store.js';
import { applyBackup } from '../../src/backup.js';
const m = new Map();
globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
const src = fs.readFileSync(new URL('../../src/app/settings.js', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('let restoring = false;\nhooks.restoreRuns'), src.indexOf("$('#restore-merge').onclick"));
it('the settings do not fit: no automatic backup of the mixture', async () => {
  const said = [];
  const half = [];
  const hooks = { moveRuns: () => false, halfRestored: (h) => half.push(h) };
  const pendingRestore = { data: { settings: { personas: [] }, conversations: [{ id: 'b', title: 'b', updatedAt: 1, messages: [] }] }, ws: {} };
  const env = { mergeMark: { done: async () => {} }, hooks, pendingRestore, state: { settings: { personas: [] } }, confirm: () => true, alert: (t) => said.push(t), toast: (t) => said.push(t), gitQuestion: async () => '', fitsHere: async () => true, stopForRestore: async () => {}, applyBackup, ensurePersonas: () => {}, pictures: store.pictures, saveRestoredSettings: async () => { throw new Error('quota full'); }, location: { reload: () => said.push('RELOAD') } };
  const doRestore = new Function(...Object.keys(env), `${fn}; return doRestore;`)(...Object.values(env));
  await doRestore('replace');
  expect(said.join('\n')).toContain('Restored, but not the settings: quota full');
  expect(half).toEqual([true]);
});
