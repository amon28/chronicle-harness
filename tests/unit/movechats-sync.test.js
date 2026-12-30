// A chat with a git project goes to a new phone: Export everything, Restore with Replace, Import, and the app's own syncs
// after it. Real git, tar and Perl on a real folder.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import './helpers/fakeidb.js';
import fs from 'node:fs';
import path from 'node:path';
import { MB33, moveChat, shellOf } from './helpers/movescene.js';
import { scene } from './helpers/replacescene.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';
import * as movechats from '../../src/movechats.js';

vi.setConfig({ testTimeout: 60000 });
const app = { store, sandbox, bridge, backup };
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
});
afterEach(() => {
  for (const k of ['__ocmFiles', '__ocmMode', '__ocmModelStore', '__ocmShell']) delete globalThis[k];
});
const PROJECT = { commits: 3, branches: 2, stashes: 2, staged: 1, hook: true, big: MB33 };

describe('a chat moves to a new phone', () => {
  it('without its Linux folder only the small files arrive (what the text says is not in the zip)', async () => {
    const r = await moveChat(app, movechats, { chats: false });
    expect(r.before).toEqual(PROJECT);
    expect(r.after).toEqual({ commits: 0, branches: 0, stashes: 0, staged: 0, hook: false, big: 0 });
    expect(r.files).toContain('a.txt');
  });
  it('with it the project is whole, and the syncs after it agree', async () => {
    const r = await moveChat(app, movechats);
    expect(r.put).toMatchObject({ code: 0, kept: [], diffs: 0, linked: 0, stuck: [] });
    expect(r.after).toEqual(PROJECT);
    expect(r.conflicts).toEqual([]);
    expect(r.notes[0]).toMatch(/^too big for the chat workspace .* model\.bin .*not mirrored into the app .*: \.git$/); // new to this phone's sync, said once
    expect(r.notes[1]).toBe('');
    expect(r.files).toEqual(['.gitignore', 'a.txt', 'model.bin', 'staged.txt']);
    expect(r.inApp).toEqual(['.gitignore', 'a.txt', 'staged.txt']);
    expect(r.a).toBe('two\n');
    expect(r.leftOver).toBe(false);
  });
  it('without the sync before the import the next one would call equal files different', async () => {
    expect((await moveChat(app, movechats, { settle: false })).conflicts).toEqual(['.gitignore', 'a.txt', 'staged.txt']);
  });
  it('a file that grew over 32 MB in Linux: the zip has its old small copy, and the whole one comes beside it, said', async () => {
    const a = await scene(app);
    shellOf(a);
    let b;
    try {
      await a.chat('c1');
      a.write(a.work('c1', 'data.db'), 'small, long ago');
      a.write(a.work('c1', 'late.txt'), 'before');
      await a.sync('c1');
      a.big(a.work('c1', 'data.db'));
      await a.sync('c1');
      await a.saved('c1');
      a.write(a.work('c1', 'late.txt'), 'written after the last sync');
      const zip = await a.parsed();
      await movechats.chatsJob('pack', ['c1'], { wait: 50 });
      b = await scene(app);
      fs.mkdirSync(path.join(b.root, 'linux-tmp'));
      fs.renameSync(path.join(a.root, 'linux-tmp/chats/chats.tar.gz'), path.join(b.root, 'linux-tmp/import.tar.gz'));
      shellOf(b);
      await app.backup.applyBackup(zip, 'replace', {});
      await movechats.chatsIntoLinux(['c1']);
      const r = await movechats.chatsJob('put', ['c1'], { file: '/var/tmp/chronicle-move/import.tar.gz', wait: 50 });
      await movechats.cleanChats();
      expect(movechats.importSaid(r, () => 'Data')).toBe('Linux folders of 1 chat imported. 2 files here differ from the imported ones and stay. The imported ones are in the folder “imported-files” of the chat – look which you want: “Data” (data.db), “Data” (late.txt).');
      const conflicts = [...(await b.sync('c1')).conflicts, ...(await b.sync('c1')).conflicts];
      expect(conflicts).toEqual([]);
      expect(fs.statSync(b.work('c1', 'imported-files/data.db')).size).toBe(MB33);
      expect(b.read(b.work('c1', 'imported-files/late.txt'))).toBe('written after the last sync');
      expect(b.read(b.work('c1', 'data.db'))).toBe('small, long ago'); // never written over
    } finally {
      a.drop();
      b?.drop();
      delete globalThis.__ocmShell;
    }
  });
});
