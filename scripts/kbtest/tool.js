// The app's own browser tool on the emulator's small page (decision 772): what the assistant calls, down to the real touch.
import { runBrowser } from '../../src/browsercontrol.js';

const ctx = {
  convId: 'kb', browserId: 'kb', vision: true,
  tiles: async ({ bytes }) => [URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))],
};
/** → { ok, text, pic? }: pic: the picture's size, and its colours at the points asked for (in CSS px of the page's window) */
globalThis.tool = async (args, points = []) => {
  const r = await runBrowser(args, ctx).catch((e) => ({ ok: false, result: String(e?.message || e) }));
  const out = { ok: r.ok, text: String(r.result ?? '') };
  if (r.images?.[0]) {
    const img = await createImageBitmap(await (await fetch(r.images[0].url)).blob());
    const c = document.createElement('canvas');
    Object.assign(c, { width: img.width, height: img.height });
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const k = img.width / (args.across || 390);
    out.pic = { w: img.width, h: img.height, k, at: points.map(([x, y]) => (y * k < img.height ? [...g.getImageData(x * k, y * k, 1, 1).data].slice(0, 3) : null)) };
  }
  return out;
};
