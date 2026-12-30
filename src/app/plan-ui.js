// The agent's plan tools: a to-do chip + list, and the question sheet for ask_user.
import { openSheet, selectConv } from './chatlist.js';
import { $, el, hooks, openChats, state, toast } from './core.js';
import { chatShut, chatTitle, openShut } from './lock-ui.js';
import { persist } from './chatlist.js';
import { acceptEvent, testEvent, PER_HOUR } from '../triggers.js';
import { netName } from '../lan.js';
import { forgetChatOks, okName } from '../device.js';
import { toolLabel } from '../tools.js';
import { askedClock, changeTask, pauseTask, resumeTask } from '../autonomy.js';
import { describeWatch, parseWatch } from '../watches.js';
import { whenWords } from '../schedmsg.js';
import { modelRows } from '../memory.js';
import { checkForm } from '../mcpask.js';

// ---------- to-do list ----------
function updateTodoChip() {
  const t = state.current?.todos || [];
  const btn = $('#todo-btn');
  const left = t.filter((x) => x.status !== 'done').length;
  btn.hidden = !t.length || !left; // gone once everything is done
  if (!btn.hidden) {
    const cur = t.find((x) => x.status === 'in_progress');
    btn.textContent = `📋 ${t.length - left}/${t.length}${cur ? ' · ' + cur.text.slice(0, 22) : ''}`;
  }
}
function renderTodoSheet() {
  const ul = $('#todo-items');
  ul.innerHTML = '';
  for (const it of state.current?.todos || []) ul.append(el('li', 'todo-' + it.status, `${it.status === 'done' ? '☑' : it.status === 'in_progress' ? '▶' : '☐'} ${it.text}`));
}
hooks.todosChanged = () => {
  updateTodoChip();
  if ($('#todo-sheet').classList.contains('open')) renderTodoSheet();
  persist();
};
$('#todo-btn').onclick = () => {
  renderTodoSheet();
  openSheet('#todo-sheet', true);
};
$('#todo-clear').onclick = () => {
  delete state.current.todos;
  updateTodoChip();
  openSheet('#todo-sheet', false);
  persist();
  toast('Cleared');
};
// ---------- goal (/goal or the goal tool) ----------
function updateGoalChip() {
  const g = state.current?.goal;
  const btn = $('#goal-btn');
  btn.hidden = !g || g.status === 'done';
  if (btn.hidden) return;
  btn.classList.toggle('blocked', g.status === 'blocked');
  btn.textContent = g.status === 'blocked' ? '⛔ Goal blocked' : `🎯 ${g.text.slice(0, 26)}${g.text.length > 26 ? '…' : ''}`;
}
hooks.goalChanged = () => {
  updateGoalChip();
  persist();
};
$('#goal-btn').onclick = () => {
  const g = state.current?.goal;
  if (!g) return;
  const info = `Goal (${g.status === 'active' ? 'open' : g.status}, ${g.steps || 0} tool steps so far):\n\n${g.text}${g.summary ? `\n\n${g.summary}` : ''}\n\nWhile a goal is open the assistant keeps working past the usual step limit until it says the goal is done or blocked.`;
  if (confirm(info + '\n\nDrop this goal?')) {
    delete state.current.goal;
    hooks.goalChanged();
    toast('Goal dropped');
  }
};

// ---------- scheduled tasks (schedule_task) ----------
function updateSchedChip() {
  const l = state.current?.schedules || [];
  const btn = $('#sched-btn');
  btn.hidden = !l.length;
  const on = l.filter((t) => !t.paused).length;
  if (l.length) btn.textContent = on ? `⏰ ${on}` : '⏰ paused';
}
hooks.scheduleChanged = updateSchedChip;
$('#sched-btn').onclick = () => openScheduled();
$('#open-sched').onclick = () => openScheduled();

const when = (t) => new Date(t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
/** A time as a date-and-time field holds it (the phone's own time). */
const fieldTime = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const UNITS = [['1', 'minutes'], ['60', 'hours'], ['1440', 'days']];
/** Changed from the sheet: saved, and Android's alarm, place list and the chip follow. */
function taskChanged(c) {
  persist(c);
  hooks.syncTriggers?.();
  hooks.syncWakePlan?.();
  updateSchedChip();
}
/**
 * ✏ Edit, and + New (decision 611): the task's form, in its own row. t: null for a new one in chat c.
 * A trigger's event and a recipe's steps are not changed here; what can be is shown.
 */
function taskForm(c, t, close) {
  const f = el('div', 'sched-row sched-form');
  const label = (text, node) => {
    const l = el('label', 'label', text);
    l.append(node);
    f.append(l);
    return node;
  };
  const field = (tag, cls, props = {}) => Object.assign(el(tag, 'field ' + cls), props);
  const prompt = t?.recipe || t?.watch?.kind === 'pull' ? null : label('What to do', field('textarea', 'sched-f-prompt', { rows: 4, value: t?.prompt || '', placeholder: 'e.g. Tell me what is new on this page', maxLength: 4000 }));
  if (t?.recipe) f.append(el('div', 'sched-prompt', t.prompt), el('p', 'hint', 'Its steps are changed in Recipes.'));
  let next, every, unit, quiet, kind, target, part;
  const pull = t?.watch?.kind === 'pull'; // a pull request you follow (decision 618): only when it looks can be changed
  if (pull) f.append(el('div', 'sched-prompt', t.prompt), el('p', 'hint', 'The app looks and tells you what is new. No model runs.'));
  if (t?.when) f.append(el('p', 'hint', 'What starts it cannot be changed here: ask the assistant for a new one instead.'));
  else {
    next = label('Next run', field('input', 'sched-f-next', { type: 'datetime-local', value: fieldTime(t?.next || Date.now() + 3600000) }));
    const u = t?.every ? [...UNITS].reverse().find(([n]) => t.every % Number(n) === 0)[0] : '60';
    const rep = el('div', 'row gap-sm');
    every = field('input', 'num sched-f-every', { type: 'number', min: 0, value: t?.every ? t.every / Number(u) : '', placeholder: 'once' });
    every.setAttribute('aria-label', 'Repeat every');
    unit = field('select', 'sched-f-unit');
    unit.setAttribute('aria-label', 'Repeat unit');
    for (const [v, n] of UNITS) unit.append(new Option(n, v));
    unit.value = u;
    rep.append(every, unit);
    f.append(el('div', 'label', 'Repeat every'), rep);
    if (!t?.recipe && !pull) {
      kind = label('Run it', field('select', 'sched-f-kind'));
      for (const [v, n] of [['', 'Every time'], ['page', 'Only when a web page changed'], ['command', 'Only when a Linux command’s answer changed'], ['file', 'Only when a file of this chat changed']]) kind.append(new Option(n, v));
      const w = t?.watch;
      kind.value = w?.kind || '';
      target = field('input', 'sched-f-target', { value: w ? w.url || w.command || w.path : '' });
      part = field('input', 'sched-f-part', { value: w?.part || '', placeholder: 'Part of the page, e.g. #price (optional)' });
      part.setAttribute('aria-label', 'Part of the page (a CSS selector)');
      const wh = el('p', 'hint');
      const show = () => {
        const k = kind.value;
        target.hidden = wh.hidden = !k;
        part.hidden = k !== 'page';
        target.placeholder = { page: 'https://…', command: 'git ls-remote https://… HEAD', file: 'notes/todo.md' }[k] || '';
        target.setAttribute('aria-label', { page: 'Web address', command: 'Command', file: 'File' }[k] || 'What to look at');
        wh.textContent = { page: 'The app looks by itself, which costs no tokens; the model only runs when the page is different. Without a part, a clock or an advert on it counts too.', command: 'Runs in this chat’s Linux, 25 seconds at most. The model only runs when its answer is different.', file: 'The model only runs when the file is different, new or gone.' }[k] || '';
        quiet.closest('label').hidden = !!k; // a watch is quiet by itself
      };
      f.append(target, part, wh);
      kind.addEventListener('change', show);
      quiet = el('input');
      quiet.type = 'checkbox';
      quiet.className = 'sched-f-quiet';
      quiet.checked = !!t?.quiet;
      const ql = el('label', 'toggle');
      ql.append(quiet, ' ', el('span', null, 'Quiet – only shows up when something is new'));
      f.append(ql);
      show();
    }
  }
  // a model of its own. A chat on an agent has none to choose: its session is that agent's
  let model;
  if (!t?.recipe && !pull && !c.acp) {
    model = label('Answered by', field('select', 'sched-f-model'));
    for (const [v, n] of [['', 'The chat’s model'], ...modelRows(state.models, t?.model)]) model.append(new Option(n, v));
    model.value = t?.model || '';
  }
  const acts = el('div', 'row gap-sm wrap');
  const save = el('button', 'primary-btn small sched-f-save', 'Save');
  save.onclick = async () => {
    const ch = {};
    if (prompt) {
      if (!prompt.value.trim()) return toast('Write what it should do');
      ch.prompt = prompt.value;
    }
    if (next) {
      const at = new Date(next.value).getTime();
      const n = Math.round(Number(every.value) * Number(unit.value)) || 0;
      if (!Number.isFinite(at)) return toast('Pick the date and time of the next run');
      if (at <= Date.now() && !(t && fieldTime(t.next) === next.value && n)) return toast('That time has passed – pick a later one');
      if (n && n < 5) return toast('Every 5 minutes is the shortest');
      if ((kind?.value || pull) && !n) return toast('Something to watch repeats: fill in “Repeat every”');
      // the field has no seconds: a time you did not touch stays as it was
      if (!t || fieldTime(t.next) !== next.value) Object.assign(ch, { next: at, clock: askedClock(next.value, at) });
      ch.every = n;
      if (quiet) ch.quiet = quiet.checked;
    }
    if (model) Object.assign(ch, { model: model.value, modelName: state.models.find((m) => m.id === model.value)?.name || model.value });
    let seen = null;
    if (kind) {
      try {
        ch.watch = kind.value ? parseWatch({ [kind.value]: target.value, ...(kind.value === 'page' ? { part: part.value } : {}) }) : null;
        if (ch.watch && JSON.stringify(ch.watch) !== JSON.stringify(t?.watch)) {
          save.disabled = true;
          save.textContent = 'Taking a first look…';
          const w = hooks.watchFor(c);
          const no = await w.refused(ch.watch);
          if (no) throw new Error(no);
          seen = await w.look(ch.watch);
        }
      } catch (e) {
        save.disabled = false;
        save.textContent = 'Save';
        return toast(String(e?.message || e), 5000);
      }
    }
    // the task as it is now: one that ran meanwhile is a new object, and the changes went into the old one (decision 617)
    const live = t && c.schedules?.find((x) => x.id === t.id);
    if (t && !live) {
      toast('This task has run and is gone meanwhile – make a new one', 5000);
      return close();
    }
    const task = live || { id: 'st_' + Math.random().toString(36).slice(2, 8), created: Date.now() };
    changeTask(task, ch);
    if (seen) task.seen = seen;
    if (!t) c.schedules = [...(c.schedules || []), task];
    else if (task.paused && ch.next) delete task.paused; // a new time for a paused one: it is wanted again
    taskChanged(c);
    toast(t ? 'Saved' : 'Scheduled in this chat');
    close();
  };
  const no = el('button', 'ghost-btn small', 'Cancel');
  no.onclick = close;
  acts.append(save, no);
  f.append(acts);
  return f;
}
/** A locked chat (decision 610): that it has tasks, not what they are. → its rows */
function shutTasks(c) {
  const n = c.schedules?.length || 0;
  const row = el('div', 'sched-row');
  const b = el('button', 'ghost-btn small', 'Unlock to see them');
  b.onclick = async () => (await openShut(c, { menu: true })) && openScheduled();
  row.append(el('div', 'hint', n ? `${n} scheduled` : 'Its tasks have run'), b);
  return [el('h3', 'section', chatTitle(c)), row];
}
/** Locked again while the sheet is open: its rows only, a form open for another chat stays (decision 720). */
hooks.schedLocked = () => {
  for (const [c, head] of schedShown) {
    if (!chatShut(c)) continue;
    schedShown.delete(c);
    while (head.nextElementSibling && !head.nextElementSibling.matches('h3')) head.nextElementSibling.remove();
    head.replaceWith(...shutTasks(c));
  }
};
const schedShown = new Map(); // the chats whose tasks are on the sheet → their heading
/** Every chat's scheduled tasks: when next, how often, quiet or not, the last runs – run one now, cancel it, open its chat. */
function openScheduled() {
  hooks.tasksLocal?.();
  const box = $('#sched-list');
  box.innerHTML = '';
  schedShown.clear();
  const soon = (c) => (c.schedules?.length ? Math.min(...c.schedules.map((t) => t.next ?? Infinity)) : Infinity);
  const chats = openChats().filter((c) => c.schedules?.length || c.schedDone?.length).sort((a, b) => (b === state.current) - (a === state.current) || soon(a) - soon(b));
  // a chat with no message yet is not kept, and neither would its task be
  if (state.current?.messages?.length) {
    const add = el('button', 'ghost-btn small sched-new', '+ New in this chat');
    add.onclick = () => add.replaceWith(taskForm(state.current, null, openScheduled));
    box.append(add);
  }
  if (!chats.length) box.append(el('p', 'hint pad', 'Nothing is scheduled. Ask the assistant to "check this every hour" or "remind me tomorrow at 9" – it sets it up.'));
  for (const c of chats) {
    if (chatShut(c)) {
      box.append(...shutTasks(c));
      continue;
    }
    const head = el('h3', 'section', chatTitle(c));
    schedShown.set(c, head);
    box.append(head);
    for (const t of [...(c.schedules || [])].sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity))) {
      const row = el('div', 'sched-row' + (t.paused ? ' paused' : ''));
      row.append(el('div', 'sched-prompt', t.prompt));
      // a trigger (notification / place) runs on an event, not at a time
      const meta = t.when ? [t.when.place ? `📍 place · ${t.when.place.on === 'leave' ? 'leave' : 'arrive'} ${t.when.place.label} (${t.when.place.radius} m)` : `🔔 notification · ${t.when.notification?.label || t.when.notification?.app}${t.when.notification?.contains ? ` containing “${t.when.notification.contains}”` : ''}`, `quiet · at most ${PER_HOUR} an hour`].join(' · ') : [t.paused ? '' : `next ${when(t.next)}`, t.every ? whenWords(`every ${t.every} min`) : 'once', t.left != null ? `${t.left} runs left` : '', t.watch?.kind === 'pull' ? 'tells you when there is something new' : t.watch ? `runs only ${describeWatch(t.watch)}` : t.quiet ? 'quiet – only when something is new' : ''].filter(Boolean).join(' · ');
      const own = t.model ? ` · answered by ${state.models.some((m) => m.id === t.model) ? t.modelName || t.model : `the chat’s model (${t.modelName || t.model} is not available now)`}` : '';
      row.append(el('div', 'hint', `${t.paused ? '⏸ Paused · ' : ''}${meta}${own}`));
      if (t.history?.length) {
        const h = el('div', 'sched-history');
        for (const r of [...t.history].reverse().slice(0, 4)) h.append(el('div', null, `${when(r.at)} – ${r.result}${r.n > 1 ? ` (${r.n} times)` : ''}`));
        row.append(h);
      }
      const acts = el('div', 'row gap-sm wrap');
      const run = el('button', 'ghost-btn small', '▶ Run now');
      // each tap changes the task as it is then: one that ran meanwhile is a new object (decision 617)
      const tap = (fn) => () => {
        const now = c.schedules?.find((x) => x.id === t.id);
        if (now) return fn(now);
        toast('This task has run meanwhile');
        openScheduled();
      };
      run.onclick = tap((t) => {
        if (t.when) {
          const r = acceptEvent(t, testEvent(t)); // a test run: its message says nothing happened
          if (!r.ok) return toast(r.why.replace(/^skipped – /, 'Not now – '));
        } else t.runNow = true; // decision 512: once now – its time of day stays (next was set to now, and every later run moved to it)
        persist(c);
        hooks.runSchedulesNow?.();
        if (state.runs.has(c.id)) toast('The chat is busy – it runs as soon as the current reply is done');
        else toast(t.watch?.kind === 'pull' ? 'Looking on GitHub – you are told if something is new' : t.watch ? 'Looking – the model runs only if something changed' : t.quiet ? 'Checking – it shows up only if something is new' : 'Running it now');
        setTimeout(() => $('#sched-sheet').classList.contains('open') && openScheduled(), 400); // closed meanwhile: it stays closed
      });
      const cancel = el('button', 'ghost-btn small', 'Cancel');
      cancel.onclick = () => {
        c.schedules = c.schedules.filter((x) => x.id !== t.id);
        persist(c);
        hooks.syncTriggers?.(); // a trigger: Android stops watching for it
        updateSchedChip();
        openScheduled();
      };
      const pause = el('button', 'ghost-btn small sched-pause', t.paused ? '▶ Resume' : '⏸ Pause');
      pause.onclick = tap((t) => {
        const r = t.paused ? resumeTask(t) : (pauseTask(t), { ok: true });
        if (!r.ok) {
          toast(r.why, 4000);
          return edit.onclick(); // its time passed meanwhile: the form asks for a new one
        }
        taskChanged(c);
        openScheduled();
      });
      const edit = el('button', 'ghost-btn small sched-edit', '✏ Edit');
      edit.onclick = tap((t) => row.replaceWith(taskForm(c, t, openScheduled)));
      const open = el('button', 'ghost-btn small', 'Open chat');
      open.onclick = () => {
        openSheet('#sched-sheet', false);
        selectConv(c.id);
      };
      // its notification vibrates, or comes without vibrating (decision 408)
      const buzz = el('button', 'ghost-btn small sched-buzz', t.buzz === false ? '🔕 No vibration' : '📳 Vibrates');
      buzz.title = 'Whether the phone vibrates for this task\'s notification';
      buzz.onclick = tap((t) => {
        if (t.buzz === false) delete t.buzz;
        else t.buzz = false;
        persist(c);
        hooks.syncWakePlan?.(); // the notice Android shows when the app could not run it
        openScheduled();
      });
      acts.append(run, edit, pause, buzz, cancel, ...(c === state.current ? [] : [open]));
      row.append(acts);
      box.append(row);
    }
    // one-off tasks that already ran: what came of them
    for (const d of [...(c.schedDone || [])].reverse().slice(0, 3)) {
      const row = el('div', 'sched-row done');
      row.append(el('div', 'sched-prompt', d.prompt), el('div', 'sched-history', `${when(d.at)} – ${d.result}`));
      box.append(row);
    }
  }
  const n = (state.convs || []).reduce((k, c) => k + (c.schedules?.length || 0), 0);
  $('#open-sched-sum').textContent = n ? `${n} scheduled, in ${chats.length} chat${chats.length === 1 ? '' : 's'}` : 'What the assistant will do later, in every chat';
  openSheet('#sched-sheet', true);
}
hooks.openScheduled = openScheduled;

// ---------- what this chat was allowed (decision 271) ----------
const DEVICE_OK = { calendar: '🗓 Read the calendar', contacts: '👥 Look up contacts', location: '📍 Approximate location', 'precise location': '📍 Exact location', places: '🗺 Places nearby', wifi: '📶 Wi-Fi names' };
function grantsOf(c) {
  const out = [];
  if (c?.lanGrant?.ips?.length) out.push({ key: 'lan', text: `🏠 Local network: ${c.lanGrant.ips.join(', ')} – on ${netName(c.lanGrant.net)}` });
  for (const id of c?.keyOks || []) {
    const k = (state.settings.agentKeys || []).find((x) => x.id === id);
    if (k) out.push({ key: 'akey:' + id, text: `🔑 Use your key ${k.name}` });
  }
  for (const w of c?.deviceOks || []) {
    if (/^screen of /.test(w) && okName(w) === w) continue; // from before decision 712, by the PC's name: it counts no more
    out.push({ key: 'dev:' + w, text: DEVICE_OK[w] || okName(w) });
  }
  for (const h of c?.sendOks || []) out.push({ key: 'send:' + h, text: `🌐 Send data to ${h.startsWith('mcp_') ? toolLabel(h) : h}` });
  for (const k of c?.guardOks || []) {
    const i = k.indexOf(':');
    out.push({ key: 'guard:' + k, text: `🧩 ${(state.settings.mods || []).find((m) => m.id === k.slice(0, i))?.name || k.slice(0, i)}: do not ask again about “${k.slice(i + 1)}”` });
  }
  for (const t of c?.allowedTools || []) out.push({ key: 'tool:' + t, text: `✅ ${t === 'shell_job:send' ? '⌨ Typing into a running command' : toolLabel(t)} without asking` });
  return out;
}
function updateGrantsChip() {
  const c = state.current;
  const g = grantsOf(c);
  const btn = $('#grants-btn');
  btn.hidden = !g.length;
  if (btn.hidden) return;
  btn.textContent = c.lanGrant?.ips?.length ? `🏠 ${c.lanGrant.ips.length === 1 ? c.lanGrant.ips[0] : `${c.lanGrant.ips.length} local`}${g.length > 1 ? ` +${g.length - 1}` : ''}` : `🔓 ${g.length} allowed`;
  btn.title = 'What this chat was allowed – tap to see or take back';
}
function takeBack(c, key) {
  if (key === 'lan') delete c.lanGrant;
  else if (key.startsWith('akey:')) c.keyOks = (c.keyOks || []).filter((id) => id !== key.slice(5));
  else if (key.startsWith('send:')) c.sendOks = (c.sendOks || []).filter((h) => h !== key.slice(5));
  else if (key.startsWith('guard:')) c.guardOks = (c.guardOks || []).filter((k) => k !== key.slice(6));
  else if (key.startsWith('dev:')) {
    c.deviceOks = (c.deviceOks || []).filter((w) => w !== key.slice(4));
    forgetChatOks(c.id, key.slice(4));
  } else if (key.startsWith('tool:')) c.allowedTools = (c.allowedTools || []).filter((t) => t !== key.slice(5));
}
function renderGrants() {
  const ul = $('#grants-items');
  ul.innerHTML = '';
  for (const g of grantsOf(state.current)) {
    const li = el('li', 'grant-row');
    li.append(el('span', 'grant-text', g.text));
    const x = el('button', 'ghost-btn small grant-x', 'Take back');
    x.dataset.key = g.key;
    x.onclick = () => {
      takeBack(state.current, g.key);
      hooks.grantsChanged(state.current);
      if (!grantsOf(state.current).length) openSheet('#grants-sheet', false);
      else renderGrants();
      toast('Taken back');
    };
    li.append(x);
    ul.append(li);
  }
}
hooks.grantsChanged = (c) => {
  if (c && c !== state.current) return void persist(c);
  updateGrantsChip();
  persist();
};
$('#grants-btn').onclick = () => {
  renderGrants();
  openSheet('#grants-sheet', true);
};
$('#grants-clear').onclick = () => {
  for (const g of grantsOf(state.current)) takeBack(state.current, g.key);
  hooks.grantsChanged(state.current);
  openSheet('#grants-sheet', false);
  toast('Everything taken back');
};

const prev = hooks.toolsChanged;
hooks.toolsChanged = () => {
  prev?.();
  updateGrantsChip();
  updateTodoChip();
  updateGoalChip();
  updateSchedChip();
};

// ---------- ask_user ----------
// Questions belong to the chat that asked them: they open only while that chat is on screen (the side menu marks a chat
// that is waiting for you with ❓). Tapping outside never answers: "hide" keeps the question, a chip reopens it.
const queue = []; // { convId, convTitle, questions: [{question, options}], answers: [], page, resolve, reject, hidden }
const SKIP = '(no preference – decide for yourself and say what you chose)';
const here = () => queue.find((r) => r.convId === state.current?.id);
let shown = null;

function syncAsking() {
  state.asking = new Set(queue.map((r) => r.convId));
  hooks.syncRuns?.(); // repaints the chat list
}
/**
 * One notification per chat, and it is known which question it shows (decision 607): a second question of the same chat
 * replaced the first one's notification, and its "Allow" answered the first – another command than the one on screen.
 */
function tellNext(convId) {
  if (queue.some((x) => x.convId === convId && x.told)) return; // the one on screen waits for its answer first
  const r = queue.find((x) => x.convId === convId && (x.form || x.questions.length === 1));
  // a server's form is not answered from the shade: the notification only opens the chat (decision 612)
  if (r?.form) r.told = hooks.notifyAsk?.({ convId, convTitle: r.convTitle, question: `${r.form.server.name} asks: ${r.form.message}`, form: true }) === true;
  else if (r) r.told = hooks.notifyAsk?.({ convId, convTitle: r.convTitle, question: r.questions[0].question, options: r.questions[0].options, inApp: r.questions[0].inApp }) === true;
}
function resolveReq(r, answers) {
  if (r.told || !queue.some((x) => x !== r && x.convId === r.convId && x.told)) hooks.clearAskNotification?.(r.convId);
  const i = queue.indexOf(r);
  if (i >= 0) queue.splice(i, 1);
  if (shown === r) {
    shown = null;
    openSheet('#ask-sheet', false);
  }
  syncAsking();
  updateChip();
  r.resolve(answers);
  tellNext(r.convId);
}
/** What a chat asks (decision 609, for “Needs you”). */
hooks.askingText = (convId) => {
  const r = queue.find((x) => x.convId === convId);
  return r ? r.questions[r.page]?.question || '' : '';
};
/** An answer from a notification: the question that notification showed gets it, no other. */
hooks.answerAsk = (convId, answer) => {
  const r = queue.find((x) => x.convId === convId && x.told);
  if (!r || r.form || answer == null || answer === '') return;
  resolveReq(r, r.questions.map((_, i) => (i === 0 ? String(answer) : SKIP)));
};
function updateChip() {
  const r = here();
  $('#ask-chip').hidden = !(r && (r.hidden || shown !== r));
}
function paint() {
  const r = shown;
  if (!r) return;
  for (const id of ['#ask-from', '#ask-form', '#ask-later']) $(id).hidden = !r.form;
  $('#ask-options').hidden = $('#ask-other').hidden = !!r.form;
  if (r.form) return paintForm(r);
  const q = r.questions[r.page];
  const multi = r.questions.length > 1;
  $('#ask-title').textContent = multi ? `Questions` : 'Question';
  $('#ask-pager').hidden = !multi;
  $('#ask-page').textContent = `${r.page + 1} / ${r.questions.length}`;
  $('#ask-prev').disabled = r.page === 0;
  $('#ask-next').disabled = r.page === r.questions.length - 1;
  $('#ask-question').textContent = q.question;
  const box = $('#ask-options');
  box.innerHTML = '';
  for (const o of q.options) {
    const b = el('button', 'menu-item' + (r.answers[r.page] === o ? ' current' : ''), o);
    b.onclick = () => choose(o);
    box.append(b);
  }
  $('#ask-other').value = r.answers[r.page] && !q.options.includes(r.answers[r.page]) && r.answers[r.page] !== SKIP ? r.answers[r.page] : '';
  const last = r.page === r.questions.length - 1;
  $('#ask-send').textContent = multi ? (last ? 'Send answers' : 'Next ›') : 'Answer';
  $('#ask-skip').textContent = multi ? 'Skip this one' : 'Skip – you decide';
}
function choose(value) {
  const r = shown;
  if (!r) return;
  r.answers[r.page] = value;
  if (r.questions.length === 1) return resolveReq(r, [value]);
  if (r.page < r.questions.length - 1) r.page++;
  paint();
}
function sendAll() {
  const r = shown;
  if (!r) return;
  const answers = r.questions.map((_, i) => r.answers[i] || SKIP);
  resolveReq(r, answers);
}
/** Open the question that belongs to the chat on screen (if there is one and it was not hidden). */
function showHere() {
  const r = here();
  if (shown && shown !== r) {
    openSheet('#ask-sheet', false);
    shown = null;
  }
  if (r && !r.hidden && shown !== r) {
    shown = r;
    paint();
    openSheet('#ask-sheet', true);
  }
  updateChip();
}
hooks.askUser = ({ questions, convId, convTitle, signal }) => putQuestion({ convId, convTitle, questions: questions.map((q) => ({ question: q.question, options: q.options || [], ...(q.inApp ? { inApp: true } : {}) })), answers: [] }, signal);
const putQuestion = ({ convId, convTitle, ...what }, signal) =>
  new Promise((resolve, reject) => {
    const r = { convId, convTitle, page: 0, resolve, reject, hidden: false, ...what };
    if (signal?.aborted) return reject(new Error('Stopped'));
    queue.push(r);
    syncAsking();
    showHere();
    // in the background: the question also goes to a notification you can answer from the shade
    tellNext(convId);
    signal?.addEventListener('abort', () => {
      const i = queue.indexOf(r);
      if (i < 0) return;
      queue.splice(i, 1);
      if (shown === r) {
        shown = null;
        openSheet('#ask-sheet', false);
      }
      syncAsking();
      updateChip();
      if (r.told) hooks.clearAskNotification?.(convId); // its question is gone: a tap on it must not answer another
      reject(new Error('Stopped'));
      tellNext(convId);
    });
  });

// ---------- a question of an MCP server's own (decision 612) ----------
// The same sheet, headed by the server's name: its form, or a page it wants opened – shown in full, opened only by your
// tap and in your own browser. Its words are text, never links or markup. Nothing the app knows is filled in; what the
// server itself put there as a start is, but never in a field that looks like a password or key.
hooks.askForm = ({ server, tool, message, fields, link, wait, convId, convTitle, signal }) => {
  const values = Object.fromEntries((fields || []).map((f) => [f.key, f.def]));
  return putQuestion({ convId, convTitle, questions: [], form: { server, tool, message, fields, link, wait, values, errors: {}, opened: false } }, signal);
};
function paintForm(r) {
  const { server, tool, message, fields, link, values, errors, opened } = r.form;
  $('#ask-title').textContent = `${server.name} asks`;
  $('#ask-pager').hidden = true;
  $('#ask-from').textContent = `From the MCP server “${server.name}” (${server.at || 'it runs in the built-in Linux'}), while its tool ${tool} runs. ${link ? 'The page opens in your browser; the app does not see what you do there.' : 'Your answer goes to this server, not to the assistant.'}`;
  $('#ask-question').textContent = message;
  const box = $('#ask-form');
  box.innerHTML = '';
  if (link) {
    const p = el('p', 'ask-link');
    p.append(link.before, el('b', null, link.host), link.after);
    box.append(p);
    if (link.warn) box.append(el('p', 'ask-bad', `⚠ ${link.warn}`));
    if (opened) box.append(el('p', 'hint', 'Done there? Then the tool is asked again.'));
  }
  if (fields?.some((f) => f.secret)) box.append(el('p', 'ask-bad', '⚠ This looks like a question for a password or key. Servers are not allowed to ask for those here: decline, unless you are sure.'));
  for (const f of fields || []) box.append(formRow(f, values, errors[f.key]));
  $('#ask-send').textContent = link ? (opened ? 'Done – go on' : 'Open in the browser') : `Send to ${server.name.slice(0, 24)}`;
  $('#ask-skip').textContent = 'Decline';
}
function formRow(f, values, error) {
  const row = el('div', 'ask-field');
  const id = `ask-f-${f.key.replace(/[^\w-]/g, '_')}`;
  const title = `${f.title}${f.required || f.kind === 'bool' ? '' : ' (optional)'}`;
  let input;
  if (f.kind === 'bool' || f.kind === 'many') {
    if (f.kind === 'many') row.append(el('div', 'label', title));
    for (const o of f.kind === 'many' ? f.options : [{ label: title }]) {
      const l = el('label', 'toggle small');
      const c = el('input');
      c.type = 'checkbox';
      c.checked = f.kind === 'bool' ? values[f.key] === true : values[f.key].includes(o.value);
      c.onchange = () => (values[f.key] = f.kind === 'bool' ? c.checked : c.checked ? [...values[f.key], o.value] : values[f.key].filter((v) => v !== o.value));
      l.append(c, el('span', null, o.label));
      row.append(l);
      input ||= c;
    }
  } else {
    const l = el('label', 'label', title);
    l.htmlFor = id;
    input = el(f.kind === 'one' ? 'select' : 'input', 'field');
    if (f.kind === 'one') for (const o of [{ value: '', label: 'Pick one…' }, ...f.options]) input.append(Object.assign(el('option', null, o.label), { value: o.value }));
    else {
      input.type = f.secret ? 'password' : f.kind === 'number' ? 'text' : { email: 'email', uri: 'url', date: 'date', 'date-time': 'datetime-local' }[f.format] || 'text';
      if (f.kind === 'number') input.inputMode = 'decimal';
      input.autocomplete = 'off'; // Android's own fill-in stays out of it too
    }
    input.value = values[f.key];
    input.oninput = () => (values[f.key] = input.value);
    row.append(l, input);
  }
  input.id = id;
  if (f.hint) row.append(el('p', 'hint', f.hint));
  if (error) {
    input.setAttribute('aria-invalid', 'true');
    row.append(el('p', 'ask-bad', error));
  }
  return row;
}
function sendForm(r) {
  const { fields, link, values, wait, opened } = r.form;
  if (link) {
    if (opened) return resolveReq(r, { action: 'accept' });
    import('./extras.js').then((m) => m.openExternal(link.url)).catch(() => window.open(link.url, '_blank'));
    if (!wait) return resolveReq(r, { action: 'accept' });
    r.form.opened = true; // the tool did not start: it is asked again when they are done there
    return paint();
  }
  const { errors, content } = checkForm(fields, values);
  if (!errors) return resolveReq(r, { action: 'accept', content });
  r.form.errors = errors;
  paint();
  $('#ask-form [aria-invalid]')?.focus();
}
$('#ask-later').onclick = () => shown?.form && resolveReq(shown, { action: 'cancel' });

$('#ask-send').onclick = () => {
  const r = shown;
  if (!r) return;
  if (r.form) return sendForm(r);
  const v = $('#ask-other').value.trim();
  if (v) r.answers[r.page] = v;
  if (r.questions.length === 1) return v ? choose(v) : toast('Type an answer, or pick one of the options');
  if (r.page < r.questions.length - 1) {
    r.page++;
    return paint();
  }
  sendAll();
};
$('#ask-other').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), $('#ask-send').click()));
$('#ask-skip').onclick = () => {
  const r = shown;
  if (!r) return;
  if (r.form) return resolveReq(r, { action: 'decline' });
  if (r.questions.length === 1) return resolveReq(r, [SKIP]);
  r.answers[r.page] = SKIP;
  if (r.page < r.questions.length - 1) r.page++;
  paint();
};
$('#ask-prev').onclick = () => {
  if (shown && shown.page > 0) {
    const r = shown;
    const v = $('#ask-other').value.trim();
    if (v) r.answers[r.page] = v;
    r.page--;
    paint();
  }
};
$('#ask-next').onclick = () => {
  const r = shown;
  if (r && r.page < r.questions.length - 1) {
    const v = $('#ask-other').value.trim();
    if (v) r.answers[r.page] = v;
    r.page++;
    paint();
  }
};
// hiding (the arrow, or Android's back button) keeps the question; the chip brings it back
$('#ask-hide').onclick = () => {
  if (shown) shown.hidden = true;
  shown = null;
  openSheet('#ask-sheet', false);
  updateChip();
};
new MutationObserver(() => {
  if (shown && !$('#ask-sheet').classList.contains('open')) {
    shown.hidden = true;
    shown = null;
    updateChip();
  }
}).observe($('#ask-sheet'), { attributes: true, attributeFilter: ['class'] });
$('#ask-chip').onclick = () => {
  const r = here();
  if (!r) return;
  r.hidden = false;
  showHere();
};
// switching chats: the sheet follows the chat
const prevSync = hooks.syncRuns;
hooks.syncRuns = () => {
  prevSync?.();
  showHere();
};
