// Another phone's image engine over the Wi-Fi (decision 322): what the lending phone accepts, and how the using
// phone keeps its pairing. The network part is LanEnginePlugin.java; the screens are app/lanengine-ui.js.
import { lanIp, sameNet } from './lan.js';

export const LAN_PORT = 47830;
const SHAPES = ['square', 'portrait', 'landscape', 'custom'];
const SAMPLER_RE = /^[a-z_]{1,20}$/;

/** "ABCDEFGHJK" → "ABCD-EFGH-JK", for reading aloud; and back, whatever was typed. */
export const showCode = (c) => String(c || '').replace(/(.{4})(?=.)/g, '$1-');
export const typedCode = (t) =>
  String(t || '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '');

const num = (v, lo, hi) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
};

/**
 * A request from another phone, as the lending phone takes it: only what makeImage needs for a picture from words
 * (no start picture, no reference pictures, nothing kept in a chat), with every value checked; a model it offers.
 * → { ok: true, ask } or { ok: false, why }
 */
export function cleanLanRequest(req, offered = []) {
  if (!req || typeof req !== 'object') return { ok: false, why: 'not a request' };
  const prompt = typeof req.prompt === 'string' ? req.prompt.trim() : '';
  if (!prompt) return { ok: false, why: 'no prompt' };
  if (prompt.length > 4000) return { ok: false, why: 'the prompt is too long' };
  const negative = typeof req.negative === 'string' ? req.negative : '';
  if (negative.length > 4000) return { ok: false, why: 'what to leave out is too long' };
  const modelId = String(req.modelId || '');
  if (!offered.includes(modelId)) return { ok: false, why: 'that model is not offered by this phone' };
  const ask = { prompt, negative: negative.trim(), modelId };
  const steps = num(req.steps, 1, 50);
  if (steps != null) ask.steps = Math.round(steps);
  const cfg = num(req.cfg, 1, 20);
  if (cfg != null) ask.cfg = cfg;
  if (typeof req.sampler === 'string' && SAMPLER_RE.test(req.sampler)) ask.sampler = req.sampler;
  const seed = num(req.seed, 0, 2147483647);
  if (seed != null && Number.isInteger(seed)) ask.seed = seed;
  if (SHAPES.includes(req.shape)) ask.shape = req.shape;
  const size = num(req.size, 128, 2048);
  if (size != null) ask.size = Math.round(size);
  if (ask.shape === 'custom') {
    const w = num(req.width, 128, 2048);
    const h = num(req.height, 128, 2048);
    if (w == null || h == null) delete ask.shape;
    else Object.assign(ask, { width: Math.round(w), height: Math.round(h) });
  }
  return { ok: true, ask };
}

/** What the lending phone offers: its image models from the list (not your own ones – the other phone has no entry for them). */
export const offerOf = (models) => models.map((m) => ({ id: m.id, name: m.name }));

/** The other phone the user paired with (od().lanUse), if it can be used on the network the phone is on now. */
export function lanUseNow(use, now) {
  if (!use?.host || !lanIp(use.host)) return { ok: false, why: 'none' };
  if (!sameNet(use.net, now)) return { ok: false, why: 'other-network' };
  return { ok: true };
}
