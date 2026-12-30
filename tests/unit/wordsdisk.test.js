// What you typed is in localStorage and in the database: which of the two counts at a start (queuestore.js).
import { describe, it, expect, beforeEach, vi } from 'vitest';

let mem, disk, room, broken;
const later = (o, v) => (queueMicrotask(() => o.onsuccess?.()), Object.assign(o, { result: v }));
beforeEach(() => {
  mem = {};
  disk = {};
  room = Infinity;
  broken = false;
  globalThis.localStorage = {
    getItem: (k) => mem[k] ?? null,
    setItem: (k, v) => {
      if (String(v).length > room) throw new Error('QuotaExceededError');
      mem[k] = String(v);
    },
    removeItem: (k) => delete mem[k],
  };
  const db = {
    transaction() {
      const t = { objectStore: () => ({ get: (k) => later({}, disk[k]), put: (v, k) => !broken && (disk[k] = structuredClone(v)) }) };
      queueMicrotask(() => (broken ? t.onabort?.() : t.oncomplete?.()));
      return t;
    },
  };
  globalThis.indexedDB = { open: () => later({}, db) };
});
const settle = () => new Promise((r) => setTimeout(r, 5));
/** The app starts anew. */
const start = async () => {
  vi.resetModules();
  const s = await import('../../src/queuestore.js');
  await s.openWords();
  await settle();
  return s;
};

describe('the words on the disk', () => {
  it('killed before localStorage reached the disk: the database has them, and what was sent is gone', async () => {
    let s = await start();
    s.writeWords('ocm_draft', 'typed');
    await settle();
    const onDisk = { ...mem }; // the engine writes it out now, and not again
    s.keepWaiting('a', [{ text: 'queued one' }]);
    s.writeWords('ocm_draft', null);
    await settle();
    mem = onDisk;
    s = await start();
    expect(s.waitingWords()).toEqual({ a: [{ text: 'queued one' }] });
    expect(s.readWords('ocm_draft')).toBe(null);
  });
  it('closed before the database had them: localStorage counts, and an older version’s words too', async () => {
    mem = { ocm_draft: 'from the version before' };
    let s = await start();
    expect(disk.unsent.ocm_draft).toBe('from the version before');
    broken = true;
    s.writeWords('ocm_draft', 'newer');
    await settle();
    broken = false;
    s = await start();
    expect(s.readWords('ocm_draft')).toBe('newer');
    expect(disk.unsent.ocm_draft).toBe('newer');
  });
  it('localStorage is full: the database keeps them', async () => {
    let s = await start();
    s.writeWords('ocm_draft', 'short');
    room = 20;
    expect(s.writeWords('ocm_draft', 'x'.repeat(50))).toBe(true);
    await settle();
    expect(mem.ocm_draft).toBe('short');
    s = await start();
    expect(s.readWords('ocm_draft')).toBe('x'.repeat(50));
  });
  it('both are full: it says so', async () => {
    const s = await start();
    room = 20;
    broken = true;
    s.writeWords('ocm_draft', 'a');
    await settle();
    expect(s.writeWords('ocm_draft', 'x'.repeat(50))).toBe(false);
    expect(s.readWords('ocm_draft')).toBe('x'.repeat(50));
  });
  it('words that went into a chat leave the disk only once that chat is saved', async () => {
    const s = await start();
    s.writeWords('ocm_draft', 'to send');
    await settle();
    let saved;
    s.writeWords('ocm_draft', null);
    s.wordsAfter(new Promise((r) => (saved = r)));
    await settle();
    expect(disk.unsent.ocm_draft).toBe('to send');
    saved();
    await settle();
    expect(disk.unsent.ocm_draft).toBe(null);
  });
});
