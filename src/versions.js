// The versions of a reply (retry, swipe ‹ ›) and what has to follow when a chat is cut back to an earlier message.

// decision 473: a version keeps its own pictures (pics: minutes each on the phone, lost on Retry) and its own Claude Code
// parts (acpParts: a swiped-back reply sent the newest one's text to a new session, and Continue showed it again)
export const ALT_FIELDS = ['content', 'reasoning', 'rounds', 'usage', 'model', 'personaId', 'ctx', 'memoryNotes', 'error', 'at', 'cut', 'memoryLog', 'learnRange', 'storyNote', 'storyLog', 'trackerLog', 'checkpoint', 'acpEnd', 'acpUnsent', 'outside', 'pics', 'acpParts', 'anthropic', 'oaiReasoning', 'reasoningKey', 'fallbackFrom', 'paused', 'backFrom', 'loreChanges', 'loreRange', 'stage', 'modState', 'mid', 't', 'star', 'tr', 'mood', 'council'];
export const altSnapshot = (m) => Object.fromEntries(ALT_FIELDS.map((k) => [k, m[k]]));

/**
 * A retried reply carries the versions before it (and the messages kept with them) from its first moment (decision 603).
 * They were put on it only once it was finished: if Android closed the app before that, the old reply and every later
 * message were gone. Its own place is the last one, empty until keepShown fills it. → the fields for the new message
 */
export const olderVersions = (alts) => (alts?.length ? { alts: [...alts, {}], altIndex: alts.length } : {});

/** The version on screen, as the message is now, written into its place among the versions. */
export function keepShown(msg) {
  if (msg?.alts) msg.alts[msg.altIndex ?? 0] = altSnapshot(msg);
  return msg;
}

/**
 * The chat was cut back to message `i` (retried, edited, another version shown): the summary of older messages goes when
 * it covered more than what is left, and the story memory and the characters' notes read on from there. Decision 603:
 * only Retry lowered those marks – after an edit, nothing was noted until the chat was longer than it had been before.
 */
export function cutMarks(conv, i) {
  if (conv.summary && i < conv.summary.upto) delete conv.summary;
  for (const k of ['story', 'episodes']) if (conv[k] && i < conv[k].upto) conv[k].upto = i;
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
