// The run timeline (decision 593): a reply's steps with their time, tokens and cost, and what a replay from one of
// them needs – the reply cut there and the files as they were. Pure; the screen: app/timeline-ui.js.
import { modelPrice, tokenValue } from './usage.js';
import { roundWords, wordsOf } from './notices.js';

/** What changed between two file maps: [{ path, before }] (files are replaced, never edited in place). */
export function changesSince(before, now) {
  const out = [];
  for (const p of new Set([...Object.keys(before), ...Object.keys(now)])) if ((before[p] || null) !== (now[p] || null)) out.push({ path: p, before: before[p] || null });
  return out;
}

const cost = (models, t) => {
  if (!t || t.in == null) return null;
  const { p, known } = modelPrice(models, t.model);
  return known ? tokenValue(p, t) : null;
};
/**
 * A reply's steps: [{ n, at, ms, first, model, in, out, cached, cost, text, auto, calls: [{ name, arguments, status, at, ms }], replay }]
 * ms: the model's own time; null where nothing was recorded (an older reply, an agent of its own). The last one is the answer.
 */
export function timelineOf(msg, models = []) {
  const list = [...(msg.rounds || []).map((r, i) => ({ ...r, content: roundWords(msg, i) })), ...(msg.content || msg.t ? [{ content: wordsOf(msg), t: msg.t, calls: [], last: true }] : [])];
  return list.map((r, i) => {
    const calls = (r.calls || []).map((c) => ({ name: c.name, arguments: c.arguments, status: c.status, at: c.at || 0, ms: c.ms ?? null }));
    const t = r.t;
    return { n: i + 1, at: t?.at || calls.find((c) => c.at)?.at || 0, ms: t ? t.end - t.at : null, first: t?.first ? t.first - t.at : null, model: t?.model || '', in: t?.in ?? null, out: t?.out ?? null, cached: t?.cached || 0, cost: cost(models, t), text: String(r.content || '').trim(), auto: r.auto || '', calls, last: !!r.last };
  });
}
/** The time calls took together: those that ran at once count once. */
export function spanOf(calls) {
  let total = 0;
  let end = 0;
  for (const c of calls.filter((x) => x.at && x.ms != null).sort((a, b) => a.at - b.at)) {
    const from = Math.max(c.at, end);
    end = Math.max(end, c.at + c.ms);
    total += Math.max(0, end - from);
  }
  return total;
}
/** Sums; cost null when no step has a price, partCost when only some have. */
export function totals(steps) {
  const priced = steps.filter((s) => s.cost != null);
  const counted = steps.filter((s) => s.in != null);
  return {
    model: steps.reduce((n, s) => n + (s.ms || 0), 0),
    tools: steps.reduce((n, s) => n + spanOf(s.calls), 0),
    in: counted.reduce((n, s) => n + s.in, 0),
    out: counted.reduce((n, s) => n + s.out, 0),
    cached: counted.reduce((n, s) => n + s.cached, 0),
    cost: priced.length ? priced.reduce((n, s) => n + s.cost, 0) : null,
    partCost: priced.length > 0 && priced.length < counted.length,
    calls: steps.reduce((n, s) => n + s.calls.length, 0),
  };
}

export function fmtMs(ms) {
  if (ms == null) return '';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 59950) return `${(ms / 1000).toFixed(1)} s`;
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** The reply, cut to the steps before `step` (0 = from its start): what those cost stays counted, the rest goes. */
export function replayCut(msg, step) {
  msg.rounds = (msg.rounds || []).slice(0, step);
  for (const k of ['alts', 'altIndex', 'checkpoint', 'outside', 'pics', 'memoryNotes', 'memoryLog', 'usage', 'ctx', 't', 'edited', 'star', 'anthropic', 'oaiReasoning', 'resumed']) delete msg[k];
  const kept = msg.rounds.filter((r) => r.t?.in != null);
  if (kept.length) msg.usage = { usage: { prompt_tokens: kept.reduce((n, r) => n + r.t.in, 0), completion_tokens: kept.reduce((n, r) => n + r.t.out, 0), cached_tokens: kept.reduce((n, r) => n + (r.t.cached || 0), 0) } };
  return msg;
}

/**
 * When a step began, for filesBeforeStep. The answer comes after every step: all their files stay (decision 596: it has
 * no time of its own after a step limit or an error, and 0 took every step's files back).
 */
export const replayAt = (msg, step) => (step >= (msg.rounds?.length || 0) ? Infinity : msg.rounds[step].t?.at || msg.t?.at || Infinity);
/**
 * The workspace's files as they were before a step of a reply. later: the undo points of the replies after it (oldest
 * first); own: this reply's; at: when the step began; first: it is the reply's first. Nothing in w changes.
 * → { files, checkpoint, known } – checkpoint: the undo point of the steps before it, for the copy (null: none); known: false when a version from then is no longer kept (those files stay as they are).
 */
export function filesBeforeStep(w, { later = [], own = '', at = 0, first = false }) {
  const files = { ...w.files };
  let known = true;
  const back = (changes) => {
    for (const c of changes) {
      if (c.before) files[c.path] = c.before;
      else delete files[c.path];
    }
  };
  let checkpoint = null;
  const find = (id) => (w.checkpoints || []).find((c) => c.id === id);
  for (const id of [...later].reverse()) {
    const ck = find(id);
    if (ck) back(ck.changes);
    else known = false;
  }
  if (own) {
    const ck = find(own);
    if (!ck) known = false;
    else if (first) back(ck.changes);
    else if (ck.steps) {
      for (const s of [...ck.steps].reverse()) if (s.at >= at) back(s.changes);
      checkpoint = { id: ck.id, at: ck.at, changes: ck.changes, steps: ck.steps.filter((s) => s.at < at) };
    }
    else if (ck.changes.length) known = false;
  }
  return { files, checkpoint, known };
}
