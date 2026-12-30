// Claude Code in Linux (Settings › Account & models): install the official CLI and its ACP adapter in the app's Linux, let the
// user sign in to it themselves in the 🐧 terminal, start it behind acp-bridge on 127.0.0.1, chat with it.
// Chronicle offers no sign-in of its own and never touches Claude Code's credentials (claudecode.js, decision 163).
import { logError } from '../errorlog.js';
import { $, hooks, pref, state, toast, chatById } from './core.js';
import { setPref } from './extras.js';
import { saveSettings } from '../store.js';
import { openSheet } from './chatlist.js';
import { canPty, canUseShell, LOGIN_SHELL, plain, runShell, shellStatus } from '../shell.js';
import { MEM_SCRIPT, memText, parseMem } from '../memreport.js';
import { AGENT_ID, DIR, NODE_MIN, agentEntry, autoMemoryCmd, parseCcSetting, authLabel, bridgeHealthy, bridgeState, ccExec, diagnoseBridge, cleanCwd, fastStart, pollInstall, readStatus, setChatsMount, startBridge, startInstall, stopBridge } from '../claudecode.js';
import { AGENTS_SKILLS_DIR, SKILLS_DIR, ccSkills, syncCcSkills } from '../ccskills.js';
import { hostPath } from '../shellfs.js';
import { cache } from '../store.js';
import { httpRequest } from '../api.js';
import { isNewer, latestVersion } from '../ccupdate.js';

// the chats' workspaces bound into Claude Code's Linux at /chats (decision 166); none in the web build
setChatsMount(() => (globalThis.__ocmCcChatsHost !== undefined ? globalThis.__ocmCcChatsHost : canUseShell() ? hostPath('work') : ''));

let st = null; // the last status read from Linux
let polling = null;
let starting = null;

const cc = () => (state.settings.claudeCode ||= {});
const agents = () => (state.settings.acpAgents ||= []);
const phoneAgent = () => agents().find((a) => a.id === AGENT_ID);

function show(id, on) {
  const n = $(id);
  if (n) n.hidden = !on;
}
function log(text) {
  const pre = $('#cc-log');
  if (!pre) return;
  pre.hidden = !text;
  const near = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
  pre.textContent = plain(text).replace(/^@@[A-Z_]+.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  if (near) pre.scrollTop = pre.scrollHeight;
}

// decision 498: the card's switches for Claude Code's own settings (made before render() first runs)
// decision 538: idle compaction by the kind of chat – Chronicle's own settings, sent with each chat's session
const renderIdle = (installed) => {
  const row = $('#cc-idle-row');
  if (!row) return;
  row.hidden = !installed;
  $('#cc-idle-agent').checked = pref('ccIdleAgent') !== false;
  $('#cc-idle-rp').checked = !!pref('ccIdleRp');
};
for (const [box, key, what] of [['#cc-idle-agent', 'ccIdleAgent', 'agent chats'], ['#cc-idle-rp', 'ccIdleRp', 'roleplays']])
  $(box)?.addEventListener('change', (e) => {
    setPref(key, e.target.checked);
    const again = bridgeState().running ? ' Open chats use it once Claude Code is restarted (Restart above).' : '';
    toast(`Idle compaction ${e.target.checked ? 'on' : 'off'} for ${what}.${again}`, 5000);
  });
const renderAutoMemory = ccSwitch({ row: '#cc-automem-row', box: '#cc-automem', note: '#cc-automem-note', field: 'autoMemory', cmd: autoMemoryCmd, what: 'Auto memory', offSaid: 'Claude Code no longer keeps or reads its own memory notes.', onSaid: 'Claude Code keeps its own memory notes again.' });

/** The status line and which buttons make sense now. */
function render() {
  const line = $('#cc-status');
  if (!line) return;
  const run = bridgeState();
  const installed = !!st?.installed;
  show('#cc-stop', run.running || !!st?.running);
  show('#cc-chat', run.running);
  $('#cc-install').disabled = (!!st?.unavailable && !installed) || !!st?.installing || !!polling; // no Linux: nothing to install it in, as for Codex (decision 764)
  const upd = updateInfo();
  $('#cc-install').textContent = installed ? (upd ? `Update to ${upd.latest}` : 'Update') : 'Install';
  $('#cc-start').disabled = !installed || !!starting;
  $('#cc-start').textContent = run.running ? 'Restart' : 'Start';
  renderIdle(installed);
  renderAutoMemory(installed);
  if (!st) return;
  const parts = [];
  if (st.unavailable) parts.push(st.unavailable);
  else {
    if (st.installing || polling) parts.push('Installing…');
    else if (installed) parts.push(`✓ Claude Code ${st.claude} installed (Node ${st.node})`);
    if (installed && upd && !st.installing && !polling) parts.push(`⬆ Update available: ${upd.latest} (you have ${upd.installed})`);
    else if (st.nodeMajor && st.nodeMajor < NODE_MIN) parts.push(`Node ${st.node} is too old: Claude Code needs Node ${NODE_MIN} or newer. Settings › Connections › Linux terminal › Switch to Debian (or remove and install Linux again) gives a newer one.`);
    else if (!installed) parts.push('Not installed yet.');
    if (installed) parts.push(st.auth === 'yes' ? `✓ ${authLabel(st)} (in Claude Code)` : `${authLabel(st)} – sign in inside Claude Code (step 2)`);
    if (run.running) parts.push(`● running on 127.0.0.1:${run.port} in ${run.cwd}`);
    else if (st.running) parts.push('● running from before – Restart to connect');
  }
  line.textContent = parts.join(' · ');
}

// ---------- Claude Code's own settings: idle compaction (decision 492), its memory (498) ----------
/** A switch on the card for one of Claude Code's settings.json values: shown as the file has it, written there. */
function ccSwitch({ row, box, note, field, cmd, what, offSaid, onSaid }) {
  let busy = false;
  const render = (installed) => {
    if (!$(row)) return;
    $(row).hidden = !installed;
    const v = st?.[field];
    if (!busy) $(box).checked = v !== 'off';
    $(box).disabled = busy || v === 'unreadable';
    $(note).textContent = v === 'unreadable' ? "Claude Code's settings.json could not be read – fix it in the 🐧 terminal first" : '';
  };
  const set = async (on) => {
    if (busy) return;
    busy = true;
    render(true);
    let r;
    try {
      r = parseCcSetting((await ccExec(cmd(on), { timeoutMs: 30000 }))?.output);
    } catch (e) {
      r = { error: e.message || String(e) };
    }
    busy = false;
    if (r.error) {
      logError('claudecode', `${what} setting: ${r.error}`);
      toast('Could not change it: ' + r.error, 5000);
    } else {
      if (st) st[field] = r.state;
      const again = bridgeState().running ? ' Restart above so open chats use it.' : '';
      toast((on ? onSaid : offSaid) + again, 5000);
    }
    render(true);
  };
  $(box)?.addEventListener('change', (e) => set(e.target.checked));
  return render;
}

// ---------- update notice (decision 248) ----------
/** { installed, latest } when the registry has a newer Claude Code than the one installed, else null. */
function updateInfo() {
  const installed = st?.claude || cache('ccReady')?.claude || '';
  const latest = cache('ccLatest')?.version || '';
  return installed && latest && isNewer(latest, installed) ? { installed: installed.replace(/\s*\(.*\)$/, ''), latest } : null;
}
hooks.ccUpdateInfo = updateInfo;
let checking = null;
/** Asked when Claude Code's status is read: the newest version (at most about once a day), and a word once per version. */
hooks.ccCheckUpdate = (installed) => {
  if (checking) return checking;
  checking = latestVersion({ http: (u, o) => (globalThis.__ocmNpmHttp || httpRequest)(u, o), known: cache('ccLatest') })
    .then((l) => {
      if (l && l.at !== cache('ccLatest')?.at) cache('ccLatest', l);
      render();
      const u = updateInfo();
      // said once per new version, when it is found (in a chat or in Settings): the card keeps saying it
      if (u && cache('ccLatestTold') !== u.latest && isNewer(u.latest, installed || u.installed)) {
        cache('ccLatestTold', u.latest);
        toast(`Claude Code ${u.latest} is out (you have ${u.installed}) – Settings › Account & models › Claude Code in Linux › Update`, 6000);
      }
    })
    .catch(() => {})
    .finally(() => (checking = null));
  return checking;
};

async function refresh() {
  if (!canUseShell()) {
    st = { unavailable: 'Claude Code in Linux works in the Android app, with the built-in Linux.' };
    return render();
  }
  const s = await shellStatus();
  if (!s.available) st = { unavailable: 'This phone cannot run the built-in Linux.' };
  else if (!s.installed) st = { unavailable: 'Install Linux first: Settings › Connections › Linux terminal › Install.' };
  else {
    try {
      const now = await readStatus();
      if (!now.answered) throw new Error('it may be busy – try Check again in a moment');
      st = now;
    } catch (e) {
      st = { ...st, unavailable: 'Linux did not answer: ' + (e.message || e) }; // what was known stays
    }
    if (st.installing && !st.unavailable && !polling) follow();
    hooks.ccStatusSeen?.(st);
  }
  render();
}

/** Show the install's output as it comes (the install itself runs in Linux, detached). */
function follow() {
  if (polling) return;
  polling = (async () => {
    for (let silent = 0; ; ) {
      const r = await pollInstall().catch((e) => ({ state: 'failed', answered: false, log: String(e?.message || e) }));
      // Linux busy (that is when an install runs): one look without an answer does not mean it stopped (decisions 721, 723)
      if (!(r.answered ?? r.state !== 'none') && ++silent < 8) {
        await new Promise((res) => setTimeout(res, 1500));
        continue;
      }
      silent = 0;
      log(r.log);
      if (r.state !== 'running') {
        if (r.state === 'done') toast(`Installed: Claude Code ${r.versions.claude || ''}`.trim());
        else if (r.state === 'node-old') toast(`Node ${r.nodeOld || ''} is too old – Claude Code needs Node ${NODE_MIN}+`);
        else if (r.state === 'failed') {
          // the end of the install's output says why: kept in the error log too
          logError('claudecode', 'Install failed: ' + (String(r.log || '').match(/@@FAIL[^\n]*/)?.[0] || String(r.log || '').trim().split('\n').slice(-3).join(' | ')));
          toast('The install stopped – see its output');
        }
        return;
      }
      render();
      await new Promise((res) => setTimeout(res, 1500));
    }
  })().finally(() => {
    polling = null;
    refresh();
  });
}

async function install() {
  $('#cc-install').disabled = true;
  // until the status is read again: should the app close halfway, the next start looks first
  if (cache('ccReady')) cache('ccReady', { ...cache('ccReady'), unsure: true });
  log('Starting the install…');
  try {
    await startInstall();
    follow();
  } catch (e) {
    log(e.message || String(e));
    $('#cc-install').disabled = false;
  }
  render();
}

/** Start (or restart) the bridge and point the phone agent at it. */
function start(cwd = cc().cwd || '/root') {
  if (starting) return starting;
  starting = (async () => {
    hooks.acpForget?.(AGENT_ID);
    const r = await startBridge({ cwd });
    cc().cwd = cleanCwd(cwd);
    const entry = agentEntry(r.port, cwd);
    state.settings.acpAgents = [...agents().filter((a) => a.id !== AGENT_ID), entry];
    saveSettings(state.settings);
    hooks.renderAcpAgents?.();
    // an earlier attempt's error (another port, a start that timed out) no longer applies: it is running now
    log('');
    return entry;
  })().finally(() => {
    starting = null;
    render();
  });
  render();
  return starting;
}

hooks.ccRunning = () => bridgeState().running;

/**
 * Chronicle's enabled skills (packs and imported plugins too) as Claude Code skills in ~/.claude/skills (decision
 * 166), before a Claude Code session starts and whenever they changed: a signature of all of them is compared
 * first, so an unchanged set costs nothing. Only the folders Chronicle wrote are ever changed or removed.
 */
const skillCopies = {
  claude: { skillsDir: SKILLS_DIR, dir: DIR, synced: null, syncing: null }, // synced: the signature last written (null: not yet in this app run)
  agents: { skillsDir: AGENTS_SKILLS_DIR, dir: `${DIR}/agents`, synced: null, syncing: null }, // Codex and Antigravity (decision 643)
};
/** An agent was stopped: its skills are looked at again at the next start (Linux may have been set up anew meanwhile). */
hooks.ccSkillsForget = () => Object.values(skillCopies).forEach((at) => (at.synced = null));
/** For whom: an agent's id – Claude Code's folder for Claude Code (and with none given), ~/.agents/skills for the others. */
hooks.ccSyncSkills = async (agentId = AGENT_ID) => {
  const at = skillCopies[agentId === AGENT_ID ? 'claude' : 'agents'];
  if (at.syncing) return at.syncing;
  at.syncing = (async () => {
    const prepared = await ccSkills(state.settings.agentSkills, at.skillsDir);
    if (prepared.signature === at.synced) return null;
    const r = await syncCcSkills(null, { exec: (cmd) => ccExec(cmd), dir: at.dir, skillsDir: at.skillsDir, prepared });
    if (r.wrote.length >= r.need.length) at.synced = prepared.signature; // a partial write is retried on the next send
    if (r.user.length) console.warn(`${at.skillsDir}: a folder of your own has the name, so it was left alone:`, r.user.join(', '));
    return r;
  })().finally(() => (at.syncing = null));
  return at.syncing;
};
/** Before a message to the phone agent: running and answering with our secret, else started again. */
/**
 * Opening a Claude Code chat (or picking one of its models) starts Claude Code in the background (decision 178): after
 * an app update or restart Linux starts empty, and starting the bridge and Claude Code under proot takes a while – done
 * while you read and type instead of after you press send. Nothing happens when it already runs or is not set up.
 */
let warming = null;
hooks.ccWarm = (conv) => {
  const other = hooks.phoneAgentOf?.(conv) || hooks.agentPreset?.(conv)?.part; // Antigravity, Codex (decisions 589, 601, 644)
  if (other) return other.warm(conv);
  const cc = conv?.acp ? conv.acp.agentId === AGENT_ID : !!hooks.ccShown?.();
  // the background protection is held while a Claude Code chat is the open one: Android stopping the app's Linux
  // in the background kills every open session with it, and the next message pays the whole ladder again
  hooks.ccKeepAlive?.(cc && !!(st?.installed || hooks.ccIsReady?.()), conv?.acp ? conv : null);
  if (!cc || warming || !(st?.installed || hooks.ccIsReady?.())) return;
  if (bridgeState().running) {
    hooks.ccPrewarm?.(conv); // already up: the chat's dead session is picked up now, not when you press send
    return;
  }
  warming = hooks
    .claudeCodeEnsure()
    .catch(() => {}) // a real send says what is wrong; a warm-up stays quiet
    .finally(() => {
      warming = null;
      hooks.ccPrewarm?.(conv); // the bridge came up: pick up the session while you read and type
    });
};

/** Installed and signed in when last looked at, and nothing done to it since: it can be started without asking again. */
const seenReady = () => {
  const r = cache('ccReady');
  return !!r?.installed && r.auth !== 'no' && !r.unsure;
};
/**
 * The status that a start did not wait for is read later (two starts of claude, in the shell that a message needs too):
 * once a message was sent, when no reply has been written for a while. Not if the card or the picker read it meanwhile.
 */
let owed = 0; // since when
let lateTimer = 0;
function readLater(calm = false) {
  clearTimeout(lateTimer);
  lateTimer = setTimeout(async () => {
    if ((cache('ccReady')?.at || 0) > owed) owed = 0;
    if (!owed) return;
    if (state.runs?.size) return readLater();
    if (document.hidden) return document.addEventListener('visibilitychange', () => readLater(), { once: true });
    if (!calm) return readLater(true);
    const now = await readStatus().catch(() => null);
    if (!now?.answered) return; // Linux is busy: after the next message
    owed = 0;
    st = now;
    hooks.ccStatusSeen?.(st);
    if (st.installing) follow();
    else if (!st.installed) toast('Claude Code is not installed in Linux any more – Settings › Account & models › Claude Code', 6000);
    render();
  }, globalThis.__ocmCcLateMs || 15000);
}

hooks.claudeCodeEnsure = async () => {
  await ensure();
  if (owed && state.runs?.size) readLater(); // a message, not the warm-up
};
async function ensure() {
  if (bridgeState().running) {
    // a phone that just woke up (the app came back from the background) can be slow to answer for a few seconds: asked
    // again before Claude Code is restarted – a restart ends every open session, and the next message would have to
    // send the whole chat again (decision 234)
    if (await bridgeHealthy()) return;
    await new Promise((res) => setTimeout(res, 1500)); // a phone just woken up can be slow for a moment
    if (await bridgeHealthy()) return;
    // still no answer: Linux is asked whether the bridge is alive before it is restarted – a restart ends every open
    // session, other chats' running replies too (decision 254)
    const d = await diagnoseBridge().catch(() => ({ alive: false }));
    if (d.alive) {
      for (const ms of [3000, 4000, 5000]) {
        await new Promise((res) => setTimeout(res, ms));
        if (await bridgeHealthy()) return;
      }
      // alive but too busy to answer: with other Claude Code replies running, only this send fails – they go on
      const others = [...(state.runs?.keys?.() || [])].some((id) => chatById(id)?.acp?.agentId === AGENT_ID);
      if (others) throw new Error(`Claude Code is running but too busy to answer right now (${d.why || 'Linux is busy'}) – try again when the other chat's reply is done`);
    }
    // Linux took long to say so, and another chat's message has started it meanwhile (decision 721): its reply was ended
    if (await bridgeHealthy()) return;
    logError('claudecode', `Claude Code did not answer${d.alive ? ' for about 15 s' : ''} – starting it again (open sessions are reopened from disk when it can)${d.why ? `: ${d.why}` : ''}`);
  }
  const at = () => phoneAgent()?.cwd || cc().cwd || '/root';
  let failed = null;
  if (fastStart() && (st?.installed || seenReady())) {
    try {
      await start(at());
      if (!st?.installed) owed ||= Date.now();
      return;
    } catch (e) {
      failed = e; // the status says why, or that all is there: then this is the error
    }
  }
  const now = failed || !st?.installed ? await readStatus().catch(() => st) : st;
  // the check ran to its end (parseStatus sets answered): an empty answer is a busy Linux, not a missing install, and
  // changes nothing that is remembered
  if (now && !now.answered) throw new Error(`The app's Linux did not answer the Claude Code check – it may still be starting; try again in a moment`);
  if (failed && !now) throw failed; // the check itself failed, and nothing was known: not "not installed"
  st = now;
  hooks.ccStatusSeen?.(st);
  if (!st?.installed) throw new Error('Claude Code is not installed in Linux yet – Settings › Account & models › Claude Code');
  if (failed) throw failed;
  await start(at());
}

$('#cc-install').onclick = install;
$('#cc-recheck').onclick = () => refresh();
// what Claude Code and the app's other programs in Linux hold now (decision 404): one look at /proc, on a tap
$('#cc-mem').onclick = async () => {
  const out = $('#cc-mem-out');
  const btn = $('#cc-mem');
  if (!canUseShell()) {
    out.hidden = false;
    out.textContent = 'This needs the Android app with the built-in Linux.';
    return;
  }
  btn.disabled = true;
  out.hidden = false;
  out.textContent = 'Looking…';
  try {
    const r = await runShell(MEM_SCRIPT, { id: 'mem', timeoutMs: 20000 });
    out.textContent = memText(parseMem(r?.output), hooks.agentOpenChats?.() || []);
  } catch (e) {
    out.textContent = `Linux did not answer: ${e.message || e}`;
  } finally {
    btn.disabled = false;
  }
};
$('#cc-terminal').onclick = async () => {
  openSheet('#settings-sheet', false);
  // the user's own terminal with `claude` typed at the prompt: the user presses Enter and does the sign-in there
  if (canPty() && hooks.openFullTerminal) return hooks.openFullTerminal(LOGIN_SHELL, 'Terminal', { prefill: 'claude' });
  hooks.openSimpleTerminal?.();
  toast('Signing in needs the full terminal (Settings › Connections › Linux terminal › 🖥 Full terminal) – the command box cannot show Claude Code');
};
$('#cc-start').onclick = async () => {
  if (!((await hooks.mayRestartAgent?.(AGENT_ID, 'Claude Code')) ?? true)) return;
  try {
    await start(($('#cc-cwd').value || '/root').trim());
    toast('Claude Code is running – pick one of its models in the model picker, or New chat');
  } catch (e) {
    log(e.message || String(e));
    logError('claudecode', 'Start failed: ' + (e.message || String(e)));
    toast('Claude Code did not start');
  }
};
$('#cc-stop').onclick = async () => {
  hooks.acpForget?.(AGENT_ID);
  hooks.ccSkillsForget();
  await stopBridge().catch(() => {});
  toast('Claude Code in Linux stopped');
  refresh();
};
$('#cc-chat').onclick = () => {
  const a = phoneAgent();
  if (a) hooks.acpNewChat?.(a);
};
$('#cc-box').addEventListener('toggle', () => {
  if (!$('#cc-box').open) return;
  $('#cc-cwd').value = cc().cwd || '/root';
  refresh();
});
