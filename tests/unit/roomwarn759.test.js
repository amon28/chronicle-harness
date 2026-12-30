// Decision 759: when the notice about too little free space comes, when it stays quiet, and what it says.
import { afterEach, expect, it, vi } from 'vitest';
import { PLENTY, downloadWords, roomState, roomText, roomWords, sayIt, stillSaid } from '../../src/roomwarn.js';

const MB = 1 << 20;
const GB = 1024 * MB;
const DAY = 86400e3;
const total = 128 * GB;
const at = (gb, used = 3 * GB) => roomState({ free: gb * GB, total, used });

it('soon below 3 GB, now when it can be deleted, nothing with more, nothing when it is not known', () => {
  expect(at(3).level).toBe('');
  expect(at(50).level).toBe('');
  expect(at(2.99).level).toBe('soon');
  expect(at(2).level).toBe('soon');
  expect(at(1.99).level).toBe('now');
  expect(at(0.1).level).toBe('now');
  for (const free of [0, undefined, NaN, -1]) expect(roomState({ free, total, used: GB }).level).toBe('');
  expect(roomState({ free: 1, total, used: 3 * GB }).level).toBe('now'); // (none at all is known: 1)
  // little data and very little room: it is not deleted then, but the phone is nearly full all the same
  expect(at(0.3, 20 * MB).level).toBe('soon');
  // the size of the data is not known: as if it were enough
  expect(roomState({ free: GB, total }).level).toBe('now');
});
it('a small storage: a tenth of it is wanted; its size not known: 2 GB', () => {
  const small = (gb) => roomState({ free: gb * GB, total: 10 * GB, used: GB }).level;
  expect([small(1.6), small(1.4), small(0.9)]).toEqual(['', 'soon', 'now']);
  expect(roomState({ free: 2.5 * GB, total: 0 }).level).toBe('soon');
  expect(PLENTY).toBe(3 * GB);
});
it('“Not now”: quiet for days, also after new starts', () => {
  const soon = { at: 0, free: 2.8 * GB, level: 'soon', no: true };
  expect(sayIt(at(2.8), null, 0)).toBe(true);
  for (const d of [0, 0.01, 1, 3, 6.9]) expect(sayIt(at(2.7), soon, d * DAY), `${d} days`).toBe(false);
  expect(sayIt(at(2.7), soon, 7.1 * DAY)).toBe(true);
  const now = { at: 0, free: 1.8 * GB, level: 'now', no: true };
  expect(sayIt(at(1.7), now, 2.9 * DAY)).toBe(false);
  expect(sayIt(at(1.7), now, 3.1 * DAY)).toBe(true);
  // never answered (the app was closed): after a day
  expect(sayIt(at(2.7), { ...soon, no: undefined }, 0.9 * DAY)).toBe(false);
  expect(sayIt(at(2.7), { ...soon, no: undefined }, 1.1 * DAY)).toBe(true);
  // the phone's clock was set back by a year: not quiet for a year
  expect(sayIt(at(2.7), { ...soon, at: 365 * DAY }, 0)).toBe(true);
});
it('clearly worse: said at once, whatever was answered', () => {
  const soon = { at: 0, free: 2.8 * GB, level: 'soon', no: true };
  expect(sayIt(at(1.9), soon, 1)).toBe(true); // dangerous now
  const now = { at: 0, free: 1.8 * GB, level: 'now', no: true };
  expect(sayIt(at(1), now, 1)).toBe(false);
  expect(sayIt(at(0.8), now, 1)).toBe(true); // less than half of it is left
});
it('around the border it does not come again and again; room that was made is a new start', () => {
  const now = { at: 0, free: 1.99 * GB, level: 'now', no: true };
  let last = now;
  for (const gb of [2.01, 1.98, 2.1, 1.97, 2.25]) expect(sayIt(at(gb), (last = stillSaid(last, at(gb))), 1), String(gb)).toBe(false);
  expect(stillSaid(now, at(2.5)).level).toBe('soon'); // clearly out of it: the next time is said
  expect(sayIt(at(1.9), stillSaid(now, at(2.5)), 1)).toBe(true);
  expect(stillSaid({ ...now, level: 'soon' }, at(3.5)).at).toBe(0); // (little more than the line: not forgotten)
  expect(stillSaid(now, at(4.1))).toBe(null);
  expect(stillSaid(now, roomState({ free: 0, total }))).toBe(now); // Android did not say: nothing is forgotten
});
it('the words: how much is free (never more than there is), what can happen, how much to free (never less than needed)', () => {
  expect(roomText(1.99 * GB)).toBe('1.9 GB');
  expect(roomText(2 * GB)).toBe('2 GB');
  expect(roomText(700.9 * MB)).toBe('700 MB');
  expect(roomText(701 * MB, true)).toBe('710 MB');
  expect(roomText(1020 * MB, true)).toBe('1 GB');
  expect(roomText(1)).toBe('0 MB');
  expect(roomWords(at(1.25))).toEqual({ title: 'Only 1.2 GB is free on this phone', text: 'Android’s browser part wants 2 GB, and can now delete the app’s database: all your chats, characters and settings. Make about 1.8 GB of room.' });
  expect(roomWords(at(2.6)).text).toBe('With less than 2 GB, Android’s browser part can delete the app’s database: all your chats, characters and settings. Make about 410 MB of room.');
  for (const gb of [0.1, 1.23, 1.99, 2.5, 2.98]) {
    const s = at(gb);
    const [, n, unit] = /Make about ([\d.]+) (MB|GB)/.exec(roomWords(s).text);
    expect(at(gb + (n * (unit === 'GB' ? GB : MB)) / GB).level, String(gb)).toBe(''); // as much as it says is enough
  }
});
it('a big download that would end below the line is said, a small one or an unknown phone is not', () => {
  expect(downloadWords(4 * GB, { free: 7.5 * GB, total })).toBe('');
  expect(downloadWords(4 * GB, { free: 5.3 * GB, total })).toMatch(/^After it about 1\.2 GB would be free on this phone\. With less than 2 GB, Android’s browser part can delete the app’s database/);
  expect(downloadWords(4 * GB, { free: 3 * GB, total })).toContain('about 0 MB');
  expect(downloadWords(20 * MB, { free: 1 * GB, total })).toBe('');
  expect(downloadWords(4 * GB, { free: 0, total })).toBe('');
  expect(downloadWords(undefined, { free: 5 * GB, total })).toBe('');
  expect(downloadWords(4 * GB, { free: 5.3 * GB, total }, 'While it is unpacked')).toMatch(/^While it is unpacked about 1\.2 GB/);
});

afterEach(() => (delete globalThis.__ocmModelStore, vi.useRealTimers()));
it('freeroom.js tells the free room each time it asked, and how big the storage is', async () => {
  vi.resetModules();
  vi.useFakeTimers();
  const answers = [{ freeBytes: 5 * GB, totalBytes: total }, { freeBytes: -1 }];
  globalThis.__ocmModelStore = { free: async () => answers.shift() };
  const F = await import('../../src/freeroom.js');
  const seen = [];
  F.onLook((n) => seen.push(n));
  expect(F.storageSize()).toBe(0);
  F.lookAtRoom();
  await vi.advanceTimersByTimeAsync(50);
  expect([seen, F.storageSize()]).toEqual([[5 * GB], total]);
  F.lookAtRoom();
  await vi.advanceTimersByTimeAsync(50);
  expect([seen, F.storageSize()]).toEqual([[5 * GB, 0], total]);
});
