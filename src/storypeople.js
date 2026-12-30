// Who a roleplay's text names (decision 523, owner: "when a character is mentioned in a roleplay. I can tap them to
// view information about them and their image. The window slides from right to left."). The chat's characters, you,
// a card's cast and the lorebook's pictured things are found in a reply by name – the full name, or the first name of
// three letters or more – as whole words in any case. The longest name wins where two overlap ("Midori Aoyama" over
// "Midori").

import { nextAt, standsAlone } from './wordedge.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** A name and its first name (when that is three letters or more and not the whole name). */
export function nameForms(name) {
  const n = clean(name);
  if (n.length < 2) return [];
  const first = n.split(' ')[0];
  return first.length >= 3 && first !== n ? [n, first] : [n];
}

/**
 * The matcher for a list of people: [{ key, names: [..] }] → { find(text) → [{ start, end, key, text }] } – in text
 * order, not overlapping. A name two people share goes to the first one listed (the chat's character before a cast
 * row before a lorebook entry). Regex keys (/…/) and names under 2 letters are left out.
 */
export function mentionMatcher(people) {
  const owner = new Map();
  for (const p of people || [])
    for (const raw of p.names || []) {
      const n = clean(raw);
      if (n.length < 2 || /^\/.*\/[a-z]*$/.test(n)) continue;
      const k = n.toLowerCase();
      if (!owner.has(k)) owner.set(k, p.key);
    }
  if (!owner.size) return { find: () => [] };
  const alts = [...owner.keys()].sort((a, b) => b.length - a.length).map(esc);
  const re = new RegExp(alts.join('|'), 'giu');
  let each = null; // one by one, longest first: the longest may be only the beginning of another word, and a shorter one stand there
  const at = (t, i) => {
    each ||= alts.map((a) => new RegExp(a, 'iuy'));
    for (const r of each) {
      r.lastIndex = i;
      const m = r.exec(t);
      if (m && standsAlone(t, i, i + m[0].length)) return m[0];
    }
    return '';
  };
  return {
    find(text) {
      const out = [];
      const t = String(text || '');
      re.lastIndex = 0;
      for (let m; (m = re.exec(t)); ) {
        const said = standsAlone(t, m.index, m.index + m[0].length) ? m[0] : at(t, m.index);
        re.lastIndex = said ? m.index + said.length : nextAt(t, m.index);
        if (said) out.push({ start: m.index, end: m.index + said.length, key: owner.get(said.toLowerCase()), text: said });
      }
      return out;
    },
  };
}

/** How long ago a name came up: the newest message (index from the end) whose text names it, or -1. */
export function lastMention(messages, names) {
  const m = mentionMatcher([{ key: 'x', names }]);
  for (let i = (messages || []).length - 1; i >= 0; i--) if (m.find(messages[i]?.content).length) return messages.length - 1 - i;
  return -1;
}
