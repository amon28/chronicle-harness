// The run timeline's sheet (decision 593): a reply's steps, and "Replay from here". The figures: timeline.js.
import { $, el, fmtTokens, hooks, state } from './core.js';
import { openSheet } from './chatlist.js';
import { fmtMs, spanOf, timelineOf, totals } from '../timeline.js';

const money = (v) => (v === 0 ? 'free' : `$${v.toFixed(v < 0.01 ? 4 : 3)}`);
const AUTO = { goal: 'kept on by the goal', hook: 'sent back by a stop hook', check: 'sent back to check its work', lint: 'sent back by the code checks', todo: 'sent back for the to-do list' };
const what = (c) => {
  try {
    const a = JSON.parse(c.arguments || '{}');
    return String(a.command || a.path || a.query || a.url || a.name || a.title || Object.values(a).find((v) => typeof v === 'string') || '').split('\n')[0].slice(0, 80);
  } catch {
    return '';
  }
};

hooks.hasTimeline = (m) => !!(m.rounds?.length || m.t);
hooks.openTimeline = (index) => {
  const conv = state.current;
  const msg = conv?.messages[index];
  if (!msg) return;
  const steps = timelineOf(msg, state.models);
  const sum = totals(steps);
  const calls = `${sum.calls} tool call${sum.calls === 1 ? '' : 's'}`;
  $('#tl-sum').textContent = [
    `${steps.length} step${steps.length === 1 ? '' : 's'}, ${calls}`,
    sum.model ? `model ${fmtMs(sum.model)}` : '',
    sum.tools ? `tools ${fmtMs(sum.tools)}` : '',
    sum.in || sum.out ? `${fmtTokens(sum.in)} in${sum.cached ? ` (${Math.round((100 * sum.cached) / sum.in)}% cached)` : ''}, ${fmtTokens(sum.out)} out` : '',
    sum.cost != null ? `${money(sum.cost)}${sum.partCost ? ' or more' : ''}` : '',
  ].filter(Boolean).join(' · ') + (conv.acp ? '. This agent keeps its own session: the time of its tools is shown, and a replay is not possible.' : steps.some((s) => s.ms == null) ? '. Steps without a time are from before this was recorded.' : '');
  // every bar on one scale: the longest single thing in the reply
  const longest = Math.max(1, ...steps.map((s) => s.ms || 0), ...steps.flatMap((s) => s.calls.map((c) => c.ms || 0)));
  const bar = (ms, cls) => {
    const b = el('div', 'tl-bar ' + cls);
    b.style.width = `${Math.max(1, (100 * (ms || 0)) / longest)}%`;
    return b;
  };
  const box = $('#tl-list');
  box.innerHTML = '';
  for (const s of steps) {
    const row = el('div', 'tl-step');
    const head = el('div', 'tl-head');
    head.append(el('b', null, s.last ? 'Answer' : `Step ${s.n}`), el('span', 'hint', [s.ms != null ? fmtMs(s.ms) : '', s.first != null ? `${fmtMs(s.first)} to first` : '', s.in != null ? `${fmtTokens(s.in)} in, ${fmtTokens(s.out)} out` : '', s.cost != null ? money(s.cost) : ''].filter(Boolean).join(' · ')));
    row.append(head);
    if (s.ms != null) row.append(bar(s.ms, 'model'));
    if (s.text) row.append(el('div', 'tl-text', s.text.length > 160 ? s.text.slice(0, 160) + '…' : s.text));
    if (s.auto) row.append(el('div', 'hint', AUTO[s.auto] || s.auto));
    for (const c of s.calls) {
      const line = el('div', 'tl-call');
      line.append(el('span', null, `${c.status === 'error' ? '❌' : c.status === 'cancelled' ? '⚪' : c.status === 'running' ? '⏳' : '✓'} ${c.name}${what(c) ? ` – ${what(c)}` : ''}`), el('span', 'hint', fmtMs(c.ms)));
      row.append(line);
      if (c.ms != null) row.append(bar(c.ms, c.status === 'error' ? 'bad' : 'tool'));
    }
    if (s.calls.length > 1 && spanOf(s.calls) < s.calls.reduce((n, c) => n + (c.ms || 0), 0) * 0.9) row.append(el('div', 'hint', `ran together: ${fmtMs(spanOf(s.calls))}`));
    if (!conv.acp && !msg.streaming && !msg.guest) {
      const b = el('button', 'ghost-btn small', '↻ Replay from here');
      b.onclick = () => {
        openSheet('#tl-sheet', false);
        hooks.replayFrom(index, s.n - 1);
      };
      row.append(b);
    }
    box.append(row);
  }
  if (!conv.acp) box.append(el('p', 'hint', 'A replay runs in a copy of this chat: the steps before are kept, the workspace files go back to how they were, and the model takes the step again. What a step did outside the workspace (the phone, a clone in /root, the web) is not undone.'));
  openSheet('#tl-sheet', true);
};
