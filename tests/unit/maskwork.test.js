import { describe, expect, it } from 'vitest';
import { blendBack, cleanEdge, edgeFor, focusArea, growMask, maskBits, maskBox, softEdge } from '../../src/maskwork.js';

const square = (w, h, x0, y0, x1, y1) => {
  const b = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) b[y * w + x] = 1;
  return b;
};
const count = (b) => b.reduce((n, v) => n + (v ? 1 : 0), 0);

describe('a painted part made so it fits in (decision 542)', () => {
  it('reads paint as the part to change', () => {
    const rgba = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255, 3, 0, 0, 255, 0, 0, 0, 0]);
    expect([...maskBits(rgba, 4, 1)]).toEqual([0, 1, 1, 0]);
  });
  it('grows a mask by r pixels each way, and not at all with 0', () => {
    const b = square(20, 20, 8, 8, 11, 11); // 4 × 4
    expect(count(growMask(b, 20, 20, 2))).toBe(8 * 8);
    expect(maskBox(growMask(b, 20, 20, 2), 20, 20)).toEqual({ x: 6, y: 6, w: 8, h: 8 });
    expect([...growMask(b, 20, 20, 0)]).toEqual([...b]);
    // at the picture's edge it stops there
    expect(maskBox(growMask(square(10, 10, 0, 0, 1, 1), 10, 10, 3), 10, 10)).toEqual({ x: 0, y: 0, w: 5, h: 5 });
  });
  it('softens the edge inside the mask only: whole in the middle, nothing outside, a ramp between', () => {
    const w = 40, h = 40;
    const b = square(w, h, 10, 10, 29, 29);
    const s = softEdge(b, w, h, 4);
    expect(s[20 * w + 20]).toBe(1); // the middle
    expect(s[5 * w + 5]).toBe(0); // outside
    expect(s[20 * w + 9]).toBe(0); // just outside the edge: kept as it was
    const edge = s[20 * w + 10];
    const inner = s[20 * w + 13];
    expect(edge).toBeLessThan(0.35);
    expect(inner).toBeGreaterThan(edge);
    expect(s[20 * w + 15]).toBe(1);
    // r 0: the mask as it is
    expect([...softEdge(b, w, h, 0)]).toEqual([...b]);
  });
  it('finds the part, and the area to make it close up at the picture\'s shape', () => {
    const w = 512, h = 768;
    const face = square(w, h, 200, 100, 279, 179); // 80 × 80
    const box = maskBox(face, w, h);
    expect(box).toEqual({ x: 200, y: 100, w: 80, h: 80 });
    const a = focusArea(box, w, h);
    expect(a.w / a.h).toBeCloseTo(w / h, 2);
    expect(a.x).toBeLessThanOrEqual(200 - 32);
    expect(a.y).toBeLessThanOrEqual(100 - 32);
    expect(a.x + a.w).toBeGreaterThanOrEqual(280 + 32);
    expect(a.y + a.h).toBeGreaterThanOrEqual(180 + 32);
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.y + a.h).toBeLessThanOrEqual(h);
    // at the picture's corner: kept inside it
    const c = focusArea({ x: 0, y: 0, w: 40, h: 40 }, w, h);
    expect(c).toMatchObject({ x: 0, y: 0 });
    // a large part: the whole picture is made
    expect(focusArea({ x: 50, y: 50, w: 400, h: 500 }, w, h)).toBeNull();
    expect(focusArea(null, w, h)).toBeNull();
    // a tiny part is enlarged at most 4×
    const t = focusArea({ x: 250, y: 380, w: 4, h: 4 }, w, h);
    expect(t.w).toBeGreaterThanOrEqual(w / 4);
  });
  it('puts the new part back over the start picture by the soft edge', () => {
    const start = new Uint8Array([10, 10, 10, 255, 10, 10, 10, 255, 10, 10, 10, 255]);
    const made = new Uint8Array([200, 200, 200, 255, 200, 200, 200, 255, 200, 200, 200, 255]);
    blendBack(start, made, new Float32Array([0, 0.5, 1]));
    expect([...made]).toEqual([10, 10, 10, 255, 105, 105, 105, 255, 200, 200, 200, 255]);
  });
  it('edges: about 1/96 of the long side by default, 0–64 when asked', () => {
    expect(edgeFor(512, 512)).toBe(5);
    expect(edgeFor(576, 1024)).toBe(11);
    expect(cleanEdge('', 7)).toBe(7);
    expect(cleanEdge(100, 7)).toBe(64);
    expect(cleanEdge(-3, 7)).toBe(0);
    expect(cleanEdge('12', 7)).toBe(12);
  });
});
