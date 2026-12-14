// Claude Code's background work, per chat (decision 284, owner: "This one said it is running something in the
// background but no tell"). Claude Code can leave a command running after its reply ends (Bash run_in_background, a
// Monitor). claude-agent-acp reports such tasks (async_task_* updates) to a client that declares asyncTasks; an older
// adapter only says so in the command's result ("Command running in background with ID: …"), which is read here too.
// The helpers chip shows them, and the background protection is held while one runs.

const RECENT_MS = 20 * 60000; // a finished task stays on the chip this long
const STALE_MS = 3 * 3600000; // a task only seen in a result, never said to end: dropped after this
const TERMINAL = new Set(['completed', 'failed', 'stopped']);
const byConv = new Map(); // chat id → Map(task id → task)
const subs = new Set();

export const bgLive = (t) => !!t && !TERMINAL.has(t.state);
export const isTerminal = (state) => TERMINAL.has(state);

export function onBgChange(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
const emit = () => subs.forEach((fn) => {
  try {
    fn();
  } catch {
    /* a listener's bug must not stop the others */
  }
});

/**
 * A task as an update describes it: merged into what the chat already has (by its id, or by the tool call that
 * started it, so a command first seen in its result and then reported by the adapter is one task). → the task.
 */
export function noteTask(convId, sid, t, now = Date.now()) {
  if (!convId || !t?.id) return null;
  let m = byConv.get(convId);
  if (!m) byConv.set(convId, (m = new Map()));
  let cur = m.get(t.id) || (t.toolCallId ? [...m.values()].find((x) => x.toolCallId === t.toolCallId) : null);
  if (cur && cur.id !== t.id) {
    // the adapter's id wins: it is the one a stop is asked by
    m.delete(cur.id);
    cur.id = t.id;
    cur.reported = true;
  }
  if (!cur) cur = { id: t.id, state: 'running', startedAt: now, sid, name: '', type: 'task', desc: '' };
  const wasLive = bgLive(cur);
  for (const [k, v] of Object.entries(t)) if (v !== undefined && v !== '' && k !== 'id') cur[k] = v;
  if (t.reported !== false && !t.fromText) cur.reported = true;
  cur.sid = sid || cur.sid;
  cur.lastAt = now;
  if (wasLive && !bgLive(cur)) cur.endedAt = now;
  m.set(cur.id, cur);
  emit();
  return cur;
}

/** "Command running in background with ID: b7x2. Output is being written to: /tmp/…/b7x2.output" → { id, out } */
export function bgFromText(text) {
  const s = String(text || '');
  const id = s.match(/running in (?:the )?background with ID:?\s*([A-Za-z0-9_-]+)/i) || s.match(/moved to the background \(ID:\s*([A-Za-z0-9_-]+)\)/i);
  if (!id) return null;
  const out = s.match(/Output is being written to:?\s*(\S+?)(?:\.\s|\.?$|\s)/);
  return { id: id[1], ...(out ? { out: out[1] } : {}) };
}

/** This chat's tasks: running ones, and those that ended in the last 20 minutes. */
export function bgOf(convId, now = Date.now()) {
  const m = byConv.get(convId);
  if (!m) return [];
  for (const [id, t] of m) {
    if (!bgLive(t) && now - (t.endedAt || 0) > RECENT_MS) m.delete(id);
    else if (bgLive(t) && !t.reported && now - t.startedAt > STALE_MS) m.delete(id);
  }
  return [...m.values()];
}

export function anyBgLive(now = Date.now()) {
  for (const id of byConv.keys()) if (bgOf(id, now).some(bgLive)) return true;
  return false;
}

/** Every running task, with its chat: [{ convId, task }] (the notification's Stop stops them too). */
export function allLive(now = Date.now()) {
  const out = [];
  for (const id of byConv.keys()) for (const t of bgOf(id, now)) if (bgLive(t)) out.push({ convId: id, task: t });
  return out;
}

/** The chat's session ended (closed, a new one started): its tasks went with it. */
export function endConvTasks(convId, state = 'stopped') {
  const m = byConv.get(convId);
  if (!m) return;
  let changed = false;
  for (const t of m.values()) {
    if (!bgLive(t)) continue;
    t.state = state;
    t.endedAt = Date.now();
    changed = true;
  }
  if (changed) emit();
}

/** A session closed or replaced (decision 508): the tasks it ran went with it, whichever chat showed them. */
export function endSessionTasks(sid, state = 'stopped') {
  if (!sid) return;
  let changed = false;
  for (const m of byConv.values())
    for (const t of m.values()) {
      if (t.sid !== sid || !bgLive(t)) continue;
      t.state = state;
      t.endedAt = Date.now();
      changed = true;
    }
  if (changed) emit();
}

export function _resetBg() {
  byConv.clear();
}
