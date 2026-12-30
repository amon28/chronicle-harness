// Decision 746: a copy of a character is removed, and what belonged to it goes to the one that stays: its chats, its
// memories, its place in groups, folders and rules. Ids are unique, so wherever this very id stands, it is meant.
import { sameFact } from './memory.js';

/** Put `to` where the id `from` stands in this data, as a value or a key; in a list only once. → how many were changed */
export function swapId(o, from, to) {
  let n = 0;
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      if (o[i] === from) (o.includes(to) ? o.splice(i--, 1) : (o[i] = to)), n++;
      else if (o[i] && typeof o[i] === 'object') n += swapId(o[i], from, to);
    }
  } else if (o && typeof o === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(o))) {
    for (const k of Object.keys(o)) {
      if (o[k] === from) (o[k] = to), n++;
      else if (o[k] && typeof o[k] === 'object') n += swapId(o[k], from, to);
      if (k === from) (o[to] ??= o[k]), delete o[k], n++;
    }
  }
  return n;
}

/** The settings beside the characters themselves: memories (one both have is there once), folders, rules, the default. */
export function moveInSettings(s, from, to) {
  const has = (s.memories || []).filter((m) => m.scope === to);
  s.memories = (s.memories || []).filter((m) => m.scope !== from || !has.some((h) => h.kind === m.kind && (h.conv || null) === (m.conv || null) && sameFact(h.text, m.text)));
  for (const k of Object.keys(s)) if (!['personas', 'lorebooks'].includes(k)) if (s[k] === from) s[k] = to;
    else if (s[k] && typeof s[k] === 'object') swapId(s[k], from, to);
}
