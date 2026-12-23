// Helpers working for this chat (decision 282, owner: "when it calls helper there is no tell if it did something. It
// looks like the reply just ended"). Claude Code (or a model) starts helper models with ask_model; they run on after
// its reply. A 🤖 chip above the message box counts them – spinning while one works – and its sheet shows each one:
// model, task, what it is doing now, its recent steps, the files it changed, its answer when done, and Cancel.
// Commands Claude Code left running in the background (decision 284) are on the same chip and sheet.
import { cancelJob, filesSummary, jobsOf, onJobsChange } from '../modeljobs.js';
import { bgLive, bgOf, onBgChange } from '../ccbg.js';
import { openSheet } from './chatlist.js';
import { $, el, hooks, state, toast } from './core.js';

const agentName = () => hooks.phoneAgentName?.(state.current) || 'Claude Code';

const RECENT_MS = 20 * 60000; // a finished helper stays on the chip this long
const live = (j) => j.state === 'running' || j.state === 'cancelling';
const secs = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`;
};
const shown = () => {
  const c = state.current;
  if (!c) return [];
  const t = Date.now();
  return jobsOf(c.id).filter((j) => live(j) || t - (j.endedAt || 0) < RECENT_MS);
};

const bgShown = () => (state.current ? bgOf(state.current.id) : []);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
function updateChip() {
  const list = shown();
  const bg = bgShown();
  const btn = $('#helpers-btn');
  btn.hidden = !list.length && !bg.length;
  if (btn.hidden) return;
  const running = list.filter(live).length;
  const bgRunning = bg.filter(bgLive).length;
  btn.classList.toggle('busy', running + bgRunning > 0);
  const parts = [];
  if (list.length) parts.push(running ? `🤖 ${plural(running, 'helper')} working` : `🤖 ${plural(list.length, 'helper')} done`);
  if (bg.length) parts.push(bgRunning ? `⏳ ${plural(bgRunning, 'background task')} running` : `⏳ ${plural(bg.length, 'background task')} done`);
  btn.textContent = parts.join(' · ');
  btn.title = 'Work this chat started that goes on after the reply – tap to see it';
}

const BG_STATE = { running: '⏳ running', stopping: '⏹ stopping', completed: '✓ done', failed: '✗ failed', stopped: '⏹ stopped' };
const BG_TYPE = { shell: 'Shell command', bash: 'Shell command', monitor: 'Monitor', task: 'Background task' };
function bgCard(t, now) {
  const card = el('div', 'helper-card bg-card' + (bgLive(t) ? ' live' : ''));
  const head = el('div', 'helper-head');
  head.append(el('b', null, t.name && t.name !== 'Background task' ? t.name : BG_TYPE[t.type] || 'Background task'), el('span', 'dim', ` · ${BG_STATE[t.state] || t.state} · ${secs((bgLive(t) ? now : t.endedAt) - t.startedAt)}`), el('span', 'dim helper-id', t.id));
  card.append(head);
  if (t.desc) card.append(el('div', 'helper-task', t.desc));
  if (t.summary) card.append(el('div', 'helper-now', t.summary));
  if (t.lastTool && bgLive(t)) card.append(el('div', 'helper-now dim', `Last step: ${t.lastTool}`));
  if (t.out) card.append(el('div', 'helper-files dim', `Output: ${t.out}`));
  if (bgLive(t) && !t.reported) card.append(el('div', 'hint', `${agentName()} said it started this. This version of it does not say when it ends – update it with Settings › Account & models › ${agentName()} in Linux › Update.`));
  if (t.state === 'running' && t.reported && t.canStop !== false) {
    const stop = el('button', 'ghost-btn small helper-cancel', 'Stop');
    stop.onclick = () => {
      if (hooks.ccStopTask?.(state.current, t)) toast(`Asking ${agentName()} to stop it…`);
    };
    card.append(stop);
  }
  return card;
}

const STATE = { running: '⏳ working', cancelling: '⏹ stopping', done: '✓ done', failed: '✗ failed', cancelled: '⏹ cancelled', interrupted: '⚠ interrupted' };
function renderSheet() {
  const box = $('#helpers-items');
  box.innerHTML = '';
  const list = shown();
  const bg = bgShown();
  if (!list.length && !bg.length) return void box.append(el('p', 'hint', 'Nothing is working for this chat right now.'));
  const t = Date.now();
  for (const b of bg) box.append(bgCard(b, t));
  for (const j of list) {
    const card = el('div', 'helper-card' + (live(j) ? ' live' : ''));
    const head = el('div', 'helper-head');
    head.append(el('b', null, j.model || 'helper model'), el('span', 'dim', ` · ${STATE[j.state] || j.state} · ${secs((live(j) ? t : j.endedAt) - j.startedAt)}`), el('span', 'dim helper-id', j.id));
    card.append(head, el('div', 'helper-task', j.task));
    if (live(j)) card.append(el('div', 'helper-now', `Now: ${j.lastWhat} (${secs(t - j.lastAt)} ago)`));
    const files = filesSummary(j);
    if (files) card.append(el('div', 'helper-files dim', `Files: ${files}`));
    if (j.tail?.length) {
      const steps = el('details', 'helper-steps');
      steps.append(el('summary', null, `Recent steps (${j.tail.length})`));
      for (const x of j.tail.slice(-8)) steps.append(el('div', 'dim', `${secs(t - x.at)} ago · ${x.what}`));
      card.append(steps);
    }
    if (j.state === 'done' && j.result) {
      const ans = el('details', 'helper-answer');
      ans.append(el('summary', null, 'Its answer'), el('pre', 'helper-result', j.result.length > 6000 ? j.result.slice(0, 6000) + '\n…' : j.result));
      card.append(ans);
    }
    if (j.state === 'failed' && j.error) card.append(el('div', 'helper-err', j.error.slice(0, 400)));
    if (j.state === 'running') {
      const stop = el('button', 'ghost-btn small helper-cancel', 'Cancel');
      stop.onclick = () => {
        if (cancelJob(j)) toast('Cancelling the helper…');
      };
      card.append(stop);
    }
    box.append(card);
  }
}

const refresh = () => {
  updateChip();
  if ($('#helpers-sheet').classList.contains('open')) renderSheet();
};
onJobsChange(refresh);
onBgChange(refresh);
$('#helpers-btn').onclick = () => {
  renderSheet();
  openSheet('#helpers-sheet', true);
};
// the chip follows the chat on screen, and the time on it moves while a helper works
const prev = hooks.toolsChanged;
hooks.toolsChanged = () => {
  prev?.();
  updateChip();
};
setInterval(() => (shown().some(live) || bgShown().some(bgLive)) && refresh(), 5000);
updateChip();
