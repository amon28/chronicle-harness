// Chat and Roleplay each remember the chat that is open there (decision 750): switching comes back to it, also after the
// app was closed. A chat is remembered by its id; one with nothing in it yet (it is in no list and not in the database)
// is kept here itself. Its words are its draft in chatstate.js, as any chat's are; what is attached waits in engine.js,
// and is stored for these two and for every chat of the list (store.js, boxFiles). A mark that is wrong or gone leads to a new chat, no further.
import { CARRIED, carryWords, forgetChat, recallChat } from '../chatstate.js';
import { readWords, writeWords } from '../queuestore.js';
import { onRoom } from '../freeroom.js';
import { boxFiles } from '../store.js';
import { chatDeleted, messagesLoaded } from './chatlist.js';
import { $, appMode, convIsRp, defaultPersona, hooks, personaById, state } from './core.js';

const KEY = 'ocm_sides'; // on the disk at once, in one record with the drafts (queuestore.js)
const SIDES = ['chat', 'rp'];
const LONGEST = 300000; // letters of a new chat kept here (a character's greetings can be long: they are made again)
let marks = {}; // side → { id, conv, model, files }: model: what was picked when it was left, files: the start found some for it
let readBack = false; // the last start's are read
let before = []; // the ids of the chats that were open then: what is attached in them is read, also when you are in another one by now
const born = new WeakMap(); // a new chat → { side, personaId } it was begun with
const waits = new WeakMap(); // an empty chat shown while the one asked for is read or unlocked → that one
let auto = null; // { conv, was }: the new chat the app began by itself. Not the one you had open, until you do something in it

/** Nothing said in it yet, by you or a model. */
export const isNew = (c) => messagesLoaded(c) && !c.messages.some((m) => !m.greeting);
const saved = (c) => (state.convs || []).includes(c);
/** The side a chat belongs to: 'chat' or 'rp'. (A new one: where it was begun, unless you gave it to somebody else since.) */
export function sideOf(c) {
  const b = !saved(c) && isNew(c) && !c.group && born.get(c);
  return b && b.personaId === c.personaId ? b.side : convIsRp(c) ? 'rp' : 'chat';
}
/** A new chat was begun here. own: by the app, not by you. */
export function begun(c, { own = false, waitFor = null } = {}) {
  if (c.personaId === defaultPersona().id) born.set(c, { side: appMode, personaId: c.personaId });
  if (waitFor) waits.set(c, waitFor);
  auto = own ? { conv: c, was: shape(c) } : null;
}
/** The chat this empty one stands in for, or undefined. */
export const waitsFor = (c) => c && waits.get(c);
/** It could not be opened (its unlock was cancelled): the empty one is a new chat now. */
export const waitedInVain = (c) => waits.delete(c);
/** Is this chat put aside, for when you come back to its side? Then what belongs to it stays with it, also when it is new. */
export const putBy = (c) => c !== state.current && SIDES.some((s) => marks[s]?.conv === c);

// what makes a new chat yours (not its times, nor what drawing it notes)
const shape = (c) => JSON.stringify({ ...c, updatedAt: 0, createdAt: 0, windowStart: 0 });
const comingTo = new Map(); // a chat → how many things you picked or say in it are still on their way (a file being read, dictation)
/** Something of yours comes into c a moment later: it is yours from now on, also when you switch before it is there. → call it once that is over */
export function comes(c) {
  if (!c) return () => {};
  comingTo.set(c, (comingTo.get(c) || 0) + 1);
  return () => (comingTo.get(c) > 1 ? comingTo.set(c, comingTo.get(c) - 1) : comingTo.delete(c));
}
const untouched = (c) => auto?.conv === c && isNew(c) && !comingTo.has(c) && !(c === state.current && ($('#input').value.trim() || state.pending.length)) && shape(c) === auto.was;

/** The roleplay on the screen is one no more: its character was deleted. It does not take the place of the chat that is open in Chat (decision 763). */
export const strayed = (c = state.current) => !!c && !c.temp && c === state.current && sideOf(c) !== appMode && (c.group?.members?.length ? c.group.members : [c.personaId]).some((id) => !personaById(id));
/** This chat is the open one of its side: written down when that changed. */
export function noteOpen(c = state.current) {
  if (!c || c.temp || waits.has(c) || chatDeleted(c.id) || untouched(c) || strayed(c)) return; // (a temporary chat is never remembered: 588)
  if (auto?.conv === c) auto = null;
  const side = sideOf(c);
  const was = marks[side];
  // (while a switch is under way the selected model is the other side's already)
  marks[side] = { id: c.id, conv: c, model: side === appMode ? state.settings.model || '' : was?.id === c.id ? was.model : '' };
  if (marks[other(side)]?.id === c.id) delete marks[other(side)]; // it went to somebody of the other side
  if (was && was.id !== c.id) displaced(was);
  store();
}
const other = (side) => (side === 'rp' ? 'chat' : 'rp');
/** Another chat is this side's open one now (shared, from a notification…): the words of a new chat nobody can open any more wait for the next. */
function displaced(m) {
  const c = m.conv;
  if (c && !saved(c) && isNew(c) && !c.temp && !chatDeleted(m.id)) hooks.boxToNext?.(m.id);
  if (!keepsFiles(m.id)) dropFiles(m.id);
}
/** The marks of chats that were deleted go, and what was attached in them. */
export function dropDeleted() {
  const gone = SIDES.filter((s) => marks[s] && chatDeleted(marks[s].id));
  for (const s of gone) (dropFiles(marks[s].id), delete marks[s]);
  for (const id of files.keys()) if (chatDeleted(id)) dropFiles(id);
  if (gone.length) store();
}
function store() {
  dropDeleted();
  if (!readBack) return;
  const all = {};
  for (const s of SIDES) if (marks[s]) all[s] = { id: marks[s].id, ...(marks[s].model ? { model: marks[s].model } : {}), ...record(marks[s].conv, marks[s].files) };
  writeWords(KEY, Object.keys(all).length ? JSON.stringify(all) : null);
}
/** A new chat is in no database: what was chosen in it is kept here. */
function record(c, had) {
  if (!c || saved(c) || !isNew(c)) return {};
  const conv = { ...c, ...(c.acp ? { acp: { ...c.acp, sessionId: undefined } } : {}) }; // (an agent's session nothing was said in)
  if (JSON.stringify(conv).length > LONGEST) conv.messages = [];
  return { conv, ...(files.has(c.id) || (!filesBack && had) ? { files: true } : {}) };
}
/** What was open on this side: { conv, model }, or null. */
export function lastOf(side) {
  const m = marks[side];
  if (!m || chatDeleted(m.id)) return null;
  const c = (state.convs || []).find((x) => x.id === m.id) || m.conv;
  return c && sideOf(c) === side ? { conv: c, model: m.model } : null;
}
/** What was open here is this side's no more (its character was deleted): the words of a new chat wait for the next one (decision 763). */
export function notHere(side) {
  const m = marks[side];
  if (!m || lastOf(side)) return;
  delete marks[side];
  displaced(m);
  store();
}
/** A chat by its id, also one put by here that is in no list yet. */
export const findChat = (id) => (state.convs || []).find((x) => x.id === id) || SIDES.map((s) => marks[s]?.conv).find((c) => c?.id === id && !chatDeleted(id));
/** The two chats' messages are read first at a start. */
export const readFirst = () => SIDES.map((s) => (state.convs || []).find((c) => c.id === (marks[s] || stored()[s])?.id)).filter(Boolean);
function stored() {
  try {
    const all = JSON.parse(readWords(KEY) || '{}');
    return all && typeof all === 'object' ? all : {};
  } catch {
    return {};
  }
}

/** At a start, once the words are read back. The chats here that are in no list are returned: their drafts are kept too. */
export function sidesBack() {
  const all = stored();
  for (const s of SIDES) {
    const m = all[s];
    if (!m?.id) continue;
    const inList = state.convs.some((c) => c.id === m.id);
    if (!inList && !(m.conv?.id === m.id && Array.isArray(m.conv.messages) && m.conv.messages.every((x) => x && typeof x === 'object'))) continue; // it was deleted (or the record is damaged)
    before.push(m.id);
    if (marks[s]) {
      if (!inList) carryWords(recallChat(m.id).draft); // you were quicker, with another new chat: these words wait for the next
      continue;
    }
    if (!inList) born.set(m.conv, { side: s, personaId: m.conv.personaId });
    marks[s] = { id: m.id, conv: inList ? null : m.conv, model: m.model || '', ...(m.files ? { files: true } : {}) };
  }
  try {
    wasMoved = JSON.parse(readWords(MOVED) || '[]').filter((id) => typeof id === 'string');
    before.push(...wasMoved);
  } catch {
    // (damaged: as if there were none)
  }
  readBack = true;
  return SIDES.map((s) => marks[s]?.conv).filter((c) => c && !saved(c)).map((c) => c.id);
}
/** These chats of the last start are in no database (a full phone): what was attached there waits for your next new chat (decision 755). */
export const filesToo = (ids) => void before.push(...ids);
/** The new chat with your words in it that was open on this side when the app was closed, if you did nothing yet in the one it started with. */
export function newOneBack() {
  const m = lastOf(appMode);
  return m && !saved(m.conv) && isNew(m.conv) && untouched(state.current) && (recallChat(m.conv.id).draft || marks[appMode].files) ? m : null;
}
export const sidesRead = () => readBack;
export const isUntouched = untouched;
/** Every chat was deleted: what is typed in a new one of the other side stays. */
export const forgetDrafts = () => forgetChat(null, SIDES.map((s) => marks[s]).filter((m) => m?.conv && !saved(m.conv) && !chatDeleted(m.id)).map((m) => m.id));

// ---------- what is attached and not sent, over a restart ----------
const MOST = 30 * 1048576; // in one chat, and twice that in all; more is named, to attach it again
const files = new Map(); // chat id → what is attached there
const whole = new Map(); // chat id → its size, where that is stored and not only its names
const ASIDE = { id: CARRIED, messages: [] }; // what was put aside with its words, for your next new chat
let filesBack = false;
let timer = 0;
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const sizeOf = (a) => (a.src?.length || 0) + (a.text?.length || 0) + (a.bytes?.byteLength || 0) + (a.entries || []).reduce((n, e) => n + (e.data?.byteLength || 0), 0);
const nameOf = (a) => a.name || (a.kind === 'image' ? 'a picture' : a.kind === 'quote' ? 'a quote' : 'a file');
/** A chat of the list, or a new one that is open on its side. */
const keepsFiles = (id) => id === CARRIED || !chatDeleted(id) && (SIDES.some((s) => marks[s]?.id === id) || state.convs.some((c) => c.id === id));
// Files that went along from one chat to another: their old record stays until they are stored in the new one (a full phone may not take them), or you sent them or took them out (decision 755)
const MOVED = 'ocm_moved';
const moved = new Map(); // the chat that is gone → its files
let wasMoved = []; // …at the last start
const stays = (a) => [...moved.values()].some((l) => l.includes(a));
function noteMoved() {
  writeWords(MOVED, moved.size ? JSON.stringify([...moved.keys()]) : null);
}
function movedIsStored() {
  for (const [id, list] of moved) {
    if (list.some((a) => [...files].some(([i, l]) => !storedNow.has(i) && l.includes(a)))) continue;
    moved.delete(id);
    if (!files.has(id)) forgetBox(id);
    noteMoved();
  }
}
const storedNow = new Set(); // the chats whose files are in the database whole
// A bigger list that finds no room leaves the record that is there: its files were safe, and names in its place threw them away (the review of 755)
const NOTE = 'ocm_boxnote'; // chat id → { n: the record it is about, only: which of its files are attached still, names: what is not in it }
const inBox = new Map(); // chat id → { n, list }: the record as it is in the database
const kept = (id) => inBox.get(id)?.list.filter((a) => files.get(id)?.includes(a)) || [];
function notes() {
  try {
    return JSON.parse(readWords(NOTE) || '{}') || {};
  } catch {
    return {};
  }
}
function noteBox(id, note) {
  const all = notes();
  if (!note && !all[id]) return;
  delete all[id];
  if (note) all[id] = note;
  writeWords(NOTE, Object.keys(all).length ? JSON.stringify(all) : null);
}
const forgetBox = (id) => (inBox.delete(id), noteBox(id, null), boxFiles.remove(id).catch(() => {}));
const total = (l) => l.reduce((n, a) => n + sizeOf(a), 0);
function dropFiles(id) {
  if (!files.has(id)) return; // (not read yet: readFiles sees to it)
  const list = whole.has(id) ? files.get(id) : kept(id);
  files.delete(id);
  const now = [...hooks.yourFiles(), ...hooks.asideFiles(), ...[...files.values()].flat()];
  if (!chatDeleted(id) && list.some((a) => now.includes(a))) (moved.set(id, list), noteMoved()); // they went along to another chat
  const room = whole.delete(id);
  storedNow.delete(id);
  if (!moved.has(id)) forgetBox(id);
  if (room) putAgain();
}
/** What there was no room for: next to the others, or on a full phone (decision 751). → when it is stored */
const putAgain = () => Promise.all([...files].filter(([i, l]) => !whole.has(i) && typeof l[0] === 'object' && fits(i, l)).map(([i, l]) => putFiles(i === CARRIED ? ASIDE : findChat(i), l)));
onRoom(putAgain);
const fits = (id, list) => total(list) <= MOST && total(list) + [...whole].reduce((n, [i, size]) => (i === id ? n : n + size), 0) <= 2 * MOST;
const sent = new Map(); // chat id → what went with messages a full phone did not take: it stays here as long as their words wait (decision 755)
/** → those of them that are stored nowhere. */
export function filesSent(id, list) {
  const here = list.filter((a) => (whole.has(id) ? files.get(id)?.includes(a) : kept(id).includes(a)) || stays(a));
  if (here.length) sent.set(id, [...new Set([...(sent.get(id) || []), ...here])]);
  return list.filter((a) => !here.includes(a));
}
/** Their messages are saved, or were deleted again. No list: all of this chat's. */
export function filesDone(id, list = sent.get(id)) {
  if (!sent.has(id)) return;
  const rest = sent.get(id).filter((a) => !list.includes(a));
  if (rest.length) sent.set(id, rest);
  else sent.delete(id);
  if (state.current?.id === id) return hooks.attachedChanged();
  // (you are in another chat by now: nobody else looks at this one's)
  const left = (files.get(id) || []).filter((a) => rest.includes(a) || !list.includes(a));
  if (!left.length) dropFiles(id);
  else if (!same(files.get(id), left)) putFiles(findChat(id), left);
}
/** This is attached in c now. */
export function keepFiles(c, list) {
  if (sent.has(c?.id)) list = [...sent.get(c.id), ...list.filter((a) => !sent.get(c.id).includes(a))];
  if (!c || c.temp || !filesBack || !keepsFiles(c.id) || same(files.get(c.id) || [], list)) return;
  if (!list.length) return dropFiles(c.id);
  putFiles(c, [...list]);
  store();
}
function putFiles(c, list) {
  if (!c) return;
  files.set(c.id, list);
  storedNow.delete(c.id);
  const at = messagesLoaded(c) ? c.messages.findLast((m) => m.role === 'user')?.at || 0 : Date.now(); // what went out later than this may have taken some of it along (engine.js, notSentYet)
  const names = { at, names: list.filter((a) => !stays(a)).map(nameOf) };
  const all = fits(c.id, list);
  if (all) whole.set(c.id, total(list));
  else whole.delete(c.id);
  const n = Date.now() + Math.random();
  const now = () => {
    if (all && (files.has(c.id) || moved.has(c.id))) inBox.set(c.id, { n, list });
    else inBox.delete(c.id);
    if (files.get(c.id) !== list) return;
    noteBox(c.id, null);
    if (all) (storedNow.add(c.id), movedIsStored());
  };
  return boxFiles.put(c.id, all ? { at, list, n } : names).then(now).catch(() => {
    if (files.get(c.id) !== list) return; // sent or taken out meanwhile
    whole.delete(c.id);
    const old = inBox.get(c.id), stay = kept(c.id);
    if (stay.length) return noteBox(c.id, { n: old.n, only: stay.map((a) => old.list.indexOf(a)), names: list.filter((a) => !stay.includes(a) && !stays(a)).map(nameOf) });
    return boxFiles.put(c.id, names).then(() => (inBox.delete(c.id), noteBox(c.id, null))).catch(() => {});
  });
}
/** What is attached changed: stored a moment later (a sent message is in its chat by then). */
hooks.attachedChanged = () => {
  clearTimeout(timer);
  timer = setTimeout(keepFilesNow, 600);
};
function keepFilesNow() {
  clearTimeout(timer);
  if (!filesBack) return;
  noteOpen();
  keepFiles(state.current, hooks.yourFiles());
  keepFiles(ASIDE, hooks.asideFiles());
  movedIsStored();
}
document.addEventListener('visibilitychange', () => document.hidden && keepFilesNow());
/** At a start. give(id, record): puts them with their chat. The open chats' first. */
export async function readFiles(give) {
  const all = await boxFiles.ids().catch(() => []);
  for (const id of new Set([...before, ...all.filter(keepsFiles)])) {
    const { at = 0, list: every, names, n } = (await boxFiles.get(id).catch(() => null)) || {};
    const note = notes()[id];
    const about = note && Array.isArray(every) && note.n === n && Array.isArray(note.only) ? note : null; // (else of a record that is gone)
    const list = about ? about.only.map((i) => every[i]) : every;
    const found = [list, names].find(Array.isArray)?.filter(Array.isArray(list) ? (a) => typeof (a?.kind === 'image' ? a.src : a?.kind === 'quote' ? a.text : a?.name) === 'string' : (n) => typeof n === 'string');
    if (!found?.length || chatDeleted(id)) continue;
    if (Array.isArray(list)) (whole.set(id, total(found)), inBox.set(id, { n, list: every }));
    files.set(id, found); // (only names: they go once something else, or nothing, is attached)
    if (Array.isArray(list) && !findChat(id)) moved.set(id, found);
    else if (Array.isArray(list)) storedNow.add(id);
    give(id, { at, moved: wasMoved.includes(id), ...(Array.isArray(list) ? { list: found, ...(about?.names?.length ? { names: about.names } : {}) } : { names: found }) });
  }
  for (const id of files.keys()) if (!keepsFiles(id)) (files.delete(id), whole.delete(id));
  if (state.convs.length) await Promise.all(all.filter((id) => !keepsFiles(id) && !moved.has(id)).map((id) => forgetBox(id))); // (before anything new is stored)
  filesBack = true;
  noteMoved();
  hooks.attachedChanged();
}
