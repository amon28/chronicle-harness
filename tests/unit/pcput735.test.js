// pc_write from_phone (decision 735): a file of the linked phone folder straight to the real scripts/pc-files.py, in pieces, compared
// at the end. The phone's side is played by helpers/phonesend.js; FileSenderTest.java tests the real one.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computer, endAll, http, SCRIPT, SECRET, sleep, until } from './helpers/pcreal.js';
import { phoneFolder } from './helpers/phonesend.js';

vi.mock('../../src/api.js', () => ({ httpRequest: (...a) => http(...a) }));
const { runPcTool, pcDefs, pcCall } = await import('../../src/pcfiles.js');
const C = await import('../../src/pccable.js');

const MB = 1 << 20;
let phone;
beforeEach(() => {
  phone = mkdtempSync(join(tmpdir(), 'phone-'));
  mkdirSync(join(phone, 'Movies'));
  C.forgetCable();
});
afterEach(async () => {
  await endAll();
  delete globalThis.__ocmPhoneFolder;
  delete globalThis.__ocmPcAwayMs;
  delete globalThis.__ocmPcPieceMs;
});
const film = (n, name = 'Movies/film.mp4') => {
  const b = randomBytes(n);
  writeFileSync(join(phone, name), b);
  return b;
};
const link = (o) => (globalThis.__ocmPhoneFolder = phoneFolder(phone, o));
const ctx = (w, mode = 'auto', extra = {}) => ({ settings: { pcFiles: [w.pc] }, workspace: { files: {} }, phone: { mode: () => mode, folder: () => ({ uri: 'content://phone', name: 'Phone' }), stage: new Map() }, ...extra });
const send = (w, c = ctx(w), args = {}) => runPcTool('pc_write', { path: 'proj/film.mp4', from_phone: 'Movies/film.mp4', ...args }, c);
const nothingLeft = (w, there = []) => {
  expect(w.files()).toEqual(there);
  expect(w.notes()).toEqual([]);
};

describe('a file that arrives', () => {
  it('is the same byte for byte, in pieces of at most 8 MB, with its progress in the chat; what it replaces stays as .bak, its mode is kept', async () => {
    const w = await computer();
    const b = film(41 * MB + 7);
    const p = link();
    const said = [];
    const r = await send(w, ctx(w, 'auto', { onStatus: (t) => said.push(t) }), { path: 'proj/new/film.mp4' });
    expect(r).toMatchObject({ ok: true, meta: { bytes: b.length } });
    expect(r.result).toContain('size and SHA-256 are the same on both sides');
    expect(readFileSync(join(w.share, 'new/film.mp4')).equals(b)).toBe(true);
    expect(w.files(join(w.share, 'new'))).toEqual(['film.mp4']);
    expect(w.notes()).toEqual([]);
    expect(p.log).toMatchObject({ most: 8 * MB, opened: 1, closed: 1 });
    expect(said.some((t) => /^sending film\.mp4 to Desk: \d+ % of 41\.0 MB…$/.test(t))).toBe(true);
    expect(w.out).toContain(`saved proj/new/film.mp4 (${b.length} bytes)`);
    chmodSync(join(w.share, 'new/film.mp4'), 0o640);
    const b2 = film(3 * MB);
    const r2 = await send(w, ctx(w), { path: 'proj/new/film.mp4' });
    expect(r2.result).toMatch(/^Replaced .*kept as proj\/new\/film\.mp4\.bak/);
    expect(readFileSync(join(w.share, 'new/film.mp4')).equals(b2)).toBe(true);
    expect(readFileSync(join(w.share, 'new/film.mp4.bak')).equals(b)).toBe(true);
    expect(statSync(join(w.share, 'new/film.mp4')).mode & 0o777).toBe(0o640);
  }, 30000);
  it('an empty one, one whose size nobody says, and one written through a link', async () => {
    const w = await computer();
    film(0);
    link();
    expect(await send(w)).toMatchObject({ ok: true });
    expect(statSync(join(w.share, 'film.mp4')).size).toBe(0);
    const b = film(2 * MB);
    link({ noSize: true });
    writeFileSync(join(w.share, 'real.bin'), 'old');
    symlinkSync(join(w.share, 'real.bin'), join(w.share, 'link.bin'));
    const r = await send(w, ctx(w), { path: 'proj/link.bin', backup: false });
    expect(r.result).toContain('the file it points to (proj/real.bin) was written');
    expect(readFileSync(join(w.share, 'real.bin')).equals(b)).toBe(true);
    nothingLeft(w, ['film.mp4', 'link.bin', 'real.bin']);
  }, 20000);
  it('also when the connection is cut in the middle of a piece, an answer is lost, or a piece hangs', async () => {
    const w = await computer();
    const b = film(20 * MB);
    globalThis.__ocmPcPieceMs = 1200;
    link({ onPiece: (n, s) => (n === 2 ? 'cut' : n === 4 ? 'lose the answer' : n === 6 && !s.hung ? ((s.hung = 1), new Promise(() => {})) : '') });
    expect(await send(w)).toMatchObject({ ok: true });
    expect(readFileSync(join(w.share, 'film.mp4')).equals(b)).toBe(true);
    nothingLeft(w, ['film.mp4']);
  }, 30000);
  it('asked for twice at once (an agent that stopped waiting), it is sent once, and both get the answer', async () => {
    const w = await computer();
    film(6 * MB);
    const p = link({ onPiece: () => sleep(200) });
    const a = send(w);
    await until(() => p.log.posts > 1, 'under way');
    const [ra, rb] = await Promise.all([a, send(w)]);
    expect([ra.ok, rb.ok, p.log.opened]).toEqual([true, true, 1]);
  }, 20000);
});

describe('one that does not arrive leaves nothing, and what was there stays as it was', () => {
  const start = async (o) => {
    const w = await computer(o);
    writeFileSync(join(w.share, 'film.mp4'), 'the old one');
    return w;
  };
  const asItWas = (w) => {
    expect(readFileSync(join(w.share, 'film.mp4'), 'utf8')).toBe('the old one');
    nothingLeft(w, ['film.mp4']);
  };
  it('Stop', async () => {
    const w = await start();
    film(30 * MB);
    const ac = new AbortController();
    const p = link({ onPiece: (n) => (n === 3 ? (ac.abort(), sleep(3000)) : '') });
    const began = Date.now();
    const r = await send(w, ctx(w, 'auto', { signal: ac.signal }));
    expect(r).toMatchObject({ ok: false, result: 'Stopped: nothing was saved or replaced on Desk.' });
    expect(Date.now() - began).toBeLessThan(2500);
    await until(() => p.log.closed === 1, 'closed on the phone');
    asItWas(w);
  }, 20000);
  it('the file grows, or is changed, on the phone while it is read', async () => {
    const w = await start();
    film(12 * MB);
    link({ onPiece: (n) => n === 2 && void appendFileSync(join(phone, 'Movies/film.mp4'), 'more') });
    expect((await send(w)).result).toMatch(/^Not sent: the file was changed while it was read \(it grew\)/);
    asItWas(w);
    film(12 * MB);
    link({ onPiece: (n) => n === 2 && void utimesSync(join(phone, 'Movies/film.mp4'), 1, 1) });
    expect((await send(w)).result).toMatch(/^Not sent: the file was changed while it was read\. Nothing was saved/);
    asItWas(w);
  }, 20000);
  it('a disk that takes no more', async () => {
    const w = await start({ limit: 5 * 1024 });
    film(12 * MB);
    link();
    expect((await send(w)).result).toMatch(/^Not sent: Desk: that disk cannot have a file so big/);
    asItWas(w);
    // too little room is said before anything is sent
    await expect(pcCall(w.pc, '/put', { path: 'proj/big.bin', size: 1e15 })).rejects.toThrow(/not enough room on this computer: 1000000\.00 GB needed/);
    asItWas(w);
  }, 20000);
  it('something else arrived than was sent: the SHA-256 differs (a short secret, whose pieces are not signed)', async () => {
    const w = await start({ secret: 'short-secret' });
    film(4 * MB);
    link({ onPiece: (n, s) => n === 2 && void (s.piece[5] ^= 1) });
    expect((await send(w)).result).toMatch(/not what the phone sent \(the SHA-256 differs\)/);
    asItWas(w);
  }, 20000);
  it('with a signed piece a changed byte is noticed at once', async () => {
    const w = await start();
    film(4 * MB);
    link({ onPiece: (n, s) => n === 2 && void (s.piece[5] ^= 1) });
    expect((await send(w)).result).toMatch(/the request was changed on the way/);
    asItWas(w);
  }, 20000);
  it('the phone goes away for good: the temporary file goes after the quiet time', async () => {
    const w = await start({ env: { PC_FILES_PUT_QUIET: '1' } });
    film(12 * MB);
    let gone = false;
    const f = link({ onPiece: (n) => (n >= 3 ? ((gone = true), 'cut') : '') });
    globalThis.__ocmPcAwayMs = 300;
    globalThis.__ocmPcHttp = (...a) => (gone ? Promise.reject(new Error('Network is unreachable')) : http(...a));
    try {
      const r = await send(w);
      expect(r.ok).toBe(false);
      expect(r.result).toMatch(/Desk did not answer/);
      expect(f.log.closed).toBe(1);
      expect(w.files()).toHaveLength(2); // the computer does not know yet
      await until(() => w.files().length === 1, 'cleaned up');
      asItWas(w);
      await until(() => w.out.includes('given up: proj/film.mp4'), 'said there');
    } finally {
      delete globalThis.__ocmPcHttp;
    }
  }, 20000);
  it('pc-files is ended in the middle: by the system it tidies up itself; killed, the next start does', async () => {
    for (const how of ['SIGTERM', 'SIGKILL']) {
      const w = await start({ env: { PC_FILES_PUT_QUIET: '1' } });
      film(12 * MB);
      let ended;
      link({ onPiece: async (n) => n === 3 && void (await (ended ||= w.end(how))) });
      globalThis.__ocmPcAwayMs = 100;
      expect((await send(w)).ok).toBe(false);
      await ended;
      if (how === 'SIGKILL') {
        expect(w.files()).toHaveLength(2);
        expect(w.notes()).toHaveLength(1);
        writeFileSync(join(w.share, 'mine.pc-files-0123456789abcdef.part'), 'not one of its own notes');
        const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '1' } });
        await until(() => again.files().length === 2 && !again.notes().length, 'cleaned up');
        expect(again.files()).toEqual(['film.mp4', 'mine.pc-files-0123456789abcdef.part']);
        unlinkSync(join(w.share, 'mine.pc-files-0123456789abcdef.part'));
      }
      asItWas(w);
    }
  }, 30000);
  it('the folder made for it goes too', async () => {
    const w = await start();
    film(4 * MB);
    link({ onPiece: () => Promise.reject(Object.assign(new Error('x'), { final: true })) });
    expect((await send(w, ctx(w), { path: 'proj/a/b/film.mp4' })).ok).toBe(false);
    asItWas(w);
  }, 20000);
});

describe('what is on the computer counts as it was when the user said yes', () => {
  it('a file changed there meanwhile, or made there meanwhile, is not replaced', async () => {
    const w = await computer();
    writeFileSync(join(w.share, 'film.mp4'), 'one');
    film(4 * MB);
    link({ onPiece: (n) => n === 2 && void writeFileSync(join(w.share, 'film.mp4'), 'the user saved this meanwhile') });
    expect((await send(w)).result).toMatch(/changed on this computer while the file was sent, so it is not replaced/);
    expect(readFileSync(join(w.share, 'film.mp4'), 'utf8')).toBe('the user saved this meanwhile');
    link({ onPiece: (n) => n === 2 && void writeFileSync(join(w.share, 'other.mp4'), 'made by the user') });
    expect((await send(w, ctx(w), { path: 'proj/other.mp4' })).result).toMatch(/not replaced/);
    expect(readFileSync(join(w.share, 'other.mp4'), 'utf8')).toBe('made by the user');
    link();
    const c = ctx(w, 'ask', { ask: async (q, o) => (writeFileSync(join(w.share, 'film.mp4'), 'saved while the question was open'), o[0]) });
    expect((await send(w, c)).result).toMatch(/changed on this computer meanwhile, so it is not replaced/);
    nothingLeft(w, ['film.mp4', 'other.mp4']);
  }, 20000);
});

describe('the same permissions and paths as pc_write', () => {
  it('Read-only refuses, Review asks, a computer without --write refuses; nothing is opened on the phone for a no', async () => {
    const w = await computer();
    film(2 * MB);
    const p = link();
    expect((await send(w, ctx(w, 'readonly'))).result).toMatch(/^This chat is read-only/);
    const asked = [];
    expect((await send(w, ctx(w, 'ask', { ask: async (q, o) => (asked.push([q, o]), 'Not now') }))).result).toMatch(/^The user said no/);
    expect(asked).toEqual([['Save proj/film.mp4 on Desk (Movies/film.mp4 from the phone folder “Phone”, 2.0 MB)?', ['Save it', 'Not now']]]);
    expect((await send(w, ctx(w, 'ask'))).result).toMatch(/needs the user's OK/);
    expect(p.log.opened).toBe(0);
    expect((await send(w, ctx(w, 'ask', { ask: async (_, o) => o[0] }))).ok).toBe(true);
    link({ noSize: true }); // some folders (a cloud's) give none
    expect((await send(w, ctx(w, 'ask', { ask: async (q, o) => (asked.push([q, o]), o[1]) }))).ok).toBe(false);
    expect(asked[1][0]).toBe('Replace proj/film.mp4 on Desk (Movies/film.mp4 from the phone folder “Phone”, its size is not given)?');
    link();
    const ro = await computer({ args: [] });
    expect((await send(ro)).result).toMatch(/read-only/);
    await expect(pcCall(ro.pc, '/put', { path: 'proj/x.bin', size: 1 })).rejects.toThrow(/shares its folders read-only/);
    nothingLeft(ro);
  }, 20000);
  it('no path out of either folder', async () => {
    const w = await computer();
    film(1000);
    link();
    symlinkSync(tmpdir(), join(w.share, 'out'));
    for (const [args, why] of [
      [{ path: 'proj/../x.bin' }, /"\.\." is not allowed/],
      [{ path: 'proj/out/x.bin' }, /outside the shared folder/],
      [{ path: 'proj/.ssh/x' }, /hidden files/],
      [{ path: 'other/x.bin' }, /no shared folder called/],
      [{ path: 'x.bin' }, /inside a shared folder/],
      [{ from_phone: '../secret.db' }, /"\.\." is not allowed in from_phone/],
      [{ from_phone: 'Movies/../../secret.db' }, /"\.\." is not allowed in from_phone/],
      [{ from_phone: 'Movies' }, /is a folder/],
      [{ from_phone: 'Movies/none.mp4' }, /Not found in the phone folder/],
      [{ append: true }, /not together with append/],
      [{ content: 'x' }, /not together with append/],
    ]) await expect(send(w, ctx(w), args).then((r) => Promise.reject(new Error(r.result))), JSON.stringify(args)).rejects.toThrow(why);
    const c = ctx(w);
    c.phone.stage.set('Movies/film.mp4', { kind: 'replace', after: new Uint8Array(3) });
    await expect(send(w, c)).rejects.toThrow(/has a change the user has not accepted yet/);
    for (const path of ['proj/../x', 'proj/out/x.bin', 'proj/.x', 'proj']) await expect(pcCall(w.pc, '/put', { path, size: 1, mkdirs: true }), path).rejects.toThrow(/Desk:/);
    nothingLeft(w, ['out']);
  }, 20000);
  it('a request without the secret is refused before its bytes are taken in', async () => {
    const w = await computer();
    const { id } = await pcCall(w.pc, '/put', { path: 'proj/film.mp4', size: 5e8 });
    for (const auth of ['', 'Authorization: Bearer wrong\r\n', `Authorization: Chronicle s="1.${'a'.repeat(32)}",n="${'b'.repeat(32)}",b="${'c'.repeat(64)}",h="${'d'.repeat(64)}"\r\n`]) {
      const got = await new Promise((ok, no) => {
        const s = connect(w.port, '127.0.0.1');
        let text = '';
        const began = Date.now();
        s.on('data', (d) => (text += d));
        s.on('close', () => ok({ text, ms: Date.now() - began }));
        s.on('error', (e) => text || no(e));
        s.write(`POST /put/piece?id=${id}&at=0 HTTP/1.1\r\nHost: x\r\n${auth}Content-Length: 500000000\r\n\r\n`); // and not one byte of it
      });
      expect(got.text).toMatch(/^HTTP\/1\.0 401 .*wrong secret/s);
      expect(got.ms).toBeLessThan(4000);
    }
    // with the secret, a piece that is too big, or does not fit, is not taken in either
    const big = await fetch(`${w.pc.url}/put/piece?id=${id}&at=0`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: new Uint8Array(17 * MB) }).catch((e) => e);
    if (big.status) expect(big.status).toBe(413);
    const gap = await fetch(`${w.pc.url}/put/piece?id=${id}&at=5`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: new Uint8Array(10) });
    expect([gap.status, (await gap.json()).error]).toEqual([409, 'this piece does not fit: 0 bytes are here, it begins at 5']);
    expect(statSync(join(w.share, w.files()[0])).size).toBe(0);
    await pcCall(w.pc, '/put/drop', { id });
    nothingLeft(w);
  }, 30000);
});

describe('an older pc-files.py on the computer', () => {
  it('a big file: says that the new copy is needed, before it asks, and sends nothing; a small one goes as before', async () => {
    globalThis.__ocmPcHttp = async (url, o) => {
      if (url.includes('/put')) return { status: 404, headers: {}, body: '{"error":"not found"}' };
      const r = await http(url, o);
      if (!url.endsWith('/health')) return r;
      const body = JSON.stringify({ ...JSON.parse(r.body), version: 12 });
      return { ...r, body, headers: {} };
    };
    try {
      const old = await computer({ secret: 'short-secret' }); // (its answers are not signed, so the version can be played)
      film(9 * MB);
      const p = link();
      const r = await send(old, ctx(old, 'ask', { ask: () => expect.fail('asked for nothing') }));
      expect(r.result).toMatch(/^Not sent: pc-files\.py on Desk is version 12, and this needs version 13 – copy the new scripts\/pc-files\.py to the computer/);
      expect(p.log.opened).toBe(0);
      const b = film(3 * MB);
      expect(await send(old)).toMatchObject({ ok: true, meta: { bytes: b.length } });
      expect(readFileSync(join(old.share, 'film.mp4')).equals(b)).toBe(true);
      expect(p.log.opened).toBe(0);
    } finally {
      delete globalThis.__ocmPcHttp;
    }
  }, 20000);
});

it('the tool says what from_phone does', () => {
  const f = pcDefs([{ name: 'Desk' }]).find((d) => d.function.name === 'pc_write').function;
  expect(f.parameters.properties.from_phone.description).toContain('linked phone folder');
  expect(f.description).toMatch(/any size.*without a phone_import or a second copy on the phone/);
});

describe('after the review', () => {
  it('a very slow line: a piece that takes too long goes on in smaller parts, also when all of it had got there', async () => {
    const w = await computer();
    const b = film(9 * MB + 5);
    globalThis.__ocmPcPieceMs = 400;
    const big = 600000; // no more gets through in time
    const p = link();
    const post = p.sendPost;
    let late = 0;
    p.sendPost = async (o) => {
      const r = await post(o);
      return p.log.parts.at(-1) <= big ? r : (late++, new Promise(() => {})); // it is there, and the answer comes too late
    };
    expect(await send(w)).toMatchObject({ ok: true });
    expect(readFileSync(join(w.share, 'film.mp4')).equals(b)).toBe(true);
    expect(late).toBeGreaterThan(0);
    expect(p.log.most).toBe(MB); // and the next pieces are small ones
    // the same when nothing of the big ones gets there
    const q = link();
    const was = q.sendPost;
    q.sendPost = (o) => ((o.length || (o.url.endsWith('at=0') ? MB : 0)) > big ? new Promise(() => {}) : was(o));
    expect(await send(w, ctx(w), { path: 'proj/two.mp4' })).toMatchObject({ ok: true });
    expect(readFileSync(join(w.share, 'two.mp4')).equals(b)).toBe(true);
    expect(q.log.parts[0]).toBe(MB / 4);
    nothingLeft(w, ['film.mp4', 'two.mp4']);
  }, 30000);
  it('sent a second time (the app was closed before it heard that it was saved): nothing is touched, the .bak stays', async () => {
    const w = await computer();
    writeFileSync(join(w.share, 'film.mp4'), 'the old one');
    film(3 * MB);
    link();
    expect((await send(w)).result).toMatch(/kept as proj\/film\.mp4\.bak/);
    const was = statSync(join(w.share, 'film.mp4')).mtimeMs;
    expect(await send(w)).toMatchObject({ ok: true, result: expect.stringMatching(/is this very file already .*nothing was changed there/) });
    expect(statSync(join(w.share, 'film.mp4')).mtimeMs).toBe(was);
    expect(readFileSync(join(w.share, 'film.mp4.bak'), 'utf8')).toBe('the old one');
    nothingLeft(w, ['film.mp4', 'film.mp4.bak']);
  }, 20000);
  it('killed at the worst moment, between the two names: the next start puts the old version where it belongs', async () => {
    const w = await computer({ env: { PC_FILES_PUT_QUIET: '0.1' } });
    await w.end();
    const token = (i) => String(i).repeat(16);
    const put = (i, note, files) => {
      const d = join(w.share, `d${i}`);
      mkdirSync(d);
      const f = (n) => join(d, n === 'tmp' ? `film.pc-files-${token(i)}.part` : n === 'keep' ? `film.pc-files-${token(i)}.old` : n);
      for (const [n, t] of Object.entries(files)) {
        writeFileSync(f(n), t);
        utimesSync(f(n), 1, 1);
      }
      mkdirSync(join(w.conf, 'incoming'), { recursive: true });
      writeFileSync(join(w.conf, 'incoming', `${token(i)}.json`), JSON.stringify({ tmp: f('tmp'), keep: f('keep'), real: f('film.mp4'), made: [], dev: statSync(d).dev, ...note }));
      return () => Object.fromEntries(readdirSync(d).sort().map((n) => [n, readFileSync(join(d, n), 'utf8')]));
    };
    const cases = [
      [put(1, {}, { tmp: 'new', keep: 'old', 'film.mp4': 'old', 'film.mp4.bak': 'older' }), { 'film.mp4': 'old', 'film.mp4.bak': 'older' }], // not replaced yet
      [put(2, { bak: [5, 1e9] }, { keep: 'old', 'film.mp4': 'new', 'film.mp4.bak': 'older' }), { 'film.mp4': 'new', 'film.mp4.bak': 'old' }], // replaced
      [put(3, { moved: true }, { tmp: 'new', keep: 'old', 'film.mp4.bak': 'older' }), { 'film.mp4': 'old', 'film.mp4.bak': 'older' }], // moved away, the new one not there yet
      [put(4, { moved: true }, { tmp: 'new', keep: 'old', 'film.mp4': 'made by the user since' }), { 'film.mp4': 'made by the user since', 'film.mp4.bak': 'old' }],
    ];
    const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '0.1' } });
    await until(() => !again.notes().length, 'settled');
    for (const [now, then] of cases) expect(now()).toEqual(then);
  }, 20000);
  it('the answer was lost: the same call asks first, also after a call while the computer was still away, and sends nothing again', async () => {
    const w = await computer();
    film(3 * MB);
    const p = link();
    globalThis.__ocmPcAwayMs = 300;
    let gone = false;
    globalThis.__ocmPcHttp = async (url, o) => {
      if (gone) throw new Error('Network is unreachable');
      if (!url.endsWith('/put/done')) return http(url, o);
      gone = true;
      http(url, o).catch(() => {});
      throw new Error('Connection reset');
    };
    expect((await send(w)).result).toMatch(/not known whether proj\/film\.mp4 was saved/);
    await send(w).catch(() => {}); // still away
    await until(() => w.files().includes('film.mp4'), 'saved');
    delete globalThis.__ocmPcHttp;
    const n = p.log.parts.length;
    expect(await send(w)).toMatchObject({ ok: true, result: expect.stringMatching(/already .*saved the first time.*Nothing was sent again/) });
    expect(p.log.parts.length).toBe(n);
  }, 20000);
  it('Stop while it is compared: that ends there, and the old file stays', async () => {
    const slow = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(slow, 'sitecustomize.py'), 'import os, time\n_fsync = os.fsync\ndef fsync(f):\n    if os.fstat(f).st_size > 1 << 20:\n        open(os.environ["AT_IT"], "w").close()\n        time.sleep(2)\n    return _fsync(f)\nos.fsync = fsync\n');
    const w = await computer({ env: { PYTHONPATH: slow, AT_IT: join(slow, 'at-it') } });
    writeFileSync(join(w.share, 'film.mp4'), 'the old one');
    film(3 * MB);
    link();
    const stop = new AbortController();
    const r = send(w, { ...ctx(w), signal: stop.signal });
    await until(() => readdirSync(slow).includes('at-it'), 'comparing');
    stop.abort();
    expect(await r).toMatchObject({ ok: false, result: 'Stopped: nothing was saved or replaced on Desk.' });
    expect(readFileSync(join(w.share, 'film.mp4'), 'utf8')).toBe('the old one');
    nothingLeft(w, ['film.mp4']);
  }, 20000);
  it('a write-protected file is refused before anything is sent', async () => {
    const w = await computer();
    writeFileSync(join(w.share, 'film.mp4'), 'the old one');
    chmodSync(join(w.share, 'film.mp4'), 0o444);
    film(3 * MB);
    const p = link();
    expect(await send(w)).toMatchObject({ ok: false, result: expect.stringMatching(/write-protected on this computer.*Nothing was saved or replaced/) });
    expect(p.log.parts).toEqual([]);
    nothingLeft(w, ['film.mp4']);
  }, 20000);
  it('the .bak cannot be replaced: the old versions wait beside it; when it can, the newest becomes the .bak and only then the older ones go', async () => {
    const site = mkdtempSync(join(tmpdir(), 'site-'));
    writeFileSync(join(site, 'sitecustomize.py'), `import os\n_replace = os.replace\ndef replace(a, b):\n    if str(b).endswith(".bak") and not os.path.exists(${JSON.stringify(join(site, 'free'))}):\n        raise PermissionError(13, "in use", b)\n    return _replace(a, b)\nos.replace = replace\n`);
    const w = await computer({ env: { PYTHONPATH: site, PC_FILES_PUT_QUIET: '1' } });
    writeFileSync(join(w.share, 'film.mp4'), 'the first');
    writeFileSync(join(w.share, 'film.mp4.bak'), 'an earlier one');
    link();
    const one = film(MB);
    expect((await send(w)).result).toMatch(/kept as proj\/film\.mp4\.pc-files-\w+\.old \(it could not become the \.bak/);
    film(MB);
    expect((await send(w)).ok).toBe(true);
    await sleep(2500); // swept a few times
    const old = () => w.files().filter((n) => n.endsWith('.old'));
    expect(old().map((n) => readFileSync(join(w.share, n)).equals(one)).sort()).toEqual([false, true]); // and "the first"
    expect(readFileSync(join(w.share, 'film.mp4.bak'), 'utf8')).toBe('an earlier one');
    unlinkSync(join(w.share, 'film.mp4')); // deleted by the user: the old one does not come back under its name
    writeFileSync(join(site, 'free'), '');
    await until(() => !w.notes().length, 'settled');
    expect(w.files()).toEqual(['film.mp4.bak']);
    expect(readFileSync(join(w.share, 'film.mp4.bak')).equals(one)).toBe(true);
  }, 20000);
  it('… but never over another .bak: that and the waiting one stay, until this program has kept a newer version', async () => {
    const w = await computer({ env: { PC_FILES_PUT_QUIET: '0.1' } });
    await w.end();
    mkdirSync(join(w.conf, 'incoming'), { recursive: true });
    const one = (i, bak, make) => {
      const d = join(w.share, `d${i}`);
      const token = String(i).repeat(16);
      const [f, keep] = ['film.mp4', `film.mp4.pc-files-${token}.old`].map((n) => join(d, n));
      mkdirSync(d);
      writeFileSync(f, 'now');
      writeFileSync(keep, 'waits');
      make(`${f}.bak`);
      writeFileSync(join(w.conf, 'incoming', `${token}.json`), JSON.stringify({ tmp: keep.replace(/old$/, 'part'), keep, real: f, made: [], dev: statSync(d).dev, bak, n: 1 }));
      return () => readdirSync(d).sort().map((n) => (lstatSync(join(d, n)).isFile() ? readFileSync(join(d, n), 'utf8') : n));
    };
    const at = (n) => (b) => (writeFileSync(b, 'the user'), utimesSync(b, n, n));
    const stay = [
      one(1, [8, 1e9], at(2)), // a second newer
      one(2, [8, 1e9], at(3601)), // an hour, as FAT does it
      one(3, [7, 1e9], at(1)), // another size
      one(4, null, at(1)), // there was none
    ];
    const folder = one(5, null, (b) => mkdirSync(b));
    const link = one(6, null, (b) => symlinkSync('/nowhere', b));
    const goes = [one(7, [8, 1e9], at(1)), one(8, [8, 1e9], () => {})]; // exactly that one; deleted
    const again = await computer({ dir: w.dir, env: { PC_FILES_PUT_QUIET: '0.1' } });
    await until(() => again.notes().length === 6, 'two settled');
    await sleep(700);
    for (const x of stay) expect(x()).toEqual(['now', 'the user', 'waits']);
    expect(folder()).toEqual(['now', 'film.mp4.bak', 'waits']);
    expect(link()).toEqual(['now', 'film.mp4.bak', 'waits']);
    for (const x of goes) expect(x()).toEqual(['now', 'waits']);
    // a small save keeps "now" as the .bak
    const save = (args) => runPcTool('pc_write', { path: 'proj/d1/film.mp4', content: 'small', ...args }, ctx(again));
    expect((await save({ backup: false })).ok).toBe(true);
    expect(stay[0]()).toEqual(['small', 'the user', 'waits']);
    expect((await save({ content: 'and again' })).ok).toBe(true);
    expect(stay[0]()).toEqual(['and again', 'small']);
    await until(() => again.notes().length === 5, 'its note is gone');
  }, 20000);
  it('at the start: a file of the user that was moved aside comes back at once, and half-written notes of its own go', async () => {
    const w = await computer();
    await w.end();
    const token = 'b'.repeat(16);
    const f = (n) => join(w.share, n);
    writeFileSync(f(`film.pc-files-${token}.part`), 'new'); // written this very moment
    writeFileSync(f(`film.pc-files-${token}.old`), 'the only one');
    const d = join(w.conf, 'incoming');
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, `${token}.json`), JSON.stringify({ tmp: f(`film.pc-files-${token}.part`), keep: f(`film.pc-files-${token}.old`), real: f('film.mp4'), made: [], dev: statSync(w.share).dev, moved: true, bak: null }));
    const names = ['config.json.12.tmp', `incoming/${token}.json.12.tmp`, 'mine.json.12.tmp', 'config.json.tmp'].map((n) => join(w.conf, n));
    for (const n of names) {
      writeFileSync(n, '{}');
      utimesSync(n, 1, 1);
    }
    const young = join(w.conf, 'config.json.13.tmp');
    writeFileSync(young, '{}');
    const again = await computer({ dir: w.dir }); // (600 s quiet)
    expect(w.files()).toEqual(['film.mp4']);
    expect(readFileSync(f('film.mp4'), 'utf8')).toBe('the only one');
    expect(again.notes()).toEqual([]);
    expect([...names, young].map((n) => existsSync(n))).toEqual([false, false, true, true, true]);
  }, 20000);
  it('Windows: a write-protected temporary file goes, one with a second name keeps its rights', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    const d = mkdtempSync(join(tmpdir(), 'win-'));
    const py = `import os, stat\nIS_WIN = True\n_rm = os.remove\ndef _remove(p):\n    if os.lstat(p).st_mode & 0o200:\n        _rm(p)\n${src.slice(src.indexOf('def _unprotect('), src.indexOf('def _keep_to_bak('))}
os.chdir(${JSON.stringify(d)})
for n in ("a", "b"):
    open(n, "w").close()
    os.chmod(n, 0o444)
os.link("b", "b2")
_drop_file("a")
_drop_file("b2")
print(sorted(os.listdir(".")), oct(os.stat("b").st_mode & 0o777))`;
    expect(execFileSync('python3', ['-c', py], { encoding: 'utf8' }).trim()).toBe("['b', 'b2'] 0o444");
  });
  it('the words for FAT32 and for a path that is too long for Windows', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    const part = (a, b) => src.slice(src.indexOf(a), src.indexOf(b));
    const py = `import errno, json\nMAX_PIECE = 16 << 20\n${part('FAT32_ENDS = ', 'def _note(')}${part('def too_long(', 'def _long_paths')}
full = OSError(errno.ENOSPC, "x")
print(json.dumps([disk_words(full), disk_words(full, (1 << 32) + 5, 1 << 33), disk_words(full, (1 << 32) + 5, 1 << 20), disk_words(full, 1 << 34, 1 << 33), too_long("C:/" + "a" * 250, "C:/t", False), too_long("C:/" + "a" * 253, "C:/t", False)[:46], too_long("C:/" + "a" * 253, "C:/t", True)]))`;
    const diskFull = 'the disk of this computer is full';
    expect(JSON.parse(execFileSync('python3', ['-c', py]))).toEqual([diskFull, 'that disk cannot have a file so big (FAT32 ends at 4 GB)', diskFull, diskFull, '', 'that path is too long for Windows: 260 charact', '']);
  });
});

it('names Windows cannot have are refused (only there)', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  const part = src.slice(src.indexOf('_WIN_DEVICE = '), src.indexOf('def save_target'));
  const names = ['game/NUL', 'NUL.txt', 'com1.zip', 'x/aux', 'a.txt:hidden', 'what?.txt', 'end.', 'end ', 'C:/Users/me/con', 'nul .txt', 'Common/console.txt', 'C:/Users/me/a b.mp4', 'proj/film.mp4', 'lpt10.txt', '日本.txt'];
  const out = execFileSync('python3', ['-c', `import re, sys, json\n${part}\nprint(json.dumps([bool(windows_refuses(n)) for n in json.load(sys.stdin)]))`], { input: JSON.stringify(names) });
  expect(JSON.parse(out)).toEqual([true, true, true, true, true, true, true, true, true, true, false, false, false, false, false]);
});
