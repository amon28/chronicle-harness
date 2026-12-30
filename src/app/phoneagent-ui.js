// An agent of the phone's own Linux beside Claude Code – Google's Antigravity (decision 589), OpenAI's Codex (601): its
// card in Settings › Account & models, its rows in the model picker, what a chat needs of it (running, its models), and its
// usage in the side menu. One file for both; how each is run, and why only this way: antigravity.js, codex.js.
import { $, convIsRp, el, hooks, isGroup, pref, state, toast, chatById } from './core.js';
import { cache, saveSettings } from '../store.js';
import { openSheet, persist } from './chatlist.js';
import { canPty, canUseShell, LOGIN_SHELL, plain, shellStatus } from '../shell.js';
import { logError } from '../errorlog.js';
import { ccModelEntries, mergeModelCache, nextReset, readConfig, resetSinceAsked, usageLine, usageNow } from '../ccmodels.js';
import { ccTaskInfo } from '../cctask.js';
import { isNewer, latestVersion } from '../ccupdate.js';
import { httpRequest } from '../api.js';
import { agentModelValue, agentOfModel, phoneAgent, PHONE_AGENTS } from '../phoneagents.js';
import { AGY_COMPACT_SINCE, AGY_ID, agyBridge, agyEntry, agyInstall, agyPoll, agyStatus, agyTooOld, agyUsage, parseAgyUsage, setAgyCompact } from '../antigravity.js';
import { CODEX_ID, CODEX_PKG, codexBridge, codexEntry, codexInstall, codexPoll, codexStatus, parseCodexQuota, setCodexOwn } from '../codex.js';

/** The agents' own parts, by id: hooks.phoneAgents[AGY_ID].ensure() … (what is set below, once per agent). */
const parts = (hooks.phoneAgents ||= {});
/** One of them for a chat, or null: a chat on Claude Code, a PC agent or a normal model. */
hooks.phoneAgentOf = (conv) => parts[conv?.acp?.agentId] || null;
/** Every one of them (the picker, the side menu, the job lists). */
hooks.eachPhoneAgent = () => PHONE_AGENTS.map((a) => parts[a.id]).filter(Boolean);
/**
 * The agent a chat with no messages of its own yet starts on, because its roleplay preset or its persona names one of
 * its models (decision 644, as 388 and 567 did for Claude Code), or null: → { part, id, value }. Not in a group, not
 * when another model was picked in the chat, and only while that agent is set up.
 */
hooks.agentPreset = (conv = state.current) => {
  if (!conv || conv.acp || conv.modelPin || isGroup(conv) || (conv.messages || []).some((m) => !m.greeting)) return null;
  const id = hooks.presetModelId?.(conv) || '';
  const part = parts[agentOfModel(id)?.id];
  return part?.canAnswer() ? { part, id, value: agentModelValue(id) } : null;
};
/** The other agents' models for a preset's or persona's list: [[title, [[id, label]]]], one group for each set up. */
hooks.agentChatModels = () => hooks.eachPhoneAgent().map((a) => [`${a.name} (${a.account})`, a.chatModels()]).filter(([, rows]) => rows.length);

const RESET_JOBS = [['helperModel', 'auto'], ['learnModel', 'auto'], ['advisorModel', ''], ['asrTrModel', '']];
const until = (t) => {
  const mins = Math.max(0, Math.ceil((t - Date.now()) / 6e4));
  const h = Math.floor(mins / 60);
  return !mins ? 'now' : h >= 48 ? `${Math.round(h / 24)}d` : h ? `${h}h ${mins % 60}m` : `${mins}m`;
};

/**
 * spec: { bridge, entry, install, poll, status, login (typed at the terminal's prompt), usage() → { windows, at } | null,
 *         said (what it answered when that could not be read), models (what the picker says of a pick), logName }
 */
function addPhoneAgent(id, spec) {
  const { key, name: NAME, prefix, account, prefs, jobsFolder } = phoneAgent(id);
  const { bridge } = spec;
  const WHERE = `Settings › Account & models › ${NAME} in Linux`;
  const at$ = (part) => $(`#${key}-${part}`);
  const modelId = (value) => prefix + (value || 'default');
  const me = (parts[id] = { id, key, name: NAME, account, prefix, bridge });
  let st = null; // the last status read from Linux
  let polling = null;
  let starting = null;
  let models = cache(`${key}Models`);

  const agents = () => (state.settings.acpAgents ||= []);
  const ready = () => cache(`${key}Ready`);
  const isReady = () => !!ready()?.installed;
  const running = () => bridge.state().running;

  // ---------- the card ----------
  function log(text) {
    const pre = at$('log');
    pre.hidden = !text;
    pre.textContent = plain(text || '').replace(/^@@[A-Z_]+ ?/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    pre.scrollTop = pre.scrollHeight;
  }
  function render() {
    const installed = !!st?.installed;
    at$('stop').hidden = at$('chat').hidden = !running();
    at$('install').disabled = !!st?.unavailable || !!st?.installing || !!polling;
    const upd = newer();
    at$('install').textContent = installed ? (upd ? `Update to ${upd}` : 'Update') : 'Install';
    at$('start').disabled = !installed || !!starting;
    at$('start').textContent = running() ? 'Restart' : 'Start';
    if (!st) return;
    const parts = [];
    if (st.unavailable) parts.push(st.unavailable);
    else {
      parts.push(st.installing || polling ? 'Installing…' : installed ? `✓ ${NAME} ${st.version} installed` : 'Not installed yet.');
      if (upd && !st.installing && !polling) parts.push(`⬆ Update available: ${upd}`);
      if (installed) parts.push(st.auth === 'yes' ? `✓ signed in (in ${NAME})` : `not signed in yet – sign in inside ${NAME} (step 2)`);
      if (running()) parts.push(`● running on 127.0.0.1:${bridge.state().port}`);
    }
    at$('status').textContent = parts.join(' · ');
    spec.shown?.();
  }
  /** Its newest version, when the npm registry has a newer one than the one here ('' otherwise) – decision 644, as 248. */
  const newer = () => {
    const [mine, last] = [me.version(), cache(`${key}Latest`)?.version || ''];
    return spec.pkg && mine && last && isNewer(last, mine) ? last : '';
  };
  let checking = null;
  /** Asked at most about once a day, when its status was read; said once for each new version. */
  function checkUpdate() {
    if (!spec.pkg || checking) return;
    checking = latestVersion({ http: (u, o) => (globalThis.__ocmNpmHttp || httpRequest)(u, o), known: cache(`${key}Latest`), pkg: spec.pkg })
      .then((l) => {
        if (l && l.at !== cache(`${key}Latest`)?.at) cache(`${key}Latest`, l);
        render();
        const v = newer();
        if (!v || cache(`${key}LatestTold`) === v) return;
        cache(`${key}LatestTold`, v);
        toast(`${NAME} ${v} is out (you have ${me.version()}) – ${WHERE} › Update`, 6000);
      })
      .catch(() => {})
      .finally(() => (checking = null));
  }
  function seen(s) {
    if (!s?.answered) return; // Linux busy: nothing is known now that was not before
    cache(`${key}Ready`, s.installed ? { installed: true, auth: s.auth, version: s.version, at: Date.now() } : null);
    if (s.installed) checkUpdate();
  }
  async function refresh() {
    if (!canUseShell()) st = { unavailable: `${NAME} in Linux works in the Android app, with the built-in Linux.` };
    else {
      const s = await shellStatus();
      if (!s.available) st = { unavailable: 'This phone cannot run the built-in Linux.' };
      else if (!s.installed) st = { unavailable: 'Install Linux first: Settings › Connections › Linux terminal › Install.' };
      else {
        try {
          st = await spec.status();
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
      for (let silent = 0; ; ) {
        const r = await spec.poll().catch((e) => ({ state: 'failed', log: String(e?.message || e) }));
        // Linux busy (that is when an install runs): one look without an answer does not mean it stopped (decision 723)
        if (!r.answered && ++silent < 8) {
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }
        silent = 0;
        log(r.log);
        if (r.state === 'running') {
          render();
          await new Promise((res) => setTimeout(res, 1500));
          continue;
        }
        if (r.state === 'done') toast(`${NAME} is installed – sign in inside it next`);
        else {
          logError(spec.log, 'Install failed: ' + (/@@FAIL[^\n]*/.exec(r.log || '')?.[0] || String(r.log || '').trim().split('\n').slice(-3).join(' | ')));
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
      hooks.acpForget?.(id);
      const r = await bridge.start({ cwd: '/root' });
      state.settings.acpAgents = [...agents().filter((a) => a.id !== id), spec.entry(r.port, '/root')];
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

  at$('install').onclick = async () => {
    at$('install').disabled = true;
    log('Starting the install…');
    try {
      await spec.install();
      follow();
    } catch (e) {
      log(e.message || String(e));
    }
    render();
  };
  at$('recheck').onclick = () => refresh();
  at$('terminal').onclick = () => {
    openSheet('#settings-sheet', false);
    // typed at the prompt, not run: the user presses Enter and signs in there
    if (canPty() && hooks.openFullTerminal) return hooks.openFullTerminal(LOGIN_SHELL, 'Terminal', { prefill: spec.login });
    hooks.openSimpleTerminal?.();
    toast('Signing in needs the full terminal (Settings › Connections › Linux terminal › 🖥 Full terminal)');
  };
  at$('start').onclick = async () => {
    if (!((await hooks.mayRestartAgent?.(id, NAME)) ?? true)) return;
    try {
      await start();
      toast(`${NAME} is running – New chat, or pick it in the model picker`);
    } catch (e) {
      log(e.message || String(e));
      logError(spec.log, 'Start failed: ' + (e.message || String(e)));
      toast(`${NAME} did not start`);
    }
  };
  at$('stop').onclick = async () => {
    hooks.acpForget?.(id);
    hooks.ccSkillsForget?.();
    await bridge.stop().catch(() => {});
    toast(`${NAME} in Linux stopped`);
    refresh();
  };
  at$('chat').onclick = () => {
    const a = agents().find((x) => x.id === id);
    if (a) hooks.acpNewChat?.(a);
  };
  at$('box').addEventListener('toggle', () => at$('box').open && refresh());

  // ---------- a chat's needs ----------
  /** Before a message: running and answering, else started (again). A busy phone gets a few seconds before a restart. */
  me.ensure = async (conv = null) => {
    if (starting) return starting;
    if (running()) {
      for (const ms of [0, 1500, 3000, 5000]) {
        if (ms) await new Promise((res) => setTimeout(res, ms));
        if (await bridge.healthy()) return;
        if (ms && !(await bridge.diagnose()).alive) break;
        // alive but too busy to answer: with another chat's reply under way only this one fails – a restart ends them all
        if (ms === 5000 && [...(state.runs?.keys?.() || [])].some((x) => chatById(x)?.acp?.agentId === id && x !== conv?.id)) throw new Error(`${NAME} is running but too busy to answer right now – try again when the other chat's reply is done`);
      }
      logError(spec.log, `${NAME} did not answer – starting it again`);
    }
    if (!st?.installed) {
      st = await spec.status();
      if (!st.answered) throw new Error("The app's Linux did not answer – it may still be starting; try again in a moment");
      seen(st);
    }
    if (!st.installed) throw new Error(`it is not installed yet – ${WHERE}`);
    // Linux took long to say so, and another chat's message has started it meanwhile (decision 731, as 721 for Claude Code): its reply was ended
    if (starting) return starting;
    if (running() && (await bridge.healthy())) return;
    await start();
  };
  /** A setting it reads only when it starts: started again now, unless a reply is being written. → was it (or need it not be)? */
  me.restart = async () => {
    if (starting) await starting.catch(() => {}); // that one read the value before
    if (!running()) return true;
    if ([...(state.runs?.keys?.() || [])].some((x) => chatById(x)?.acp?.agentId === id)) return false;
    await start();
    return true;
  };
  me.version = () => st?.version || ready()?.version || '';
  let warming = null;
  /** An Antigravity chat was opened: it starts while you read and type (as Claude Code does, decision 178). */
  me.warm = (conv) => {
    hooks.ccKeepAlive?.(isReady(), conv);
    if (warming || !isReady()) return;
    warming = me
      .ensure()
      .catch(() => {}) // a send says what is wrong
      .finally(() => {
        warming = null;
        hooks.ccPrewarm?.(conv);
      });
  };

  // ---------- its models ----------
  let odd = false; // said once per app run
  me.configSeen = (options, seen) => {
    models = mergeModelCache(models, options, seen);
    if (!readConfig(options).models.length && !odd) {
      odd = true;
      logError(spec.log, `${NAME} sent no model list that Chronicle can read. Its options: ${JSON.stringify((options || []).map((o) => ({ id: o?.id, category: o?.category, type: o?.type, n: o?.options?.length }))).slice(0, 600)}`);
    }
    cache(`${key}Models`, models);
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
    { id: modelId(''), value: '', name: NAME, description: `The model ${NAME} picks by itself${nowNamed() ? ` (last: ${nowNamed()})` : ''}.`, ...thinking(models?.current && models.models?.length ? models.current : '') },
    ...(models?.models?.length ? ccModelEntries(models) : []).map((m) => ({ ...m, id: modelId(m.ccValue), value: m.ccValue, name: `${NAME} · ${m.name}`, ...thinking(m.ccValue) })),
  ];
  const entryOf = (value) => entries().find((m) => m.value === (value || '')) || { id: modelId(value), value, name: `${NAME} · ${value}`, ...thinking(value) };
  me.modelName = (value) => entryOf(value).name;
  me.shown = (conv, value = conv.acp?.model) => ({ ...entryOf(value), source: spec.source });

  const offered = () => {
    const conv = state.current;
    return isReady() && !(conv && isGroup(conv)); // one-on-one roleplays too (decision 590); a group chat has several speakers, a session one
  };
  /** The antigravity tool (decision 590): offered like claude_code – installed, signed in, not in roleplays or groups. */
  me.taskInfo = (conv) => ccTaskInfo({ on: true, ready: ready(), rp: !!conv && (convIsRp(conv) || isGroup(conv)), cache: models });
  // Background text jobs on it (decision 594): the user's own choice, off by default – the terms may not allow it
  me.canAnswer = () => isReady() && ready()?.auth !== 'no'; // set up and, as far as known, signed in
  me.jobsOn = () => pref(prefs.jobs) === true && isReady() && ready()?.auth !== 'no';
  me.chatModels = () => (me.canAnswer() ? entries().map((m) => [m.id, m.name]) : []); // for a chat of your own: no jobs switch needed
  me.efforts = (value) => entryOf(value).capabilities.reasoning.effort;
  me.jobModels = () => (me.jobsOn() ? entries().map((m) => [m.id, m.name]) : []);
  $(`#pref-${key}-jobs`).checked = pref(prefs.jobs) === true;
  $(`#pref-${key}-jobs`).onchange = () => {
    const on = $(`#pref-${key}-jobs`).checked;
    const p = (state.settings.prefs ||= {});
    p[prefs.jobs] = on;
    // off: a job set to it goes back to its normal choice, so nothing is sent there or fails because of it
    if (!on) for (const [k, v] of RESET_JOBS) if (agentOfModel(p[k])?.id === id) p[k] = v;
    saveSettings(state.settings);
    hooks.fillJobModels?.();
    if (on) toast(`Now pick ${NAME} for the jobs you want: Settings › Tools & agent, or Memory`);
  };
  const fav = (m) => !!hooks.isFav?.(m.id);
  me.modelCount = (onlyFav = false) => (offered() ? entries().filter((m) => !onlyFav || fav(m)).length : 0);
  function pick(m) {
    const conv = state.current;
    if (!conv) return;
    if (state.runs.has(conv.id)) return toast('Wait for the reply to finish (or stop it), then pick another model');
    if (conv.acp && !conv.acp.cc) return toast(`This chat stays with its agent – pick ${NAME} in another chat`);
    if (conv.acp?.agentId !== id) {
      // from Claude Code: its session is let go; Antigravity gets the chat so far with your next message
      if (conv.acp) hooks.acpCloseSession?.(conv.acp.agentId, conv.acp.sessionId, conv);
      conv.acp = { agentId: id, cc: true };
    }
    if (m.value) conv.acp.model = m.value;
    else delete conv.acp.model;
    if (conv.messages.some((x) => !x.greeting)) persist(conv);
    hooks.updateModelUI?.();
    openSheet('#model-sheet', false);
    if (ready()?.auth === 'no') toast(`Sign in inside ${NAME} first: ${WHERE}`, 4000);
    else me.warm(conv);
  }
  /** Its rows for the picker's A–Z list. A pick is for the open chat; new chats keep following your normal model. */
  me.modelRows = (q, current, { onlyFav = false } = {}) =>
    offered()
      ? entries()
          .filter((m) => (!onlyFav || fav(m)) && (!q || `${m.name} ${m.value}`.toLowerCase().includes(q)))
          .map((m) => {
            const active = current?.id === m.id;
            const b = el('button', `model-item cc-model ${key}-model` + (active ? ' active' : ''));
            const top = el('div', 'model-top');
            top.append(el('span', 'model-title', m.name));
            if (active) top.append(el('span', 'check', '✓'));
            if (hooks.favStar) top.append(hooks.favStar(m.id, m.name));
            const badges = el('div', 'badges');
            badges.append(el('span', 'badge', NAME.toLowerCase()), el('span', 'badge', 'this chat'));
            b.append(top, badges, el('div', 'model-desc', m.description || `Runs in your ${NAME} in this phone’s Linux, on ${account.replace('your ', 'your own ')}.`));
            b.onclick = () => pick(m);
            return { name: m.name, node: b };
          })
      : [];

  /** The Antigravity chip: its models under their own heading, with ↻ (as Claude Code's, decision 560). */
  me.renderModels = (list, q, current) => {
    const rows = me.modelRows(q, current);
    if (!rows.length) return;
    const head = el('div', 'cc-models-head');
    head.append(el('span', 'cc-models-title', `${NAME} (${account})`));
    const again = el('button', 'icon-btn small cc-models-refresh', '↻');
    again.type = 'button';
    again.disabled = !!asking;
    again.title = asking ? `Asking ${NAME}…` : `Ask ${NAME} for its models again`;
    again.setAttribute('aria-label', `Ask ${NAME} for its models again`);
    again.onclick = () => askModels(true);
    head.append(again);
    list.append(head);
    if (ready()?.auth === 'no') list.append(el('p', 'hint cc-note', `Not signed in yet – ${WHERE}.`));
    else if (!models?.models?.length) list.append(el('p', 'hint cc-note', asking ? 'Loading its models…' : `Its list of models loads when ${NAME} answers.`));
    list.append(...rows.map((r) => r.node));
  };
  const MODELS_FRESH = 12 * 60 * 60 * 1000;
  let asking = null;
  let askedAt = 0;
  /** Its models, asked in a session of the app's own with no message in it: nothing of your limits is used (decision 595). */
  function askModels(said = false) {
    asking ||= (async () => {
      askedAt = Date.now();
      const { client } = await hooks.ccClient(id);
      const scratch = await hooks.ccScratchFolder?.(jobsFolder);
      const sid = await client.newSession(scratch?.cwd || '/root');
      const config = client.configs.get(sid);
      await client.closeSession(sid).catch(() => {});
      me.configSeen(config);
      const n = readConfig(config).models.length;
      if (!n) throw new Error('it sent no model list (see the error log)');
      if (said) toast(`${n} model${n === 1 ? '' : 's'} from ${NAME}`);
    })()
      .catch((e) => {
        if (said) toast(`Could not ask ${NAME}: ${String(e?.message || e).slice(0, 200)}`, 5000);
        else logError(spec.log, 'Its models could not be asked for: ' + (e?.message || e));
      })
      .finally(() => {
        asking = null;
        if ($('#model-sheet').classList.contains('open')) hooks.renderModelList?.();
      });
    if ($('#model-sheet').classList.contains('open')) hooks.renderModelList?.();
    return asking;
  }
  /** The picker opened: its models are asked for when none are known or the list is half a day old (not twice in a few minutes). */
  me.pickerOpened = () => {
    if (!offered() || ready()?.auth === 'no' || asking || Date.now() - askedAt < 5 * 60 * 1000) return;
    // started for this only when no list is known at all: later it is asked while it runs anyway
    if (!models?.models?.length || (running() && Date.now() - (models.at || 0) > MODELS_FRESH)) askModels();
  };

  // ---------- its usage, in the side menu (decision 595) ----------
  const USAGE_FRESH = 5 * 60 * 1000;
  let usage = cache(`${key}Usage`);
  let reading = null;
  let triedAt = 0;
  let resetTimer = null;
  const usageOn = () => pref(prefs.usage) !== false;
  /** Its own figures, no message sent. In the background only while it runs. */
  function readUsage({ asked = false, now = false } = {}) {
    if (!isReady() || !usageOn() || ready()?.auth === 'no') return null;
    if (!asked && !now && (!running() || Date.now() - triedAt < USAGE_FRESH || (usage && Date.now() - usage.at < USAGE_FRESH && !resetSinceAsked(usage)))) return null;
    triedAt = Date.now();
    reading ||= spec
      .usage(me)
      .then(({ usage: u, said = '' }) => {
        if (u) return void cache(`${key}Usage`, (usage = u));
        logError(spec.log, `Its usage could not be read – it said:\n${said || '(nothing)'}`);
        if (asked) toast(/sign in|authentication/i.test(said) ? `${NAME} is not signed in` : `${NAME} gave no usage figures (its answer is in the error log)`, 4000);
      })
      .catch((e) => asked && toast(`Could not ask ${NAME}: ${String(e?.message || e).slice(0, 160)}`, 4000))
      .finally(() => {
        reading = null;
        renderUsage();
      });
    renderUsage();
    return reading;
  }
  function renderUsage() {
    const box = at$('usage-line');
    const shown = isReady() && usageOn() && ready()?.auth !== 'no' && (!!usage?.windows?.length || running());
    box.hidden = !shown;
    box.innerHTML = '';
    clearTimeout(resetTimer);
    if (!shown) return;
    const title = el('div', 'go-usage-title');
    title.append(hooks.usageName ? hooks.usageName(`${NAME} usage`, key) : el('span', null, `${NAME} usage`));
    const again = el('button', 'go-usage-link', reading ? 'Asking…' : 'Refresh');
    again.type = 'button';
    again.disabled = !!reading;
    again.onclick = () => readUsage({ asked: true });
    title.append(again);
    box.append(title);
    if (!usage?.windows?.length) return void box.append(el('p', 'go-usage-msg hint', reading ? `Asking ${NAME}…` : 'No figures yet.'));
    const cur = usageNow(usage);
    const next = nextReset(usage);
    if (next && next - Date.now() < 864e5) resetTimer = setTimeout(() => (renderUsage(), readUsage()), next - Date.now() + 1000);
    hooks.setUsageSum?.(key, usageLine(cur.windows));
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
  me.drawer = () => {
    renderUsage();
    readUsage();
  };
  /** The figures, read now without a word when it fails (decision 608). */
  me.usageNow = async () => {
    await readUsage({ now: true });
    return usage;
  };
  me.usagePref = () => renderUsage();
  renderUsage();
}

/** One of its own settings was changed, which it reads when it starts: kept, and it is started again. */
async function startSetting(id, name, prefs) {
  Object.assign((state.settings.prefs ||= {}), prefs);
  saveSettings(state.settings);
  try {
    if (!(await parts[id].restart())) toast(`${name} is writing a reply: this counts once it is started again (Restart)`, 4500);
  } catch (e) {
    toast(`${name} did not start again: ${String(e?.message || e).slice(0, 160)}`, 5000);
  }
}
// when it summarises a long chat (decision 624)
setAgyCompact(pref('agyCompactAt'));
const compactPick = $('#agy-compact');
const showCompact = () => {
  compactPick.value = pref('agyCompactAt') || '';
  const v = parts[AGY_ID]?.version() || '';
  const old = !!compactPick.value && agyTooOld(v);
  $('#agy-compact-note').hidden = !old;
  $('#agy-compact-note').textContent = old ? `Antigravity ${v} does not read this yet (it needs ${AGY_COMPACT_SINCE}): tap Update above.` : '';
};
compactPick.onchange = () => {
  const done = startSetting(AGY_ID, 'Antigravity', { agyCompactAt: setAgyCompact(compactPick.value) });
  showCompact();
  return done;
};
addPhoneAgent(AGY_ID, {
  shown: () => showCompact(),
  bridge: agyBridge,
  entry: agyEntry,
  install: agyInstall,
  poll: agyPoll,
  status: agyStatus,
  login: 'agy login --no-browser',
  source: 'antigravity',
  log: 'antigravity',
  // `agy usage` in Linux: its own command
  usage: async () => {
    const out = await agyUsage();
    const usage = parseAgyUsage(out);
    // without a line that looks like an e-mail address
    return usage ? { usage } : { usage: null, said: out.replace(/^@@.*$/gm, '').split('\n').filter((l) => !/\S@\S+\.\S/.test(l)).join('\n').trim().slice(0, 800) };
  },
});
showCompact();
// Codex's memory notes and when it summarises a long chat (decision 626)
setCodexOwn({ memories: pref('codexMemories'), compactAt: pref('codexCompactAt') });
const codexMem = $('#codex-memories');
const codexCompact = $('#codex-compact');
codexMem.checked = pref('codexMemories') === true;
codexCompact.value = String(pref('codexCompactAt') || '');
codexMem.onchange = codexCompact.onchange = () => {
  const own = setCodexOwn({ memories: codexMem.checked, compactAt: codexCompact.value });
  return startSetting(CODEX_ID, 'Codex', { codexMemories: own.memories, codexCompactAt: own.compactAt });
};
addPhoneAgent(CODEX_ID, {
  pkg: CODEX_PKG,
  bridge: codexBridge,
  entry: codexEntry,
  install: codexInstall,
  poll: codexPoll,
  status: codexStatus,
  login: 'codex login --device-auth',
  source: 'codex',
  log: 'codex',
  // asked over ACP (`quota/status`): of the running Codex, in no session
  usage: async () => {
    const { client } = await hooks.ccClient(CODEX_ID);
    const q = await client.request('quota/status', {});
    const usage = parseCodexQuota(q);
    return usage ? { usage } : { usage: null, said: JSON.stringify(q ?? null).slice(0, 400) };
  },
});
