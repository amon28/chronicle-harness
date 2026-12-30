// Review of decision 734: each test states what should hold. The ones that fail are the faults found.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bigCopies, dropCopy } from '../../src/chatcopy.js';
import { bringIntoShell, LIMITS, syncPhoneIn, syncPhoneOut, syncWork } from '../../src/bridge.js';
import { runPhoneTool } from '../../src/phonetools.js';

const folder = { uri: 'content://p', name: 'Movies' };
const BIG = 'a long video of many bytes';
const keep = LIMITS.phoneFile;
let files; // the app's shell storage: path → { data, mtime }
let phone; // the linked folder: path → { data, mtime }
let copies;
let clock;
let w;
const put = (p, data) => files.set(p, { data, mtime: ++clock });
const at = (p) => files.get('shell/' + p)?.data;

beforeEach(() => {
  LIMITS.phoneFile = 8;
  files = new Map();
  phone = { 'Camera/v.mp4': { data: BIG, mtime: 2000 }, 'notes.txt': { data: 'hi', mtime: 2000 } };
  copies = [];
  clock = 1000;
  w = { id: 'c1', files: {}, shellState: {} };
  const none = () => {
    throw new Error('ENOENT');
  };
  globalThis.__ocmFiles = {
    mkdir: async () => {},
    getUri: async ({ path }) => ({ uri: 'file:///data/' + path }),
    readdir: async ({ path }) => {
      const out = new Map();
      for (const [p, f] of files) {
        if (!p.startsWith(path.replace(/\/$/, '') + '/')) continue;
        const [name, more] = p.slice(path.replace(/\/$/, '').length + 1).split('/');
        out.set(name, more ? { name, type: 'directory' } : { name, type: 'file', size: f.data.length, mtime: f.mtime });
      }
      return { files: [...out.values()] };
    },
    stat: async ({ path }) => (files.has(path) ? { size: files.get(path).data.length, mtime: files.get(path).mtime } : none()),
    deleteFile: async ({ path }) => void (files.delete(path) || none()),
    rename: async ({ from, to }) => (files.has(from) ? (files.set(to, files.get(from)), files.delete(from)) : none()),
    rmdir: async () => {},
    readFile: async ({ path }) => ({ data: btoa(files.get(path).data) }),
    writeFile: async ({ path, data }) => void put(path, atob(data)),
    appendFile: async ({ path, data }) => void put(path, files.get(path).data + atob(data)),
  };
  globalThis.__ocmPhoneFolder = {
    list: async ({ path = '', recursive }) => ({ entries: Object.entries(phone).filter(([p]) => (!path || p.startsWith(path + '/')) && (recursive || !p.slice(path ? path.length + 1 : 0).includes('/'))).map(([p, f]) => ({ path: p, isDir: false, size: f.data.length, mtime: f.mtime })) }),
    exists: async ({ path }) => ({ exists: !!phone[path], isDir: false, size: phone[path]?.data.length || 0 }),
    read: async ({ path }) => ({ base64: btoa(phone[path].data) }),
    localPath: async () => ({}),
    copyIntoShell: async ({ path, dest }) => {
      copies.push(dest);
      put('shell/' + dest, phone[path].data);
      return { bytes: phone[path].data.length };
    },
    exportLinuxFile: async (o) => ({ bytes: files.get('shell/' + o.guest)?.data.length, o: exported.push(o) }),
  };
  exported = [];
});
let exported;
afterEach(() => {
  LIMITS.phoneFile = keep;
  delete globalThis.__ocmFiles;
  delete globalThis.__ocmPhoneFolder;
});
const ctx = ({ look = '', cwd = '/chats/c1', mode = 'ask', ...more } = {}) => ({ convId: 'c1', workspace: w, ask: async () => 'Save it', phone: { folder: () => folder, mode: () => mode, stage: new Map(), log: [] }, agent: { name: 'Claude Code', cwd: async () => cwd, look: async () => look }, ...more });
const imp = (args, c = ctx()) => runPhoneTool('phone_import', args, c);

const shellCtx = (more) => ({ ...ctx(), agent: undefined, ...more });
/** A copy that lasts until let go: → { started, end() }; the bytes land over the name at its end, as Android's rename does. */
const slow = () => {
  const real = globalThis.__ocmPhoneFolder.copyIntoShell;
  let end;
  let begun;
  const started = new Promise((r) => (begun = r));
  const gate = new Promise((r) => (end = r));
  globalThis.__ocmPhoneFolder.copyIntoShell = async (o) => (begun(), await gate, real(o));
  return { started, end };
};

// ---- a file the shell made, which the user did not want on the phone ("Not now"): the only one there is
const ownFile = async () => {
  put('shell/phone/c1/out.mp4', 'made by the shell, nowhere else');
  await syncPhoneOut(folder, 'c1', w, shellCtx({ ask: async () => 'Not now' }));
  expect(exported).toEqual([]);
  expect(phone['out.mp4']).toBeUndefined();
};
it('A1 Settings › Storage does not offer the shell’s own file as a "copy of a phone file"', async () => {
  await ownFile();
  expect(await bigCopies('c1', w)).toEqual([]);
});
it('A2 an import of a phone file of that name does not delete the shell’s own file in /phone', async () => {
  await ownFile();
  phone['out.mp4'] = { data: 'another video of the user', mtime: 5000 };
  await imp({ path: 'out.mp4' });
  expect([at('phone/c1/out.mp4'), at('work/c1/not-lost/out.mp4')]).toContain('made by the shell, nowhere else');
});

it('B a file without an extension keeps the name "to" gives it, also from a sub-folder', async () => {
  phone['docs/README'] = { data: 'hi', mtime: 1 };
  const r = await imp({ path: 'docs/README', to: 'x/README' }, shellCtx());
  expect(Object.keys(w.files)).toEqual(['x/README']);
  expect(r.result).toContain('x/README');
});

it('C after Stop, asking again gets the file', async () => {
  const s = slow();
  const ac = new AbortController();
  const one = imp({ path: 'Camera/v.mp4' }, ctx({ signal: ac.signal })).catch(() => {});
  await s.started;
  ac.abort();
  const two = imp({ path: 'Camera/v.mp4' }); // the user says: go on
  await new Promise((r) => setTimeout(r, 20));
  s.end();
  await one;
  expect((await two).result).toContain('/chats/c1/Camera/v.mp4');
});

it('D1 a file the agent writes under that name while the copy runs is not written over', async () => {
  const s = slow();
  const one = imp({ path: 'Camera/v.mp4' }).catch(() => {});
  await s.started;
  put('shell/work/c1/Camera/v.mp4', 'the agent’s own, new');
  s.end();
  await one;
  expect(at('work/c1/Camera/v.mp4')).toBe('the agent’s own, new');
});
it('D2 nor written over and then deleted after Stop', async () => {
  const s = slow();
  const ac = new AbortController();
  const one = imp({ path: 'Camera/v.mp4' }, ctx({ signal: ac.signal })).catch(() => {});
  await s.started;
  ac.abort();
  put('shell/work/c1/Camera/v.mp4', 'the agent’s own, new');
  s.end();
  await one;
  expect(at('work/c1/Camera/v.mp4')).toBe('the agent’s own, new');
});

it('E the half of a copy the app was closed in is found in Settings › Storage', async () => {
  w.phoneCopies = { 'Camera/v.mp4': { copying: true } };
  put('shell/work/c1/Camera/v.mp4.chronicle-copy', 'half of a long video');
  expect((await bigCopies('c1', w)).length).toBe(1);
});

it('F a copy whose original is gone from the phone is not deleted as if the original stayed', async () => {
  await imp({ path: 'Camera/v.mp4' });
  delete phone['Camera/v.mp4']; // the user tidied up the phone
  const list = await bigCopies('c1', w);
  for (const c of list) await dropCopy('c1', w, c).catch(() => {});
  expect(at('work/c1/Camera/v.mp4')).toBe(BIG);
});

it('G a copy on its way does not end up in the chat’s files', async () => {
  const s = slow();
  const one = imp({ path: 'Camera/v.mp4' });
  await s.started;
  const half = 'shell/work/c1/Camera/v.mp4.chronicle-copy';
  LIMITS.fileBytes = 8;
  try {
    put(half, 'half'); // still small: a tool call beside it syncs
    await syncWork(w, 'c1', { prefer: 'b' });
    put(half, 'half, and by now over the limit');
    await syncWork(w, 'c1', { prefer: 'b' });
    files.delete(half); // renamed
    s.end();
    await one;
    await syncWork(w, 'c1', { prefer: 'a' });
    await syncWork(w, 'c1', { prefer: 'b' });
    expect(Object.keys(w.files)).toEqual([]);
  } finally {
    LIMITS.fileBytes = keep;
  }
});

it('H two different phone files to one name at once: neither is given out as the other', async () => {
  phone['Camera/b.mp4'] = { data: 'quite another long video', mtime: 2000 };
  const s = slow();
  const one = imp({ path: 'Camera/v.mp4', to: 'x.mp4' });
  const two = imp({ path: 'Camera/b.mp4', to: 'x.mp4' }).then((r) => r.result, (e) => 'refused: ' + e.message);
  await s.started;
  s.end();
  await one;
  const said = await two;
  if (!said.startsWith('refused')) expect(at('work/c1/x.mp4')).toBe('quite another long video');
});

it('I a folder that tells no date: a changed file of the same size is copied again', async () => {
  phone['Camera/v.mp4'].mtime = 0;
  await imp({ path: 'Camera/v.mp4' });
  phone['Camera/v.mp4'].data = BIG.toUpperCase();
  await imp({ path: 'Camera/v.mp4' });
  expect(at('work/c1/Camera/v.mp4')).toBe(BIG.toUpperCase());
});

it('J an old copy moved beside a folder of that name is known, not lost', async () => {
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  const f = globalThis.__ocmFiles;
  const stat = f.stat;
  f.stat = async (o) => (o.path === 'shell/work/c1/Camera/v.mp4' ? { type: 'directory', size: 0, mtime: 1 } : stat(o));
  await imp({ path: 'Camera/v.mp4' }).catch(() => {});
  expect(await bigCopies('c1', w)).toHaveLength(1);
});

// ---- second look, at the repairs (5713e58)
const cmd = async (c) => {
  await syncPhoneIn(folder, 'c1', w);
  await syncPhoneOut(folder, 'c1', w, c || shellCtx({ ask: async () => 'Not now' }));
};
it('R1 a record of the first version ({ copying: true }) does not delete the user’s file called "true"', async () => {
  w.phoneCopies = { 'old.mp4': { copying: true } };
  put('shell/work/c1/true', 'mine');
  expect(await bigCopies('c1', w)).toEqual([]);
  await imp({ path: 'Camera/v.mp4' });
  expect(at('work/c1/true')).toBe('mine');
});
it('R2 the shell’s own "Not now" file stays, also when the phone gets a SMALL file of that name', async () => {
  await ownFile();
  phone['out.mp4'] = { data: 'small', mtime: 5000 };
  await cmd();
  expect([...files.values()].map((f) => f.data)).toContain('made by the shell, nowhere else');
});
it('R3 what the shell made of a copy ("Not now") stays when the original is deleted on the phone', async () => {
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  put('shell/phone/c1/Camera/v.mp4', 'the shell’s cut of it, nowhere else');
  await cmd();
  delete phone['Camera/v.mp4'];
  await cmd();
  expect([...files.values()].map((f) => f.data)).toContain('the shell’s cut of it, nowhere else');
});
it('R4 a file of the chat whose own name ends like a half stays: in the chat’s files and in Linux', async () => {
  const name = 'notes.chronicle-copy';
  w.files = { [name]: { data: new TextEncoder().encode('mine'), size: 4, mtime: 5 } };
  put('shell/work/c1/' + name, 'mine');
  w.shellState = { [name]: { a: { size: 4, mtime: 5 }, b: { size: 4, mtime: files.get('shell/work/c1/' + name).mtime } } }; // agreed by the version before
  await syncWork(w, 'c1', { prefer: 'a' });
  expect(Object.keys(w.files)).toEqual([name]);
  await imp({ path: 'Camera/v.mp4' });
  expect(at('work/c1/' + name)).toBe('mine');
});
it('R5 the old copy in /phone cannot be moved: it is still known as a copy', async () => {
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  const f = globalThis.__ocmFiles;
  const rename = f.rename;
  f.rename = async () => {
    throw new Error('EIO');
  };
  await imp({ path: 'Camera/v.mp4' }).catch(() => {});
  f.rename = rename;
  expect(at('phone/c1/Camera/v.mp4')).toBe(BIG);
  expect(await bigCopies('c1', w)).toHaveLength(1);
});
it('R6 a phone folder that never answers does not hold up Settings › Storage', async () => {
  await imp({ path: 'Camera/v.mp4' });
  globalThis.__ocmPhoneFolder.exists = () => new Promise(() => {});
  vi.useFakeTimers();
  try {
    const list = bigCopies('c1', w);
    await vi.advanceTimersByTimeAsync(60000);
    expect(await Promise.race([list, Promise.resolve().then(() => Promise.resolve()).then(() => 'still waiting')])).not.toBe('still waiting');
  } finally {
    vi.useRealTimers();
  }
});
it('two imports of one file at once in an ordinary chat: one whole copy, no half, nothing asked', async () => {
  const s = slow();
  const two = [imp({ path: 'Camera/v.mp4' }, shellCtx()), imp({ path: 'Camera/v.mp4' }, shellCtx())];
  await s.started;
  s.end();
  for (const r of await Promise.all(two)) expect(r.result).toContain('/phone/Camera/v.mp4');
  expect([...files.keys()]).toEqual(['shell/phone/c1/Camera/v.mp4']);
  const ask = vi.fn(async () => 'Not now');
  await cmd(shellCtx({ ask }));
  expect(ask).not.toHaveBeenCalled();
});
it('a copy under the next free name is found again, listed and deleted under that name', async () => {
  const s = slow();
  const one = imp({ path: 'Camera/v.mp4' });
  await s.started;
  put('shell/work/c1/Camera/v.mp4', 'the agent’s own, new');
  s.end();
  expect((await one).result).toContain('/chats/c1/Camera/v-2.mp4');
  expect((await imp({ path: 'Camera/v.mp4' })).result).toContain('/chats/c1/Camera/v-2.mp4 (26 bytes, the copy from before)');
  const list = await bigCopies('c1', w);
  expect(list.map((c) => c.path)).toEqual(['Camera/v-2.mp4']);
  await dropCopy('c1', w, list[0]);
  expect(at('work/c1/Camera/v.mp4')).toBe('the agent’s own, new');
});
it('R7 "Not now" is not asked again for the same file because the phone had one of that name for a while', async () => {
  await ownFile();
  phone['out.mp4'] = { data: 'another video of the user', mtime: 5000 };
  await cmd();
  delete phone['out.mp4'];
  const ask = vi.fn(async () => 'Not now');
  await cmd(shellCtx({ ask }));
  expect(at('phone/c1/out.mp4')).toBe('made by the shell, nowhere else');
  expect(ask).not.toHaveBeenCalled();
});
it('R8 a folder that does not say how big a file is: the original is not called "another version"', async () => {
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  globalThis.__ocmPhoneFolder.exists = async () => ({ exists: true, isDir: false, size: 0 });
  expect((await bigCopies('c1', w))[0].original).not.toBe('other');
});

it('names: spaces, quotes, a new line, a leading dash, other letters, only the case differs', async () => {
  for (const n of ["it's a \"film\".mp4", 'two\nlines.mp4', '-rf.mp4', 'фильм 🎬.mp4', 'V.MP4', 'v.mp4']) {
    phone[n] = { data: BIG + n, mtime: 7 };
    const r = await imp({ path: n });
    expect(r.result).toContain('/chats/c1/' + n);
    expect(at('work/c1/' + n)).toBe(BIG + n);
  }
  expect(await bigCopies('c1', w)).toHaveLength(6);
});

it('the phone folder itself is never written to or deleted from by any of this', async () => {
  const no = vi.fn();
  Object.assign(globalThis.__ocmPhoneFolder, { remove: no, write: no });
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  await imp({ path: 'Camera/v.mp4' }); // moved out of /phone
  await syncPhoneOut(folder, 'c1', w, shellCtx({ phone: { ...ctx().phone, mode: () => 'auto' } }));
  await dropCopy('c1', w, { side: 'work', path: 'Camera/v.mp4' });
  await syncWork(w, 'c1', { prefer: 'a' });
  await syncPhoneOut(folder, 'c1', w, shellCtx({ phone: { ...ctx().phone, mode: () => 'auto' } }));
  expect(no).not.toHaveBeenCalled();
  expect(exported).toEqual([]);
  expect(phone['Camera/v.mp4'].data).toBe(BIG);
});

it('a copy over the limit is never read into memory by the chat’s sync', async () => {
  LIMITS.fileBytes = 8;
  try {
    await imp({ path: 'Camera/v.mp4' });
    const read = vi.spyOn(globalThis.__ocmFiles, 'readFile');
    for (const prefer of ['a', 'b', 'a', 'b']) await syncWork(w, 'c1', { prefer });
    expect(read).not.toHaveBeenCalled();
    expect(Object.keys(w.files)).toEqual([]);
    expect(at('work/c1/Camera/v.mp4')).toBe(BIG);
  } finally {
    LIMITS.fileBytes = keep;
  }
});
