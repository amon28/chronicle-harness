// Pictures inside a character's texts (decision 430): a greeting, a description or creator's notes can show pictures
// from the phone. The persona maker writes them as markdown (or <img src>) pointing at a local file; on saving, each
// file is read once, kept in the app's picture store (art, key cardpic.<hash>) and the text then points at
// card-pic:<hash>, so the picture stays when the file is moved or deleted and goes with backups.

const HASH = '[0-9a-f]{16}';
export const cardPicKey = (hash) => `cardpic.${hash}`;
export const isCardPicKey = (key) => new RegExp(`^cardpic\\.${HASH}$`).test(String(key || ''));

// ![caption](target) – the target plain, or in <…> when it has spaces; an optional "title" after it
const MD_IMG = /!\[([^\]\n]{0,300})\]\(\s*(?:<([^>\n]{1,1000})>|([^)\s]{1,1000}))(?:\s+"[^"\n]*")?\s*\)/g;
const HTML_IMG_SRC = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])([^"'\n]{1,1000})\2/gi;

/** A picture target that is a file on the phone (or in the chat's files), not a web address, a drawn picture or one already kept. */
export function isLocalPic(target) {
  const t = String(target || '').trim();
  if (!t || t.startsWith('#')) return false;
  if (/^(https?|data|blob|card-pic|imagine|mailto|tel|javascript|ftp)\s*:/i.test(t)) return false;
  if (/^\/\//.test(t)) return false;
  return /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(t.replace(/[?#].*$/, '')) || t.startsWith('/') || t.startsWith('~/');
}

/** The local pictures a text points at: [{ path, caption }], each path once. */
export function localPicRefs(text) {
  const s = String(text || '');
  const out = new Map();
  for (const m of s.matchAll(MD_IMG)) {
    const path = (m[2] ?? m[3] ?? '').trim();
    if (isLocalPic(path) && !out.has(path)) out.set(path, { path, caption: m[1].trim() });
  }
  for (const m of s.matchAll(HTML_IMG_SRC)) {
    const path = m[3].trim();
    if (!isLocalPic(path) || out.has(path)) continue;
    const alt = /\balt\s*=\s*(["'])([^"'\n]*)\1/i.exec(m[0]);
    out.set(path, { path, caption: alt ? alt[2] : '' });
  }
  return [...out.values()];
}

/** The text with each local picture pointing at its kept copy (hashes: path → hash). */
export function pointAtKept(text, hashes) {
  const s = String(text || '');
  const kept = (p) => hashes.get(String(p || '').trim());
  return s
    .replace(MD_IMG, (all, cap, angled, plain) => (kept(angled ?? plain) ? `![${cap}](card-pic:${kept(angled ?? plain)})` : all))
    .replace(HTML_IMG_SRC, (all, head, q, src) => (kept(src) ? `${head}${q}card-pic:${kept(src)}${q}` : all));
}

/** The kept pictures a text shows (their hashes). */
export const cardPicHashes = (text) => [...new Set([...String(text || '').matchAll(new RegExp(`card-pic:(${HASH})`, 'g'))].map((m) => m[1]))];

/** For the model: a kept picture becomes a short note with its caption – the model cannot see it, and the
 * address means nothing to it. */
export function cardPicText(text) {
  const s = String(text || '');
  if (!s.includes('card-pic:')) return s;
  const note = (cap) => (String(cap || '').trim() ? `[picture: ${String(cap).trim()}]` : '[picture]');
  return s
    .replace(new RegExp(`!\\[([^\\]\\n]{0,300})\\]\\(\\s*card-pic:${HASH}\\s*\\)`, 'g'), (_, cap) => note(cap))
    .replace(new RegExp(`<img\\b(?:[^<>]|<(?!img\\b))*?card-pic:${HASH}[^>]*>`, 'gi'), (tag) => note(/\balt\s*=\s*(["'])([^"'\n]*)\1/i.exec(tag)?.[2]));
}

/** For showing (before sanitizing): an <img src="card-pic:…"> keeps its picture in data-card-pic, which the app
 * fills from the store – a card-pic: address itself would be removed as an unknown kind of link. */
export const cardPicHtml = (html) => (String(html || '').includes('card-pic:') ? String(html).replace(new RegExp(`(<img\\b[^>]*?)\\bsrc\\s*=\\s*(["'])card-pic:(${HASH})\\2`, 'gi'), '$1data-card-pic="$3"') : html);

/** A short content hash of a picture (its data URL): the same picture is kept once. */
export async function picHash(dataUrl) {
  const bytes = new TextEncoder().encode(String(dataUrl || ''));
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...d.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Reads the local pictures the texts point at (read(path) → data URL) and gives the texts pointing at the kept
 * copies, and the pictures to keep. A picture that cannot be read is an error that names it, so the persona maker
 * can fix the path – nothing is saved half.
 * texts: { field: string | string[] } → { texts (same shape), pics: [{ hash, url, path, caption }] }
 */
export async function keepTextPics(texts, read) {
  const refs = new Map();
  for (const v of Object.values(texts)) for (const t of [v].flat()) for (const r of localPicRefs(t)) if (!refs.has(r.path)) refs.set(r.path, r);
  if (!refs.size) return { texts, pics: [] };
  if (!read) throw new Error('Pictures from files cannot be used here.');
  const pics = [];
  const bad = [];
  const hashes = new Map();
  for (const r of refs.values()) {
    try {
      const url = await read(r.path);
      if (!/^data:image\//.test(String(url || ''))) throw new Error('not a picture');
      const hash = await picHash(url);
      hashes.set(r.path, hash);
      if (!pics.some((p) => p.hash === hash)) pics.push({ ...r, hash, url });
    } catch (e) {
      bad.push(`${r.path} (${String(e?.message || e).replace(/\.$/, '')})`);
    }
  }
  if (bad.length) throw new Error(`These pictures could not be read: ${bad.join('; ')}. Use a workspace path, /phone/<path> or a shell path to a picture file, or leave the picture out.`);
  const out = {};
  for (const [k, v] of Object.entries(texts)) out[k] = Array.isArray(v) ? v.map((t) => pointAtKept(t, hashes)) : typeof v === 'string' ? pointAtKept(v, hashes) : v;
  return { texts: out, pics };
}
