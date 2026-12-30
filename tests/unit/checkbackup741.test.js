// “Check a backup” (decision 741): is a backup whole, and what is in it? The phone's reading (src/backupinspect.js) and the computer's
// (the real scripts/pc-files.py) of the same files, which have to say the same; damaged and hostile ones; and nothing is written.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, truncateSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, zipSync, strToU8 } from 'fflate';
import { computer, endAll, http, SCRIPT } from './helpers/pcreal.js';
import { checkZip } from './helpers/backupnative.js';
import { inspectBackup, joinChecked, jsonParts } from '../../src/backupinspect.js';
import { checkWords } from '../../src/checkwords.js';
import { readBackup, readBackupFile } from '../../src/backup.js';
import { writeBackupZip } from '../../src/backupzip.js';
import { holdsKeys, SECRET_KEYS, withoutSecrets } from '../../src/secretsout.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { checkOnPc, checkOnPhone } = await import('../../src/checkrun.js');

const say = (r) => checkWords(r, { date: (t) => new Date(t).toISOString(), size: (n) => `${n} B` });
const P1 = '00112233445566778899.png';
const P2 = 'aa112233445566778899.jpg';
const world = () => ({
  settings: { personas: [{ id: 'a' }, { id: 'b' }], memories: [{ id: 'm' }], providers: [{ id: 'p', apiKey: '' }] },
  chats: [
    { id: 'c1', title: 'Secret plans', messages: [{ role: 'user', content: `look ocmpic:${P1} "\\" [}` }, { role: 'assistant', content: 'Öl 日本 😀 \u0000' }] },
    { id: 'c2', title: 'Hidden name', locked: true, messages: [{ role: 'user', content: 'x'.repeat(300000) }] },
    { id: 'c3', messages: [] },
  ],
  files: { c1: { 'a b.txt': 'hello', 'sub/ü.md': '# x' }, c2: { 'private-name.txt': 'locked' } },
  pics: { [P1]: randomBytes(3000) },
  art: { p1: 'data:image/png;base64,AAAA' },
});
async function make(w, { pieces = true, head = {}, unread = [] } = {}) {
  const out = [];
  await writeBackupZip(
    {
      chatIds: async () => w.chats.map((c) => c.id), chat: async (id) => w.chats.find((c) => c.id === id), wsIds: async () => Object.keys(w.files),
      ws: async (id) => ({ files: Object.fromEntries(Object.entries(w.files[id]).map(([n, t]) => [n, { data: strToU8(t), mtime: 1.7e12 }])) }),
      artKeys: async () => Object.keys(w.art), art: async (id) => w.art[id], picKeys: async () => [...Object.keys(w.pics), ...unread],
      pic: async (id) => (unread.includes(id) ? Promise.reject(new Error('gone')) : new Uint8Array(w.pics[id])),
    },
    { head: { app: 'chronicle', version: 1, build: 812, exportedAt: '2026-12-01T08:00:00.000Z', settings: w.settings, ...head }, breathe: async () => {}, pieces },
    async (c) => void out.push(Buffer.from(c)),
  );
  return Buffer.concat(out);
}
let w;
let n = 0;
beforeAll(async () => void (w = await computer({ args: [] }))); // read-only: enough for it
afterAll(endAll);
/** Both of them look at it, and say the same. → the report */
async function both(b, { words = true } = {}) {
  const here = await inspectBackup(new Blob([b]), { verify: true });
  const name = `z${++n}.zip`;
  writeFileSync(join(w.share, name), b);
  const there = await checkOnPc(w.pc, `proj/${name}`);
  const cut = ({ why, bad, problems, hidden: _h, known: _k, ...r }) => ({ ...r, why: !!why, bad: bad.map((x) => x.name).sort(), problems: problems.map(({ why: y, ...p }) => ({ ...p, ...(y ? { why: true } : {}) })) });
  if (words) expect(cut(there), JSON.stringify([here, there])).toEqual(cut(here));
  expect(say(there).ok, JSON.stringify([here, there])).toBe(say(here).ok);
  expect(readFileSync(join(w.share, name)).equals(b)).toBe(true);
  return here;
}

describe('a JSON text in pieces', () => {
  const parts = (text, step) => {
    const got = {};
    const list = [];
    const j = jsonParts({ each: 'list', member: (k, v) => (got[k] = v), item: (v) => list.push(v) });
    const b = strToU8(text);
    for (let i = 0; i < b.length; i += step) j.push(b.subarray(i, i + step));
    j.end();
    return got.list === null ? { ...got, list } : got;
  };
  it('is what JSON.parse makes of it, however it is cut', () => {
    const v = { a: 1.5e-3, 'b"\\': 'x\\', t: true, n: null, list: [{ q: '"]}\\"' }, 'one\\\\', -3, [], [[{}]], 'ü日😀\\u00e9'], e: {}, z: [1, 2, { k: '\\\\"' }], end: '' };
    for (const text of [JSON.stringify(v), JSON.stringify(v, null, 2)]) for (const step of [1, 2, 3, 5, 7, 64, 9999]) expect(parts(text, step)).toEqual(v);
    expect(parts('{}', 1)).toEqual({});
    expect(parts('{"list":[]}', 1)).toEqual({ list: [] });
  });
  it('and what is none is refused, cut anywhere', () => {
    const good = '{"a":1,"list":[{"x":1},2],"b":"c"}';
    for (let i = 0; i < good.length; i++) for (const step of [1, 100]) expect(() => parts(good.slice(0, i), step), good.slice(0, i)).toThrow();
    for (const bad of ['[]', '{"a":1,}', '{"list":[1,]}', '{"list":[,1]}', '{"a" 1}', '{"a":1}x', '{"a":tru}', '{"a":1 2}', '{a:1}', '{"a":"\n"}', '{"list":[1 2]}', '{"a":}', '{,"a":1}']) for (const step of [1, 100]) expect(() => parts(bad, step), bad).toThrow();
  });
});

describe('the report', () => {
  it('a whole one: complete, and what is in it; no title, no name of a file in a locked chat', async () => {
    const r = await both(await make(world()));
    expect(r).toMatchObject({ why: '', app: 'chronicle', build: 812, chats: 3, messages: 3, locked: 1, personas: 2, memories: 1, files: 3, filesIn: 2, pictures: 1, art: 1, keys: false, everything: false, bad: [], problems: [] });
    const s = say(r);
    expect(s).toMatchObject({ ok: true, head: 'Complete' });
    const text = s.lines.join('\n');
    expect(text).toContain('Made: 2026-12-01T08:00:00.000Z by build #812.');
    expect(text).toContain('3 chats with 3 messages (1 locked), 3 files of 2 chats (14 B), 1 picture made in chats');
    expect(text).toContain('No API keys or sign-ins in it.');
    for (const secret of ['Secret plans', 'Hidden name', 'private-name']) expect(JSON.stringify([r, s])).not.toContain(secret);
  });
  it('an older one: without the lists, with keys, by the app’s earlier name', async () => {
    const x = world();
    x.settings.providers[0].apiKey = 'k';
    const r = await both(await make(x, { pieces: false, head: { app: 'opencode-mobile', build: undefined } }));
    expect(r).toMatchObject({ keys: true, build: 0, problems: [] });
    expect(say(r).lines.join('\n')).toMatch(/does not say by which version.*\n.*\n🔑 It holds API keys/);
    // before workspaces.json: files alone
    const old = zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', settings: {}, conversations: x.chats })), 'workspaces/c1/a.txt': strToU8('a') });
    expect(await both(Buffer.from(old))).toMatchObject({ files: 1, chats: 3, problems: [{ kind: 'shown' }] });
  });
  it('pictures that could not be read when it was made are named, and those shown in chats but not there', async () => {
    const x = world();
    x.chats[2].messages.push({ role: 'user', content: `ocmpic:${P2}` });
    let r = await both(await make(x));
    expect(r.problems).toEqual([{ kind: 'shown', n: 1, names: [`pics/${P2}`] }]);
    expect(say(r).ok).toBe(null);
    r = await both(await make(x, { unread: [P2] }));
    expect(r.problems).toEqual([{ kind: 'left', n: 1, names: [`pics/${P2}`] }]);
    expect(say(r).ok).toBe(false);
    expect(say(r).lines[0]).toBe(`1 picture could not be read on the phone when it was made and is missing: a picture in a chat (${P2}).`);
  });
  it('files on its list that are not there, files not on it, chats that do not match', async () => {
    const x = world();
    const json = (o) => strToU8(JSON.stringify(o));
    const b = { 'backup.json': json({ app: 'chronicle', settings: x.settings, conversations: x.chats }), 'workspaces/c1/a.txt': strToU8('a'), 'workspaces.json': json({ c1: { 'gone.txt': {} }, c2: { 'private-name.txt': {} } }), 'pieces.json': json({ version: 1, chats: [['c1', 0, 1, 1, '']] }) };
    const r = await both(Buffer.from(zipSync(b)));
    expect(r.problems.map((p) => p.kind)).toEqual(['gone', 'unlisted', 'count', 'shown']);
    expect(r.problems[0]).toEqual({ kind: 'gone', n: 2, names: ['workspaces/c1/gone.txt', 'workspaces/'] });
    expect(say(r).lines[0]).toBe('2 files of chats are on its list but not in it: a chat’s file “gone.txt”, a file of a locked chat.');
    expect(await both(Buffer.from(zipSync({ ...b, 'workspaces.json': strToU8('{"c1":') })))).toMatchObject({ problems: [{ kind: 'list' }, { kind: 'count' }, { kind: 'shown' }] });
  });
  it('what is no backup is said', async () => {
    const zip = (o) => Buffer.from(zipSync(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, strToU8(v)]))));
    for (const [b, why] of [
      [Buffer.from('hello, no zip at all, but long enough'), /not a zip|too small|no zip/], [Buffer.alloc(0), /too small/], [Buffer.from(gzipSync(strToU8('x'.repeat(100)))), /tar\.gz/],
      [zip({ 'a.txt': 'x' }), /backup\.json is missing/], [zip({ 'backup.json': '{"app":"other","conversations":[]}' }), /not one of this app/],
    ]) {
      const r = await both(b);
      expect(r.why).toMatch(why);
      expect(say(r)).toMatchObject({ ok: false, head: 'This is not a backup that can be restored' });
    }
    expect((await both(zip({ 'chats.json': '{}', 'chats/a.chronicle.json': '{}' }))).why).toMatch(/single chats you exported/);
    expect((await both(zip({ 'history.json': '{}', 'pictures/a.png': 'x' }))).why).toMatch(/Image Studio/);
    for (const j of ['{"app":"chronicle"}', '{"app":"chronicle","conversations":{}}', '{"app":"chronicle","conversations":[1]}', '{"app":"chronicle","conversations":[{}]}', '{"app":"chronicle","conversations":[{}', '']) {
      const r = await both(zip({ 'backup.json': j }));
      expect(r.problems[0].kind, j).toBe('json');
      expect(say(r).ok).toBe(false);
    }
  });
});

describe('as the restore has it', () => {
  const json = (o) => strToU8(JSON.stringify(o));
  const base = (more = {}) => ({ 'backup.json': json({ app: 'chronicle', settings: {}, conversations: [{ id: 'c1', messages: [] }] }), 'workspaces/c1/a.txt': strToU8('a'), 'workspaces.json': json({ c1: { 'a.txt': {} } }), ...more });
  const zip = (o) => Buffer.from(zipSync(o));
  it('a file with a line break in its name comes back, and is counted', async () => {
    const x = world();
    const names = ['Icon\r', 'two\nlines.txt', 'sub/\u2028.md'];
    for (const n of names) x.files.c1[n] = n;
    const b = await make(x);
    expect(await both(b)).toMatchObject({ files: 6, problems: [] });
    expect(Object.keys(await (await readBackupFile(new Blob([b]))).ws('c1'))).toEqual(expect.arrayContaining(names));
    expect(Object.keys(readBackup(new Uint8Array(b)).ws.c1)).toEqual(expect.arrayContaining(names));
  });
  it('the list for the next backup, wrong, damaged or gone: a restore does not need it, so never "Not complete"', async () => {
    for (const t of ['{"version":1,"chats":[["c9",0,1,1,""]],"files":[]}', '{"version":1,"chats":[],"files":[]}', '{"version":1,"chats":[["c1"]],"files":[["pics/gone.png",""]]}', '{"chats":5}', '[]', '{"a']) {
      const r = await both(zip(base({ 'pieces.json': strToU8(t) })));
      expect(say(r), t).toMatchObject({ ok: null, head: 'Complete, with a note' });
    }
    const good = await make(world());
    expect(say(await both(good)).ok).toBe(true);
    const bad = Buffer.from(good);
    bad[bad.indexOf('pieces.json') + 40] ^= 1;
    expect(await both(bad)).toMatchObject({ badCount: 0, problems: [{ kind: 'pieces' }] });
    const joined = joinChecked(await inspectBackup(new Blob([good])), { ...checkZip(good), badCount: 1, bad: [{ name: 'pieces.json', why: 'x' }] });
    expect(say(joined).ok).toBe(null);
  });
  it('the Image Studio’s pictures come back by their list: without it they do not', async () => {
    const pics = { 'pictures/1-a.png': strToU8('x'), 'pictures/2-b.png': strToU8('y') };
    const list = (...l) => json({ pictures: l.map((file) => ({ file })) });
    expect(say(await both(zip(base({ ...pics, 'history.json': list(...Object.keys(pics)) })))).ok).toBe(true);
    for (const [h, n] of [[{}, 2], [{ 'history.json': strToU8('{') }, 2], [{ 'history.json': list('pictures/1-a.png') }, 1], [{ 'history.json': list(...Object.keys(pics), 'pictures/3.png') }, 1]]) {
      const r = await both(zip(base({ ...pics, ...h })));
      expect(r.problems).toEqual([{ kind: 'history', n }]);
      expect(say(r).ok).toBe(false);
    }
  });
  it('no settings, a list that is none', async () => {
    expect((await both(zip(base({ 'backup.json': json({ app: 'chronicle', conversations: [] }) })))).problems).toEqual([{ kind: 'settings' }]);
    expect((await both(zip(base({ 'workspaces.json': strToU8('[]') })))).problems).toEqual([{ kind: 'list' }]);
  });
  it('damage only the zip’s own numbers have: the computer and the phone agree', async () => {
    const good = await make(world());
    const e = good.lastIndexOf('PK\x05\x06', undefined, 'latin1');
    const second = good.indexOf('PK\x01\x02', good.readUInt32LE(e + 16) + 4, 'latin1');
    const local = good.readUInt32LE(second + 42);
    for (const f of [(b) => b.writeUInt16LE(good.readUInt16LE(e + 10) + 1, e + 10), (b) => b.writeUInt16LE(9, e + 20), (b) => (b[local + 35] ^= 1), (b) => (b[local + 8] ^= 8)]) {
      const b = Buffer.from(good);
      f(b);
      expect(say(await both(b)).ok).toBe(false);
    }
    // of a file that is only stored, one byte longer than it says: a restore finds its checksum wrong
    const s = zip(base({ 'pics/00112233445566778899.png': [randomBytes(900), { level: 0 }] }));
    const at = s.lastIndexOf('PK\x01\x02', undefined, 'latin1');
    s.writeUInt32LE(s.readUInt32LE(at + 20) + 1, at + 20);
    expect(say(await both(s, { words: false })).ok).toBe(false);
    // the same file twice: the last one counts
    const twice = zip(base({ 'workspaces/c1/b.txt': strToU8('b') }));
    for (let i; (i = twice.indexOf('c1/b.txt')) > 0; ) twice.write('c1/a.txt', i);
    expect((await both(twice)).problems.map((p) => p.kind)).toContain('twice');
  });
  it('a damaged backup.json: nothing is said about keys and numbers nobody could read, and no part of a chat’s text', async () => {
    const x = world();
    x.settings.providers[0].apiKey = 'k';
    const b = await make(x);
    b[b.indexOf('backup.json') + 60] ^= 1;
    const text = say(await both(b)).lines.join('\n');
    expect(text).not.toMatch(/No API keys|0 chats|locked/);
    expect(text).toMatch(/What to do: make a new backup now and check that one\.$/);
    const odd = await both(zip(base({ 'backup.json': strToU8('{"app":"chronicle","settings":{},"conversations":[{"id":"a","title":Secret plans}]}') })));
    expect(JSON.stringify([odd, say(odd)])).not.toContain('ecret');
  });
  it('a backup.json too long to be one text is restored a chat at a time: the same comes out, and the same is refused', async () => {
    const b = await make(world());
    const one = await readBackupFile(new Blob([b]));
    const parse = vi.spyOn(JSON, 'parse');
    const other = await readBackupFile(new Blob([b]), { most: 0 });
    const longest = Math.max(...parse.mock.calls.map(([t]) => t.length));
    parse.mockRestore();
    expect(longest).toBeLessThanOrEqual(JSON.stringify(one.data.conversations[1]).length); // the longest chat, never the whole of it
    expect(other.data).toEqual(one.data);
    expect(other.data.conversations).toHaveLength(3);
    for (const j of ['{"app":"chronicle","conversations":[{}', '{"app":"other","conversations":[]}', '']) for (const most of [undefined, 0]) await expect(readBackupFile(new Blob([zip({ 'backup.json': strToU8(j) })]), { most })).rejects.toThrow(/could not be read|Not a Chronicle/);
  });
  it('one chat at a time gives back what one text did: also with the mark some editors put first, and with a byte that is no letter', async () => {
    const t = strToU8('\uFEFF{"app":"chronicle","settings":{},"conversations":[{"id":"a","title":"x?y","messages":[]}]}');
    for (const f of [(b) => b, (b) => ((b[b.indexOf(63)] = 0xff), b)]) {
      const z = new Blob([zip({ 'backup.json': f(t.slice()) })]);
      expect((await readBackupFile(z, { most: 0 })).data).toEqual((await readBackupFile(z)).data);
    }
    expect((await both(zip(base({ 'backup.json': t })))).problems).toEqual([]);
  });
  it('a restore says what a list names and is not there, and a list that is damaged', async () => {
    const lost = async (o) => (await readBackupFile(new Blob([zip(base(o))]))).damaged;
    expect(await lost({})).toEqual([]);
    expect(await lost({ 'workspaces.json': json({ c1: { 'a.txt': {}, 'gone.txt': {} } }) })).toEqual(['workspaces/c1/gone.txt is missing in it']);
    expect(await lost({ 'workspaces.json': strToU8('{') })).toEqual(['the list of the chats’ files (they come back, with today’s date)']);
    expect(await lost({ 'extra/local.json': strToU8('{') })).toEqual([expect.stringContaining('extra/local.json')]);
    const pics = { 'pictures/1.png': strToU8('x'), 'pictures/2.png': strToU8('y') };
    expect(await lost(pics)).toEqual(Object.keys(pics).map((n) => `${n} is not on the list of the picture history`));
    expect(await lost({ ...pics, 'history.json': json({ pictures: [{ file: 'pictures/1.png' }, { file: 'pictures/2.png' }, { file: 'pictures/3.png' }] }) })).toEqual(['pictures/3.png is missing in it']);
  });
});

it('Stop is heard at once, also while Android still opens the file, and Android is told until it knows', async () => {
  let known = false;
  let ended = false;
  let told = 0;
  let end;
  globalThis.__ocmPhoneFolder = { checkZip: () => new Promise((_, no) => ((end = no), setTimeout(() => (known = true), 700))), checkStop: async () => (told++, known && ((ended = true), end(new Error('Stopped')))) };
  try {
    const stop = new AbortController();
    const run = checkOnPhone({ uri: 'content://x' }, 'a.zip', { signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    const t = Date.now();
    await expect(run).rejects.toMatchObject({ stopped: true });
    expect(Date.now() - t).toBeLessThan(400);
    await vi.waitFor(() => expect(ended).toBe(true), 3000);
    const was = told;
    await new Promise((ok) => setTimeout(ok, 700));
    expect(told).toBe(was);
  } finally {
    delete globalThis.__ocmPhoneFolder;
  }
});

it('one byte wrong or missing anywhere is noticed by both, and by what Android says joined to it', async () => {
  const good = await make(world());
  expect(joinChecked(await inspectBackup(new Blob([good])), checkZip(good))).toMatchObject({ bad: [], problems: [] });
  const tries = [];
  for (let i = 0; i < 90; i++) {
    const b = Buffer.from(good);
    b[Math.floor((i / 90) * b.length)] ^= 1 << i % 8;
    tries.push(b);
  }
  for (const end of [1, 22, 100, 3000, good.length >> 1]) tries.push(good.subarray(0, good.length - end));
  let quiet = 0;
  for (const b of tries) {
    const here = await inspectBackup(new Blob([b]), { verify: true });
    writeFileSync(join(w.share, 'd.zip'), b);
    const there = await checkOnPc(w.pc, 'proj/d.zip');
    // (a date or a flag that no reader looks at may be changed without a loss: then both have all of it)
    if (say(here).ok || say(there).ok) {
      quiet++;
      expect(here).toMatchObject({ chats: 3, files: 3, badCount: 0 });
    } else expect(JSON.stringify([here, there])).not.toContain('private-name');
  }
  expect(quiet).toBeLessThan(12);
}, 120000);

describe('on the computer', () => {
  it('only inside what is shared; other requests go on; it can be stopped; nothing is left', async () => {
    const { pcCall } = await import('../../src/pcfiles.js');
    writeFileSync(join(w.dir, 'outside.zip'), 'x');
    for (const path of ['proj/../outside.zip', '/etc/passwd', join(w.dir, 'outside.zip'), 'proj/none.zip', 'proj', '', 5]) await expect(pcCall(w.pc, '/backups/check', { path })).rejects.toMatchObject({ status: expect.any(Number) });
    symlinkSync(join(w.dir, 'outside.zip'), join(w.share, 'link.zip'));
    await expect(pcCall(w.pc, '/backups/check', { path: 'proj/link.zip' })).rejects.toMatchObject({ status: expect.any(Number) });
    // 300 MB: a while
    const big = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`pics/${String(i).padStart(20, '0')}.png`, [new Uint8Array(50e6), { level: 1 }]]));
    writeFileSync(join(w.share, 'big.zip'), zipSync({ 'backup.json': strToU8('{"app":"chronicle","conversations":[]}'), ...big }));
    const before = readdirSync(w.share);
    const stop = new AbortController();
    const seen = [];
    const run = checkOnPc(w.pc, 'proj/big.zip', { signal: stop.signal, onProgress: (p) => (seen.push(p), stop.abort()) }).catch((e) => e);
    const t = Date.now();
    await pcCall(w.pc, '/list', { path: 'proj' });
    expect(Date.now() - t).toBeLessThan(1500);
    const r = await run;
    if (!(r instanceof Error)) expect(r.pictures).toBe(6); // (a fast computer was through before it was asked)
    else expect(r.message).toBe('Stopped');
    expect(readdirSync(w.share)).toEqual(before);
    // deleted while it is read: no report of a backup that is not there any more
    const { id } = await pcCall(w.pc, '/backups/check', { path: 'proj/big.zip' });
    unlinkSync(join(w.share, 'big.zip'));
    let end;
    while (!end?.report && !end?.error) end = await pcCall(w.pc, '/backups/check', { id });
    expect(end).toEqual({ error: 'it was deleted while it was read' });
  }, 60000);
  it('zip bombs and lists that lie: an answer, soon, and no memory for it', async () => {
    const bomb = zipSync({ 'backup.json': strToU8('{"app":"chronicle","conversations":[]}'), 'workspaces/a/zeros': [new Uint8Array(60e6), { level: 9 }] });
    const b = Buffer.from(bomb);
    const e = b.lastIndexOf('PK\x05\x06', undefined, 'latin1');
    const at = b.readUInt32LE(e + 16);
    const second = b.indexOf('PK\x01\x02', at + 4, 'latin1');
    const lie = (f) => {
      const c = Buffer.from(b);
      f(c);
      return c;
    };
    for (const c of [
      lie((x) => x.writeUInt32LE(0xfffffffe, e + 12)), lie((x) => x.writeUInt32LE(0x7fffffff, e + 16)), lie((x) => x.writeUInt32LE(10, second + 24)), lie((x) => x.writeUInt32LE(0xfffffff0, second + 24)),
      lie((x) => x.writeUInt32LE(0xfffffff0, second + 20)), lie((x) => x.writeUInt32LE(0x7ffffff0, second + 42)), lie((x) => x.writeUInt16LE(14, second + 10)), lie((x) => x.writeUInt16LE(1, second + 8)),
    ]) {
      const t = Date.now();
      expect(say(await both(c, { words: false })).ok).toBe(false);
      expect(Date.now() - t).toBeLessThan(15000);
    }
    const deep = zipSync({ 'backup.json': strToU8('{"app":"chronicle","conversations":[' + '['.repeat(200000) + ']}') });
    expect(say(await both(Buffer.from(deep), { words: false })).ok).toBe(false);
    const status = readFileSync(`/proc/${w.proc.pid}/status`, 'utf8');
    expect(Number(/VmHWM:\s+(\d+)/.exec(status)?.[1])).toBeLessThan(400e3);
  }, 60000);
  it('a chat longer than it takes into memory: that is said, and nothing about the backup', async () => {
    const script = join(w.dir, 'pc-files-small.py');
    const text = readFileSync(SCRIPT, 'utf8');
    expect(text).toContain('CHECK_TEXT = 256 << 20');
    writeFileSync(script, text.replace('CHECK_TEXT = 256 << 20', 'CHECK_TEXT = 1000'));
    const small = await computer({ args: [], script });
    writeFileSync(join(small.share, 'a.zip'), zipSync({ 'backup.json': strToU8(JSON.stringify({ app: 'chronicle', settings: {}, conversations: [{ id: 'a', messages: [{ content: 'x'.repeat(3e6) }] }] })) }));
    await expect(checkOnPc(small.pc, 'proj/a.zip')).rejects.toThrow('says nothing about the backup: check it on the phone');
    await small.end();
  });
  it('a file cut while it is read, a file that is none', async () => {
    mkdirSync(join(w.share, 'x.zip'));
    await expect(checkOnPc(w.pc, 'proj/x.zip')).rejects.toThrow('not a file');
    writeFileSync(join(w.share, 'cut.zip'), randomBytes(1000));
    truncateSync(join(w.share, 'cut.zip'), 10);
    expect((await checkOnPc(w.pc, 'proj/cut.zip')).why).toMatch(/no zip/);
    expect(statSync(join(w.share, 'cut.zip')).size).toBe(10);
  });
});

it('keys: each of those a backup leaves out is seen, and none where they were left out', () => {
  const full = { ...Object.fromEntries(SECRET_KEYS.map((k) => [k, 'v'])), providers: [{ apiKey: 'a', adminKey: 'b' }], mcpServers: [{ token: 't', oauth: { a: 1 }, headers: { X: 'y' }, bridgeSecret: 'b' }], acpAgents: [{ secret: 's' }], pcFiles: [{ secret: 's' }], automation: [{ token: 't' }], agentKeys: [{ value: 'v' }], proxyUrl: 'http://a:b@c', ondevice: { lanUse: { code: 1 } } };
  for (const [k, v] of Object.entries(full)) {
    if (Array.isArray(v)) for (const [f, x] of Object.entries(v[0])) expect(holdsKeys({ [k]: [{ [f]: x }] }), `${k}.${f}`).toBe(true);
    else expect(holdsKeys({ [k]: v }), k).toBe(true);
  }
  expect(holdsKeys(withoutSecrets(structuredClone(full)))).toBe(false);
});
it('and pc-files.py knows the same keys', async () => {
  const x = world();
  for (const settings of [{ exaKey: 'x' }, { providers: [{ adminKey: 'x' }] }, { mcpServers: [{ headers: { A: 'b' } }] }, { mcpServers: [{ headers: {} }] }, { proxyUrl: 'http://a:b@c/' }, { proxyUrl: 'http://c/' }, { agentKeys: [{ value: '' }] }, { ondevice: { lanUse: 1 } }]) {
    x.settings = settings;
    expect((await both(await make(x))).keys).toBe(holdsKeys(settings));
  }
});
