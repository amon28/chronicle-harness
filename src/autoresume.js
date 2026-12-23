/**
 * Auto-resume after an OpenCode Go limit: when a reply fails on a usage limit, the earliest reset among
 * the limited meters is remembered on the chat; once it passes the failed reply is tried again. The same for a chat
 * with Claude Code, Antigravity or Codex (decision 608), whose limits are their own: conv.resumeOf names whose.
 */
import { parseResetLoose } from './ccmodels.js';

/** The time to resume at, from a usage reading: the latest reset among the limited meters (every limit must clear). */
export function resumeTime(usage, now = Date.now()) {
  if (!usage) return 0;
  const limited = ['rolling', 'weekly', 'monthly'].map((k) => usage[k]).filter((m) => m?.limited && Number.isFinite(m.resetsAt) && m.resetsAt > now);
  if (!limited.length) return 0;
  return Math.max(...limited.map((m) => m.resetsAt)) + 30_000; // a little after, so the allowance has really reset
}

/** An agent's error that says its plan's allowance is used up (-32003 is the adapters' code for it), not one that is busy. */
export function isAgentLimit(e) {
  if (e?.code === -32003 || e?.data?.errorKind === 'rate_limit') return true;
  return /\b(hit|reached|exceeded) your (?:[\w-]+ ){0,3}limit\b|\b(usage|session|weekly|5-hour) limit (?:has been )?(reached|exceeded|hit)\b|\bquota (?:has been )?(exceeded|exhausted|reached)\b|\bexhausted your (?:[\w-]+ ){0,3}(quota|capacity)\b/i.test(String(e?.message || e || ''));
}
const asTime = (v) => {
  const n = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v || '');
  return Number.isFinite(n) ? n : 0;
};
/**
 * When that allowance is back, a little after its reset, or 0 when nothing says so: the time in the error itself, else in its text
 * ("… · resets 3pm (Asia/Manila)"), else the usage meter's windows that are full – of several groups (Antigravity has
 * one per family of models) the first to come back, in a group the last, as every one of its limits must clear.
 */
export function agentResumeTime(e, windows = [], now = Date.now()) {
  const later = (t) => (t > now ? t + 30_000 : 0);
  const own = later(asTime(e?.data?.resetsAt ?? e?.data?.rateLimit?.resetsAt));
  if (own) return own;
  const said = /\bresets?\s+(?:at\s+|on\s+)?([^·|\n]+)/i.exec(String(e?.message || ''))?.[1];
  const text = said ? later(parseResetLoose(said, now) || 0) : 0;
  if (text) return text;
  const groups = {};
  for (const w of windows || []) {
    if (!(w?.pct >= 100) || !(w.resetsAt > now)) continue;
    const g = w.group || (['5h', 'week', 'month'].includes(w.key) ? '' : w.key);
    groups[g] = Math.max(groups[g] || 0, w.resetsAt);
  }
  const t = Object.values(groups);
  return t.length ? Math.min(...t) + 30_000 : 0;
}
/** Whether this reset was waited for already (its try failed too): each reset gets one try. */
export const resetTried = (conv, at) => !!conv?.resumeTried && Math.abs(conv.resumeTried - at) < 10 * 60_000;
/** The message a limit may send again by itself: one you wrote – not a scheduled task's, the app's, or another chat's. */
export const ownMessage = (m) => m?.role === 'user' && !m.scheduled && !m.fromApp && !m.startedBy;
/** The chat still answers on what was limited: a try planned for one plan is never sent to another. */
export const sameResumer = (conv) => (conv?.resumeOf || '') === (conv?.acp?.agentId || '');

/** The chats whose resume time has passed, and whose last message is still the failed reply. */
export function dueResumes(convs, now = Date.now()) {
  return (convs || []).filter((c) => {
    if (!c?.resumeAt || c.resumeAt > now) return false;
    const last = c.messages?.[c.messages.length - 1];
    return last?.role === 'assistant' && !!last.error;
  });
}

/** "3:40 PM" today, or "Tue 3:40 PM" further out. */
export function fmtResume(ms, now = Date.now()) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return ms - now < 20 * 3600e3 ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}
