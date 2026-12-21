// How a picture was drawn, from the settings drawing apps save inside it (decision 431). A character's reference picture
// often carries them: the prompt (with its style words), the model, the LoRAs, the seed. Read from:
// - PNG text: "parameters" (A1111, Forge, SD.Next, Chronicle's own pictures; Fooocus as JSON), "prompt" (ComfyUI's
//   graph), "Comment" (NovelAI), "invokeai_metadata" (InvokeAI);
// - JPEG and WebP: the EXIF user comment (A1111 and Civitai write the same "parameters" text there).
// Pure: bytes in, plain settings out. Untrusted input: every read is bounded and a broken part is skipped.
import { isJpeg, isPng, parseParams, pngText, samplerText } from './imageparams.js';
import { scheduleName } from './ondevice.js';

const MAX = 8000;
const str = (v, n = MAX) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
const json = (t) => {
  try {
    const v = JSON.parse(String(t || '').slice(0, 2_000_000));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
};

/** <lora:name:0.8> (and <lyco:…>) in an A1111 prompt → [{ name, weight }]; the prompt without them. */
export function promptLoras(prompt) {
  const loras = [];
  const rest = String(prompt || '').replace(/<(?:lora|lyco):([^:>]{1,200})(?::([-\d.]+))?(?::[^>]*)?>/gi, (_, name, w) => {
    if (loras.length < 8 && !loras.some((l) => l.name === name.trim())) loras.push({ name: name.trim(), weight: num(w) ?? 1 });
    return '';
  });
  return { loras, prompt: rest.replace(/[ \t]+,/g, ',').replace(/,(\s*,)+/g, ',').replace(/^[\s,]+|[\s,]+$/g, '').replace(/[ \t]{2,}/g, ' ') };
}

const fromA1111 = (text) => {
  const p = parseParams(text);
  if (!p) return null;
  const { loras, prompt } = promptLoras(p.prompt);
  return { source: 'A1111/Forge', prompt, negative: p.negative, model: p.model, loras, seed: p.seed, steps: p.steps, sampler: samplerText(p.sampler) || undefined, schedule: scheduleName(p.schedule) || undefined, cfg: p.cfg, width: p.width, height: p.height };
};

const fromFooocus = (j) => ({
  source: 'Fooocus',
  prompt: str(j.prompt) || str(j.full_prompt?.join?.(', ')),
  negative: str(j.negative_prompt, 4000),
  model: str(j.base_model || j.base_model_name, 200),
  loras: (Array.isArray(j.loras) ? j.loras : []).map((l) => (Array.isArray(l) ? { name: str(l[0], 200), weight: num(l[1]) ?? 1 } : null)).filter((l) => l?.name && l.name !== 'None'),
  seed: num(j.seed),
  steps: num(j.steps),
  sampler: str(j.sampler, 40) || undefined,
  cfg: num(j.guidance_scale),
});

/** ComfyUI's graph ("prompt": { id: { class_type, inputs } }): the sampler's positive and negative text, the model, LoRAs. */
export function fromComfy(g) {
  if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
  const nodes = Object.entries(g).filter(([, n]) => n && typeof n === 'object' && typeof n.class_type === 'string').slice(0, 2000);
  if (!nodes.length) return null;
  const byId = new Map(nodes);
  const link = (v) => (Array.isArray(v) && v.length === 2 ? byId.get(String(v[0])) : null);
  // the text a node gives: its own, or the text node it takes it from
  const textOf = (n, d = 0) => {
    if (!n || d > 6) return '';
    const i = n.inputs || {};
    for (const k of ['text', 'text_g', 'string', 'value', 'prompt', 'positive', 'wildcard_text', 'populated_text']) {
      const v = i[k];
      if (typeof v === 'string' && v.trim()) return v;
      const from = link(v);
      if (from && from !== n) {
        const t = textOf(from, d + 1);
        if (t) return t;
      }
    }
    // conditioning passed on (combined, set to an area…): the first text it comes from
    for (const v of Object.values(i)) {
      const from = link(v);
      if (from && /Conditioning|CLIPTextEncode|Text|String|Prompt/i.test(from.class_type)) {
        const t = textOf(from, d + 1);
        if (t) return t;
      }
    }
    return '';
  };
  const sampler = nodes.map(([, n]) => n).find((n) => /KSampler|SamplerCustom/i.test(n.class_type) && (n.inputs?.positive || n.inputs?.guider));
  const si = sampler?.inputs || {};
  let prompt = textOf(link(si.positive));
  const negative = textOf(link(si.negative));
  if (!prompt) prompt = nodes.map(([, n]) => n).filter((n) => /CLIPTextEncode/i.test(n.class_type)).map((n) => textOf(n)).find(Boolean) || '';
  const pick = (rx, keys) => {
    for (const [, n] of nodes) if (rx.test(n.class_type)) for (const k of keys) if (typeof n.inputs?.[k] === 'string') return n.inputs[k];
    return '';
  };
  const loras = [];
  for (const [, n] of nodes) {
    const i = n.inputs || {};
    if (/Lora/i.test(n.class_type) && typeof i.lora_name === 'string' && loras.length < 8) loras.push({ name: i.lora_name.slice(0, 200), weight: num(i.strength_model) ?? num(i.strength) ?? 1 });
  }
  const size = nodes.map(([, n]) => n).find((n) => /EmptyLatent|EmptySD3Latent|EmptyHunyuanLatent/i.test(n.class_type))?.inputs || {};
  const got = { source: 'ComfyUI', prompt: str(prompt), negative: str(negative, 4000), model: str(pick(/Checkpoint|UNETLoader|UnetLoader|DiffusionModel/i, ['ckpt_name', 'unet_name', 'model_name']), 200), loras, seed: num(si.seed) ?? num(si.noise_seed), steps: num(si.steps), sampler: str(si.sampler_name, 40) || undefined, schedule: str(si.scheduler, 40) || undefined, cfg: num(si.cfg), width: num(size.width), height: num(size.height) };
  return got.prompt || got.model || loras.length ? got : null;
}

const fromNovelAI = (j, desc) => ({
  source: 'NovelAI',
  prompt: str(j.prompt) || str(j.v4_prompt?.caption?.base_caption) || str(desc),
  negative: str(j.uc, 4000) || str(j.v4_negative_prompt?.caption?.base_caption, 4000),
  model: '',
  loras: [],
  seed: num(j.seed),
  steps: num(j.steps),
  sampler: str(j.sampler, 40) || undefined,
  cfg: num(j.scale),
  width: num(j.width),
  height: num(j.height),
});

const fromInvoke = (j) => ({
  source: 'InvokeAI',
  prompt: str(j.positive_prompt),
  negative: str(j.negative_prompt, 4000),
  model: str(j.model?.name || j.model?.model_name || (typeof j.model === 'string' ? j.model : ''), 200),
  loras: (Array.isArray(j.loras) ? j.loras : []).map((l) => ({ name: str(l?.model?.name || l?.lora?.model_name || l?.model?.model_name, 200), weight: num(l?.weight) ?? 1 })).filter((l) => l.name).slice(0, 8),
  seed: num(j.seed),
  steps: num(j.steps),
  sampler: str(j.scheduler, 40) || undefined,
  cfg: num(j.cfg_scale),
  width: num(j.width),
  height: num(j.height),
});

// ---- EXIF (JPEG APP1, WebP "EXIF" chunk) ----

/** The user comment (or image description) of a TIFF/EXIF block. */
export function exifComment(t) {
  if (!t || t.length < 8) return '';
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return '';
  const r16 = (i) => (i + 2 <= t.length ? (le ? t[i] | (t[i + 1] << 8) : (t[i] << 8) | t[i + 1]) : 0);
  const r32 = (i) => (i + 4 <= t.length ? (le ? (t[i] | (t[i + 1] << 8) | (t[i + 2] << 16) | (t[i + 3] << 24)) >>> 0 : ((t[i] << 24) | (t[i + 1] << 16) | (t[i + 2] << 8) | t[i + 3]) >>> 0) : 0);
  const entries = (off) => {
    const out = new Map();
    const n = Math.min(r16(off), 500);
    for (let k = 0; k < n; k++) {
      const e = off + 2 + k * 12;
      if (e + 12 > t.length) break;
      out.set(r16(e), { type: r16(e + 2), count: r32(e + 4), at: e + 8 });
    }
    return out;
  };
  const bytesOf = (x) => {
    if (!x) return null;
    const size = x.type === 7 || x.type === 1 || x.type === 2 ? x.count : 0;
    if (!size || size > 1_000_000) return null;
    const off = size <= 4 ? x.at : r32(x.at);
    return off + size <= t.length ? t.subarray(off, off + size) : null;
  };
  const ifd0 = entries(r32(4));
  const exif = ifd0.has(0x8769) ? entries(r32(ifd0.get(0x8769).at)) : new Map();
  const uc = bytesOf(exif.get(0x9286));
  if (uc && uc.length > 8) {
    const head = String.fromCharCode(...uc.subarray(0, 8)).replace(/\0+$/, '');
    const body = uc.subarray(8);
    let text;
    if (head === 'UNICODE') {
      // A1111 (piexif) writes UTF-16 big-endian; some tools little-endian
      const be = body.length > 1 && body[0] === 0 && body[1] !== 0;
      text = new TextDecoder(be ? 'utf-16be' : 'utf-16le').decode(body);
    } else text = new TextDecoder(head === 'ASCII' ? 'latin1' : 'utf-8').decode(head === 'ASCII' || !head ? body : uc);
    text = text.replace(/\0+$/, '').trim();
    if (text) return text.slice(0, 65536);
  }
  const desc = bytesOf(ifd0.get(0x010e));
  return desc ? new TextDecoder('utf-8').decode(desc).replace(/\0+$/, '').trim().slice(0, 65536) : '';
}

function jpegExif(b) {
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1];
    if (m === 0xda || m === 0xd9) break; // the picture itself starts: no more settings
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) break;
    if (m === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) return b.subarray(i + 10, i + 2 + len);
    i += 2 + len;
  }
  return null;
}
const isWebp = (b) => b && b.length > 16 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';
function webpExif(b) {
  let i = 12;
  while (i + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(i, i + 4));
    const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
    if (id === 'EXIF') {
      const d = b.subarray(i + 8, Math.min(b.length, i + 8 + len));
      return d[0] === 0x45 && d[1] === 0x78 ? d.subarray(6) : d; // some write "Exif\0\0" first
    }
    i += 8 + len + (len & 1);
  }
  return null;
}

const tidy = (s) => {
  if (!s) return null;
  const out = {};
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== '' && !(Array.isArray(v) && !v.length && k !== 'loras')) out[k] = v;
  out.loras ||= [];
  return out.prompt || out.model || out.loras.length ? out : null;
};

/**
 * The settings a picture was made with: { source, prompt, negative?, model?, loras: [{ name, weight }], seed?, steps?,
 * sampler?, cfg?, width?, height? }, or null when it carries none (a screenshot, a picture re-saved by an app or a site).
 */
export function pictureSettings(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (isPng(b)) {
    const t = pngText(b);
    const params = t.parameters;
    if (params) {
      const j = params.trim().startsWith('{') ? json(params) : null;
      const r = j ? tidy(fromFooocus(j)) : tidy(fromA1111(params));
      if (r) return r;
    }
    if (t.prompt) {
      const r = tidy(fromComfy(json(t.prompt)));
      if (r) return r;
    }
    const nai = t.Comment ? json(t.Comment) : null;
    if (nai && (/NovelAI/i.test(t.Software || '') || nai.uc != null || nai.scale != null)) {
      const r = tidy(fromNovelAI(nai, t.Description));
      if (r) return r;
    }
    if (t.invokeai_metadata) {
      const r = tidy(fromInvoke(json(t.invokeai_metadata) || {}));
      if (r) return r;
    }
    return null;
  }
  const exif = isJpeg(b) ? jpegExif(b) : isWebp(b) ? webpExif(b) : null;
  const text = exif ? exifComment(exif) : '';
  if (!text) return null;
  if (text.startsWith('{')) {
    const j = json(text);
    return j ? tidy(j.positive_prompt != null ? fromInvoke(j) : fromFooocus(j)) : null;
  }
  return tidy(fromA1111(text));
}

/** Two names for the same model or LoRA file? ("animagineXL_v31.safetensors" and "Animagine XL v3.1") */
const key = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/\.(safetensors|ckpt|pt|bin|gguf)$/, '')
    .split(/[\\/]/)
    .pop()
    .replace(/[^a-z0-9]/g, '');
export const sameName = (a, b) => {
  const x = key(a);
  const y = key(b);
  return !!x && !!y && (x === y || (Math.min(x.length, y.length) >= 6 && (x.includes(y) || y.includes(x))));
};
