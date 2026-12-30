import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
// Docker Hub, as it answers for Debian's image (decision 190): a token, the list of images, the arm64 one's layers
const LAYER = 'sha256:' + 'ab'.repeat(32);
vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, o = {}) => {
    // GitHub, where Debian's image builder publishes the same image (tests switch it off to reach Docker Hub)
    if (url.startsWith('https://raw.githubusercontent.com/')) {
      if (globalThis.__noGithub || !url.endsWith('/dist-arm64v8/trixie/slim/oci/index.json')) return { status: 404, headers: {}, body: '404: Not Found' };
      const man = { layers: [{ mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', size: 30213962, digest: 'sha256:' + 'cd'.repeat(32) }] };
      return { status: 200, headers: {}, body: JSON.stringify({ manifests: [{ digest: 'sha256:m', platform: { os: 'linux', architecture: 'arm64', variant: 'v8' }, data: btoa(JSON.stringify(man)) }] }) };
    }
    const auth = o.headers?.Authorization;
    if (url.startsWith('https://auth.docker.io/token')) return { status: 200, headers: {}, body: JSON.stringify({ token: 'tok123' }) };
    if (auth !== 'Bearer tok123') return { status: 401, headers: {}, body: '{}' };
    if (url.endsWith('/manifests/trixie-slim'))
      return { status: 200, headers: {}, body: JSON.stringify({ manifests: [{ digest: 'sha256:amd', platform: { os: 'linux', architecture: 'amd64' } }, { digest: 'sha256:arm', platform: { os: 'linux', architecture: 'arm64', variant: 'v8' } }] }) };
    if (url.endsWith('/manifests/sha256:arm')) return { status: 200, headers: {}, body: JSON.stringify({ layers: [{ mediaType: 'application/vnd.oci.image.layer.v1.tar+gzip', size: 29123456, digest: 'sha256:' + 'ab'.repeat(32) }] }) };
    return { status: 404, headers: {}, body: '' };
  },
}));
const { debianImage, clipOutput, plain, runShellTool, runShellJobTool, shellDefs, shellJobDefs, setShellSoftLimit, finishedResult, hookOutput, NOT_RUN, shellFolder, uninstallLinux } = await import('../../src/shell.js');
const { toolkitMeta } = await import('../../src/toolkit.js');
const { getJob, listJobs } = await import('../../src/jobs.js');
const { trimResult } = await import('../../src/context.js');
const { setAgentKeys } = await import('../../src/agentkeys.js');
const { setGithubAuth } = await import('../../src/github.js');

let calls;
let pending;
let verify;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const sleepCmd = 'sleep 45; echo ok';

// every command goes out with its start mark first (procs.startMark): the stand-in looks at the command itself
const marked = [];
const unmark = (a) => {
  const m = /^\{ read -r ocm_up[^\n]*\n/.exec(a.cmd || '');
  if (m) marked.push(a.cmd);
  return m ? { ...a, cmd: a.cmd.slice(m[0].length) } : a;
};
beforeEach(async () => {
  calls = [];
  pending = [];
  setShellSoftLimit(30000);
  const files = await toolkitMeta();
  verify = files.map((f) => f.sha256 + '  ' + f.name).join('\n');
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    exec: (a0) => {
      const a = unmark(a0);
      calls.push(a);
      // the toolkit check reads the installed copies back by hash
      if (a.cmd.includes("sha256sum 'job'")) return Promise.resolve({ output: verify, exit: 0 });
      if (/mkdir|touch|find |base64 -d/.test(a.cmd)) return Promise.resolve({ output: '', exit: 0 });
      if (a.cmd === sleepCmd) return new Promise((resolve) => pending.push(resolve));
      return Promise.resolve({ output: '\u001b[32mhello\u001b[0m\r\n', exit: 0 });
    },
    kill: async (a) => calls.push({ kill: a.id }),
  };
});

describe('built-in Linux', () => {
  it("finds Debian's arm64 image on GitHub (no sign-in, no download limit): the layer's address and its SHA-256 (decision 190)", async () => {
    expect(await debianImage()).toEqual({ url: 'https://raw.githubusercontent.com/debuerreotype/docker-debian-artifacts/dist-arm64v8/trixie/slim/oci/blobs/rootfs.tar.gz', sha256: 'cd'.repeat(32), size: 30213962 });
  });
  it("…and on Docker Hub when GitHub does not answer: the layer's address, its SHA-256 and the sign-in for it (decision 190)", async () => {
    globalThis.__noGithub = true;
    const i = await debianImage();
    expect(i).toEqual({ url: 'https://registry-1.docker.io/v2/library/debian/blobs/' + LAYER, sha256: 'ab'.repeat(32), size: 29123456, auth: 'Bearer tok123' });
    await expect(debianImage({ arch: 'riscv64' })).rejects.toThrow(/GitHub: the image list answered 404; Docker Hub: Docker Hub has no riscv64 Debian image/);
    delete globalThis.__noGithub;
  });
  it('strips colour codes and keeps the start and end of long output', () => {
    expect(plain('\u001b[31mred\u001b[0m')).toBe('red');
    const long = 'a'.repeat(30000);
    const c = clipOutput(long, 1000);
    expect(c.length).toBeLessThan(1100);
    expect(c).toMatch(/characters left out/);
  });
  it('the shell tool runs in a per-chat shell and reports the exit code', async () => {
    const r = await runShellTool({ command: 'echo hello', timeout_s: 5 }, { convId: 'c1' });
    expect(r.ok).toBe(true);
    expect(r.result).toContain('exit code 0');
    expect(r.result).toContain('hello');
    expect(calls.find((c) => c.cmd === 'echo hello')).toMatchObject({ id: 'chat:c1', cmd: 'echo hello', timeoutMs: 5000 });
    // the command's start is marked first, so a timeout stops what it started and not a server started just before
    expect(marked.some((c) => c.endsWith('\necho hello') && c.includes('/tmp/.ocm-start-'))).toBe(true);
  });
  it('two helper jobs at once each get a shell of their own; in one shell a second command waits its turn (decision 186)', async () => {
    // like Android: a shell refuses a command while another one runs in it
    const running = new Set();
    const ran = [];
    const exec0 = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (a) => {
      if (!/sleep 1; echo ok/.test(a.cmd)) return exec0(a);
      if (running.has(a.id)) return Promise.reject(new Error('The previous command in this shell is still running'));
      running.add(a.id);
      ran.push(a.id);
      return new Promise((res) => setTimeout(() => (running.delete(a.id), res({ output: 'ok\n', exit: 0 })), 60));
    };
    const ws = (id) => ({ id, files: {} });
    const both = await Promise.all(['job_aaaaaa', 'job_bbbbbb'].map((k) => runShellTool({ command: 'sleep 1; echo ok', timeout_s: 20 }, { convId: 'c5', workspace: ws('c5'), shellKey: k, shellCwd: '/workspace' })));
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(both.every((r) => /ok/.test(r.result))).toBe(true);
    expect(new Set(ran)).toEqual(new Set(['chat:c5:job_aaaaaa', 'chat:c5:job_bbbbbb']));
    // the same shell: no refusal, the second one waits
    ran.length = 0;
    const same = await Promise.all([1, 2].map(() => runShellTool({ command: 'sleep 1; echo ok', timeout_s: 20 }, { convId: 'c6', workspace: ws('c6') })));
    expect(same.map((r) => r.ok)).toEqual([true, true]);
    expect(ran).toEqual(['chat:c6', 'chat:c6']);
    globalThis.__ocmShell.exec = exec0;
  });
  it('two shells starting at once share one toolkit check: the second does not hash a script the first is writing (decision 187)', async () => {
    globalThis.__ocmShell.uninstall = async () => {};
    await uninstallLinux(); // a fresh root filesystem: the toolkit has to go in again
    calls.length = 0;
    const both = await Promise.all(['job_cccccc', 'job_dddddd'].map((k) => runShellTool({ command: 'echo hi', timeout_s: 5 }, { convId: 'c8', workspace: { id: 'c8', files: {} }, shellKey: k })));
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(both.some((r) => /toolkit NOT verified/.test(r.result))).toBe(false);
    // the check (and install) ran in one of the two shells only; the other waited for it
    expect(new Set(calls.filter((c) => c.cmd?.includes("sha256sum 'job'")).map((c) => c.id)).size).toBe(1);
  });
  it('a command given up on while it waited for the shell never runs later (decision 186)', async () => {
    let release;
    const cmds = [];
    const exec0 = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (a) => {
      if (/sleep 10/.test(a.cmd)) return (cmds.push('sleep'), new Promise((res) => (release = () => res({ output: '', exit: 0 }))));
      if (/x\.txt/.test(a.cmd)) return (cmds.push('echo'), Promise.resolve({ output: '', exit: 0 }));
      return exec0(a);
    };
    const holder = runShellTool({ command: 'sleep 10', timeout_s: 20 }, { convId: 'c7', workspace: { id: 'c7', files: {} } });
    await tick(20);
    const ac = new AbortController();
    const waiting = runShellTool({ command: 'echo X > x.txt', timeout_s: 20 }, { convId: 'c7', workspace: { id: 'c7', files: {} }, killOnAbort: true, signal: ac.signal });
    await tick(20);
    ac.abort();
    const r = await waiting; // answered at once, not when the shell is free
    expect(r.ok).toBe(false);
    expect(r.result).toBe(NOT_RUN + '.');
    release();
    await holder;
    await tick(50);
    expect(cmds).toEqual(['sleep']); // the echo never reached the shell
    globalThis.__ocmShell.exec = exec0;
  });
  it("a cancelled helper's command is killed, not left to finish and write later (decision 183)", async () => {
    // the real shell ends the command when it is killed: the fake one does the same
    globalThis.__ocmShell.kill = async (a) => {
      calls.push({ kill: a.id });
      pending.splice(0).forEach((resolve) => resolve({ output: 'partial\n', exit: 137 }));
    };
    for (const timeout_s of [20, undefined]) {
      const ac = new AbortController();
      const run = runShellTool({ command: sleepCmd, ...(timeout_s ? { timeout_s } : {}) }, { convId: 'c9', workspace: { id: 'c9', files: {} }, killOnAbort: true, signal: ac.signal });
      await tick(20);
      ac.abort();
      const r = await run;
      expect(r.ok).toBe(false);
      expect(r.result).toMatch(/KILLED mid-way: the job that ran it was cancelled.*kept in the files/);
      expect(calls.some((c) => c.kill === 'chat:c9')).toBe(true);
      calls.length = 0;
    }
    // the main assistant's own command (no killOnAbort) is not killed by its signal here
    const ac = new AbortController();
    const run = runShellTool({ command: sleepCmd, timeout_s: 20 }, { convId: 'c8', workspace: { id: 'c8', files: {} }, signal: ac.signal });
    await tick(20);
    ac.abort();
    await tick(20);
    expect(calls.some((c) => c.kill === 'chat:c8')).toBe(false);
    pending.splice(0).forEach((resolve) => resolve({ output: 'ok', exit: 0 }));
    expect((await run).ok).toBe(true);
  });
  it("a helper's command starts in the chat's /workspace, whatever folder the chat's shell was left in (decision 182)", async () => {
    const r = await runShellTool({ command: 'echo sh1 > harness_test/r3_sh.txt', timeout_s: 5 }, { convId: 'c1', shellCwd: '/workspace' });
    expect(r.ok).toBe(true);
    expect(calls.find((c) => /r3_sh/.test(c.cmd || ''))?.cmd).toBe("cd '/workspace' 2>/dev/null; echo sh1 > harness_test/r3_sh.txt");
    // the chat's own shell (not a helper) keeps its folder, as before
    await runShellTool({ command: 'pwd', timeout_s: 5 }, { convId: 'c1' });
    expect(calls.some((c) => c.cmd === 'pwd')).toBe(true);
  });
  it('a failing command is a failed result, and restart kills the old shell first', async () => {
    globalThis.__ocmShell.exec = async (a0) => { const a = unmark(a0); return (calls.push(a), a.cmd === 'false' ? { output: 'nope', exit: 2 } : { output: '', exit: 0 }); };
    const r = await runShellTool({ command: 'false', restart: true }, { convId: 'c1' });
    expect(r.ok).toBe(false);
    expect(r.result).toContain('exit code 2');
    expect(calls.some((c) => c.kill === 'chat:c1')).toBe(true);
  });
  it('tells the assistant how to get Linux when it is not installed', async () => {
    globalThis.__ocmShell.status = async () => ({ available: true, installed: false });
    const r = await runShellTool({ command: 'ls' }, {});
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/Settings › Connections › Linux terminal/);
    expect(shellDefs()[0].function.name).toBe('shell');
  });
});

describe('many chats use Linux (decision 710)', () => {
  const T0 = Date.now();
  afterEach(() => vi.useRealTimers());
  const use = (c, more) => runShellTool({ command: 'ls', timeout_s: 5, ...more }, { convId: c, workspace: { id: c, files: {} } });
  const kills = () => calls.filter((c) => c.kill).map((c) => c.kill);
  it('past eight shells the longest unused are let go, and their next command is told so', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: T0 + 5 * 3600000 }); // what earlier tests used is long unused: it goes first
    for (let i = 1; i <= 8; i++) await use('m' + i);
    calls = [];
    await use('m1'); // used again: no longer the oldest
    await use('m9'); // nine, but all just used: each stays
    expect(kills()).toEqual([]);
    vi.setSystemTime(T0 + 6 * 3600000);
    await use('m10');
    await tick();
    expect(kills()).toEqual(['chat:m2', 'chat:m3']);
    const again = await use('m2');
    expect(again.result).toContain('cd and variables are reset');
    expect((await use('m2')).result).not.toContain('reset');
    expect((await use('m1')).result).not.toContain('reset');
  });
  it('one with a command still running stays', async () => {
    setShellSoftLimit(5);
    const job = await use('n0', { command: sleepCmd, timeout_s: 600 });
    expect(job.result).toMatch(/job_/);
    setShellSoftLimit(30000);
    vi.useFakeTimers({ toFake: ['Date'], now: T0 + 12 * 3600000 });
    calls = [];
    for (let i = 1; i <= 9; i++) await use('n' + i);
    await tick();
    expect(kills()).not.toContain('chat:n0');
    expect(kills()).toContain('chat:m10'); // unused as long, nothing running
    pending.forEach((f) => f({ output: 'ok', exit: 0 }));
  });
});

describe('what a program tells the terminal itself is not output', () => {
  const link = (end, text) => `\u001b]8;;https://a.b/c${end}${text}\u001b]8;;${end}`;
  it('titles and links go, whichever way they end; their text and the lines around them stay', () => {
    expect(plain(`a ${link('\u0007', 'one')} b\nc ${link('\u001b\\', 'two')} d\nreal error\n\u001b]0;title\u0007end`)).toBe('a one b\nc two d\nreal error\nend');
    // one that never ends takes no other line with it
    expect(plain('\u001b]0;half a title\nreal error\nbeep\u0007')).toContain('\nreal error\nbeep');
  });
  it('many links do not hold the app up', () => {
    const t = Array.from({ length: 20000 }, (_, i) => link('\u001b\\', `file ${i}`)).join('\n');
    const t0 = performance.now();
    expect(plain(t).endsWith('\nfile 19999')).toBe(true);
    expect(performance.now() - t0).toBeLessThan(2000); // some 10 ms; each link looking on to the end of the text: many seconds
  });
});
describe('job handles', () => {
  it('an id from the job script is pointed at job out, not only "no job" (decision 269)', async () => {
    const r = await runShellJobTool({ action: 'poll', job_id: '17' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/No job 17 among the shell tool's jobs\. If 17 came from the job script \(job run\) inside the shell, follow it there: shell \{"command":"job out 17"\}/);
    expect((await runShellJobTool({ action: 'poll', job_id: 'job_zz' })).result).not.toMatch(/job script/);
    expect(JSON.stringify(shellDefs())).not.toMatch(/start it with & \(it is left alone\) and follow it with shell_job/);
  });
  it('returns a handle in well under a second instead of dying on a timeout', async () => {
    setShellSoftLimit(60);
    const t0 = Date.now();
    const r = await runShellTool({ command: sleepCmd }, { convId: 'c1', workspace: { id: 'c1', files: {} } });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(r.ok).toBe(true);
    expect(r.result).toMatch(/still running after/);
    expect(r.display.job).toMatch(/^job_/);
    expect(getJob(r.display.job)).toBeTruthy();
    const poll = await runShellJobTool({ action: 'poll', job_id: r.display.job });
    expect(poll.result).toMatch(/RUNNING/);
    // the command finishes later; the handle is still valid
    pending[0]({ output: 'ok\n', exit: 0 });
    await tick(20);
    await tick(20);
    const done = await runShellJobTool({ action: 'poll', job_id: r.display.job });
    expect(done.result).toMatch(/DONE exit=0/);
    expect(done.result).toContain('ok');
    expect(done.ok).toBe(true);
  });
  it('a job tells the chat when it ends (decision 199) – not one whose end was already seen, nor a helper’s', async () => {
    setShellSoftLimit(60);
    const told = [];
    const ctx = { convId: 'c3', workspace: { id: 'c3', files: {} }, onJobDone: (j) => told.push(j) };
    const r = await runShellTool({ command: sleepCmd }, ctx);
    expect(r.result).toContain('Chronicle sends you a message when it ends');
    expect(told.map((j) => j.id)).toEqual([r.display.job]);
    expect(told[0].seenDone).toBeFalsy();
    pending.at(-1)({ output: 'built\n', exit: 0 });
    await tick(20);
    await tick(20);
    await runShellJobTool({ action: 'poll', job_id: r.display.job });
    expect(told[0].seenDone).toBe(true); // polled after it ended: no message needed
    // a helper's job (its own shell) is not announced to the chat
    const helper = [];
    const h = await runShellTool({ command: sleepCmd }, { convId: 'c4', shellKey: 'chat:c4:job_x', workspace: { id: 'c4', files: {} }, onJobDone: (j) => helper.push(j) });
    expect(helper).toEqual([]);
    expect(h.result).not.toContain('Chronicle sends you a message');
    pending.forEach((resolve) => resolve({ output: 'ok', exit: 0 }));
    await tick(30);
  });
  describe('a finished job with a long output', () => {
    const KEY = 'zq-secret-0123456789';
    const PEM = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIabc123\n'.repeat(20)}-----END RSA PRIVATE KEY-----`;
    const build = (n, more = {}) => Array.from({ length: n }, (_, i) => more[i] ?? `[${i}] compiling module number ${i} of the project`).join('\n');
    const outs = (w) => Object.keys(w.files).filter((p) => p.startsWith('.out/'));
    const read = (w, p) => new TextDecoder().decode(w.files[p].data);
    let n = 0;
    // starts a job, ends it with this output, → a poll function
    const ended = async (output, { exit = 1, files = {}, workspace = { id: 'long' + ++n, files } } = {}) => {
      setShellSoftLimit(20);
      const ctx = { convId: 'long' + n, workspace };
      const id = (await runShellTool({ command: sleepCmd }, ctx)).display.job;
      pending.at(-1)({ output, exit });
      await getJob(id).done;
      return { w: workspace, job: getJob(id), poll: (args = {}) => runShellJobTool({ action: 'poll', job_id: id, ...args }, ctx) };
    };
    afterEach(() => {
      setAgentKeys([]);
      setGithubAuth({});
    });
    it('is saved once in .out/, and every poll says where', async () => {
      const { w, poll } = await ended(build(3000, { 900: 'src/a.js:42: error: undeclared x' }));
      const r = await poll();
      expect(r.result).not.toContain('undeclared x');
      const [path, ...others] = outs(w);
      expect(others).toEqual([]);
      expect(r.result).toContain(`is saved in ${path} – read parts of it with read_file`);
      expect(r.display.spilled).toBe(path);
      expect(r.result.length).toBeLessThan(14000); // not cut a second time by runTool
      expect(read(w, path)).toBe(build(3000, { 900: 'src/a.js:42: error: undeclared x' }));
      const first = w.files[path];
      expect((await poll({ lines: 0 })).result).toContain(path);
      expect((await poll({ action: 'wait', lines: 400 })).result).toContain(path);
      expect(outs(w)).toEqual([path]);
      expect(w.files[path]).toBe(first);
      // the path is still there when the result is old (context.js)
      expect(trimResult(r.result)).toContain(`the full output is in ${path}, if it is still there`);
      // deleted since: written again
      delete w.files[path];
      await poll();
      expect(outs(w)).toHaveLength(1);
    });
    it('holds no saved key, no GitHub token and no private key', async () => {
      setAgentKeys([{ name: 'DEMO', value: KEY }]);
      setGithubAuth({ githubToken: 'tok-0123456789abcdefghij' });
      const { w, poll } = await ended(build(3000, { 700: `key ${KEY} and ${btoa(KEY)}`, 701: `half \u001b[31m${KEY.slice(0, 8)}\u001b[0m${KEY.slice(8)}`, 800: 'token tok-0123456789abcdefghij', 900: PEM }));
      await poll();
      const text = read(w, outs(w)[0]);
      expect(text).toContain('key [key DEMO] and [key DEMO]');
      expect(text).toContain('half [key DEMO]');
      expect(text).toContain('token [GitHub token]');
      expect(text).toContain('[private key hidden]');
      for (const bad of [KEY, btoa(KEY), 'tok-0123', 'MIIabc123', '\u001b[']) expect(text).not.toContain(bad);
    });
    it('of an output over 512 KB the cut start holds no rest of a key', async () => {
      setAgentKeys([{ name: 'DEMO', value: KEY }]);
      const keep = 512 * 1024;
      for (const [secret, off] of [[KEY, 5], [PEM, 60]]) {
        const after = `\n${build(12000)}`.slice(0, keep - secret.length + off); // the cut falls inside the secret
        const { w, job, poll } = await ended('x'.repeat(2000) + secret + after);
        expect(job.output).toContain(secret.slice(off + 1, off + 14)); // half of it is in what the app kept
        await poll();
        const text = read(w, outs(w)[0]);
        expect(text).toMatch(/^… \[\d+ characters of earlier output left out\] …\n/);
        expect(text).not.toContain(secret.slice(off + 1, off + 14));
        expect(text).not.toContain('MIIabc123');
        expect(text).toContain('compiling module number 5000 ');
      }
    });
    it('is not saved when a poll can show it all, nor while it runs, nor without a workspace', async () => {
      const short = await ended(build(200));
      expect((await short.poll()).result).not.toContain('.out/');
      expect(outs(short.w)).toEqual([]);
      const bar = await ended(`${'\rReceiving objects: 37%'.repeat(2000)}\ndone`, { exit: 0 });
      expect((await bar.poll()).result).not.toContain('.out/');
      const none = await ended(build(3000), { workspace: null });
      expect((await none.poll()).result).toMatch(/DONE exit=1/);
      const ctx = { convId: 'longrun', workspace: { id: 'longrun', files: {} } };
      const id = (await runShellTool({ command: sleepCmd }, ctx)).display.job;
      const job = getJob(id);
      job.output = build(3000);
      const r = await runShellJobTool({ action: 'poll', job_id: id }, ctx);
      expect(r.result).toContain('a poll names the file in .out/ with all of it, once it has ended');
      expect(outs(ctx.workspace)).toEqual([]);
      job.output = 'short';
      expect((await runShellJobTool({ action: 'poll', job_id: id }, ctx)).result).not.toContain('.out/');
      pending.at(-1)({ output: 'ok', exit: 0 });
      await job.done;
    });
    it('with links and a window title in it is still saved whole', async () => {
      const link = (i) => `\u001b]8;;file:///src/${i}.js\u001b\\src/${i}.js\u001b]8;;\u001b\\ compiled for the project`;
      const { w, poll } = await ended(`${Array.from({ length: 900 }, (_, i) => link(i)).join('\n')}\n\u001b]0;done\u0007 finished`);
      const r = await poll();
      expect(r.result).toContain('src/899.js compiled for the project\n finished');
      const text = read(w, outs(w)[0]);
      expect(text.split('\n')).toHaveLength(901);
      expect(text).toContain('\nsrc/450.js compiled for the project\n');
      expect(text).not.toContain('\u001b');
    });
    it('keeps to the newest 30 saved outputs, and a full workspace does not cost the answer', async () => {
      const files = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`.out/shell-${i}.txt`, { data: new Uint8Array(1), mtime: 1000 + i }]));
      const { w, poll } = await ended(build(3000), { files });
      await poll();
      expect(outs(w)).toHaveLength(30);
      expect(w.files['.out/shell-0.txt']).toBeUndefined();
      expect(outs(w).some((p) => p.startsWith('.out/shell_job-'))).toBe(true);
      const full = await ended(build(3000), { files: Object.freeze({}) });
      expect((await full.poll()).result).toMatch(/DONE exit=1[\s\S]*module number 2999/);
    });
  });
  it('a job in the main shell does not block a second command', async () => {
    setShellSoftLimit(40);
    const job = await runShellTool({ command: sleepCmd }, { convId: 'c2', workspace: { id: 'c2', files: {} } });
    expect(job.display.job).toMatch(/^job_/);
    const second = await runShellTool({ command: 'echo hi', timeout_s: 5 }, { convId: 'c2', workspace: { id: 'c2', files: {} } });
    expect(second.result).toMatch(/busy with/);
    expect(calls.some((c) => c.id === 'chat:c2:aux' && c.cmd === 'echo hi')).toBe(true);
    pending.forEach((resolve) => resolve({ output: 'ok', exit: 0 }));
    await tick(30);
  });
  it('shell_job lists what is running and refuses an unknown id', async () => {
    const list = await runShellJobTool({ action: 'list' });
    expect(list.ok).toBe(true);
    const missing = await runShellJobTool({ action: 'poll', job_id: 'job_nope' });
    expect(missing.ok).toBe(false);
    expect(missing.result).toMatch(/No job/);
    expect(shellJobDefs()[0].function.name).toBe('shell_job');
    expect(listJobs()).toBeTruthy();
  });

  it('does not print a note that only repeats part of a longer one', () => {
    const longer = '1 file into /workspace; the two copies of output/_tr.bin disagreed (one was empty or neither had been synced yet) - the newer one won';
    const r = finishedResult({ output: '', exit: 0, cmd: 'ls' }, { notes: ['1 file into /workspace', longer] });
    const lines = r.result.split('\n');
    expect(lines.filter((l) => l.startsWith('1 file into /workspace'))).toHaveLength(1);
    expect(r.result).toContain(longer);
  });

  it('still prints notes that say different things', () => {
    const r = finishedResult({ output: '', exit: 0, cmd: 'ls' }, { prep: { note: '2 files into /workspace' }, post: { note: '1 file back from /workspace' }, notes: ['2 files into /workspace'] });
    expect(r.result).toContain('2 files into /workspace');
    expect(r.result).toContain('1 file back from /workspace');
    expect(r.result.match(/2 files into \/workspace/g)).toHaveLength(1);
  });
});

describe('a path outside /workspace in the file tools (decision 276)', () => {
  it('is refused with where to go, instead of landing in /workspace/root/…', async () => {
    const { outsideWorkspace, writeFileTool } = await import('../../src/codetools.js');
    expect(() => outsideWorkspace('/root/app/x.js')).toThrow(/\/root\/app\/x\.js is outside \/workspace – it is on the Linux shell's own disk.*\/workspace\/<name>/);
    expect(() => outsideWorkspace('/phone/a.txt')).toThrow(/phone_\* tools/);
    expect(() => outsideWorkspace('/workspace/a.txt', 'src/a.js', '', undefined)).not.toThrow();
    const w = { id: 'x', files: {} };
    await expect(writeFileTool({ path: '/root/app/x.js', content: 'a' }, {}, w)).rejects.toThrow(/outside \/workspace/);
    expect(Object.keys(w.files)).toEqual([]);
  });
});

describe('decision 602', () => {
  it('a command the phone refused says why, not "exit code null"', () => {
    const r = finishedResult({ output: '', exit: null, error: 'Could not run the command: the shell is gone', cmd: 'ls' });
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/^could not run: the shell is gone/);
  });
  it('a hook’s output is what it printed, without the app’s own lines', async () => {
    const quiet = finishedResult({ output: '', exit: 0, cmd: 'true' }, { job: { id: 'job_1' } });
    expect(quiet.result).toMatch(/printed nothing[\s\S]*job job_1/);
    expect(hookOutput(quiet)).toBe('');
    expect(hookOutput(finishedResult({ output: 'formatted\n', exit: 0, cmd: 'x' }, { job: { id: 'job_1' } })).trim()).toBe('formatted');
  });
  it('knows the folder the chat’s shell was left in', async () => {
    const ctx = { convId: 'c602', workspace: { id: 'c602', files: {} } };
    let at = '/phone/DCIM';
    const exec0 = globalThis.__ocmShell.exec;
    globalThis.__ocmShell.exec = (a) => (a.cmd.includes('@@PWD') ? Promise.resolve({ output: at ? `@@PWD ${at}\n` : '', exit: 0 }) : exec0(a));
    expect(await shellFolder(ctx)).toBe('/root'); // not started yet
    await runShellTool({ command: 'cd /phone/DCIM', timeout_s: 5 }, ctx);
    expect(await shellFolder(ctx)).toBe('/phone/DCIM');
    expect(await shellFolder(ctx, { restart: true })).toBe('/root');
    at = '';
    expect(await shellFolder(ctx)).toBe(null); // it does not say: the guard asks
  });
  it('killing a job that had ended by itself keeps its own end', async () => {
    setShellSoftLimit(20);
    const ctx = { convId: 'c603', workspace: { id: 'c603', files: {} } };
    const run = runShellTool({ command: sleepCmd, timeout_s: 100 }, ctx);
    const id = /job_\w+/.exec((await run).result)[0];
    pending.shift()({ output: 'broken\n', exit: 1 });
    await tick(20);
    const r = await runShellJobTool({ action: 'kill', job_id: id }, ctx);
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/already ended by itself/);
    expect(r.result).not.toMatch(/KILLED/);
  });
  it('a kill that failed is not reported as killed', async () => {
    setShellSoftLimit(20);
    const ctx = { convId: 'c604', workspace: { id: 'c604', files: {} } };
    const id = /job_\w+/.exec((await runShellTool({ command: sleepCmd, timeout_s: 100 }, ctx)).result)[0];
    globalThis.__ocmShell.kill = async () => {
      throw new Error('no answer');
    };
    const r = await runShellJobTool({ action: 'kill', job_id: id }, ctx);
    expect(r.ok).toBe(false);
    expect(r.result).toMatch(/could not stop it: .*no answer/);
  });
});
