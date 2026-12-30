// The CI watcher's screen side (decision 591): which pushes a chat follows, the chip in the chat, the sheet with the
// result, the notification, and "Fix it". What it reads from GitHub: ciwatch.js.
import { $, el, hooks, pref, state, toast } from './core.js';
import { saveSettings } from '../store.js';
import { openSheet, persist } from './chatlist.js';
import { githubAuth } from '../github.js';
import { askGit, canUseShell } from '../shell.js';
import { failedLine, fixMessage, KEEP, latestPush, live, look, nextLook, pushedScript, pushesIn, repoOf, rerunFailed, shortRef, silentPush } from '../ciwatch.js';

const FIX = '🔧 Fix it';
const lookMs = (w) => globalThis.__ocmCiMs || nextLook(w);
let timer = null;
let looking = false;

// the chat on screen may not be in the list: a temporary one, or a new one (decision 596)
const chats = () => [...(state.convs || []), ...(state.current && !(state.convs || []).some((c) => c.id === state.current.id) ? [state.current] : [])];
const followed = () => chats().flatMap((c) => (Array.isArray(c.ci) ? c.ci.filter(live).map((w) => ({ conv: c, w })) : []));
const setHold = () => hooks.localWork?.('ci', followed().length); // Android keeps the app awake while a run is followed

/** Follow these pushes ([{ repo, branch, sha }]) for a chat. A newer push of the same branch takes the older one's place. */
hooks.ciFollow = (conv, pushes, { asked = false } = {}) => {
  if (!conv || !pushes.length || (!asked && (pref('ciFollow') === false || !githubAuth()?.token))) return;
  let added = false;
  for (const p of pushes) {
    const same = (x) => x.repo === p.repo && x.branch === p.branch;
    // seen: the same output read again (a branch is new only once)
    if (!asked && (conv.ci || []).some((x) => same(x) && (!p.sha || (x.sha && (x.sha.startsWith(p.sha) || p.sha.startsWith(x.sha)))))) continue;
    conv.ci = [{ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...p, at: p.at || Date.now(), state: 'waiting', runs: [] }, ...(conv.ci || []).filter((x) => !same(x))].slice(0, KEEP);
    added = true;
  }
  if (added) changed(conv);
  setHold();
  schedule(globalThis.__ocmCiMs || 8000);
};
/** A command's output: did it push to GitHub? at: when it ran – an agent's turn is read at its end (decision 596). */
hooks.ciSaw = (conv, output, at, { command = '', cwd = null } = {}) => {
  // git push -q says nothing (decision 611): git is asked what the other side has now
  const quiet = command && canUseShell() && pref('ciFollow') !== false && githubAuth()?.token && silentPush(command, output || '');
  if (quiet)
    return void Promise.resolve(typeof cwd === 'function' ? cwd() : cwd)
      .then((d) => askGit(conv.id, pushedScript(quiet, d || '/workspace')))
      .then((said) => said && hooks.ciSaw(conv, said, at))
      .catch(() => {});
  if (!/github\.com/i.test(output || '')) return;
  const p = pushesIn(output);
  if (p.length) hooks.ciFollow(conv, at ? p.map((x) => ({ ...x, at })) : p);
};
/** Stop on the notification: nothing is followed any more. */
hooks.ciStop = () => {
  for (const { conv, w } of followed()) {
    Object.assign(w, { state: 'error', note: 'no longer followed (stopped)' });
    changed(conv);
  }
};

function changed(conv) {
  persist(conv);
  if (state.current !== conv) return;
  renderChip();
  if ($('#ci-sheet').classList.contains('open')) renderSheet();
}
function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(tick, ms);
}
async function tick() {
  if (looking) return;
  looking = true;
  try {
    for (const { conv, w } of followed()) {
      const was = w.state;
      try {
        await look(w);
        w.misses = 0;
      } catch (e) {
        // no network, or GitHub had a hiccup: the next look; a refusal (signed out, no right to see it) ends it
        if (!live(w)) w.state = was; // the failure is known, its details did not come: asked again
        w.misses = (w.misses || 0) + 1;
        if ([401, 403, 404].includes(e?.status) || !githubAuth()?.token || w.misses > 30) Object.assign(w, { state: 'error', note: String(e?.message || e) });
      }
      if (!(conv.ci || []).includes(w)) continue; // removed or followed anew meanwhile
      if (w.state !== was) {
        if (w.state === 'failed' && document.hidden) w.told = Date.now();
        changed(conv);
        if (!live(w)) ended(conv, w);
      }
    }
  } finally {
    looking = false;
  }
  setHold();
  const next = followed();
  if (next.length) schedule(Math.min(...next.map(({ w }) => lookMs(w))));
}
function ended(conv, w) {
  if (w.state !== 'failed' && w.state !== 'passed') return;
  const bad = w.state === 'failed';
  const what = bad ? `GitHub Actions failed: ${failedLine(w)}` : 'GitHub Actions passed';
  if (document.hidden) hooks.ciNotify?.({ id: conv.id, kind: 'ci', title: `${bad ? '❌' : '✅'} ${w.repo} · ${w.branch}`, body: what, uri: `chronicle://open?conv=${encodeURIComponent(conv.id)}`, ...(bad ? { actions: [FIX] } : { quiet: true }) });
  else toast(`${w.repo}: ${what}`, bad ? 6000 : 2600);
}
/** The notification's button: for the run it named, the last one told – a chat has one such notification, and may follow several repositories (decision 730). */
hooks.ciAction = (convId, action) => {
  const conv = chats().find((c) => c.id === convId);
  const w = (conv?.ci || []).filter((x) => x.state === 'failed').sort((a, b) => (b.told || 0) - (a.told || 0))[0];
  if (w && action === FIX) fix(conv, w);
};
function fix(conv, w) {
  w.fixing = true;
  changed(conv);
  openSheet('#ci-sheet', false);
  hooks.sendToChat?.(conv.id, fixMessage(w));
}

const WORD = { waiting: 'Waiting for the run to start…', running: 'Running…', failed: 'Failed', passed: 'Passed', cancelled: 'Cancelled', none: 'No workflow ran for this push', error: 'Not followed' };
const ICON = { waiting: '⏳', running: '⏳', failed: '❌', passed: '✅', cancelled: '⚪', none: '⚪', error: '⚪' };
function renderChip() {
  const w = state.current?.ci?.[0];
  const btn = $('#ci-btn');
  // a run that passed or is being fixed needs nothing from you: the chip goes with your next message
  btn.hidden = !w || w.seen || w.state === 'none';
  if (!btn.hidden) btn.textContent = `${ICON[w.state]} CI ${w.state === 'failed' ? 'failed' : w.state === 'passed' ? 'passed' : live(w) ? 'running' : 'stopped'}`;
}
function renderSheet() {
  const conv = state.current;
  const box = $('#ci-list');
  box.innerHTML = '';
  if (!conv?.ci?.length) box.append(el('p', 'hint', 'No push followed in this chat yet.'));
  for (const w of conv?.ci || []) {
    const row = el('div', 'sched-row');
    row.append(el('b', null, `${ICON[w.state]} ${w.repo}`), el('div', 'hint', [shortRef(w), WORD[w.state] + (w.note ? `: ${w.note}` : '')].filter(Boolean).join(' · ')));
    for (const r of w.runs || []) row.append(el('div', 'hint', `${r.status !== 'completed' ? '⏳' : r.conclusion === 'success' ? '✅' : r.conclusion === 'skipped' || r.conclusion === 'neutral' || r.conclusion === 'cancelled' ? '⚪' : '❌'} ${r.name}`));
    for (const f of w.failed || []) {
      const d = el('details', 'sub-details');
      d.append(el('summary', null, `${f.job || f.run}${f.step ? ` – ${f.step}` : ''}`), el('pre', 'tool-out', f.log || 'The log could not be read with this sign-in.'));
      row.append(d);
    }
    const acts = el('div', 'row gap-sm wrap');
    if (w.state === 'failed') {
      const b = el('button', 'primary-btn small', FIX);
      b.onclick = () => fix(conv, w);
      // decision 611: a test that fails now and then, a download that broke – only ever from this button
      const again = el('button', 'ghost-btn small ci-rerun', '🔁 Re-run failed jobs');
      again.onclick = async () => {
        again.disabled = true;
        try {
          await rerunFailed(w);
          toast('GitHub is running the failed jobs again');
        } catch (e) {
          again.disabled = false;
          return toast(String(e?.message || e), 6000);
        }
        changed(conv);
        renderSheet();
        setHold();
        schedule(globalThis.__ocmCiMs || 15000);
      };
      acts.append(b, again);
    }
    const url = w.failed?.[0]?.url || w.runs?.[0]?.url;
    if (/^https:\/\/github\.com\//.test(url || '')) {
      const o = el('button', 'ghost-btn small', 'Open on GitHub');
      o.onclick = () => window.open(url, '_blank');
      acts.append(o);
    }
    if (!live(w)) {
      const again = el('button', 'ghost-btn small', 'Check again');
      again.onclick = () => hooks.ciFollow(conv, [{ repo: w.repo, branch: w.branch, sha: w.sha, ...(w.sha ? {} : { at: w.at }) }], { asked: true });
      acts.append(again);
    }
    const x = el('button', 'ghost-btn small', live(w) ? 'Stop following' : 'Remove');
    x.onclick = () => {
      conv.ci = conv.ci.filter((k) => k !== w);
      changed(conv);
      setHold();
    };
    acts.append(x);
    row.append(acts);
    box.append(row);
  }
}
$('#ci-btn').onclick = () => {
  renderSheet();
  openSheet('#ci-sheet', true);
};
/** Files › Git: the last commit of the repo named there, without a push. */
$('#git-ci').onclick = () => {
  const repo = repoOf($('#git-remote').value) || (/^[\w.-]+\/[\w.-]+$/.test($('#git-remote').value.trim()) ? $('#git-remote').value.trim() : '');
  if (!repo) return toast('Enter the GitHub repository first');
  if (!githubAuth()?.token) return toast('Sign in to GitHub first (Settings › Connections › GitHub)');
  hooks.ciLatest(state.current, repo);
};
hooks.ciLatest = async (conv, repo) => {
  try {
    const p = await latestPush(repo);
    if (!p) return toast('No GitHub Actions run in that repo yet');
    hooks.ciFollow(conv, [p], { asked: true });
    await tick();
    renderSheet();
    openSheet('#ci-sheet', true);
  } catch (e) {
    toast(String(e?.message || e), 5000);
  }
};

const prev = hooks.toolsChanged;
hooks.toolsChanged = () => {
  prev?.();
  renderChip();
};
/** You sent a message: a result that needs nothing more is out of the way. */
hooks.ciSent = (conv) => {
  const w = conv?.ci?.[0];
  if (w && !w.seen && !live(w) && (w.state !== 'failed' || w.fixing)) {
    w.seen = true;
    renderChip();
  }
};

$('#pref-cifollow').checked = pref('ciFollow') !== false;
$('#pref-cifollow').onchange = () => {
  (state.settings.prefs ||= {}).ciFollow = $('#pref-cifollow').checked;
  saveSettings(state.settings);
};
// followed before the app was closed: looked at again once the chats are there
setTimeout(() => followed().length && (setHold(), schedule(0)), 9000);
