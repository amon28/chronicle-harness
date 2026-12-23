// Google Antigravity in Linux (decision 589): its card in Settings › Account & models, its rows in the model picker, and
// what a chat needs of it (running, its models). How it is run and why it is used only this way: antigravity.js.
import { $, convIsRp, el, hooks, isGroup, pref, state, toast } from './core.js';
import { cache, saveSettings } from '../store.js';
import { openSheet, persist } from './chatlist.js';
import { canPty, canUseShell, LOGIN_SHELL, plain, shellStatus } from '../shell.js';
import { logError } from '../errorlog.js';
import { ccModelEntries, mergeModelCache, nextReset, readConfig, resetSinceAsked, usageNow } from '../ccmodels.js';
import { ccTaskInfo } from '../cctask.js';
import { isAgyModel } from '../api.js';
import { AGY_ID, AGY_NAME, agyBridge, agyEntry, agyInstall, agyModelId, agyPoll, agyStatus, agyUsage, parseAgyUsage } from '../antigravity.js';

const WHERE = 'Settings › Account & models › Antigravity in Linux';
let st = null; // the last status read from Linux
let polling = null;
let starting = null;
let models = cache('agyModels');

const agents = () => (state.settings.acpAgents ||= []);
const ready = () => cache('agyReady');
const isReady = () => !!ready()?.installed;
const running = () => agyBridge.state().running;

// ---------- the card ----------
function log(text) {
  const pre = $('#agy-log');
  pre.hidden = !text;
  pre.textContent = plain(text || '').replace(/^@@[A-Z_]+ ?/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  pre.scrollTop = pre.scrollHeight;
}
function render() {
  const installed = !!st?.installed;
  $('#agy-stop').hidden = $('#agy-chat').hidden = !running();
  $('#agy-install').disabled = !!st?.unavailable || !!st?.installing || !!polling;
  $('#agy-install').textContent = installed ? 'Update' : 'Install';
  $('#agy-start').disabled = !installed || !!starting;
  $('#agy-start').textContent = running() ? 'Restart' : 'Start';
  if (!st) return;
  const parts = [];
  if (st.unavailable) parts.push(st.unavailable);
  else {
    parts.push(st.installing || polling ? 'Installing…' : installed ? `✓ Antigravity ${st.version} installed` : 'Not installed yet.');
    if (installed) parts.push(st.auth === 'yes' ? '✓ signed in (in Antigravity)' : 'not signed in yet – sign in inside Antigravity (step 2)');
    if (running()) parts.push(`● running on 127.0.0.1:${agyBridge.state().port}`);
  }
  $('#agy-status').textContent = parts.join(' · ');
}
function seen(s) {
  if (!s?.answered) return; // Linux busy: nothing is known now that was not before
  cache('agyReady', s.installed ? { installed: true, auth: s.auth, version: s.version, at: Date.now() } : null);
}
async function refresh() {
  if (!canUseShell()) st = { unavailable: 'Antigravity in Linux works in the Android app, with the built-in Linux.' };
  else {
    const s = await shellStatus();
    if (!s.available) st = { unavailable: 'This phone cannot run the built-in Linux.' };
    else if (!s.installed) st = { unavailable: 'Install Linux first: Settings › Connections › Linux terminal › Install.' };
    else {
      try {
        st = await agyStatus();
        if (!st.answered) st = { unavailable: 'Linux did not answer – try Check again in a moment.' };
        else seen(st);
        if (st.installing) follow();
      } catch (e) {
        st = { unavailable: 'Linux did not answer: ' + (e.message || e) };
      }
    }
  }
  render();
}
/** The install's output as it comes (it runs in Linux, detached). */
function follow() {
  if (polling) return;
  polling = (async () => {
    for (;;) {
      const r = await agyPoll().catch((e) => ({ state: 'failed', log: String(e?.message || e) }));
      log(r.log);
      if (r.state === 'running') {
        render();
        await new Promise((res) => setTimeout(res, 1500));
        continue;
      }
      if (r.state === 'done') toast('Antigravity is installed – sign in inside it next');
      else {
        logError('antigravity', 'Install failed: ' + (/@@FAIL[^\n]*/.exec(r.log || '')?.[0] || String(r.log || '').trim().split('\n').slice(-3).join(' | ')));
        toast('The install stopped – see its output');
      }
      return;
    }
  })().finally(() => {
    polling = null;
    refresh();
  });
}
/** Start (or restart) the bridge, and point the chats' agent at it. */
function start() {
  starting ||= (async () => {
    hooks.acpForget?.(AGY_ID);
    const r = await agyBridge.start({ cwd: '/root' });
    state.settings.acpAgents = [...agents().filter((a) => a.id !== AGY_ID), agyEntry(r.port, '/root')];
    saveSettings(state.settings);
    hooks.renderAcpAgents?.();
    log('');
  })().finally(() => {
    starting = null;
    render();
  });
  render();
  return starting;
}

$('#agy-install').onclick = async () => {
  $('#agy-install').disabled = true;
  log('Starting the install…');
  try {
    await agyInstall();
    follow();
  } catch (e) {
    log(e.message || String(e));
  }
  render();
};
$('#agy-recheck').onclick = () => refresh();
$('#agy-terminal').onclick = () => {
  openSheet('#settings-sheet', false);
  // typed at the prompt, not run: the user presses Enter and signs in there
  if (canPty() && hooks.openFullTerminal) return hooks.openFullTerminal(LOGIN_SHELL, 'Terminal', { prefill: 'agy login --no-browser' });
  hooks.openSimpleTerminal?.();
  toast('Signing in needs the full terminal (Settings › Connections › Linux terminal › 🖥 Full terminal)');
};
$('#agy-start').onclick = async () => {
  try {
    await start();
    toast('Antigravity is running – New chat, or pick it in the model picker');
  } catch (e) {
    log(e.message || String(e));
    logError('antigravity', 'Start failed: ' + (e.message || String(e)));
    toast('Antigravity did not start');
  }
};
$('#agy-stop').onclick = async () => {
  hooks.acpForget?.(AGY_ID);
  await agyBridge.stop().catch(() => {});
  toast('Antigravity in Linux stopped');
  refresh();
};
$('#agy-chat').onclick = () => {
  const a = agents().find((x) => x.id === AGY_ID);
  if (a) hooks.acpNewChat?.(a);
};
$('#agy-box').addEventListener('toggle', () => $('#agy-box').open && refresh());

// ---------- a chat's needs ----------
/** Before a message: running and answering, else started (again). A busy phone gets a few seconds before a restart. */
hooks.agyEnsure = async () => {
  if (starting) return starting;
  if (running()) {
    for (const ms of [0, 1500, 3000, 5000]) {
      if (ms) await new Promise((res) => setTimeout(res, ms));
      if (await agyBridge.healthy()) return;
      if (ms && !(await agyBridge.diagnose()).alive) break;
    }
    logError('antigravity', 'Antigravity did not answer – starting it again');
  }
  if (!st?.installed) {
    st = await agyStatus();
    if (!st.answered) throw new Error("The app's Linux did not answer – it may still be starting; try again in a moment");
    seen(st);
  }
  if (!st.installed) throw new Error(`it is not installed yet – ${WHERE}`);
  await start();
};
let warming = null;
/** An Antigravity chat was opened: it starts while you read and type (as Claude Code does, decision 178). */
hooks.agyWarm = (conv) => {
  hooks.ccKeepAlive?.(isReady(), conv);
  if (warming || !isReady()) return;
  warming = hooks
    .agyEnsure()
    .catch(() => {}) // a send says what is wrong
    .finally(() => {
      warming = null;
      hooks.ccPrewarm?.(conv);
    });
};

// ---------- its models ----------
let odd = false; // said once per app run
hooks.agyConfigSeen = (options, seen) => {
  models = mergeModelCache(models, options, seen);
  if (!readConfig(options).models.length && !odd) {
    odd = true;
    logError('antigravity', `Antigravity sent no model list that Chronicle can read. Its options: ${JSON.stringify((options || []).map((o) => ({ id: o?.id, category: o?.category, type: o?.type, n: o?.options?.length }))).slice(0, 600)}`);
  }
  cache('agyModels', models);
  hooks.updateModelUI?.();
  if ($('#model-sheet').classList.contains('open')) hooks.renderModelList?.();
};
// a model whose levels are not known yet (it was never the session's model): the three nearly all of them have. The
// nearest one a model has is what is set (ccmodels.js mapEffort); a model without any shows none once it was used
const LEVELS = ['low', 'medium', 'high'];
const thinking = (value) => {
  const known = value ? models?.effort?.[value] : LEVELS;
  const effort = known || LEVELS;
  return { capabilities: { reasoning: { supported: effort.length > 0, effort } } };
};
const nowNamed = () => models?.models?.find((m) => m.value === models.current)?.name || '';
/** Its own default first, then the models its last session offered. */
const entries = () => [
  { id: agyModelId(''), value: '', name: AGY_NAME, description: `The model Antigravity picks by itself${nowNamed() ? ` (last: ${nowNamed()})` : ''}.`, ...thinking(models?.current && models.models?.length ? models.current : '') },
  ...(models?.models?.length ? ccModelEntries(models) : []).map((m) => ({ ...m, id: agyModelId(m.ccValue), value: m.ccValue, name: `${AGY_NAME} · ${m.name}`, ...thinking(m.ccValue) })),
];
const entryOf = (value) => entries().find((m) => m.value === (value || '')) || { id: agyModelId(value), value, name: `${AGY_NAME} · ${value}`, ...thinking(value) };
hooks.agyModelName = (value) => entryOf(value).name;
hooks.agyShown = (conv) => ({ ...entryOf(conv.acp.model), source: 'antigravity' });

const offered = () => {
  const conv = state.current;
  return isReady() && !(conv && isGroup(conv)); // one-on-one roleplays too (decision 590); a group chat has several speakers, a session one
};
/** The antigravity tool (decision 590): offered like claude_code – installed, signed in, not in roleplays or groups. */
hooks.agyTaskInfo = (conv) => ccTaskInfo({ on: true, ready: ready(), rp: !!conv && (convIsRp(conv) || isGroup(conv)), cache: models });
// Background text jobs on it (decision 594): the user's own choice, off by default – the terms may not allow it
hooks.agyJobsOn = () => pref('agyJobs') === true && isReady() && ready()?.auth !== 'no';
hooks.agyJobModels = () => (hooks.agyJobsOn() ? entries().map((m) => [m.id, m.name]) : []);
$('#pref-agy-jobs').checked = pref('agyJobs') === true;
$('#pref-agy-jobs').onchange = () => {
  const on = $('#pref-agy-jobs').checked;
  const p = (state.settings.prefs ||= {});
  p.agyJobs = on;
  // off: a job set to it goes back to its normal choice, so nothing is sent there or fails because of it
  if (!on) for (const [k, v] of [['helperModel', 'auto'], ['learnModel', 'auto'], ['advisorModel', ''], ['asrTrModel', '']]) if (isAgyModel(p[k])) p[k] = v;
  saveSettings(state.settings);
  hooks.fillJobModels?.();
  if (on) toast('Now pick Antigravity for the jobs you want: Settings › Tools & agent, or Memory');
};
const fav = (m) => !!hooks.isFav?.(m.id);
hooks.agyModelCount = (onlyFav = false) => (offered() ? entries().filter((m) => !onlyFav || fav(m)).length : 0);
function pick(m) {
  const conv = state.current;
  if (!conv) return;
  if (state.runs.has(conv.id)) return toast('Wait for the reply to finish (or stop it), then pick another model');
  if (conv.acp && !conv.acp.cc) return toast('This chat stays with its agent – pick Antigravity in another chat');
  if (conv.acp?.agentId !== AGY_ID) {
    // from Claude Code: its session is let go; Antigravity gets the chat so far with your next message
    if (conv.acp) hooks.acpCloseSession?.(conv.acp.agentId, conv.acp.sessionId, conv);
    conv.acp = { agentId: AGY_ID, cc: true };
  }
  if (m.value) conv.acp.model = m.value;
  else delete conv.acp.model;
  if (conv.messages.some((x) => !x.greeting)) persist(conv);
  hooks.updateModelUI?.();
  openSheet('#model-sheet', false);
  if (ready()?.auth === 'no') toast(`Sign in inside Antigravity first: ${WHERE}`, 4000);
  else hooks.agyWarm(conv);
}
/** Its rows for the picker's A–Z list. A pick is for the open chat; new chats keep following your normal model. */
hooks.agyModelRows = (q, current, { onlyFav = false } = {}) =>
  offered()
    ? entries()
        .filter((m) => (!onlyFav || fav(m)) && (!q || `${m.name} ${m.value}`.toLowerCase().includes(q)))
        .map((m) => {
          const active = current?.id === m.id;
          const b = el('button', 'model-item cc-model agy-model' + (active ? ' active' : ''));
          const top = el('div', 'model-top');
          top.append(el('span', 'model-title', m.name));
          if (active) top.append(el('span', 'check', '✓'));
          if (hooks.favStar) top.append(hooks.favStar(m.id, m.name));
          const badges = el('div', 'badges');
          badges.append(el('span', 'badge', 'antigravity'), el('span', 'badge', 'this chat'));
          b.append(top, badges, el('div', 'model-desc', m.description || 'Runs in your Antigravity in this phone’s Linux, on your own Google account.'));
          b.onclick = () => pick(m);
          return { name: m.name, node: b };
        })
    : [];

/** The Antigravity chip: its models under their own heading, with ↻ (as Claude Code's, decision 560). */
hooks.renderAgyModels = (list, q, current) => {
  const rows = hooks.agyModelRows(q, current);
  if (!rows.length) return;
  const head = el('div', 'cc-models-head');
  head.append(el('span', 'cc-models-title', 'Antigravity (your Google account)'));
  const again = el('button', 'icon-btn small cc-models-refresh', '↻');
  again.type = 'button';
  again.disabled = !!asking;
  again.title = asking ? 'Asking Antigravity…' : 'Ask Antigravity for its models again';
  again.setAttribute('aria-label', 'Ask Antigravity for its models again');
  again.onclick = () => askModels(true);
  head.append(again);
  list.append(head);
  if (ready()?.auth === 'no') list.append(el('p', 'hint cc-note', `Not signed in yet – ${WHERE}.`));
  else if (!models?.models?.length) list.append(el('p', 'hint cc-note', asking ? 'Loading its models…' : 'Its list of models loads when Antigravity answers.'));
  list.append(...rows.map((r) => r.node));
};
const MODELS_FRESH = 12 * 60 * 60 * 1000;
let asking = null;
let askedAt = 0;
/** Its models, asked in a session of the app's own with no message in it: nothing of your limits is used (decision 595). */
function askModels(said = false) {
  asking ||= (async () => {
    askedAt = Date.now();
    const { client } = await hooks.ccClient(AGY_ID);
    const scratch = await hooks.ccScratchFolder?.('agy-jobs');
    const sid = await client.newSession(scratch?.cwd || '/root');
    const config = client.configs.get(sid);
    await client.closeSession(sid).catch(() => {});
    hooks.agyConfigSeen(config);
    const n = readConfig(config).models.length;
    if (!n) throw new Error('it sent no model list (see the error log)');
    if (said) toast(`${n} model${n === 1 ? '' : 's'} from Antigravity`);
  })()
    .catch((e) => {
      if (said) toast(`Could not ask Antigravity: ${String(e?.message || e).slice(0, 200)}`, 5000);
      else logError('antigravity', 'Its models could not be asked for: ' + (e?.message || e));
    })
    .finally(() => {
      asking = null;
      if ($('#model-sheet').classList.contains('open')) hooks.renderModelList?.();
    });
  if ($('#model-sheet').classList.contains('open')) hooks.renderModelList?.();
  return asking;
}
/** The picker opened: its models are asked for when none are known or the list is half a day old (not twice in a few minutes). */
hooks.agyPickerOpened = () => {
  if (!offered() || ready()?.auth === 'no' || asking || Date.now() - askedAt < 5 * 60 * 1000) return;
  // started for this only when no list is known at all: later it is asked while it runs anyway
  if (!models?.models?.length || (running() && Date.now() - (models.at || 0) > MODELS_FRESH)) askModels();
};

// ---------- its usage, in the side menu (decision 595) ----------
const USAGE_FRESH = 5 * 60 * 1000;
let usage = cache('agyUsage');
let reading = null;
let triedAt = 0;
let resetTimer = null;
const usageOn = () => pref('showAgyUsage') !== false;
const until = (t) => {
  const mins = Math.max(0, Math.ceil((t - Date.now()) / 6e4));
  const h = Math.floor(mins / 60);
  return !mins ? 'now' : h >= 48 ? `${Math.round(h / 24)}d` : h ? `${h}h ${mins % 60}m` : `${mins}m`;
};
/** `agy usage` in Linux: Antigravity's own command, no message sent. In the background only while Antigravity runs. */
function readUsage({ asked = false } = {}) {
  if (!isReady() || !usageOn() || ready()?.auth === 'no') return null;
  if (!asked && (!running() || Date.now() - triedAt < USAGE_FRESH || (usage && Date.now() - usage.at < USAGE_FRESH && !resetSinceAsked(usage)))) return null;
  triedAt = Date.now();
  reading ||= agyUsage()
    .then((out) => {
      const u = parseAgyUsage(out);
      if (u) return void cache('agyUsage', (usage = u));
      // without a line that looks like an e-mail address
      const said = out.replace(/^@@.*$/gm, '').split('\n').filter((l) => !/\S@\S+\.\S/.test(l)).join('\n').trim().slice(0, 800);
      logError('antigravity', `Its usage could not be read – it said:\n${said || '(nothing)'}`);
      if (asked) toast(/sign in/i.test(said) ? 'Antigravity is not signed in' : 'Antigravity gave no usage figures (its answer is in the error log)', 4000);
    })
    .catch((e) => asked && toast(`Could not ask Antigravity: ${String(e?.message || e).slice(0, 160)}`, 4000))
    .finally(() => {
      reading = null;
      renderUsage();
    });
  renderUsage();
  return reading;
}
function renderUsage() {
  const box = $('#agy-usage-line');
  const shown = isReady() && usageOn() && ready()?.auth !== 'no' && (!!usage?.windows?.length || running());
  box.hidden = !shown;
  box.innerHTML = '';
  clearTimeout(resetTimer);
  if (!shown) return;
  const title = el('div', 'go-usage-title');
  title.append(hooks.usageName ? hooks.usageName('Antigravity usage', 'agy') : el('span', null, 'Antigravity usage'));
  const again = el('button', 'go-usage-link', reading ? 'Asking…' : 'Refresh');
  again.type = 'button';
  again.disabled = !!reading;
  again.onclick = () => readUsage({ asked: true });
  title.append(again);
  box.append(title);
  if (!usage?.windows?.length) return void box.append(el('p', 'go-usage-msg hint', reading ? 'Asking Antigravity…' : 'No figures yet.'));
  const cur = usageNow(usage);
  const next = nextReset(usage);
  if (next && next - Date.now() < 864e5) resetTimer = setTimeout(() => (renderUsage(), readUsage()), next - Date.now() + 1000);
  const top5 = cur.windows.filter((w) => w.key === '5h').sort((a, b) => b.pct - a.pct)[0];
  const topW = cur.windows.filter((w) => w.key === 'week').sort((a, b) => b.pct - a.pct)[0];
  hooks.setUsageSum?.('agy', [top5 && `5h ${Math.round(top5.pct)}%`, topW && `wk ${Math.round(topW.pct)}%`].filter(Boolean).join(' · '));
  for (const w of cur.windows.slice(0, 8)) {
    const row = el('div', 'meter' + (w.pct >= 100 ? ' limited' : w.pct >= 80 ? ' high' : ''));
    const top = el('div', 'meter-top');
    top.append(el('span', null, w.label), el('span', 'dim', `${Math.round(w.pct)}%${w.wasReset ? ' · reset since' : w.resetsAt ? ` · resets ${until(w.resetsAt)}` : ''}`));
    const bar = el('div', 'meter-bar');
    const fill = el('i');
    fill.style.width = w.pct + '%';
    bar.append(fill);
    row.append(top, bar);
    box.append(row);
  }
}
hooks.agyDrawer = () => {
  renderUsage();
  readUsage();
};
hooks.agyUsagePref = () => renderUsage();
renderUsage();
