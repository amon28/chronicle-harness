// Long-term memory about the user: short facts/preferences stored on the device,
// injected into the system prompt, and learned from conversations by a small model.
import { isAgentModel, streamChat } from './api.js';
import { learnModelRanking } from './models.js';
import { P } from './prompts.js';

const uid = () => 'm_' + (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}${Math.random()}`).replace(/-/g, '').slice(0, 10);

// How much the app keeps of what it learned by itself. What you wrote or pinned is not counted: only you delete that
// (or ask for it in a chat: “Forgot: …” under the reply says so, with an Undo).
export const MAX_PLACE = 200; // learned facts of one persona, or of one roleplay
export const MAX_LEARNED = 1000; // learned facts of all of them together (the settings are saved whole)
export const MAX_NOTES_KEPT = 200; // notes on a chat, one per persona and chat
const MAX_READ = 400; // memories a learning request carries: everyone's and a persona's own, both full
const MAX_FACT = 160; // learned memories: one short sentence
const MAX_BULLET = 130;
const MAX_NOTES = 650;
/** Cut at a word boundary so a long memory doesn't end mid-word. */
export function clip(s, n) {
  s = String(s || '').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  return cut.slice(0, Math.max(n - 30, cut.lastIndexOf(' '))).replace(/[,;:\s]+$/, '') + '…';
}

/** Fast/cheap models preferred for background memory extraction, in order. */
// Auto picks the newest DeepSeek Flash model (cheap, good at JSON), then the newest GLM Flash,
// based on the live model list – so renamed/new versions are picked up automatically.
// DeepSeek on Go needs the "Global" region enabled in the OpenCode Console, hence the fallback.
/** Models to try for learning, in order (Auto mode gets fallbacks). */
// decision 650: a chat on a model of this phone is "offline, private" – with the automatic choice its words went to a
// server's small model all the same (memories, story notes, compaction…). It does those jobs itself now, unless a model
// is picked for them. anywhere: for something that is no chat (writing a character).
export function learnCandidates(models, setting, chatModel, { anywhere = false } = {}) {
  if (setting && setting !== 'auto' && setting !== 'chat' && models.some((m) => m.id === setting)) return [setting];
  // Claude Code (decision 169): first, and the automatic choice after it when Claude Code cannot answer (not running…)
  if (isAgentModel(setting)) return [setting, ...learnCandidates(models, 'auto', chatModel)];
  if (setting === 'chat') return [chatModel];
  if (!anywhere && String(chatModel || '').startsWith('local:')) return [chatModel];
  return [...learnModelRanking(models).slice(0, 2), chatModel].filter((v, i, a) => v && a.indexOf(v) === i);
}

/**
 * The models a setting offers, [id, name], with the chosen one also while it is not in the list (its endpoint is off,
 * the list did not load): a <select> without it is empty, and saving the form then dropped the choice (decision 605).
 * Claude Code's and Antigravity's have a group of their own.
 */
export const modelRows = (models, chosen) => [...models.map((m) => [m.id, m.name]), ...(chosen && !['auto', 'chat'].includes(chosen) && !isAgentModel(chosen) && !models.some((m) => m.id === chosen) ? [[chosen, `${chosen} (not available now)`]] : [])];

export const pickLearnModel = (models, setting, chatModel) => learnCandidates(models, setting, chatModel)[0];

// Memories have a scope: 'global' (added by the user, shared by every persona) or a persona id
// (learned while chatting with that persona, used only by it).
export const GLOBAL = 'global';
// kind 'event' = a persona's notes on what happened in one chat (see extractEpisode); not facts about the user
export const isEvent = (m) => m.kind === 'event';
// Two kinds of persona memory:
// - chat personas (assistants): persistent – learned in one chat, known in every chat with that persona;
// - roleplay: one memory per roleplay (chat) – it carries the chat's id (m.conv) and is only used there,
//   so a new roleplay with the same character starts fresh (the character card is what persists).
// Facts about you (scope global) are the assistants': a roleplay has its own persona for you, and "to fix later: the
// Minecraft packs on the PC" was sent with every message of it (decision 567). A setting lets them in.
let rpGlobal = false;
export const setRpGlobal = (on) => (rpGlobal = !!on);
// What a persona noted in a chat you locked is for that chat alone (decision 610): the app says which chats those are.
let lockedChat = () => false;
export const setLockedChats = (fn) => (lockedChat = fn);
/** Noted in a chat you locked, looked at from another one: not for its assistant, nor for its screens (decision 617). */
export const hiddenMemory = (m, convId = null) => !!m?.conv && m.conv !== convId && !!lockedChat(m.conv);
/** The same for a lorebook that is a locked chat's own (its living lorebook holds the story). */
export const hiddenBook = (b, convId = null) => !!b?.chatId && b.chatId !== convId && !!lockedChat(b.chatId);
export const visibleMemories = (memories, personaId, convId = null, rp = false) =>
  (memories || []).filter((m) => {
    if (isEvent(m)) return false;
    if ((m.scope || GLOBAL) === GLOBAL) return !rp || rpGlobal;
    if (m.scope !== personaId) return false;
    // one you wrote for a character yourself is known in every roleplay with it (decision 650: it was sent in none)
    return rp ? m.conv === convId || (!m.conv && m.source === 'manual') : !m.conv;
  });

const STOP = new Set(`the and for are but not you your with that this have has had was were will would can could about from they them their what when where which who how why its it's i'm don't just like into than then too very also been being does did doing out any all some more most such only own same other our his her she him she's he's there here these those over under again once off while`.split(' '));
const stem = (w) => (w.length > 5 ? w.replace(/(ing|ed|es|s)$/, '') : w.length > 3 && !w.endsWith('ss') ? w.replace(/s$/, '') : w);
// Japanese, Chinese and Thai write no spaces between words: a whole sentence was one "word" that nothing else ever had, so
// without smart memory no fact in those languages could fit a conversation (decision 604). Such a run is split into its
// words, of one or two characters too; the ones in every sentence (particles, "I", "is", "like") say nothing about it.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}ー]+/gu;
const STOP_UNSPACED = new Set(
  `私 僕 俺 君 彼 彼女 人 方 事 物 時 中 何 今 今日 一 二 三 言う 言っ 思う 思っ 好き 大好き する ありがとう ください だから でも けど という
的 了 是 我 你 您 他 她 它 們 们 我们 我們 你们 你們 他们 他們 在 有 不 没 沒 没有 沒有 和 与 與 跟 就 都 也 很 太 还 還 又 再 这 這 那 哪 这个 這個 那个 那個 个 個 吗 嗎 呢 吧 啊 把 被 对 對 为 為 会 會 能 可以 要 想 说 說 去 来 來 到 上 下 里 裡 给 給 让 讓 用 从 從 但 但是 因为 因為 所以 如果 什么 什麼 怎么 怎麼 一个 一個 现在 現在 知道 喜欢 喜歡 觉得 覺得
ที่ ใน และ เป็น ของ ไม่ มี ได้ จะ ว่า ให้ กับ ก็ แล้ว มา ไป ฉัน ผม ดิฉัน คุณ เขา เธอ เรา มัน นี้ นั้น ครับ ค่ะ คะ ไหม อะไร การ ความ อยู่ คือ จาก ด้วย นะ แต่ หรือ ถ้า มาก ชอบ ต้อง กำลัง เคย ทำ คน`.split(/\s+/),
);
const saysNothing = (w) => STOP_UNSPACED.has(w) || /^\p{sc=Hiragana}{1,2}$/u.test(w) || /^\p{sc=Thai}$/u.test(w);
let segmenter;
function unspacedWords(run) {
  segmenter ??= typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'word' }) : false;
  if (segmenter) return [...segmenter.segment(run)].map((x) => x.segment).filter((w) => !saysNothing(w));
  // an old WebView has no Segmenter: pairs of characters
  const c = [...run];
  return c.length < 2 ? c.filter((w) => !saysNothing(w)) : c.slice(1).map((x, i) => c[i] + x).filter((w) => !saysNothing(w));
}
// Korean joins a word and its particle, and most words have two letters: “커피” was no word, nor the one in “커피를” (decision 716)
const PARTICLE = /(?:에서|에게|으로|이랑|하고|은|는|이|가|을|를|에|의|도|로|와|과|만|랑)$/;
const hangul = (w) => {
  for (let t = w.replace(PARTICLE, ''); t !== w && t.length > 1; t = w.replace(PARTICLE, '')) w = t;
  return w;
};
const STOP_KO = new Set('그리고 하지만 그래서 그런데 오늘 지금 정말 너무 아주 우리 저희 당신 나는 나도 나를 나의 나랑 나만 나와 나에게 나한테 내가 내게 저는 저도 저를 저의 저랑 저만 저와 저에게 저한테 제가 제게 너는 너도 너를 너의 너랑 너에게 너한테 네가 무엇 있다 없다 하다 이다 한다 했다 해요 있어 없어 있어요 없어요 그냥 어떻 어때'.split(' ').map(hangul));
/** Lower case and without accents: many type “cafe” for “café” (and one letter can be stored in two ways). */
export const plain = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
/** The words of a text that say what it is about, each once. */
export function tokenize(s) {
  const unspaced = [];
  const rest = String(s || '').toLowerCase().normalize('NFC').replace(UNSPACED, (run) => (unspaced.push(...unspacedWords(run)), ' '));
  const ko = (rest.match(/\p{sc=Hangul}{2,}/gu) || []).map(hangul).filter((w) => !STOP_KO.has(w));
  // the accents go after the look at STOP: “thé” is not “the” (review of 716)
  // \p{M}: the vowels of Hindi, Tamil… are signs on the letters – without them no word there had three letters (decision 716)
  return [...new Set([...(rest.match(/[\p{L}\p{M}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w) && !/^\p{sc=Hangul}+$/u.test(w)).map((w) => stem(plain(w))), ...ko, ...unspaced])];
}

/** A short key for a piece of text (vectors of note bullets and story paragraphs are cached under it). */
export const textKey = (s) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  let h = 2166136261;
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + t.length.toString(36);
};

/**
 * Pick which facts to send: pinned ones always, then the ones that best match what's being talked about
 * (word overlap, rarer words count more) with a little preference for recent ones. Small lists are sent whole.
 * Returns the facts in their original order.
 */
export function selectMemories(facts, query, limit, sim = null, { relevantOnly = false, base = 0 } = {}) {
  if (!limit || (facts.length <= limit && !relevantOnly)) return facts;
  const rel = relevantOnly ? relevance(facts, query, sim) : null;
  const scored = scoreByQuery(facts, query, sim).map((s, i) => ({ m: facts[i], s, pin: !!facts[i].pinned, rel: rel?.[i] }));
  const pinned = scored.filter((x) => x.pin);
  const rest = scored.filter((x) => !x.pin).sort((a, b) => b.s - a.s);
  // only what fits the conversation (decision 446): the best `base` of the rest go anyway, the others only when they
  // share a word with it or its meaning – twelve facts about the user in every message, most beside the point, cost
  // tokens and pull the reply towards them
  const room = Math.max(0, limit - pinned.length);
  const picked = relevantOnly ? rest.filter((x, i) => i < base || x.rel).slice(0, room) : rest.slice(0, room);
  const keep = new Set([...pinned, ...picked].map((x) => x.m));
  return facts.filter((m) => keep.has(m));
}

/** Whether each item ({ id, text }) fits the query: a word in common, or close in meaning (sim ≥ SIM_RELEVANT). */
export const SIM_RELEVANT = 0.3;
export function relevance(facts, query, sim = null) {
  const q = new Set(tokenize(query));
  return facts.map((m) => tokenize(m.text).some((w) => q.has(w)) || (sim?.has(m.id) && sim.get(m.id) >= SIM_RELEVANT));
}

/**
 * How well each item ({ id, text, updatedAt }) fits the query: shared words (rarer words count more), blended with
 * the embedding similarity when `sim` has one for the item, plus a little for recent ones. → [score] in item order.
 */
export function scoreByQuery(facts, query, sim = null) {
  const q = new Set(tokenize(query));
  const docs = facts.map((m) => tokenize(m.text));
  const df = new Map();
  for (const d of docs) for (const w of d) df.set(w, (df.get(w) || 0) + 1);
  const n = facts.length;
  const times = facts.map((m) => m.updatedAt || m.createdAt || 0);
  const lo = Math.min(...times);
  const span = Math.max(1, Math.max(...times) - lo);
  return facts.map((m, i) => {
    let s = 0;
    for (const w of docs[i]) if (q.has(w)) s += Math.log(1 + n / (df.get(w) || 1));
    s = sim?.has(m.id) ? 5 * Math.max(0, sim.get(m.id)) + 1.5 * (s / (s + 2)) : s;
    s += 0.4 * ((times[i] - lo) / span);
    return s;
  });
}

/** How old a note is, for the prompt: "" while it is recent, else "noted 3 months ago" (so the model can weigh it). */
export function ageNote(m, now = Date.now()) {
  const t = m?.updatedAt || m?.createdAt;
  if (!t || m.pinned) return '';
  const days = Math.floor((now - t) / 864e5);
  if (days < 30) return '';
  if (days < 365) return `noted ${Math.max(1, Math.round(days / 30.4))} month${Math.round(days / 30.4) > 1 ? 's' : ''} ago`;
  const y = Math.round(days / 365);
  return `noted ${y} year${y > 1 ? 's' : ''} ago`;
}
/** Not confirmed for half a year: it may no longer be true. */
export const isStale = (m, now = Date.now()) => !m?.pinned && !isEvent(m) && now - (m?.updatedAt || m?.createdAt || now) > 182 * 864e5;
const withAge = (m) => {
  const a = ageNote(m);
  return a ? `- ${m.text} (${a})` : `- ${m.text}`;
};

// chat personas: notes from OTHER chats (this chat's history is already in the prompt).
// roleplay: only this roleplay's own notes, and only once older messages have left the prompt.
export const episodesFor = (memories, personaId, convId = null, rp = false, trimmed = false) =>
  (memories || [])
    .filter((m) => isEvent(m) && m.scope === personaId && (rp ? trimmed && m.conv === convId : m.conv !== convId && !m.rp && !hiddenMemory(m, convId)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, 12); // the newest chats' notes; the bullets that fit what is being said are picked in pickEpisodeBullets

export function memoryBlock(memories, personaId, convId = null, { rp = false, trimmed = false, query = '', limit = 0, sim = null, bulletSim = null } = {}) {
  // with a conversation to go by: the facts that fit it, and the three best of the others (decision 446)
  const vis = selectMemories(visibleMemories(memories, personaId, convId, rp), query, limit, sim, { relevantOnly: !!String(query || '').trim(), base: 3 });
  const episodes = episodesFor(memories, personaId, convId, rp, trimmed);
  if (!vis.length && !episodes.length) return '';
  if (!vis.length) return episodesBlock(episodes, rp, query, bulletSim);
  const global = vis.filter((m) => (m.scope || GLOBAL) === GLOBAL);
  const own = vis.filter((m) => m.scope === personaId);
  const parts = [
    P('memory_block'),
  ];
  if (global.length) parts.push(`About the user:\n${global.map(withAge).join('\n')}`);
  if (own.length) parts.push(`${rp ? 'Learned in this roleplay' : 'Learned in your earlier chats with the user'}:\n${own.map(withAge).join('\n')}`);
  const eb = episodes.length ? episodesBlock(episodes, rp, query, bulletSim) : '';
  if (eb) parts.push(eb);
  return parts.join('\n\n');
}

/**
 * The same memories for an agent's session (Claude Code, Antigravity, Codex), as pieces for rpturn.js trimTurn: the
 * session keeps every message, so each fact goes once, when it first fits, and again only when it changes (decision
 * 608). `first`: the session's first message, which also gets the few best of the rest, as every request to another
 * model does. own: this persona's, not known to the others of a group (decision 622). In a roleplay what was learned in it is in the session already, unless `trimmed` (it does not have all).
 */
export function memoryPieces(memories, personaId, convId = null, { rp = false, trimmed = false, first = false, query = '', limit = 0, sim = null, bulletSim = null } = {}) {
  const facts = visibleMemories(memories, personaId, convId, rp).filter((m) => !rp || trimmed || m.pinned || (m.scope || GLOBAL) === GLOBAL);
  const head = P('memory_block');
  const out = selectMemories(facts, query, limit, sim, { relevantOnly: true, base: first ? 3 : 0 }).map((m) => ({ k: 'mem:' + m.id, once: true, ...((m.scope || GLOBAL) === GLOBAL ? {} : { own: true }), head, t: withAge(m) }));
  const eps = episodesFor(memories, personaId, convId, rp, trimmed);
  const epHead = P(rp ? 'memory_episodes_rp_head' : 'memory_episodes_head');
  for (const g of eps.length ? pickEpisodeBullets(eps, query, 8, 1200, bulletSim, { relevantOnly: true, base: first ? 2 : 0 }) : [])
    for (const b of g.bullets) out.push({ k: 'note:' + textKey(b), once: true, own: true, head: epHead, t: `- ${b}${!rp && g.title ? ` (from “${g.title}”)` : ''}` });
  return out;
}

/** An episode's notes are a bullet list; each bullet is one fact: [{ text, i }]. */
export const bulletsOf = (text) =>
  String(text || '')
    .split('\n')
    .map((l) => l.replace(/^\s*[-•*]\s*/, '').trim())
    .filter(Boolean);

/**
 * Notes from past chats are sent bullet by bullet, not whole: the bullets that match what is being talked about
 * (and recent ones) first, at most `max` of them in about 1200 characters, grouped under the chat they came from.
 * bulletSim: Map(textKey(bullet) → cosine to the query) from the on-device embeddings (smart memory), blended with
 * the word overlap the same way facts are; without it, words only.
 */
export function pickEpisodeBullets(episodes, query = '', max = 8, chars = 1200, bulletSim = null, { relevantOnly = false, base = 0 } = {}) {
  const pseudo = [];
  episodes.forEach((e, ei) => bulletsOf(e.text).forEach((text, bi) => pseudo.push({ id: `${e.id}#${bi}`, text, ei, bi, updatedAt: e.updatedAt || e.createdAt || 0 })));
  const sim = new Map();
  if (bulletSim?.size) for (const p of pseudo) if (bulletSim.has(textKey(p.text))) sim.set(p.id, bulletSim.get(textKey(p.text)));
  const chosen = new Set(selectMemories(pseudo, query, max, sim, { relevantOnly, base }).map((m) => m.id));
  let used = 0;
  const out = [];
  for (const p of pseudo) {
    if (!chosen.has(p.id)) continue;
    if (used + p.text.length > chars && out.length) break;
    used += p.text.length;
    (out[p.ei] ||= { title: episodes[p.ei].title, bullets: [] }).bullets.push(p.text);
  }
  return out.filter(Boolean);
}

function episodesBlock(episodes, rp = false, query = '', bulletSim = null) {
  const parts = [P(rp ? 'memory_episodes_rp_head' : 'memory_episodes_head')];
  // notes from other chats: the ones that fit what is talked about now, and the two best of the rest (decision 446)
  const groups = pickEpisodeBullets(episodes, query, 8, 1200, bulletSim, { relevantOnly: !!String(query || '').trim(), base: 2 });
  if (!groups.length) return '';
  for (const g of groups) parts.push(`From "${g.title || 'an earlier chat'}":\n${g.bullets.map((b) => `- ${b}`).join('\n')}`);
  return parts.join('\n\n');
}

// ---------- long story memory: sent in part ----------
/** Story memory longer than this is not sent whole: see selectStory. */
export const STORY_FULL = 2500;
const isBulletLine = (l) => /^\s*(?:[-•*]|\d+[.)])\s+/.test(l);
/** The story memory as units: its bullets (headings marked), or its paragraphs when it has no bullets. */
export function storyUnits(text) {
  const t = String(text || '').trim();
  const lines = t.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  if (lines.some(isBulletLine)) return lines.map((l) => ({ text: l, head: !isBulletLine(l) && (/^\s*#|:\s*$|^\s*\*\*/.test(l) || l.trim().length <= 40) }));
  const paras = t.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  return (paras.length >= 3 ? paras : lines).map((x) => ({ text: x, head: false }));
}

/**
 * A long story memory is sent in part: its first and last points always, and of the middle ones those that fit the
 * last messages best (`query`; `sim` = Map(textKey(unit) → cosine) when embeddings are there, word overlap otherwise),
 * within `budget` characters. Short ones (≤ threshold) → null: send it all. Only what is sent is chosen – the stored
 * memory is never changed. → { head, middle, left } (head = first + last, stable while the memory stays the same;
 * middle = the picked middle points in story order; left = how many middle points were left out).
 */
export function selectStory(text, query = '', { threshold = STORY_FULL, budget = threshold, sim = null } = {}) {
  const t = String(text || '').trim();
  if (t.length <= threshold) return null;
  const units = storyUnits(t).map((u, i) => ({ ...u, i }));
  const body = units.filter((u) => !u.head);
  if (body.length < 3) return null;
  const first = body[0];
  const last = body[body.length - 1];
  const middle = body.slice(1, -1);
  const items = middle.map((u) => ({ id: String(u.i), text: u.text }));
  const sm = new Map();
  if (sim?.size) for (const x of items) if (sim.has(textKey(x.text))) sm.set(x.id, sim.get(textKey(x.text)));
  const scores = scoreByQuery(items, query, sm);
  const order = middle.map((u, k) => ({ u, s: scores[k] })).sort((a, b) => b.s - a.s || b.u.i - a.u.i); // ties: later events first
  let used = first.text.length + last.text.length;
  const picked = new Set();
  for (const { u } of order) {
    if (used + u.text.length + 1 > budget) continue;
    used += u.text.length + 1;
    picked.add(u.i);
  }
  const render = (keep) => {
    const out = [];
    let head = null;
    for (const u of units) {
      if (u.head) head = u;
      else if (keep.has(u.i)) {
        if (head) out.push(head.text);
        head = null;
        out.push(u.text);
      }
    }
    return out.join('\n');
  };
  return { head: render(new Set([first.i, last.i])), middle: render(picked), left: middle.length - picked.size };
}

const REF_STOP = new Set(['about', 'their', 'there', 'which', 'would', 'could', 'should', 'these', 'those', 'because', 'while', 'where', 'other', 'being', 'doing']);
/**
 * Memories must come from what the USER said. When the assistant has read a skill, a file or a web page this turn,
 * its words can leak into what gets "learned". Drops proposed memories whose distinctive words come from that
 * reference material rather than from the user's own message.
 */
export function dropReferenceLeaks(changes, userText, refs = []) {
  const ref = refs.join('\n').toLowerCase();
  if (!ref.trim() || !changes) return changes;
  const user = String(userText || '').toLowerCase();
  const leaks = (text) => {
    const words = [...new Set((String(text).toLowerCase().match(/[\p{L}\p{N}\\/:._-]{5,}/gu) || []).map((w) => w.replace(/^[._:-]+|[._:-]+$/g, '')))].filter((w) => w.length >= 5 && !REF_STOP.has(w) && !STOP.has(w));
    if (!words.length) return false;
    const foreign = words.filter((w) => ref.includes(w) && !user.includes(w));
    return foreign.length >= 2 || foreign.some((w) => /[\\/]/.test(w)) || foreign.length / words.length >= 0.5;
  };
  return {
    ...changes,
    add: (changes.add || []).filter((t) => !leaks(t)),
    update: (changes.update || []).filter((u) => !leaks(u.text)),
  };
}


function parseJson(text) {
  const t = text.replace(/```(?:json)?/gi, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

/** Ask a model which memories to add/update/remove after an exchange. Resolves {add, update, remove}. */
// turns: a batch – every user message since the last check, [{ user, assistant }] oldest first (one request for all)
export function extractMemories(settings, { model, memories, userText, assistantText, turns = null, sessionId, name = 'the assistant', username = 'the user', character = '' }) {
  // what you wrote has no limit, a request does (1,000 are some 33K tokens each time): over it, those that fit what was said
  const read = selectMemories(memories, (turns?.length ? turns.map((t) => t.user) : [userText]).join('\n'), MAX_READ);
  const current = read.length ? read.map((m) => `${m.id}: ${m.text}`).join('\n') : '(none yet)';
  const cap = turns?.length > 1 ? Math.min(6000, Math.max(1200, Math.floor(18000 / turns.length))) : 6000;
  const exchange =
    turns?.length > 1
      ? `(${turns.length} messages from ${username} since the last check, oldest first – each counts as one of the latest messages)\n\n` + turns.map((t) => `USER: ${String(t.user || '').slice(0, cap)}${t.assistant ? `\n\nASSISTANT: ${String(t.assistant).slice(0, 600)}` : ''}`).join('\n\n')
      : `USER: ${String(turns?.[0]?.user ?? userText).slice(0, 6000)}\n\nASSISTANT: ${String((turns?.[0] ? turns[0].assistant : assistantText) || '').slice(0, 1500)}`;
  return new Promise((resolve, reject) => {
    let out = '';
    streamChat(
      settings,
      {
        model,
        sessionId,
        temperature: 0,
        messages: [
          { role: 'system', content: P('memory_extract', { name, username, character: character || '(a helpful assistant)' }) },
          { role: 'user', content: `CURRENT MEMORIES:\n${current}\n\nLATEST EXCHANGE:\n${exchange}` },
        ],
      },
      {
        onContent: (t) => (out += t),
        onReasoning: () => {},
        onDone: () => {
          const j = parseJson(out);
          if (!j) return reject(new Error('Memory model returned no JSON'));
          resolve({
            add: (Array.isArray(j.add) ? j.add : []).filter((x) => typeof x === 'string' && x.trim()),
            update: (Array.isArray(j.update) ? j.update : []).filter((x) => x && typeof x.id === 'string' && typeof x.text === 'string'),
            remove: (Array.isArray(j.remove) ? j.remove : []).filter((x) => typeof x === 'string'),
          });
        },
        onError: reject,
      },
    );
  });
}

// only the punctuation and the case do not count. A sign that changes the meaning does (decision 716: “writes C#” was not
// noted over “writes C++”), and so do the vowel signs of Hindi, Thai…
const norm = (s) => s.normalize('NFC').toLowerCase().replace(/[\ufe00-\ufe0f]/g, '').replace(/[^\p{L}\p{M}\p{N}\p{Sc}\p{Sm}#%]+/gu, ' ').trim();
/** Do these two say the same, but for case and punctuation? */
export const sameFact = (a, b) => norm(a) === norm(b);

/** Apply changes in place (new ones get `scope`; only memories in `allowedIds` can change). Returns notes. */
export function applyMemoryChanges(memories, { add, update, remove }, source, scope = GLOBAL, allowedIds = null, extra = {}) {
  const notes = [];
  const now = Date.now();
  const allowed = (id) => !allowedIds || allowedIds.has(id);
  for (const id of remove) {
    if (!allowed(id)) continue;
    const i = memories.findIndex((m) => m.id === id);
    if (i >= 0) {
      notes.push(`Forgot: ${memories[i].text}`);
      memories.splice(i, 1);
    }
  }
  for (const u of update) {
    const m = allowed(u.id) && memories.find((x) => x.id === u.id);
    if (m && u.text.trim() && !sameFact(m.text, u.text)) {
      m.text = clip(u.text, MAX_FACT);
      delete m.vec; // decision 511: smart memory ranked it by its old wording
      m.updatedAt = now;
      notes.push(`Updated: ${m.text}`);
    }
  }
  const added = [];
  for (const text of add) {
    const t = clip(text, MAX_FACT);
    if (memories.some((m) => sameFact(m.text, t) && ((m.scope || GLOBAL) === GLOBAL || (m.scope === scope && (m.conv || null) === (extra.conv || null))))) continue;
    const m = { id: uid(), text: t, createdAt: now, updatedAt: now, source, scope, ...extra };
    memories.push(m);
    added.push(m);
  }
  if (!added.length) return notes; // nothing new, so nothing has to make room
  // "Learned" only for what is really in the list, and what went for it is said (the reply's log has it: Undo)
  const gone = new Set(trimMemories(memories));
  for (const m of added) if (!gone.has(m)) notes.push(`Learned: ${m.text}`);
  const old = gone.size - added.filter((m) => gone.has(m)).length;
  if (old) notes.push(`Dropped ${old} old one${old > 1 ? 's' : ''} to make room (Undo brings ${old > 1 ? 'them' : 'it'} back)`);
  return notes;
}

const isYours = (m) => !!m.pinned || m.source === 'manual';
const oldestFirst = (a, b) => (a.updatedAt || a.createdAt || 0) - (b.updatedAt || b.createdAt || 0);
/** Take these out of the list, in place. → them */
function dropFrom(memories, list) {
  const drop = new Set(list);
  if (drop.size) for (let i = memories.length - 1; i >= 0; i--) if (drop.has(memories[i])) memories.splice(i, 1);
  return list;
}

/**
 * Over a limit, the learned facts unchanged longest go; one you wrote or pinned never does. The limit is for each
 * persona and each roleplay: it was one for the whole list, so new stories made the old ones forget, and 200 facts of
 * your own left no room to learn. → the ones that went
 */
export function trimMemories(memories, { place = MAX_PLACE, learned = MAX_LEARNED } = {}) {
  const facts = memories.filter((m) => !isEvent(m) && !isYours(m)).sort(oldestFirst);
  const drop = [];
  const places = new Map();
  for (const m of facts) {
    const k = `${m.scope || GLOBAL}|${m.conv || ''}`;
    if (!places.has(k)) places.set(k, []);
    places.get(k).push(m);
  }
  for (const list of places.values()) drop.push(...list.slice(0, Math.max(0, list.length - place)));
  const went = new Set(drop);
  const left = facts.filter((m) => !went.has(m));
  drop.push(...left.slice(0, Math.max(0, left.length - learned)));
  return dropFrom(memories, drop);
}

/** The notes on chats are counted apart: with 200 facts in the list, a new note was deleted as soon as it was written. */
export function trimNotes(memories, max = MAX_NOTES_KEPT) {
  const notes = memories.filter((m) => isEvent(m) && !isYours(m)).sort(oldestFirst);
  return dropFrom(memories, notes.slice(0, Math.max(0, notes.length - max)));
}

export const newMemory = (text, scope = GLOBAL) => ({ id: uid(), text: text.trim().slice(0, 300), createdAt: Date.now(), updatedAt: Date.now(), source: 'manual', scope });

/** Cheap filter so we don't spend allowance on "thanks", "ok", "continue"… */
export function worthLearning(text) {
  const t = (text || '').trim();
  if (t.length < 12) return /remember|forget|my name|i am|i'm/i.test(t);
  if (/^(thanks|thank you|ok(ay)?|cool|nice|great|continue|go on|more|yes|no)\b[.!]*$/i.test(t)) return false;
  return true;
}

/** "Remember…", "forget…", "my name is…": learned right away, whatever the learning frequency. */
export const explicitLearn = (text) => /\b(?:remember|forget|my name\b|call me\b)/i.test(String(text || ''));

/**
 * Batched learning (assistant chats): which messages one learning run covers now, or null to wait.
 * messages: the chat; i: the reply just made; upto: the chat's "learned up to" index (messages before it were
 * checked; null = never); every: learn after this many of your messages. Your latest message asking to remember
 * or forget something runs it at once. → { from, to, users: [indices of your messages], due } – due false: not yet
 * (the caller keeps `from` as the chat's mark when it has none, so the count starts there); null: nothing to read.
 */
export function learnBatch(messages, i, upto, every = 1) {
  let lastUser = -1;
  for (let k = i - 1; k >= 0; k--) if (messages[k]?.role === 'user') (lastUser = k), (k = -1);
  if (lastUser < 0) return null;
  const from = upto == null || upto > i ? lastUser : upto; // never checked (or messages were deleted): this turn only
  const users = [];
  for (let k = from; k < i; k++) if (messages[k]?.role === 'user' && !messages[k].hidden) users.push(k);
  if (!users.length) return null;
  const due = users.length >= Math.max(1, Number(every) || 1) || explicitLearn(messages[lastUser].content);
  return { from, to: i + 1, users: users.slice(-12), due };
}

/** Ask a model for a persona's updated first-person notes about one chat. Resolves an array of strings. */
export function extractEpisode(settings, { model, name, existing, transcript, sessionId, character = '', story = '' }) {
  return new Promise((resolve, reject) => {
    let out = '';
    streamChat(
      settings,
      {
        model,
        sessionId,
        temperature: 0.3,
        kind: 'memory',
        messages: [
          { role: 'system', content: P('memory_episode', { name, character: character || '(a helpful assistant)' }) },
          { role: 'user', content: `EXISTING NOTES:\n${existing || '(none yet)'}\n\n${story ? `ALREADY KEPT – the story memory, sent with these notes (do NOT note its events again; note what ${name} feels, promised or learned that is not in it):\n${story.slice(0, 4000)}\n\n` : ''}NEW MESSAGES:\n${transcript}` },
        ],
      },
      {
        onContent: (t) => (out += t),
        onReasoning: () => {},
        onDone: () => {
          const j = parseJson(out);
          if (!j || !Array.isArray(j.notes)) return reject(new Error('unreadable answer'));
          resolve(j.notes.map((n) => String(n).replace(/^[-•\s]+/, '').trim()).filter(Boolean).slice(0, 5));
        },
        onError: reject,
      },
    );
  });
}

/** Store a persona's notes for a chat (one memory per persona + chat). */
export function applyEpisode(memories, { personaId, convId, title, notes, rp = false }) {
  const text = notes.slice(0, 5).map((n) => `- ${clip(n, MAX_BULLET)}`).join('\n').slice(0, MAX_NOTES);
  const i = memories.findIndex((m) => isEvent(m) && m.scope === personaId && m.conv === convId);
  const now = Date.now();
  if (!text) return false;
  if (i >= 0) Object.assign(memories[i], { text, title, rp, updatedAt: now });
  else {
    memories.push({ id: uid(), kind: 'event', scope: personaId, conv: convId, title, text, rp, source: 'learned', createdAt: now, updatedAt: now });
    trimNotes(memories);
  }
  return true;
}

/** Ask a model to shorten memories. items: [{id, text, notes}] → Promise<[{id, text}]> */
export function shortenMemories(settings, { model, items, sessionId }) {
  const body = items.map((m) => `${m.id}${m.notes ? ' (NOTES)' : ''}: ${m.text.replace(/\n/g, '\n  ')}`).join('\n\n');
  return new Promise((resolve, reject) => {
    let out = '';
    streamChat(
      settings,
      { model, sessionId, temperature: 0.2, kind: 'memory', messages: [{ role: 'system', content: P('memory_shorten') }, { role: 'user', content: body }] },
      {
        onContent: (t) => (out += t),
        onReasoning: () => {},
        onDone: () => {
          const j = parseJson(out);
          if (!j || !Array.isArray(j.items)) return reject(new Error('unreadable answer'));
          resolve(j.items.filter((x) => x && typeof x.id === 'string' && typeof x.text === 'string'));
        },
        onError: reject,
      },
    );
  });
}

/** Ask a model to propose merges/removals. items: [{id, text}] → Promise<{merge: [{ids, text}], remove: [{id, why}]}> */
export function tidyMemories(settings, { model, items, sessionId }) {
  const body = items.map((m) => `${m.id}: ${m.text}`).join('\n');
  return new Promise((resolve, reject) => {
    let out = '';
    streamChat(
      settings,
      { model, sessionId, temperature: 0.1, kind: 'memory', messages: [{ role: 'system', content: P('memory_tidy') }, { role: 'user', content: body }] },
      {
        onContent: (t) => (out += t),
        onReasoning: () => {},
        onDone: () => {
          const j = parseJson(out);
          if (!j) return reject(new Error('unreadable answer'));
          resolve(cleanTidyPlan(j, items.map((m) => m.id)));
        },
        onError: reject,
      },
    );
  });
}

/** Keep only well-formed proposals about ids we sent; an id is used at most once. */
export function cleanTidyPlan(j, allowedIds) {
  const ok = new Set(allowedIds);
  const used = new Set();
  const take = (id) => (ok.has(id) && !used.has(id) ? (used.add(id), true) : false);
  const merge = [];
  for (const g of Array.isArray(j.merge) ? j.merge : []) {
    const ids = (Array.isArray(g?.ids) ? g.ids : []).filter((x) => typeof x === 'string' && ok.has(x) && !used.has(x));
    const text = typeof g?.text === 'string' ? g.text.trim() : '';
    if (ids.length >= 2 && text) {
      ids.forEach(take);
      merge.push({ ids, text: clip(text, 160) });
    }
  }
  const remove = [];
  for (const r of Array.isArray(j.remove) ? j.remove : []) if (typeof r?.id === 'string' && take(r.id)) remove.push({ id: r.id, why: String(r.why || '').slice(0, 120) });
  return { merge, remove };
}

/**
 * Apply the accepted proposals to the memory list. The first memory of a merge keeps its place (and gets the new
 * text); the others go. Returns { memories, undo } – undo restores exactly what was touched.
 */
export function applyTidy(memories, { merge = [], remove = [] }) {
  const byId = new Map(memories.map((m) => [m.id, m]));
  const gone = new Set();
  const undo = { removed: [], updated: [] };
  const at = Date.now();
  for (const g of merge) {
    const [first, ...rest] = g.ids.filter((id) => byId.has(id));
    if (!first || !rest.length) continue;
    const keep = byId.get(first);
    undo.updated.push({ id: first, text: keep.text, updatedAt: keep.updatedAt, vec: keep.vec });
    keep.text = g.text;
    keep.updatedAt = at;
    delete keep.vec;
    for (const id of rest) (gone.add(id), undo.removed.push({ ...byId.get(id) }));
  }
  for (const r of remove) if (byId.has(r.id) && !gone.has(r.id)) (gone.add(r.id), undo.removed.push({ ...byId.get(r.id) }));
  return { memories: memories.filter((m) => !gone.has(m.id)), undo };
}

export function undoTidy(memories, undo) {
  for (const u of undo.updated || []) {
    const m = memories.find((x) => x.id === u.id);
    if (m) Object.assign(m, { text: u.text, updatedAt: u.updatedAt, vec: u.vec });
  }
  const have = new Set(memories.map((m) => m.id));
  return [...memories, ...(undo.removed || []).filter((m) => !have.has(m.id))];
}

// ---------- undo / redo what a reply changed in memory ----------
// Each reply that taught the persona something keeps a log of exactly what it changed, so retrying the
// reply, editing the message it answered, or swiping to another version can undo (or redo) it.
export const snapshotMemories = (memories) => new Map(memories.map((m) => [m.id, { ...m }]));

export function diffMemories(before, memories) {
  const now = new Set(memories.map((m) => m.id));
  const added = [];
  const updated = [];
  const removed = [];
  for (const m of memories) {
    const b = before.get(m.id);
    if (!b) added.push({ ...m });
    else if (b.text !== m.text) updated.push({ id: m.id, before: b.text, after: m.text, ...(b.pinned && { pinned: true }) });
  }
  for (const [id, b] of before) if (!now.has(id)) removed.push(b);
  // room: made since the limits spare what you wrote (see applyMemoryLog)
  return added.length || updated.length || removed.length ? { added, updated, removed, room: true } : null;
}

/**
 * Undo a log. What you edited by hand since is left alone, and so is what you pinned since: a retry or a swipe is about
 * the reply, not about that fact (pinned: true – those too). Returns true if anything changed.
 */
export function revertMemoryLog(memories, log, { pinned = false } = {}) {
  if (!log) return false;
  let changed = false;
  for (const a of log.added || []) {
    const i = memories.findIndex((m) => m.id === a.id && m.text === a.text && (pinned || !m.pinned));
    if (i >= 0) (memories.splice(i, 1), (changed = true));
  }
  for (const u of log.updated || []) {
    const m = memories.find((x) => x.id === u.id);
    // pinned with the new wording (the log of an older version does not say when: put back, as it was)
    if (m?.pinned && !u.pinned && log.room && !pinned) continue;
    if (m && m.text === u.after) (Object.assign(m, { text: u.before }), delete m.vec, (changed = true)); // its vector was of the other wording (decision 511)
  }
  for (const r of log.removed || []) if (!memories.some((m) => m.id === r.id)) (memories.push({ ...r }), (changed = true));
  return changed;
}

/** Every memory the replies noted as added or dropped (memoryLog), in all versions of them and the messages kept with those. */
export function memoriesNoted(v, out = []) {
  if (!v || typeof v !== 'object') return out;
  if (!Array.isArray(v) && v.memoryLog) out.push(...(v.memoryLog.added || []), ...(v.memoryLog.removed || []));
  for (const x of Array.isArray(v) ? v : Object.values(v)) if (x !== v.memoryLog) memoriesNoted(x, out);
  return out;
}

/** Redo a log (when a reply that taught something becomes the visible version again). */
export function applyMemoryLog(memories, log) {
  if (!log) return false;
  let changed = false;
  for (const a of log.added || []) if (!memories.some((m) => m.id === a.id)) (memories.push({ ...a }), (changed = true));
  for (const u of log.updated || []) {
    const m = memories.find((x) => x.id === u.id);
    if (m && m.text === u.before) (Object.assign(m, { text: u.after }), delete m.vec, (changed = true));
  }
  for (const r of log.removed || []) {
    const i = memories.findIndex((m) => m.id === r.id);
    // not one you pinned since. And a log of an older version may hold up to all you wrote, dropped by its limit of 200:
    // Undo or a retry brings those back, and going back to that reply must not drop them a second time
    if (i >= 0 && ((memories[i].pinned && !r.pinned) || (r.source === 'manual' && !log.room))) continue;
    if (i >= 0) (memories.splice(i, 1), (changed = true));
  }
  return changed;
}
