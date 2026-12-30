// The app's own notes in a chat (decision 694): "a new Claude Code session …", "stopped: …". An agent's reply holds them as
// parts marked `app: true`, and they are in its words too (message.content, rounds[].content), as they always were: a
// session knows its chat by those words, and a model that takes over reads them. So what is kept and what is sent stay as
// they are, and everything that shows, speaks, copies or remembers a reply takes the words without the notes from here:
//   wordsOf(m)          the reply's words                    roundWords(m, i)  the words before its steps no. i
//   layoutOf(m)         where each note stands, to draw it   noticeOf(text)    a note as one short line and its details
// Pure; works on a message and on one of its versions (alts).

/** Notes the app writes at the end of its own models' replies: they have no part, and are told by their exact wording. */
const OWN = /(?:^|\n\n)(_(?:Paused: this reply used [^\n]+?\.|Stopped after \d+ tool steps[^\n]*?\.)_)(?=\s|$)|^(The review was stopped\.)$/g;
const tidy = (t) => String(t || '').replace(/\n{3,}/g, '\n\n').trim();

/** The app's notes of a reply by the text they stand in: one list for each round, then one for the words at the end. */
function notesOf(m) {
  const rounds = m?.rounds || [];
  const out = [...rounds, null].map((r) => (r?.app || []).map((s) => ({ s })));
  if (!m?.acpParts?.some?.((p) => p?.app)) return out;
  const segs = [[]];
  let steps = false;
  for (const p of m.acpParts) {
    if (p?.t !== 'text') steps = true;
    else {
      if (steps) segs.push([]);
      steps = false;
      if (p.app) segs.at(-1).push({ s: p.s, ...(p.cut ? { cut: true } : {}) });
    }
  }
  if (steps) segs.push([]);
  // while it is written the rounds can be a moment behind the parts; a reply you edited has one part and its old rounds
  const fits = m.streaming ? segs.length > rounds.length : segs.length === rounds.length + 1;
  if (fits) rounds.forEach((r, i) => !out[i].length && (out[i] = segs[i]));
  out[rounds.length] = (fits && m.streaming ? segs[rounds.length] : segs.at(-1)) || [];
  return out;
}
/** A text cut at the notes in it → [{ s } | { note }], or null when there are none. */
function cutAt(text, notes, own) {
  const t = String(text || '');
  const out = [];
  let from = 0;
  const cut = (at, len, note) => {
    out.push({ s: t.slice(from, at) }, { note });
    from = at + len;
  };
  for (const n of notes) {
    const s = tidy(n.s);
    const at = s ? t.indexOf(s, from) : -1;
    if (at >= 0) cut(at, s.length, { ...n, s });
  }
  if (own && !out.length) for (const x of t.matchAll(OWN)) cut(x.index + x[0].length - (x[1] || x[2]).length, (x[1] || x[2]).length, { s: x[1] || x[2] });
  if (!out.length) return null;
  out.push({ s: t.slice(from) });
  return out.filter((p) => p.note || p.s.trim());
}
/** The words of the pieces: a gap where a note was in the middle, nothing where it was at an end. */
const joined = (pieces) => {
  const said = pieces.map((p, i) => ({ ...p, last: i === pieces.length - 1 })).filter((p) => !p.note);
  return said.map((p, i) => (i ? p.s.trimStart() : p.s.replace(/^\n+/, '')).replace(p.last ? /$^/ : /\s+$/, '')).join('\n\n');
};

const kept = new WeakMap(); // message → what was found, for the words it had then (asked many times for one drawing)
function read(m) {
  const plain = !m?.acpParts?.some?.((p) => p?.app) && !m?.rounds?.some?.((r) => r?.app);
  const text = typeof m?.content === 'string' ? m.content : '';
  const own = m?.role !== 'user' && !m?.acpParts;
  if (plain && !(own && (text.includes('_Paused: ') || text.includes('_Stopped after ') || text === 'The review was stopped.'))) return null;
  const sig = [text, m.acpParts?.length || 0, m.rounds?.length || 0, m.rounds?.at?.(-1)?.content, m.streaming];
  const was = kept.get(m);
  if (was?.sig.every((v, i) => v === sig[i])) return was;
  const notes = notesOf(m);
  const rounds = (m.rounds || []).map((r, i) => cutAt(r?.content, notes[i], false));
  // its first words are not there yet: the notes are only in its parts until they are
  const early = m.streaming && !text && !rounds.length && notes.at(-1).length;
  const body = early ? notes.at(-1).map((note) => ({ note: { ...note, s: tidy(note.s) } })) : cutAt(text, notes.at(-1), own);
  const now = { sig, rounds, body, words: body ? joined(body) : text };
  kept.set(m, now);
  return now;
}

/** A message's words without the app's notes; its content as it is when it has none. */
export const wordsOf = (m) => read(m)?.words ?? (typeof m?.content === 'string' ? m.content : '');
export const roundWords = (m, i) => {
  const cut = read(m)?.rounds[i];
  return cut ? joined(cut) : m?.rounds?.[i]?.content || '';
};
/**
 * Where the notes of a reply stand → null (none), or { start: [note], rounds: [[piece] | null], body: [piece] | null, only }.
 * start: the ones before its first word and step, shown above the name. A piece is { s } or { note }. only: it is nothing but notes.
 */
export function layoutOf(m) {
  const r = read(m);
  if (!r || (!r.body && !r.rounds.some(Boolean))) return null;
  const rounds = [...r.rounds];
  let body = r.body;
  const first = rounds.length ? rounds[0] : body;
  const n = first ? first.findIndex((p) => !p.note) : 0;
  const at = n < 0 ? first.length : n;
  const start = (first || []).slice(0, at).map((p) => p.note);
  if (start.length) rounds.length ? (rounds[0] = first.slice(at)) : (body = first.slice(at));
  // (nothing came of it but "stopped": that is no start of a reply, and the notice stands alone)
  return { start, rounds, body, only: !rounds.length && !(body || []).some((p) => !p.note) };
}
/** The pieces of another text for the same words (their translation): the notes after as many paragraphs as before. */
export function piecesFor(text, body) {
  const paras = String(text || '').split(/\n{2,}/);
  const count = (body || []).reduce((k, p) => k + (p.note ? 0 : tidy(p.s).split(/\n{2,}/).length), 0);
  if (count !== paras.length) return [{ s: text }, ...body.filter((p) => p.note)];
  let k = 0;
  return body.map((p) => (p.note ? p : { s: paras.slice(k, (k += tidy(p.s).split(/\n{2,}/).length)).join('\n\n') }));
}

/** An agent's reply whose parts are about to go: the notes stay known with the rounds they stand in. */
export function keepRoundNotes(m) {
  const notes = m?.acpParts?.length ? notesOf(m) : [];
  (m?.rounds || []).forEach((r, i) => notes[i]?.length && (r.app = notes[i].map((n) => n.s)));
}
/**
 * A reply edited by hand: its words are the edited ones, its notes stay notes (they became words of the character).
 * Changes the message: content, and an agent's parts – one text, with the notes where they stood (decision 473: so a new
 * session given the chat so far, Continue and a normal model all read the edit, not what the agent first wrote; its steps
 * stay shown).
 */
export function setWords(m, words) {
  const r = read(m);
  keepRoundNotes(m); // the parts below hold only what stands after the last step
  let rest = String(words ?? '');
  const parts = [];
  const put = (s) => s && parts.push({ t: 'text', s });
  for (const [i, p] of (r?.body || []).entries()) {
    if (p.note) parts.push({ t: 'text', app: true, s: `${parts.length ? '\n\n' : ''}${p.note.s}\n\n`, ...(p.note.cut ? { cut: true } : {}) });
    else {
      const s = p.s.trim();
      if (!r.body.slice(i + 1).some((x) => !x.note)) (put(rest), (rest = ''));
      else if (rest.trimStart().startsWith(s)) (put(s), (rest = rest.trimStart().slice(s.length).trimStart()));
    }
  }
  if (rest) put(rest); // (what stood between two notes was changed: all of it comes last)
  m.content = r?.body ? tidy(parts.map((p) => p.s).join('')) : String(words ?? '');
  if (m.acpParts?.length) m.acpParts = parts.length ? parts : [{ t: 'text', s: '' }];
  return m;
}

// ---------- a note as a notice ----------
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const STOPS = {
  cancelled: ['Stopped', 'The reply was stopped before it was finished.'],
  max_tokens: ['Stopped · length limit reached', 'The reply reached the longest length the model may write.'],
  max_turn_requests: ['Stopped · step limit reached', 'The agent used all the steps it may take for one message.'],
  refusal: ['Stopped · the model declined', 'The model would not go on with this.'],
};
/** A note the app wrote into a reply → { icon, line, more }: one short line, and all of it for a tap. note: a text or { s, cut }. */
export function noticeOf(note) {
  const raw = tidy(typeof note === 'string' ? note : note?.s);
  const cut = typeof note === 'object' && !!note?.cut;
  const t = raw.replace(/^_\(([\s\S]*)\)_$/, '$1').replace(/^_([\s\S]*)_$/, '$1').trim();
  let x;
  if ((x = /^A new (.+?) session: ([\s\S]*)\. It was given the chat so far as context\.$/.exec(t))) {
    const who = x[1] === 'agent' ? 'Agent' : x[1];
    const again = /had been restarted/.test(x[2]);
    return {
      icon: '🔄',
      line: `${again ? `${who} restarted` : `New ${x[1]} session`} · ${cut ? 'only the newest part of the chat restored' : 'chat restored'}`,
      more: `Why: ${cap(x[2])}.\n\nThe new session was given the chat so far as text. What only the old one knew may be lost: files it had read, results of its steps, its thinking.${cut ? ' The chat was too long to be given whole: its oldest part is missing.' : ' Of a very long chat only the newest part fits.'}`,
    };
  }
  if (/^A new session on the PC/.test(t)) return { icon: '⚠️', line: 'New session on the PC · earlier turns not remembered', more: 'The agent on your PC started a new session. It does not remember the earlier turns of this chat: tell it again what matters.' };
  if ((x = /^([\s\S]*?): the session was copied with the new setup – it keeps the conversation\.$/.exec(t))) return { icon: '📋', line: 'New setup · conversation kept', more: `${x[1]}. The session was copied with the new setup. It keeps the conversation.` };
  if ((x = /^([\s\S]+?) is not offered by ([\s\S]+?) now – ([\s\S]+?) answers\. Pick another one in the model list\.$/.exec(t))) return { icon: '⚠️', line: `${x[1]} not available · ${x[3]} answers`, more: t };
  if ((x = /^(.+?) went on by itself – ([\s\S]*)$/.exec(t))) return { icon: '⚡', line: `${x[1]} went on by itself`, more: `Nobody asked for this reply. What started it: ${x[2]}${/[.!?…]$/.test(x[2]) ? '' : '.'}` };
  if ((x = /^stopped: (.*)$/.exec(t))) {
    const [line, more] = STOPS[x[1]] || ['Stopped', 'The reply ended before it was finished.'];
    return { icon: '⏹', line, more: `${more} (${x[1]})` };
  }
  if (t === 'stopped before it was sent') return { icon: '⏹', line: 'Stopped before it was sent', more: 'The agent did not get your message. It goes along with your next one.' };
  if (/^Paused: this reply used /.test(t)) return { icon: '⏸', line: 'Paused · limit for one reply reached', more: t };
  if ((x = /^Stopped after (\d+) tool steps/.exec(t))) return { icon: '⏸', line: `Paused after ${x[1]} steps`, more: t };
  if (t === 'The review was stopped.') return { icon: '⏹', line: 'Review stopped', more: t };
  return { icon: '🔔', ...shortOf(t) };
}
const LINE = 64;
const shortOf = (t) => {
  const line = (/^[^\n]*?[.!?](?=\s|$)/.exec(t)?.[0] || t.split('\n')[0]).replace(/[.:]$/, '').replace(/\s+/g, ' ').trim();
  return { line: line.length > LINE ? `${line.slice(0, LINE).replace(/\s+\S*$/, '')}…` : line, more: t };
};

const APP_TAG = /^\[Message from the Chronicle app, not from the user\]\s*/;
/** A message the app sent to the model into the chat (fromApp) as a notice. to: who got it. */
export function appMessageNotice(text, to = 'the assistant') {
  const t = String(text || '').replace(APP_TAG, '').trim();
  let x;
  let line;
  if ((x = /^Your ([\w -]+?) job (\S+) (?:is )?([\w ]+?)(?: after|\.|:|,)/.exec(t))) line = `${cap(x[1].replace(/_/g, ' '))} job ${x[3]}`;
  else if ((x = /^The chat “([\s\S]*?)” you started with start_chat (finished|stopped)/.exec(t))) line = `“${x[1].length > 40 ? `${x[1].slice(0, 38).trimEnd()}…` : x[1]}” ${x[2]}`;
  else if ((x = /^(\d+) things you started in the background ended/.exec(t))) line = `${x[1]} background tasks ended`;
  else ({ line } = shortOf(t));
  return { icon: '🔔', line, more: `Chronicle → ${to}:\n${t}` };
}
