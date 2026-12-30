// Decision 734: a big phone file for Claude Code, Codex and Antigravity goes where their own Linux can read and delete it.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { bigCopies, copyInChat, dropCopy, lookCmd, parseLook, sdcardPath } from '../../src/chatcopy.js';
import { bringIntoShell, LIMITS, syncPhoneIn, syncPhoneOut, syncWork } from '../../src/bridge.js';
import { runPhoneTool } from '../../src/phonetools.js';
import { mcpToolList } from '../../src/cctools.js';
import { phoneDefs } from '../../src/phonetools.js';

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
const all = () => [...files.keys()].map((p) => p.slice('shell/'.length)).sort();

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

describe('phone_import of a big file in an agent’s chat', () => {
  it('ends in the chat’s folder, and the answer names the path the agent has', async () => {
    const r = await imp({ path: 'Camera/v.mp4' });
    expect(r.ok).toBe(true);
    expect(r.result).toContain('/chats/c1/Camera/v.mp4 (26 bytes)');
    expect(r.result).not.toMatch(/\/phone\/|In the shell now/);
    expect(at('work/c1/Camera/v.mp4')).toBe(BIG);
    expect(all()).toEqual(['work/c1/Camera/v.mp4']);
  });
  it('is not copied a second time; a newer version replaces it; a file of the agent’s own is not written over', async () => {
    await imp({ path: 'Camera/v.mp4' });
    expect((await imp({ path: 'Camera/v.mp4' })).result).toContain('the copy from before');
    expect(copies).toHaveLength(1);
    phone['Camera/v.mp4'] = { data: BIG + ', cut', mtime: 3000 };
    await imp({ path: 'Camera/v.mp4' });
    expect(at('work/c1/Camera/v.mp4')).toBe(BIG + ', cut');
    put('shell/work/c1/Camera/v.mp4', 'cut by the agent');
    await expect(imp({ path: 'Camera/v.mp4' })).rejects.toThrow(/another file of that name already/);
    expect(at('work/c1/Camera/v.mp4')).toBe('cut by the agent');
    expect((await imp({ path: 'Camera/v.mp4', to: 'again.mp4' })).result).toContain('/chats/c1/again.mp4');
    files.delete('shell/work/c1/again.mp4'); // rm
    await imp({ path: 'Camera/v.mp4', to: 'again.mp4' });
    expect(at('work/c1/again.mp4')).toBe(BIG + ', cut');
  });
  it('asked twice at once is one copy', async () => {
    await Promise.all([imp({ path: 'Camera/v.mp4' }), imp({ path: 'Camera/v.mp4' })]);
    expect(copies).toHaveLength(1);
  });
  it('the copy an older version left in /phone is moved, not copied again', async () => {
    await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
    expect(all()).toEqual(['phone/c1/Camera/v.mp4']);
    copies = [];
    const r = await imp({ path: 'Camera/v.mp4' });
    expect(r.result).toMatch(/\/chats\/c1\/Camera\/v\.mp4 .*moved here/);
    expect(copies).toEqual([]);
    expect(all()).toEqual(['work/c1/Camera/v.mp4']);
    // the chat's own shell: not offered back to the phone, and phone_import there names the one copy
    const c = { ...ctx(), agent: undefined };
    const note = (await syncPhoneIn(folder, 'c1', w)).note;
    expect(note).toMatch(/not in \/phone .*Camera\/v\.mp4/);
    await syncPhoneOut(folder, 'c1', w, c);
    expect(exported).toEqual([]);
    expect((await imp({ path: 'Camera/v.mp4' }, c)).result).toContain('/workspace/Camera/v.mp4');
    expect(copies).toEqual([]);
  });
  it('one in /phone that the shell changed stays there', async () => {
    await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
    put('shell/phone/c1/Camera/v.mp4', 'changed in the shell');
    await imp({ path: 'Camera/v.mp4' });
    expect(at('phone/c1/Camera/v.mp4')).toBe('changed in the shell');
    expect(at('work/c1/Camera/v.mp4')).toBe(BIG);
  });
  it('no copy when the agent’s Linux sees the phone’s storage', async () => {
    globalThis.__ocmPhoneFolder.localPath = async () => ({ path: '/storage/emulated/0/Movies' });
    const asked = [];
    const c = ctx({ mode: 'readonly' });
    c.agent.look = async (p) => (asked.push(p), '@@CHATS yes\n@@DIRECT 26\n@@END');
    const r = await imp({ path: 'Camera/v.mp4' }, c);
    expect(asked).toEqual(['/sdcard/Movies/Camera/v.mp4']);
    expect(r.result).toMatch(/Nothing was copied.*\n\/sdcard\/Movies\/Camera\/v\.mp4 \(26 bytes\)\n.*the user's own file, not a copy.*only read it/s);
    expect(copies).toEqual([]);
    // it does not see it (allowed after the agent was started), or sees another file: a copy
    c.agent.look = async () => '@@CHATS yes\n@@END';
    expect((await imp({ path: 'Camera/v.mp4' }, c)).result).toContain('/chats/c1/Camera/v.mp4');
  });
  it('no copy when the agent could not reach it, and it says so', async () => {
    await expect(imp({ path: 'Camera/v.mp4' }, ctx({ cwd: '' }))).rejects.toThrow(/No copy was made .*Claude Code's Linux cannot reach this chat's folder/);
    await expect(imp({ path: 'Camera/v.mp4' }, ctx({ look: '@@CHATS no\n@@END' }))).rejects.toThrow(/No copy was made/);
    expect(all()).toEqual([]);
  });
  it('no room, a stop, half a file: no copy is left', async () => {
    const real = globalThis.__ocmPhoneFolder.copyIntoShell;
    globalThis.__ocmPhoneFolder.copyIntoShell = async () => {
      throw new Error('Could not copy it into Linux: there is not enough room on the phone: the file has 3.0 GB, and 1.0 GB are free');
    };
    await expect(imp({ path: 'Camera/v.mp4' })).rejects.toThrow(/to \/chats\/c1\/Camera\/v\.mp4: there is not enough room on the phone/);
    const ac = new AbortController();
    globalThis.__ocmPhoneFolder.copyIntoShell = async (o) => (ac.abort(), real(o));
    await expect(imp({ path: 'Camera/v.mp4' }, ctx({ signal: ac.signal }))).rejects.toThrow(/stopped/);
    globalThis.__ocmPhoneFolder.copyIntoShell = async ({ dest }) => (put('shell/' + dest, 'half'), { bytes: 4 });
    await expect(imp({ path: 'Camera/v.mp4' })).rejects.toThrow(/whole file/);
    expect(all()).toEqual([]);
    // the app was closed in the middle of one: its half goes with the next import
    w.phoneCopies['old.mp4'] = { copying: true };
    put('shell/work/c1/old.mp4.chronicle-copy', 'ha');
    globalThis.__ocmPhoneFolder.copyIntoShell = real;
    await imp({ path: 'Camera/v.mp4' });
    expect(all()).toEqual(['work/c1/Camera/v.mp4']);
  });
  it('a whole folder: small files to the workspace, the big one beside them', async () => {
    const r = await imp({ path: '' });
    expect(r.result).toMatch(/Copied 1 file into \/workspace:\nnotes\.txt\n\nToo big for the workspace: In your Linux now.*\/chats\/c1\/Camera\/v\.mp4/s);
  });
  it('phone_write takes the path the agent knows it by', async () => {
    put('shell/work/c1/out/cut.mp4', 'the cut');
    const r = await runPhoneTool('phone_write', { path: 'cut.mp4', from_shell: '/chats/c1/out/cut.mp4' }, ctx({ mode: 'auto' }));
    expect(r.ok).toBe(true);
    expect(exported[0]).toMatchObject({ guest: 'work/c1/out/cut.mp4', base: 'shell', path: 'cut.mp4' });
  });
});

it('an ordinary chat still gets it at /phone', async () => {
  const r = await imp({ path: 'Camera/v.mp4' }, { ...ctx(), agent: undefined });
  expect(r.result).toMatch(/In the shell now.*\n\/phone\/Camera\/v\.mp4/);
  expect(all()).toEqual(['phone/c1/Camera/v.mp4']);
});

it('Settings › Storage finds both kinds of copy, and takes one away without touching the phone', async () => {
  await bringIntoShell(folder, 'c1', w, 'Camera/v.mp4');
  await imp({ path: 'Camera/v.mp4', to: 'x.mp4' }); // (moved)
  phone['two.mp4'] = { data: BIG, mtime: 2000 };
  await bringIntoShell(folder, 'c1', w, 'two.mp4');
  expect(await bigCopies('c1', w)).toEqual([{ side: 'work', path: 'x.mp4', bytes: 26 }, { side: 'phone', path: 'two.mp4', bytes: 26 }]);
  await dropCopy('c1', w, { side: 'phone', path: 'two.mp4' });
  await dropCopy('c1', w, { side: 'work', path: 'x.mp4' });
  expect(all()).toEqual([]);
  expect(Object.keys(phone)).toHaveLength(3);
  expect(await copyInChat(folder, 'c1', w, 'Camera/v.mp4')).toBe('');
  await bringIntoShell(folder, 'c1', w, 'two.mp4');
  put('shell/phone/c1/two.mp4', 'changed');
  expect(await bigCopies('c1', w)).toEqual([]);
  await expect(dropCopy('c1', w, { side: 'phone', path: 'two.mp4' })).rejects.toThrow(/changed/);
});

it('what the agents are told has no /phone in it', () => {
  const t = mcpToolList(phoneDefs()).find((x) => x.name === 'phone_import');
  expect(JSON.stringify(t)).not.toContain('/phone/');
  expect(t.description).toContain('into this chat’s folder in your Linux');
  expect(JSON.stringify(phoneDefs().find((d) => d.function.name === 'phone_import'))).toContain('/phone/<path>'); // the app's own list is as it was
});

it('the look at the agent’s Linux', () => {
  expect(sdcardPath('/storage/emulated/0/Movies')).toBe('/sdcard/Movies');
  expect(sdcardPath('/storage/emulated/10')).toBe('/sdcard');
  expect(sdcardPath('/storage/1A2B-3C4D/DCIM')).toBe('');
  expect(sdcardPath(null)).toBe('');
  expect(lookCmd('/root/x', "/sdcard/it's.mp4")).toContain("F='/sdcard/it'\\''s.mp4'");
  expect(parseLook('@@CHATS yes\n@@DIRECT 12\n@@END')).toEqual({ chats: true, direct: 12 });
  expect(parseLook('@@CHATS no\n@@END')).toEqual({ chats: false, direct: -1 });
  expect(parseLook('SHELL-OUT')).toEqual({ chats: null, direct: -1 });
});

describe('what a review of it found', () => {
  const shellCtx = (more) => ({ ...ctx(), agent: undefined, ...more });
  const auto = () => shellCtx({ phone: { ...ctx().phone, mode: () => 'auto' } });
  const half = (p) => p.endsWith('.chronicle-copy');
  /** As version 521256 of the app wrote it, after phone_import of a big file. */
  const old = (path = 'Camera/v.mp4') => {
    put('shell/phone/c1/' + path, BIG);
    const e = files.get('shell/phone/c1/' + path);
    w.phoneState = { in: { [path]: { size: 26, mtime: 2000, skipped: false } }, out: { [path]: { size: 26, mtime: e.mtime } }, uri: folder.uri, name: folder.name };
  };
  it('the copy a version from before left is listed, deleted and moved as ever', async () => {
    old();
    expect(await bigCopies('c1', w)).toEqual([{ side: 'phone', path: 'Camera/v.mp4', bytes: 26 }]);
    await dropCopy('c1', w, { side: 'phone', path: 'Camera/v.mp4' });
    expect(all()).toEqual([]);
    old();
    await syncPhoneIn(folder, 'c1', w); // a command in between changes nothing
    await syncPhoneOut(folder, 'c1', w, shellCtx());
    expect(await bigCopies('c1', w)).toHaveLength(1);
    expect((await imp({ path: 'Camera/v.mp4' })).result).toContain('moved here');
    expect(copies).toEqual([]);
  });
  it('a file the shell made and saved to the phone is no copy: not listed, not moved, not deleted', async () => {
    put('shell/phone/c1/made.mp4', 'made in the shell, saved');
    await syncPhoneOut(folder, 'c1', w, auto());
    expect(exported).toHaveLength(1);
    phone['made.mp4'] = { data: 'made in the shell, saved', mtime: 9000 };
    await syncPhoneIn(folder, 'c1', w);
    expect(await bigCopies('c1', w)).toEqual([]);
    await imp({ path: 'made.mp4' });
    expect(at('phone/c1/made.mp4')).toBe('made in the shell, saved');
    // an ordinary import finds it there, and copies nothing
    copies = [];
    w.phoneCopies = {};
    expect((await imp({ path: 'made.mp4' }, shellCtx())).result).toContain('/phone/made.mp4');
    expect(copies).toEqual([]);
  });
  it('an ordinary import does not write over a file the shell made, nor does the next command', async () => {
    put('shell/phone/c1/out.mp4', 'made by the shell, nowhere else');
    await syncPhoneOut(folder, 'c1', w, shellCtx({ ask: async () => 'Not now' }));
    phone['out.mp4'] = { data: 'another video of the user', mtime: 5000 };
    await expect(imp({ path: 'out.mp4' }, shellCtx())).rejects.toThrow(/of the shell's own that is not saved/);
    await syncPhoneIn(folder, 'c1', w);
    expect(at('phone/c1/out.mp4')).toBe('made by the shell, nowhere else');
    const said = await syncPhoneOut(folder, 'c1', w, auto());
    expect(said.note).toMatch(/Give yours another name: out\.mp4/);
    expect(exported).toEqual([]);
    expect(at('phone/c1/out.mp4')).toBe('made by the shell, nowhere else');
  });
  it('one the shell makes in /phone while the copy runs is not written over', async () => {
    const real = globalThis.__ocmPhoneFolder.copyIntoShell;
    globalThis.__ocmPhoneFolder.copyIntoShell = async (o) => (put('shell/phone/c1/Camera/v.mp4', 'made meanwhile'), real(o));
    await expect(imp({ path: 'Camera/v.mp4' }, shellCtx())).rejects.toThrow(/of the shell's own/);
    expect(all()).toEqual(['phone/c1/Camera/v.mp4']);
    expect(at('phone/c1/Camera/v.mp4')).toBe('made meanwhile');
  });
  it('a file made under the name meanwhile keeps it: the copy gets the next one, and the answer says which', async () => {
    const real = globalThis.__ocmPhoneFolder.copyIntoShell;
    globalThis.__ocmPhoneFolder.copyIntoShell = async (o) => (put('shell/work/c1/Camera/v.mp4', 'the agent’s'), real(o));
    expect((await imp({ path: 'Camera/v.mp4' })).result).toContain('/chats/c1/Camera/v-2.mp4');
    expect(at('work/c1/Camera/v.mp4')).toBe('the agent’s');
    expect((await imp({ path: 'Camera/v.mp4' })).result).toMatch(/v-2\.mp4 .*the copy from before/);
  });
  it('another file to the same name at once is refused, and says why', async () => {
    phone['Camera/b.mp4'] = { data: 'quite another long video', mtime: 2000 };
    const one = imp({ path: 'Camera/v.mp4', to: 'x.mp4' });
    const two = imp({ path: 'Camera/b.mp4', to: 'x.mp4' });
    await expect(two).rejects.toThrow(/Camera\/v\.mp4 is being copied to that name now.*another name/);
    await one;
    expect(at('work/c1/x.mp4')).toBe(BIG);
  });
  it('halves never reach the phone, the chat’s files or a name anybody sees; Storage has them, the next import clears them', async () => {
    put('shell/phone/c1/.0b9c1f0e-7a44-4c1d-9e2f-3d5a6b7c8d9e.chronicle-copy', 'half');
    put('shell/work/c1/.x1.chronicle-copy', 'half');
    put('shell/work/c1/target/v.mp4.chronicle-copy', 'half'); // in a folder that is not looked into
    w.phoneCopies = { 'target/v.mp4': { copying: 'target/.x2.chronicle-copy' } };
    w.files['.k3x9.chronicle-copy'] = { data: new Uint8Array(4) }; // one that had crossed before
    w.shellState['.k3x9.chronicle-copy'] = { a: { size: 4 }, b: { size: 4 } };
    await syncWork(w, 'c1');
    expect(Object.keys(w.files)).toEqual([]);
    await syncPhoneOut(folder, 'c1', w, auto());
    expect(exported).toEqual([]);
    const list = await bigCopies('c1', w);
    expect(list.map((c) => [c.side, c.path, c.half]).sort()).toEqual([['phone', '.0b9c1f0e-7a44-4c1d-9e2f-3d5a6b7c8d9e.chronicle-copy', true], ['work', '.x1.chronicle-copy', true], ['work', 'target/v.mp4.chronicle-copy', true]]);
    await dropCopy('c1', w, list.find((c) => c.side === 'phone'));
    await imp({ path: 'Camera/v.mp4' });
    expect(all()).toEqual(['work/c1/Camera/v.mp4']);
    expect(all().some(half)).toBe(false);
  });
  it('a copy on its way is not taken for a half that was left', async () => {
    const real = globalThis.__ocmPhoneFolder.copyIntoShell;
    phone['Camera/b.mp4'] = { data: 'quite another long video', mtime: 2000 };
    let go;
    globalThis.__ocmPhoneFolder.copyIntoShell = async (o) => {
      const r = await real(o); // the bytes are there, and Android has not answered yet
      if (o.path === 'Camera/v.mp4') await new Promise((res) => (go = res));
      return r;
    };
    const one = imp({ path: 'Camera/v.mp4' });
    await new Promise((r) => setTimeout(r, 10));
    expect(await bigCopies('c1', w)).toEqual([]);
    await imp({ path: 'Camera/b.mp4' });
    go();
    expect((await one).result).toContain('/chats/c1/Camera/v.mp4');
  });
  it('the original is gone, changed, or cannot be asked for: said, and only deleted by one who was told', async () => {
    await imp({ path: 'Camera/v.mp4' });
    const now = async () => (await bigCopies('c1', w))[0].original;
    phone['Camera/v.mp4'].data += '!';
    expect(await now()).toBe('other');
    const exists = globalThis.__ocmPhoneFolder.exists;
    globalThis.__ocmPhoneFolder.exists = async () => {
      throw new Error('no folder');
    };
    expect(await now()).toBe('unknown');
    globalThis.__ocmPhoneFolder.exists = exists;
    delete phone['Camera/v.mp4'];
    const c = (await bigCopies('c1', w))[0];
    await expect(dropCopy('c1', w, c)).rejects.toThrow(/this is the only copy/);
    await expect(dropCopy('c1', w, c, { knowing: 'other' })).rejects.toThrow(/this is the only copy/);
    expect(all()).toHaveLength(1);
    await dropCopy('c1', w, c, { knowing: 'gone' });
    expect(all()).toEqual([]);
  });
  it('the answers: rm is for the copy only, and a taken name is answered with another name', async () => {
    const r = await imp({ path: 'Camera/v.mp4' });
    expect(r.result).toMatch(/only this one in the chat's folder, never a file in the phone's own storage \(\/sdcard\)/);
    put('shell/work/c1/Camera/v.mp4', 'the agent’s');
    const no = await imp({ path: 'Camera/v.mp4' }).catch((e) => e.message);
    expect(no).toContain('Give another name with "to"');
    expect(no).not.toMatch(/delete/i);
  });
  it('a "Not now" file and a small one of the phone under one name: both are kept, said each time, and never saved over', async () => {
    put('shell/phone/c1/out.mp4', 'made by the shell, nowhere else');
    await syncPhoneOut(folder, 'c1', w, shellCtx({ ask: async () => 'Not now' }));
    phone['out.mp4'] = { data: 'small', mtime: 5000 };
    for (let i = 0; i < 3; i++) {
      expect((await syncPhoneIn(folder, 'c1', w)).note).toMatch(/not copied into \/phone, as the shell has a file of its own.*: out\.mp4/);
      if (i === 1) put('shell/phone/c1/out.mp4', 'made by the shell, and changed since');
      expect((await syncPhoneOut(folder, 'c1', w, auto())).note).toMatch(/NOT saved: the phone has another file of the same name.*: out\.mp4/);
    }
    expect([at('phone/c1/out.mp4'), phone['out.mp4'].data, exported]).toEqual(['made by the shell, and changed since', 'small', []]);
    // it gets another name: the phone's comes in
    files.set('shell/phone/c1/mine.mp4', files.get('shell/phone/c1/out.mp4'));
    files.delete('shell/phone/c1/out.mp4');
    await syncPhoneIn(folder, 'c1', w);
    expect(at('phone/c1/out.mp4')).toBe('small');
  });
  it('a small change turned down in the review is no such file: a new version on the phone still comes in', async () => {
    phone['a.txt'] = { data: 'one', mtime: 1000 };
    await syncPhoneIn(folder, 'c1', w);
    put('shell/phone/c1/a.txt', 'agent');
    const e = files.get('shell/phone/c1/a.txt');
    w.phoneState.out['a.txt'] = { size: 5, mtime: e.mtime, skipped: true }; // (phoneTurnedDown)
    phone['a.txt'] = { data: 'two', mtime: 2000 };
    await syncPhoneIn(folder, 'c1', w);
    expect(at('phone/c1/a.txt')).toBe('two');
  });
  it('a phone folder that does not answer is waited for once, not once for each copy', async () => {
    phone['Camera/b.mp4'] = { data: 'quite another long video', mtime: 2000 };
    await imp({ path: 'Camera/v.mp4' });
    await imp({ path: 'Camera/b.mp4' });
    globalThis.__ocmPhoneFolder.exists = () => new Promise(() => {});
    vi.useFakeTimers();
    try {
      let list;
      bigCopies('c1', w).then((l) => (list = l));
      await vi.advanceTimersByTimeAsync(5500);
      expect(list?.map((c) => c.original)).toEqual(['unknown', 'unknown']);
    } finally {
      vi.useRealTimers();
    }
  });
});
