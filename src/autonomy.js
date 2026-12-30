// Letting the assistant work on its own for longer, safely:
//  - a goal: it keeps going past the usual step limit until it says the goal is done (with evidence) or blocked;
//  - a repeat guard: the same call with the same arguments and the same answer, again and again, is stopped;
//  - a Ralph loop: fresh helper agents take turns on one big job, handing over through a progress file;
//  - scheduled tasks: a message the assistant (or you) sends to a chat later, once or every N minutes – or only when
//    something it watches changed (watches.js).
// Pure logic here; engine.js wires it to the chat.
import { parseTrigger, describeTrigger, confirmTrigger, PER_HOUR, MIN_RADIUS } from './triggers.js';
import { parseWatch, describeWatch, WATCH_SECONDS } from './watches.js';
import { lastWords } from './acp.js';
import { isWriteCall } from './planmode.js';
import { argsOf } from './toolargs.js';

const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });

// ---------- goal ----------
export const GOAL_STEPS = 200; // most tool steps in one turn while a goal is open
export const GOAL_NUDGES = 3; // times in a row it may stop talking without finishing before the turn really ends

export const goalDefs = () => [
  fn(
    'goal',
    'The goal you are working towards in this chat. While a goal is open you are not stopped after the usual number of tool steps, and you are reminded of it if you stop early. set: start one (for a long job the user wants finished, e.g. "build and test the whole app"). done: it is finished – give the evidence (tests run, files written, what you checked). blocked: you cannot go on without the user – say exactly what you need. status: see it.',
    {
      action: { type: 'string', enum: ['set', 'done', 'blocked', 'status'] },
      text: { type: 'string', description: 'set: the goal, with what "done" means' },
      summary: { type: 'string', description: 'done / blocked: the evidence, or what is needed' },
    },
    ['action'],
  ),
];

export function goalPrompt(goal) {
  if (!goal) return '- For a long job the user wants carried through (many steps, "finish it", "keep going until it works"), call goal with action set: you can then work past the usual step limit. Close it with goal done (with the evidence) or blocked.';
  if (goal.status !== 'active') return '';
  return `## Goal (open)\n${goal.text}\nKeep working until it is really done – do not stop to report progress or ask whether to continue. When it is finished and checked, call goal with action "done" and the evidence. If you cannot go on without the user, call goal with action "blocked" and say exactly what you need.`; // no step count here (decision 627): it changed with every call, so the prompt's start did too – nothing came from the cache, and Claude lost its earlier thinking
}

export function runGoalTool(args, ctx) {
  const g = ctx.goal;
  if (!g) return { ok: false, result: 'Goals are not available here.', display: { error: 'unavailable' } };
  const cur = g.get();
  const action = String(args.action || 'status');
  if (action === 'set') {
    const text = String(args.text || '').trim();
    if (!text) throw new Error('text is required: the goal, with what "done" means');
    g.set({ text: text.slice(0, 2000), status: 'active', steps: 0, startedAt: Date.now(), by: 'assistant' });
    // decision 529: an open goal it replaces, and a cut, are said
    const was = cur?.status === 'active' && cur.text !== text ? `\n(It replaces the open goal: "${String(cur.text).slice(0, 200)}".)` : '';
    const cutNote = text.length > 2000 ? `\n(Kept the first 2000 of ${text.length} characters.)` : '';
    return { ok: true, result: `Goal set: ${text.slice(0, 2000)}${was}${cutNote}\nYou may now work past the usual step limit (up to ${GOAL_STEPS} steps a turn). Close it with goal done or blocked.`, display: { path: text.slice(0, 80) } };
  }
  if (action === 'status') return { ok: true, result: cur ? `Goal (${cur.status}): ${cur.text}\nSteps: ${cur.steps || 0}${cur.summary ? `\n${cur.summary}` : ''}` : 'No goal is set.', display: { path: cur?.status || 'none' } };
  if (action === 'done' || action === 'blocked') {
    if (!cur) return { ok: false, result: 'No goal is set.', display: { error: 'no goal' } };
    const summary = String(args.summary || '').trim();
    if (action === 'done' && summary.length < 10) throw new Error('summary is required: the evidence that the goal is done (what you ran and checked)');
    g.set({ ...cur, status: action, summary: summary.slice(0, 3000), endedAt: Date.now() });
    return { ok: true, result: action === 'done' ? 'Goal closed as done. Now give the user a short final answer.' : 'Goal marked blocked. Tell the user exactly what you need.', display: { path: action } };
  }
  throw new Error('action must be set, done, blocked or status');
}

/** What the assistant is told when it stops talking while the goal is still open. */
export const goalNudge = (goal, n) =>
  `[Goal check ${n}/${GOAL_NUDGES}] Your goal is still open: ${goal.text}\nIf it is finished, check it (run it, test it) and call goal with action "done" and the evidence. If you cannot continue without the user, call goal with action "blocked" and say what you need. Otherwise continue working now – do not ask whether to continue.`;

// ---------- repeat guard ----------
const FREE = new Set(['shell_job', 'pc_job', 'todo_write', 'ask_user', 'goal', 'schedule_task']); // waiting on a job, updating a plan: repeating is the point
/**
 * Stops loops: the third identical call (same tool, same arguments) whose result came back the same twice is not run;
 * the assistant is told to change approach. Any call that is identical for the sixth time is stopped too.
 */
export function repeatGuard() {
  const seen = new Map(); // key → { n, results: [] }
  const order = []; // [{ k, r }] the calls of this turn in order (for cycles: A, B, A, B, …)
  const keyOf = (name, args) => {
    let a = args;
    try {
      a = JSON.stringify(JSON.parse(args || '{}'));
    } catch {
      /* keep as is */
    }
    return name + ' ' + a;
  };
  return {
    check(name, args) {
      if (FREE.has(name)) return null;
      const cyc = cycleOf(order, name);
      if (cyc) return `Not run: you are going round in a circle – the same ${cyc.length} calls (${cyc.join(' → ')}) ${CYCLE_REPS} times in a row, with the same results each time – only the details of the calls changed. Repeating them again will not change anything. Change the approach: look at what the results say, try something different, or tell the user what is blocking you.`;
      const s = seen.get(keyOf(name, args));
      if (!s) return null;
      const r = s.results;
      const stuck = r.length >= 2 && r.at(-1) === r.at(-2);
      // a call whose result keeps changing (npm test in a fix loop, scrolling a page) is progress, not a loop
      const changing = r.length >= 2 && r.at(-1) !== r.at(-2);
      if (!stuck && (s.n < 5 || (changing && s.n < 40))) return null;
      return `Not run: you already made this exact ${name} call ${s.n} times in this turn${stuck ? ' and got the same result each time' : ''}. Doing it again will not change anything. Change the approach: different arguments, another tool, read the error, or check your assumptions. If you are stuck, say so (or call goal blocked).`;
    },
    record(name, args, result) {
      if (FREE.has(name)) return;
      const k = keyOf(name, args);
      const s = seen.get(k) || { n: 0, results: [] };
      s.n++;
      s.results.push(String(result ?? '').replace(/\[surface=[^\]]*\]/g, '').replace(/ms=\d+/g, '').slice(0, 4000));
      if (s.results.length > 3) s.results.shift();
      seen.set(k, s);
      order.push({ k: name, r: s.results.at(-1) });
      if (order.length > 40) order.shift();
    },
    /** The reply's older steps are no longer sent: their calls may be made again (decision 628). */
    forget() {
      seen.clear();
      order.length = 0;
    },
  };
}

/**
 * Loop detection for calls going round in a circle (decision 201): the last calls plus the next one are the same
 * 2–5 tools repeated CYCLE_REPS times, each with the same result as the time before (no progress) – even when their
 * arguments changed a little (an edit that fails the same way, a file read again in between). The exact same call
 * again is the single-call rule above. → the cycle's tool names, or null.
 */
export const CYCLE_REPS = 3;
export function cycleOf(order, nextKey) {
  for (let len = 2; len <= 5; len++) {
    const n = len * CYCLE_REPS;
    if (order.length + 1 < n) break;
    const win = [...order.slice(-(n - 1)), { k: nextKey, r: null }];
    if (new Set(win.slice(0, len).map((x) => x.k)).size < 2) continue;
    let same = true;
    for (let i = 0; i + len < n && same; i++) {
      if (win[i].k !== win[i + len].k) same = false;
      else if (win[i + len].r != null && win[i].r !== win[i + len].r) same = false; // its result changed: progress
    }
    if (same) return win.slice(0, len).map((x) => x.k);
  }
  return null;
}

/**
 * A model repeating the same words over and over while it writes (decision 201): the reply ENDS with the same passage
 * (up to 400 characters) ten or more times back to back – not a sentence that comes back now and then in a long
 * answer. Not inside a code block, and not a passage that is only spaces, dashes or the like. → the passage, or ''.
 */
const CHANT_REPS = 10;
function chantUnit(t) {
  if (t.length < 300) return '';
  if (((t.match(/```/g) || []).length & 1) === 1) return ''; // inside a code block: code repeats on purpose
  for (let p = 1; p <= 400 && p * CHANT_REPS <= t.length; p++) {
    const unit = t.slice(-p);
    if (t.slice(-p * CHANT_REPS) !== unit.repeat(CHANT_REPS)) continue;
    // too little to be words (a rule of dashes, a row of dots): not this kind of loop
    if ((unit.match(/[\p{L}\p{N}]/gu) || []).length < 3 || unit.length * CHANT_REPS < 200) continue;
    return unit;
  }
  return '';
}
export const chanting = (text) => !!chantUnit(String(text || ''));
/** The reply up to where the repetition began (one copy of it kept). */
export function cutChant(text) {
  const t = String(text || '');
  const unit = chantUnit(t);
  if (!unit) return t;
  let end = t.length;
  while (end - unit.length >= 0 && t.slice(end - unit.length, end) === unit) end -= unit.length;
  return t.slice(0, end + unit.length);
}

// ---------- Ralph loop ----------
export const RALPH_DONE = 'STATUS: DONE';
export const ralphDefs = () => [
  fn(
    'ralph_loop',
    `Work through a big job with a series of fresh helper agents (tools="full": shell, Python, files). Each one starts with a clean context, reads the progress file, does the next piece, and updates the file – so the job can be much longer than one context. It ends when the progress file contains the line "${RALPH_DONE}", or after max_rounds. Use it for long mechanical jobs (convert 200 files, implement a list of features with tests); write a clear task with how to check the work.`,
    {
      task: { type: 'string', description: 'The whole job, with how to check each piece (tests to run, what done means)' },
      progress_file: { type: 'string', description: 'Workspace file the helpers keep up to date (default PROGRESS.md)' },
      max_rounds: { type: 'integer', description: 'Most helpers to run (default 5, at most 20)' },
      steps_per_round: { type: 'integer', description: 'Tool steps each helper may take (default 15, at most 20)' },
    },
    ['task'],
  ),
];

export const ralphPrompt = (task, file, round, max) =>
  `You are helper ${round} of at most ${max} working on one job in turns. You start with no memory: the file ${file} in the workspace is the shared progress log.\n\n## The job\n${task}\n\n## How to work\n1. Read ${file} first (it may not exist yet in round 1 – then create it with a checklist of the job's pieces).\n2. Pick the next unfinished piece and do it properly. Check it (run the tests / the script / look at the output).\n3. Update ${file}: tick what is done (with how it was checked), note problems and what the next helper should do first.\n4. If the whole job is finished and checked, put the line "${RALPH_DONE}" at the top of ${file}.\nWork only on this job, and finish your piece before you run out of steps. Reply with two or three lines: what you did and what is next.`;

const decode = (f) => (f ? new TextDecoder().decode(f.data) : '');
/** Does the progress file say so on a line of its own ("✅ STATUS: DONE" too)? A checklist's "[ ] write STATUS: DONE at the end" is not it (decision 768). */
const saysDone = (f) => new RegExp(`^(?:[^\\p{L}\\p{N}\\n[]|\\[[xX]\\])*${RALPH_DONE}\\b`, 'mu').test(decode(f));

export async function runRalph(args, ctx) {
  const task = String(args.task || '').trim();
  if (!task) throw new Error('task is required');
  if (!ctx.delegate) return { ok: false, result: 'Helper agents are not available here.', display: { error: 'unavailable' } };
  const w = ctx.workspace;
  if (!w) return { ok: false, result: 'Ralph loops need the workspace (turn on files or Python).', display: { error: 'no workspace' } };
  const file = String(args.progress_file || 'PROGRESS.md').replace(/^\/?workspace\//, '').replace(/^\//, '');
  const max = Math.max(1, Math.min(20, Number(args.max_rounds) || 5));
  const steps = Math.max(3, Math.min(20, Number(args.steps_per_round) || 15));
  // from the job before: "Done" came back at once, and no helper had looked at this one (decision 768)
  if (saysDone(w.files[file])) return { ok: false, result: `Not started: ${file} already says ${RALPH_DONE}, from an earlier job. Give another progress_file for this one, or take that line out of ${file} to go on with the same job.`, display: { error: 'already done', path: file } };
  const log = [];
  let finished = false;
  for (let round = 1; round <= max; round++) {
    if (ctx.signal?.aborted || ctx.overLimit?.()) break; // …or the reply has used what one may (decision 630)
    ctx.onStatus?.(`Ralph loop · helper ${round}/${max}`);
    const onStep = (s) => ctx.onStatus?.(`Ralph loop · helper ${round}/${max} · step ${s.length}: ${s.at(-1)?.name || ''}`);
    let r;
    try {
      r = await ctx.delegate(ralphPrompt(task, file, round, max), ctx.signal, { mode: 'full', maxSteps: steps, onStep });
    } catch (e) {
      if (e?.name === 'AbortError' || ctx.signal?.aborted) break;
      // a helper model without tools: the next helper would be refused as well
      const no = e?.noTools && `${e.noTools} ralph_loop needs helpers with tools: do the job yourself, piece by piece. The user can choose another helper model in Settings.`;
      if (no && !log.length) return { ok: false, result: no, display: { error: 'the helper model has no tools' } };
      log.push({ round, text: no || `failed: ${e?.message || e}`, steps: 0 });
      if (no) break;
      continue;
    }
    log.push({ round, text: String(r.text || '').trim().slice(0, 600), steps: (r.steps || []).length, limit: !!r.stoppedAtLimit });
    if (saysDone(w.files[file])) {
      finished = true;
      break;
    }
  }
  const progress = decode(w.files[file]);
  const result =
    `${finished ? `Done – ${file} says ${RALPH_DONE}` : ctx.signal?.aborted ? 'Stopped' : `Not finished after ${log.length} helper${log.length === 1 ? '' : 's'}`}.\n\n` +
    log.map((l) => `Helper ${l.round} (${l.steps} steps${l.limit ? ', hit its step limit' : ''}): ${l.text}`).join('\n') +
    `\n\n--- ${file} ---\n${progress.slice(0, 5000) || '(missing)'}\n\nCheck the work yourself before telling the user it is done.`;
  return { ok: true, result, display: { path: file, files: w.files[file] ? [file] : [], task: task.slice(0, 300), output: log.map((l) => `#${l.round}: ${l.text.split('\n')[0]}`).join('\n') } };
}

// ---------- scheduled tasks ----------
export const scheduleDefs = (priv = false) => [
  fn(
    'schedule_task',
    'Send a message to this chat later – once, or again every N minutes – so you (the assistant) do something then: check a job, re-run a report, remind the user. On Android the app is woken for it, also while it is in the background; if Android has closed the app, a notification brings the user back and it runs then. action add (default), list (also tells you the current time on the phone and time zone – call it first when the user names a clock time), edit (change one in place: only what you give changes), pause, resume, run (once now), or cancel.',
    {
      action: { type: 'string', enum: ['add', 'list', 'edit', 'pause', 'resume', 'run', 'cancel'] },
      prompt: { type: 'string', description: 'add / edit: the message to send then (written as an instruction to yourself)' },
      in_minutes: { type: 'number', description: 'add / edit: run this many minutes from now' },
      at: { type: 'string', description: 'add / edit: or at this local time, e.g. "2026-11-12 08:00" or "08:00" (the next one)' },
      every_minutes: { type: 'number', description: 'add / edit: repeat every N minutes (at least 5); edit with 0: only once' },
      times: { type: 'integer', description: 'add / edit: with every_minutes, stop after this many runs' },
      quiet: { type: 'boolean', description: 'add: a check that only speaks when there is something new (a price drop, a page that changed, a build that finished). When the run finds nothing, answer exactly NOTHING_NEW: that run leaves no message in the chat and sends no notification – so it leaves no memory either: keep the last value in a workspace file (e.g. watch/price.txt) and compare with it each run.' },
      vibrate: { type: 'boolean', description: 'add: false when the user does not want the phone to vibrate for this task\'s notification (default true). They can also switch it in ⏰ Scheduled' },
      model: { type: 'string', description: 'add / edit: answer this task with another of the user\'s models (its name or id), e.g. a fast, cheap one for a small check. Leave out for the chat\'s own; edit with "chat" goes back to it' },
      watch: {
        type: 'object',
        description: 'add / edit, with every_minutes: a watch. The app itself looks every N minutes, which costs no tokens, and you only run when something CHANGED since the last look, with what changed. Prefer it over a quiet check when one thing is to be watched. Give one of page, command or file',
        properties: {
          page: { type: 'string', description: 'a public web page (https://…)' },
          part: { type: 'string', description: 'with page: a CSS selector of the part that matters (#price, .status) – without it any change on the page counts, a clock or an advert too' },
          command: { type: 'string', description: `a shell command in this chat's Linux: its exit code or output changed. A quick one that only looks (${WATCH_SECONDS} s at most)` },
          file: { type: 'string', description: 'a file in the workspace' },
        },
      },
      id: { type: 'string', description: 'edit, pause, resume, run, cancel: the task id' },
      ...(priv?.notifications || priv?.places ? { when: triggerDef(priv) } : {}),
    },
  ),
];
/** schedule_task's `when` (an event instead of a time), only while a trigger switch is on. */
const triggerDef = (priv) => ({
  type: 'object',
  description: `add: run when this happens instead of at a time (a quiet check; the user confirms it; at most ${PER_HOUR} runs an hour)`,
  properties: {
    ...(priv.notifications ? { notification: { type: 'object', description: 'a notification from an allowed app arrives', properties: { app: { type: 'string', description: 'app name or package' }, contains: { type: 'string', description: 'only when its title or text contains this' } } } } : {}),
    ...(priv.places ? { place: { type: 'object', description: 'the phone arrives at or leaves a place', properties: { lat: { type: 'number' }, lon: { type: 'number' }, radius_m: { type: 'number', description: `at least ${MIN_RADIUS} (default 200)` }, on: { type: 'string', enum: ['arrive', 'leave'] }, label: { type: 'string', description: 'e.g. Home' } } } } : {}),
  },
});
export const schedulePrompt = () => '- To do something later (check a long job in an hour, a daily report, a reminder), call schedule_task: the prompt comes back to this chat as a message at that time. For a repeated check that should only speak up when something changed ("tell me if the price drops"), add quiet: true; when it is one web page, one command\'s answer or one file, use watch instead: the app looks for free and wakes you only for a change.';

/** The answer of a quiet scheduled check that found nothing to report. */
export const QUIET_TOKEN = 'NOTHING_NEW';
export const isNothingNew = (text) => /^[\s*_`'"“”]*NOTHING[_ ]NEW[\s.*_`'"“”]*$/i.test(String(text || ''));
/** The words of a check's reply that count: without the app's own note in front of an agent's ("a new session: …"), which made nothing new of it news (decision 731). */
export const checkWords = (m) => (m?.acpParts?.length ? lastWords(m.acpParts) : m?.content);
/**
 * A quiet check the app was closed during (the check takes its message back out only when its run ends): the index
 * of its message when nothing came after it but a reply that never finished, or one that found nothing new; else -1.
 */
export function unfinishedQuietCheck(messages = []) {
  const i = messages.findLastIndex((m) => m.role === 'user');
  const m = messages[i];
  if (!m?.quiet || !m.scheduled) return -1;
  const after = messages.slice(i + 1);
  const last = after.at(-1);
  if (!last) return i;
  if (!after.every((x) => x.role === 'assistant') || last.error) return -1;
  if (after.some((x) => x.rounds?.some((r) => r.steer))) return -1; // words of yours were steered into it: it stays, as when it ends
  return last.streaming || isNothingNew(checkWords(last)) ? i : -1;
}
/**
 * What a check that was cut off had already done, or begun, that may have changed something (decision 745): it runs once
 * more, and would send the same message again without knowing. → [{ name, arguments }]
 */
export function cutCheckDid(messages = []) {
  const calls = messages.flatMap((m) => m.rounds || []).flatMap((r) => r?.calls || []);
  const may = (c) => (c.began && !c.reads) || ((c.result != null || c.unsure) && c.status !== 'running' && (['run_script', 'android_intent'].includes(c.name) || isWriteCall(c.name, argsOf(c.arguments))));
  return calls.filter(may).slice(-10).map((c) => ({ name: c.name, arguments: String(c.arguments || '').slice(0, 500) }));
}
/** …and what the model is told of it when the check runs again. */
export const cutCheckNote = (did) =>
  did?.length ? `\n\n[This check had begun before, and Chronicle was closed in the middle of it. Nobody was told anything yet, and it had already called: ${did.map((c) => `${c.name} ${c.arguments}`).join('; ')}. Look first whether that took effect, and do not do it a second time. A value it saved then may be newer than what the user knows.]` : '';
/** A run of a task, kept on it (the last 10): { at, result }. */
export function recordRun(t, result, at = Date.now()) {
  if (t) t.history = [...(t.history || []), { at, result: String(result).slice(0, 200) }].slice(-10);
}

/** "in_minutes" / "at" → the first run time (ms), or throws. */
export function firstRun(args, now = Date.now()) {
  if (args.in_minutes != null && args.in_minutes !== '') {
    const m = Number(args.in_minutes);
    if (!(m > 0)) throw new Error('in_minutes must be more than 0');
    return now + m * 60000;
  }
  const at = String(args.at || '').trim();
  if (!at) {
    if (Number(args.every_minutes) > 0) return now + Number(args.every_minutes) * 60000;
    throw new Error('give in_minutes, at or every_minutes');
  }
  const hm = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (Number(/(\d{1,2}):\d{2}/.exec(at)?.[1]) > 23 || Number(/:(\d{2})/.exec(at)?.[1]) > 59) throw new Error(`There is no such time: "${at}"`);
  if (hm) {
    const d = new Date(now);
    d.setHours(Number(hm[1]), Number(hm[2]), 0, 0);
    // (the time set again: today may not have it, tomorrow does)
    if (d.getTime() <= now) d.setFullYear(d.getFullYear(), d.getMonth(), d.getDate() + 1), d.setHours(Number(hm[1]), Number(hm[2]));
    return d.getTime();
  }
  const t = new Date(at.replace(' ', 'T')).getTime();
  const day = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(at);
  // 30 February was taken as 2 March; a day alone as midnight in London (decision 650)
  if (day && new Date(Number(day[1]), day[2] - 1, Number(day[3])).getDate() !== Number(day[3])) throw new Error(`There is no such day: "${at}"`);
  if (day && !at.includes(':')) throw new Error(`Give a time with the day, e.g. "${at} 09:00"`);
  if (!Number.isFinite(t)) throw new Error(`Could not read the time "${at}" – use "YYYY-MM-DD HH:MM" or "HH:MM"`);
  if (t <= now) throw new Error(`${at} is in the past`);
  return t;
}

/** The minute of the day asked for in `at`, when that first day does not have it (see moveOn) – else undefined. */
export function askedClock(at, next) {
  const m = /^(?:\d{4}-\d{1,2}-\d{1,2}[ T])?(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(at || '').trim());
  const clock = m && m[1] * 60 + Number(m[2]);
  return m && clock !== minuteOf(next) ? clock : undefined;
}
const minuteOf = (t) => new Date(t).getHours() * 60 + new Date(t).getMinutes();
/** A moment as the clock on the wall shows it here: "2026-12-30T08:00:00". clock: another minute of that day (see moveOn). */
export function wallText(t, clock = minuteOf(t)) {
  const d = new Date(t);
  const n = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())}T${n(Math.floor(clock / 60))}:${n(clock % 60)}:${n(d.getSeconds())}`;
}
/**
 * A task that repeats every so many whole days belongs to a day and a time on the clock, not to a moment (decision 733): a daily
 * 08:00 is at 08:00 wherever the phone is. t.wall = { time, at }: the next run's, and the t.next it was noted for (another t.next:
 * somebody gave it a new time). After a journey t.next is worked out again from it. So each date has its one run: none twice when
 * the clock goes back (that date is done), none left out when it jumps past the time: then it is due at once – but when that date
 * is over too and today's run comes within a day and a half of the one before (Honolulu to Auckland: 25 hours), that one is it.
 * (Not later than that: a 23:30 task would lose a run by one hour to the east at 23:10.) → t was changed
 */
export function keepLocal(t, now = Date.now()) {
  if (t.when || !Number.isFinite(t.next) || !(t.every > 0) || t.every % 1440) return delete t.wall && false;
  if (t.wall?.at !== t.next || !Number.isFinite(new Date(t.wall.time).getTime())) return (t.wall = { time: wallText(t.next, t.clock), at: t.next }), true;
  const next = new Date(t.wall.time).getTime();
  // (the hour that comes twice when the clocks go back: both are this time)
  if (next === t.next || wallText(t.next) === t.wall.time || Math.floor(next / 1000) === Math.floor(t.next / 1000)) return false;
  const before = t.next - t.every * 60000; // the run before this one
  t.next = t.wall.at = next;
  const [, h, m] = /T(\d\d):(\d\d)/.exec(t.wall.time);
  if (minuteOf(next) === h * 60 + Number(m)) delete t.clock;
  else t.clock = h * 60 + Number(m);
  if (next <= now) {
    const later = moveOn(t, now);
    if (wallText(later.next).slice(0, 10) === wallText(now).slice(0, 10) && later.next - before <= t.every * 90000) {
      Object.assign(t, later);
      t.wall = { time: wallText(t.next, t.clock), at: t.next };
    }
  }
  return true;
}
/**
 * A repeating task's next run → { next, clock }. clock (minutes of the day) only when that day does not have its time: the
 * night the clocks go forward, a daily 02:30 runs at 03:30, and at 02:30 again from the day after (decision 720: 03:30 for good).
 */
function moveOn(t, now) {
  const mine = t.clock ?? minuteOf(t.next);
  const next = nextRun(t.next, t.every, now, mine);
  return { next, clock: t.every % 1440 || minuteOf(next) === mine ? undefined : mine };
}
/** When a repeating task runs next, after `now`. Whole days go by the calendar: a daily 08:00 stays at 08:00 when the clocks change (decision 650). */
export function nextRun(next, every, now = Date.now(), clock = minuteOf(next)) {
  const p = every * 60000;
  const n = Math.max(1, Math.ceil((now + 1 - next) / p));
  if (every % 1440) return next + n * p;
  const d = new Date(next);
  const at = (k) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + k * (every / 1440), Math.floor(clock / 60), clock % 60, d.getSeconds()).getTime();
  return at(n) > now ? (n > 1 && at(n - 1) > now ? at(n - 1) : at(n)) : at(n + 1);
}

/** The phone's time and zone: the model only knows the date, and "at 08:00" or "in an hour" need the clock. */
export const nowLine = (now = new Date()) => `Now: ${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} (${Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time'})`;
const when = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export function describeTask(t) {
  const last = t.history?.length ? `; last run ${when(t.history.at(-1).at)}: ${t.history.at(-1).result}` : '';
  // decision 611: what it watches, a model of its own, and that it is paused
  const own = `${t.model ? `, answered by ${t.modelName || t.model}` : ''}${t.paused ? ', PAUSED (does not run until it is resumed)' : ''}`;
  if (t.when) return `${t.id}: "${t.prompt.slice(0, 300)}" – ${describeTrigger(t.when)}, quiet${own}${last}`;
  return `${t.id}: "${t.prompt.slice(0, 300)}" – next ${when(t.next)}${t.every ? `, then every ${t.every} min${t.left != null ? ` (${t.left} runs left)` : ''}` : ''}${t.watch ? `, a watch: runs only ${describeWatch(t.watch)}` : t.quiet ? ', quiet (only speaks when something is new)' : ''}${own}${last}`;
}

/** ⏸ (decision 611): kept as it is, and not run – it leaves the wake plan and Android's place list until it is resumed. */
export function pauseTask(t) {
  t.paused = true;
  delete t.pending; // what happened just before is not run later as if it were new
  delete t.runNow;
}
/** ▶ again. A repeating one goes on at its own times; a one-off whose time has passed needs a new one: → { ok, why }. */
export function resumeTask(t, now = Date.now()) {
  if (t.wall) keepLocal(t, now); // its day and time, also after a journey (decision 733)
  if (!t.when && t.next <= now) {
    if (!t.every) return { ok: false, why: 'Its time passed while it was paused – give it a new time.' };
    Object.assign(t, moveOn(t, now));
  }
  delete t.paused;
  return { ok: true };
}
/**
 * A task changed in place, from the ⏰ sheet or by the assistant. c: { prompt, next, every (0: once), left, quiet, buzz,
 * model, modelName ('' both: the chat's own), watch (null: none) } – only what is given changes; its id and its past runs stay.
 */
export function changeTask(t, c) {
  const set = (k, v) => (v == null || v === false || v === '' || v === 0 ? delete t[k] : (t[k] = v));
  if (c.prompt !== undefined && !t.recipe) t.prompt = String(c.prompt).trim().slice(0, 4000) || t.prompt;
  if (!t.when) {
    if (c.next !== undefined) {
      t.next = c.next;
      if (c.clock == null) delete t.clock;
      else t.clock = c.clock; // (0 is midnight)
    }
    if (c.every !== undefined) set('every', c.every ? Math.max(5, Math.round(c.every)) : 0);
    if (c.left !== undefined || c.every !== undefined) set('left', t.every && Number(c.left ?? t.left) > 0 ? Math.floor(Number(c.left ?? t.left)) : undefined);
    if (c.quiet !== undefined) set('quiet', !!c.quiet);
    if (c.watch !== undefined && !t.recipe) {
      const other = JSON.stringify(c.watch) !== JSON.stringify(t.watch ?? null);
      set('watch', c.watch);
      if (other) delete t.seen; // another thing: nothing to compare with yet
    }
    if (t.watch) t.quiet = true;
  }
  if (c.buzz !== undefined) c.buzz === false ? (t.buzz = false) : delete t.buzz;
  if (c.model !== undefined && !t.recipe) {
    set('model', c.model);
    set('modelName', c.model ? c.modelName : undefined);
  }
  return t;
}

const taskNote = (args) => (args.every_minutes != null && args.every_minutes !== '' && Number(args.every_minutes) > 0 && Number(args.every_minutes) < 5 ? ' (every_minutes was raised to 5, the shortest allowed)' : '');
/** The model asked for → { model, modelName }; "chat" or nothing: the chat's own. Throws when there is none like it. */
const taskModel = (q, s) => {
  const want = String(q || '').trim();
  if (!want || /^(chat|default|none)$/i.test(want)) return { model: '', modelName: '' };
  if (!s.pickModel) throw new Error('A model of its own is not available here.');
  const m = s.pickModel(want);
  return { model: m.id, modelName: m.name || m.id };
};
const noTask = (id) => ({ ok: false, result: `No scheduled task ${id || '(no id given)'} in this chat – call schedule_task with action list.`, display: { path: String(id || '') } });

/** edit / pause / resume / run (decision 611). A trigger's prompt was OKed by the user: a new one, or waking it up again, is too. */
async function manageTask(action, t, args, ctx) {
  const s = ctx.schedules;
  const ask = async (q, yes) => {
    if (!ctx.ask || ctx.unattended) throw new Error('This task runs on an event the user set up with you: it can only be changed while they are at the phone to confirm it.');
    ctx.onStatus?.('waiting for your OK…');
    const ans = await ctx.ask(q, [yes, 'Not now'], ctx.signal);
    return ans === yes ? null : { ok: false, result: `The user said no (${ans}).`, display: { error: 'declined', path: t.id } };
  };
  if (action === 'pause') {
    s.update(t.id, pauseTask);
    return { ok: true, result: `Paused ${t.id}. It stays in the list; action resume starts it again.`, display: { path: 'paused' } };
  }
  if (action === 'resume') {
    if (!t.paused) return { ok: true, result: `${t.id} is not paused.`, display: { path: t.id } };
    if (t.when) {
      const no = await ask(`Resume this trigger?\n\n${describeTrigger(t.when).replace(/^when/, 'When')}, the assistant runs:\n“${t.prompt.slice(0, 300)}”`, 'Resume it');
      if (no) return no;
    }
    let r;
    s.update(t.id, (x) => (r = resumeTask(x)));
    return r.ok ? { ok: true, result: `Resumed ${describeTask(t)}. ${nowLine()}`, display: { path: 'resumed' } } : { ok: false, result: `${r.why} (action edit with at or in_minutes)`, display: { error: 'its time passed', path: t.id } };
  }
  if (action === 'run') {
    if (t.when) throw new Error('A task that runs on an event cannot be run by you: the user can, with ▶ Run now in ⏰ Scheduled.');
    // a run that starts itself again would never end
    if (!ctx.ask || ctx.unattended) throw new Error('A scheduled run cannot start a task itself: it runs at its own time, or when the user taps ▶ Run now.');
    s.update(t.id, (x) => (x.runNow = true));
    return { ok: true, result: `${t.id} runs once as soon as this reply is done${t.every ? '; its own times stay' : ''}.`, display: { path: 'run now' } };
  }
  const c = {};
  const has = (k) => args[k] != null && args[k] !== '';
  if (t.recipe && ['prompt', 'quiet', 'model', 'watch'].some(has)) throw new Error('This task runs a recipe: only its time, its repeat and its vibration can be changed here. The recipe itself is a file (.chronicle/recipes) or one of the user\'s own.');
  if (t.when && ['at', 'in_minutes', 'every_minutes', 'times', 'quiet', 'watch', 'when'].some(has)) throw new Error('This task runs on an event: only its prompt, model and vibration can be changed. For another event, cancel it and add a new one.');
  if (has('when')) throw new Error('A timed task cannot be turned into one that runs on an event: add a new one with when, and cancel this one.');
  if (has('prompt')) c.prompt = args.prompt;
  if (has('every_minutes')) c.every = Math.max(0, Number(args.every_minutes) || 0);
  if (has('times')) c.left = Number(args.times);
  if (has('at') || has('in_minutes')) {
    c.next = firstRun({ at: args.at, in_minutes: args.in_minutes });
    if (!has('in_minutes')) c.clock = askedClock(args.at, c.next);
  }
  else if (c.every && !t.every) c.next = Math.max(t.next, Date.now() + 60000);
  if (typeof args.quiet === 'boolean') c.quiet = args.quiet;
  if (typeof args.vibrate === 'boolean') c.buzz = args.vibrate;
  if (has('model')) Object.assign(c, taskModel(args.model, s));
  let seen = null;
  if (args.watch === false || (args.watch && typeof args.watch === 'object' && !Object.keys(args.watch).length)) c.watch = null;
  else if (has('watch')) {
    const every = c.every ?? t.every;
    if (!every) throw new Error('A watch repeats: give every_minutes with it.');
    const w = parseWatch(args.watch);
    seen = await firstLook(w, Math.max(5, every), ctx);
    c.watch = w;
  }
  if (!Object.keys(c).length) throw new Error('Nothing to change was given (prompt, at, in_minutes, every_minutes, times, quiet, vibrate, model, watch).');
  if ((t.watch || c.watch) && c.watch !== null && c.every === 0) throw new Error('A watch repeats: it cannot run only once. Cancel it, or give watch: {} to make it a plain task.');
  if (t.when && c.prompt) {
    const no = await ask(`Change what this trigger does?\n\n${describeTrigger(t.when).replace(/^when/, 'When')}, the assistant then runs:\n“${String(c.prompt).slice(0, 300)}”`, 'Change it');
    if (no) return no;
  }
  s.update(t.id, (x) => {
    changeTask(x, c);
    if (seen) x.seen = seen;
  });
  return { ok: true, result: `Changed. Now: ${describeTask(t)}.${taskNote(args)} ${nowLine()}`, display: { path: 'changed' } };
}
/** A watch's first look, before it is set up: what it finds is what later looks are compared with, and a wrong address or selector shows now. */
async function firstLook(w, every, ctx) {
  if (!ctx.watch) throw new Error('Watches are not available here.');
  ctx.onStatus?.('taking a first look…');
  const no = await ctx.watch.allowed(w, { every, ask: ctx.unattended ? null : ctx.ask, signal: ctx.signal });
  if (no) throw new Error(no);
  return ctx.watch.look(w);
}

export function runScheduleTool(args, ctx) {
  const s = ctx.schedules;
  if (!s) return { ok: false, result: 'Scheduling is not available here.', display: { error: 'unavailable' } };
  const action = String(args.action || 'add');
  if (action === 'list') {
    const l = s.list();
    return { ok: true, result: (l.length ? l.map(describeTask).join('\n') : 'Nothing is scheduled in this chat.') + '\n' + nowLine(), display: { path: `${l.length} scheduled` } };
  }
  if (action === 'cancel') {
    const ok = s.remove(String(args.id || ''));
    return ok ? { ok, result: `Cancelled ${args.id}.`, display: { path: String(args.id || '') } } : noTask(args.id);
  }
  if (['edit', 'pause', 'resume', 'run'].includes(action)) {
    const t = s.list().find((x) => x.id === String(args.id || ''));
    return t ? manageTask(action, t, args, ctx) : noTask(args.id);
  }
  if (action !== 'add') throw new Error('action must be add, list, edit, pause, resume, run or cancel');
  const prompt = String(args.prompt || '').trim();
  if (!prompt) throw new Error('prompt is required');
  if (args.when != null && args.when !== '') return addTrigger(args, prompt, ctx);
  const every = Number(args.every_minutes) > 0 ? Math.max(5, Number(args.every_minutes)) : 0; // 0: once, as in edit (decision 650)
  if (s.list().length >= 20) throw new Error('This chat already has 20 scheduled tasks – cancel some first.');
  const t = { id: 'st_' + Math.random().toString(36).slice(2, 8), prompt: prompt.slice(0, 4000), next: firstRun(args), every: every || undefined, left: every && Number(args.times) > 0 ? Math.floor(Number(args.times)) : undefined, quiet: args.quiet === true || undefined, ...(args.vibrate === false ? { buzz: false } : {}), created: Date.now() };
  if (args.in_minutes == null || args.in_minutes === '') t.clock = askedClock(args.at, t.next);
  Object.assign(t, args.model ? changeTask({}, taskModel(args.model, s)) : {}); // decision 611: a model of its own
  const clamped =
    taskNote(args) +
    // decision 529: what was not used is said
    (!every && Number(args.times) > 0 ? ' (times was not used: it counts the runs of a repeating task – give every_minutes with it)' : '') +
    (prompt.length > 4000 ? ` (the prompt was cut to its first 4000 of ${prompt.length} characters)` : '');
  const done = () => {
    s.add(t);
    return { ok: true, result: `Scheduled ${describeTask(t)}.${clamped} ${nowLine()}. The app is woken for it (if Android closed the app, a notification asks the user to open it).`, display: { path: when(t.next) } };
  };
  if (args.watch == null || args.watch === '' || args.watch === false || (typeof args.watch === 'object' && !Object.keys(args.watch).length)) return done();
  // a watch (decision 611): it looks once now, and later looks are compared with that
  if (!every) throw new Error('A watch repeats: give every_minutes with it (how often to look).');
  const w = parseWatch(args.watch);
  return firstLook(w, every, ctx).then((seen) => {
    Object.assign(t, { watch: w, seen, quiet: true });
    return done();
  });
}

/** A task that runs on an event (src/triggers.js): asked first, every time; never set up where nobody can say yes. */
async function addTrigger(args, prompt, ctx) {
  const s = ctx.schedules;
  if (!ctx.ask || ctx.unattended) throw new Error('A trigger can only be set up while the user is at the phone to confirm it.');
  if (args.watch) throw new Error('Give when (an event) or watch (something to look at), not both.');
  const own = args.model ? changeTask({}, taskModel(args.model, s)) : {};
  const w = parseTrigger(args.when, ctx);
  if (s.list().length >= 20) throw new Error('This chat already has 20 scheduled tasks – cancel some first.');
  ctx.onStatus?.('waiting for your OK…');
  const yes = 'Set it up';
  const ans = await ctx.ask(confirmTrigger(w, prompt), [yes, 'Not now'], ctx.signal);
  if (ans !== yes) return { ok: false, result: `The user said no (${ans}).`, display: { error: 'declined', path: 'trigger' } };
  const t = { id: 'st_' + Math.random().toString(36).slice(2, 8), prompt: prompt.slice(0, 4000), when: w, quiet: true, ...own, created: Date.now() };
  s.add(t);
  return { ok: true, result: `Set up ${describeTask(t)}. It runs as a quiet check each time (at most ${PER_HOUR} an hour)${w.place ? '. Android needs location "Allow all the time" for it; if that is not allowed yet, Settings › Tools & agent › 🔒 Sensitive phone access shows how' : ''}.`, display: { path: describeTrigger(w) } };
}

/** The tasks due now, and the list after running them (repeating ones move on; finished ones go). A trigger task is due
 * when an event is waiting on it (task.pending): it runs with the first one (as task.event) and stays. */
export function takeDue(tasks, now = Date.now()) {
  const due = [];
  const keep = [];
  for (let t of tasks) {
    // ⏸ paused (decision 611): only ▶ Run now runs it, once
    if (t.paused && !t.runNow && !t.pending?.[0]?.test) {
      keep.push(t);
      continue;
    }
    if (t.when) {
      if (t.pending?.length) {
        due.push({ ...t, event: t.pending[0] });
        keep.push({ ...t, pending: t.pending.slice(1) });
      } else keep.push(t);
      continue;
    }
    // ▶ Run now (decision 512): due once now; a repeating one keeps its own time of day (next was set to now, and every
    // later run moved to it); a one-off is done, as before
    if (t.runNow) {
      const { runNow: _r, ...rest } = t;
      if (rest.every && rest.next > now) {
        due.push(rest);
        keep.push(rest);
        continue;
      }
      t = { ...rest, next: Math.min(rest.next, now) };
    }
    if (t.next > now) {
      keep.push(t);
      continue;
    }
    due.push(t);
    const looks = !!t.watch; // a look is not a run: engine.js counts a watch's runs (decision 617)
    if (t.every && (looks || t.left == null || t.left > 1)) {
      // missed several while closed: run once, then on at its own times (decision 603: from now on, a daily 08:00 task
      // moved for good to the hour the app was opened again)
      const on = { ...t, ...moveOn(t, now), left: t.left == null ? undefined : looks ? t.left : t.left - 1 };
      if (on.wall) keepLocal(on, now); // the new date at once: a journey may begin before the next look
      keep.push(on);
    }
  }
  return { due, keep };
}
