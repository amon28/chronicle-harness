// Decision 742: the app brings its own pc-files.py to a computer. The real scripts/pc-files.py, tried with new versions that work and with
// every kind that does not; the one of version 13 comes out of git's history (skipped where that is not there).
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { chmodSync, chownSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SCRIPT, SECRET, http, sleep, until } from './helpers/pcreal.js';
import { pcCall, pcHealth } from '../../src/pcfiles.js';
import { forgetCable } from '../../src/pccable.js';
import { FIRST_SIGNED, HAS_UPDATE, KNOWN, installedCopy, ownScript, updateOf, updatePc, userSaidYes } from '../../src/pcupdate.js';

const NOW = readFileSync(SCRIPT, 'utf8');
const V = Number(/^VERSION = (\d+)/m.exec(NOW)[1]);
const sha = (t) => createHash('sha256').update(t).digest('hex');
const as = (v, text = NOW) => text.replace(/^VERSION = \d+/m, `VERSION = ${v}`);
const NEXT = as(V + 1);
/** NEXT with something put in before the line that starts to listen, or in place of a piece of it. */
const with_ = (code, at = '\nserver, give_up = None,') => {
  if (NEXT.split(at).length !== 2) throw new Error(`not there once: ${at}`);
  return NEXT.replace(at, () => `\n${code}${at}`);
};

const live = new Set();
const dirs = [];
const alive = (pid) => {
  try {
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); // ended, and nobody asked how: not alive
  } catch {
    return false;
  }
};
/** A copy of pc-files.py in a folder of its own: started by hand (the secret known to nobody else), or as at log-in. */
async function copy({ text = NOW, args = ['--full'], how = 'hand', dir = mkdtempSync(join(tmpdir(), 'pcup-')), env = {}, limit = 0, secret = SECRET, port = 0, user = 0 } = {}) {
  if (!dirs.includes(dir)) dirs.push(dir);
  const conf = join(dir, 'conf', 'chronicle-pc');
  mkdirSync(join(dir, 'share'), { recursive: true });
  mkdirSync(conf, { recursive: true });
  const at = how === 'hand' ? join(dir, 'pc-files.py') : join(conf, 'pc-files.py');
  if (text !== null) writeFileSync(at, text);
  if (how !== 'hand' && !existsSync(join(conf, 'config.json'))) {
    port ||= await new Promise((ok) => {
      const s = createServer().listen(0, '127.0.0.1', () => {
        const p = s.address().port;
        s.close(() => ok(p));
      });
    });
    writeFileSync(join(conf, 'config.json'), JSON.stringify({ folders: { proj: join(dir, 'share') }, write: true, dotfiles: true, full: args.includes('--full'), host: '127.0.0.1', port, secret }));
  }
  const log = join(conf, 'pc-files.log');
  const words = how === 'hand' ? [at, `proj=${join(dir, 'share')}`, '--host', '127.0.0.1', '--port', String(port), '--secret-stdin', '--no-qr', ...args] : [at, '--from-config', '--log', log];
  const py = execFileSync('python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
  if (user) for (const d of [dir, join(dir, 'conf'), conf, join(dir, 'share')]) chownSync(d, user, user); // the script stays another's
  const p = spawn(limit ? 'bash' : py, limit ? ['-c', `ulimit -f ${limit}; exec ${py} "$@"`, 'x', ...words] : words, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, XDG_CONFIG_HOME: join(dir, 'conf'), PC_FILES_UPDATE_S: '4,1.2', ...env }, ...(user ? { uid: user, gid: user } : {}) });
  live.add(p);
  const w = { dir, conf, at, proc: p, out: '' };
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (w.out += d));
  p.stdin.end(secret + '\n');
  if (how === 'hand') w.port = Number(await until(() => /Address \(home network\): http:\/\/127\.0\.0\.1:(\d+)/.exec(w.out)?.[1], `it did not start: ${w.out}`));
  else {
    w.port = JSON.parse(readFileSync(join(conf, 'config.json'), 'utf8')).port;
    await until(() => http(`http://127.0.0.1:${w.port}/hello?c=0123456789abcdef`).catch(() => null), 'it does not answer');
  }
  w.pc = { id: `pc${w.port}`, name: 'Desk', url: `http://127.0.0.1:${w.port}`, secret };
  w.file = () => readFileSync(at, 'utf8');
  /** What lies beside it, without its own name, the settings and the jobs. */
  w.beside = () => readdirSync(dirname(at)).filter((n) => n.startsWith('pc-files.py') && n !== 'pc-files.py');
  w.send = (text2, more = {}) => {
    const data = Buffer.from(text2);
    return pcCall(w.pc, '/update', { id: 'ab'.repeat(8), to: Number(/^VERSION = (\d+)/m.exec(text2)?.[1] || V + 1), sha256: sha(data), was: [sha(text ?? w.file())], data: data.toString('base64'), ...more }, { timeoutMs: 60000 });
  };
  w.ended = (state, ms = 15000) => until(async () => {
    const h = await pcHealth(w.pc).catch(() => null);
    return h?.update?.state === state && h;
  }, `the update did not end as "${state}": ${w.out}`, ms);
  w.end = (sig = 'SIGTERM') => new Promise((ok) => (live.delete(p), p.exitCode !== null || p.signalCode ? ok() : (p.once('exit', ok), p.kill(sig))));
  return w;
}
const silent = (port) => until(() => http(`http://127.0.0.1:${port}/hello?c=0123456789abcdef`).then(() => false, () => true), 'it still answers');

beforeEach(() => {
  forgetCable();
  globalThis.__ocmPcHttp = http;
  globalThis.__ocmPcUpdatePace = 0.15;
});
afterEach(async () => {
  for (const p of live) p.kill('SIGTERM');
  await Promise.all([...live].map((p) => p.exitCode !== null || p.signalCode || new Promise((ok) => p.once('exit', ok))));
  live.clear();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  delete globalThis.__ocmPcHttp;
  delete globalThis.__ocmPcUpdatePace;
});

describe('a new version that works', () => {
  test('started by hand: the same port, secret, folders and rights; the old file is kept; twice in a row; ended, both are gone', async () => {
    const w = await copy();
    const before = await pcHealth(w.pc);
    expect(await w.send(NEXT)).toEqual({ started: true, from: V, to: V + 1 });
    const h = await w.ended('done');
    expect({ ...h, version: V, update: undefined }).toEqual({ ...before, update: undefined });
    expect(h.version).toBe(V + 1);
    expect(w.file()).toBe(NEXT);
    expect(w.beside()).toEqual(['pc-files.py.before-update']);
    expect(readFileSync(join(w.dir, 'pc-files.py.before-update'), 'utf8')).toBe(NOW);
    expect(statSync(w.at).mode & 0o777).toBe(0o644);
    expect((await pcCall(w.pc, '/exec', { command: 'echo hi' })).stdout).toBe('hi\n');
    expect(w.proc.exitCode).toBe(null); // the window's own program is still there
    const third = as(V + 2);
    await w.send(third, { was: [sha(NEXT)] });
    expect((await w.ended('done')).version).toBe(V + 2);
    expect([w.file(), w.beside()]).toEqual([third, ['pc-files.py.before-update']]);
    await w.end();
    await silent(w.port);
    expect(w.out).not.toContain('Traceback');
  }, 40000);

  test('the copy that starts at log-in: --stop ends it, and the file that starts next is the new one', async () => {
    const w = await copy({ how: 'login' });
    await w.send(NEXT);
    await w.ended('done');
    const pid = Number(readFileSync(join(w.conf, 'pc-files.pid'), 'utf8'));
    expect(pid).toBe(w.proc.pid);
    execFileSync('python3', [w.at, '--stop'], { env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
    await silent(w.port);
    live.delete(w.proc);
    const again = await copy({ how: 'login', dir: w.dir, text: null });
    expect((await pcHealth(again.pc)).version).toBe(V + 1);
    expect(readFileSync(join(w.conf, 'pc-files.log'), 'utf8')).not.toContain('Traceback');
  }, 40000);

  test('the old one killed hard: the new one, which hangs on it, ends too; and if the new one ends, the old one says so with its exit code', async () => {
    const w = await copy();
    await w.send(NEXT);
    await w.ended('done');
    await w.end('SIGKILL');
    await silent(w.port);
    const w2 = await copy();
    await w2.send(with_("threading.Thread(target=lambda: (time.sleep(3), os._exit(7)), daemon=True).start()"));
    await w2.ended('done');
    live.delete(w2.proc);
    await until(() => w2.proc.exitCode === 7, 'the exit code is passed on');
  }, 40000);

  test('the phone goes away as soon as it has sent it, and the answer is lost', async () => {
    const w = await copy();
    await pcHealth(w.pc);
    globalThis.__ocmPcHttp = async (url, o) => {
      const r = await http(url, o);
      if (url.endsWith('/update')) throw new Error('Network error');
      return r;
    };
    await expect(w.send(NEXT)).rejects.toThrow('did not answer');
    globalThis.__ocmPcHttp = http;
    expect((await w.ended('done')).version).toBe(V + 1);
  }, 40000);
});

describe('a new version that does not work: the old one goes on and says why', () => {
  const BAD = {
    'ends at once': [with_('sys.exit(3)'), /ended by itself \(exit code 3\)/],
    'ends after a while': [with_('threading.Thread(target=lambda: (time.sleep(0.9), os._exit(4)), daemon=True).start()'), /ended by itself \(exit code 4\)/],
    'hangs before it listens': [with_('time.sleep(600)'), /did not answer within 4 s/],
    'hangs and does not let itself be ended': [with_('signal.signal(signal.SIGTERM, signal.SIG_IGN)\nLINE_IS_NOT_HEARD = True\ntime.sleep(600)'), /did not answer within 4 s/],
    'takes the port and does not answer': [with_('_s = socket.socket()\n_s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)\n_s.bind((host, port))\n_s.listen(50)\ntime.sleep(600)'), /did not answer within 4 s/],
    'answers, and then no more': [with_('threading.Thread(target=lambda: (time.sleep(0.8), server.shutdown(), time.sleep(600)), daemon=True).start()'), /stopped answering|ended by itself/],
    'has other rights than the old one': [with_('full = False'), /did not answer within 4 s/],
    'has another secret': [with_('secret = "x" * 30'), /did not answer within 4 s/],
  };
  for (const [what, [text, why]] of Object.entries(BAD)) {
    test(what, async () => {
      const w = await copy();
      const pid = w.proc.pid;
      await w.send(text);
      const h = await w.ended('back', 45000);
      expect(h.version).toBe(V);
      expect(h.update.why).toMatch(why);
      expect(w.proc.pid).toBe(pid);
      expect(w.file()).toBe(NOW);
      expect(w.beside()).toEqual([]);
      expect((await pcCall(w.pc, '/write', { path: 'proj/a.txt', data: 'aGk=' })).size).toBe(2);
      const left = execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(w.dir));
      expect(left).toHaveLength(1);
      await w.send(NEXT); // and a good one is still taken after it
      expect((await w.ended('done')).version).toBe(V + 1);
    }, 70000);
  }

  test('another program takes the port in between: the old one is back as soon as it is free', async () => {
    const w = await copy();
    await w.send(NEXT);
    const thief = createServer((s) => s.destroy());
    await until(() => new Promise((ok) => (thief.once('error', () => ok(false)), thief.listen(w.port, '127.0.0.1', () => ok(true)))), 'the port was never free', 5000).catch(() => null);
    if (!thief.listening) return expect((await w.ended('done')).version).toBe(V + 1); // the new one was quicker
    await sleep(6000);
    await new Promise((ok) => thief.close(ok));
    expect((await w.ended('back')).version).toBe(V);
    expect([w.file(), w.beside()]).toEqual([NOW, []]);
  }, 40000);

  test('--stop in the middle: nothing of it runs on, and the old file is there, whole', async () => {
    const w = await copy();
    await w.send(with_('time.sleep(600)'));
    await sleep(1200);
    await w.end();
    await silent(w.port);
    expect([w.file(), w.beside()]).toEqual([NOW, []]);
    expect(execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' })).not.toContain(w.dir);
  }, 30000);
});

describe('what is refused before anything changes', () => {
  const same = async (w, more = NOW) => {
    expect((await pcHealth(w.pc)).version).toBe(V);
    expect([w.file(), w.beside()]).toEqual([more, []]);
    expect(await pcCall(w.pc, '/list', { path: 'proj' })).toBeTruthy(); // it still takes requests
  };
  test('not whole, not newer, no Python, another version than it says, twice the same request, no signature', async () => {
    const w = await copy();
    await expect(w.send(NEXT, { sha256: sha('x') })).rejects.toThrow('did not arrive whole');
    await expect(w.send(as(V))).rejects.toThrow(`This computer has version ${V}. An older one, or the same, is not installed.`);
    await expect(w.send(as(12))).rejects.toThrow('An older one');
    await expect(w.send(NEXT, { to: String(V + 1) })).rejects.toThrow('missing');
    await expect(w.send(NEXT, { to: V + 5 })).rejects.toThrow(`does not say that it is version ${V + 5}`);
    await expect(w.send(as(12), { to: V + 1 })).rejects.toThrow('does not say that it is version'); // an old script called a new one
    await expect(w.send(NEXT + '\ndef (:\n')).rejects.toThrow("does not run with this computer's Python");
    // the secret sent as before version 11: refused, though it is the right one
    const plain = await http(`${w.pc.url}/update`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ id: 'ab'.repeat(8), to: V + 1, sha256: sha(NEXT), was: [sha(NOW)], data: Buffer.from(NEXT).toString('base64') }) });
    expect([plain.status, plain.body]).toEqual([403, expect.stringContaining('signed request')]);
    // a request caught on the way: sent again, and with another content
    let caught;
    globalThis.__ocmPcHttp = async (url, o) => {
      if (url.endsWith('/update')) caught = { url, o };
      return http(url, o);
    };
    await expect(w.send(NEXT, { was: [sha('other')] })).rejects.toThrow('It is not overwritten');
    globalThis.__ocmPcHttp = http;
    expect((await http(caught.url, caught.o)).status).toBe(409);
    const other = await http(caught.url, { ...caught.o, headers: { ...caught.o.headers, Authorization: caught.o.headers.Authorization.replace(/n="../, 'n="00') } });
    expect(other.status).toBe(401);
    // a neighbour changes the script on its way: the content is inside the signature
    globalThis.__ocmPcHttp = (url, o) => http(url, url.endsWith('/update') ? { ...o, body: o.body.replace(sha(NEXT), sha('evil')) } : o);
    await expect(w.send(NEXT)).rejects.toThrow('changed on the way');
    globalThis.__ocmPcHttp = http;
    await same(w);
  }, 60000);

  test('without --full, and with a secret that is too short', async () => {
    const w = await copy({ args: ['--write'] });
    await expect(w.send(NEXT)).rejects.toThrow('needs full control');
    await same(w);
    const s = await copy({ secret: 'short' });
    await expect(s.send(NEXT)).rejects.toThrow('signed request');
  }, 30000);

  test('a script that was changed, one in a git checkout, a write-protected one', async () => {
    const mine = NOW.replace('MAX_LIST = 2000', 'MAX_LIST = 3000');
    const w = await copy({ text: mine });
    await expect(w.send(NEXT, { was: [sha(NOW)] })).rejects.toThrow('it was changed, or it is another one already. It is not overwritten.');
    await same(w, mine);
    writeFileSync(w.at, NOW.replaceAll('\n', '\r\n')); // git on Windows writes its own line ends: that is no change
    mkdirSync(join(w.dir, '.git'));
    await expect(w.send(NEXT, { was: [sha(NOW)] })).rejects.toThrow('runs from a git checkout');
    rmSync(join(w.dir, '.git'), { recursive: true });
    chmodSync(w.at, 0o444);
    await expect(w.send(NEXT, { was: [sha(NOW)] })).rejects.toThrow('is write-protected. It stays that way.');
    chmodSync(w.at, 0o750);
    await w.send(NEXT, { was: [sha(NOW)] });
    await w.ended('done');
    expect(statSync(w.at).mode & 0o777).toBe(0o750);
  }, 40000);

  test('no room for it', async () => {
    const w = await copy({ limit: 100 });
    await expect(w.send(NEXT)).rejects.toThrow('cannot be saved beside the old one');
    await same(w);
  }, 30000);

  test.skipIf(process.getuid?.() !== 0)('a script that belongs to another user, in a folder of one\'s own', async () => {
    const w = await copy({ user: 65534, dir: mkdtempSync('/tmp/pcup-') }); // (the tests' own folder is closed to others)
    await expect(w.send(NEXT)).rejects.toThrow('may not be changed by the user pc-files.py runs as. It stays that way.');
    await same(w);
    expect(statSync(w.at).uid).toBe(0);
  }, 30000);

  test('a command runs, a file is on its way, another update is under way', async () => {
    const w = await copy();
    const j = await pcCall(w.pc, '/exec', { command: 'sleep 30', wait: 0 });
    await expect(w.send(NEXT)).rejects.toThrow('A command is still running on the computer (sleep 30). Nothing was changed.');
    await pcCall(w.pc, '/job', { job: j.job, kill: true });
    const put = await pcCall(w.pc, '/put', { path: 'proj/film.mp4', size: 5 });
    await expect(w.send(NEXT)).rejects.toThrow('A file is on its way');
    await pcCall(w.pc, '/put/drop', { id: put.id });
    await same(w);
    // a backup being checked: that goes on outside its request (741). The check is slowed down here
    const at = '    c["event"].set()\n\n\ndef do_check(b):';
    expect(NOW.split(at)).toHaveLength(2);
    const slow = NOW.replace(at, () => `    while not os.path.exists(real + ".go"):\n        time.sleep(0.05)\n${at}`);
    const w2 = await copy({ text: slow });
    writeFileSync(join(w2.dir, 'share', 'a.zip'), 'no zip');
    const check = await pcCall(w2.pc, '/backups/check', { path: 'proj/a.zip' });
    await expect(w2.send(NEXT)).rejects.toThrow('A backup is being checked on the computer. Nothing was changed.');
    await same(w2, slow);
    writeFileSync(join(w2.dir, 'share', 'a.zip.go'), '');
    await until(async () => (await pcCall(w2.pc, '/backups/check', { id: check.id })).read === undefined, 'the check is through');
    await w2.send(NEXT); // a check that is done, whose end was read, is no work
    expect((await w2.ended('done')).version).toBe(V + 1);
    const both = await Promise.allSettled([w.send(NEXT), w.send(NEXT, { id: 'cd'.repeat(8) })]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find((r) => r.reason).reason.message).toMatch(/under way|being updated/);
    expect((await w.ended('done')).version).toBe(V + 1);
  }, 40000);

  test('through a link: the file it points to is replaced, the link stays', async () => {
    const real = mkdtempSync(join(tmpdir(), 'pcup-'));
    dirs.push(real);
    writeFileSync(join(real, 'pc-files.py'), NOW);
    const dir = mkdtempSync(join(tmpdir(), 'pcup-'));
    symlinkSync(join(real, 'pc-files.py'), join(dir, 'pc-files.py'));
    const w = await copy({ dir, text: null });
    await w.send(NEXT);
    await w.ended('done');
    expect(readFileSync(join(real, 'pc-files.py'), 'utf8')).toBe(NEXT);
    expect(readdirSync(dir).filter((n) => n.startsWith('pc-files'))).toEqual(['pc-files.py']);
  }, 30000);
});

const old13 = (() => {
  try {
    const text = execFileSync('git', ['show', '42d37cd:scripts/pc-files.py'], { encoding: 'utf8', cwd: dirname(SCRIPT), maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] });
    return KNOWN[13].includes(sha(text)) ? text : '';
  } catch {
    return '';
  }
})();
const tap = { isTrusted: true };

describe('the app', () => {
  test('its own copy is the one source file, and the hash of the version before is known', async () => {
    const mine = await ownScript();
    expect(mine).toEqual({ version: V, text: NOW, sha: sha(NOW) });
    for (let v = FIRST_SIGNED; v < V; v++) expect(KNOWN[v]?.length, `put the SHA-256 of the last pc-files.py of version ${v} into KNOWN in src/pcupdate.js`).toBeGreaterThan(0);
    expect(KNOWN[V]).toBeUndefined();
  });

  test('which computers it offers it to', () => {
    const pc = { id: 'a', name: 'Desk', secret: SECRET, signed: true };
    const h = { version: V - 1, full: true };
    expect(updateOf(pc, h, V)).toEqual({ from: V - 1, to: V, can: true, why: '' });
    for (const v of [V, V + 1]) expect(updateOf(pc, { ...h, version: v }, V)).toBe(null);
    expect(updateOf(pc, undefined, V)).toBe(null);
    for (const [p, a, why] of [[pc, { version: 10, full: true }, 'too old'], [pc, { ...h, full: false }, 'full control (--full)'], [{ ...pc, secret: 'short' }, h, 'shorter than 16'], [{ ...pc, signed: undefined }, h, 'did not prove']]) {
      const u = updateOf(p, a, V);
      expect([u.can, u.why]).toEqual([false, expect.stringContaining(why)]);
      expect(u.why).toContain(`Copy the new scripts/pc-files.py (version ${V}) to Desk`);
    }
  });

  test('only a real tap starts it, for that computer, once', async () => {
    const pc = { id: 'a', name: 'Desk', secret: SECRET, url: 'http://127.0.0.1:1' };
    const sent = [];
    globalThis.__ocmPcHttp = async (url) => (sent.push(url), Promise.reject(new Error('Network error')));
    await expect(updatePc(pc)).rejects.toThrow('only by a tap');
    expect(userSaidYes({ isTrusted: false }, pc)).toBe(false); // a click() from a script
    await expect(updatePc(pc)).rejects.toThrow('only by a tap');
    expect(userSaidYes(tap, { ...pc, id: 'b' })).toBe(true);
    await expect(updatePc(pc)).rejects.toThrow('only by a tap');
    expect(userSaidYes(tap, pc)).toBe(true);
    await expect(updatePc({ ...pc, secret: 'another-secret-of-length' })).rejects.toThrow('only by a tap');
    expect(sent).toEqual([]);
    expect(userSaidYes(tap, pc)).toBe(true);
    await expect(updatePc(pc)).rejects.toThrow('did not answer');
    await expect(updatePc(pc)).rejects.toThrow('only by a tap'); // used up
  });

  test('nothing but the screen can reach it', () => {
    const users = execFileSync('git', ['grep', '-l', '-E', "pcupdate\\.js|'/update'", '--', 'src'], { encoding: 'utf8', cwd: join(dirname(SCRIPT), '..') }).trim().split('\n').filter((f) => f !== 'src/pcupdate.js');
    expect(users).toEqual(['src/app/pcfiles-ui.js']);
  });

  test('the command line of the installed copy, on Windows and elsewhere', () => {
    const at = 'C:\\Users\\Älex Ö\\AppData\\Roaming\\chronicle-pc\\pc-files.py';
    const py = 'C:\\Users\\Älex Ö\\AppData\\Local\\Programs\\Python\\Python312\\pythonw.exe';
    expect(installedCopy(`"${py}" "${at}" "--from-config" "--log" "C:\\x\\pc-files.log"`, true)).toEqual({ py, script: at });
    expect(installedCopy(`"${py}" "${at}" --from-config --log "C:\\x\\pc-files-boot.log"`, true)).toEqual({ boot: true });
    expect(installedCopy(`py pc-files.py --full`, true)).toBe(null);
    expect(installedCopy(`"${py}" "C:\\Users\\Alex\\Downloads\\pc-files.py" "--from-config"`, true)).toBe(null);
    expect(installedCopy(`"${py}" "C:\\a%TEMP%\\chronicle-pc\\pc-files.py" "--from-config"`, true)).toBe(null);
    expect(installedCopy(`/usr/bin/python3\n/home/a b/.config/chronicle-pc/pc-files.py\n--from-config\n--log\n/x\n`, false)).toEqual({ py: '/usr/bin/python3', script: '/home/a b/.config/chronicle-pc/pc-files.py' });
  });

  test('version 13 on Windows (played): how it is asked which Python runs, where the file goes, how it is started; the command is over at once and speaks later', async () => {
    const mac = (...p) => createHmac('sha256', SECRET).update(p.join('\n')).digest('hex');
    const at = 'C:\\Users\\Älex & Co\\AppData\\Roaming\\chronicle-pc\\pc-files.py';
    const py = 'C:\\Program Files\\Python312\\pythonw.exe';
    const calls = [];
    let asked = 0;
    let line = `"${py}" "${at}" "--from-config" "--log" "C:\\x\\pc-files.log"`;
    globalThis.__ocmPcHttp = async (url, o) => {
      const path = url.replace(/^http:\/\/[^/]+/, '');
      const b = JSON.parse(o.body || '{}');
      if (path.startsWith('/hello')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 13, s: '1.2', on: 0, p: mac('pc-files hello 1', path.split('=')[1], '1.2', 0) }) };
      if (path !== '/health') calls.push([path, b]);
      const out = {
        '/health': () => ({ app: 'pc-files', version: 13, full: true, write: true, os: 'Windows 11', folders: [] }),
        '/jobs': () => ({ jobs: [] }),
        '/exec': () => (b.command.startsWith('powershell') ? { stdout: Buffer.from(line).toString('base64') + '\r\n' } : { running: true, stdout: '' }),
        '/write': () => ({ size: 1 }),
        '/job': () => ({ running: false, stdout: ++asked > 2 ? '{"refused": "The disk is full."}\r\n' : '' }),
      }[path]();
      const body = JSON.stringify(out);
      return { status: 200, body, headers: { 'x-pc-proof': mac('pc-files answer 1', /n="([^"]+)"/.exec(o.headers.Authorization)[1], 200, sha(body)) } };
    };
    const pc = { id: 'a', name: 'Desk', secret: SECRET, url: 'http://192.168.1.5:8766' };
    userSaidYes(tap, pc);
    expect(await updatePc(pc)).toEqual({ ok: false, version: 13, words: 'Desk was not updated. The disk is full.' });
    const [jobs, look, write, run] = calls;
    expect([jobs[0], look[0], write[0], run[0]]).toEqual(['/jobs', '/exec', '/write', '/exec']);
    expect(Buffer.from(look[1].command.split(' ').pop(), 'base64').toString('utf16le')).toContain('Win32_Process');
    expect(write[1].path.startsWith(`${at}.update-0-`)).toBe(true);
    expect(Buffer.from(write[1].data, 'base64').toString()).toBe(NOW);
    expect(run[1].command).toMatch(/^"C:\\Program Files\\Python312\\pythonw\.exe" "C:.*\.update-0-[0-9a-f]{16}\.py" --from-config --install-over [A-Za-z0-9+/=]+$/);
    expect(run[1].command).toContain(`"${write[1].path}"`);
    expect(run[1].command.length).toBeLessThan(8000);
    expect(JSON.parse(Buffer.from(run[1].command.split(' ').pop(), 'base64').toString())).toMatchObject({ to: V, sha256: sha(NOW), was: KNOWN[13], job: run[1].job });
    expect(JSON.stringify(calls)).not.toContain(SECRET);
    line = `"${py}" "${at}" --from-config --log "C:\\x\\pc-files-boot.log"`;
    userSaidYes(tap, pc);
    expect((await updatePc(pc)).words).toBe('Desk was not updated. Nobody is signed in there. Sign in on the computer and try again.');
  }, 30000);

  // decision 765: the first PowerShell after a start of Windows can take over 20 seconds; that was “was started by hand”
  test.each([[1, 'Desk was not updated. Nobody is signed in there. Sign in on the computer and try again.'], [99, 'Desk was not updated. The computer took too long to say how pc-files.py runs there. Nothing was changed. Try again in a moment.']])('version 13 on Windows (played), a PowerShell that is slow to start: it is waited for (%i more questions)', async (slow, words) => {
    const mac = (...p) => createHmac('sha256', SECRET).update(p.join('\n')).digest('hex');
    const line = '"C:\\Python312\\pythonw.exe" "C:\\x\\chronicle-pc\\pc-files.py" --from-config --log "C:\\x\\pc-files-boot.log"';
    const calls = [];
    let asked = 0;
    globalThis.__ocmPcHttp = async (url, o) => {
      const path = url.replace(/^http:\/\/[^/]+/, '');
      const b = JSON.parse(o.body || '{}');
      if (path.startsWith('/hello')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 13, s: '1.2', on: 0, p: mac('pc-files hello 1', path.split('=')[1], '1.2', 0) }) };
      if (path !== '/health') calls.push([path, b]);
      const out = {
        '/health': () => ({ app: 'pc-files', version: 13, full: true, write: true, os: 'Windows 11', folders: [] }),
        '/jobs': () => ({ jobs: [] }),
        '/exec': () => ({ running: true, stdout: '', job: b.job }),
        '/job': () => (b.kill || ++asked >= slow ? { running: !b.kill && slow > 9, stdout: Buffer.from(line).toString('base64') + '\r\n' } : { running: true, stdout: '' }),
      }[path]();
      const body = JSON.stringify(out);
      return { status: 200, body, headers: { 'x-pc-proof': mac('pc-files answer 1', /n="([^"]+)"/.exec(o.headers.Authorization)[1], 200, sha(body)) } };
    };
    const pc = { id: 'a', name: 'Desk', secret: SECRET, url: 'http://192.168.1.5:8766' };
    userSaidYes(tap, pc);
    expect((await updatePc(pc)).words).toBe(words);
    expect(calls.some(([p]) => p === '/write')).toBe(false);
    const jobs = calls.filter(([p]) => p === '/job').map(([, b]) => b);
    expect(jobs.every((b) => b.job === calls.find(([p]) => p === '/exec')[1].job)).toBe(true);
    expect(jobs.some((b) => b.kill)).toBe(slow > 9); // what it left running would stop the next try
  }, 30000);

  test.each([['goes through', { ok: true, version: V, words: `✓ Desk has version ${V} now.` }], ['says no', { ok: false, version: 13, words: 'Version 13 is running on Desk again, nothing was changed. The disk is full.' }]])('version 13 on Windows (played), the new file is slow to start and %s after 16 s: that is what is said (765)', async (how, words) => {
    const mac = (...p) => createHmac('sha256', SECRET).update(p.join('\n')).digest('hex');
    const line = '"C:\\Python312\\pythonw.exe" "C:\\x\\chronicle-pc\\pc-files.py" --from-config --log "C:\\x\\pc-files.log"';
    let asked = 0;
    globalThis.__ocmPcHttp = async (url, o) => {
      const path = url.replace(/^http:\/\/[^/]+/, '');
      const b = JSON.parse(o.body || '{}');
      if (path.startsWith('/hello')) return { status: 200, body: JSON.stringify({ app: 'pc-files', version: 13, s: '1.2', on: 0, p: mac('pc-files hello 1', path.split('=')[1], '1.2', 0) }) };
      const out = {
        '/health': () => ({ app: 'pc-files', version: how === 'goes through' && asked > 15 ? V : 13, full: true, write: true, os: 'Windows 11', folders: [] }),
        '/jobs': () => ({ jobs: [] }),
        '/exec': () => (b.command.startsWith('powershell') ? { stdout: Buffer.from(line).toString('base64') } : { running: true, stdout: '' }),
        '/write': () => ({ size: 1 }),
        '/job': () => (asked++, { running: false, stdout: '', stderr: '' }), // the command is over at once, the program without a window goes on
        '/read': () => ({ data: Buffer.from('{"refused": "The disk is full."}\r\n').toString('base64') }),
      }[path]();
      const body = JSON.stringify(out);
      return { status: 200, body, headers: { 'x-pc-proof': mac('pc-files answer 1', /n="([^"]+)"/.exec(o.headers.Authorization)[1], 200, sha(body)) } };
    };
    const pc = { id: 'a', name: 'Desk', secret: SECRET, url: 'http://192.168.1.5:8766' };
    userSaidYes(tap, pc);
    expect(await updatePc(pc)).toEqual(words);
  }, 40000);

  test('version 14 and up: asked, tried, and said when it is done or why not', async () => {
    vi.resetModules();
    let text = NEXT;
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: text }));
    try {
      const m = await import('../../src/pcupdate.js');
      m.KNOWN[V] = [sha(NOW)];
      expect(V).toBeGreaterThanOrEqual(HAS_UPDATE);
      const w = await copy();
      const said = [];
      m.userSaidYes(tap, w.pc);
      const r = await m.updatePc(w.pc, { onStatus: (t) => said.push(t) });
      expect(r).toEqual({ ok: true, version: V + 1, words: `✓ Desk has version ${V + 1} now.` });
      expect(said).toEqual(['Asking Desk…', `Sending version ${V + 1} to Desk…`, `Desk tries version ${V + 1}. This takes about half a minute; it goes on if you close the app.`]);
      m.userSaidYes(tap, w.pc);
      expect((await m.updatePc(w.pc)).words).toBe(`Desk has version ${V + 1} already.`);
      // …changed by somebody
      const c = await copy({ text: NOW + '# mine\n' });
      m.userSaidYes(tap, c.pc);
      expect((await m.updatePc(c.pc)).words).toMatch(/^Desk was not updated\. The file .* It is not overwritten\./);
    } finally {
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
    text = '';
  }, 40000);

  test('a new one that does not work: the app says that the old one is back, and why', async () => {
    vi.resetModules();
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: with_('sys.exit(3)') }));
    try {
      const m = await import('../../src/pcupdate.js');
      m.KNOWN[V] = [sha(NOW)];
      const w = await copy();
      m.userSaidYes(tap, w.pc);
      expect(await m.updatePc(w.pc)).toEqual({ ok: false, version: V, words: `Version ${V} is running on Desk again, nothing was changed. The new one ended by itself (exit code 3).` });
    } finally {
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 40000);
});

const ofGit = (v) => {
  try {
    const cwd = dirname(SCRIPT);
    for (const c of execFileSync('git', ['log', '--format=%h', '--', 'pc-files.py'], { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'ignore'] }).trim().split('\n')) {
      const text = execFileSync('git', ['show', `${c}:scripts/pc-files.py`], { encoding: 'utf8', cwd, maxBuffer: 1 << 24, stdio: ['ignore', 'pipe', 'ignore'] });
      const at = Number(/^VERSION = (\d+)/m.exec(text)?.[1]);
      if (at === v) return KNOWN[v]?.includes(sha(text)) ? text : `version ${v} of ${c} is not in KNOWN`;
      if (!(at > v)) return '';
    }
  } catch {
    /* no history here */
  }
  return '';
};
// (765: the others that are out there; each is the last file of its version)
describe.each([11, 12, 14])('from the real version %i to the one in the app', (v) => {
  const text = ofGit(v);
  test.skipIf(!text)('the copy that starts at log-in is updated', async () => {
    expect(text).toContain(`\nVERSION = ${v}`);
    const w = await copy({ text, how: 'login' });
    await pcHealth(w.pc);
    userSaidYes(tap, w.pc);
    expect(await updatePc(w.pc)).toEqual({ ok: true, version: V, words: `✓ Desk has version ${V} now.` });
    expect([w.file() === NOW, w.beside()]).toEqual([true, ['pc-files.py.before-update']]);
    execFileSync('python3', [w.at, '--stop'], { env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
    await silent(w.port);
  }, 60000);
});

describe.skipIf(!old13)('the first time, from the real version 13', () => {
  const go = async (w) => (await pcHealth(w.pc), userSaidYes(tap, w.pc), updatePc(w.pc));
  test('the copy that starts at log-in is updated', async () => {
    const w = await copy({ text: old13, how: 'login' });
    expect(await go(w)).toEqual({ ok: true, version: V, words: `✓ Desk has version ${V} now.` });
    expect(w.file()).toBe(NOW);
    expect(w.beside()).toEqual(['pc-files.py.before-update']);
    expect(readFileSync(w.at + '.before-update', 'utf8')).toBe(old13);
    const pid = Number(readFileSync(join(w.conf, 'pc-files.pid'), 'utf8'));
    expect(alive(pid)).toBe(true);
    execFileSync('python3', [w.at, '--stop'], { env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
    await silent(w.port);
  }, 60000);

  test('a new one that does not work: version 13 runs again, and the app says why', async () => {
    vi.resetModules();
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: NOW.replace('\nserver, give_up = None,', '\nif CARRY:\n    sys.exit(3)\nserver, give_up = None,') }));
    try {
      const m = await import('../../src/pcupdate.js');
      const w = await copy({ text: old13, how: 'login' });
      await pcHealth(w.pc);
      m.userSaidYes(tap, w.pc);
      globalThis.__ocmPcUpdatePace = 0.5;
      expect(await m.updatePc(w.pc)).toEqual({ ok: false, version: 13, words: 'Version 13 is running on Desk again, nothing was changed. The new one ended by itself (exit code 3).' });
      expect([w.file(), w.beside()]).toEqual([old13, []]);
      execFileSync('python3', [w.at, '--stop'], { env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
      await silent(w.port);
    } finally {
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 60000);

  test('…also when the way it is started at log-in does nothing (Windows Script Host switched off, played), and another program had its port meanwhile', async () => {
    vi.resetModules();
    const text = NOW.replace('\nserver, give_up = None,', '\nif CARRY:\n    sys.exit(3)\nserver, give_up = None,').replace('    if IS_WIN and os.path.exists(autostart_paths()):', '    open(CONFIG + ".ways", "w").close()\n    if True:').replace('time.monotonic() + (20 if', 'time.monotonic() + (2 if').replace('or time.monotonic() - at < 20', 'or time.monotonic() - at < 1.5');
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: text }));
    let thief;
    try {
      const m = await import('../../src/pcupdate.js');
      const w = await copy({ text: old13.replace('time.time() + (30 if from_config', 'time.time() + (2 if from_config'), how: 'login' });
      m.KNOWN[13] = [sha(w.file())];
      await pcHealth(w.pc);
      m.userSaidYes(tap, w.pc);
      globalThis.__ocmPcUpdatePace = 0.5;
      const how = m.updatePc(w.pc);
      await until(() => existsSync(join(w.conf, 'config.json.ways')), 'it is started again', 30000);
      thief = createServer((s) => s.destroy()).on('error', () => {});
      await new Promise((ok) => (thief.once('listening', ok), thief.once('error', ok), thief.listen(w.port, '127.0.0.1')));
      const had = thief.listening;
      await sleep(7000); // longer than it tries to get its port
      if (had) await new Promise((ok) => thief.close(ok));
      expect(had).toBe(true);
      expect((await how).version).toBe(13);
      execFileSync('python3', [w.at, '--stop'], { env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
      await silent(w.port);
    } finally {
      thief?.close();
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 90000);

  test('…but not when it was stopped just then, or does not start at all: --stop stays --stop', async () => {
    vi.resetModules();
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: NOW.replace('\nserver, give_up = None,', '\nif CARRY:\n    sys.exit(3)\nserver, give_up = None,') }));
    try {
      const m = await import('../../src/pcupdate.js');
      // it notes each start, and ends as after --stop from the second one on
      const w = await copy({ text: old13.replace('\nVERSION = 13', '\nif "--from-config" in sys.argv:\n    open(__file__ + ".starts", "a").write("x")\n    if os.path.getsize(__file__ + ".starts") > 1:\n        sys.exit(0)\nVERSION = 13'), how: 'login' });
      m.KNOWN[13] = [sha(w.file())];
      await pcHealth(w.pc);
      m.userSaidYes(tap, w.pc);
      globalThis.__ocmPcUpdatePace = 0.1;
      await m.updatePc(w.pc);
      await until(() => readFileSync(`${w.at}.starts`, 'utf8').length > 1, 'it is started again', 20000);
      await until(() => !execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' }).includes(w.dir), 'nothing of it is left running', 5000);
      expect(readFileSync(`${w.at}.starts`, 'utf8')).toBe('xx');
    } finally {
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 60000);

  test('started by hand, changed, or with a command running: nothing is changed, and it says what to do', async () => {
    const hand = await copy({ text: old13 });
    const said = (await go(hand)).words;
    expect(said).toMatch(/only when it starts by itself at log-in \(--autostart\), not when it was started by hand\. This once, on the computer: stop it \(Ctrl\+C\), put the new one .* and start it as before\. .* After that the app can update it\.$/); // to its end: what the app shows is cut at 400
    expect([hand.file(), hand.beside()]).toEqual([old13, []]);
    const mine = old13 + '# mine\n';
    const w = await copy({ text: mine, how: 'login' });
    expect((await go(w)).words).toMatch(/not updated\. The file .* came with Chronicle in version 13: it was changed/);
    expect([w.file(), w.beside()]).toEqual([mine, []]);
    writeFileSync(w.at, old13);
    await pcCall(w.pc, '/exec', { command: 'sleep 20', wait: 0 });
    expect((await go(w)).words).toContain('A command is still running there (sleep 20)');
    expect((await pcHealth(w.pc)).version).toBe(13);
  }, 60000);
});

describe('found in the review', () => {
  test('while the new one is tried it takes no work: nothing is begun that would be cut off when it goes', async () => {
    const w = await copy({ env: { PC_FILES_UPDATE_S: '10,5' } });
    await w.send(with_('threading.Thread(target=lambda: (time.sleep(3), os._exit(4)), daemon=True).start()'));
    await until(async () => (await pcHealth(w.pc).catch(() => null))?.version === V + 1, 'the new one is tried');
    const mark = join(w.dir, 'begun');
    await expect(pcCall(w.pc, '/exec', { command: `touch ${mark}; sleep 60; echo done`, job: 'jabcdef012345', wait: 0 })).rejects.toThrow('is being updated');
    await expect(pcCall(w.pc, '/write', { path: 'proj/a.txt', data: 'aGk=' })).rejects.toThrow('nothing was done');
    await w.ended('back');
    expect([existsSync(mark), existsSync(join(w.dir, 'share', 'a.txt'))]).toEqual([false, false]);
    expect((await pcCall(w.pc, '/exec', { command: 'echo hi', job: 'jabcdef012345' })).stdout).toBe('hi\n'); // the same job, sent again, is not known from before
  }, 40000);

  test('the window it was started in is gone (nothing can be printed): the old one comes back all the same, and a good one is taken', async () => {
    const w = await copy();
    await w.send(with_('sys.stdout = sys.stderr = open(os.devnull, "w")\ntime.sleep(1)\nsys.exit(3)'));
    for (const s of [w.proc.stdout, w.proc.stderr]) s.destroy();
    expect((await w.ended('back')).version).toBe(V);
    await w.send(NEXT.replace('\nVERSION = ', '\nsys.stdout = sys.stderr = sys.stdout if "--version" in sys.argv else open(os.devnull, "w")\nVERSION = '));
    expect((await w.ended('done')).version).toBe(V + 1);
    expect(await pcCall(w.pc, '/list', { path: 'proj' })).toBeTruthy();
  }, 40000);

  test('another program on the computer holds the new one\'s place at its parent: the old one is not kept away for minutes', async () => {
    const w = await copy();
    const ports = () => {
      const mine = new Set(readdirSync(`/proc/${w.proc.pid}/fd`).flatMap((f) => { try { return [/socket:\[(\d+)\]/.exec(readlinkSync(`/proc/${w.proc.pid}/fd/${f}`))?.[1]]; } catch { return []; } }));
      return readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((p) => p[3] === '0A' && mine.has(p[9])).map((p) => parseInt(p[1].split(':')[1], 16)).filter((p) => p !== w.port);
    };
    const drips = [];
    const hold = setInterval(() => {
      for (const p of ports()) if (drips.length < 1) {
        const s = connect(p, '127.0.0.1');
        s.on('error', () => {});
        drips.push(s, setInterval(() => s.write('a'), 500));
      }
    }, 5);
    try {
      await w.send(with_('time.sleep(1)'));
      const h = await until(async () => { const x = await pcHealth(w.pc).catch(() => null); return ['done', 'back'].includes(x?.update?.state) && x; }, 'it is through', 20000);
      expect(drips.length).toBeGreaterThan(0);
      expect(h.version).toBeGreaterThanOrEqual(V);
    } finally {
      clearInterval(hold);
      clearInterval(drips[1]);
      drips[0]?.destroy();
    }
  }, 60000);

  test('the request came twice, because the first answer was lost: the app waits for how it ends', async () => {
    vi.resetModules();
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: NEXT }));
    try {
      const m = await import('../../src/pcupdate.js');
      m.KNOWN[V] = [sha(NOW)];
      const w = await copy();
      const pc = { ...w.pc, urls: [w.pc.url, w.pc.url.replace('127.0.0.1', 'localhost')] };
      await pcHealth(pc);
      let cut = 0;
      globalThis.__ocmPcHttp = async (url, o) => {
        const r = await http(url.replace('localhost', '127.0.0.1'), o);
        if (url.endsWith('/update') && !cut++) throw new Error('Network error'); // it arrived; its answer did not
        return r;
      };
      m.userSaidYes(tap, pc);
      expect((await m.updatePc(pc)).words).toBe(`✓ Desk has version ${V + 1} now.`);
      expect(cut).toBe(2);
    } finally {
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 40000);

  // The second review
  test('the window is held (a click in a Windows console): the new one is told that it may stay, and the old one listens again', async () => {
    // played with a pipe that is full, and that nobody reads
    const at = '\nDOORS.insert(0, server)';
    const held = '\nthreading.Thread(target=lambda: os.write(1, b"x" * 200000), daemon=True).start()';
    for (const [more, state] of [['', 'done'], ['\ntime.sleep(0.8)\nos._exit(3)', 'back']]) {
      const w = await copy();
      for (const s of [w.proc.stdout, w.proc.stderr]) s.removeAllListeners('data').pause();
      await w.send(with_(held + more, at));
      await w.ended(state);
      expect(await pcCall(w.pc, '/list', { path: 'proj' })).toBeTruthy();
      await w.end('SIGKILL');
    }
  }, 40000);

  test.skipIf(!old13)('the first time: a secret on the command line of a copy started by hand does not cross the Wi-Fi', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pcup-'));
    const w = await copy({ text: old13, dir, args: ['--full', '--secret', 'another-secret-of-mine'], secret: 'another-secret-of-mine' });
    const wire = [];
    globalThis.__ocmPcHttp = async (url, o) => {
      const r = await http(url, o);
      wire.push(r.body);
      return r;
    };
    await pcHealth(w.pc);
    userSaidYes(tap, w.pc);
    expect((await updatePc(w.pc)).words).toContain('not when it was started by hand');
    const out = wire.map((b) => JSON.parse(b).stdout).filter((x) => x !== undefined);
    expect(out).toHaveLength(1);
    expect(Buffer.from(out[0], 'base64').toString() + wire.join()).not.toContain('another-secret');
  }, 40000);

  test.skipIf(!old13)('the first time failed, and another program has the port: --stop ends the trying', async () => {
    vi.resetModules();
    vi.doMock('../../scripts/pc-files.py?raw', () => ({ default: NOW.replace('\nserver, give_up = None,', '\nif CARRY:\n    sys.exit(3)\nserver, give_up = None,').replace('\ndef start_installed(path):\n', '\ndef start_installed(path):\n    time.sleep(2)\n').replace('or time.monotonic() - at < 20', 'or time.monotonic() - at < 1.5') }));
    let thief;
    try {
      const m = await import('../../src/pcupdate.js');
      const w = await copy({ text: old13.replace('time.time() + (30 if from_config', 'time.time() + (2 if from_config'), how: 'login' });
      m.KNOWN[13] = [sha(w.file())];
      await pcHealth(w.pc);
      m.userSaidYes(tap, w.pc);
      globalThis.__ocmPcUpdatePace = 0.08;
      const how = m.updatePc(w.pc);
      thief = createServer((s) => s.destroy());
      await until(() => new Promise((ok) => (thief.removeAllListeners('error').removeAllListeners('listening'), thief.once('error', () => ok(false)), thief.listen(w.port, '127.0.0.1', () => ok(true)))), 'the port was never free', 30000);
      const running = () => execFileSync('ps', ['-eo', 'args='], { encoding: 'utf8' }).split('\n').filter((l) => l.includes(w.dir)).length;
      const jobs = join(w.conf, 'jobs');
      await until(() => readdirSync(jobs).some((n) => readFileSync(join(jobs, n), 'utf8').includes('"back"')), 'it goes back', 30000);
      await sleep(3000); // (the first start waits 2 s here, and the port is taken)
      const said = execFileSync('python3', [w.at, '--stop'], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: join(w.dir, 'conf') } });
      expect(said).toContain('Stopped the background copy.');
      await until(() => !running(), 'nothing of it goes on', 8000);
      thief.close();
      await sleep(3000);
      await silent(w.port);
      expect(running()).toBe(0);
      await how;
    } finally {
      thief?.close();
      vi.doUnmock('../../scripts/pc-files.py?raw');
      vi.resetModules();
    }
  }, 90000);
});
