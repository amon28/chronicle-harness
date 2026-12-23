// What a mod keeps with a point in a chat (mod.state, decision 634): a value is stored with the reply it was set at, and
// read back from the reply on screen upwards. So Retry starts from what held before the reply, a swipe brings back what
// that version made of it, a fork takes its own along, and a deleted reply takes its change with it.
import { MAX_STATE } from './mods.js';

const newId = () => 'm' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
/** A message's name for mods: given when one first needs it; each version of a reply has its own (versions.js). */
export const midOf = (m) => (m.mid ||= newId());
const indexOf = (conv, mid) => (mid ? (conv.messages || []).findIndex((m) => m.mid === mid) : -1);
const own = (o, id) => (o && Object.hasOwn(o, id) ? o[id] : undefined);

/** The reply a value set now belongs to: the one being written or the last one; null before the first (a greeting is not one). */
export const lastReply = (conv) => (conv.messages || []).findLast((m) => m.role === 'assistant' && !m.greeting) || null;

/** What holds for a mod at a reply (mid; without it: at the end of the chat) → its value, or null. before: without the reply's own. */
export function stateAt(conv, id, mid = '', before = false) {
  const l = conv.messages || [];
  const at = indexOf(conv, mid);
  for (let i = at < 0 ? l.length - 1 : at - (before ? 1 : 0); i >= 0; i--) {
    const v = own(l[i].modState, id);
    if (v !== undefined) return structuredClone(v);
  }
  const v = own(conv.modState, id);
  return v === undefined ? null : structuredClone(v);
}

/** Keep a value with that reply (without mid: with the last one, or as what the chat starts with). → did anything change? */
export function keepState(conv, id, value, mid = '') {
  const text = JSON.stringify(value ?? null);
  if (text.length > MAX_STATE) throw new Error(`mod.state holds at most ${MAX_STATE.toLocaleString('en-US')} characters per reply (this is ${text.length.toLocaleString('en-US')}); put what does not belong to one reply in mod.storage`);
  const at = indexOf(conv, mid);
  if (mid && at < 0) throw new Error('That reply is not in the chat any more');
  const msg = at < 0 ? lastReply(conv) : conv.messages[at];
  if (JSON.stringify(stateAt(conv, id, msg ? midOf(msg) : '')) === text) return false;
  const holder = msg || conv;
  // as it was before this reply: nothing is kept with it (most replies change nothing)
  if (msg && JSON.stringify(stateAt(conv, id, midOf(msg), true)) === text) {
    const { [id]: gone, ...rest } = msg.modState; // eslint-disable-line no-unused-vars
    if (Object.keys(rest).length) msg.modState = rest;
    else delete msg.modState;
  } else holder.modState = { ...holder.modState, [id]: JSON.parse(text) };
  return true;
}

/** The note a mod gave the character (mod.roleplay.note): kept the same way, so Retry has the one the reply was written with. */
const noteKey = (id) => 'note:' + id;
export const noteAt = (conv, id, mid = '') => stateAt(conv, noteKey(id), mid) ?? (Object.hasOwn(conv.modNotes || {}, id) ? conv.modNotes[id] : '');
export const keepNote = (conv, id, text, mid = '') => (noteAt(conv, id, mid) === text ? false : keepState(conv, noteKey(id), text, mid));

/** A removed mod's values go with it, also from the versions of a reply that are not shown. → was there any? */
export function dropState(conv, id) {
  let any = Object.hasOwn(conv.modNotes || {}, id);
  if (any) delete conv.modNotes[id];
  const take = (o) => {
    const mine = [id, noteKey(id)].filter((k) => own(o?.modState, k) !== undefined);
    if (mine.length) any = true;
    for (const k of mine) delete o.modState[k];
    if (o?.modState && !Object.keys(o.modState).length) delete o.modState; // (a version and the reply shown can share one)
  };
  const walk = (l) => {
    for (const m of Array.isArray(l) ? l : []) {
      take(m);
      for (const v of [...(m.alts || []), ...(m.versions || [])]) {
        take(v);
        walk(v?.tail);
      }
    }
  };
  take(conv);
  walk(conv.messages);
  return any;
}
