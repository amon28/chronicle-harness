/**
 * Is real work going on, so that the phone must not fall asleep (decision 666)? The ongoing notification keeps Android
 * from closing the app, not the processor from sleeping with the screen off. The service cannot be asked: it also runs
 * for a Claude Code chat that is only open. Pure logic; engine.js asks it, WorkLock.java holds the lock.
 */
export const QUIET_MS = 60 * 60 * 1000; // a job that printed nothing for so long is a server, or stuck: it may sleep
export const AFTER_MIN_MS = 2000; // after a reply: what follows it has begun by then
export const AFTER_MAX_MS = 3 * 60 * 1000; // …and a helper that hangs holds the phone no longer than this
export const BEAT_MS = 60 * 1000; // said again so often; the phone's lock ends by itself 4 minutes after the last time

/** Reading aloud and downloads hold a lock of their own. */
const OWN = new Set(['reading', 'download']);

/**
 * runs: ids of the chats that write; asking: a Set of those waiting for your answer; jobs: running shell jobs
 * [{ started, outAt }]; tasks: an agent's background tasks [{ startedAt, lastAt }]; models: how many ask_model jobs run;
 * local: Map(kind → how many); after: how much still runs after replies (memory, title…). → what it is for, or ''
 */
export function workGoingOn({ runs = [], asking = new Set(), jobs = [], tasks = [], models = 0, local = new Map(), after = 0 }, now = Date.now()) {
  if ([...runs].some((id) => !asking.has(id))) return 'a reply';
  if (jobs.some((j) => now - Math.max(j.started || 0, j.outAt || 0) < QUIET_MS)) return 'a shell job';
  if (tasks.some((t) => now - Math.max(t.startedAt || 0, t.lastAt || 0) < QUIET_MS)) return 'a background task';
  if (models > 0) return 'a helper model';
  if (after > 0) return 'what follows a reply';
  for (const [kind, n] of local) if (n > 0 && !OWN.has(kind)) return kind;
  return '';
}
