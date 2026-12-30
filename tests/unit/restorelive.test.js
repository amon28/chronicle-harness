// Restore × a reply that was still being written (its saved copy, src/livecopy.js): found where two branches met
import { it, expect, beforeAll, afterEach, vi } from 'vitest';
import './helpers/fakeidb.js';
import * as store from '../../src/store.js';
import * as sandbox from '../../src/sandbox.js';
import * as bridge from '../../src/bridge.js';
import * as backup from '../../src/backup.js';
import { scene, fourChats } from './helpers/replacescene.js';
vi.setConfig({ testTimeout: 60000 });
let s;
beforeAll(() => {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i], get length() { return m.size; } };
});
afterEach(() => { sandbox.cancelReplace(); s?.drop(); for (const k of ['__ocmFiles', '__ocmMode', '__ocmModelStore']) delete globalThis[k]; });

const half = { index: 1, at: 9, msg: { role: 'assistant', content: 'half', at: 8, altIndex: 1 }, versions: 2 };
for (const mode of ['replace', 'merge'])
  it(`${mode}: the copy of a reply that still ran is not left for the next start`, async () => {
    s = await scene({ store, sandbox, bridge, backup });
    const parsed = await fourChats(s);
    const c = parsed.data.conversations[0];
    c.updatedAt = Date.now() + 1e6;
    await store.liveReplies.put(c.id, half);
    await backup.applyBackup(parsed, mode, {}, async () => {});
    expect((await store.liveReplies.all()).map((x) => x.id)).not.toContain(c.id);
  });
