// The versions of a reply (retry, swipe ‹ ›) and what has to follow when a chat is cut back to an earlier message.

// decision 473: a version keeps its own pictures (pics: minutes each on the phone, lost on Retry) and its own Claude Code
// parts (acpParts: a swiped-back reply sent the newest one's text to a new session, and Continue showed it again)
// and the pictures and voice clips shown under it ('Picture this', what Claude Code showed): a retry dropped them
export const ALT_FIELDS = ['content', 'reasoning', 'rounds', 'usage', 'model', 'personaId', 'ctx', 'memoryNotes', 'error', 'at', 'cut', 'memoryLog', 'learnRange', 'storyNote', 'storyLog', 'trackerLog', 'checkpoint', 'acpEnd', 'acpUnsent', 'outside', 'pics', 'acpParts', 'anthropic', 'oaiReasoning', 'reasoningKey', 'fallbackFrom', 'paused', 'backFrom', 'loreChanges', 'loreRange', 'stage', 'modState', 'mid', 't', 'star', 'tr', 'mood', 'council', 'shownImages', 'shownClips', 'picAsk', 'picOk'];
export const altSnapshot = (m) => Object.fromEntries(ALT_FIELDS.map((k) => [k, m[k]]));

const list = (v) => (Array.isArray(v) ? v : []); // (an imported file may hold anything)
/** A message's other versions: a reply's (alts: retried) and yours (versions: edited). */
export const versionsOf = (m) => [...list(m?.alts), ...list(m?.versions)].filter((v) => v && typeof v === 'object' && v !== m);
/** The later messages kept with a version ("swipe ‹ to bring them back"); each may have versions of its own. */
export const tailOf = (v) => list(v?.tail);

/**
 * A retried reply carries the versions before it (and the messages kept with them) from its first moment (decision 603).
 * They were put on it only once it was finished: if Android closed the app before that, the old reply and every later
 * message were gone. Its own place is the last one, empty until keepShown fills it. → the fields for the new message
 */
export const olderVersions = (alts) => (alts?.length ? { alts: [...alts, {}], altIndex: alts.length, ...(alts.shown < alts.length - 1 ? { altWas: alts.shown } : {}) } : {});
/**
 * The versions of a reply that is about to be written again: the one on screen as it is now, with the later messages kept
 * with it. .shown: which that is – you may have gone back to an older one (altWas on the new message, until it is over).
 */
export function versionsBefore(last, tail = []) {
  const alts = [...(last.alts || [])];
  const shown = last.altIndex ?? 0;
  alts[shown] = { ...altSnapshot(last), tail: tail.length ? tail : undefined };
  return Object.assign(alts, { shown });
}

/** The version on screen, as the message is now, written into its place among the versions. */
export function keepShown(msg) {
  if (msg?.alts) msg.alts[msg.altIndex ?? 0] = altSnapshot(msg);
  delete msg?.altWas;
  delete msg?.was;
  return msg;
}
/** A reply is about to go on (▶ Continue, Resume): what it is now, for a copy of the chat made meanwhile. One with versions has that among them. */
export function noteWas(msg) {
  if (!msg.alts) msg.was = { content: msg.content, reasoning: msg.reasoning, cut: msg.cut, error: msg.error, rounds: msg.rounds?.length || 0, parts: msg.acpParts?.length || 0 };
}

/**
 * The messages of a chat for a copy of it, while a reply is being written: that one stays out – but a reply written
 * again is in the copy as it was before, with the later messages kept with it (decision 720: neither was in it). One
 * that is being continued (its own place among the versions is not empty, or .was) is in it as it was when that began.
 */
export function settledMessages(messages) {
  return messages.flatMap((m) => {
    if (!m.streaming) return [m];
    if (m.was) {
      const { streaming: _s, live: _l, note: _n, was, ...now } = m;
      const { content, reasoning, cut, error, rounds, parts } = was;
      return [{ ...now, content, reasoning, cut, error, ...(m.rounds ? { rounds: m.rounds.slice(0, rounds) } : {}), ...(m.acpParts ? { acpParts: m.acpParts.slice(0, parts) } : {}) }];
    }
    const full = (a) => !!a && Object.values(a).some((v) => v !== undefined);
    const all = list(m.alts);
    const goesOn = full(all[m.altIndex]);
    const shown = goesOn ? all[m.altIndex] : full(all[m.altWas]) ? all[m.altWas] : all.findLast(full);
    if (!shown) return [];
    const { streaming: _s, live: _l, alts: _a, altIndex: _i, altWas: _w, ...now } = m;
    for (const k of ALT_FIELDS) delete now[k];
    const { tail, ...was } = shown;
    const alts = all.filter(full).map((a) => (a === shown ? was : a));
    return [{ ...now, ...was, ...(alts.length > 1 ? { alts, altIndex: alts.indexOf(was) } : {}) }, ...(goesOn ? [] : list(tail))];
  });
}

/**
 * The chat was cut back to message `i` (retried, edited, another version shown): the summary of older messages goes when
 * it covered more than what is left, and the story memory and the characters' notes read on from there. Decision 603:
 * only Retry lowered those marks – after an edit, nothing was noted until the chat was longer than it had been before.
 */
export function cutMarks(conv, i) {
  if (conv.summary && i < conv.summary.upto) delete conv.summary;
  for (const k of ['story', 'episodes']) if (conv[k] && i < conv[k].upto) conv[k].upto = i;
  if (i < conv.livingUpto) conv.livingUpto = i; // the living lorebook too (decision 718)
}

/**
 * What a helper model is about to read (decision 603, as 560 for the lorebook): → a check for when it has answered –
 * are these messages still there, in the same places and with the same words? A reply retried, edited or deleted
 * meanwhile must not become part of the story. One that only went on (Continue) still says what was read.
 */
export function stillAsRead(messages, from = 0, to = messages.length) {
  const read = messages.slice(from, to).map((m) => [m, String(m.content ?? '')]);
  return (now) => read.every(([m, content], i) => now[from + i] === m && String(m.content ?? '').startsWith(content));
}

/** The finished messages at the start of a chat: up to the reply being written now, if there is one. */
export const settledCount = (messages) => {
  const i = messages.findIndex((m) => m.streaming);
  return i < 0 ? messages.length : i;
};

/**
 * One version of a reply is thrown away (decision 609): → true. Not the one on screen: another is shown first. With one
 * left there is nothing to switch between, and the message is an ordinary one again.
 */
export function dropVersion(msg, j) {
  const now = msg?.altIndex ?? 0;
  if (!msg?.alts?.[j] || j === now) return false;
  msg.alts = msg.alts.filter((_, i) => i !== j);
  msg.altIndex = j < now ? now - 1 : now;
  if (msg.alts.length < 2) {
    delete msg.alts;
    delete msg.altIndex;
  }
  return true;
}

/** The versions for a list: [{ i, text, model, at, star, error, later (messages kept with it), now }]. The one on screen as it is now. */
export const versionRows = (msg) =>
  (msg?.alts || []).map((a, i) => {
    const now = i === (msg.altIndex ?? 0);
    const v = now ? msg : a;
    return { i, now, text: String(v.content || ''), model: v.model || '', at: v.at || 0, star: !!v.star, error: String(v.error || ''), later: a.tail?.length || 0 };
  });

/** Could this reply be written three times over? Not one that used tools: it would do its work three times. */
export const canWriteMore = (conv, msg) =>
  !!msg && msg.role === 'assistant' && !msg.greeting && !msg.streaming && !msg.shellOut && !conv?.acp && !(msg.rounds || []).some((r) => r.calls?.length);
