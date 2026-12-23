// Pictures made in chats, kept apart from the chats (decision 486). A picture drawn in a reply (roleplay pictures,
// make_image, the picture of a message, show_image) was a data URL inside its message: a chat of ~300 of them held
// ~150 MB of text in the page's memory – the WebView's process, which Android ends first in the background, so a reply
// running while you used another app was cut off – and every save copied it all again. Now the picture is a Blob in
// the database ("pic:<id>", store.js) and the message holds "ocmpic:<id>": a few bytes. A picture is read when it is
// shown (an object URL), and as a data URL only where one is needed (the viewer, an export).
import { pics } from './store.js';
import { picIdOk } from './dbnames.js';

export const PIC_REF = 'ocmpic:';
export const isPicRef = (u) => typeof u === 'string' && u.startsWith(PIC_REF);
const DATA = /^data:(image\/(?:png|jpeg|webp|gif));base64,/;
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const TYPE = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
/** Smaller than this, a picture stays in its message (an icon costs nothing). */
export const MIN_SIZE = 4096;
/** A picture's id: its fingerprint (the same picture twice is kept once – a forked chat's too) and its kind. */
export { picIdOk };
export const picType = (id) => TYPE[String(id).split('.').pop()] || 'application/octet-stream';
const idOf = (ref) => (isPicRef(ref) ? ref.slice(PIC_REF.length) : '');

function b64Bytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function fingerprint(bytes) {
  try {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...d.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
}

const storedNow = new Set(); // ids kept this run: never swept while their chat may not be saved yet
/** A data URL → its reference, the picture kept in the database. Anything else (a ref, a small one, a URL) as it is. */
export async function storePic(url) {
  const m = typeof url === 'string' ? DATA.exec(url) : null;
  if (!m || url.length < MIN_SIZE) return url;
  const bytes = b64Bytes(url.slice(m[0].length));
  const id = `${await fingerprint(bytes)}.${EXT[m[1]]}`;
  storedNow.add(id);
  await pics.put(id, new Blob([bytes], { type: m[1] }));
  return PIC_REF + id;
}

/** Where a message keeps pictures made for it: [object, key] pairs whose value is the picture. */
export function* picSlots(msg) {
  if (!msg || typeof msg !== 'object') return;
  for (const p of Object.values(msg.pics || {})) if (p && typeof p === 'object') yield [p, 'url'];
  for (const d of msg.shownImages || []) for (const s of d?.shown || []) if (s && typeof s === 'object') yield [s, 'url'];
  for (const r of msg.rounds || []) for (const c of r?.calls || []) for (const s of c?.display?.shown || []) if (s && typeof s === 'object') yield [s, 'url'];
  // the versions of a reply kept for swiping have theirs too
  for (const alt of msg.alts || []) if (alt && typeof alt === 'object' && alt !== msg) yield* picSlots({ pics: alt.pics, shownImages: alt.shownImages, rounds: alt.rounds });
}
const inline = (v) => typeof v === 'string' && v.length >= MIN_SIZE && DATA.test(v);
/** Has a message a picture still inside it? */
export const hasInlinePics = (messages) => (messages || []).some((m) => [...picSlots(m)].some(([o, k]) => inline(o[k])));

/** Moves the pictures inside these messages to the database, in place. → how many were moved */
export async function externalizePics(messages) {
  let n = 0;
  for (const m of messages || []) {
    for (const [o, k] of picSlots(m)) {
      const v = o[k];
      if (!inline(v)) continue;
      try {
        const ref = await storePic(v);
        // (drawn again meanwhile: the new picture is left for the next save)
        if (ref !== v && o[k] === v) {
          o[k] = ref;
          n++;
        }
      } catch {
        /* the database refused (full?): it stays inside the message, as before */
      }
    }
  }
  return n;
}

/** The ids these messages refer to. */
export function picRefsIn(messages, into = new Set()) {
  for (const m of messages || []) for (const [o, k] of picSlots(m)) if (isPicRef(o[k])) into.add(idOf(o[k]));
  return into;
}

// ---------- showing them ----------
const urls = new Map(); // id → object URL, while this chat is on screen
/** A picture's address to show: an object URL for a reference ('' when it is gone), anything else as it is. */
export async function picSrc(url) {
  if (!isPicRef(url)) return url || '';
  const id = idOf(url);
  if (urls.has(id)) return urls.get(id);
  const blob = await pics.get(id).catch(() => null);
  if (!blob) return '';
  const u = URL.createObjectURL(blob);
  urls.set(id, u);
  return u;
}
/** An <img> showing a picture: a reference is read when the image is made, the address set when it is there. */
export function setPicImg(img, url) {
  if (!isPicRef(url)) {
    img.src = url || '';
    return img;
  }
  img.dataset.pic = url;
  picSrc(url).then((u) => {
    if (img.dataset.pic !== url) return;
    if (u) img.src = u;
    else img.classList.add('pic-gone');
  });
  return img;
}
/** Another chat on screen: the last one's object URLs are let go (the pictures stay in the database). */
export function releasePicUrls() {
  for (const u of urls.values()) URL.revokeObjectURL(u);
  urls.clear();
}
/** A picture as a data URL (the viewer, an export, a backup of an older form): read from the database for a reference. */
export async function picDataUrl(url) {
  if (!isPicRef(url)) return url || '';
  const blob = await pics.get(idOf(url)).catch(() => null);
  if (!blob) return '';
  if (typeof FileReader === 'undefined') {
    // (no FileReader: a worker or the tests)
    const b = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return `data:${blob.type || picType(idOf(url))};base64,${btoa(bin)}`;
  }
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result || ''));
    r.onerror = () => res('');
    r.readAsDataURL(blob);
  });
}
/** A copy of these messages with their pictures inside them again (an HTML export). */
export async function withPicData(messages) {
  const copy = JSON.parse(JSON.stringify(messages || []));
  for (const m of copy) for (const [o, k] of picSlots(m)) if (isPicRef(o[k])) o[k] = await picDataUrl(o[k]);
  return copy;
}

// ---------- pictures no chat refers to ----------
/**
 * Deletes the pictures no chat refers to any more (a chat or a reply deleted, a picture drawn again). `chatRefs()` →
 * the ids every chat refers to, read one chat at a time. Pictures kept this run are left: their chat may not be saved
 * yet. → how many were deleted
 */
export async function sweepPics(chatRefs) {
  const keep = await chatRefs();
  let n = 0;
  for (const id of await pics.keys()) {
    // the Image Studio's history is in the same store and no chat refers to it: the first sweep of the day deleted every
    // picture in it (decision 604)
    if (!picIdOk(id)) continue;
    if (keep.has(id) || storedNow.has(id)) continue;
    await pics.remove(id).catch(() => {});
    n++;
  }
  return n;
}
