// A picture's settings as text, and tag suggestions for prompts (decision 320, image phase E1).
//  - The settings text is the one Stable Diffusion web UIs write and read ("parameters" in a PNG): the prompt, a
//    "Negative prompt:" line, then "Steps: 20, Sampler: DPM++ 2M, CFG scale: 7.5, Seed: 1, Size: 512x512, Model: …".
//    Copied, pasted, kept in the PNGs the history exports, and read back from such a PNG.
//  - Tag suggestions come from a tag list the user imports (a danbooru.csv as the web UI's tag-complete extension has
//    it: tag,category,count,"alias,alias"). Nothing is downloaded for it.
// What is read here comes from the clipboard, a picked file or a zip: it is only ever text or numbers to the app –
// clipped, checked, never run.

import { Unzlib } from 'fflate';
import { crc32 } from './zipread.js';
import { cleanLoraPicks } from './loras.js';
import { scheduleFromText, scheduleName } from './ondevice.js';

/** Our sampler ids and the names the web UIs write. */
const SAMPLER_TEXT = [
  ['dpm_karras', 'DPM++ 2M Karras'],
  ['dpm_sde', 'DPM++ SDE'],
  ['dpm', 'DPM++ 2M'],
  ['euler_a', 'Euler a'],
  ['euler', 'Euler'],
  ['lcm', 'LCM'],
  // decision 510: Anima Turbo's newer samplers (decision 362) – the settings text left them out, and its CFG with them
  ['er_sde', 'ER SDE'],
  ['res_multistep', 'Res Multistep'],
];
export const samplerText = (id) => SAMPLER_TEXT.find(([k]) => k === id)?.[1] || '';
/** A sampler name as a web UI writes it → our id ('' when we have none like it). */
export function samplerFromText(t) {
  const s = String(t || '').trim().toLowerCase();
  if (!s) return '';
  if (/^dpm\+\+ 2m.*karras/.test(s)) return 'dpm_karras';
  if (/^dpm\+\+ (2m )?sde/.test(s)) return 'dpm_sde';
  if (/^dpm\+\+ 2m/.test(s)) return 'dpm';
  if (/^euler[ _]a(ncestral)?$/.test(s)) return 'euler_a';
  if (s === 'euler') return 'euler';
  if (s === 'lcm') return 'lcm';
  if (/^er[ _-]?sde$/.test(s)) return 'er_sde';
  if (/^res[ _-]?multistep$/.test(s)) return 'res_multistep';
  return '';
}

const clip = (s, n) => String(s ?? '').slice(0, n);
const MAX_PROMPT = 8000;
const MAX_NEG = 4000;

/**
 * A picture's settings as text. p: { prompt, negative, steps, sampler, cfg, seed, width, height, model, modelId,
 * strength }. A DiT model (no sampler or CFG of ours) leaves those out.
 */
export function paramsText(p = {}) {
  const lines = [clip(p.prompt, MAX_PROMPT).trim()];
  if (p.negative) lines.push(`Negative prompt: ${clip(p.negative, MAX_NEG).trim().replace(/\n/g, ' ')}`);
  const kv = [];
  if (p.steps) kv.push(`Steps: ${p.steps}`);
  const sm = samplerText(p.sampler);
  if (sm) kv.push(`Sampler: ${sm}`);
  // decision 541: the schedule, as Forge writes it ("Schedule type: Karras")
  if (p.schedule && scheduleName(p.schedule)) kv.push(`Schedule type: ${scheduleName(p.schedule)}`);
  if (p.cfg != null && p.cfg !== '' && (sm || p.sampler)) kv.push(`CFG scale: ${p.cfg}`);
  // decision 510: Anima Turbo's CFG on part of the steps, and its LoRAs (file:strength; …) – kept in the history, they
  // were not in the copied text or the exported PNG
  if (p.cfgPart != null && p.cfgPart !== '' && Number(p.cfgPart) < 1) kv.push(`CFG part: ${p.cfgPart}`);
  if (p.seed != null && p.seed !== '') kv.push(`Seed: ${p.seed}`);
  if (p.width && p.height) kv.push(`Size: ${p.width}x${p.height}`);
  if (p.strength != null && p.strength !== '') kv.push(`Denoising strength: ${p.strength}`);
  const q = (v) => (/[,:"]/.test(v) ? JSON.stringify(v) : v);
  if (p.model) kv.push(`Model: ${q(clip(p.model, 120))}`);
  if (p.modelId) kv.push(`Model id: ${q(clip(p.modelId, 120))}`);
  const ls = cleanLoraPicks(p.loras);
  if (ls.length) kv.push(`LoRAs: ${JSON.stringify(ls.map((l) => `${l.file}:${l.strength}`).join('; '))}`);
  if (kv.length) lines.push(kv.join(', '));
  return lines.join('\n');
}

/**
 * "Steps: 20, Sampler: Euler a, Model: "a, b"" → [['Steps','20'], …]: split at the commas outside quotes, by hand (a
 * regex over a long line from a picture someone else made took time growing with its square).
 */
function keyValues(line) {
  const out = [];
  const parts = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      cur += c;
      if (c === '\\' && i + 1 < line.length) cur += line[++i];
      else if (c === '"') q = false;
    } else if (c === '"') {
      q = true;
      cur += c;
    } else if (c === ',') {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  for (const part of parts) {
    const at = part.indexOf(':');
    if (at <= 0) continue;
    const k = part.slice(0, at).trim();
    if (!/^[\w .()+-]{1,40}$/.test(k)) continue;
    let v = part.slice(at + 1).trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      try {
        v = JSON.parse(v);
      } catch {
        v = v.slice(1, -1);
      }
    }
    out.push([k, String(v)]);
  }
  return out;
}
const MAX_KV_LINE = 4000;
const isSettingsLine = (l) => l.length <= MAX_KV_LINE && /(^|,\s*)Steps:\s*\d+/.test(l) && keyValues(l).length >= 2;

/**
 * Settings text → { prompt, negative, steps, sampler, cfg, seed, width, height, model, modelId, strength } – only what
 * it says and what makes sense (a number out of range is left out). Null when it is not settings text at all.
 */
export function parseParams(text) {
  const t = String(text || '').replace(/\r\n?/g, '\n').slice(0, 20000).trim();
  if (!t) return null;
  const lines = t.split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  const hasKv = last >= 0 && isSettingsLine(lines[last]);
  const body = hasKv ? lines.slice(0, last) : lines;
  const ni = body.findIndex((l) => /^Negative prompt:/i.test(l));
  const prompt = (ni < 0 ? body : body.slice(0, ni)).join('\n').trim();
  const negative = ni < 0 ? '' : body.slice(ni).join('\n').replace(/^Negative prompt:\s*/i, '').trim();
  const out = { prompt: clip(prompt, MAX_PROMPT), negative: clip(negative, MAX_NEG) };
  if (hasKv) {
    const num = (v, lo, hi) => {
      const n = Number(v);
      return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
    };
    for (const [k, v] of keyValues(lines[last])) {
      const key = k.toLowerCase();
      if (key === 'steps') out.steps = num(v, 1, 150) && Math.round(Number(v));
      else if (key === 'sampler') out.sampler = samplerFromText(v) || undefined;
      // decision 541: Forge's "Schedule type" (A1111 put Karras in the sampler's name: DPM++ 2M Karras is our dpm_karras)
      else if (key === 'schedule type' || key === 'scheduler') out.schedule = scheduleFromText(v) || undefined;
      else if (key === 'cfg scale') out.cfg = num(v, 0, 30);
      else if (key === 'seed') out.seed = num(v, 0, 2 ** 32) !== undefined ? Math.floor(Number(v)) : undefined;
      else if (key === 'size') {
        const m = /^(\d{2,5})\s*x\s*(\d{2,5})$/i.exec(v);
        if (m && num(m[1], 64, 8192) && num(m[2], 64, 8192)) Object.assign(out, { width: Number(m[1]), height: Number(m[2]) });
      } else if (key === 'denoising strength') out.strength = num(v, 0, 1);
      else if (key === 'model') out.model = clip(v, 120);
      else if (key === 'model id') out.modelId = clip(v, 120);
      else if (key === 'cfg part') out.cfgPart = num(v, 0.25, 1);
      else if (key === 'loras') {
        const picks = String(v)
          .split(';')
          .map((x) => /^\s*(.+?):\s*(-?\d+(?:\.\d+)?)\s*$/.exec(x))
          .filter(Boolean)
          .map((m) => ({ file: m[1].trim(), strength: Number(m[2]) }));
        const ls = cleanLoraPicks(picks);
        if (ls.length) out.loras = ls;
      }
    }
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  }
  // a plain line of text with no settings is a prompt only when it is asked as one; here it is not settings text
  if (!hasKv && ni < 0) return null;
  return out;
}

// ---- PNG text chunks ----

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const isPng = (b) => !!b && b.length > 33 && PNG_SIG.every((x, i) => b[i] === x);
export const isJpeg = (b) => !!b && b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

/** The PNG with a text chunk (key → text) right after its header: tEXt when the text is Latin-1, else iTXt (UTF-8). */
export function pngWithText(png, key, text) {
  if (!isPng(png)) return png;
  const latin = /^[\x20-\x7e\n\xa0-\xff]*$/.test(text);
  const enc = new TextEncoder();
  const k = enc.encode(key);
  const body = latin ? Uint8Array.from(text, (c) => c.charCodeAt(0)) : enc.encode(text);
  // tEXt: key 0 text · iTXt: key 0 flag(0) method(0) lang 0 translated 0 text
  const head = latin ? [...k, 0] : [...k, 0, 0, 0, 0, 0];
  const data = new Uint8Array(head.length + body.length);
  data.set(head);
  data.set(body, head.length);
  const chunk = new Uint8Array(12 + data.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, data.length);
  chunk.set(enc.encode(latin ? 'tEXt' : 'iTXt'), 4);
  chunk.set(data, 8);
  dv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  const ihdrEnd = 8 + 12 + u32(png, 8); // signature, then IHDR (length + type + data + crc)
  // the same key written before (a picture from a web UI, imported and exported again) goes: one text per key
  const keep = [png.subarray(0, ihdrEnd), chunk];
  let i = ihdrEnd;
  while (i + 12 <= png.length) {
    const len = u32(png, i);
    const e = i + 12 + len;
    if (e > png.length) {
      keep.push(png.subarray(i));
      break;
    }
    const type = String.fromCharCode(png[i + 4], png[i + 5], png[i + 6], png[i + 7]);
    const sameKey = /^(tEXt|zTXt|iTXt)$/.test(type) && len > k.length && png[i + 8 + k.length] === 0 && k.every((x, j) => png[i + 8 + j] === x);
    if (!sameKey) keep.push(png.subarray(i, e));
    i = e;
  }
  const out = new Uint8Array(keep.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of keep) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

/**
 * Compressed text, inflated a little at a time and given up past `cap` bytes: a small chunk in a picture from elsewhere
 * can unpack to a gigabyte.
 */
function inflateCapped(data, cap = 65536) {
  const parts = [];
  let total = 0;
  let over = false;
  const u = new Unzlib((chunk) => {
    total += chunk.length;
    if (total > cap) over = true;
    else parts.push(chunk);
  });
  for (let i = 0; i < data.length && !over; i += 1024) u.push(data.subarray(i, Math.min(data.length, i + 1024)), i + 1024 >= data.length);
  if (over) throw new Error('text too long');
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

/** A PNG's text chunks (tEXt, zTXt, iTXt) → { key: text }; at most 64 KB of text each, before the picture data ends. */
export function pngText(png) {
  const out = {};
  if (!isPng(png)) return out;
  const dec = new TextDecoder();
  const l1 = new TextDecoder('latin1');
  const latin = (b) => l1.decode(b.subarray(0, 65536));
  let i = 8;
  while (i + 12 <= png.length) {
    const len = u32(png, i);
    const type = String.fromCharCode(png[i + 4], png[i + 5], png[i + 6], png[i + 7]);
    const s = i + 8;
    const e = s + len;
    if (e + 4 > png.length || type === 'IEND') break;
    const d = png.subarray(s, e);
    const z = d.indexOf(0);
    if (z > 0 && z < 80) {
      const key = latin(d.subarray(0, z));
      try {
        if (type === 'tEXt') out[key] = latin(d.subarray(z + 1)).slice(0, 65536);
        // compressed text only for the settings (the one key read): any other could be large for nothing
        else if (type === 'zTXt' && key === 'parameters' && d[z + 1] === 0) out[key] = latin(inflateCapped(d.subarray(z + 2)));
        else if (type === 'iTXt') {
          const flag = d[z + 1];
          let p = z + 3;
          p = d.indexOf(0, p) + 1; // language
          p = p && d.indexOf(0, p) + 1; // translated keyword
          if (p > 0) {
            const raw = d.subarray(p);
            if (!flag) out[key] = dec.decode(raw.subarray(0, 65536 * 4)).slice(0, 65536);
            else if (key === 'parameters') out[key] = dec.decode(inflateCapped(raw)).slice(0, 65536);
          }
        }
      } catch {
        /* a broken chunk is left out */
      }
    }
    i = e + 4;
  }
  return out;
}

// ---- tag suggestions ----

export const MAX_TAGS = 400000;
export const MAX_TAG_FILE = 40 * 1024 * 1024;

/** One CSV line → its fields ("quoted, with commas" and "" inside quotes). */
function csvFields(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

/**
 * A tag list → [{ tag, cat, count, aliases }], most used first. Takes the tag-complete extension's CSV
 * (tag,category,count,"aliases"), a tag,count list, or one tag a line. A header line, blank lines and anything that is
 * not a tag are skipped.
 */
export function parseTagList(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    if (out.length >= MAX_TAGS) break;
    const line = raw.trim();
    if (!line || line.length > 4000) continue;
    const f = csvFields(line);
    const tag = f[0].trim().toLowerCase().replace(/ /g, '_');
    if (!tag || tag.length > 120 || /^(tag|name)$/.test(tag) || seen.has(tag)) continue;
    let cat = 0;
    let count = 0;
    let aliases = '';
    if (f.length >= 3 && /^\d{1,2}$/.test(f[1].trim())) {
      cat = Number(f[1]);
      count = Number(f[2]) || 0;
      aliases = f[3] || '';
    } else if (f.length >= 2 && /^\d+$/.test(f[1].trim())) count = Number(f[1]);
    seen.add(tag);
    out.push({ tag, cat, count, aliases: aliases ? aliases.split(',').map((a) => a.trim().toLowerCase().replace(/ /g, '_')).filter((a) => a && a.length <= 120).slice(0, 20) : [] });
  }
  return out.sort((a, b) => b.count - a.count);
}

/**
 * The word being typed in a prompt at the caret: from after the last comma or line break (and any opening bracket or
 * space) to the caret. → { start, end, word } – word '' when there is nothing to complete.
 */
export function wordAt(text, caret) {
  const s = String(text || '');
  const at = Math.max(0, Math.min(s.length, caret ?? s.length));
  let start = at;
  while (start > 0 && !/[,\n|]/.test(s[start - 1])) start--;
  while (start < at && /[\s([{]/.test(s[start])) start++;
  // a weight being typed ("cat:1.2") is not a tag
  const word = s.slice(start, at);
  return { start, end: at, word: /:\s*[\d.]*$/.test(word) ? '' : word };
}

/** The tags that start with what is typed (or have an alias that does), most used first. → [{ tag, cat, count, alias }] */
export function matchTags(list, typed, n = 8) {
  const w = String(typed || '').trim().toLowerCase().replace(/\\/g, '').replace(/ /g, '_');
  if (w.length < 2 || !list?.length) return [];
  const out = [];
  for (const t of list) {
    if (t.tag.startsWith(w)) out.push({ ...t, alias: '' });
    else {
      const a = t.aliases.find((x) => x.startsWith(w));
      if (a) out.push({ ...t, alias: a });
    }
    if (out.length >= n) break;
  }
  return out;
}

/** A tag as a prompt has it: spaces for underscores (short emoticon tags like ^_^ kept), brackets escaped. */
export function tagForPrompt(tag) {
  const t = String(tag);
  const spaced = t.length > 3 ? t.replace(/_/g, ' ') : t;
  return spaced.replace(/([()[\]])/g, '\\$1');
}

/** The prompt with the typed word replaced by the tag and ", " after it. → { text, caret } */
export function insertTag(text, at, tag) {
  const s = String(text || '');
  const t = tagForPrompt(tag);
  // the rest of the tag after the caret goes, up to a comma, a bracket or a weight (the caret was inside it)
  const tail = /^[^()[\]{}:,\n]*/.exec(s.slice(at.end))[0];
  const after = s.slice(at.end + tail.length);
  if (/^[)\]}:]/.test(after)) {
    // "(lon|:1.2)" → "(long hair:1.2)": inside a group, no comma is added
    return { text: s.slice(0, at.start) + t + after, caret: at.start + t.length };
  }
  const rest = after.replace(/^\s*,\s?/, '');
  const ins = `${t}, `;
  return { text: s.slice(0, at.start) + ins + rest, caret: at.start + ins.length };
}

/** A PNG's or JPEG's width and height from its header, before it is decoded (a picture from elsewhere may claim a huge one). */
export function pictureSize(b) {
  if (isPng(b)) return { width: u32(b, 16), height: u32(b, 20) };
  if (!isJpeg(b)) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    // start of frame (not DHT 0xc4, JPG 0xc8, DAC 0xcc)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: (b[i + 7] << 8) | b[i + 8], height: (b[i + 5] << 8) | b[i + 6] };
    i += 2 + len;
  }
  return null;
}

/** What a picture was made with, as kept (only these fields, each checked: imported records are not trusted). */
export function cleanParams(p = {}) {
  const s = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const n = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);
  const out = { prompt: s(p.prompt, 8000), negative: s(p.negative, 4000), steps: n(p.steps, 1, 150), sampler: s(p.sampler, 20), cfg: n(p.cfg, 0, 30), seed: n(p.seed, 0, 2 ** 32), width: n(p.width, 16, 16384), height: n(p.height, 16, 16384), model: s(p.model, 120), modelId: s(p.modelId, 120), strength: n(p.strength, 0, 1), cfgPart: n(p.cfgPart, 0.25, 1), schedule: scheduleName(p.schedule) ? p.schedule : undefined };
  // decision 369: the LoRAs an Anima Turbo picture was made with (files kept on the phone, and their strengths); an
  // empty list is kept – made with none, so "Use these settings" takes the picks off – while no list is a picture from before
  if (Array.isArray(p.loras)) out.loras = cleanLoraPicks(p.loras);
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === '') delete out[k];
  if (!out.prompt) out.prompt = '';
  return out;
}
