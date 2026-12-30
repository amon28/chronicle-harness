// Character cards (the format used by SillyTavern and most roleplay apps):
// - PNG with a tEXt chunk "chara" (V2, base64 JSON) or "ccv3" (V3)
// - plain JSON (chara_card_v2 / chara_card_v3, or legacy V1 fields at the top level)
// - .charx (zip with card.json + assets)
import { cardLine } from './readable.js';
import { openCharx, withoutPics } from './charx.js';
import { importLorebook, txt } from './lore.js';
import { b64FromBytes, bytesFromB64 } from './bytes64.js';

const b64ToStr = (b64) => new TextDecoder().decode(bytesFromB64(b64));
const strToB64 = (s) => b64FromBytes(new TextEncoder().encode(s));

// ---------- PNG chunks ----------
function readPngText(bytes) {
  const out = {};
  // Some cards carry the same key twice, and the one that counts is the first (as SillyTavern reads it). The second is
  // a stub Chub writes (first message "...") or, in a forked card, the card it was forked from – longer, and wrong
  // (a Mio card's text showing in its Botan and Mel forks). Every copy is kept in order in out.all (decision 240).
  const all = {};
  Object.defineProperty(out, 'all', { value: all });
  const put = (key, text) => {
    (all[key] ||= []).push(text);
    if (!(key in out)) out[key] = text;
  };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0) !== 0x89504e47) return out;
  let p = 8;
  const dec = new TextDecoder('latin1');
  while (p + 8 <= bytes.length) {
    const len = dv.getUint32(p);
    const type = dec.decode(bytes.subarray(p + 4, p + 8));
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (type === 'tEXt') {
      const z = data.indexOf(0);
      if (z > 0) put(dec.decode(data.subarray(0, z)).toLowerCase(), dec.decode(data.subarray(z + 1)));
    } else if (type === 'iTXt') {
      const z = data.indexOf(0);
      if (z > 0) {
        const key = dec.decode(data.subarray(0, z)).toLowerCase();
        // keyword\0 compression-flag compression-method lang\0 translated\0 text
        let q = z + 3;
        q = data.indexOf(0, q) + 1;
        q = data.indexOf(0, q) + 1;
        if (data[z + 1] === 0) put(key, new TextDecoder().decode(data.subarray(q)));
      }
    }
    if (type === 'IEND') break;
    p += 12 + len;
  }
  return out;
}

let crcTable;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Insert tEXt chunks (key → latin1 text) before IEND, replacing existing ones with the same key. */
export function writePngText(png, entries) {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const dec = new TextDecoder('latin1');
  const chunks = [];
  let p = 8;
  while (p + 8 <= png.length) {
    const len = dv.getUint32(p);
    const type = dec.decode(png.subarray(p + 4, p + 8));
    const whole = png.subarray(p, p + 12 + len);
    if (type === 'tEXt' || type === 'iTXt') {
      const data = png.subarray(p + 8, p + 8 + len);
      const key = dec.decode(data.subarray(0, data.indexOf(0))).toLowerCase();
      if (!(key in entries)) chunks.push(whole);
    } else if (type !== 'IEND') chunks.push(whole);
    p += 12 + len;
    if (type === 'IEND') break;
  }
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
  for (const [k, v] of Object.entries(entries)) {
    if (v == null) continue; // null = just remove that chunk
    const data = new Uint8Array([...enc(k), 0, ...enc(v)]);
    const chunk = new Uint8Array(12 + data.length);
    const cdv = new DataView(chunk.buffer);
    cdv.setUint32(0, data.length);
    chunk.set(enc('tEXt'), 4);
    chunk.set(data, 8);
    cdv.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
    chunks.push(chunk);
  }
  const iend = new Uint8Array([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
  const total = 8 + chunks.reduce((n, c) => n + c.length, 0) + iend.length;
  const out = new Uint8Array(total);
  out.set(png.subarray(0, 8));
  let o = 8;
  for (const c of chunks) (out.set(c, o), (o += c.length));
  out.set(iend, o);
  return out;
}

// ---------- parsing ----------
const txts = (v) => (Array.isArray(v) ? v.map(txt).filter(Boolean) : []);
function normalize(json) {
  const d = json?.data && (json.spec || json.data.name) ? json.data : json; // V2/V3 have .data, V1 is flat
  if (!d || typeof d !== 'object' || !String(d.name || '').trim()) throw new Error('This file has no character in it');
  const book = d.character_book;
  return {
    name: String(d.name).trim(),
    description: txt(d.description),
    personality: txt(d.personality),
    scenario: txt(d.scenario),
    first_mes: txt(d.first_mes),
    mes_example: txt(d.mes_example),
    alternate_greetings: txts(d.alternate_greetings),
    system_prompt: txt(d.system_prompt),
    post_history_instructions: txt(d.post_history_instructions),
    creator_notes: txt(d.creator_notes || d.creatorcomment),
    tags: Array.isArray(d.tags) ? d.tags : [],
    creator: txt(d.creator),
    character_book: book && (Array.isArray(book.entries) ? book.entries.length : Object.keys(book.entries || {}).length) ? book : null,
    spec: json.spec || 'chara_card_v1',
    // V3: {{char}} uses the nickname when set
    nickname: txt(d.nickname),
    group_only_greetings: txts(d.group_only_greetings),
    // SillyTavern "Character's Note": injected into the chat at a depth
    depth_prompt: txt(d.extensions?.depth_prompt?.prompt) ? { prompt: txt(d.extensions.depth_prompt.prompt), depth: d.extensions.depth_prompt.depth ?? 4, role: d.extensions.depth_prompt.role || 'system' } : null,
    // chub.ai can link separate lorebooks (not embedded in the card)
    related_lorebooks: d.extensions?.chub?.related_lorebooks || [],
    chub_path: d.extensions?.chub?.full_path || '',
    extensions: d.extensions || {},
  };
}

/**
 * Read a card file. Returns { card, image: Blob|null, pics? } – pics: a .charx's own pictures (charx.js openCharx).
 */
export async function readCard(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = file.name.toLowerCase();
  if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const t = readPngText(bytes);
    const raws = [...(t.all.ccv3 || []), ...(t.all.chara || [])];
    if (!raws.length) throw new Error('This PNG has no character card inside');
    const parse = (raw) => {
      try {
        return JSON.parse(b64ToStr(raw));
      } catch {
        try {
          return JSON.parse(raw);
        } catch {
          return null;
        }
      }
    };
    // the first card that is a real one: a stub (no description, first message empty or "...") is passed over
    const stub = (j) => {
      const d = j?.data || j || {};
      return !String(d.description || '').trim() && /^(\.{3}|…)?$/.test(String(d.first_mes || '').trim());
    };
    const cards = raws.map(parse).filter(Boolean);
    if (!cards.length) throw new Error('The character card inside this PNG could not be read');
    const json = cards.find((j) => !stub(j)) || cards[0];
    return { card: normalize(json), image: new Blob([bytes], { type: 'image/png' }) };
  }
  if (name.endsWith('.charx') || (bytes[0] === 0x50 && bytes[1] === 0x4b)) {
    const x = openCharx(bytes);
    return { card: normalize(x.json), image: x.image && new Blob([x.image.bytes], { type: x.image.mime }), pics: x.pics, left: x.left };
  }
  const text = new TextDecoder().decode(bytes);
  return { card: normalize(JSON.parse(text)), image: null };
}

/** Lorebook from a card's character_book (keeps SillyTavern's per-entry extensions). */
export function cardLorebook(card, id) {
  if (!card.character_book) return null;
  try {
    return importLorebook(card.character_book, `${card.name}'s lorebook`, id);
  } catch {
    return null;
  }
}

/** Build a persona system prompt from a card. {{char}}/{{user}} stay as macros (filled in at send time). */
export function cardPrompt(c) {
  const parts = [];
  if (c.system_prompt.trim()) parts.push(c.system_prompt.replace(/\{\{original\}\}/gi, '').trim());
  parts.push(`You are {{char}}. Stay in character as {{char}} in this roleplay with {{user}}. Never speak or act for {{user}}.`);
  if (c.description.trim()) parts.push(`## {{char}}\n${c.description.trim()}`);
  if (c.personality.trim()) parts.push(`## Personality\n${c.personality.trim()}`);
  if (c.scenario.trim()) parts.push(`## Scenario\n${c.scenario.trim()}`);
  if (c.mes_example.trim()) parts.push(`## Example dialogue (style reference only)\n${c.mes_example.replace(/<START>/gi, '---').trim()}`);
  if (c.post_history_instructions.trim()) parts.push(`## Instructions\n${c.post_history_instructions.trim()}`);
  return parts.join('\n\n');
}

/**
 * Persona → Character Card V2 JSON. stage: the page that goes along (decision 613: { name, about, html }); keepPics:
 * the pictures in its texts stay addresses – for .charx, which takes them along.
 */
export function personaToCard(p, lorebook, { stage = null, keepPics = false } = {}) {
  const card = p.card || {};
  const extensions = { ...(card.extensions || {}) };
  // the character's note as it is now: one you emptied came back from the imported card's own extensions (decision 604)
  if (card.depth_prompt !== undefined) delete extensions.depth_prompt;
  if (card.depth_prompt) extensions.depth_prompt = card.depth_prompt;
  delete extensions.chronicle; // what an earlier file said; it is written anew
  if (stage?.html) extensions.chronicle = { stage: { name: stage.name, ...(stage.about ? { about: stage.about } : {}), html: stage.html } };
  if (p.routine?.entries?.length) extensions.chronicle = { ...extensions.chronicle, routine: p.routine }; // their day (decision 619)
  // outfits (decision 753) go with every kind of file, and with them the look they belong to – without its pictures and the
  // cast's voices, which only .charx (the pictures) or nothing takes along
  if (p.look?.outfits?.length || p.look?.cast?.some((r) => r.outfits?.length)) {
    const { cast, portraits: _p, ...rest } = p.look;
    extensions.chronicle = { ...extensions.chronicle, look: { ...rest, ...(cast?.length ? { cast: cast.map(({ pics: _i, voice: _v, ...r }) => r) } : {}) } };
  }
  const out = {
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: p.name,
      description: card.description ?? p.prompt,
      personality: card.personality || '',
      scenario: card.scenario || '',
      first_mes: card.first_mes || '',
      mes_example: card.mes_example || '',
      // decision 506: an imported card's own notes – p.description is the app's 80-character summary of them
      creator_notes: p.card ? (card.creator_notes ?? p.description ?? '') : p.description || '',
      system_prompt: card.description != null ? card.system_prompt || '' : '',
      post_history_instructions: card.post_history_instructions || '',
      alternate_greetings: card.alternate_greetings || [],
      // decision 506: kept on import, and now on export too
      ...(card.nickname ? { nickname: card.nickname } : {}),
      ...(card.group_only_greetings?.length ? { group_only_greetings: card.group_only_greetings } : {}),
      tags: card.tags || [],
      creator: card.creator || 'Chronicle',
      character_version: '1',
      extensions,
      ...(lorebook
        ? {
            character_book: {
              name: lorebook.name,
              scan_depth: lorebook.scanDepth || 4,
              token_budget: lorebook.budgetTokens || 2048,
              recursive_scanning: lorebook.recursive !== false,
              ...(lorebook.byMeaning ? { by_meaning: true, ...(lorebook.nearness ? { nearness: lorebook.nearness } : {}) } : {}), // read back by importLorebook (decision 604)
              extensions: {},
              entries: lorebook.entries.map((e, i) => ({
                keys: e.keys,
                secondary_keys: e.secondaryKeys || [],
                selective: !!e.selective,
                content: e.content,
                enabled: e.enabled !== false,
                constant: !!e.constant,
                insertion_order: e.order ?? 100,
                case_sensitive: !!e.caseSensitive,
                position: e.position === 'after' ? 'after_char' : 'before_char',
                comment: e.name || '',
                id: i,
                extensions: {
                  position: e.position === 'depth' ? 4 : e.position === 'after' ? 1 : 0,
                  depth: e.depth ?? 4,
                  role: { system: 0, user: 1, assistant: 2 }[e.role || 'system'],
                  selectiveLogic: { and_any: 0, not_all: 1, not_any: 2, and_all: 3 }[e.logic || 'and_any'],
                  probability: e.probability ?? 100,
                  useProbability: (e.probability ?? 100) < 100,
                  match_whole_words: e.wholeWords !== false,
                  sticky: Number(e.sticky) || 0,
                  cooldown: Number(e.cooldown) || 0,
                  delay: Number(e.delay) || 0,
                  ...(e.group ? { group: e.group, group_weight: Number(e.groupWeight ?? 100) } : {}),
                  ...(e.recurse === false ? { prevent_recursion: true } : {}),
                  ...(e.excludeRecursion ? { exclude_recursion: true } : {}),
                },
              })),
            },
          }
        : {}),
    },
  };
  if (!keepPics) out.data = withoutPics(out.data);
  return out;
}

/** Make a PNG card: the avatar image (or a generated one) with the card JSON embedded. */
export async function exportCardPng(p, lorebook, artUrl = null, opts = {}) {
  const json = JSON.stringify(personaToCard(p, lorebook, opts));
  // full art that is already a PNG: keep the original pixels, just (re)write the card data
  if (artUrl?.startsWith('data:image/png;base64,')) {
    const bytes = bytesFromB64(artUrl.slice(22));
    return writePngText(bytes, { chara: strToB64(json), ccv3: null });
  }
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = Math.round(size * 1.5);
  const g = c.getContext('2d');
  const full = artUrl ? new Image() : null;
  if (full) {
    full.src = artUrl;
    await full.decode().catch(() => {});
  }
  if (full?.width) {
    // keep the character art at its own shape and full size
    c.width = full.naturalWidth || full.width;
    c.height = full.naturalHeight || full.height;
    g.drawImage(full, 0, 0, c.width, c.height);
  } else if (p.avatar?.image) {
    const img = new Image();
    img.src = p.avatar.image;
    await img.decode().catch(() => {});
    const s = Math.max(c.width / img.width, c.height / img.height);
    g.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
  } else {
    g.fillStyle = p.avatar?.bg || '#64748b';
    g.fillRect(0, 0, c.width, c.height);
    g.font = `${size * 0.5}px sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(p.avatar?.emoji || '🤖', c.width / 2, c.height / 2);
  }
  const png = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
  return writePngText(png, { chara: strToB64(json) });
}

/** The line under a character's name in the lists: the maker's notes, else how the description begins – as readable text (decision 747). */
export const cardSummary = cardLine;

/** Fill {{char}} / {{user}} macros. */
export const fillMacros = (text, charName, userName) =>
  String(text || '')
    .replace(/\{\{char\}\}|<BOT>/gi, () => charName)
    .replace(/\{\{user\}\}|<USER>/gi, () => userName);
