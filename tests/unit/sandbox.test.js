// The workspaces kept in memory: at most about 100 MB in all beside the ones in use, and none let go loses anything –
// what is not saved stays, and one that something still holds is given again instead of a second one from the database.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import v8 from 'node:v8';
import vm from 'node:vm';
import './helpers/fakeidb.js';
import { fakeFs } from './helpers/fakefs.js';
import { workspaces } from '../../src/store.js';
import { speedSwitches } from '../../src/speedswitch.js';
import { syncWork } from '../../src/bridge.js';
import { rememberPlace } from '../../src/shell.js';
import * as shellfs from '../../src/shellfs.js';
import { readFileTool, runCodeTool, writeFileTool } from '../../src/codetools.js';
import {
  KEEP_BYTES, addPhoneLog, deleteWorkspace, getWorkspace, mergeWorkspace, onWorkspaceDropped, passingCopy, recordCheckpoint, sandbox, saveWorkspace, setWorkspaceBusy, shotName, snapshotFiles,
  undoCheckpoint, workspaceListing, workspaceSaved, workspacesHeld, wsDelete, wsPut,
} from '../../src/sandbox.js';

v8.setFlagsFromString('--expose-gc');
const gc = vm.runInNewContext('gc');
const ls = new Map();
globalThis.localStorage = { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => void ls.set(k, String(v)), removeItem: (k) => void ls.delete(k) };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Collected for sure: a job of its own, or a WeakRef read in this one keeps it. */
const collect = async () => {
  for (let i = 0; i < 4; i++) (await wait(5), gc());
};
const MB = 1024 * 1024;
let n = 0;
/** Bytes that count as `mb` MB and take none (the database here copies everything it is given, again and again). */
const big = (mb) => sized(new Uint8Array([++n & 255, n >> 8]), mb);
const put = (id, files = {}, more = {}) => workspaces.put({ id, files: { 'a.txt': { data: new TextEncoder().encode('first ' + id), mtime: 1 }, ...files }, ...more });
/** As it comes out of the database: id → what is done to it there (it is counted right after it was read). */
const asRead = new Map();
const { get } = workspaces;
workspaces.get = async (id) => {
  const w = await get(id);
  if (w) asRead.get(id)?.(w);
  return w;
};
const sized = (bytes, mb) => Object.defineProperty(bytes, 'byteLength', { value: mb * MB });
async function read(id, mb) {
  if (mb) asRead.set(id, (w) => sized(w.files['a.txt'].data, mb));
  await getWorkspace(id);
}
const chat = async (id, mb, files) => (await put(id, files), read(id, mb));
const held = () => workspacesHeld().map((x) => x.id);
const letGo = [];
onWorkspaceDropped((id) => letGo.push(id));
let ids = [];
const name = (s) => (ids.push(s + ++n), ids.at(-1));
let screen = '';
let running = [];
beforeEach(async () => {
  globalThis.__ocmFiles = fakeFs();
  ls.clear();
  asRead.clear();
  screen = '';
  running = [];
  setWorkspaceBusy((id) => id === screen || running.includes(id));
  for (const { id } of workspacesHeld()) await deleteWorkspace(id);
  letGo.length = 0;
  ids = [];
});
afterEach(() => vi.restoreAllMocks());
const open = async (id) => ((screen = id), void (await getWorkspace(id)));
/** The workspace as anything may look at it, bytes as numbers. */
const all = (w) => JSON.stringify(w, (k, v) => (ArrayBuffer.isView(v) ? [...v] : v));

describe('how much stays in memory', () => {
  it('chats left behind go above 100 MB in all, the oldest first; a small one stays', async () => {
    const [a, b, c, s] = ['a', 'b', 'c', 's'].map(name);
    await chat(s, 0);
    await chat(a, 51);
    await chat(b, 51);
    await chat(c, 40);
    await open(c);
    await open(s);
    expect(held()).not.toContain(a);
    expect(held()).toEqual([b, c, s]);
    expect(workspacesHeld().reduce((t, x) => t + x.bytes, 0)).toBeLessThanOrEqual(KEEP_BYTES);
    expect(letGo).toContain(a);
  });
  it('the chat on screen and one that runs stay, however big', async () => {
    const [a, b, c] = ['a', 'b', 'c'].map(name);
    await chat(a, 300);
    running = [a];
    await chat(b, 300);
    screen = b;
    await chat(c, 0);
    await getWorkspace(a);
    await getWorkspace(c);
    expect(held()).toEqual(expect.arrayContaining([a, b, c]));
    // left, and over: gone with the next look
    running = [];
    await open(c);
    await getWorkspace(b);
    await getWorkspace(c);
    expect(held()).toEqual([c]);
  });
  it('what the undo points keep counts, and bytes shared with the files count once', async () => {
    const [a] = ['a'].map(name);
    await chat(a, 0);
    const w = await getWorkspace(a);
    w.files['x.bin'] = { data: big(20), mtime: 1 };
    const before = snapshotFiles(w);
    w.files['y.bin'] = w.files['x.bin'];
    w.files['x.bin'] = { data: big(5), mtime: 2 };
    recordCheckpoint(w, before);
    const { bytes } = workspacesHeld().find((x) => x.id === a);
    expect(Math.round(bytes / MB)).toBe(25);
  });
  it('a chat is counted again only after a change in it, not at every save and every other chat', async () => {
    const [a, b] = ['a', 'b'].map(name);
    const looks = { [a]: 0, [b]: 0 };
    for (const id of [a, b]) {
      await put(id);
      asRead.set(id, (w) => {
        const { data } = w.files['a.txt'];
        Object.defineProperty(w.files['a.txt'], 'data', { enumerable: true, get: () => (looks[id]++, data) });
      });
      await getWorkspace(id);
    }
    const first = { ...looks };
    expect(first[a]).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) await getWorkspace(i % 2 ? b : a);
    expect(looks).toEqual(first);
    wsPut(await getWorkspace(b), 'x.txt', '1');
    await workspaceSaved(b);
    expect(looks[a]).toBe(first[a]);
    expect(looks[b]).toBeGreaterThan(first[b]);
  });
  it('the count follows what is written, undone, deleted and merged', async () => {
    const [a] = ['a'].map(name);
    await chat(a, 0);
    const w = await getWorkspace(a);
    const mb = () => Math.round(workspacesHeld().find((x) => x.id === a).bytes / MB);
    wsPut(w, 'x.bin', big(20));
    expect(mb()).toBe(20);
    const before = snapshotFiles(w);
    wsPut(w, 'x.bin', big(5));
    const { id } = recordCheckpoint(w, before);
    expect(mb()).toBe(25);
    undoCheckpoint(w, id);
    expect(mb()).toBe(20);
    wsDelete(w, 'x.bin');
    expect(mb()).toBe(0);
    await mergeWorkspace(a, { 'm.bin': { data: big(30), mtime: 1 } });
    expect(mb()).toBe(30);
    w.files['late.bin'] = { data: big(7), mtime: 1 }; // one that is written first and saved after
    saveWorkspace(w);
    expect(mb()).toBe(37);
  });
  it('the switch off: six stay whatever their size, as before', async () => {
    ls.set('speed:files-by-size', '0');
    const list = [1, 2, 3, 4, 5, 6, 7].map((i) => name('k' + i));
    for (const id of list.slice(0, 6)) await chat(id, 300);
    await open(list[0]);
    expect(held()).toHaveLength(6);
    expect(letGo).toEqual([]);
    await chat(list[6], 0);
    expect(held()).toHaveLength(6);
    expect(letGo).toEqual([list[1]]);
  });
  it('is in Settings › Data › Speed switches, on', () => {
    expect(speedSwitches().find((s) => s.id === 'files-by-size')).toMatchObject({ on: true, name: expect.stringContaining('100 MB') });
  });
  it('the file list of one let go is known without reading its files again', async () => {
    const [a, b] = ['a', 'b'].map(name);
    await chat(a, 150);
    await chat(b, 0);
    await open(b);
    expect(held()).not.toContain(a);
    const get = vi.spyOn(workspaces, 'get');
    expect((await workspaceListing(a)).map((f) => f.path)).toEqual(['a.txt']);
    expect(get).not.toHaveBeenCalled();
  });
});

// each way: six other chats opened (as always), or one big one (new)
const ways = [
  ['by count, the switch off', '0'],
  ['by size', '1'],
];
describe.each(ways)('nothing is lost when a workspace is let go %s', (_way, on) => {
  /** Everything that is not in use is asked to go: other chats are opened. */
  async function prepare() {
    const list = [1, 2, 3, 4, 5, 6, 7].map(() => name('o'));
    for (const id of list) await put(id);
    return async () => {
      for (const id of list) await read(id, on === '1' ? 60 : 0);
      await open(list.at(-1));
    };
  }
  const others = async () => (await prepare())();
  /** The chat all this is about: 2 MB of undo points, or it would be too small to be let go by its size. */
  async function mineOf(files) {
    const a = name('a');
    const ck = (data) => [{ id: 'ck_old', at: 1, changes: [{ path: 'old.bin', before: { data, mtime: 1 }, kind: 'deleted' }] }];
    await put(a, files, { checkpoints: ck(new Uint8Array([1])) });
    asRead.set(a, (w) => {
      const old = w.checkpoints?.at(-1).changes[0]?.before;
      if (old) sized(old.data, 2);
    });
    await getWorkspace(a);
    return a;
  }
  beforeEach(() => void ls.set('speed:files-by-size', on));

  it('a file written a moment ago: it stays until that is saved', async () => {
    const a = await mineOf();
    const look = await prepare();
    wsPut(await getWorkspace(a), 'new.txt', 'work');
    await look();
    expect(held()).toContain(a);
    const go = {}; // a slow phone: it is being written until this says so
    const { putChanged } = workspaces;
    vi.spyOn(workspaces, 'putChanged').mockImplementation(async (w, x) => (w.id === a && (await new Promise((r) => (go.on = r))), putChanged(w, x)));
    while (!go.on) await wait(20);
    await look();
    expect(held()).toContain(a);
    go.on();
    expect(await workspaceSaved(a)).toBe(true);
    await others();
    expect(held()).not.toContain(a);
    expect(new TextDecoder().decode((await workspaces.get(a)).files['new.txt'].data)).toBe('work');
  });

  it('a save that failed (the phone is full): it stays, is not tried without end, and the next save has all of it', async () => {
    const a = await mineOf();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const whole = vi.spyOn(workspaces, 'put').mockRejectedValue(new Error('QuotaExceededError'));
    const changed = vi.spyOn(workspaces, 'putChanged').mockRejectedValue(new Error('QuotaExceededError'));
    wsPut(await getWorkspace(a), 'new.txt', 'work');
    await workspaceSaved(a);
    whole.mockRestore(); // the others can be written, this one was not
    await others();
    const tries = changed.mock.calls.length;
    expect(held()).toContain(a);
    await wait(700);
    expect(changed.mock.calls.length).toBe(tries);
    changed.mockRestore();
    wsPut(await getWorkspace(a), 'later.txt', 'x');
    await workspaceSaved(a);
    expect(Object.keys((await workspaces.get(a)).files).sort()).toEqual(['a.txt', 'later.txt', 'new.txt']);
  });

  it('what nobody asked to save (a place the shell cloned into) is saved first', async () => {
    const a = await mineOf();
    rememberPlace(await getWorkspace(a), 'cd /root && git clone https://x.test/r.git', "Cloning into 'r'...");
    await others();
    await workspaceSaved(a);
    await others();
    expect(held()).not.toContain(a);
    await collect();
    expect((await getWorkspace(a)).shellPlaces).toEqual(['/root/r']);
  });

  it('one that something still holds is given again, not a second one: a write into it later is not written over', async () => {
    const a = await mineOf();
    const mine = await getWorkspace(a); // a git commit, a question on screen, a job in Linux
    await others();
    expect(held()).not.toContain(a);
    await collect();
    const theirs = await getWorkspace(a); // the chat is opened again meanwhile
    wsPut(theirs, 'theirs.txt', '2');
    wsPut(mine, 'mine.txt', '1');
    expect(theirs === mine).toBe(true);
    await workspaceSaved(a);
    const rec = await workspaces.get(a);
    expect(Object.keys(rec.files).sort()).toEqual(['a.txt', 'mine.txt', 'theirs.txt']);
  });

  it('a write into one that was let go puts it back in use, and it is not let go before that is saved', async () => {
    const a = await mineOf();
    const mine = await getWorkspace(a);
    await others();
    expect(held()).not.toContain(a);
    wsPut(mine, 'mine.txt', '1');
    expect(held()).toContain(a);
    await others();
    expect(held()).toContain(a);
    expect((await workspaceListing(a)).map((f) => f.path).sort()).toEqual(['a.txt', 'mine.txt']);
  });

  it('a sync under way in it: the chat is let go and opened again in the middle, and both sides end the same', async () => {
    const a = await mineOf({ 'b.txt': { data: new TextEncoder().encode('app'), mtime: 5 } });
    await shellfs.writeFile('work/' + a, 'shell.txt', new TextEncoder().encode('from the shell'));
    let going;
    let again;
    {
      const slow = globalThis.__ocmFiles;
      const read = slow.readFile.bind(slow);
      let first = true;
      slow.readFile = async (...x) => {
        if (first) {
          first = false;
          await others();
          await collect();
          again = await getWorkspace(a);
          wsPut(again, 'meanwhile.txt', 'typed while it ran');
        }
        return read(...x);
      };
      going = syncWork(await getWorkspace(a), a);
    }
    await going;
    expect(again).toBeTruthy();
    expect(Object.keys((await getWorkspace(a)).files).sort()).toEqual(['a.txt', 'b.txt', 'meanwhile.txt', 'shell.txt']);
    await workspaceSaved(a);
    const rec = await workspaces.get(a);
    expect(Object.keys(rec.files).sort()).toEqual(['a.txt', 'b.txt', 'meanwhile.txt', 'shell.txt']);
    expect(Object.keys(rec.shellState).sort()).toEqual(expect.arrayContaining(['a.txt', 'b.txt', 'shell.txt']));
  });

  it('nobody holds it: it is really gone from memory, and comes back the same to the byte', async () => {
    const a = await mineOf({ 'tool.sh': { data: new Uint8Array([0, 255, 10, 13]), mtime: 3, exec: true, mode: 0o700, by: 'the shell' }});
    let was;
    let ref;
    await (async () => {
      const w = await getWorkspace(a);
      await syncWork(w, a);
      const before = snapshotFiles(w);
      wsPut(w, shotName(w, 'images/image-1', 'png', { bare: true }), new Uint8Array([1, 2]));
      wsPut(w, 'a.txt', 'changed');
      wsDelete(w, 'tool.sh');
      const ck = recordCheckpoint(w, before, { steps: [{ at: 1, changes: [{ path: 'a.txt', before: before['a.txt'], kind: 'changed' }] }] });
      await workspaceSaved(a);
      addPhoneLog(w, ck.id, [{ path: 'Download/x.txt', kind: 'changed', before: new Uint8Array([7]) }], { name: 'Download' }); // later: once you said yes
      w.phoneState = { in: { 'x.txt': { size: 1, mtime: 2 } }, out: {} };
      w.shellExcluded = 'node_modules';
      saveWorkspace(w);
      await workspaceSaved(a);
      was = all(w);
      ref = new WeakRef(w);
    })();
    await others();
    await collect();
    expect(ref.deref()).toBeUndefined();
    const w = await getWorkspace(a);
    const sorted = (t) => JSON.stringify(JSON.parse(t), (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v));
    expect(sorted(all(w))).toBe(sorted(was));
    expect(shotName(w, 'images/image-1', 'png', { bare: true })).toBe('images/image-1-2.png');
  });

  it('an undo point changed after it was saved (its phone files put back, or added) is the changed one', async () => {
    const a = await mineOf();
    let id;
    await (async () => {
      const w = await getWorkspace(a);
      const before = snapshotFiles(w);
      wsPut(w, 'a.txt', 'changed');
      id = recordCheckpoint(w, before, { phone: [{ path: 'p.txt', kind: 'new', before: null }], folder: { name: 'F' } }).id;
      await workspaceSaved(a);
      undoCheckpoint(w, id, { keepPhone: true }); // the files are back, the phone's part stays to be undone
      await workspaceSaved(a);
    })();
    await others();
    await collect();
    const ck = (await getWorkspace(a)).checkpoints.find((c) => c.id === id);
    expect(ck.changes).toEqual([]); // not a second time, over what was written since
    expect(ck.phone).toHaveLength(1);
  });

  it('what the assistant has read is still known: it does not write over a file you changed since', async () => {
    const a = await mineOf({ 'notes.md': { data: new TextEncoder().encode('as it was'), mtime: 2 }, 'read.md': { data: new TextEncoder().encode('r'), mtime: 2 }, 'late.md': { data: new TextEncoder().encode('l'), mtime: 2 }, 'never.md': { data: new TextEncoder().encode('n'), mtime: 2 }, 'empty.md': { data: new TextEncoder().encode('e'), mtime: 2 } });
    let ref;
    const gone = async () => {
      await others();
      await collect();
      expect(ref.deref()).toBeUndefined();
    };
    await (async () => {
      const w = await getWorkspace(a);
      ref = new WeakRef(w);
      for (const path of ['notes.md', 'read.md', 'late.md', 'empty.md']) readFileTool({ path }, w);
      wsPut(w, 'notes.md', 'MY OWN', { by: 'you' }); // changed before it is let go
      wsPut(w, 'empty.md', '', { by: 'you' });
      delete w.files['read.md']; // deleted, and written anew when it is back
      await workspaceSaved(a);
    })();
    await gone();
    await (async () => ((ref = new WeakRef(await getWorkspace(a))), void 0))();
    await gone(); // a second time, nothing asked in between
    const w = await getWorkspace(a);
    wsPut(w, 'late.md', 'MINE TOO', { by: 'you' }); // changed after it came back
    wsPut(w, 'read.md', 'ANEW', { by: 'you' });
    const write = (path) => writeFileTool({ path, content: 'the assistant’s' }, {}, w);
    for (const path of ['notes.md', 'late.md', 'empty.md', 'read.md']) await expect(write(path)).rejects.toThrow('was changed by you since');
    expect(new TextDecoder().decode(w.files['notes.md'].data)).toBe('MY OWN');
    const edit = await runCodeTool('edit_file', { path: 'notes.md', old_text: 'MY', new_text: 'YOUR' }, {}, w);
    expect(edit.result).toContain('had been changed by');
    expect((await write('never.md')).result).toContain('had not read');
  });

  it('pictures the assistant has moved are not read byte by byte when it is let go, and are known after it', async () => {
    const a = await mineOf({ 'in.jpg': { data: new Uint8Array(200_000).fill(0), mtime: 2 } });
    let reads = 0;
    await (async () => {
      const w = await getWorkspace(a);
      await runCodeTool('move_file', { from: 'in.jpg', to: 'sorted/in.jpg' }, {}, w);
      await workspaceSaved(a);
      const f = w.files['sorted/in.jpg'];
      f.data = new Proxy(f.data, { get: (t, k) => (/^\d+$/.test(String(k)) && reads++, typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    })();
    await others();
    await collect();
    expect(held()).not.toContain(a);
    expect(reads).toBeLessThan(10_000); // is it a text? its beginning says so
    const w = await getWorkspace(a);
    expect((await writeFileTool({ path: 'sorted/in.jpg', content: 'x' }, {}, w)).result).not.toContain('had not read');
  });

  it('a helper’s copy, one in Python and one that is saving stay', async () => {
    const a = await mineOf();
    const b = name('b');
    await chat(b, 0);
    passingCopy(await getWorkspace(a), 'copy-1');
    sandbox.convId = b;
    await others();
    expect(held()).toContain(b);
    expect((await getWorkspace('copy-1')).passing).toBe(true);
    sandbox.convId = null;
    await deleteWorkspace('copy-1');
  });

  it('one that was deleted does not come back through something that held it', async () => {
    const a = await mineOf();
    const mine = await getWorkspace(a);
    readFileTool({ path: 'a.txt' }, mine);
    await others();
    await deleteWorkspace(a);
    const now = await getWorkspace(a);
    expect(now === mine).toBe(false);
    expect(Object.keys(now.files)).toEqual([]);
    wsPut(now, 'a.txt', 'another chat’s'); // the same name, never read here
    expect((await writeFileTool({ path: 'a.txt', content: 'x' }, {}, now)).result).toContain('had not read');
  });
});
