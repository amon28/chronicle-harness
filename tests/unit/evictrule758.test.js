// Chromium's own rule for deleting a page's data on a nearly full phone (decision 758). The rows marked "bench" were tried with a real Chromium (evict756.mjs, evictline758.mjs).
import { describe, expect, it } from 'vitest';
import { evictRisk, wantsFree } from '../../src/evictrule.js';

const MB = 1 << 20;
const GB = 1024 * MB;

describe('when Chromium deletes the database (758)', () => {
  it('wants 2 GB free, or a tenth of a small storage', () => {
    expect(wantsFree(128 * GB)).toBe(2 * GB);
    expect(wantsFree(20 * GB)).toBe(2 * GB);
    expect(wantsFree(10 * GB)).toBe(1 * GB);
    expect(wantsFree(0)).toBe(2 * GB);
  });
  it('a phone: the border, and the band below it when there is little data', () => {
    const at = (used, free) => evictRisk({ used, free, total: 128 * GB }).danger;
    expect(at(3 * GB, 2 * GB)).toBe(false);
    expect(at(3 * GB, 2 * GB - 1)).toBe(true);
    expect(at(1 * GB, 1)).toBe(true); // nothing free: from 1 GB of data
    expect(at(1 * GB - MB, 1)).toBe(false);
    expect(at(0.5 * GB, 1 * GB)).toBe(true);
    expect(at(0.5 * GB - 1, 1 * GB)).toBe(false);
    expect(at(100 * MB, 1.9 * GB)).toBe(true); // little data: only just below the border
    expect(at(100 * MB, 1 * GB)).toBe(false);
  });
  it('the small disk of the bench (1 GB: it wants 102 MB)', () => {
    const at = (used, free) => evictRisk({ used: used * MB, free: free * MB || 1, total: GB }).danger;
    expect([at(200, 40), at(60, 0), at(20, 40), at(20, 0)]).toEqual([true, true, false, false]);
  });
  it('says how much must be freed, and where the danger begins and ends', () => {
    expect(evictRisk({ used: 3 * GB, free: 1.5 * GB, total: 128 * GB })).toEqual({ danger: true, short: 0.5 * GB, from: 2 * GB, to: 0 });
    expect(evictRisk({ used: 100 * MB, free: 1 * GB, total: 128 * GB })).toEqual({ danger: false, short: 0, from: 2 * GB, to: 2 * GB - 200 * MB });
    const r = evictRisk({ used: 300 * MB, free: 1.6 * GB, total: 128 * GB });
    expect(evictRisk({ used: 300 * MB, free: 1.6 * GB + r.short, total: 128 * GB }).danger).toBe(false);
    expect(evictRisk({ used: 300 * MB, free: r.to - 2, total: 128 * GB }).danger).toBe(false);
    expect(evictRisk({ used: 300 * MB, free: r.to + 2, total: 128 * GB }).danger).toBe(true);
  });
  it('more than 56% of the storage in the database: also with room', () => {
    expect(evictRisk({ used: 10 * GB, free: 5 * GB, total: 16 * GB })).toMatchObject({ danger: true });
    expect(evictRisk({ used: 8 * GB, free: 5 * GB, total: 16 * GB })).toMatchObject({ danger: false, short: 0 });
  });
  it('what is not known: free not known says nothing, the amount of data not known counts as enough', () => {
    expect(evictRisk({ used: 3 * GB, free: 0, total: 128 * GB }).danger).toBe(false);
    expect(evictRisk().danger).toBe(false);
    expect(evictRisk({ free: 1 * GB }).danger).toBe(true);
    expect(evictRisk({ used: NaN, free: 3 * GB }).danger).toBe(false);
  });
});
