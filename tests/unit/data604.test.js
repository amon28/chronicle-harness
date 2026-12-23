// Decision 604: a review of the user's data – nothing here may be lost or written over without a word. The database is a
// small in-memory one, slow or failing on request.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ctl } from './helpers/fakeidb.js';
import { fakeFs } from './helpers/fakefs.js';
import { unzipSync, strFromU8 } from 'fflate';
import { pictures, pics, workspaces } from '../../src/store.js';
import { storePic, sweepPics } from '../../src/picstore.js';
import { getWorkspace, workspaceSummaries, wsDelete, wsPut } from '../../src/sandbox.js';
import { oldBackups, writeBackupZip } from '../../src/backupzip.js';
import { idbSource } from '../../src/backupsource.js';
import { applyBackup, backupHead, buildBackup, withoutSecrets } from '../../src/backup.js';
import { isTempId, keptTemp, setTempIds } from '../../src/tempchats.js';
import { logError, readLog } from '../../src/errorlog.js';

const ls = new Map();
globalThis.localStorage = { get length() { return ls.size; }, key: (i) => [...ls.keys()][i], getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
const enc = (s) => new TextEncoder().encode(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
beforeEach(() => {
  globalThis.__ocmFiles = fakeFs();
  setTempIds([]);
});
afterEach(() => {
  ctl.delay = 0;
  vi.restoreAllMocks();
});

describe('the daily clean-up of chat pictures', () => {
  it('leaves the Image Studio’s history alone, and still deletes a chat picture nothing refers to', async () => {
    const id = '0mabc12340z0z';
    await pictures.put({ id, at: 1, params: { prompt: 'a cat' } }, new Blob([new Uint8Array(5000)], { type: 'image/png' }), 'data:thumb');
    const orphan = 'a'.repeat(32) + '.png';
    await pics.put(orphan, new Blob([new Uint8Array(5000)]));
    const ref = await storePic('data:image/png;base64,' + btoa('x'.repeat(5000))); // made in this run: its chat may not be saved yet
    expect(await sweepPics(async () => new Set())).toBe(1);
    expect(await pictures.file(id)).toBeTruthy();
    expect(await pics.get(orphan)).toBeNull();
    expect(await pics.get(ref.slice(7))).toBeTruthy();
  });
  it('and the history is not in the backup (decision 320), made here or by the worker', async () => {
    await pictures.put({ id: '0mzzz00000000', at: 1 }, new Blob([new Uint8Array(5000)]));
    const kept = 'b'.repeat(32) + '.png';
    await pics.put(kept, new Blob([new Uint8Array(5000)]));
    const names = (zip) => Object.keys(unzipSync(zip)).filter((n) => n.startsWith('pics/'));
    expect(names((await buildBackup({ personas: [] })).zip)).toContain('pics/' + kept);
    expect(names((await buildBackup({ personas: [] })).zip).some((n) => n.includes('0m'))).toBe(false);
    // the worker's own reading of the database lists them all; the zip leaves them out
    const src = idbSource({ transaction: () => ({ objectStore: () => ({ getAllKeys: () => later(['pic:0mzzz00000000', 'pic:' + kept]), getAll: () => later([]), get: () => later(new Blob([new Uint8Array(9)])) }) }) });
    const parts = [];
    await writeBackupZip({ ...src, wsIds: async () => [], artKeys: async () => [] }, { head: { app: 'chronicle' } }, async (c) => void parts.push(c));
    expect(names(join(parts))).toEqual(['pics/' + kept]);
  });
});
const later = (result) => {
  const r = { result };
  queueMicrotask(() => r.onsuccess?.());
  return r;
};
const join = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
};

describe('a chat’s files', () => {
  it('a read that fails is not an empty workspace: the files stay, the caller is told', async () => {
    await workspaces.put({ id: 'r1', files: { 'essay.md': { data: enc('important'), mtime: 1 } } });
    const get = vi.spyOn(workspaces, 'get').mockRejectedValue(new Error('read failed'));
    await expect(getWorkspace('r1')).rejects.toThrow('read failed');
    // the Files page does not note it down as empty either
    expect((await workspaceSummaries()).some((s) => s.id === 'r1')).toBe(false);
    get.mockRestore();
    expect((await workspaceSummaries()).some((s) => s.id === 'r1')).toBe(true);
    const w = await getWorkspace('r1');
    wsPut(w, 'note.txt', 'n');
    await wait(500);
    expect(Object.keys((await workspaces.get('r1')).files).sort()).toEqual(['essay.md', 'note.txt']);
  });
  it('one read that fails once is read again', async () => {
    await workspaces.put({ id: 'r2', files: { 'essay.md': { data: enc('important'), mtime: 1 } } });
    vi.spyOn(workspaces, 'get').mockRejectedValueOnce(new Error('read failed'));
    expect(Object.keys((await getWorkspace('r2')).files)).toEqual(['essay.md']);
  });
  it('a file deleted while a save is still running does not come back', async () => {
    const w = await getWorkspace('s1');
    wsPut(w, 'keep.txt', 'k');
    await wait(500);
    ctl.delay = 700;
    wsPut(w, 'tmp.bin', 't');
    await wait(400); // that save is being written
    wsDelete(w, 'tmp.bin');
    await wait(2600);
    ctl.delay = 0;
    expect(Object.keys((await workspaces.get('s1')).files)).toEqual(['keep.txt']);
  });
});

describe('a backup that did not go well', () => {
  const big = () => Uint8Array.from({ length: 700000 }, () => Math.random() * 256);
  const ids = ['a', 'b', 'c', 'd'].map((c) => c.repeat(32) + '.jpg');
  const src = (over = {}) => ({ chatIds: async () => [], chat: async () => null, wsIds: async () => [], ws: async () => null, artKeys: async () => ['p1', 'p2'], art: async () => 'data:x', picKeys: async () => ids, pic: async () => big(), ...over });
  const head = { app: 'chronicle', version: 1, settings: {} };
  it('one picture that cannot be read is left out and counted, the others are in it', async () => {
    const parts = [];
    const pic = async (id) => (id === ids[1] ? Promise.reject(new Error('unreadable')) : big());
    const art = async (id) => (id === 'p1' ? Promise.reject(new Error('unreadable')) : 'data:x');
    const { stats } = await writeBackupZip(src({ pic, art }), { head }, async (c) => void parts.push(c));
    const names = Object.keys(unzipSync(join(parts)));
    expect(names).toEqual(expect.arrayContaining(['art/p2.txt', ...[0, 2, 3].map((i) => 'pics/' + ids[i])]));
    expect(names).not.toContain('pics/' + ids[1]);
    expect(stats.picturesUnread).toBe(2);
  });
  it('a write that fails while the pictures go in fails the backup', async () => {
    let n = 0;
    const sink = async () => {
      if (++n === 1) throw new Error('disk full');
    };
    await expect(writeBackupZip(src(), { head }, sink)).rejects.toThrow('disk full');
  });
  it('the last whole backup is not cleared away for ones with pictures missing', () => {
    const names = [5, 1, 4, 2, 3].map((d) => `chronicle-backup-2026-12-0${d}-1000.zip`);
    expect(oldBackups(names, 3)).toEqual(['chronicle-backup-2026-12-01-1000.zip', 'chronicle-backup-2026-12-02-1000.zip']);
    expect(oldBackups(names, 3, 'chronicle-backup-2026-12-02-1000.zip')).toEqual(['chronicle-backup-2026-12-01-1000.zip']);
    expect(oldBackups(names, 9)).toEqual([]);
  });
});

describe('secrets in a backup', () => {
  const settings = () => ({ personas: [], proxyUrl: 'https://alex:hunter22@proxy.example/x', automation: [{ name: 'Tasker', token: 'TOKEN-ALEX-1', package: 'p' }, { name: 'Other', token: 'TOKEN-ALEX-2' }] });
  it('without “Include API keys”: no automation token, no login in the proxy address; with it, as they are', () => {
    const plain = backupHead(settings()).settings;
    expect(JSON.stringify(plain)).not.toMatch(/TOKEN-ALEX|hunter22|alex:/);
    expect(plain.automation.map((c) => c.name)).toEqual(['Tasker', 'Other']);
    expect(plain.proxyUrl).toBe('https://proxy.example/x');
    expect(withoutSecrets({ proxyUrl: 'https://proxy.example/a@b' }).proxyUrl).toBe('https://proxy.example/a@b');
    expect(backupHead(settings(), { includeKeys: true }).settings).toEqual(settings());
    expect(backupHead(settings(), { everything: true }).settings).toEqual(settings());
  });
  it('Replace keeps this phone’s tokens by name; a caller without one is not kept', async () => {
    const data = { settings: backupHead(settings()).settings, conversations: [] };
    const { settings: s } = await applyBackup({ data, ws: {} }, 'replace', { automation: [{ name: 'Tasker', token: 'HERE', package: 'p' }], proxyUrl: 'https://alex:hunter22@proxy.example/x' });
    expect(s.automation).toEqual([{ name: 'Tasker', token: 'HERE', package: 'p' }]);
    expect(s.proxyUrl).toBe('https://alex:hunter22@proxy.example/x');
    // a backup with keys brings its own
    const full = await applyBackup({ data: { settings: settings(), conversations: [] }, ws: {} }, 'replace', {});
    expect(full.settings.automation.map((c) => c.token)).toEqual(['TOKEN-ALEX-1', 'TOKEN-ALEX-2']);
  });
});

describe('Restore › Merge', () => {
  it('adds your endpoints and PC agents too, and leaves the ones here as they are', async () => {
    const b = { providers: [{ id: 'pv1', name: 'Mine' }, { id: 'pv2', name: 'Old name' }], acpAgents: [{ id: 'a1', name: 'PC' }, { id: 'acp_claude_phone', phone: true, url: 'http://127.0.0.1:1' }], pcFiles: [{ id: 'f1' }], pcServers: [{ id: 's1' }], packs: [{ id: 'k1' }] };
    const { settings: s } = await applyBackup({ data: { settings: b, conversations: [] }, ws: {} }, 'merge', { personas: [], memories: [], providers: [{ id: 'pv2', name: 'Here', apiKey: 'k' }] });
    expect(s.providers).toEqual([{ id: 'pv2', name: 'Here', apiKey: 'k' }, { id: 'pv1', name: 'Mine' }]);
    expect(s.acpAgents.map((a) => a.id)).toEqual(['a1']); // Claude Code in Linux is set up on each phone
    for (const k of ['pcFiles', 'pcServers', 'packs']) expect(s[k]).toHaveLength(1);
  });
});

describe('a temporary chat leaves nothing behind', () => {
  it('its files and lorebook are not in a backup made while it is open – unless an ordinary chat works in them', async () => {
    setTempIds(['t1', 't2']);
    const src = { chatIds: async () => ['c1'], chat: async () => ({ id: 'c1', workspace: 't2', messages: [] }), wsIds: async () => ['c1', 't1', 't2'], ws: async () => ({ files: { 'a.txt': { data: enc('a'), mtime: 1 } } }), artKeys: async () => [] };
    const parts = [];
    await writeBackupZip(src, { head: { app: 'chronicle' }, temp: ['t1', 't2'] }, async (c) => void parts.push(c));
    const z = unzipSync(join(parts));
    expect(Object.keys(z).filter((n) => n.startsWith('workspaces/'))).toEqual(['workspaces/c1/a.txt', 'workspaces/t2/a.txt']);
    expect(strFromU8(z['workspaces.json'])).not.toContain('t1');
    expect(backupHead({ lorebooks: [{ id: 'l1', chatId: 't1' }, { id: 'l2' }] }).settings.lorebooks.map((b) => b.id)).toEqual(['l2']);
    await workspaces.put({ id: 't1', files: { 'secret.txt': { data: enc('s'), mtime: 1 } } });
    expect(Object.keys(unzipSync((await buildBackup({ personas: [] })).zip)).some((n) => n.includes('t1'))).toBe(false);
  });
  it('its title – the start of what you wrote – is not in the error log, also just after leaving it', () => {
    setTempIds(['t9']);
    logError('reply', 'A new session for "My diary of today": gone', { conv: 't9', title: 'My diary of today' });
    setTempIds([]);
    logError('reply', 'Stopped', { conv: 't9', title: 'My diary of today' });
    expect(JSON.stringify(readLog())).not.toContain('My diary');
    expect(readLog()[0]).toMatchObject({ conv: 't9' });
    keptTemp('t9');
    expect(isTempId('t9')).toBe(false);
    logError('reply', 'Later', { conv: 't9', title: 'Kept chat' });
    expect(readLog()[0].title).toBe('Kept chat');
  });
});
