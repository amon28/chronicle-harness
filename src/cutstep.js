/**
 * The step that was being done when the app was closed (decision 666). Its calls that ended keep their results, and for
 * the others the model is told what is known: never started, or started and nobody saw how it ended. Until then the whole
 * step was dropped, also a git push that had gone through, and the model did it again. Pure logic; engine.js notes each
 * call (`began`) before it runs and saves it, chatlist.js calls settleCut on the next start.
 */
const asArray = (v) => (Array.isArray(v) ? v : []);

const NOT_RUN = '[Not run: Chronicle was closed before this call was started. Call it again if it is still needed.]';
const READ_CUT = '[Cut off: Chronicle was closed before this ended. It only reads: call it again if you still need it.]';
const UNSURE = '[Outcome unknown: Chronicle was closed while this was running. It may have been done, in part or in full, or not at all. Look first whether it took effect (the file, git log and the remote, the list it adds to, the message sent), and only then do it again.]';

const open = (c) => c.result == null || c.status === 'running';

/** → true when the last step was put in order; a step with nothing worth keeping stays as it is (Resume leaves it out). */
export function settleCut(rounds) {
  const r = asArray(rounds).at(-1);
  const calls = asArray(r?.calls);
  if (!calls.some(open)) return false;
  if (!calls.some((c) => !open(c) || (c.began && !c.reads))) return false;
  for (const c of calls) {
    if (!open(c)) continue;
    c.result = c.began ? (c.reads ? READ_CUT : UNSURE) : NOT_RUN;
    c.status = 'cancelled';
    c.display = { error: c.began ? 'cut off when the app was closed' : 'not run: the app was closed' };
    if (c.began && !c.reads) c.unsure = true;
    delete c.statusText;
    delete c.began;
    delete c.reads;
  }
  return true;
}

const ended = (p) => p?.t !== 'tool' || (p.status !== 'pending' && p.status !== 'in_progress' && p.status !== 'unknown');
const openPart = (p) => p?.t === 'tool' && (p.status === 'pending' || p.status === 'in_progress');
/**
 * An agent's own steps (Claude Code, Codex, Antigravity) in a reply the closed app cut off: how the open ones ended is not
 * known. Claude Code calls a step it is doing "pending" too, so none of them is said not to have run. Any place in the
 * reply: an agent goes on while an earlier step still runs. acp.js knows the status "unknown". over: the app was not
 * closed, the reply ended (Stop, an error) with the step still open (decision 721).
 */
export function endOpenParts(parts, { over = false } = {}) {
  for (const p of asArray(parts)) if (openPart(p)) Object.assign(p, { status: 'unknown' }, over ? { over } : {});
}
/** The first of an agent's parts that may still change: an open step (one of unknown outcome too: its end may be told after Continue), or the last one. */
export const partsFrom = (parts) => {
  const i = asArray(parts).findIndex((p) => !ended(p));
  return i < 0 ? Math.max(0, asArray(parts).length - 1) : i;
};

/** The calls of a reply's last step nobody saw the end of (`all`: of any step, for an agent's reply). */
export const unsureCalls = (rounds, all = false) =>
  asArray(rounds)
    .slice(all ? 0 : -1)
    .flatMap((r) => asArray(r?.calls))
    .filter((c) => c.unsure);

const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const argsKey = (a) => {
  try {
    return JSON.stringify(sorted(typeof a === 'string' ? JSON.parse(a || '{}') : a || {}));
  } catch {
    return String(a);
  }
};
export const HELD = 'Not run yet: this is the same call that was cut off when Chronicle was closed, and it may already have been done. Look first whether it took effect. If it did not, or doing it twice does no harm, call it again: it runs then.';
/** Is this the very call that was cut off, asked for again before anything was looked at? */
export const sameCall = (list, name, args) => asArray(list).some((c) => c.name === name && argsKey(c.arguments) === argsKey(args));

/**
 * A reply saved on its own (`live`, every few seconds) with the steps saved after it (`steps`, around each call that
 * changes something): the newer of the two for each step. An agent's reply is kept in parts, its rounds are made of them.
 */
export function withSteps(live, steps) {
  if (!live?.msg || !steps || steps.index !== live.index || steps.replyAt !== live.msg.at || steps.at < live.at) return live;
  const have = asArray(live.msg.rounds);
  if (steps.from > have.length) return live; // some in between are missing
  const parts = asArray(live.msg.acpParts);
  if (steps.parts && steps.partsFrom > parts.length) return live;
  const acp = steps.parts ? { acpParts: [...parts.slice(0, steps.partsFrom), ...steps.parts] } : {};
  return { ...live, at: steps.at, msg: { ...live.msg, ...acp, content: steps.content || '', reasoning: steps.reasoning || '', rounds: [...have.slice(0, steps.from), ...steps.rounds], ...('checkpoint' in steps ? { checkpoint: steps.checkpoint } : {}) } };
}
