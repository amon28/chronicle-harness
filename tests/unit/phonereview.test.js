import { describe, it, expect, beforeEach, vi } from 'vitest';
import { collectShell, phoneTurnedDown, prepareShell, LIMITS } from '../../src/bridge.js';
import * as realFs from '../../src/shellfs.js';
import { putPhoneBack } from '../../src/sandbox.js';
import { runPhoneTool } from '../../src/phonetools.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (u8) => new TextDecoder().decode(u8);
const b64 = (u8) => Buffer.from(u8).toString('base64');
const unB64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));

/** A stand-in for @capacitor/filesystem: the app's private files dir, as a map. */
function fakeFs() {
  const files = new Map(); // /data/<path> -> { bytes, mtime }
  const dirs = new Set(['/data']);
  let clock = 1000;
  let readFiles = 0;
  const abs = (p) => '/data/' + String(p).replace(/^\/+/, '');
  const ensure = (p) => {
    const parts = p.split('/');
    let cur = '';
    for (const s of parts.slice(1, -1)) {
      cur += '/' + s;
      dirs.add(cur);
    }
  };
  return {
    files,
    dirs,
    readCount: () => readFiles,
    get(p) {
      const f = files.get(abs(p));
      return f ? dec(f.bytes) : undefined;
    },
    put(p, s) {
      ensure(abs(p));
      files.set(abs(p), { bytes: enc(s), mtime: ++clock });
    },
    async mkdir({ path }) {
      dirs.add(abs(path));
    },
    async getUri({ path }) {
      return { uri: 'file://' + abs(path) };
    },
    async readdir({ path }) {
      const dir = abs(path);
      const out = new Map();
      for (const d of dirs) {
        if (!d.startsWith(dir + '/')) continue;
        const rest = d.slice(dir.length + 1);
        if (!rest || rest.includes('/')) continue;
        out.set(rest, { name: rest, type: 'directory', size: 0, mtime: 0 });
      }
      for (const [p, f] of files) {
        if (!p.startsWith(dir + '/')) continue;
        const rest = p.slice(dir.length + 1);
        if (rest.includes('/')) continue;
        out.set(rest, { name: rest, type: 'file', size: f.bytes.length, mtime: f.mtime });
      }
      if (!out.size && !dirs.has(dir)) throw new Error('ENOENT ' + dir);
      return { files: [...out.values()] };
    },
    async readFile({ path }) {
      readFiles++;
      const f = files.get(abs(path));
      if (!f) throw new Error('ENOENT ' + path);
      return { data: b64(f.bytes) };
    },
    async writeFile({ path, data }) {
      ensure(abs(path));
      files.set(abs(path), { bytes: unB64(data), mtime: ++clock });
    },
    async appendFile({ path, data }) {
      const f = files.get(abs(path));
      if (!f) throw new Error('ENOENT ' + path);
      const add = unB64(data);
      const merged = new Uint8Array(f.bytes.length + add.length);
      merged.set(f.bytes);
      merged.set(add, f.bytes.length);
      files.set(abs(path), { bytes: merged, mtime: ++clock });
    },
    async rename({ from, to }) {
      const f = files.get(abs(from));
      if (!f) throw new Error('ENOENT ' + from);
      ensure(abs(to));
      files.set(abs(to), f);
      files.delete(abs(from));
    },
    async stat({ path }) {
      const f = files.get(abs(path));
      if (!f) throw new Error('ENOENT');
      return { size: f.bytes.length, mtime: f.mtime };
    },
    async deleteFile({ path }) {
      files.delete(abs(path));
    },
    async rmdir({ path }) {
      const dir = abs(path);
      for (const p of [...files.keys()]) if (p.startsWith(dir + '/')) files.delete(p);
      for (const d of [...dirs]) if (d.startsWith(dir)) dirs.delete(d);
    },
  };
}

let fs;
let modes;
const workspace = (id = 'c1') => ({ id, files: {}, shellState: {} });

beforeEach(() => {
  fs = fakeFs();
  globalThis.__ocmFiles = fs;
  modes = new Map(); // '/data/<path>' -> mode, as the FileMode plugin reports it
  globalThis.__ocmMode = {
    stat: async ({ path }) => {
      const m = modes.get('/data/' + path);
      return { exists: true, ...(m === undefined ? {} : { mode: m }), executable: ((m || 0) & 0o111) !== 0 };
    },
    modes: async ({ path }) => {
      const base = '/data/' + path + '/';
      const files = {};
      for (const [p, m] of modes) if (p.startsWith(base)) files[p.slice(base.length)] = m;
      return { files };
    },
    chmod: async ({ path, mode }) => {
      modes.set('/data/' + path, mode);
      return { mode };
    },
  };
});


const A = { uri: 'content://a', name: 'A' };
const B = { uri: 'content://b', name: 'B' };
let w, folder, mode, fails, disks, dates, stage, log, hide, gate;
const put = (f, p, s) => ((disks[f.uri][p] = enc(s)), (dates[f.uri + p] = (dates[f.uri + p] || 2000) + 1000));
const on = (f, p) => (disks[f.uri][p] ? dec(disks[f.uri][p]) : undefined);
const all = (f) => Object.fromEntries(Object.entries(disks[f.uri]).map(([p, b]) => [p, dec(b)]));
const shell = (p, s) => fs.put('shell/phone/c1/' + p, s);
const inShell = (p) => fs.get('shell/phone/c1/' + p);
const ctx = (over = {}) => ({ convId: 'c1', workspace: w, phone: { folder: () => folder, mode: () => mode, stage, log, ...over } });
const before = (c = ctx()) => prepareShell({ w, ctx: c, convId: 'c1', mount: { mode: 'mirror', folder: c.phone.folder(), workHost: '' } });
const after = (c = ctx()) => collectShell({ w, ctx: c, convId: 'c1', mode: 'mirror' });
const command = async (run = () => {}) => {
  const b = await before();
  await run();
  const a = await after();
  w.phoneState = structuredClone(w.phoneState);
  return { before: b.note, after: a.note };
};
beforeEach(async () => {
  w = workspace(); folder = A; mode = 'auto'; fails = false; stage = new Map(); log = []; hide = () => false; gate = null;
  disks = { [A.uri]: {}, [B.uri]: {} }; dates = {};
  globalThis.__ocmPhoneFolder = {
    list: async ({ uri, max }) => ({ entries: Object.entries(disks[uri]).filter(([p]) => !hide(p)).map(([p, d]) => ({ path: p, isDir: false, size: d.length, mtime: dates[uri + p] })).slice(0, max) }),
    read: async ({ uri, path }) => { await gate?.(path); if (!disks[uri][path]) throw new Error('No such file: ' + path); return { base64: b64(disks[uri][path]) }; },
    write: async ({ uri, path, base64 }) => { if (fails) { if (disks[uri][path]) dates[uri + path] += 1000; throw new Error("Couldn't write: no space"); } put({ uri }, path, dec(unB64(base64))); return {}; },
    exists: async ({ uri, path }) => ({ exists: !!disks[uri][path], isDir: false, size: disks[uri][path]?.length || 0 }),
    localPath: async () => ({}),
  };
});

describe('the picked folder, what a review found', () => {
  it('1a switch A -> B while a change for A is pending: it must not go over B\'s own file of that name', async () => {
    put(A, 'notes.md', 'A old'); put(B, 'notes.md', 'B: something else');
    await command();
    fails = true; await command(() => shell('notes.md', 'A changed')); fails = false;
    folder = B;
    await command();
    expect(on(B, 'notes.md')).toBe('B: something else');
  });
  it('1b a command that runs while the folder is switched: its change to A must not go over B', async () => {
    put(A, 'notes.md', 'A old'); put(B, 'notes.md', 'B: something else');
    await command();
    await before(); shell('notes.md', 'A changed'); shell('made-for-A.txt', 'x');
    folder = B;
    await after();
    expect(all(B)).toEqual({ 'notes.md': 'B: something else' });
  });
  it('2 a file past the listing limit is not saved over', async () => {
    const keep = LIMITS.phoneFiles; LIMITS.phoneFiles = 2;
    try {
      put(A, 'a', '1'); put(A, 'b', '2'); put(A, 'log.txt', 'years of notes');
      await command(() => shell('log.txt', (inShell('log.txt') || '') + 'one line'));
      expect(on(A, 'log.txt')).toContain('years of notes');
    } finally { LIMITS.phoneFiles = keep; }
  });
  it('2b a file past the limit that was synced before, changed on the phone and in the shell', async () => {
    const keep = LIMITS.phoneFiles;
    try {
      put(A, 'a', '1'); put(A, 'b', '2'); put(A, 'log.txt', 'v1');
      await command();
      LIMITS.phoneFiles = 2; put(A, 'log.txt', 'v2 by the user');
      await command(() => shell('log.txt', inShell('log.txt') + ' shell'));
      expect(Object.values(all(A)).join()).toContain('v2 by the user');
    } finally { LIMITS.phoneFiles = keep; }
  });
  it('3 a listing that leaves out a file (a subfolder that did not answer) is not saved over', async () => {
    put(A, 'sub/log.txt', 'years of notes'); await command();
    hide = (p) => p.startsWith('sub/');
    await command(() => shell('sub/log.txt', (inShell('sub/log.txt') || '') + 'one line'));
    expect(on(A, 'sub/log.txt')).toContain('years of notes');
  });
  it('4 changed on the phone while the command runs, and by the command', async () => {
    put(A, 'a.txt', 'old'); await command();
    await command(() => { put(A, 'a.txt', 'by the user meanwhile'); shell('a.txt', 'by the command'); });
    await command();
    expect(Object.values(all(A)).join() + inShell('a.txt')).toContain('by the command');
    expect(Object.values(all(A)).join()).toContain('by the user meanwhile');
  });
  it('4b a new file of the same name made on the phone while the command runs', async () => {
    await command(() => { put(A, 'n.txt', 'by the user meanwhile'); shell('n.txt', 'by the command'); });
    expect(Object.values(all(A)).join()).toContain('by the user meanwhile');
  });
  it('5 a listing of the shell\'s copy that failed once must not forget a pending change', async () => {
    put(A, 'a.txt', 'old'); await command();
    fails = true; await command(() => shell('a.txt', 'the change'));
    // a command after which Android could not list all of it (FileModePlugin says so in .incomplete)
    await before(); const m = globalThis.__ocmMode.modes; globalThis.__ocmMode.modes = async () => ({ files: {}, info: {}, incomplete: 'could not read the top directory' });
    expect((await realFs.listTree('phone/c1')).incomplete).toBeTruthy(); await after(); globalThis.__ocmMode.modes = m;
    put(A, 'a.txt', 'edited by the user');
    fails = false; await command();
    expect(Object.values(all(A)).join()).toContain('the change');
  });
  it('5b the listing before a command stops early: a pending change is not replaced', async () => {
    put(A, 'a.txt', 'old'); await command();
    fails = true; await command(() => shell('a.txt', 'the change')); fails = false;
    put(A, 'a.txt', 'edited by the user');
    const m = globalThis.__ocmMode.modes; globalThis.__ocmMode.modes = async () => ({ files: {}, info: {}, incomplete: 'more than 20,000 files' });
    await before(); globalThis.__ocmMode.modes = m;
    expect(inShell('a.txt')).toBe('the change');
  });
  it('6 a change in a folder called target/venv/.git: saved, or said', async () => {
    put(A, 'target/plan.txt', 'old'); await command();
    const r = await command(() => shell('target/plan.txt', 'the change'));
    expect(r.after).toMatch(/changed in the shell and NOT saved to the phone .*: target\/plan\.txt/);
    expect((await command()).after).not.toMatch(/NOT saved/); // said once
  });
  it('6b ... and the phone\'s next version replaces it without a word', async () => {
    put(A, 'target/plan.txt', 'old'); await command();
    await command(() => shell('target/plan.txt', 'the change'));
    put(A, 'target/plan.txt', 'user'); await command();
    expect(JSON.stringify([...fs.files.values()].map((f) => dec(f.bytes))) + JSON.stringify(all(A))).toContain('the change');
  });
  it('7 a running job writes while a slow phone file is read before another command', async () => {
    put(A, 'a.txt', 'a1'); put(A, 'job.txt', 'j1'); await command();
    put(A, 'a.txt', 'a2 new'); put(A, 'job.txt', 'j1'); // only its date
    gate = async (p) => { if (p === 'job.txt') { gate = null; shell('job.txt', 'the running job\'s work'); } };
    await command();
    expect(inShell('job.txt')).toBe('the running job\'s work');
  });
  it('8 a read-only helper / side chat in between: a pending change of the chat stays pending', async () => {
    put(A, 'a.txt', 'old'); await command();
    fails = true; await command(() => shell('a.txt', 'the change')); fails = false;
    mode = 'readonly'; await command(); mode = 'auto';
    put(A, 'a.txt', 'edited by the user'); await command();
    expect(Object.values(all(A)).join() + inShell('a.txt')).toContain('the change');
  });
  it('8b a big file made by the chat, a read-only side question ends first: it is still saved by the chat', async () => {
    const keep = LIMITS.phoneFile; LIMITS.phoneFile = 8;
    globalThis.__ocmPhoneFolder.exportLinuxFile = async ({ guest, path }) => { const s = fs.get('shell/' + guest); put(A, path, s); return { bytes: s.length }; };
    try {
      await before();
      shell('rec.mp4', 'a long recording');
      const side = ctx({ mode: () => 'readonly' }); await before(side);
      await after();
      await command();
      expect(on(A, 'rec.mp4')).toBe('a long recording');
    } finally { LIMITS.phoneFile = keep; }
  });
  it('9 review mode: staged by a job/watch whose stage nobody shows: offered again or said', async () => {
    mode = 'ask'; put(A, 'a.txt', 'old'); await command();
    await before(); shell('a.txt', 'the change'); await after(ctx({ stage: new Map() })); // the turn is over, its map is not looked at
    await command();
    expect(stage.has('a.txt')).toBe(true);
  });
  it('9b review mode, app closed before the review; the user edits the file on the phone', async () => {
    mode = 'ask'; put(A, 'a.txt', 'old'); await command(() => shell('a.txt', 'the change')); stage.clear();
    put(A, 'a.txt', 'user'); await command();
    expect(JSON.stringify([...fs.files.values()].map((f) => dec(f.bytes)))).toContain('the change');
  });
  it('10 phone_import to_shell over a pending change', async () => {
    globalThis.__ocmPhoneFolder.copyIntoShell = async ({ path, dest }) => { fs.put('shell/' + dest, on(A, path)); return { bytes: disks[A.uri][path].length }; };
    put(A, 'a.txt', 'old'); await command();
    fails = true; await command(() => shell('a.txt', 'the change')); fails = false;
    await expect(runPhoneTool('phone_import', { path: 'a.txt', to_shell: true }, ctx())).rejects.toThrow(/not saved to the phone yet/);
    await command();
    expect(on(A, 'a.txt') + inShell('a.txt')).toContain('the change');
  });
  it('10b after phone_import to_shell, a same-size edit on the phone is kept beside a pending change', async () => {
    globalThis.__ocmPhoneFolder.copyIntoShell = async ({ path, dest }) => { fs.put('shell/' + dest, on(A, path)); return { bytes: disks[A.uri][path].length }; };
    put(A, 'a.txt', 'price 10'); await runPhoneTool('phone_import', { path: 'a.txt', to_shell: true }, ctx());
    fails = true; await command(() => shell('a.txt', 'the change here')); fails = false;
    put(A, 'a.txt', 'price 25'); await command();
    expect(Object.values(all(A)).join()).toContain('price 25');
  });
  it('11 a pending change over the limit: its whole contents are not read into the page', async () => {
    const keep = LIMITS.phoneFile; LIMITS.phoneFile = 8;
    globalThis.__ocmPhoneFolder.exportLinuxFile = async () => { throw new Error('no space'); };
    try {
      put(A, 'v.mp4', 'short'); await command();
      await command(() => shell('v.mp4', 'a very long video'));
      put(A, 'v.mp4', 'other'); const read = vi.spyOn(fs, 'readFile'); await before();
      const got = read.mock.calls.map(([o]) => o.path);
      expect(got.filter((p) => p.endsWith('v.mp4'))).toEqual([]);
    } finally { LIMITS.phoneFile = keep; }
  });
  it('12 two syncs at once: half a file read from the phone while another command saves it', async () => {
    put(A, 'a.txt', 'v1'); put(A, 'slow.txt', 's1'); await command();
    // command 2 starts: slow.txt is read first... its listing already has a.txt's half (being written by command 1)
    put(A, 'slow.txt', 's2');
    const api = globalThis.__ocmPhoneFolder; const wr = api.write; let go; const wait = new Promise((r) => (go = r));
    api.write = async (o) => { put(A, o.path, dec(unB64(o.base64)).slice(0, 5)); await wait; return wr(o); };
    disks[A.uri] = Object.fromEntries(Object.entries(disks[A.uri]).sort((x, y) => y[0].localeCompare(x[0]))); // slow.txt first
    let one; gate = async (p) => { if (p === 'slow.txt' && !one) { shell('a.txt', 'v2 the whole change'); } };
    const c1 = ctx(); shell('a.txt', 'v1b');
    one = after(c1); await new Promise((r) => setTimeout(r, 20));
    const two = before(); await two; go(); await one; await command();
    expect(on(A, 'a.txt')).toBe('v1b');
  });
  it('13 Android says that it could not list all of the folder: what is missing is not removed from /phone, nor saved over', async () => {
    put(A, 'sub/log.txt', 'years of notes'); await command();
    const { list, exists } = globalThis.__ocmPhoneFolder;
    globalThis.__ocmPhoneFolder.list = async () => ({ entries: [], incomplete: true });
    globalThis.__ocmPhoneFolder.exists = async () => ({ exists: false }); // (it looks for it in the same listing)
    await command();
    expect(inShell('sub/log.txt')).toBe('years of notes');
    await command(() => shell('sub/log.txt', 'changed'));
    expect(on(A, 'sub/log.txt')).toBe('years of notes');
    Object.assign(globalThis.__ocmPhoneFolder, { list, exists });
    await command();
    expect(on(A, 'sub/log.txt')).toBe('changed');
  });
  it('14 review mode: what was turned down is not offered again, what was accepted is settled', async () => {
    mode = 'ask'; put(A, 'a.txt', 'old'); put(A, 'b.txt', 'old b'); await command();
    await command(() => { shell('a.txt', 'no'); shell('b.txt', 'yes'); });
    expect([...stage.keys()].sort()).toEqual(['a.txt', 'b.txt']);
    put(A, 'b.txt', 'yes'); phoneTurnedDown(w, ['a.txt'], ['b.txt']); stage.clear();
    await command();
    expect([...stage.keys()]).toEqual([]);
    expect(all(A)).toEqual({ 'a.txt': 'old', 'b.txt': 'yes' });
    put(A, 'a.txt', 'the user'); await command(); // no copy beside: both were decided
    expect(inShell('a.txt')).toBe('the user');
    expect(Object.keys(all(A)).sort()).toEqual(['a.txt', 'b.txt']);
  });
  it('15 the switched folder: what was not saved is kept in /workspace, the rest of /phone is the new one', async () => {
    put(A, 'same.md', 'A'); put(A, 'mine.md', 'A'); put(B, 'other.md', 'B');
    await command(); fails = true; await command(() => shell('mine.md', 'changed')); fails = false;
    folder = B;
    const r = await command();
    expect(r.before).toMatch(/another phone folder is linked now.*\/workspace\/not saved to A /);
    expect([inShell('same.md'), inShell('mine.md'), inShell('other.md')]).toEqual([undefined, undefined, 'B']);
    const kept = [...fs.files].filter(([p]) => /shell\/work\/c1\/not saved to A /.test(p));
    expect(kept.map(([p, f]) => [p.split('/').pop(), dec(f.bytes)])).toEqual([['mine.md', 'changed']]);
    expect(all(B)).toEqual({ 'other.md': 'B' });
  });
  it('16 undo of a reply that saved a big file over one that was there does not delete it', async () => {
    const keep = LIMITS.phoneFile; LIMITS.phoneFile = 8;
    const api = globalThis.__ocmPhoneFolder;
    api.copyIntoShell = async ({ path, dest }) => { fs.put('shell/' + dest, on(A, path)); return { bytes: disks[A.uri][path].length }; };
    api.exportLinuxFile = async ({ guest, path }) => { const existed = !!disks[A.uri][path]; const t = fs.get('shell/' + guest); put(A, path, t); return { bytes: t.length, existed }; };
    api.remove = async ({ uri, path }) => (delete disks[uri][path], {});
    try {
      put(A, 'film.mp4', 'a long film');
      await runPhoneTool('phone_import', { path: 'film.mp4', to_shell: true }, ctx());
      await command(() => { shell('film.mp4', 'a long film, cut'); shell('new.mp4', 'a new long film'); });
      expect(on(A, 'film.mp4')).toBe('a long film, cut');
      const back = await putPhoneBack({ phone: log, folder: B }, { write: async () => {}, remove: (f, path) => api.remove({ uri: f.uri, path }) });
      expect(all(A)).toEqual({ 'film.mp4': 'a long film, cut' }); // in the folder it was made in, not the one linked now
      expect(back.left).toEqual(['film.mp4']);
    } finally { LIMITS.phoneFile = keep; }
  });
});

const small = (n = 8) => { const k = LIMITS.phoneFile; LIMITS.phoneFile = n; return () => (LIMITS.phoneFile = k); };
const big = (over = {}) => Object.assign(globalThis.__ocmPhoneFolder, {
  copyIntoShell: async ({ uri, path, dest }) => { fs.put('shell/' + dest, on({ uri }, path)); return { bytes: disks[uri][path].length }; },
  exportLinuxFile: async ({ guest, uri, path }) => { if (fails) throw new Error('no space'); const existed = !!disks[uri][path]; const t = fs.get('shell/' + guest); put({ uri }, path, t); return { bytes: t.length, existed }; },
}, over);
const everything = () => Object.values(all(A)).join('|') + '|' + [...fs.files.values()].map((f) => dec(f.bytes)).join('|');
describe('files too big to copy on every command, second review', () => {
  let undo; beforeEach(() => { undo = small(); big(); });
  const end = () => undo();
  it('B1 imported film, change in shell not saved (no space), user replaces it on the phone with another cut', async () => {
    try {
      put(A, 'film.mp4', 'a long film');
      await runPhoneTool('phone_import', { path: 'film.mp4', to_shell: true }, ctx());
      fails = true; await command(() => shell('film.mp4', 'a long film, shell cut')); fails = false;
      put(A, 'film.mp4', 'USER EDITED FILM');
      await command();
      expect(everything()).toContain('USER EDITED FILM');
    } finally { end(); }
  });
  it('B2 made by the shell and saved; the user edits it on the phone; the shell changes its old copy', async () => {
    try {
      await command(() => shell('rec.mp4', 'a long recording')); await command();
      put(A, 'rec.mp4', 'USER EDITED RECORDING');
      await command();
      await command(() => shell('rec.mp4', inShell('rec.mp4') + ' + more'));
      expect(everything()).toContain('USER EDITED RECORDING');
    } finally { end(); }
  });
  it('B4 new big file: it grew while it was copied (or while the question was open)', async () => {
    try {
      globalThis.__ocmPhoneFolder.exportLinuxFile = async ({ guest, uri, path }) => { if (!disks[A.uri][path]) shell(path, 'a long recording that grew'); const t = fs.get('shell/' + guest); put({ uri }, path, t); return { bytes: t.length, existed: false }; };
      await command(() => shell('rec.mp4', 'a long recording'));
      shell('rec.mp4', 'a long recording that grew and is done');
      for (let i = 0; i < 4; i++) await command();
      expect(on(A, 'rec.mp4')).toBe('a long recording that grew and is done');
    } finally { end(); }
  });
  it('B5 new big file: the app is closed in the middle of the save, half stays on the phone', async () => {
    try {
      globalThis.__ocmPhoneFolder.exportLinuxFile = async ({ uri, path }) => { put({ uri }, path, 'a long rec'); return new Promise(() => {}); };
      await before(); shell('rec.mp4', 'a long recording'); void after(); await new Promise((r) => setTimeout(r, 1500));
      const st = structuredClone(w.phoneState); w = workspace(); w.phoneState = st; big();
      for (let i = 0; i < 3; i++) await command();
      expect(on(A, 'rec.mp4')).toBe('a long recording');
    } finally { end(); }
  });
  it('B6 "Not now" for a changed film, then another folder: is the shell\'s version still anywhere?', async () => {
    try {
      mode = 'ask'; put(A, 'film.mp4', 'a long film'); put(B, 'x', 'x');
      await runPhoneTool('phone_import', { path: 'film.mp4', to_shell: true }, ctx());
      const c = { ...ctx(), ask: async () => 'Not now' };
      await before(c); shell('film.mp4', 'the shell cut of the film');
      folder = B; await command();
      expect(everything()).toContain('the shell cut of the film');
    } finally { end(); }
  });
});
describe('big files, what must still work', () => {
  let undo; beforeEach(() => { undo = small(); big(); });
  it('B7 imported, same size edited on the phone between commands: the old copy goes', async () => {
    try { put(A, 'film.mp4', 'a long film'); await runPhoneTool('phone_import', { path: 'film.mp4', to_shell: true }, ctx()); await command(); put(A, 'film.mp4', 'A LONG FILM'); await command(); expect(inShell('film.mp4')).toBe(undefined); } finally { undo(); }
  });
  it('B8 imported, changed, saved: stays; a failed save is tried again', async () => {
    try { put(A, 'film.mp4', 'a long film'); await runPhoneTool('phone_import', { path: 'film.mp4', to_shell: true }, ctx()); fails = true; await command(() => shell('film.mp4', 'a long film, cut')); fails = false; dates[A.uri + 'film.mp4'] += 5000;
      await command(); expect(on(A, 'film.mp4')).toBe('a long film, cut'); await command(); await command(); expect(inShell('film.mp4')).toBe('a long film, cut'); } finally { undo(); }
  });
  it('B10 a new one that could not be saved, then the user puts a smaller one of that name there', async () => {
    try { fails = true; await command(() => shell('n.mp4', 'a long recording by the shell')); fails = false; put(A, 'n.mp4', 'THE USER HAS'); await command(); await command(); expect(on(A, 'n.mp4')).toBe('THE USER HAS'); } finally { undo(); }
  });
  it('B9 a recording saved twice, the cloud changes its date', async () => {
    try { await command(() => shell('r.mp4', 'recording 1')); dates[A.uri + 'r.mp4'] += 1; await command(); dates[A.uri + 'r.mp4'] += 1; await command(() => shell('r.mp4', 'recording 1 and 2')); dates[A.uri + 'r.mp4'] += 1; await command(); expect([on(A, 'r.mp4'), inShell('r.mp4')]).toEqual(['recording 1 and 2', 'recording 1 and 2']); } finally { undo(); }
  });
});
describe('marks that live together, second review', () => {
  it('M1 refused once (read-only), later Auto: a new change meets a change on the phone during the command', async () => {
    put(A, 'a.txt', 'old'); mode = 'readonly'; await command(() => shell('a.txt', 'v1 in read-only'));
    mode = 'auto';
    await command(() => { put(A, 'a.txt', 'by the user meanwhile'); shell('a.txt', 'IMPORTANT WORK in auto'); });
    await command();
    expect(everything()).toContain('IMPORTANT WORK in auto');
  });
  it('M2 review accepted, then the user edits the file on the phone before the next command', async () => {
    mode = 'ask'; put(A, 'a.txt', 'old'); await command(() => shell('a.txt', 'shell v1'));
    put(A, 'a.txt', dec(stage.get('a.txt').after)); phoneTurnedDown(w, [], ['a.txt']); stage.clear();
    put(A, 'a.txt', 'shell v1, then edited by the user');
    await command();
    expect([...stage.keys()]).toEqual([]);
  });
  it('M3 same as M2 with several edits', async () => {
    mode = 'ask'; put(A, 'a.txt', 'old');
    await command(() => shell('a.txt', 'v1')); put(A, 'a.txt', 'v1'); stage.clear(); await command();
    expect([...stage.keys()]).toEqual([]);
  });
  it('M4 a provider without dates: a same-size change that was accepted', async () => {
    mode = 'ask'; const l = globalThis.__ocmPhoneFolder.list; globalThis.__ocmPhoneFolder.list = async (o) => { const r = await l(o); r.entries.forEach((e) => (e.mtime = 0)); return r; };
    put(A, 'a.txt', 'price 10'); await command(() => shell('a.txt', 'price 25'));
    for (let i = 0; i < 3; i++) { for (const [p, s] of stage) put(A, p, dec(s.after)); phoneTurnedDown(w, [], [...stage.keys()]); stage.clear(); await command(); }
   
    expect([...stage.keys()]).toEqual([]);
  });
});
describe('another folder linked, second review', () => {
  it('L1 the clearing breaks half-way, and the user links the first folder again', async () => {
    put(A, 'a.txt', 'A a'); put(A, 'b.txt', 'A b'); put(A, 'c.txt', 'A c'); await command();
    fails = true; await command(() => shell('c.txt', 'changed')); fails = false;
    const rn = fs.rename; fs.rename = async (o) => { if (/not saved to/.test(o.to)) throw new Error('ENOSPC'); return rn(o); };
    folder = B; fs.rename = rn;
    folder = A; await command(); await command();
   
    expect([inShell('a.txt'), inShell('b.txt')]).toEqual(['A a', 'A b']);
  });
  it('L2 a job writes into a synced file while the copy is cleared', async () => {
    for (const p of ['a', 'b', 'log']) put(A, p, 'A ' + p); await command();
    const del = fs.deleteFile; let once = 0; fs.deleteFile = async (o) => { if (!once++) shell('log', 'THE RUNNING JOB WROTE THIS'); return del(o); };
    folder = B; await command(); fs.deleteFile = del;
    expect(everything()).toContain('THE RUNNING JOB WROTE THIS');
  });
  it('L3 the same when a file is deleted on the phone', async () => {
    for (const p of ['a', 'log']) put(A, p, 'A ' + p); await command();
    delete disks[A.uri].a; delete disks[A.uri].log;
    const del = fs.deleteFile; let once = 0; fs.deleteFile = async (o) => { if (!once++) shell('log', 'THE RUNNING JOB WROTE THIS'); return del(o); };
    await command(); fs.deleteFile = del;
    expect(everything()).toContain('THE RUNNING JOB WROTE THIS');
  });
});
describe('calls to Android', () => {
  it('read-only: the shell\'s own new files are not asked for on the phone after every command', async () => {
    mode = 'readonly';
    const exists = vi.spyOn(globalThis.__ocmPhoneFolder, 'exists');
    await command(() => { for (let i = 0; i < 30; i++) shell('n/f' + i, 'x' + i); });
    await command(); await command();
    expect(exists).toHaveBeenCalledTimes(0);
  });
});
