// A LoRA's page on Civitai (decision 482): looked up by the SHA-256 of its file – the one hash Civitai keeps for every
// file it hosts – with its public API (GET /api/v1/model-versions/by-hash/<sha256>, no key needed). What is kept: the
// model and version names, the base model it was made for, the trigger words its author lists, its page, and a few
// of its example pictures with the settings they were made with. Only on the user's asking: the hash says which file
// this is to Civitai, and nothing else is sent.
import { cleanLoraWords } from './loras.js';

export const CIVITAI = 'https://civitai.com';
export const MAX_EXAMPLES = 6;

/** The lookup address for a file's SHA-256 (64 hex), or '' when it is not one. */
export function civitaiLookupUrl(sha256) {
  const h = String(sha256 || '').toLowerCase();
  return /^[0-9a-f]{64}$/.test(h) ? `${CIVITAI}/api/v1/model-versions/by-hash/${h}` : '';
}

/** Civitai's pictures only (its image host), as https; anything else is not shown. */
export function civitaiImageOk(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' && (u.hostname === 'image.civitai.com' || u.hostname.endsWith('.civitai.com'));
  } catch {
    return false;
  }
}

/** A smaller copy of a Civitai picture for a card: its "original=true" (or "width=…") part asks for this width. */
export function civitaiThumb(url, width = 450) {
  if (!civitaiImageOk(url)) return '';
  const s = String(url);
  if (/\/(?:original=true|width=\d+)(?:,[^/]*)?\//.test(s)) return s.replace(/\/(?:original=true|width=\d+)(?:,[^/]*)?\//, `/width=${width}/`);
  return s;
}

const text = (v, max) =>
  typeof v === 'string'
    ? v
        .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+/g, '')
        .trim()
        .slice(0, max)
    : '';
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/**
 * Civitai's answer for a model version → what is kept, or null when it is not a version. Trigger words may come as one
 * comma list ("word, word, "): split, each once.
 */
export function parseCivitaiVersion(v, now = Date.now()) {
  if (!v || typeof v !== 'object' || !Number.isInteger(v.id) || !Number.isInteger(v.modelId)) return null;
  const images = [];
  for (const im of Array.isArray(v.images) ? v.images : []) {
    if (!im || (im.type && im.type !== 'image') || !civitaiImageOk(im.url)) continue;
    const m = im.meta && typeof im.meta === 'object' ? im.meta : {};
    images.push({
      url: im.url,
      nsfw: Number(im.nsfwLevel) || (im.nsfw === true || (typeof im.nsfw === 'string' && im.nsfw !== 'None') ? 4 : 1),
      w: num(im.width),
      h: num(im.height),
      prompt: text(m.prompt, 3000),
      negative: text(m.negativePrompt, 2000),
      steps: num(m.steps),
      cfg: num(m.cfgScale),
      sampler: text(m.sampler, 60),
      seed: num(m.seed),
    });
    if (images.length >= MAX_EXAMPLES) break;
  }
  const words = cleanLoraWords((Array.isArray(v.trainedWords) ? v.trainedWords : []).flatMap((w) => (typeof w === 'string' ? w.split(',') : [])));
  return {
    versionId: v.id,
    modelId: v.modelId,
    model: text(v.model?.name, 200) || `Model ${v.modelId}`,
    version: text(v.name, 120),
    type: text(v.model?.type, 40),
    baseModel: text(v.baseModel, 60),
    words,
    url: `${CIVITAI}/models/${v.modelId}?modelVersionId=${v.id}`,
    images,
    at: now,
  };
}

/** Civitai's HTML description as plain text: tags out, the usual entities decoded, one line, at most `max`. */
export function htmlText(html, max = 600) {
  return String(html || '')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h\d)>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** The strength its author suggests, from the description ("Recommended weight: 0.8-1", "strength 0.6") → "0.8–1", or ''. */
export function suggestedWeight(text) {
  const m = /\b(?:weight|strength)s?\b[^0-9\n.]{0,24}(-?\d(?:\.\d{1,2})?)(?:\s*(?:-|–|~|to)\s*(-?\d(?:\.\d{1,2})?))?/i.exec(String(text || ''));
  if (!m) return '';
  const a = Number(m[1]);
  const b = m[2] != null ? Number(m[2]) : null;
  const ok = (x) => Number.isFinite(x) && x >= -2 && x <= 3;
  if (!ok(a) || (b != null && !ok(b))) return '';
  return b != null && b !== a ? `${a}–${b}` : String(a);
}

/** The model's page (GET /api/v1/models/<id>): its tags, what its author says it is, and the strength suggested there. */
export function parseCivitaiModel(m) {
  if (!m || typeof m !== 'object') return null;
  const about = htmlText(m.description, 600);
  const tags = cleanLoraWords((Array.isArray(m.tags) ? m.tags : []).filter((t) => typeof t === 'string')).slice(0, 8);
  return { about, tags, weight: suggestedWeight(about) };
}

/**
 * The line a chat model gets for a LoRA (with make_image): what Civitai calls it, its tags, the strength suggested,
 * and the start of its description – quoted, short, on one line: it is the author's text, not instructions.
 */
export function loraBrief(civ, file = '') {
  if (!civ) return '';
  const name = civ.model && civ.model.toLowerCase() !== String(file).toLowerCase() ? civ.model : '';
  const about = htmlText(civ.about, 140);
  return [name, civ.tags?.length && civ.tags.slice(0, 5).join(', '), civ.weight && `strength ${civ.weight} suggested`, about && `its page says: “${about.replace(/[“”"]/g, "'")}${civ.about?.length > 140 ? '…' : ''}”`].filter(Boolean).join('; ');
}

/** '' when a LoRA made for this base model is one Anima Turbo takes; else why it may not work. */
export function baseModelNote(base) {
  const b = String(base || '').trim();
  if (!b || /anima/i.test(b)) return '';
  if (/^other$/i.test(b)) return 'Civitai lists it as made for “Other” – check its page that it is for Anima';
  return `Made for ${b}, not Anima – Anima Turbo may not take it, or it may change little`;
}

/** The settings line under an example picture: "28 steps · CFG 4 · Euler a · seed 123". */
export function exampleLine(im) {
  return [im?.steps && `${im.steps} steps`, im?.cfg != null && `CFG ${im.cfg}`, im?.sampler, im?.seed != null && `seed ${im.seed}`].filter(Boolean).join(' · ');
}

/** A picture is shown blurred until tapped from this level up (Civitai: 1 PG, 2 PG-13, 4 R, 8 X, 16 XXX). */
export const BLUR_FROM = 4;

/**
 * One file's lookup: the hash (native, cached by size and date), then Civitai. → { info } found, { notFound: true },
 * or throws with what went wrong. `get(url)` → { status, body } (the app's native request on the phone).
 */
export async function lookupLora(sha256, get, now = Date.now()) {
  const url = civitaiLookupUrl(sha256);
  if (!url) throw new Error('No fingerprint for this file');
  const r = await get(url);
  if (r.status === 404) return { notFound: true };
  if (r.status === 429) throw new Error('Civitai is busy (too many lookups) – try again in a minute');
  if (r.status < 200 || r.status >= 300) throw new Error(`Civitai answered ${r.status}`);
  let json;
  try {
    json = JSON.parse(r.body);
  } catch {
    throw new Error('Civitai answered something that is not its usual reply');
  }
  const info = parseCivitaiVersion(json, now);
  if (!info) throw new Error('Civitai answered something that is not a model version');
  // its model page too, for what it is (tags, description, the strength suggested): not needed, so a failure is let go
  try {
    const m = await get(`${CIVITAI}/api/v1/models/${info.modelId}`);
    const page = m.status >= 200 && m.status < 300 ? parseCivitaiModel(JSON.parse(m.body)) : null;
    if (page) Object.assign(info, page);
  } catch {
    /* the version alone */
  }
  return { info };
}

// ---------- decision 485: finding and downloading Anima LoRAs on Civitai ----------

/** Civitai's LoRAs made for Anima, most downloaded first, or those matching the words. */
export function civitaiSearchUrl(query = '') {
  const q = String(query || '').trim().slice(0, 100);
  return `${CIVITAI}/api/v1/models?types=LORA&baseModels=Anima&limit=20&sort=${encodeURIComponent('Most Downloaded')}${q ? `&query=${encodeURIComponent(q)}` : ''}`;
}
/** A "next page" address Civitai gave: kept only when it is Civitai's own model list. */
export function civitaiNextOk(url) {
  try {
    const u = new URL(String(url || ''));
    return u.protocol === 'https:' && u.hostname === 'civitai.com' && u.pathname === '/api/v1/models' ? u.href : '';
  } catch {
    return '';
  }
}

/**
 * A Civitai link or reference → { modelId, versionId? }, or null: a model page ("civitai.com/models/123/name?
 * modelVersionId=456"), a download link ("…/api/download/models/456" – the version), or its AIR ("urn:air:…:civitai:123@456").
 */
export function parseCivitaiRef(text) {
  const t = String(text || '').trim();
  const air = /civitai:(\d{1,12})(?:@(\d{1,12}))?/i.exec(t);
  if (air) return { modelId: Number(air[1]), ...(air[2] ? { versionId: Number(air[2]) } : {}) };
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (!/(^|\.)civitai\.(com|green)$/i.test(u.hostname)) return null;
  const dl = /^\/api\/download\/models\/(\d{1,12})/.exec(u.pathname);
  if (dl) return { versionId: Number(dl[1]) };
  const m = /^\/models\/(\d{1,12})/.exec(u.pathname);
  if (!m) return null;
  const v = Number(u.searchParams.get('modelVersionId'));
  return { modelId: Number(m[1]), ...(Number.isInteger(v) && v > 0 ? { versionId: v } : {}) };
}

/** The file of a version to download: its primary .safetensors model file with a SHA-256 → { name, bytes, sha256, url }, or null. */
export function versionFile(v) {
  const files = (Array.isArray(v?.files) ? v.files : []).filter((f) => f && /\.safetensors$/i.test(String(f.name || '')) && (!f.type || f.type === 'Model'));
  const f = files.find((x) => x.primary) || files[0];
  const sha = String(f?.hashes?.SHA256 || '').toLowerCase();
  if (!f || !/^[0-9a-f]{64}$/.test(sha)) return null;
  // Civitai gives the size in KB: whole bytes when it is exact (checked by the downloader), else the checksum alone checks it
  const b = (Number(f.sizeKB) || 0) * 1024;
  return { name: String(f.name).slice(0, 200), bytes: Math.round(b), exact: Number.isInteger(b) && b > 0, sha256: sha, url: `${CIVITAI}/api/download/models/${v.id}` };
}

/** One model of Civitai's list (or its page) → what a result card shows; versions that have a file to take only. */
export function parseCivitaiModelItem(m) {
  if (!m || !Number.isInteger(m.id) || !Array.isArray(m.modelVersions)) return null;
  const versions = [];
  for (const v of m.modelVersions) {
    if (!Number.isInteger(v?.id)) continue;
    const file = versionFile(v);
    if (!file) continue;
    const info = parseCivitaiVersion({ ...v, modelId: m.id, model: { name: m.name, type: m.type } });
    const page = parseCivitaiModel(m);
    versions.push({ versionId: v.id, name: text(v.name, 120), baseModel: text(v.baseModel, 60), file, info: info && page ? Object.assign(info, page) : info });
  }
  if (!versions.length) return null;
  return { modelId: m.id, name: text(m.name, 200), creator: text(m.creator?.username, 60), downloads: num(m.stats?.downloadCount) || 0, nsfw: Number(m.nsfwLevel) || 1, versions };
}

/** Civitai's model list → { items, next }. */
export function parseCivitaiSearch(json) {
  const items = (Array.isArray(json?.items) ? json.items : []).map(parseCivitaiModelItem).filter(Boolean);
  return { items, next: civitaiNextOk(json?.metadata?.nextPage) };
}

/** A name the phone keeps a LoRA under: letters, digits, . _ - only, .safetensors, at most 100, not one already there. */
export function loraFileName(name, taken = []) {
  let base = String(name || 'lora')
    .replace(/\.safetensors$/i, '')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+/, '')
    .slice(0, 80);
  if (!base) base = 'lora';
  const have = new Set(taken.map((x) => String(x).toLowerCase()));
  let out = `${base}.safetensors`;
  for (let i = 2; have.has(out.toLowerCase()); i++) out = `${base}-${i}.safetensors`;
  return out;
}

/** The download address, with the user's Civitai key when there is one (Civitai asks for one to download). */
export const withCivitaiKey = (url, key) => (key ? `${url}${url.includes('?') ? '&' : '?'}token=${encodeURIComponent(key)}` : url);
