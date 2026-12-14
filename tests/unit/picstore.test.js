// Decision 486: pictures made in chats kept apart from them – a chat of hundreds of pictures was hundreds of MB in the
// page's memory (the WebView process Android ends in the background, cutting off a reply) and was copied on each save.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ m: new Map() }));
vi.mock('../../src/store.js', () => ({
  pics: {
    keys: async () => [...db.m.keys()],
    get: async (id) => db.m.get(id) || null,
    put: async (id, b) => void db.m.set(id, b),
    remove: async (id) => void db.m.delete(id),
  },
}));
const { externalizePics, hasInlinePics, isPicRef, picDataUrl, picRefsIn, picSlots, storePic, sweepPics, withPicData, MIN_SIZE, picIdOk } = await import('../../src/picstore.js');

// a picture as the image engine gives it: a JPEG data URL of some size
const pic = (seed, n = 6000) => `data:image/jpeg;base64,${btoa(String.fromCharCode(...Array.from({ length: n }, (_, i) => (i * seed) % 256)))}`;
beforeEach(() => db.m.clear());

describe('pictures kept apart from their chat', () => {
  it('a picture becomes a short reference, its bytes kept once (the same picture twice is one)', async () => {
    const url = pic(7);
    const ref = await storePic(url);
    expect(isPicRef(ref)).toBe(true);
    expect(ref.length).toBeLessThan(60);
    expect(picIdOk(ref.slice(7))).toBe(true);
    expect(await storePic(url)).toBe(ref);
    expect(db.m.size).toBe(1);
    expect(await picDataUrl(ref)).toBe(url); // read back as it was
    // small ones, references and web addresses stay as they are
    expect(await storePic('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(await storePic(ref)).toBe(ref);
    expect(await storePic('https://example.com/a.png')).toBe('https://example.com/a.png');
    expect(MIN_SIZE).toBeGreaterThan(1000);
  });
  it('every place a message keeps a made picture: roleplay pictures, pictures shown, make_image, a swipe’s versions', async () => {
    const msgs = [
      { role: 'user', content: 'hi', images: [pic(1)] }, // what you attached stays: the model reads it
      {
        role: 'assistant',
        pics: { k1: { url: pic(2), seed: 5 } },
        shownImages: [{ shown: [{ url: pic(3), name: 'a.png' }] }],
        rounds: [{ calls: [{ name: 'make_image', display: { shown: [{ url: pic(4) }] } }] }],
        alts: [{ pics: { k1: { url: pic(5) } } }],
      },
    ];
    expect(hasInlinePics(msgs)).toBe(true);
    expect(await externalizePics(msgs)).toBe(4);
    expect(hasInlinePics(msgs)).toBe(false);
    expect([...picSlots(msgs[1])].every(([o, k]) => isPicRef(o[k]))).toBe(true);
    expect(msgs[0].images[0].startsWith('data:')).toBe(true);
    expect(msgs[1].pics.k1.seed).toBe(5);
    expect(picRefsIn(msgs).size).toBe(4);
    // the saved chat is small now
    expect(JSON.stringify(msgs[1]).length).toBeLessThan(600);
    // an export gets the pictures back inside, the chat itself keeps its references
    const out = await withPicData(msgs);
    expect(out[1].pics.k1.url).toBe(pic(2));
    expect(out[1].rounds[0].calls[0].display.shown[0].url).toBe(pic(4));
    expect(isPicRef(msgs[1].pics.k1.url)).toBe(true);
  });
  it('a picture drawn again while it was being kept is left for the next save, not overwritten', async () => {
    const m = { role: 'assistant', pics: { k: { url: pic(9) } } };
    const p = externalizePics([m]);
    m.pics.k = { url: pic(10) }; // a new object: the old one was replaced
    await p;
    expect(m.pics.k.url).toBe(pic(10));
  });
  it('pictures no chat refers to are deleted; ones kept this run are not', async () => {
    db.m.set('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.jpg', new Blob(['x']));
    const ref = await storePic(pic(11));
    expect(await sweepPics(async () => new Set())).toBe(1); // the old one, not the one just kept
    expect([...db.m.keys()]).toEqual([ref.slice(7)]);
  });
  it('a reference whose picture is gone reads as nothing', async () => {
    expect(await picDataUrl('ocmpic:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.jpg')).toBe('');
  });
});
