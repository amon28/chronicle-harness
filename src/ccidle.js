// Every open Claude Code session is a Claude Code process in the phone's Linux – a few hundred MB each. A chat's
// session stayed open for as long as the app ran, so each Claude Code chat you looked at kept one, and Android made
// room by closing your other apps (decision 404). Now a chat you left, with nothing running in it, lets its session go
// after a while; the session is on disk, and opening the chat picks it up again. Pure: acp-ui.js closes the sessions.

/** How long a chat you left keeps its session. */
export const IDLE_MS = 2 * 60 * 1000;

/**
 * live: the session ids open in Claude Code. usedAt: sid → when its chat was last open or last worked.
 * owner(sid) → the chat (null: not a chat's – a job or the app's own session closes itself). keep(conv, sid) → true
 * for the open chat and a chat with something running.
 * → { close: [sid], next: ms until the next one is due (null: none waits) }
 */
export function idleSessions({ live, usedAt, owner, keep, now = Date.now(), ms = IDLE_MS }) {
  const close = [];
  let next = null;
  for (const sid of live) {
    const conv = owner(sid);
    if (!conv || keep(conv, sid)) continue;
    const left = (usedAt.get(sid) ?? now) + ms - now;
    if (left <= 0) close.push(sid);
    else next = next == null ? left : Math.min(next, left);
  }
  return { close, next };
}
