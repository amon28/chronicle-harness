// Decision 542: a painted part made anew so it fits in. Pure work on pixel arrays (no canvas), shared by the Image
// Studio's brush and a chat model's mask:
//  - grown a little (a box or a brush stroke drawn tight leaves the thing's edge in the old picture) and kept hard for
//    the engine, which keeps everything outside it;
//  - its edge softened for putting the new part back over the start picture: local-dream's engine sends back the whole
//    picture through its decoder (the kept part drifts a little) with a hard seam; Anima Turbo's engine softens 6 px;
//  - a small part made close up ("only the masked area" in other apps): the part, with room around it, cut out at the
//    picture's shape, enlarged to the size the model makes, made anew, and put back – a face that is a tenth of the
//    picture gets the model's whole size instead of a tenth of it.

/** How much a mask grows and softens by default, in pixels at the size made: about 1/96 of the long side (5 at 512, 8 at 768). */
export const edgeFor = (w, h) => Math.max(2, Math.round(Math.max(w, h) / 96));
export const MAX_EDGE = 64;
export const cleanEdge = (v, dflt) => {
  const n = Number(v);
  return v === '' || v == null || !Number.isFinite(n) ? dflt : Math.max(0, Math.min(MAX_EDGE, Math.round(n)));
};

/** RGBA pixels → a mask of 0/1 (any paint, or white, is 1), one byte a pixel. */
export function maskBits(rgba, w, h) {
  const out = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) out[p] = rgba[4 * p] + rgba[4 * p + 1] + rgba[4 * p + 2] > 0 ? 1 : 0;
  return out;
}

/** The mask grown by r pixels (a square around each painted pixel), in two passes. */
export function growMask(bits, w, h, r) {
  if (!(r > 0)) return Uint8Array.from(bits);
  const a = new Uint8Array(w * h);
  // rows: the distance to the nearest painted pixel on the row, from each side
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) {
      if (bits[y * w + x]) last = x;
      if (x - last <= r) a[y * w + x] = 1;
    }
    last = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      if (bits[y * w + x]) last = x;
      if (last - x <= r) a[y * w + x] = 1;
    }
  }
  const b = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let last = -Infinity;
    for (let y = 0; y < h; y++) {
      if (a[y * w + x]) last = y;
      if (y - last <= r) b[y * w + x] = 1;
    }
    last = Infinity;
    for (let y = h - 1; y >= 0; y--) {
      if (a[y * w + x]) last = y;
      if (last - y <= r) b[y * w + x] = 1;
    }
  }
  return b;
}

/**
 * The soft edge for putting the new part back: 1 inside the grown mask but r pixels in from its edge, falling to 0 at
 * its edge (a box blur of radius r, twice, of the mask shrunk by r) – nothing outside the grown mask changes, as the
 * engine kept it. Float32 0–1.
 */
export function softEdge(bits, w, h, r) {
  const out = new Float32Array(w * h);
  if (!(r > 0)) {
    for (let p = 0; p < w * h; p++) out[p] = bits[p];
    return out;
  }
  // shrunk by r: a pixel stays when every pixel within r is painted (grow the unpainted part)
  const inv = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) inv[p] = bits[p] ? 0 : 1;
  const outside = growMask(inv, w, h, r);
  for (let p = 0; p < w * h; p++) out[p] = outside[p] ? 0 : 1;
  const k = Math.max(1, Math.round(r / 2));
  for (let pass = 0; pass < 2; pass++) blur(out, w, h, k);
  // inside the shrunk part it stays whole, outside the grown one nothing
  for (let p = 0; p < w * h; p++) out[p] = bits[p] ? Math.min(1, out[p] * 2) : 0;
  return out;
}
function blur(a, w, h, r) {
  const t = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += a[y * w + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      t[y * w + x] = s / n;
      s += a[y * w + Math.min(w - 1, x + r + 1)] - a[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += t[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      a[y * w + x] = s / n;
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
}

/** The painted part's box { x, y, w, h }, or null when nothing is painted. */
export function maskBox(bits, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (bits[y * w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Where to make a small part close up: the part's box with room around it (a quarter of its size, at least `pad`),
 * at the picture's own shape (w × h), inside the picture. Null when that is most of the picture anyway (enlarged
 * less than 1.4×): the whole picture is made then.
 */
export function focusArea(box, w, h, pad = 32) {
  if (!box) return null;
  const room = Math.max(pad, Math.round(Math.max(box.w, box.h) / 4));
  let rw = box.w + 2 * room;
  let rh = box.h + 2 * room;
  // the picture's shape, so it is enlarged the same both ways
  if (rw / rh < w / h) rw = Math.ceil((rh * w) / h);
  else rh = Math.ceil((rw * h) / w);
  // at least a quarter of the picture's side: more enlarged than 4× has too little in it to go on
  rw = Math.max(rw, Math.ceil(w / 4));
  rh = Math.max(rh, Math.ceil(h / 4));
  if (rw > w / 1.4 || rh > h / 1.4) return null;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const x = Math.round(Math.min(w - rw, Math.max(0, cx - rw / 2)));
  const y = Math.round(Math.min(h - rh, Math.max(0, cy - rh / 2)));
  return { x, y, w: rw, h: rh };
}

/** The new picture over the start picture by the soft edge: start × (1 − k) + made × k, in place into `made`. RGBA. */
export function blendBack(start, made, soft) {
  for (let p = 0; p < soft.length; p++) {
    const k = soft[p];
    if (k >= 1) continue;
    for (let c = 0; c < 3; c++) made[4 * p + c] = Math.round(start[4 * p + c] * (1 - k) + made[4 * p + c] * k);
    made[4 * p + 3] = 255;
  }
  return made;
}
