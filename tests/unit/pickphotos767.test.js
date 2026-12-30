// Twenty photos from the phone's picker: past a few MB together they come as cache files, not as one text (decision 767).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { pickForChat } from '../../src/phonefolder.js';

let released, realFetch;
beforeEach(() => {
  released = [];
  globalThis.__ocmReleaseBytes = (p) => released.push(p);
  realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => new Response(new Uint8Array([String(u).endsWith('b2.bin') ? 2 : 3]));
});
afterEach(() => {
  delete globalThis.__ocmReleaseBytes;
  delete globalThis.__ocmPhoneFolder;
  globalThis.fetch = realFetch;
});

describe('photos picked for a chat', () => {
  it('have their bytes, wherever Android put them, and the cache is empty again', async () => {
    const files = [
      { name: 'a.jpg', size: 2, mime: 'image/jpeg', data: btoa('ab') },
      { name: 'b.jpg', size: 1, mime: 'image/jpeg', path: '/c/bridge/b2.bin' },
      { name: 'c.jpg', size: 1, mime: 'image/jpeg', path: '/c/bridge/b3.bin' },
      { name: 'v.mp4', size: 99, mime: 'video/mp4', copied: true },
    ];
    globalThis.__ocmPhoneFolder = { pickForChat: async () => ({ files }) };
    const got = await pickForChat('work/c1/uploads');
    expect(got.map((f) => f.data && [...f.data])).toEqual([[97, 98], [2], [3], undefined]);
    expect(got.map((f) => f.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg', 'v.mp4']);
    expect(got[3].copied).toBe(true);
    expect(got.some((f) => 'path' in f)).toBe(false);
    expect(released).toEqual(['/c/bridge/b2.bin', '/c/bridge/b3.bin']);
  });
});
