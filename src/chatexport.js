// One chat as a Chronicle file (.json): everything the chat is (messages with their versions, greetings, the scene
// tracker, story memory, author's note, group settings, the roleplay preset id) plus a copy of the characters, the
// "you" persona and the lorebooks it uses, so it opens on another phone that does not have that character.
// No keys or tokens, and no workspace files (Export chats as a .zip can have those: chatzip.js). Pure: the app passes its
// lists in.

import { clock, timeOf } from './convgroups.js';
import { memoriesNoted } from './memory.js';
import { settledMessages } from './versions.js';

export const CHAT_EXPORT_FORMAT = 'chronicle-chat';
export const CHAT_EXPORT_VERSION = 1;

// keys that are a secret wherever they appear (also deep inside a persona or a message's tool data)
const SECRET = /^(api_?key|apiKeys?|exaKey|ghToken|githubToken|githubRefresh|githubSshKey|microlinkKey|token|accessToken|access_token|refreshToken|refresh_token|idToken|password|passwd|secret|clientSecret|client_secret|authorization|cookie|cookies|oauth|bearer|sshKey|privateKey)$/i;
// what belongs to this phone or this copy of the chat, not to the story: a linked phone folder, the chat's git
// repo and coding agent (their files are not exported), schedules and followed CI runs (they would run on both phones), what you allowed
// here (as a fork: "Allow for this chat" was said for that chat), the workspace it works in (another chat's, or one you
// named, on this phone), and the list state (pinned, archived, folder). temp: a temporary chat is never saved, so its
// imported copy was nowhere (decision 604)
const LOCAL_ONLY = ['phoneFolder', 'git', 'acp', 'ci', 'schedules', 'schedDone', 'schedGoing', 'resumeAt', 'silenceUntil', 'allowedTools', 'okFrom', 'keyOks', 'sendOks', 'guardOks', 'deviceOks', 'lanGrant', 'workspace', 'temp', 'automation', 'pinned', 'pinnedAt', 'archived', 'folderId', 'streaming', 'live', 'tries'];
const MSG_LOCAL = ['streaming', 'live', 'attempt'];
/**
 * Takes out of a chat what is not the story, in place – also of one read from a file: that may come from anyone. A file
 * could switch on ⚡ Bypass, so that tools ran without asking, and nobody had seen its warning (decision 604). Only what
 * asks more than usual stays: 🛡 Ask first, and Review or Read-only for the phone folder.
 */
function dropLocal(chat) {
  for (const k of LOCAL_ONLY) delete chat[k];
  if (chat.permMode !== 'ask') delete chat.permMode;
  if (!['ask', 'readonly'].includes(chat.agentMode)) delete chat.agentMode;
  return chat;
}
/** What replies noted of the memories and lorebook entries they made (memoryLog, loreChanges), naming the copy's own. */
function withOwnIds(v, ids, inLog = false) {
  if (Array.isArray(v)) return v.map((x) => withOwnIds(x, ids, inLog));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withOwnIds(x, ids, inLog || k === 'memoryLog' || k === 'loreChanges')]));
  return inLog && typeof v === 'string' && ids.has(v) ? ids.get(v) : v;
}

/** A deep copy without secret-looking keys. */
export function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) if (!SECRET.test(k) && x !== undefined) out[k] = scrub(x);
  return out;
}

const uniq = (a) => [...new Set(a.filter(Boolean))];
/** The characters a chat uses: its own, a group's members and whoever wrote a message (or a version of one). */
export function chatPersonaIds(conv) {
  const ids = [conv.personaId, ...(conv.group?.members || [])];
  for (const m of conv.messages || []) {
    ids.push(m.personaId);
    for (const a of m.alts || []) ids.push(a?.personaId);
  }
  return uniq(ids);
}

/**
 * Build the export. ctx: { personas, userPersonas, defaultUserPersonaId, lorebooks, art: {personaId: dataUrl},
 * memories, now, app }. → a plain object (JSON.stringify it).
 */
export function buildChatExport(conv, ctx = {}) {
  const chat = dropLocal(scrub(JSON.parse(JSON.stringify(conv))));
  chat.messages = settledMessages(chat.messages || []).map((m) => {
    for (const k of MSG_LOCAL) delete m[k];
    return m;
  });
  const byId = new Map((ctx.personas || []).map((p) => [p.id, p]));
  const characters = chatPersonaIds(conv)
    .map((id) => byId.get(id))
    .filter(Boolean)
    .map((p) => {
      const c = scrub(JSON.parse(JSON.stringify(p)));
      delete c.reimportUndo; // the card before its last re-import: this phone's undo, not the character
      delete c.noMemory; // memory off for it (decision 360): this phone's choice, not the character
      const art = p.hasArt ? ctx.art?.[p.id] : null;
      if (art) c.art = art;
      else delete c.hasArt;
      return c;
    });
  const ups = ctx.userPersonas || [];
  const up = ups.find((u) => u.id === conv.userPersonaId) || ups.find((u) => u.id === ctx.defaultUserPersonaId) || ups[0];
  const bookIds = uniq([...(conv.lorebookIds || []), ...characters.map((p) => p.lorebookId)]);
  const lorebooks = bookIds.map((id) => (ctx.lorebooks || []).find((b) => b.id === id)).filter(Boolean).map((b) => scrub(JSON.parse(JSON.stringify(b))));
  const memories = (ctx.memories || []).filter((m) => m.conv === conv.id).map((m) => scrub(JSON.parse(JSON.stringify(m))));
  return {
    format: CHAT_EXPORT_FORMAT,
    version: CHAT_EXPORT_VERSION,
    app: ctx.app || 'Chronicle',
    exportedAt: new Date(ctx.now ?? Date.now()).toISOString(),
    note: 'One chat with its characters. Workspace files, API keys and tokens are not included.',
    chat,
    characters,
    userPersona: up ? { ...scrub(JSON.parse(JSON.stringify(up))), usedByChat: !!conv.userPersonaId } : null,
    lorebooks,
    memories,
  };
}

/** What a file is: 'chronicle' (this format), 'st' (a SillyTavern .jsonl chat) or null. */
export function detectChatFile(text) {
  const s = String(text || '').replace(/^﻿/, '').trim();
  if (!s) return null;
  if (s.startsWith('{')) {
    try {
      const o = JSON.parse(s);
      if (o && o.format === CHAT_EXPORT_FORMAT) return 'chronicle';
      if (o && (o.mes !== undefined || o.user_name !== undefined || o.character_name !== undefined)) return 'st'; // a one-line ST chat
    } catch {
      /* several lines: maybe .jsonl */
    }
    const first = s.split(/\r?\n/)[0];
    try {
      const o = JSON.parse(first);
      if (o && typeof o === 'object' && (o.mes !== undefined || o.user_name !== undefined || o.character_name !== undefined || o.chat_metadata !== undefined)) return 'st';
    } catch {
      return null;
    }
  }
  return null;
}

/** Parse a Chronicle chat file; throws a message for the person when it can't be used. */
export function parseChatExport(text) {
  let o;
  try {
    o = JSON.parse(String(text || '').replace(/^﻿/, ''));
  } catch {
    throw new Error('This is not a Chronicle chat file (not valid JSON)');
  }
  if (!o || o.format !== CHAT_EXPORT_FORMAT) throw new Error('This is not a Chronicle chat file');
  const v = Number(o.version);
  if (!Number.isInteger(v) || v < 1) throw new Error('This chat file has no version – it may be damaged');
  if (v > CHAT_EXPORT_VERSION) throw new Error(`This chat was exported by a newer version of the app (format ${v}). Update the app to import it.`);
  if (!o.chat || !Array.isArray(o.chat.messages)) throw new Error('This chat file has no messages');
  return { ...o, characters: Array.isArray(o.characters) ? o.characters : [], lorebooks: Array.isArray(o.lorebooks) ? o.lorebooks : [], memories: Array.isArray(o.memories) ? o.memories : [] };
}

// what makes two characters "the same": everything that shapes how it plays, not ids, pictures or bookkeeping
const IGNORE = new Set(['id', 'builtin', 'shipped', 'hasArt', 'art', 'avatar', 'lorebookId', 'stageId', 'createdAt', 'updatedAt', 'lastUsed', 'order', 'usedByChat', 'reimportedAt', 'reimportUndo', 'sourcePicHash', 'imported', 'lastModels', 'noMemory']);
const stable = (v) => {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object')
    return (
      '{' +
      Object.keys(v)
        .filter((k) => v[k] !== undefined)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + stable(v[k]))
        .join(',') +
      '}'
    );
  return JSON.stringify(v ?? null);
};
export const personaFingerprint = (p) => stable(Object.fromEntries(Object.entries(scrub(p || {})).filter(([k]) => !IGNORE.has(k))));
const bookFingerprint = (b) => stable(Object.fromEntries(Object.entries(b || {}).filter(([k]) => k !== 'id' && k !== 'updatedAt' && k !== 'createdAt')));

/** The characters of the file that are here too under the same id, but changed on one side: → [{ id, name }] (decision 614). */
export function changedCharacters(data, personas = []) {
  const out = [];
  for (const ch of data.characters || []) {
    const mine = ch?.id && personas.find((p) => p.id === ch.id);
    if (!mine || (mine.builtin && ch.builtin) || out.some((x) => x.id === ch.id)) continue;
    const fp = personaFingerprint(ch);
    if (!personas.some((p) => personaFingerprint(p) === fp)) out.push({ id: ch.id, name: mine.name || ch.name || 'Character' });
  }
  return out;
}

/** A message of a file somebody else may have changed: its words are text or a list of parts, or the chat could not be opened (decision 650). */
const readable = (m) => withTime(m.content == null || typeof m.content === 'string' || Array.isArray(m.content) ? m : { ...m, content: typeof m.content === 'object' ? JSON.stringify(m.content) : String(m.content) });
/** …and its time is one, or it has none (decision 720). */
const withTime = ({ at, ...m }) => (timeOf(at) ? { ...m, at: timeOf(at) } : m);

/**
 * Plan an import, without changing anything. ctx: { personas, userPersonas, lorebooks, newId(), newPersonaId(),
 * newMemoryId(), now, choices? }. choices: what you said about a changed character, by id – 'mine' (use the one here),
 * 'file' (replace it with the file's: out.replacePersonas), anything else keeps both. A character with the same id, or an identical one under another id, is reused; otherwise it
 * is added (with its own id when that is free). The chat always gets a new id, so nothing is overwritten.
 * → { conv, addPersonas, addUserPersonas, addLorebooks, art: [{ id, dataUrl }], memories, reused: [names], made: [names] }
 */
export function planChatImport(data, ctx) {
  const personas = ctx.personas || [];
  const userPersonas = ctx.userPersonas || [];
  const lorebooks = ctx.lorebooks || [];
  const taken = new Set(personas.map((p) => p.id));
  const out = { addPersonas: [], addUserPersonas: [], addLorebooks: [], replacePersonas: [], art: [], memories: [], reused: [], made: [] };

  const newConvId = ctx.newId();
  // lorebooks first: characters point to them
  const bookMap = new Map();
  const bookTaken = new Set(lorebooks.map((b) => b.id));
  for (const b of data.lorebooks || []) {
    if (!b?.id) continue;
    // the chat's living lorebook is a book of its own, as in a fork: sharing the original's, undoing a reply here took
    // entries out of that one – and on another phone it still named the old chat, so it was never written to again
    // (decision 604)
    if (b.chatId && b.chatId === data.chat.id) {
      const id = 'lb_' + ctx.newId().slice(0, 8);
      out.addLorebooks.push({ ...scrub(b), id, chatId: newConvId });
      bookMap.set(b.id, id);
      continue;
    }
    const fp = bookFingerprint(b);
    const same = lorebooks.find((x) => x.id === b.id && bookFingerprint(x) === fp) || lorebooks.find((x) => bookFingerprint(x) === fp);
    if (same) bookMap.set(b.id, same.id);
    else {
      const id = bookTaken.has(b.id) ? 'lb_' + ctx.newId().slice(0, 8) : b.id;
      bookTaken.add(id);
      out.addLorebooks.push({ ...scrub(b), id });
      bookMap.set(b.id, id);
    }
  }

  const map = new Map();
  for (const ch of data.characters || []) {
    if (!ch?.id || map.has(ch.id)) continue;
    const fp = personaFingerprint(ch);
    const sameId = personas.find((p) => p.id === ch.id);
    const same = (sameId && personaFingerprint(sameId) === fp ? sameId : null) || personas.find((p) => personaFingerprint(p) === fp) || (sameId?.builtin && ch.builtin ? sameId : null);
    const said = sameId ? ctx.choices?.[ch.id] : '';
    if (same || said === 'mine') {
      map.set(ch.id, (same || sameId).id);
      out.reused.push((same || sameId).name);
      continue;
    }
    const { art, ...card } = scrub(ch);
    const id = said === 'file' || !taken.has(ch.id) ? ch.id : ctx.newPersonaId();
    taken.add(id);
    const p = { ...card, id };
    delete p.builtin; // an imported copy is the user's own
    if (p.lorebookId) p.lorebookId = bookMap.get(p.lorebookId) || (lorebooks.some((b) => b.id === p.lorebookId) ? p.lorebookId : undefined);
    if (p.lorebookId === undefined) delete p.lorebookId;
    if (typeof art === 'string' && art.startsWith('data:')) {
      p.hasArt = true;
      out.art.push({ id, dataUrl: art });
    } else delete p.hasArt;
    if (said === 'file') {
      // what is this phone's own stays: memory off for it, its stage, its place in the list
      out.replacePersonas.push({ ...p, ...Object.fromEntries(['noMemory', 'stageId', 'order', 'builtin'].map((k) => [k, sameId[k]])), ...(!p.hasArt && sameId.hasArt ? { hasArt: true } : {}) });
      out.reused.push(p.name || 'Character');
      map.set(ch.id, id);
      continue;
    }
    out.addPersonas.push(p);
    out.made.push(p.name || 'Character');
    map.set(ch.id, id);
  }
  const pid = (id) => (id && map.has(id) ? map.get(id) : id);

  // the "you" persona: only when the chat had its own; same id or same name + description → reuse
  let userPersonaId;
  const up = data.userPersona;
  if (up?.id && up.usedByChat !== false) {
    const same = userPersonas.find((u) => u.id === up.id) || userPersonas.find((u) => (u.name || '') === (up.name || '') && (u.description || '') === (up.description || ''));
    if (same) userPersonaId = same.id;
    else {
      const { usedByChat: _u, ...rest } = scrub(up);
      const id = userPersonas.some((u) => u.id === up.id) ? 'u_' + ctx.newId().slice(0, 8) : up.id;
      out.addUserPersonas.push({ ...rest, id });
      userPersonaId = id;
    }
  }

  const src = dropLocal(scrub(data.chat));
  const now = ctx.now ?? Date.now();
  const conv = {
    ...src,
    id: newConvId,
    title: String(src.title || 'Imported chat').slice(0, 80),
    titleSource: src.titleSource || 'user',
    createdAt: clock(src.createdAt) || now,
    updatedAt: clock(src.updatedAt) || clock(src.createdAt) || now,
    personaId: pid(src.personaId),
    messages: src.messages.filter((m) => m && typeof m === 'object').map(readable).map((m) => {
      const x = { ...m, ...(m.personaId ? { personaId: pid(m.personaId) } : {}) };
      if (Array.isArray(m.alts)) x.alts = m.alts.filter((a) => a && typeof a === 'object').map(readable).map((a) => (a.personaId ? { ...a, personaId: pid(a.personaId) } : a));
      for (const k of MSG_LOCAL) delete x[k];
      return x;
    }),
    importedAt: now,
  };
  if (!conv.personaId) delete conv.personaId;
  if (conv.group?.members) conv.group = { ...conv.group, members: conv.group.members.map(pid) };
  for (const k of ['mainId', 'sceneId']) if (conv.group?.[k]) conv.group[k] = pid(conv.group[k]); // its main character and its scenario card (decision 763)
  if (Array.isArray(conv.lorebookIds)) conv.lorebookIds = conv.lorebookIds.map((id) => bookMap.get(id) || id).filter((id) => bookMap.has(id) || lorebooks.some((b) => b.id === id) || out.addLorebooks.some((b) => b.id === id));
  if (userPersonaId) conv.userPersonaId = userPersonaId;
  else delete conv.userPersonaId;
  // what was set for somebody to wear (decision 753) names their id
  if (Array.isArray(src.wear)) conv.wear = src.wear.slice(-60).filter((e) => e && typeof e === 'object').map((e) => ({ ...e, who: e.who === up?.id && userPersonaId ? userPersonaId : pid(e.who) }));
  delete conv.forkOf; // the chat it was forked from is not on this phone
  // its memories and living lorebook have new ids: the replies that made them name those, or undoing one here changed the
  // original's (decision 604)
  const ids = new Map([[data.chat.id, conv.id], ...bookMap]);
  out.memories = (data.memories || []).map((m) => {
    const id = ctx.newMemoryId();
    if (m.id) ids.set(m.id, id);
    return { ...scrub(m), id, conv: conv.id, ...(m.scope && map.has(m.scope) ? { scope: map.get(m.scope) } : {}) };
  });
  // (one a reply dropped is not in the list: it is this chat's own too, decision 725)
  for (const m of memoriesNoted(conv.messages)) if (m?.id && m.conv === data.chat.id && !ids.has(m.id)) ids.set(m.id, ctx.newMemoryId());
  for (const [id, to] of map) ids.set(id, to);
  conv.messages = withOwnIds(conv.messages, ids);
  out.conv = conv;
  return out;
}
