// proot's seccomp mode: a speed switch that Android keeps too (ProotMode.java), and what the self-test says of it
import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let state, set, st;
globalThis.__ocmShell = {
  status: async () => st,
  exec: async (a) => ({ output: a.cmd === 'doctor 2>&1' ? 'kernel   Linux 6.6 aarch64' : '', exit: 0 }),
  prootMode: async (o) => {
    if ('on' in o) set.push(o.on);
    return state;
  },
  kill: async () => {},
  addListener: async () => ({ remove() {} }),
};
const { setSpeed, speedSwitches } = await import('../../src/speedswitch.js');
const { finishedResult, prootMode, shellStatus } = await import('../../src/shell.js');
const { runDoctorTool } = await import('../../src/doctor.js');
const tick = () => new Promise((r) => setTimeout(r));
const doctor = async () => (await runDoctorTool({ surfaces: ['shell'], network: false }, {})).result;

beforeEach(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  state = { state: 'off', why: '', others: 0 };
  st = { available: true, installed: true, abi: 'arm64-v8a', seccomp: true };
  set = [];
});

describe('the switch', () => {
  it('is there, on at first, and says when it counts', () => {
    const s = speedSwitches().find((x) => x.id === 'proot-seccomp');
    expect(s).toMatchObject({ at: true, on: true });
    expect(s.name.length).toBeLessThan(60);
    expect(s.hint).toMatch(/after the app is closed fully and opened again/);
  });

  it('is on at first in Android too, for shells that start before the page has said anything', () => {
    const java = readFileSync(join(import.meta.dirname, '../../android/app/src/main/java/dev/chronicle/app/ProotMode.java'), 'utf8');
    expect(java).toContain('return !"0".equals(store.get("on"));');
  });

  it('switched off by the user, it stays off', async () => {
    localStorage.setItem('speed:proot-seccomp', '0');
    st.seccomp = false;
    await shellStatus();
    await tick();
    expect(set).toEqual([]);
    expect(speedSwitches().find((x) => x.id === 'proot-seccomp').on).toBe(false);
  });

  it('says that a server ends with its proot, and no longer that no phone has tried it', () => {
    const s = speedSwitches().find((x) => x.id === 'proot-seccomp');
    expect(s.hint).toMatch(/everything in it ends, a server left running with nohup too/);
    expect(s.name + s.hint).not.toMatch(/not yet tried/);
  });

  it('tells Android when it is changed', () => {
    setSpeed('proot-seccomp', true);
    setSpeed('proot-seccomp', false);
    expect(set).toEqual([true, false]);
  });

  it('puts the copy in Android right when the two differ, and leaves it alone otherwise', async () => {
    await shellStatus();
    expect(set).toEqual([]);
    st.seccomp = false; // the page's storage was cleared: the switch shows on
    await shellStatus();
    await tick();
    expect(set).toEqual([true]);
    localStorage.setItem('speed:proot-seccomp', '0');
    st.seccomp = true;
    await shellStatus();
    await tick();
    expect(set).toEqual([true, false]);
    delete st.seccomp; // an app build from before the switch
    await shellStatus();
    await tick();
    expect(set).toHaveLength(2);
  });

  it('an app build without the method changes nothing', async () => {
    const was = globalThis.__ocmShell.prootMode;
    globalThis.__ocmShell.prootMode = () => Promise.reject(new Error('not implemented'));
    expect(await prootMode(true)).toBe(null);
    expect(await doctor()).not.toMatch(/^proot /m);
    globalThis.__ocmShell.prootMode = was;
  });
});

describe('"Function not implemented" in what a command printed', () => {
  const said = (output, exit = 0) => finishedResult({ cmd: 'cat server.log', output, exit }).result;
  const log = "OSError: [Errno 38] Function not implemented: '/srv/a'\n";

  it('is explained while the switch is on', () => {
    setSpeed('proot-seccomp', true);
    expect(said(log)).toMatch(/Hint: .*faster way for Linux.*Speed switches/);
    expect(said('Error: ENOSYS: function not implemented, open', 1)).toMatch(/Hint: /);
    expect(said('if (e.code === "ENOSYS") retry();\n')).not.toMatch(/Hint/); // source text, not an error
    expect(said('all good\n')).not.toMatch(/Hint/);
  });

  it('is left alone while it is off: then it has another cause', () => {
    setSpeed('proot-seccomp', false);
    expect(said(log)).not.toMatch(/Hint/);
  });
});

describe('the self-test', () => {
  it('says nothing while it is off', async () => {
    expect(await doctor()).not.toMatch(/^proot /m);
  });

  it('says that it is used, and which shells still run the other way', async () => {
    state = { state: 'new', why: '', others: 2 };
    expect(await doctor()).toMatch(/^proot +FAST +its filter is on.*a nohup server under it ends too.*; 2 running shells started the other way until Linux is restarted$/m);
    state = { state: 'new', why: "Android did not take proot's filter, so nothing gets faster", others: 0 };
    expect(await doctor()).toMatch(/^proot +NO GAIN +Android did not take/m);
  });

  it('does not say fast where the kernel does not tell whether the filter is on', async () => {
    state = { state: 'new', why: '', told: false, others: 0 };
    const said = await doctor();
    expect(said).toMatch(/^proot +NOT KNOWN +the faster way is used and passed its check, but this kernel does not tell/m);
    expect(said).not.toMatch(/^proot +FAST/m);
  });

  it('says that the way before is used after a failed check, and why', async () => {
    state = { state: 'failed', why: 'it hung', others: 0 };
    expect(await doctor()).toMatch(/^proot +OLD WAY +the way before is used: the check of the faster way failed on this phone \(it hung\)/m);
    state = { state: 'unchecked', why: '', others: 0 };
    expect(await doctor()).toMatch(/^proot +OLD WAY .*could not be checked yet$/m);
  });
});

it('PROOT_NO_SECCOMP is left out only when the checked mode says so', () => {
  const java = readFileSync(join(import.meta.dirname, '../../android/app/src/main/java/dev/chronicle/app/ShellPlugin.java'), 'utf8');
  expect(java.match(/put\("PROOT_NO_SECCOMP"/g)).toHaveLength(1);
  expect(java).toContain('if (!seccomp) env.put("PROOT_NO_SECCOMP", "1");');
  expect(java).toContain('return proot(c, tmp, tail, ProotMode.of(c).use());');
});

describe('the proot in the app is pinned', () => {
  const root = join(import.meta.dirname, '../..');
  const script = readFileSync(join(root, 'scripts/fetch-proot.sh'), 'utf8');
  const sha = (f) => createHash('sha256').update(readFileSync(join(root, 'scripts/proot', f))).digest('hex');

  it('a version, and a SHA-256 for each input and each result', () => {
    expect(script).toMatch(/^TAG=v[\d.]+$/m);
    expect(script).toMatch(/^SOURCE=[0-9a-f]{64}$/m);
    expect(script.match(/^TALLOC=(.*)$/m)[1]).toBe(sha('libtalloc_2.6.0_aarch64.deb'));
    expect(script.match(/^SHMEM=(.*)$/m)[1]).toBe(sha('libandroid-shmem_0.7_aarch64.deb'));
    for (const f of ['libproot', 'libproot-loader', 'libtalloc', 'libandroid-shmem']) expect(script).toMatch(new RegExp(`^[0-9a-f]{64}  ${f}\\.so$`, 'm'));
    expect(script).not.toMatch(/binary-aarch64\/Packages/); // the list of what is newest
  });

  it('its programs end when it is killed', () => {
    expect(readFileSync(join(root, 'scripts/proot/chronicle.patch'), 'utf8')).toMatch(/^\+.*PTRACE_SETOPTIONS, pid, NULL, options \| PTRACE_O_EXITKILL/m);
  });

  it('is built with the NDK of the app', () => {
    const ndk = script.match(/^NDK_VERSION=([\d.]+)/m)[1];
    expect(readFileSync(join(root, 'android/app/build.gradle'), 'utf8')).toContain(ndk);
  });
});

it("a chat's shell that makes room for one with other folders is let go: its servers live on", () => {
  const java = readFileSync(join(import.meta.dirname, '../../android/app/src/main/java/dev/chronicle/app/ShellPlugin.java'), 'utf8');
  const branch = java.slice(java.indexOf('!mountsSpec.equals(s.mounts)'), java.indexOf('s = spawn(id, mountsSpec)'));
  expect(branch).toContain('leave(s);');
  expect(branch).not.toContain('destroyForcibly');
});
