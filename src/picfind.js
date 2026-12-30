// "Find my pictures" (decision 619): the pictures in your chats, found by the words that go with them – what was asked for,
// the caption, who drew or sent it, the chat's name. Only text is searched: no model looks at a picture. Pure.
import { isPrivateChat } from './privatechat.js';
import { withoutBraces } from './outfits.js';
import { picTags } from './rppics.js';
import { tailOf, versionsOf } from './versions.js';

const plain = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
const short = (s, n = 400) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
/** Does it have every word asked for, in any order, accents or not? Nothing asked for: yes. */
export function hasWords(text, q) {
  const words = plain(q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const t = plain(text);
  return words.every((w) => t.includes(w));
}

/** What a tool call asked for: its prompt or caption. */
function askedIn(c) {
  try {
    const a = JSON.parse(c.arguments || '{}');
    return String(a?.prompt || a?.caption || '');
  } catch {
    return '';
  }
}
const seedIn = (name) => Number(/image-(\d+)/.exec(String(name || ''))?.[1] ?? NaN);
/**
 * A chat's pictures, in order: [{ url, words (shown), find (searched), index (of its message), at, who, from, seed? }].
 * from: 'made' drawn by the app's image model, 'shown' the assistant showed it, 'sent' yours. name(m): who wrote a message.
 */
export function chatPics(conv, messages, name = () => '') {
  const out = [];
  (messages || []).forEach((m, index) => {
    if (!m || typeof m !== 'object') return;
    const who = short(name(m), 80);
    const add = (url, words, from, more = {}, also = '') => {
      if (typeof url !== 'string' || !url) return;
      const w = short(words);
      out.push({ url, words: w, find: `${w}\n${also}\n${who}\n${conv.title || ''}`, index, at: more.at || m.at || 0, who, from, ...(Number.isFinite(more.seed) ? { seed: more.seed } : {}) });
    };
    const shown = (d, asked, made) => {
      for (const s of d?.shown || []) add(s?.url, asked || d.caption || s?.name, made ? 'made' : 'shown', { seed: seedIn(s?.name) }, `${d.caption || ''} ${s?.path || s?.name || ''}`);
    };
    if (m.role === 'user') return void (m.images || []).forEach((src) => add(src, m.content, 'sent', {}, (m.files || []).map((f) => f?.name).join(' ')));
    // the pictures of a roleplay reply: their words are in its text
    const tags = m.pics ? new Map(picTags(m.content).map((t) => [t.key, t])) : null;
    for (const [key, p] of Object.entries(m.pics || {})) {
      const t = tags.get(key);
      add(p?.url, t?.caption || withoutBraces(t?.prompt), 'made', { at: p?.at, seed: p?.seed }, `${t?.prompt || ''} ${[].concat(p?.who || []).join(' ')}`);
    }
    for (const r of m.rounds || []) for (const c of r?.calls || []) if (c?.display?.shown?.length) shown(c.display, askedIn(c), c.name === 'make_image');
    for (const d of m.shownImages || []) shown(d, m.imagined?.prompt, !!m.imagined || (d?.shown || []).some((s) => Number.isFinite(seedIn(s?.name))));
  });
  return out;
}

/** Messages, their versions, and the messages kept with a version (an edit, a retry). */
const withVersions = (list) => (list || []).flatMap((m) => [m, ...versionsOf(m).flatMap((v) => [v, ...withVersions(tailOf(v))])]);
/** The seeds of every picture in these messages, in all their versions. */
export function seedsIn(messages) {
  const all = withVersions(messages);
  return new Set(chatPics({}, all.map((m) => (m && typeof m === 'object' ? { ...m, role: 'assistant' } : null))).flatMap((p) => (p.seed != null ? [p.seed] : [])));
}

/**
 * The history's pictures that go when their locked chat is deleted. One from before decision 619 does not name its chat:
 * it goes only when it has the seed AND was made when the message was written – a character's look keeps one seed, so the
 * seed alone also fits its pictures of every other chat and the portraits made in its editor (decision 621).
 */
export function madeInChat(records, id, messages) {
  const from = withVersions(messages).filter((m) => m && typeof m === 'object');
  const made = from.flatMap((m) => chatPics({}, [{ ...m, role: 'assistant' }]).filter((p) => p.seed != null && p.at));
  return (records || []).filter((r) => (r.chat != null ? r.chat === id : made.some((p) => p.seed === r.params?.seed && r.at > p.at - 2 * 60000 && r.at < p.at + 30 * 60000)));
}

/**
 * Which pictures of the picture history belong to a locked chat: they are not listed. A picture knows its chat since
 * decision 619; one from before is known by its seed ('' was made outside of a chat). seeds: those of the pictures in locked chats.
 */
export function historyShown(records, convs, seeds = new Set()) {
  const locked = new Set((convs || []).filter(isPrivateChat).map((c) => c.id));
  return (records || []).filter((r) => (r.chat != null ? !locked.has(r.chat) : !(r.params?.seed != null && seeds.has(r.params.seed))));
}
