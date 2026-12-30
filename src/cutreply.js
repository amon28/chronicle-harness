/**
 * A reply that ended because the app was closed, or Android stopped it (decision 611): how it can go on. Pure logic;
 * app/cutreply-ui.js offers it on the next start.
 */
export const CLOSED_ERROR = 'The app was closed before this reply was finished. Tap Retry.';
export const AUTO_WITHIN = 2 * 60 * 60 * 1000; // by itself only while it is still what you were doing
const SHORT = 600;

/**
 * → 'resume' (from its finished steps), 'continue' (the text goes on), 'retry' (nothing came yet) or '' (not such a reply, or
 * something came after it). resumable: engine.js canResume – a reply of the app's own agent with finished steps.
 */
export function howToGoOn(conv, msg, { resumable = false } = {}) {
  if (!msg || msg.role !== 'assistant' || msg.streaming || conv?.messages?.at(-1) !== msg) return '';
  if (msg.cut?.reason !== 'closed' && msg.error !== CLOSED_ERROR) return '';
  // a command you ran yourself is never run again for you; one that wrote first was not asked for
  if (msg.shellOut || msg.proactive) return '';
  // /council: its answers are there (two at least that were finished), and are merged from their own button. Started over it would be one model's reply (decision 732)
  if ((msg.council?.answers || []).filter((a) => a.text?.trim() && !a.error && !a.busy).length > 1) return '';
  if (msg.reviewOf != null) return 'retry';
  const text = String(msg.content || '').trim();
  if (conv.acp) return text || msg.acpParts?.some((p) => p.t !== 'text') ? 'continue' : 'retry';
  // between two steps an agent writes a line or two ("Now the tests:"): the work goes on from its steps, with its tools.
  // A long text is the answer itself: that goes on from its last word
  if (resumable && text.length < SHORT) return 'resume';
  return text ? 'continue' : 'retry';
}

/** Your message a reply answers: a reply started over is a new one, the message stays. */
export const answers = (conv) => conv.messages.findLast((m) => m.role === 'user')?.at || 1;
/** May it go on by itself (the switch in Settings)? Once per message of yours: a reply that closes the app each time is not tried for ever. */
export const mayGoOnAlone = (conv, msg, at, now = Date.now()) => conv.wentOn !== answers(conv) && msg.reviewOf == null && now - (at || 0) < AUTO_WITHIN;

/** What an agent with a session of its own is told, so it takes up its work and not only its last sentence. */
export const CLOSED_SAY = '[The app was closed while you were writing or working, so your last turn was cut off. Go on from where you stopped: finish the sentence or the task. Look at what is already done before you do a step again, and do not repeat what you already wrote.]';
