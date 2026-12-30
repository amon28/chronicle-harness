// A second copy of the chats, beside the app's database (decision 758). Chromium deletes the whole database by itself when the phone is nearly
// full (evictrule.js), or when it finds damage in it. The copy is in files of the app's own that Chromium knows nothing of (SecondCopyPlugin.java:
// the folder Android puts in no backup), one packed file for each chat, for the settings (characters, personas, lorebooks, memories…), for each
// character's picture and each transcript, and one for the photos you attached in a chat (decision 761). The other pictures and files of chats are not in it.
//
// Each change leaves a mark in the database, in the same moment as the change (store.js); the mark is in the file's name. So what the copy
// does not have yet is known after any kill, and what is in the copy, not in the database, and was not deleted by you, was lost: it comes back.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { BIG, LATE, LEAST, MOST_WAIT, PICS, chatOf, compare, copyLine, fileKey, fileName, firstOf, fits, inOrder, isPics, noPlace, picsOf, readName, shed, waitFor, withPics } from './copyrule.js';
import { freeSpace } from './freeroom.js';

const native = Capacitor.isNativePlatform() ? registerPlugin('SecondCopy') : null;
const plugin = () => (typeof CompressionStream === 'undefined' || typeof Worker === 'undefined' ? null : globalThis.__ocmSecondCopy || native);
/** Is there one? Not in a browser. */
export const copyOn = () => !!plugin();

/** A call to Android, not waited for without end: one lost answer held back the whole start, or all writing after it. */
let deaf = false; // it did not answer: the next calls wait shorter
async function phone(op, m, ms = 15000) {
  let timer;
  try {
    const r = await Promise.race([plugin()[op](m), new Promise((_, no) => (timer = setTimeout(() => ((deaf = true), no(new Error('Android did not answer'))), globalThis.__ocmCopyAnswer ?? (deaf ? Math.min(ms, 5000) : ms))))]);
    deaf = false;
    return r;
  } finally {
    clearTimeout(timer);
  }
}

let last = 0;
/** The mark of a change: later than all before it, and than was, the one that stands there (the phone's clock can be set back). */
export const nextStamp = (was = 0) => (last = Math.max(Date.now(), last + 1, was + 1));

let uses = null; // the database's side: { open, look, put, note, forget, whole, waits, anew } (store.js)
export const copyUses = (x) => void (uses = x);
let page = { busy: () => false, newest: () => () => 0, noKeys: () => false, temp: () => [] }; // the page's (app/lostdata.js)

let files = null; // key → { stamp, size, at: written in this run }, as they are on the disk; null: not read yet
const due = new Map(); // key → { first, at, since }: changed, and not in the copy yet (since: how long already, over the starts)
const never = new Map(); // key → 'big' (too big) or 'full' (no place for it): only what the copy had of it before
const gen = new Map(); // key → how often it was deleted: what was read before that is not written after it
let allGen = 0;
let started = false;
let left = []; // lost chats that wait in the copy for room
let total = 0;
let installed = 0; // when Android installed the app last
/** The chats in the copy without photos that they have: no place, or not written. The marks tell only of the words, so these are kept outside the database, and looked at again when there is room. */
const LACK = 'ocm_copyNoPhotos';
let lack = null;
function lacks(chat, on) {
  try {
    lack ||= new Set(JSON.parse(localStorage.getItem(LACK) || '[]'));
  } catch {
    lack ||= new Set();
  }
  if (!chat || lack.has(chat) === on) return lack;
  on ? lack.add(chat) : lack.delete(chat);
  try {
    localStorage.setItem(LACK, JSON.stringify([...lack]));
  } catch {
    /* full: then they come with the next change of the chat */
  }
  return lack;
}
let looked = () => {}; // (startCopy)
const genOf = (key) => `${allGen} ${gen.get(key) || 0}`;

// ---------- the worker ----------
let worker = null;
let rest = null;
let n = 0;
const asked = new Map();
function ask(op, m) {
  clearTimeout(rest);
  if (!worker) {
    worker = new Worker(new URL('./secondcopy.worker.js', import.meta.url), { type: 'module' });
    const over = (why) => {
      worker?.terminate();
      worker = null;
      for (const { no } of asked.values()) no(new Error(why));
      asked.clear();
    };
    worker.onmessage = ({ data }) => {
      const a = asked.get(data.id);
      asked.delete(data.id);
      if (data.error) a?.no(Object.assign(new Error(data.error), { bad: data.bad }));
      else a?.yes(data.value);
      if (!asked.size) rest = setTimeout(() => over('ended'), 30000); // (it holds a connection and a few MB)
    };
    worker.onerror = (e) => over(e?.message || 'The worker stopped');
  }
  return new Promise((yes, no) => {
    asked.set(++n, { yes, no });
    worker.postMessage({ id: n, op, ...m });
  });
}

// ---------- writing ----------
async function list() {
  const r = await phone('list');
  total = r.total || total;
  installed = r.installed || installed;
  const out = new Map();
  const old = [];
  for (const f of r.files || []) {
    const x = readName(f.name);
    if (!x) continue;
    const was = out.get(x.key);
    if (was) old.push(fileName(x.key, Math.min(was.stamp, x.stamp))), isPics(x.key) && lacks(chatOf(x.key), true); // closed between writing the new one and deleting the old one (which photos are the new ones no name tells)
    if (!was || was.stamp < x.stamp) out.set(x.key, { stamp: x.stamp, size: f.size });
    if (!isPics(x.key)) last = Math.max(last, x.stamp);
  }
  if (old.length) phone('remove', { names: old }).catch(() => {});
  return out;
}
let timer = null;
let timerAt = Infinity;
function plan() {
  if (!started || !due.size) return;
  const at = Math.min(...[...due.values()].map((d) => d.at));
  if (timer && timerAt <= at) return;
  clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => ((timer = null), (timerAt = Infinity), work()), Math.min(MOST_WAIT, Math.max(0, at - Date.now()))); // (the phone's clock may be put back: a month is more than a timer can hold, and it ran without end)
}
const wait = (key, ms, first, since) => (due.set(key, { first, at: Date.now() + ms, since }), plan());
/** It changed, and is in the database so. */
export function copyChanged(key) {
  if (!plugin() || !fileKey(key)) return;
  const now = Date.now();
  const { first = now, since = now } = due.get(key) || {};
  due.set(key, { first, since: Math.min(since, now), at: Math.min(now + (globalThis.__ocmCopySoon ?? waitFor(key, files?.get(key)?.size)), first + MOST_WAIT) });
  plan();
}
/** You delete these: gone from the copy at once, also what is being written just now. (Java does one call after another) */
export function copyDropped(keys) {
  if (!plugin()) return;
  keys = withPics(keys);
  for (const k of keys) {
    gen.set(k, (gen.get(k) || 0) + 1);
    due.delete(k);
    never.delete(k);
    files?.delete(k);
    lacks(k, false);
  }
  phone('remove', { keys: keys.map(fileKey).filter(Boolean) }).catch((e) => console.warn('second copy: not deleted', e)); // (the next start does it: compare)
}
export function copyDroppedChats() {
  if (!plugin()) return;
  allGen++;
  for (const m of [due, files, never, lacks()]) if (m) for (const k of [...m.keys()]) if (chatOf(k).startsWith('chat:')) m.delete(k);
  phone('remove', { keys: ['c', 'p'] }).catch((e) => console.warn('second copy: not deleted', e));
}

/** Replace: the chats are the backup's now. What waited in the copy for room goes too. */
export async function copyReplaced(ids) {
  if (!plugin()) return;
  const mine = files || (await list());
  const go = [...mine.keys()].filter((k) => k.startsWith('chat:') && !ids.has(k.slice(5)));
  if (go.length) copyDropped(go);
}

const room = async () => {
  const free = await freeSpace();
  const used = free && free < 4096 * 1048576 ? (await navigator.storage?.estimate?.().catch(() => null))?.usage : undefined; // (far from the border it does not matter)
  return { free, used, total };
};
/** Would the chats' words, the characters and the settings come back from the copy as they are now? null: not looked yet. false: no copy (a browser), Android gives no answer, or something waits for longer than LATE to go in (no room, too big, the first copy not done). */
export function copyGood() {
  if (!plugin() || failed) return false;
  if (!started) return null;
  const words = (k) => k === 'settings' || k.startsWith('chat:');
  return ![...never.keys()].some(words) && ![...due].some(([k, d]) => words(k) && d.since < Date.now() - LATE);
}
let failed = false;
/** What is in the copy and what is not, in words. mb: bytes → words */
export const copySays = (mb) => (plugin() && (files || failed) ? copyLine(files || new Map(), never, copyGood(), mb, working && !deaf) : '');
/** What waits in the copy is nowhere else: it goes last. */
const newest = () => {
  const at = page.newest();
  return (k) => (left.includes(chatOf(k)) ? Infinity : at(chatOf(k)));
};
let working = false;
async function work() {
  if (working || !files) return;
  working = true;
  const age = newest(); // (once: it looks through all chats)
  try {
    for (;;) {
      const now = Date.now();
      for (const [k, d] of due) if (d.at <= now && d.first + MOST_WAIT > now && page.busy(k)) d.at = now + 15000; // a reply is being written there
      for (const k of left) if (due.get(k)?.at <= now) due.get(k).at = now + 65000; // an older one came from a backup, and the newer one waits in this file still
      const key = firstOf([...due].filter(([, d]) => d.at <= now).map(([k]) => k), age);
      if (!key) break;
      const free = await freeSpace();
      if ((free && free < LEAST) || !uses.open()) {
        for (const d of due.values()) d.at = Math.max(d.at, now + 60000);
        break;
      }
      const d = due.get(key);
      if (!d) continue; // deleted while Android was asked
      due.delete(key);
      await one(key, age).catch((e) => {
        console.warn('second copy', key.split(':')[0], e?.message || e);
        if (!due.has(key)) wait(key, 120000, d.first + 120000, e?.wordsIn ? Infinity : d.since);
        else if (!e?.wordsIn) due.get(key).since = d.since;
      });
      await new Promise((r) => (document.hidden || typeof requestIdleCallback !== 'function' ? setTimeout(r, 5) : requestIdleCallback(() => r(), { timeout: 200 })));
    }
    await lighter();
  } finally {
    working = false;
    looked();
    plan();
  }
}
async function one(key, age) {
  const g = genOf(key), was = files.get(key), isChat = key.startsWith('chat:');
  if (!was && (isChat || key.startsWith('art:')) && noPlace(key, files, age)) return void never.set(key, 'full');
  // a chat with a new picture at each step: its photos not more often than waitFor would have it, the words do not wait for them
  const pics = isChat && files.get(picsOf(key)), pause = !document.hidden && pics?.at ? pics.at + pics.size / 50 - Date.now() : 0;
  const r = await ask('pack', { key, noKeys: page.noKeys(), temp: page.temp(), photos: pics?.stamp, noPhotos: pause > 0 });
  if (!r || g !== genOf(key)) return;
  // the photos first: closed between the two, the words are still to be written, and this is looked at again. (None without their words)
  const photosLate = isChat && r.photos && r.data && fits(key, r.size, files, age).ok ? await photos(key, r.photos, age, g, pause).then(() => null, (e) => e) : null;
  if (g !== genOf(key)) return;
  if (was?.stamp !== r.stamp || was.size !== r.size) await words(key, r, age, g); // (the same mark and another size: changed by a version of the app that leaves no marks)
  if (photosLate) throw Object.assign(photosLate, { wordsIn: true }); // once more later
}
async function words(key, r, age, g) {
  never.delete(key);
  if (!r.data) return void (never.set(key, 'big'), console.warn('second copy: too big', key.split(':')[0], r.size));
  const f = fits(key, r.size, files, age, key.startsWith('art:') ? await room() : {});
  if (g !== genOf(key)) return;
  if (!f.ok) {
    never.set(key, 'full');
    return;
  }
  if (f.drop.length) f.drop.forEach((k) => isPics(k) || never.set(k, 'full')), evict(f.drop);
  await write(key, r, g);
}
/** The photos of a chat, when they are others than those in the copy. No place for them: what was there of them stays. */
async function photos(chat, p, age, g, pause) {
  const key = picsOf(chat), same = (files.get(key)?.stamp || 0) === p.stamp;
  lacks(chat, !same && !!p.stamp); // (until they are in)
  if (same) return;
  if (!p.stamp) return void remove([key]);
  if (!p.data) return due.has(chat) ? undefined : wait(chat, pause, Date.now(), Infinity);
  const f = fits(key, p.size, files, age, await room());
  if (!f.ok || g !== genOf(chat)) return;
  if (f.drop.length) evict(f.drop);
  await write(key, p, g, chat);
  lacks(chat, false);
}
/** Photos that are not in the copy, and for which there is place now, or an older chat's photos stand in it: the chats used last first, each counted as PICS (they surely fit then; else it would go round and round). */
async function photosAgain() {
  const mine = [...lacks()].filter((k) => files.has(k) && !due.has(k));
  if (!mine.length) return;
  const now = await room(), age = newest(), then = new Map(files);
  if (now.free && now.free < LEAST + PICS) return;
  for (const k of inOrder(mine, age)) {
    if (due.has(k) || !fits(picsOf(k), PICS, then, age, now).ok) continue;
    then.set(picsOf(k), { size: PICS });
    wait(k, 0, Date.now(), Infinity);
  }
}
async function write(key, r, g, chat = key) {
  const w = await phone('put', { name: fileName(key, r.stamp), data: r.data, least: LEAST }, 120000);
  total = w?.total || total;
  if (g === genOf(chat)) files.set(key, { stamp: r.stamp, size: r.size, at: Date.now() });
}
const remove = (keys) => {
  keys = withPics(keys);
  for (const k of keys) files.delete(k);
  return phone('remove', { keys: keys.map(fileKey) }).then(() => true, () => false);
};
/** For want of place, not because they are gone from the chat. */
const evict = (keys) => (keys.forEach((k) => isPics(k) && lacks(chatOf(k), true)), remove(keys));
/** Pictures go when Chromium would delete the database only for the room they take. */
async function lighter() {
  if (files && [...files.keys()].some((k) => k.startsWith('art:') || isPics(k))) {
    const now = await room();
    const go = shed(new Map([...files].filter(([k]) => !left.includes(chatOf(k)))), now, newest()); // (what waits is nowhere else)
    if (go.length) evict(go);
  }
}

/** After the start: what the copy does not have yet is written, bit by bit; what the database lost comes back. x: the page's side; back(news, first): something came back, at once or only now that there is room. */
export async function startCopy(x, back) {
  if (!plugin() || started) return;
  page = { ...page, ...x };
  failed = true; // (until it has answered)
  files = await list();
  const db = await uses.look(); // (it cannot be read: nothing is touched)
  last = Math.max(last, db.allGone, ...db.marks.values());
  const c = compare({ files, ...db, installed });
  const inIt = new Set(files.keys());
  const dropped = !c.drop.length || (await remove(c.drop));
  const old = [...db.marks].filter(([k, s]) => s < 0 && (dropped || !inIt.has(k))).map(([k]) => k); // (a file Android could not delete keeps the mark: without it the chat would be "lost" at the next start)
  if (old.length) await uses.forget(old).catch(() => {});
  started = true;
  failed = false;
  for (const k of c.write) due.set(k, { first: Date.now(), at: Date.now(), ...due.get(k), since: files.has(k) ? db.marks.get(k) || 0 : 0 });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const d of due.values()) d.at = 0; // Android may end the app now
    plan();
    if (!document.hidden) lighter().catch(() => {});
  });
  setInterval(() => document.hidden || lighter().then(photosAgain).catch(() => {}), 5 * 60000);
  plan();
  left = [...new Set([...c.lost, ...c.check, ...left])].filter((k) => files.has(k)); // (and what waits since the start, if a backup brought an older one of it meanwhile)
  // noted when all of it was looked at: closed before that, what an older version changed was not seen any more, and stayed old in the copy
  let ready = db.whole === (installed || 1) ? null : false;
  looked = () => {
    if (!ready || (db.whole && (working || c.write.some((k) => due.has(k))))) return;
    ready = null;
    uses.whole(installed || 1).catch(() => {});
  };
  const again = async (first) => {
    left = left.filter((k) => files.has(k)); // (not what you deleted or replaced meanwhile)
    if (!first && left.length && document.hidden) return void setTimeout(again, 60000, false);
    if (left.length) {
      if (first) await sayLater(left.filter((k) => !c.check.includes(k)));
      const r = await bring(left);
      const yours = r.settings === true && uses.waits(); // the page began without them
      if (first && !r.chats && !r.bad && !yours) await uses.note(null).catch(() => {});
      left = r.waiting.filter((k) => files.has(k));
      if (r.chats || r.bad || r.over || yours) back?.({ ...r, yours }, first);
      if (yours) return;
      plan();
    }
    if (!left.includes('settings')) uses.anew();
    if (left.length) setTimeout(again, 60000, false);
    else if (dropped && ready === false) (ready = true), looked();
  };
  await again(true);
  photosAgain().catch(() => {});
}

// ---------- bringing back ----------
/** Puts these files into the database, where it has nothing under that key, or an older one of the chat. → { of, chats, over, bad, waiting, settings } (chats, bad: how many chats; over: how many took the place of an older one; settings: true, false: damaged, or what to go on with when they could not be stored) */
async function bring(keys, step) {
  // the settings last: while they are missing, the next start goes on here. But for a very big chat: did it take more memory than there is, each start would end at it, before the app is there
  const big = (k) => k !== 'settings' && files.get(k)?.size > BIG;
  const order = [...inOrder(keys.filter((k) => k !== 'settings' && !big(k)), (k) => files.get(k)?.stamp), ...keys.filter((k) => k === 'settings'), ...keys.filter(big)];
  const isChat = (k) => k.startsWith('chat:');
  const out = { of: order.filter(isChat).length, chats: 0, over: 0, bad: 0, waiting: [], settings: null };
  const read = async (key) => {
    const f = files.get(key);
    if (!f) return null;
    const file = async (k, x) => (await phone('get', { name: fileName(k, x.stamp) }, 20000)).data;
    const pk = picsOf(key), p = key.startsWith('chat:') && files.get(pk);
    const twice = (get) => get().catch(() => new Promise((r) => setTimeout(r, 300)).then(get));
    const get = async () => ask('unpack', { key, data: await file(key, f), photos: p ? await twice(() => file(pk, p)).catch((e) => (deaf ? Promise.reject(e) : null)) : undefined }); // (photos Android cannot read: the words come without them)
    return { key, stamp: f.stamp, value: await twice(get) };
  };
  let full = false;
  let next = null;
  for (let i = 0; i < order.length; i++) {
    const key = order[i];
    if (full && key !== 'settings') {
      out.waiting.push(key);
      continue;
    }
    const mine = next || read(key);
    next = !full && order[i + 1] ? read(order[i + 1]) : null; // (the next one is unpacked while this one is stored)
    next?.catch(() => {});
    let r;
    try {
      r = await mine;
    } catch (e) {
      if (e?.bad) {
        remove([key]); // damaged: it costs only itself
        if (isChat(key)) out.bad++;
        if (key === 'settings') out.settings = false;
      } else out.waiting.push(key);
      if (deaf) [full, next] = [true, null]; // not each of 400 chats waited for in vain
      continue;
    }
    if (!r) continue; // deleted meanwhile
    try {
      const did = files.has(key) ? await uses.put(key, r.value, r.stamp, key === 'settings' && (!started || uses.waits()) && { of: out.of, chats: out.chats, bad: out.bad, waiting: out.waiting, settings: true }) : ''; // ('': there already, or deleted meanwhile)
      if (did === 'over') out.over++;
      else if (isChat(key) && did) {
        out.chats++;
        step?.(out.chats, out.of);
      }
      if (key === 'settings') out.settings = true;
    } catch (e) {
      if (key === 'settings' && !uses.waits()) out.settings = r.value;
      else out.waiting.push(key);
      full = true;
      next = null;
    }
  }
  return out;
}
/** Noted before it begins: closed halfway, or before you were told, the next start tells you. */
const sayLater = (keys) => {
  const of = keys.filter((k) => k.startsWith('chat:')).length;
  return of ? uses.note({ of, chats: 0, bad: 0, waiting: [], settings: true }).catch(() => {}) : null;
};
/** At a start without settings in the database (store.js), before anything is written to it: null when there is no copy (a new phone, "Clear data"). step(n, of): of 0: Android has not answered yet. */
export async function bringBack(step) {
  if (!plugin()) return null;
  const slow = setTimeout(() => step?.(0, 0), 1500);
  files = await list().finally(() => clearTimeout(slow));
  if (!files.size) return (files = null);
  const db = await uses.look();
  const { lost } = compare({ files, ...db, installed });
  const r = lost.length ? await bring(lost, step) : null;
  files = null; // (read again by startCopy)
  left = r?.waiting || [];
  return r;
}
/** The database was thrown away while the app runs, and what the page still has is in the new one: the rest. */
export async function bringRest() {
  if (!plugin()) return null;
  files ||= await list();
  const { lost } = compare({ files, ...(await uses.look()) });
  await sayLater(lost);
  return bring(lost);
}
