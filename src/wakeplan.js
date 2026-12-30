/**
 * The wake plan: every moment the app has something to do on its own – a scheduled task, a retry after the
 * usage limit resets, a character writing first, flashcards that are due – handed to Android, which wakes the app then (AlarmManager,
 * also in Doze) or, if Android has closed the app, shows a notification that opens it.
 */
import { phoneAgent } from './phoneagents.js';
import { freeAt, nextProactive } from './proactive.js';
import { wallText } from './autonomy.js';

/** → [{ at, convId, kind, title, body }] sorted, the next 40 at most. */
export function wakePlan(convs, { proactiveOn = false, can = () => true, quiet = null, name = (c) => c.title || 'Chronicle', cards = null, awake = null, now = Date.now() } = {}) {
  const out = cards ? [{ ...cards, every: 1440, wall: wallText(cards.at) }] : []; // the flashcards' daily reminder (decision 616), again the day after when it was not opened
  for (const c of convs || []) {
    const title = String(name(c) || 'Chronicle').slice(0, 60);
    // the body is what the notification says when the task could NOT run (Android had closed the app – the page
    // answers for itself otherwise): said plainly, and a repeating one is set again by Android so the next one comes
    // (decision 276: "⏰ Scheduled: …" read as done, and a repeat stopped after it)
    // left: “3 times” – Android counts them too (not a watch's looks: only its runs count)
    // (a paused one is not in it: Android would wake the phone for nothing – decision 611)
    for (const t of c.schedules || []) if (t.next && !t.paused) out.push({ at: t.next, convId: c.id, kind: 'task', title: `⏰ ${title}`, body: `Did not run – Android had closed Chronicle${c.locked ? '' : `: ${String(t.prompt).slice(0, 120)}`}. Tap to run it now. (To run checks on their own, let Chronicle run in the background: Settings › Apps › Chronicle › Battery › Unrestricted.)`, ...(t.every ? { every: t.every, ...(t.wall ? { wall: t.wall.time } : {}), ...(t.left != null && !t.watch ? { left: t.left } : {}) } : {}), ...(t.buzz === false || t.watch?.kind === 'pull' ? { quiet: true } : {}) }); // (a look at a pull request that did not happen is not worth a buzz)
    if (c.resumeAt) out.push({ at: c.resumeAt, convId: c.id, kind: 'resume', title: `↻ ${title}`, body: c.resumeOf ? `Your ${phoneAgent(c.resumeOf)?.name || 'Claude Code'} limit has reset – open to send your message again.` : 'Your OpenCode Go allowance has reset – open to retry the reply.' });
    if (proactiveOn && c.proactive?.hours && can(c)) {
      let p = nextProactive(c, { quiet, awake });
      if (p && p < now) p = freeAt(c, now, { quiet, awake }); // missed: not while they sleep, which woke the phone each minute (decision 619)
      if (p) out.push({ at: p, convId: c.id, kind: 'proactive', title: `💬 ${title}`, body: 'Has something to tell you – open to read it.' });
    }
  }
  return out
    .map((x) => (x.at >= now + 60_000 ? x : { ...x, at: now + 60_000, late: true })) // never in the past: a minute from now at the soonest (late: Android does not take that for another time zone)
    .sort((a, b) => a.at - b.at)
    .slice(0, 40);
}

/** A cheap fingerprint, so the plan is only sent to Android when it changed. */
export const planKey = (plan) => plan.map((x) => `${x.kind}:${x.convId}:${Math.round(x.at / 60000)}${x.quiet ? ':q' : ''}${x.left ? `:${x.left}x` : ''}${x.kind === 'cards' ? x.body : ''}`).join('|');
