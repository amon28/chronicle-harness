// A character with its pictures in one file (decision 613): .charx, the zip of Character Card V3 – card.json and an
// assets folder. The card's picture, the expression portraits, the cast's pictures and the ones in its texts go into it
// and come back out of it. Pure: bytes in, bytes out.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cardPicHashes, cardPicText } from './cardpics.js';
import { MOOD_NAMES } from './rpmoods.js';

const MAX_PIC = 40e6; // one picture, unpacked
const MAX_ALL = 250e6; // all of them: a phone holds them in memory once
const MAX_PICS = 400;
export const TEXT_FIELDS = ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'creator_notes', 'system_prompt', 'post_history_instructions', 'alternate_greetings', 'group_only_greetings'];
/** fn over every text of a card that can show a picture → a copy of the card's data. */
export const overTexts = (data, fn) => {
  const out = { ...data };
  for (const f of TEXT_FIELDS) if (out[f] != null) out[f] = Array.isArray(out[f]) ? out[f].map((t) => (typeof t === 'string' ? fn(t) : t)) : typeof out[f] === 'string' ? fn(out[f]) : out[f];
  return out;
};
/** For PNG and JSON, which have no place for them: a picture kept in the app becomes its caption – no dead address. */
export const withoutPics = (data) => overTexts(data, cardPicText);

/** What a picture is, by its first bytes – never by its name: { ext, mime } or null (no SVG: it can hold a page). */
export function picKind(b) {
  if (!b || b.length < 12) return null;
  const at = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0x89 && at(1, 'PNG')) return { ext: 'png', mime: 'image/png' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (at(0, 'RIFF') && at(8, 'WEBP')) return { ext: 'webp', mime: 'image/webp' };
  if (at(0, 'GIF8')) return { ext: 'gif', mime: 'image/gif' };
  return null;
}
const bytesOf = (url) => {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(String(url || ''));
  return m ? Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)) : null;
};
const urlOf = (b, mime) => {
  let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
};

/**
 * The file. json: the card (personaToCard with keepPics), pics: { icon: url, portraits: { mood: url }, cast: { key: url },
 * text: { hash: url } } as data URLs; look: the character's look, whose cast rows name their pictures by key.
 */
export function makeCharx(json, { icon = null, portraits = {}, cast = {}, text = {}, look = null } = {}) {
  const files = {};
  const assets = [];
  const add = (type, name, url, file = name) => {
    const b = bytesOf(url);
    const k = picKind(b);
    if (!k) return null;
    const path = `assets/${type}/images/${file}.${k.ext}`;
    files[path] = [b, { level: 0 }]; // a picture does not get smaller by zipping it
    assets.push({ type, uri: `embeded://${path}`, name, ext: k.ext }); // "embeded" is how the card format spells it
    return path;
  };
  add('icon', 'main', icon);
  for (const [m, u] of Object.entries(portraits)) add('emotion', m, u);
  const castAt = {};
  let n = 0;
  for (const [k, u] of Object.entries(cast)) {
    n++;
    castAt[k] = add('x_cast', `cast-${n}`, u);
  }
  const textAt = {};
  for (const [h, u] of Object.entries(text)) textAt[h] = add('x_text', h, u);
  // a picture that is gone from the app becomes its caption, as in the other formats
  const texts = (t) => cardPicText(cardPicHashes(t).reduce((s, h) => (textAt[h] ? s.replaceAll(`card-pic:${h}`, `embeded://${textAt[h]}`) : s), t));
  const data = overTexts(json.data, texts);
  if (look) {
    // which voice they have is about this phone and your account, not about the character
    const rows = (look.cast || []).map(({ voice: _v, pics, ...r }) => ({ ...r, ...(pics?.some((k) => castAt[k]) ? { pics: pics.map((k) => castAt[k]).filter(Boolean) } : {}) }));
    const { cast: _c, portraits: _p, ...rest } = look;
    const mine = { ...rest, ...(rows.length ? { cast: rows } : {}) };
    if (Object.keys(mine).length) data.extensions = { ...data.extensions, chronicle: { ...data.extensions?.chronicle, look: mine } };
  }
  const book = data.character_book;
  const card = { spec: 'chara_card_v3', spec_version: '3.0', data: { group_only_greetings: [], ...data, ...(book ? { character_book: { ...book, entries: book.entries.map((e) => ({ use_regex: false, ...e })) } } : {}), assets } };
  return zipSync({ 'card.json': strToU8(JSON.stringify(card, null, 2)), ...files });
}

// how other apps name a mood's picture (SillyTavern's and RisuAI's sets)
const SAME_MOOD = { neutral: 'calm normal default', happy: 'joy happiness smile amusement', sad: 'sadness grief disappointment cry', angry: 'anger annoyance mad', surprised: 'surprise shocked', embarrassed: 'embarrassment blush shy', scared: 'fear nervousness afraid', thinking: 'curiosity confusion thoughtful think' };
const moodFor = (name, own) => {
  const n = String(name || '').toLowerCase().replace(/\.\w+$/, '').replace(/[^a-z]/g, '');
  return MOOD_NAMES.includes(n) || own.includes(n) ? n : MOOD_NAMES.find((m) => SAME_MOOD[m].split(' ').includes(n)) || null;
};
const pathOf = (uri) => (/^embed{1,2}ed:\/\//i.test(String(uri || '')) ? String(uri).replace(/^embed{1,2}ed:\/\//i, '').trim() : null);
const TEXT_URI = /embed{1,2}ed:\/\/[^\s"'<>)\]]+/gi;

/**
 * Opens a .charx. → { json, image: { bytes, mime } | null, pics: { portraits: { mood: url }, files: { path: url } } }.
 * Only the card and the pictures it names are unpacked, each checked to be a picture and with a limit: the file comes
 * from someone else. left: how many of them were left out.
 */
export function openCharx(bytes) {
  const card = unzipSync(bytes, { filter: (f) => f.name === 'card.json' && f.originalSize < 20e6 })['card.json'];
  if (!card) throw new Error('card.json missing in .charx');
  const json = JSON.parse(strFromU8(card));
  const data = json.data || {};
  const assets = (Array.isArray(data.assets) ? data.assets : []).filter((a) => a && pathOf(a.uri));
  const own = (Array.isArray(data.extensions?.chronicle?.look?.expressions) ? data.extensions.chronicle.look.expressions : []).map((e) => String(e?.name || ''));
  const icons = assets.filter((a) => a.type === 'icon');
  const icon = pathOf((icons.find((a) => a.name === 'main') || icons[0])?.uri);
  const moods = {};
  for (const a of assets) if (a.type === 'emotion') moods[moodFor(a.name, own) || ''] ||= pathOf(a.uri);
  delete moods[''];
  const inText = new Set();
  overTexts(data, (t) => (t.match(TEXT_URI)?.forEach((u) => inText.add(pathOf(u))), t));
  const inCast = (Array.isArray(data.extensions?.chronicle?.look?.cast) ? data.extensions.chronicle.look.cast : []).flatMap((r) => (Array.isArray(r?.pics) ? r.pics : [])).map(String);
  const want = new Set([icon, ...Object.values(moods), ...inText, ...inCast].filter(Boolean));
  let all = 0;
  let count = 0;
  let any = null; // a file without a named picture: the first one in it, as before
  const z = unzipSync(bytes, {
    filter: (f) => {
      if (!want.has(f.name) && (icon || any || !/^assets\/.*\.(png|jpe?g|webp)$/i.test(f.name))) return false;
      if (f.originalSize > MAX_PIC || all + f.originalSize > MAX_ALL || count >= MAX_PICS) return false;
      all += f.originalSize;
      count++;
      if (!want.has(f.name)) any = f.name;
      return true;
    },
  });
  const url = (path) => {
    const k = picKind(z[path]);
    return k && urlOf(z[path], k.mime);
  };
  const main = z[icon] ? icon : any;
  const kind = picKind(z[main]);
  const files = {};
  for (const p of [...inText, ...inCast]) if (!(p in files) && url(p)) files[p] = url(p);
  const portraits = {};
  for (const [m, p] of Object.entries(moods)) if (url(p)) portraits[m] = url(p);
  return { json, image: kind ? { bytes: z[main], mime: kind.mime } : null, pics: { portraits, files }, left: [...want].filter((p) => !picKind(z[p])).length };
}
/** The card's texts pointing at the pictures kept in the app (kept: path → hash); one that did not come becomes its caption. */
export const pointTexts = (card, kept) =>
  overTexts(card, (t) => {
    const s = t.replace(TEXT_URI, (u) => (kept[pathOf(u)] ? `card-pic:${kept[pathOf(u)]}` : u));
    return s.replace(/!\[([^\]\n]{0,300})\]\(\s*embed{1,2}ed:[^)\n]*\)/gi, (_, c) => (c.trim() ? `[picture: ${c.trim()}]` : ''));
  });
