import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeValue, decodeValue, localEntries, putLocalEntries, packHomeCmd, unpackHomeCmd, homeStatusCmd, parseHomeStatus } from '../../src/movedata.js';
import { jobsLeftCmd } from '../../src/movechats.js';

// Decision 218: "Export everything" to move to another app id or phone.
const sh = (cmd) => execFileSync('/bin/sh', ['-c', cmd], { encoding: 'utf8' });
const wait = async (dir) => {
  for (let i = 0; i < 100; i++) {
    const s = parseHomeStatus(sh(homeStatusCmd({ dir })));
    if (s.done) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('tar did not finish');
};
const put = (p, text) => (mkdirSync(join(p, '..'), { recursive: true }), writeFileSync(p, text));

describe('values with bytes', () => {
  it('git objects (bytes), Maps and Sets survive JSON', () => {
    const v = { objects: new Map([['abc', new Uint8Array([1, 2, 255])]]), refs: { main: 'abc' }, seen: new Set(['x']), buf: new Uint8Array([9]).buffer };
    const back = decodeValue(encodeValue(v));
    expect(back.objects.get('abc')).toEqual(new Uint8Array([1, 2, 255]));
    expect(back.refs).toEqual({ main: 'abc' });
    expect([...back.seen]).toEqual(['x']);
    expect(new Uint8Array(back.buf)).toEqual(new Uint8Array([9]));
  });
});

describe('the app\'s own lists on this phone', () => {
  it('moves usage history and learned abilities, not caches, logs or the settings copy', () => {
    const store = new Map([['ocm.usageLog', '[1]'], ['ocm.cap.glm', '{}'], ['ocm.cache.models', 'x'], ['ocm.errlog', 'e'], ['ocm.settings', '{"apiKey":"k"}'], ['other', 'y']]);
    const ls = { get length() { return store.size; }, key: (i) => [...store.keys()][i], getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const e = localEntries(ls);
    expect(e).toEqual({ 'ocm.usageLog': '[1]', 'ocm.cap.glm': '{}' });
    store.clear();
    expect(putLocalEntries({ ...e, 'ocm.settings': 'no', evil: 'no' }, ls)).toBe(2);
    expect([...store.keys()]).toEqual(['ocm.usageLog', 'ocm.cap.glm']);
  });
});

describe('the Linux home folder', () => {
  it('packing that ends while its size is read is not called done with the size of before', () => {
    const dir = mkdtempSync(join(tmpdir(), 'move-'));
    put(join(dir, 'linux-home.tar.gz'), '');
    // wc, slow: the archive and its end come while it runs
    const wc = `wc() { printf 0; printf 12345 > '${dir}/linux-home.tar.gz'; echo 0 > '${dir}/home.exit'; }; `;
    const s = parseHomeStatus(sh(wc + homeStatusCmd({ dir })));
    expect(s.done && s.bytes === 0).toBe(false);
    expect(parseHomeStatus(sh(homeStatusCmd({ dir })))).toMatchObject({ done: true, ok: true, bytes: 5 });
  });
  it('packs /root without Claude Code\'s sign-in, the app\'s own sign-in folder or caches, and unpacks it elsewhere', async () => {
    const base = mkdtempSync(join(tmpdir(), 'move-'));
    const home = join(base, 'root');
    const dir = join(base, 'move');
    put(join(home, 'project/src/main.js'), 'export const x = 1;\n');
    put(join(home, ".ssh/id_ed25519"), 'KEY');
    put(join(home, '.claude/settings.json'), '{}');
    put(join(home, '.claude/.credentials.json'), 'SIGN-IN');
    put(join(home, '.claude/backups/x.json'), 'B');
    put(join(home, '.claude.json'), 'ACCOUNT');
    put(join(home, '.claude.json.backup.1'), 'ACCOUNT');
    put(join(home, '.config/chronicle/gh-token'), 'TOKEN');
    put(join(home, '.cache/pip/x'), 'C');
    put(join(home, "odd name's.txt"), 'ok');
    // proot's hard-link emulation leaves git's half-written temporary objects as links to themselves (on the phone they
    // cannot be opened, and tar gave up on the whole home): they are left out
    mkdirSync(join(home, 'ocm/.git/objects/4b'), { recursive: true });
    execFileSync('ln', ['-s', '.l2s.tmp_obj_TyYBj60001', join(home, 'ocm/.git/objects/4b/.l2s.tmp_obj_TyYBj60001')]);
    put(join(home, 'ocm/.git/objects/4b/realobject'), 'git object');
    expect(sh(packHomeCmd({ home, dir }))).toMatch(/@@STARTED/);
    const s = await wait(dir);
    expect(s.ok).toBe(true);
    expect(s.bytes).toBeGreaterThan(0);
    const list = sh(`tar -tzf '${dir}/linux-home.tar.gz'`);
    expect(list).toMatch(/project\/src\/main\.js/);
    expect(list).toMatch(/\.ssh\/id_ed25519/);
    expect(list).toMatch(/\.claude\/settings\.json/);
    expect(list).toMatch(/odd name's\.txt/);
    expect(list).not.toMatch(/credentials|\.claude\.json|backups|gh-token|\.cache\/pip/);
    expect(list).toMatch(/ocm\/\.git\/objects\/4b\/realobject/);
    expect(list).not.toMatch(/\.l2s\.tmp_obj_/);
    expect(s.skipped).toBe(0);
    // somewhere else (the new app's Linux): unpacked into its home, the archive removed afterwards
    const home2 = join(base, 'root2');
    mkdirSync(home2);
    copyFileSync(join(dir, 'linux-home.tar.gz'), join(base, 'in.tar.gz'));
    sh(unpackHomeCmd(join(base, 'in.tar.gz'), { home: home2, dir }));
    expect((await wait(dir)).ok).toBe(true);
    expect(readFileSync(join(home2, 'project/src/main.js'), 'utf8')).toBe('export const x = 1;\n');
    expect(existsSync(join(home2, '.claude/.credentials.json'))).toBe(false);
    expect(existsSync(join(base, 'in.tar.gz'))).toBe(false);
  }, 30000);
});

// decision 717: "⏳ Packing the Linux home folder…" stayed for ever, with the buttons off
describe('a packing that never says its end', () => {
  const dead = () => String(Number(sh('sh -c \'echo $$\'')));
  it('Android ended Linux: it is over, and that is said', () => {
    const dir = mkdtempSync(join(tmpdir(), 'move-'));
    put(join(dir, 'linux-home.tar.gz'), '12345');
    put(join(dir, 'pid'), dead());
    const s = parseHomeStatus(sh(homeStatusCmd({ dir })));
    expect(s).toMatchObject({ done: true, ok: false });
    expect(s.log).toBe('Android stopped it. Keep the app open and try again');
    put(join(dir, 'pid'), String(process.pid)); // one that runs
    expect(parseHomeStatus(sh(homeStatusCmd({ dir }))).done).toBe(false);
  });
  it('a full disk: how it ended could not even be written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'move-'));
    put(join(dir, 'home.exit'), '');
    put(join(dir, 'pid'), dead());
    const s = parseHomeStatus(sh(homeStatusCmd({ dir })));
    expect(s).toMatchObject({ done: true, ok: false });
    expect(s.log).toBe('there is not enough free space on the phone');
  });
  it('packing and unpacking say who they are, and a packing that failed leaves no half file', async () => {
    const base = mkdtempSync(join(tmpdir(), 'move-'));
    const dir = join(base, 'move');
    // a full disk: tar has written a part, and gives up
    put(join(base, 'bin/tar'), '#!/bin/sh\n[ "$1" = --version ] || { echo half > "$2"; echo "tar: Cannot write: No space left on device" >&2; exit 2; }\n');
    sh(`chmod 755 '${base}/bin/tar'; PATH='${base}/bin':$PATH; ${packHomeCmd({ home: base, dir })}`);
    expect((await wait(dir)).ok).toBe(false);
    expect(readFileSync(join(dir, 'pid'), 'utf8')).toMatch(/^\d+\n$/);
    expect(existsSync(join(dir, 'linux-home.tar.gz'))).toBe(false);
    put(join(base, 'in.tar.gz'), 'no archive');
    mkdirSync(join(base, 'root'));
    sh(`rm -f '${dir}/pid'`);
    sh(unpackHomeCmd(join(base, 'in.tar.gz'), { home: join(base, 'root'), dir }));
    expect((await wait(dir)).ok).toBe(false);
    expect(readFileSync(join(dir, 'pid'), 'utf8')).toMatch(/^\d+\n$/);
  });
});

describe('a job that an app closed meanwhile left', () => {
  const left = (dir) => sh(jobsLeftCmd({ dir: join(dir, 'chats'), all: dir })).trim();
  it('runs, got to its end, or was cut off', async () => {
    const base = mkdtempSync(join(tmpdir(), 'move-'));
    const dir = join(base, 'move');
    mkdirSync(join(base, 'root'));
    put(join(base, 'bin/tar'), '#!/bin/sh\nsleep 1.5\n');
    const start = () => sh(`chmod 755 '${base}/bin/tar'; PATH='${base}/bin':$PATH; ${unpackHomeCmd(join(base, 'in.tar.gz'), { home: join(base, 'root'), dir })}`);
    expect(left(dir)).toBe('@@OVER');
    start();
    await new Promise((r) => setTimeout(r, 400));
    expect(left(dir)).toBe('@@RUN');
    await wait(dir);
    await new Promise((r) => setTimeout(r, 200));
    expect(left(dir)).toBe('@@OVER 0');
    start();
    await new Promise((r) => setTimeout(r, 400));
    sh(`kill -s KILL -- -$(cat '${dir}/pid')`);
    await new Promise((r) => setTimeout(r, 200));
    expect(left(dir)).toBe('@@OVER');
    // the number belongs to another program now
    put(join(dir, 'pid'), String(process.pid));
    expect(left(dir)).toBe('@@OVER');
  });
});

describe('a home folder with files that cannot be read', () => {
  it('they are skipped and named, and the rest is still packed (exit 0 with --ignore-failed-read)', () => {
    const out = "@@EXIT 0 52428800\n@@SKIPPED 2\ntar: ./ocm/.git/objects/cf/.l2s.tmp_obj_pLQ7qg0001: Cannot open: Too many levels of symbolic links\ntar: ./work/locked.db: Cannot open: Permission denied\n";
    const s = parseHomeStatus(out);
    expect(s).toMatchObject({ done: true, ok: true, bytes: 52428800, skipped: 2 });
    expect(s.skippedNames).toEqual(['ocm/.git/objects/cf/.l2s.tmp_obj_pLQ7qg0001', 'work/locked.db']);
    expect(parseHomeStatus('@@EXIT 2 0\n@@SKIPPED 0\ntar: Exiting with failure status').ok).toBe(false);
  });
  it('the pack command asks GNU tar to skip unreadable files, and only GNU tar (busybox has no such option)', () => {
    expect(packHomeCmd()).toMatch(/tar --version 2>\/dev\/null \| grep -q GNU && F="--ignore-failed-read --warning=no-file-changed"/);
  });
});
