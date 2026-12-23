// A roleplay on Claude Code sends what each reply needs with the message (decision 305): world info, the author's note,
// the preset's note, the post-history instructions. Claude Code keeps every message in its session, so a copy of all
// of it went into the context with every message – about 2,000 tokens a turn in a real chat, most of its context after
// a hundred turns. Now a part that has not changed since the session last got it is not sent again; a short line says
// it still applies, and a full copy goes again every few messages so it stays near the end (decision 403). Pure.

/** Turns between full copies of an instruction that has not changed (the default; Settings can change it, decision 417). */
export const FULL_EVERY = 10;
/** Turns before a world-info entry that is still triggered is given again (the default). */
export const WORLD_EVERY = 8;

/**
 * The setting "send the unchanged context again" (decision 417) → { every, worldEvery } in messages: 'always' (every
 * message, as before decision 403), a number of messages (world info a little more often, as by default: 10 → 8), or
 * 'never' (only when it changes – and after a new session or a compaction, as always).
 */
export function repeatEvery(v) {
  if (v === 'always') return { every: 1, worldEvery: 1 };
  if (v === 'never') return { every: Infinity, worldEvery: Infinity };
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 1) return { every: FULL_EVERY, worldEvery: WORLD_EVERY };
  return { every: n, worldEvery: n === FULL_EVERY ? WORLD_EVERY : Math.max(1, Math.round(n * 0.8)) };
}
/** A part shorter than this always goes: repeating it costs little, and leaving it out saves nothing. */
export const SMALL = 300;

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36) + ':' + s.length;
};

/**
 * turn: { pieces: { before: [{ k, t, label? }], after: [{ k, t, label? }] } } – world info pieces have k 'world'.
 * A piece may say `always: true` (sent with every message, however long) or `once: true` (a fact or a sheet: sent when it
 * is new or changed and never again, however short, and not named among what is still in force – decision 608). Pieces
 * with the same `head` that go are put together under it.
 * sent: what this session got so far, { sid, n, seen: { key: { h, at } } } (null: nothing yet).
 * → { before, after, next, left } – the text to send, the record to keep once the message really went (`next`), and
 *   how many parts were left out (`left`).
 */
export function trimTurn(turn, sent, sid, { every = FULL_EVERY, worldEvery = WORLD_EVERY } = {}) {
  const same = sent && sent.sid === sid;
  const n = (same ? sent.n || 0 : 0) + 1;
  const seen = same ? { ...(sent.seen || {}) } : {};
  let left = 0;
  const sentNow = new Set(); // the parts in this turn (sent or left out)
  const pick = (list = []) => {
    const blocks = [];
    const under = new Map(); // heading → its block: the heading and what is sent under it
    const gone = [];
    let worldGone = 0;
    for (const p of list) {
      const text = String(p.t || '').trim();
      if (!text) continue;
      const h = hash(text);
      const key = p.k === 'world' ? 'world:' + h : p.k;
      const prev = seen[key];
      const due = p.always || !prev || prev.h !== h || (!p.once && (text.length < SMALL || n - prev.at >= (p.k === 'world' ? worldEvery : every)));
      sentNow.add(key);
      if (!due) {
        if (p.once) continue;
        if (p.k === 'world') worldGone++;
        else gone.push(p.label || p.k);
        continue;
      }
      seen[key] = { h, at: n };
      const head = p.k === 'world' ? '[World info for this moment]' : p.head;
      if (!head) blocks.push(text);
      else if (under.has(head)) under.get(head).push(text);
      else {
        under.set(head, [head, text]);
        blocks.push(under.get(head));
      }
    }
    left += gone.length + worldGone;
    const still = [gone.length ? gone.join(', ') : '', worldGone ? `${worldGone} world-info entr${worldGone === 1 ? 'y' : 'ies'}` : ''].filter(Boolean);
    if (still.length) blocks.push(`(Still in force, as given in an earlier message and unchanged since: ${still.join(' and ')}.)`);
    return blocks.map((b) => (Array.isArray(b) ? b.join('\n') : b)).join('\n\n');
  };
  // world info first, as one block, then the rest in their order
  const before = pick(turn?.pieces?.before);
  const after = pick(turn?.pieces?.after);
  // the record stays small: a part not in this turn that was last given long ago is forgotten (it goes again if it
  // comes back). One still in the turn is kept, so "only when it changes" never sends it again unchanged.
  for (const [k, v] of Object.entries(seen)) if (n - v.at > 50 && !sentNow.has(k)) delete seen[k];
  return { before, after, next: { sid, n, seen }, left };
}
