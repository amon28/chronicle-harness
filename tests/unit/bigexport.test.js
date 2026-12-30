// A big file is handed to Android in pieces, never as one message (it has to fit into the app's memory there).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const cache = new Map();
const sent = []; // how many letters each message carries
let fails = '';
const say = (how, { path, data = '' }) => {
  sent.push(data.length);
  if (fails === how) throw new Error('No space left on device');
  return path;
};
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Cache: 'CACHE' },
  Filesystem: {
    writeFile: async (o) => {
      expect(o).toMatchObject({ directory: 'CACHE', recursive: true });
      cache.set(say('write', o), Buffer.from(o.data, 'base64'));
    },
    appendFile: async (o) => {
      expect(o.directory).toBe('CACHE');
      const p = say('append', o);
      cache.set(p, Buffer.concat([cache.get(p), Buffer.from(o.data, 'base64')]));
    },
    deleteFile: async ({ path }) => {
      if (!cache.delete(path)) throw new Error('File does not exist');
    },
  },
}));

import { ONE_MESSAGE, openPhoneWriter, saveAsOnPhone, saveToDownloads } from '../../src/phonefolder.js';

const MB = 1 << 20;
const fileOf = (n) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 997) b[i] = i % 251;
  return b;
};
const same = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
let calls;
let got;

beforeEach(() => {
  cache.clear();
  sent.length = 0;
  fails = '';
  calls = [];
  got = null;
  globalThis.__ocmPhoneFolder = {
    saveToDownloads: async (o) => (calls.push(['saveToDownloads', o]), { name: o.name, folder: 'Download/Chronicle' }),
    saveCached: async (o) => {
      calls.push(['saveCached', o]);
      if (fails === 'native') throw new Error('Could not save to Downloads: No space left on device');
      got = cache.get(o.path);
      cache.delete(o.path); // as Android does, however it ends
      return o.how === 'as' ? { saved: false } : { name: o.name, folder: 'Download/Chronicle' };
    },
  };
});
afterEach(() => delete globalThis.__ocmPhoneFolder);

describe('a big file out of the app', () => {
  it('goes in pieces of 4 MB, and arrives byte for byte', async () => {
    for (const [save, how] of [
      [saveToDownloads, 'download'],
      [saveAsOnPhone, 'as'],
    ]) {
      const b = fileOf(17 * MB + 5);
      const r = await save('mix.wav', 'audio/wav', b);
      expect(r).toEqual(how === 'as' ? { saved: false } : { name: 'mix.wav', folder: 'Download/Chronicle' });
      expect(same(got, b)).toBe(true);
      expect(calls.splice(0)).toEqual([['saveCached', { how, name: 'mix.wav', mime: 'audio/wav', size: b.length, path: expect.stringMatching(/^share\/save\/[a-z0-9]+-[a-z0-9]+$/) }]]);
      expect(sent.splice(0)).toHaveLength(5);
      expect(cache.size).toBe(0);
    }
  });
  it('no message carries more than 4 MB of it', async () => {
    await saveToDownloads('mix.wav', 'audio/wav', fileOf(12 * MB));
    expect(sent).toHaveLength(3);
    expect(Math.max(...sent)).toBeLessThanOrEqual(Math.ceil((4 * MB) / 3) * 4);
  });
  it('up to 8 MB into Downloads it is one message, as before', async () => {
    const b = fileOf(ONE_MESSAGE);
    await saveToDownloads('a.wav', 'audio/wav', b);
    expect(sent).toEqual([]);
    expect(calls.map((c) => c[0])).toEqual(['saveToDownloads']);
    expect(same(Buffer.from(calls[0][1].data, 'base64'), b)).toBe(true);
  });
  // Capacitor keeps the call that opens Android's "save to" screen in the app's saved state, twice: 1 MB of it ends the app
  it('the message that opens "save to" never carries the file, however small', async () => {
    for (const b of [new Uint8Array(0), fileOf(4), fileOf(200 << 10), fileOf(ONE_MESSAGE)]) {
      await saveAsOnPhone('b.png', 'image/png', b);
      const [how, o] = calls.pop();
      expect(how).toBe('saveCached');
      expect(o).toMatchObject({ how: 'as', name: 'b.png', mime: 'image/png', size: b.length });
      expect(JSON.stringify(o).length).toBeLessThan(200);
      expect(same(got, b)).toBe(true);
      expect(cache.size).toBe(0);
    }
  });
  it('a phone that is full leaves nothing in the cache, and the error is said', async () => {
    for (fails of ['write', 'append', 'native']) {
      await expect(saveToDownloads('mix.wav', 'audio/wav', fileOf(9 * MB))).rejects.toThrow('No space left on device');
      expect(cache.size).toBe(0);
    }
  });
});

describe('a file written into the linked folder in pieces', () => {
  it('says how long the whole is with the first piece, where that is known', async () => {
    const said = [];
    globalThis.__ocmPhoneFolder = { write: async ({ base64, ...o }) => void said.push(o) };
    for (const size of [undefined, 6]) {
      const w = openPhoneWriter({ uri: 'u' }, 'a.zip', size);
      for (let i = 0; i < 3; i++) await w.write(new Uint8Array(2));
    }
    const at = { uri: 'u', path: 'a.zip' };
    expect(said).toEqual([{ ...at, append: false }, { ...at, append: true }, { ...at, append: true }, { ...at, append: false, size: 6 }, { ...at, append: true }, { ...at, append: true }]);
  });
});
