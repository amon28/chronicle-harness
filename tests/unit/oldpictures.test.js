// The pictures and screenshots of what an edit or a retry puts aside: the later messages are kept with the old version
// ("swipe ‹ to bring them back"), and their pictures were deleted by the next day's clean-up as nobody's.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as versions from '../../src/versions.js';
import { expireCallImages, shotTtl } from '../../src/shotttl.js';
import { branchSteps } from './helpers/branches.js';

const db = vi.hoisted(() => ({ m: new Map() }));
vi.mock('../../src/store.js', () => ({
  chatsHeld: () => false,
  pics: {
    keys: async () => [...db.m.keys()],
    get: async (id) => db.m.get(id) || null,
    put: async (id, b) => void db.m.set(id, b),
    remove: async (id) => void db.m.delete(id),
  },
}));
/** The app started again: what it kept this run is forgotten. */
const start = async () => (vi.resetModules(), import('../../src/picstore.js'));
const { edit, retry, show, visitAll } = branchSteps(versions);

let n = 0;
const pic = () => ({ url: `data:image/jpeg;base64,${btoa(String.fromCharCode(...Array.from({ length: 6000 }, (_, i) => (i * 31 + n * 7 + (i >> 8) * n) % 256)))}`, n: n++ });
const user = (content) => ({ role: 'user', content });
const shown = (content) => ({ role: 'assistant', content, shownImages: [{ shown: [pic()] }] });
const drawn = (content) => ({ role: 'assistant', content, pics: { k: pic() } });
const made = (content) => ({ role: 'assistant', content, rounds: [{ calls: [{ name: 'make_image', display: { shown: [pic()] } }] }] });
const three = () => [user('one'), shown('a1'), user('two'), made('a2'), user('three'), drawn('a3')];

/** Saved, and the next day: → how many are left, and how many of all you can swipe to are not empty. */
async function nextDay(chats) {
  const app = await start();
  const saved = JSON.parse(JSON.stringify(chats));
  await app.sweepPics(async () => {
    const keep = new Set();
    for (const c of saved) app.picRefsIn(c, keep);
    return keep;
  });
  const all = new Map();
  for (const c of saved)
    visitAll(c, (m) => {
      for (const p of [...Object.values(m.pics || {}), ...(m.shownImages || []).flatMap((d) => d.shown), ...(m.rounds || []).flatMap((r) => r.calls.flatMap((x) => x.display.shown))]) all.set(p.n, p.url);
    });
  let seen = 0;
  for (const u of all.values()) if (await app.picDataUrl(u)) seen++;
  return { stored: db.m.size, seen };
}
const saveNow = async (c) => (await start()).externalizePics(c);
beforeEach(() => {
  db.m.clear();
  n = 0;
});

describe('pictures in what an edit or a retry put aside', () => {
  it('an edit of the first message keeps all of them', async () => {
    const c = three();
    await saveNow(c);
    edit(c, 0, 'one!', { role: 'assistant', content: 'b1' });
    expect(c).toHaveLength(2);
    expect(await nextDay([c])).toEqual({ stored: 3, seen: 3 });
  });
  it('a retry of the first reply too, its own among them', async () => {
    const c = three();
    await saveNow(c);
    retry(c, 1, { role: 'assistant', content: 'b1' });
    expect(await nextDay([c])).toEqual({ stored: 3, seen: 3 });
  });
  it('a branch inside a branch, swiped back and forth', async () => {
    const c = three();
    await saveNow(c);
    retry(c, 5, drawn('b3'));
    edit(c, 2, 'two!', made('b2'));
    await saveNow(c);
    edit(c, 0, 'one!', shown('b1'));
    await saveNow(c);
    for (let i = 0; i < 6; i++) show(c, 0, i % 2);
    expect(await nextDay([c])).toEqual({ stored: 6, seen: 6 });
  });
  it('those nobody can reach any more are deleted: a chat, a version, a picture drawn again', async () => {
    const c = three();
    await saveNow(c);
    retry(c, 1, shown('b1'));
    await saveNow(c);
    expect(db.m.size).toBe(4);
    expect(versions.dropVersion(c[1], 0)).toBe(true);
    expect(await nextDay([c])).toEqual({ stored: 1, seen: 1 });
    c[1].shownImages[0].shown[0] = pic();
    await saveNow(c);
    expect(db.m.size).toBe(2);
    expect(await nextDay([c])).toEqual({ stored: 1, seen: 1 });
    expect(await nextDay([])).toEqual({ stored: 0, seen: 0 });
  });
  it('ones still inside a message there go to the store, and an export has them inside again', async () => {
    const c = three();
    edit(c, 0, 'one!', { role: 'assistant', content: 'b1' });
    const app = await start();
    expect(app.hasInlinePics(c)).toBe(true);
    expect(await app.externalizePics(c)).toBe(3);
    expect(app.hasInlinePics(c)).toBe(false);
    expect(JSON.stringify(c).length).toBeLessThan(2000);
    expect(JSON.stringify(await app.withPicData(c))).not.toContain('ocmpic:');
  });
  it('a file that holds something else there does not stop the chat from opening', async () => {
    const app = await start();
    const odd = [{ role: 'user', versions: { a: 1 } }, { role: 'assistant', at: 1, alts: [null, 'x', { tail: 'text' }, { tail: [null, 'y', {}] }] }];
    expect(app.picRefsIn(odd).size).toBe(0);
    expect(expireCallImages(odd, shotTtl(1))).toBe(0);
  });
});

describe('what is shown under a reply belongs to its version', () => {
  it('kept through a retry and a swipe back, and not shown under the other version', () => {
    const clip = { text: 'hello', path: 'a.mp3' };
    const c = [user('one'), { ...shown('a1'), shownClips: [clip] }];
    const first = c[1].shownImages;
    retry(c, 1, { role: 'assistant', content: 'b1' });
    expect(c[1].shownImages).toBeUndefined();
    show(c, 1, 0);
    expect(c[1].content).toBe('a1');
    expect(c[1].shownImages).toEqual(first);
    expect(c[1].shownClips).toEqual([clip]);
    show(c, 1, 1);
    expect(c[1].shownImages).toBeUndefined();
    expect(c[1].shownClips).toBeUndefined();
  });
  // a picture takes minutes on the phone: the app takes the list when it is asked for, and adds to it when it is ready
  // (research/bench/old-pictures/late-pictures.patch) – so a version is given the same list, never a copy of it
  it('one ready after a swipe, a retry, an edit and a deleted version is under the version it was asked for', async () => {
    const c = [user('one'), shown('a1')];
    retry(c, 1, { role: 'assistant', content: 'b1' });
    const under = (c[1].shownImages ||= []); // asked for on 2/2
    show(c, 1, 0);
    expect(versions.dropVersion(c[1], 1)).toBe(true); // its list goes with it
    expect(c[1].alts).toBeUndefined();
    under.push({ shown: [pic()] });
    expect(c[1].shownImages).toHaveLength(1);
    const own = c[1].shownImages; // asked for on the one left
    retry(c, 1, { role: 'assistant', content: 'c1' });
    retry(c, 1, { role: 'assistant', content: 'd1' });
    edit(c, 0, 'one!', { role: 'assistant', content: 'e1' });
    own.push({ shown: [pic()] });
    await saveNow(c);
    show(c, 0, 0);
    expect(c[1].shownImages).toBeUndefined(); // 3/3
    show(c, 1, 0);
    expect(c[1].content).toBe('a1');
    expect(c[1].shownImages).toHaveLength(2);
    expect(await nextDay([c])).toEqual({ stored: 2, seen: 2 }); // (the deleted version's is not kept)
  });
  it('one an earlier version of the app saved without them: nothing breaks, the shown one keeps its own', () => {
    const c = [user('one'), { ...shown('b1'), altIndex: 1, alts: [{ content: 'a1' }, { content: 'b1' }] }];
    show(c, 1, 0);
    expect(c[1].shownImages).toBeUndefined();
    show(c, 1, 1);
    expect(c[1].shownImages).toHaveLength(1);
  });
});

describe('screenshots in what an edit or a retry put aside', () => {
  const H = 3600 * 1000;
  const NOW = 1_800_000_000_000;
  const shot = (at, more = {}) => ({ role: 'assistant', content: 'looked', at, rounds: [{ calls: [{ name: 'browser', images: [{ url: 'data:x' }] }] }], ...more });
  const left = (c) => JSON.stringify(c).split('data:x').length - 1;
  it('a young message over an old branch: the old ones go, each by its own time', () => {
    const c = [{ ...user('look'), at: NOW - 30 * H }, shot(NOW - 30 * H), { ...user('again'), at: NOW - 29 * H }, shot(NOW - 29 * H), { ...user('more'), at: NOW - 2 * H }, shot(NOW - 2 * H)];
    edit(c, 0, 'look!', shot(NOW));
    c[0].at = NOW;
    expect(expireCallImages(c, shotTtl(24), NOW)).toBe(2);
    expect(left(c)).toBe(2);
    expect(c[0].versions[0].tail[0].rounds[0].calls[0].imagesGone).toBe(1);
  });
  it('a retried reply: its old version and what was kept with it go while the new one is young, also inside a branch', () => {
    const c = [user('look'), shot(NOW - 30 * H), user('again'), shot(NOW - 30 * H)];
    retry(c, 3, shot(NOW - 26 * H));
    retry(c, 1, shot(NOW));
    expect(left(JSON.parse(JSON.stringify(c)))).toBe(6); // (the shown version is there twice once saved)
    const saved = JSON.parse(JSON.stringify(c));
    expect(expireCallImages(saved, shotTtl(24), NOW)).toBe(4);
    expect(left(saved)).toBe(2);
  });
  it('a reply being written keeps its own, also through its place among its versions', () => {
    const m = shot(NOW - 30 * H, { streaming: true, altIndex: 1 });
    m.alts = [versions.altSnapshot(shot(NOW - 40 * H)), versions.altSnapshot(m)]; // (Continue: the same steps)
    expect(expireCallImages([m], shotTtl(24), NOW)).toBe(1);
    expect(m.rounds[0].calls[0].images).toHaveLength(1);
    expect(m.alts[0].rounds[0].calls[0].images).toBeUndefined();
  });
});
