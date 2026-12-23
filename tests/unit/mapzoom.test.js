import { describe, expect, it } from 'vitest';
import { MAX_ZOOM, MIN_ZOOM, pinchEnd, project, pxToLonLat, lonLatToPx, tilesFor, zoomedAt } from '../../src/mapblock.js';

const W = 360;
const H = 220;
const view = { lat: 52.52, lon: 13.405, zoom: 14 };
/** What is at this point of the box. */
const under = (v, p) => {
  const c = lonLatToPx(v.lon, v.lat, v.zoom);
  return pxToLonLat(c.x + p.x - W / 2, c.y + p.y - H / 2, v.zoom);
};

describe('zooming the map with fingers (decision 610)', () => {
  it('keeps the place under the finger where it is', () => {
    const p = { x: 300, y: 40 };
    const was = under(view, p);
    for (const z of [15, 12, 14.6]) {
      const v = zoomedAt(view, W, H, z, p);
      expect(v.zoom).toBe(z);
      const now = project(v, W, H, was.lat, was.lon);
      expect(now.x).toBeCloseTo(p.x, 3);
      expect(now.y).toBeCloseTo(p.y, 3);
    }
  });
  it('follows two fingers that move while they pinch', () => {
    const was = under(view, { x: 100, y: 100 });
    const now = project(zoomedAt(view, W, H, 15, { x: 100, y: 100 }, { x: 160, y: 80 }), W, H, was.lat, was.lon);
    expect(now.x).toBeCloseTo(160, 3);
    expect(now.y).toBeCloseTo(80, 3);
  });
  it('stays inside the levels there are tiles for', () => {
    expect(zoomedAt(view, W, H, 40, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
    expect(zoomedAt(view, W, H, -5, { x: 0, y: 0 }).zoom).toBe(MIN_ZOOM);
    expect(pinchEnd(14, 14.1)).toBe(14);
    expect(pinchEnd(14, 14.3)).toBe(15);
    expect(pinchEnd(14, 13.7)).toBe(13);
    expect(pinchEnd(14, 16.4)).toBe(16);
    expect(pinchEnd(MAX_ZOOM, MAX_ZOOM + 0.4)).toBe(MAX_ZOOM);
  });
  it('between two levels the tiles are larger or smaller and still fit together', () => {
    const v = { ...view, zoom: 14.4 };
    const ts = tilesFor(v, W, H, 30);
    expect(ts.every((t) => t.z === 14)).toBe(true);
    expect(ts[0].size).toBeCloseTo(256 * 2 ** 0.4, 6);
    const t = ts[0];
    const right = ts.find((x) => x.y === t.y && x.x === t.x + 1);
    if (right) expect(Math.abs(right.left - t.left - t.size)).toBeLessThan(2);
    // the box is covered: a corner lies in one of them
    expect(ts.some((x) => x.left <= 0 && x.top <= 0 && x.left + x.size > 0 && x.top + x.size > 0)).toBe(true);
    // another level stands in while the right one loads
    const stand = tilesFor({ ...view, zoom: 15 }, W, H, 12, 14);
    expect(stand.every((x) => x.z === 14 && x.size === 512)).toBe(true);
    expect(tilesFor(view, W, H)[0].size).toBeUndefined();
  });
});
