// 🖥 PC agents: a chat whose replies come from an ACP agent on your computer (through scripts/acp-bridge.py).
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { saidBy, $, chatPersona, chatPrompt, convIsRp, el, enabledTools, hooks, iconOnly, isGroup, pref, state, toast, toolsOn, uid, userName, chatById, openChats, groupsOff } from './core.js';
import { chatTitle, logTitle } from './lock-ui.js';
import { askText, confirmSheet } from './choose.js';
import { perfReport } from '../perf.js';
import { fileToPrompt } from '../files.js';
import { saveSettings } from '../store.js';
import { httpRequest, setCcTextRunner } from '../api.js';
import { logError } from '../errorlog.js';
import { CLOSED_ERROR } from '../cutreply.js';
import { endOpenParts } from '../cutstep.js';
import { AcpClient, acpRounds, agentReplyText, mergeTool, readUpdate } from '../acp.js';
import { AGENT_ID, bridgeMcpToken, bridgeSecret, ccErrorText, ccExec, chatCwd, DIR, diagnoseBridge, isAuthError, isOwnBridgeUrl } from '../claudecode.js';
import { CODEX_COMMANDS, CODEX_DIR, CODEX_ID, CODEX_NAME, CODEX_NOTE, codexBridge, codexErrorText, codexPick, codexQuestion, mcpStartupReport } from '../codex.js';
import { phoneAgent, PHONE_AGENTS } from '../phoneagents.js';
import { AGY_DIR, AGY_ID, AGY_NAME, agyBridge, agyBypassPick, agyCopyPictures, agyErrorText, agyPictures, appendMeta, movedPictures } from '../antigravity.js';
import { isBypass } from '../permissions.js';
import { sshAsksPush } from '../github.js';
import { chronicleServer, mcpResult, loadedTools, SERVER, toolMarks, toolNews, toolsBefore, toolsLine, userServers } from '../cctools.js';
import { offLine, withOff, withoutOff } from '../toolset.js';
import { flattenForCc, ORIGIN_MODEL, pickAnswer, runClaudeCodeTask, taskSystemPrompt } from '../cctask.js';
import { hostPath, rel, workDir } from '../shellfs.js';
import { lookCmd } from '../chatcopy.js';
import { runShell } from '../shell.js';
import { earlierIsCut, effortStep, modelStep, readConfig, runsModel, withEarlierTurns } from '../ccmodels.js';
import { chatsIn, newChat, persist, renderConvList } from './chatlist.js';
import { rerenderLast, updateHeader } from './render.js';
import { bgFromText, bgLive, bgOf, endConvTasks, endSessionTasks, isTerminal, noteTask } from '../ccbg.js';
import { IDLE_MS, idleSessions } from '../ccidle.js';
import { EarlySession, enoughFree } from '../ccearly.js';
import { speedSwitch } from '../speedswitch.js';
import { getWorkspace } from '../sandbox.js';
import { renewExpiring } from '../mcp.js';
import { olderVersions, noteWas } from '../versions.js';
import { repeatEvery, trimTurn } from '../rpturn.js';
import { asksPicture } from '../picturn.js';
import { folderBlock } from '../folders.js';

const agents = () => (state.settings.acpAgents ||= []);
/** The agents in the phone's own Linux (decision 589): how each is called, started, reached, and what its errors say. */
const PHONE = {
  [AGENT_ID]: { name: 'Claude Code', secret: () => bridgeSecret(), token: () => bridgeMcpToken(), probe: () => (globalThis.__ocmBridgeProbe || diagnoseBridge)(), ensure: () => hooks.claudeCodeEnsure?.(), says: ccErrorText, seen: (o) => hooks.ccConfigSeen?.(o), modelName: (v) => hooks.ccModelName?.(v), key: 'cc:' },
  [AGY_ID]: { name: AGY_NAME, secret: () => agyBridge.secret(), token: () => agyBridge.mcpToken(), probe: () => (globalThis.__ocmBridgeProbe || agyBridge.diagnose)(), ensure: (conv) => hooks.phoneAgents?.[AGY_ID]?.ensure(conv), says: agyErrorText, seen: (o, how) => hooks.phoneAgents?.[AGY_ID]?.configSeen(o, how), modelName: (v) => hooks.phoneAgents?.[AGY_ID]?.modelName(v), key: 'agy:' },
  [CODEX_ID]: { name: CODEX_NAME, secret: () => codexBridge.secret(), token: () => codexBridge.mcpToken(), probe: () => (globalThis.__ocmBridgeProbe || codexBridge.diagnose)(), ensure: (conv) => hooks.phoneAgents?.[CODEX_ID]?.ensure(conv), says: codexErrorText, seen: (o, how) => hooks.phoneAgents?.[CODEX_ID]?.configSeen(o, how), modelName: (v) => hooks.phoneAgents?.[CODEX_ID]?.modelName(v), key: 'codex:' },
};
/** What a chat's agent is called in the app's own texts. */
const nameOf = (conv) => PHONE[conv?.acp?.agentId]?.name || 'The agent';
hooks.phoneAgentName = (conv) => PHONE[conv?.acp?.agentId]?.name || '';
/** "Claude Code · Sonnet", "Antigravity · Gemini…": the agent and its model, for a reply's label. */
const labelled = (conv, model) => {
  const who = nameOf(conv);
  return !model || model.startsWith(who) ? model || who : `${who} · ${model}`;
};
const clients = new Map(); // agent id → { client, ready: Promise }
/** Claude Code in Linux is running (its bridge answers): Linux is up, a look at its processes starts nothing new. */
hooks.ccBridgeUp = () => !!clients.get(AGENT_ID) && !clients.get(AGENT_ID).client.closed;
const bySession = new Map(); // ACP session id → { conv, msg }
const STOPPED = new Error('stopped'); // Stop pressed before the message reached the agent
const STOP_WAIT = 6000; // after Stop, how long the agent has to end its turn before the chat moves on
const watchers = new Map(); // ACP session id → fn(update): sessions of the app's own (the hidden usage session), in no chat
const permits = new Map(); // ACP session id → fn(params): the permission questions of a hidden session (a model's claude_code task)
// Chronicle's MCP server for Claude Code (decision 166): each chat's session gets /mcp/<handle>; a handle is random,
// made once per chat and app run, and only ever means that chat
const mcpChats = new Map(); // handle → { conv, origin } ('' for the chat's own session, ORIGIN_MODEL for a model's task)
const mcpHandles = new Map(); // conv id → handle
const mcpRuns = new Map(); // conv id (or a task's handle) → Set(AbortController) of its tool calls running now
const newHandle = () => 'c' + uid().replace(/[^A-Za-z0-9]/g, '').slice(0, 20) + Math.random().toString(36).slice(2, 8);
function handleOf(conv) {
  let h = mcpHandles.get(conv.id);
  if (!h) {
    h = newHandle();
    mcpHandles.set(conv.id, h);
  }
  mcpChats.set(h, { conv, origin: '' });
  return h;
}
/** Tools the chat's session has: told when one is another tool later (decision 743). loaded: seen loading just now, so as it is now. */
function hasTools(conv, names, loaded = false) {
  const add = conv.acp ? names.filter((n) => !conv.acp.toolsUsed?.includes(n)) : [];
  if (!add.length) return;
  (conv.acp.toolsUsed ||= []).push(...add);
  if (!loaded || !conv.acp.toolMarks) return;
  const now = toolMarks((hooks.ccTools?.(conv, { origin: '', agentId: conv.acp.agentId }) || []).filter((t) => add.includes(t.name)));
  conv.acp.toolMarks = { ...conv.acp.toolMarks, ...now };
}
/** What the session has of the tools now. was: what it had of the ones told in this reply, for a way back to before it (the last 20). */
function setTools(conv, { marks, told }, msg, was) {
  if (!marks) return;
  conv.acp.toolMarks = marks;
  const list = [...told, ...(was && Object.keys(was).length ? [{ at: msg.at, was }] : [])].slice(-20);
  if (list.length) conv.acp.toolsTold = list;
  else delete conv.acp.toolsTold;
}
/** An MCP request Claude Code sent to the bridge: tools/list and tools/call for the chat its handle names. */
async function onMcp({ chat, method, params }) {
  const at = mcpChats.get(chat);
  const conv = at?.conv;
  if (!conv) throw Object.assign(new Error('This chat is not open in Chronicle any more – send the message again from the chat'), { code: -32002 });
  // a hidden task a model started (decision 167): the chat's tools, but no ask_model (no loops)
  const origin = at.origin || '';
  if (method === 'tools/list') return { tools: hooks.ccTools?.(conv, { origin, agentId: at.agentId || conv.acp?.agentId }) || [] };
  if (method !== 'tools/call') throw Object.assign(new Error(`${method} is not offered`), { code: -32601 });
  const name = String(params?.name || '');
  if (!origin) hasTools(conv, [name]);
  const ac = new AbortController();
  const key = origin ? chat : conv.id;
  const set = mcpRuns.get(key) || new Set();
  mcpRuns.set(key, set.add(ac));
  try {
    const r = await hooks.ccRunTool(conv, name, params?.arguments || {}, { signal: ac.signal, origin, agentId: at.agentId || conv.acp?.agentId });
    // a picture Claude Code showed you (show_image, decision 225): under its reply, like in any chat
    if (!origin && r?.display?.shown?.length) {
      const m = conv.messages.at(-1);
      if (m?.role === 'assistant') {
        (m.shownImages ||= []).push(r.display);
        if (state.current === conv) rerenderLast();
      }
    }
    // and a voice message or sound it sent (decision 568)
    if (!origin && r?.display?.clip) {
      const m = conv.messages.at(-1);
      if (m?.role === 'assistant') {
        (m.shownClips ||= []).push(r.display.clip);
        if (state.current === conv) rerenderLast();
      }
    }
    return mcpResult(r);
  } finally {
    set.delete(ac);
  }
}
/**
 * The folder a Claude Code chat works in: the chat's own workspace (/chats/<id>), when the app can bind it. `any`: also
 * for a chat that is not a Claude Code chat (a model's claude_code task works in the calling chat's files).
 */
async function chatFolder(conv, any = false) {
  if (!any && !(PHONE[conv.acp?.agentId] && (conv.acp.cc || conv.acp.model))) return ''; // the card's chats keep the card's folder
  const name = workDir(conv.id).slice('work/'.length);
  const cwd = await chatCwd(name).catch(() => '');
  if (!cwd) return '';
  await hostPath(workDir(conv.id)); // the folder exists before Claude Code is sent there
  return cwd;
}
hooks.ccChatMounted = (conv) => chatFolder(conv).catch(() => '');
/** For the phone tools (decision 734): this chat's folder as the agent's own Linux has it, and a look at what that Linux sees. */
hooks.ccAgentPlace = (conv, agentId) => ({
  name: PHONE[agentId]?.name || 'Claude Code',
  cwd: () => chatFolder(conv, true),
  look: async (path) => {
    const [dir, exec] = agentId === CODEX_ID ? [CODEX_DIR, codexBridge.exec] : agentId === AGY_ID ? [AGY_DIR, agyBridge.exec] : [DIR, (sh, cmd, timeoutMs) => ccExec(cmd, { exec: sh, timeoutMs })];
    // (its shell takes one command at a time: busy with another one, it is asked again)
    for (let i = 0; ; i++) {
      try {
        return (await exec(runShell, lookCmd(dir, path), 10000))?.output || '';
      } catch (e) {
        if (i > 1) throw e;
        await new Promise((res) => setTimeout(res, 1000));
      }
    }
  },
});

function clientFor(agent) {
  let c = clients.get(agent.id);
  if (c && !c.client.closed) return c;
  // Claude Code in Linux: only the loopback bridge the app started, with the secret it holds in memory
  if (agent.phone && !isOwnBridgeUrl(agent.url)) throw new Error(`${agent.name} in Linux has no bridge address – start it in Settings › Account & models`);
  // a loopback bridge that does not answer is gone (Linux stopped it, Claude Code crashed); a PC's may be a slow network
  const client = new AcpClient({ url: agent.url, secret: PHONE[agent.id] ? PHONE[agent.id].secret() : agent.secret, http: (url, o) => (globalThis.__ocmAcpHttp || httpRequest)(url, o), deadAfterMs: agent.phone ? 20000 : 60000 });
  // the phone's bridge: before giving up, Linux is asked whether it is still running, and why not (decision 216)
  if (PHONE[agent.id]) client.probe = PHONE[agent.id].probe;
  client.onUpdate = (u, sid, replay) => {
    // the phone's Claude Code announces its slash commands right after a session opens – often before the app has
    // put that session with its chat (or its hidden job): taken here, whichever session it is (decision 173)
    // (Antigravity's and Codex's as well: decision 643)
    if (agent.phone && u?.sessionUpdate === 'available_commands_update') {
      const r = readUpdate(u);
      if (r.commands) hooks.agentCommandsSeen?.(agent.id, r.commands);
    }
    const dead = agent.id === CODEX_ID && mcpStartupReport(u);
    if (dead) return mcpNotStarted(agent.name, dead);
    return onUpdate(u, sid, replay, client);
  };
  client.onPermission = onPermission;
  // the answer to a permission question could not be delivered, even after retries: said, not left hanging (decision 254)
  client.onPermissionLost = (p) => {
    logError(logKind(agent.id), `Your answer to "${p?.toolCall?.title || 'a permission question'}" did not reach ${agent.phone ? agent.name : 'the agent'} – it may still be waiting for it. Stop the reply and send again.`);
    toast(`Your answer did not reach ${agent.phone ? agent.name : 'the agent'} – Stop the reply and send again`, 6000);
  };
  if (agent.phone) client.onMcp = onMcp; // only the phone's own bridge has the MCP endpoint we hand out
  // a Chronicle tool answered after Claude Code had stopped waiting for it: into the error log (decision 178)
  client.onMcpLate = ({ tool, seconds, error }) => logError(logKind(agent.id), `${agent.name} had stopped waiting for ${tool || 'a Chronicle tool'} – Chronicle finished it after ${seconds} s, but the answer could not be delivered (${error})`, { tool });
  client.onClose = () => {
    if (clients.get(agent.id) !== c) return; // an old one, told late: the tasks and turns now are those of the one after it (decision 721)
    clients.delete(agent.id);
    endAgentTasks(agent.id); // decision 508: the connection is gone, and the background tasks its sessions ran
  };
  c = { client, ready: client.start() };
  // not connected: closed too – it went on reading, and the client after it wrote each word a second time (decision 721)
  c.ready.catch(() => {
    client.close();
    if (clients.get(agent.id) === c) clients.delete(agent.id);
  });
  clients.set(agent.id, c);
  return c;
}

/** What Claude Code reads when a session starts – its MCP servers and the tool options (a model's hidden task passes
 * its own handle and origin): one place for a send's new session, the ladder's reopen and the prewarm, so a session picked up early is the one the send would have made. */
function ccSessionArgs(conv, agent, origin = '', handle = null) {
  const defs = hooks.ccTools?.(conv, { origin, agentId: agent.id }) || [];
  const token = PHONE[agent.id]?.token();
  const own = userServers(state.settings.mcpServers, { on: toolsOn(conv) && enabledTools(conv).mcp !== false });
  const toolNames = token ? defs.map((t) => t.name) : []; // without the bridge's token the phone tools do not reach Claude Code
  const mcpServers = [...(toolNames.length ? [chronicleServer(agent.url, handle || handleOf(conv), token)] : []), ...own.list.filter((s) => agent.id === AGENT_ID || !own.deny.some((d) => d.startsWith(`mcp__${s.name}__`)))];
  // Antigravity and Codex have no way to be told "not this tool": a server with tools you switched off stays out of it whole. The
  // rest below is Claude Code's own (its adapter reads _meta.claudeCode)
  if (agent.id !== AGENT_ID) return { toolNames, defs, mcpServers, meta: null };
  // Chronicle asks for its own tools itself (your permissions, Ask first, Bypass): Claude Code need not ask again
  // decision 538: idle compaction by the kind of chat (an agent chat yes, a roleplay no – Settings › Claude Code), as
  // this session's own setting: it wins over Claude Code's settings.json, which stays as it is for the terminal
  const settings = { idleCompaction: !!pref(convIsRp(conv) ? 'ccIdleRp' : 'ccIdleAgent') };
  const meta = { claudeCode: { options: { ...(toolNames.length ? { allowedTools: [`mcp__${SERVER}__*`] } : {}), ...(own.deny.length ? { disallowedTools: own.deny } : {}), settings } } };
  return { toolNames, defs, mcpServers, meta };
}

// decision 598: the sessions of this chat whose persona is in Antigravity's system prompt. A session keeps the way it was
// started with, whatever the switch says now; a copy of one is one too.
const sysHas = (conv, sid) => !!sid && !!conv.acp?.sysSids?.includes(sid);
const keepSys = (conv, from, sid) => {
  if (!from || sysHas(conv, from)) conv.acp.sysSids = [...(conv.acp.sysSids || []).filter((x) => x !== sid), sid].slice(-30);
};
const oldSigOf = (t) => (t ? String(t.length) + ':' + t.slice(0, 64) + t.slice(-64) : ''); // before 650: a change in the middle that kept the length was not seen
const sigOf = (t) => {
  if (!t) return '';
  let h = 2166136261;
  let g = 5381;
  for (let i = 0; i < t.length; i++) {
    h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    g = (Math.imul(g, 33) + t.charCodeAt(i)) | 0;
  }
  return `${t.length}:${(h >>> 0).toString(36)}${(g >>> 0).toString(36)}`;
};
// what a session's persona is known by: without the line on what is off (decision 699). That follows the tools, which are
// compared on their own – so the update that brought the line, or a switch, does not count as another persona
const sigOfPersona = (t) => sigOf(withoutOff(t || ''));
const oldSigOfPersona = (t) => oldSigOf(withoutOff(t || ''));
/** The _meta for going back into a session or copying it: the same persona again (Antigravity adds another one beside it). */
const sessionMeta = (conv, sid, meta, persona, reopen = false) => (sysHas(conv, sid) && (!reopen || [sigOfPersona(persona), oldSigOfPersona(persona)].includes(String(conv.acp.promptSig || '').split('#')[0])) ? appendMeta(meta, persona) : meta);

/** A session that died (the app's Linux was stopped while the chat was away) is picked up when the chat is shown,
 * not when you press send – quiet, and a failure changes nothing: the send's own ladder says what is wrong then.
 * cGiven ({ client, ready, cwd }: tests) stands in for the looked-up client. */
const handed = new Map(); // session id → the MCP sign-ins and keys it was given (in memory only)
// every header: a key in one of its own (X-Api-Key) that was changed did not reach a running session (decision 723)
const signIns = (servers) => servers.map((s) => (s.name === SERVER ? '' : (s.headers || []).map((h) => `${h.name}: ${h.value}`).join('\t'))).join('\n');
const prewarming = new WeakMap(); // conv → the pick-up in progress: a send waits for it instead of doing it twice
hooks.ccPrewarm = (conv, cGiven = null) => {
  touch(conv?.acp?.sessionId);
  if (!conv?.acp?.sessionId || prewarming.has(conv) || state.runs?.has?.(conv.id)) return prewarming.get(conv);
  const p = prewarm(conv, cGiven);
  prewarming.set(conv, p);
  return p;
};
async function prewarm(conv, cGiven) {
  try {
    const agent = cGiven ? null : agents().find((a) => a.id === conv.acp.agentId);
    if (!cGiven && !agent) return;
    const c = cGiven || clientFor(agent);
    await c.ready; // the initialize reply (what this adapter can do) is only there after this
    const sid = conv.acp.sessionId;
    if (c.client.sessions?.has(sid)) return;
    const folder = agent?.phone ? await chatFolder(conv).catch(() => '') : '';
    const cwd = cGiven?.cwd ?? (agent?.phone ? folder || agent.cwd || '/root' : '.');
    if (agent?.phone && toolsOn(conv)) await renewExpiring(state.settings.mcpServers);
    const { toolNames, mcpServers, meta } = agent?.phone ? ccSessionArgs(conv, agent) : { mcpServers: [], meta: null };
    const quiet = (p, secs) => {
      let t;
      return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(`did not finish in ${secs} s`)), secs * 1000)))]).finally(() => clearTimeout(t));
    };
    // the send's ladder, its order: acp.js answers false at once when the adapter cannot load or resume, so a
    // capability that is not there costs nothing here either
    const [first, second] = reopenOrder(c.client, sid, cwd, { mcpServers, meta: agent?.phone && sysHas(conv, sid) ? sessionMeta(conv, sid, meta, personaPrompt(conv, { tools: toolNames, cwd: folder }), true) : meta }, conv);
    const a = await quiet(first(), 120).then((ok) => ({ ok: !!ok }), () => ({ ok: false }));
    const b = a.ok ? a : await quiet(second(), 120).then((ok) => ({ ok: !!ok }), () => ({ ok: false }));
    if (b.ok) handed.set(sid, signIns(mcpServers));
    if (b.ok) (c.client.sessions ||= new Set()).add(sid); // what the send checks: with the sid here it skips its ladder
  } catch {
    /* quiet: the send's own ladder says what is wrong */
  } finally {
    prewarming.delete(conv);
  }
}

/** The chat a session belongs to. Looked for in the saved chats only, a temporary chat lost what its agent said by itself. */
function chatOfSession(sid) {
  return (sid && openChats().find((x) => x.acp?.sessionId === sid)) || null;
}

/**
 * A Claude Code chat you left lets its session go (decision 404): each open session is a Claude Code process of a few
 * hundred MB in Linux, and they added up – Android closed your other apps to make room. Kept: the open chat's session,
 * and one with a reply, a background task or a pick-up under way. Closed only when this Claude Code can open it again
 * (session/load or session/resume): opening the chat picks it up while you read, and its next message goes on in it.
 */
const usedAt = new Map(); // session id → when its chat was last open or last worked
const idleClosed = new Set(); // sessions closed here for that: a failed reopen says so, not "Claude Code had been restarted"
let idleTimer = 0;
function touch(sid) {
  if (!sid) return;
  usedAt.set(sid, Date.now());
  idleSoon();
}
function idleSoon(ms = globalThis.__ocmCcIdleMs || IDLE_MS) {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(closeIdle, ms + 50);
}
/** Every agent in the phone's Linux (decision 607: only Claude Code's sessions were let go). */
function closeIdle() {
  const nexts = Object.keys(PHONE).map(closeIdleOf).filter((x) => x != null);
  if (nexts.length) idleSoon(Math.min(...nexts));
}
function closeIdleOf(id) {
  const cl = clients.get(id)?.client;
  if (!cl || cl.closed || !cl.sessions?.size) return null;
  const caps = cl.info?.agentCapabilities || {};
  if (!caps.sessionCapabilities?.close || !(caps.loadSession || caps.sessionCapabilities?.resume)) return null;
  const open = new Set([...clients.values()].flatMap((c) => [...(c.client.sessions || [])]));
  for (const sid of usedAt.keys()) if (!open.has(sid)) usedAt.delete(sid); // closed or forked away already
  const { close, next } = idleSessions({
    live: [...cl.sessions],
    usedAt,
    owner: (sid) => chatOfSession(sid),
    keep: (conv, sid) => conv.id === state.current?.id || !!state.runs?.has?.(conv.id) || prewarming.has(conv) || bySession.has(sid) || bgOf(conv.id).some(bgLive),
    ms: globalThis.__ocmCcIdleMs || IDLE_MS,
  });
  for (const sid of close) {
    usedAt.delete(sid);
    idleClosed.add(sid);
    cl.sessions.delete(sid); // at once: a send from now on picks the session up again instead of prompting a closed one
    cl.closeSession(sid).catch(() => {});
  }
  return next;
}
/** Leaving a chat: its session is kept for a while from now, then let go when nothing runs in it. */
hooks.ccLeft = (conv) => {
  touch(conv?.acp?.sessionId);
  if (conv) leftEarly(conv);
};

/**
 * A new chat's session opened while its first message is typed (src/ccearly.js): session/new starts a claude program,
 * and the message waited for all of it. Off until it was tried on a phone: it holds 300-400 MB a little earlier, and for
 * nothing when the message is not sent.
 */
const earlyOn = speedSwitch({ id: 'cc-session-early', group: 'agents', name: "Start a new Claude Code chat's session while you type (uses 300–400 MB sooner)", on: false, change: (on) => on || early.drop() });
const Phone = globalThis.__ocmPhone || (Capacitor.isNativePlatform() ? registerPlugin('Phone') : null);
/** Would this chat's next message open a new Claude Code session? Not a roleplay or a group: their prompt runs the card's
 * macros, and one that counts ({{addvar}}) would count twice. */
const wantsEarly = (conv) =>
  earlyOn() && conv === state.current && !conv.acp?.sessionId && !conv.messages.some((m) => !m.greeting) && !state.runs?.has?.(conv.id) && !convIsRp(conv) && !isGroup(conv) && !!hooks.ccIsReady?.() && (conv.acp ? conv.acp.agentId === AGENT_ID : hooks.ccShown?.()?.source === 'claudecode');
const early = new EarlySession({ open: openEarly, wanted: wantsEarly, ms: () => globalThis.__ocmCcIdleMs || IDLE_MS });
const earlyDirs = new Set(); // chats that got a folder for it before they had a message
/** The steps a send takes before its session/new, in its order (acpRespond below) – each does nothing the second time. */
async function openEarly(one) {
  const { conv } = one;
  const here = () => {
    if (one.gone) throw STOPPED;
  };
  here();
  const phone = await Promise.resolve(Phone?.status?.({ sections: ['memory'] })).catch(() => null);
  if (!enoughFree(phone?.memory)) throw new Error('too little memory is free');
  here();
  await PHONE[AGENT_ID].ensure(conv);
  const agent = agents().find((a) => a.id === AGENT_ID);
  here();
  const picked = !conv.acp || conv.acp.cc || conv.acp.model; // (a new chat gets its acp when the message is sent)
  if (picked) earlyDirs.add(conv.id);
  const folder = picked ? await chatFolder(conv, true) : '';
  const c = clientFor(agent);
  await c.ready;
  if (!c.client.info?.agentCapabilities?.sessionCapabilities?.close) throw new Error('this Claude Code cannot close a session');
  here();
  one.skills = await Promise.resolve(hooks.ccSyncSkills?.(AGENT_ID)).catch(() => null);
  if (toolsOn(conv)) await renewExpiring(state.settings.mcpServers);
  if (folder) await Promise.resolve(hooks.ccSyncWorkspace?.(conv, 'a')).catch(() => {});
  const { toolNames, mcpServers, meta } = ccSessionArgs(conv, agent);
  const cwd = folder || agent.cwd || '/root';
  const persona = personaPrompt(conv, { tools: toolNames, cwd: folder });
  const key = await setupKey(conv, { cwd, persona, toolNames, mcpServers, meta, folder });
  here();
  one.client = c.client;
  one.key = key;
  return c.client.newSession(cwd, { systemPrompt: persona, mcpServers, meta });
}
/** All that a new session is told or reads when it starts, the instructions in its folder too. In memory only: it has the servers' sign-ins. */
async function setupKey(conv, { cwd, persona, toolNames, mcpServers, meta, folder }) {
  const files = folder ? (await getWorkspace(conv.id).catch(() => null))?.files || {} : {};
  const read = Object.keys(files)
    .filter((p) => /^((CLAUDE(\.local)?|AGENTS)\.md|\.mcp\.json|\.claude\/.*)$/.test(p))
    .sort()
    .map((p) => [p, files[p].data ? sigOf(new TextDecoder().decode(files[p].data)) : files[p].mtime]);
  return JSON.stringify([cwd, persona, [...toolNames].sort(), mcpServers, meta, read]);
}
/** The chat is left: its session goes – and when nothing was ever sent in it, the empty folder made for the session, too. */
function leftEarly(conv) {
  const closed = early.one?.conv === conv ? early.drop() : early.closing;
  if (!earlyDirs.delete(conv.id) || conv.workspace || conv.messages.some((m) => !m.greeting)) return;
  if (chatsIn(conv.id, conv.id).length) return; // another chat works in this folder: its Claude sessions are kept under the same name
  hooks.acpCloseSession?.(AGENT_ID, null, conv); // its handle for Chronicle's tools
  const path = rel(workDir(conv.id), '');
  Promise.resolve(closed)
    .then(() => (hooks.forgetClaudeChats?.([conv.id]), (globalThis.__ocmFiles || Filesystem).rmdir({ path, directory: Directory.Data, recursive: false }))) // (not recursive: one with a file in it stays)
    .catch(() => {});
}
$('#input').addEventListener('input', (e) => {
  if (!e.isTrusted || !state.current) return; // only your own typing: a draft put back is no sign of a message
  const text = e.target.value.trim();
  if (text && !/^[!/]/.test(text)) early.typed(state.current); // !command and most /commands never go to Claude Code
});
const deadSaid = new Set(); // the servers a toast was shown for: once per app run – every new session reports them again
/** An MCP server of yours that Codex could not start (decision 645): a word and the error log, not a reply in the chat. */
function mcpNotStarted(who, { server, text, own }) {
  logError(logKind(CODEX_ID), text, { tool: server });
  if (own || deadSaid.has(server)) return;
  deadSaid.add(server);
  toast(`${who} could not start the MCP server “${server}” – its tools are missing in its chats. Not using it now? Switch it off in Settings › Connections › MCP servers`, 7000);
}
/** Under which kind the error log keeps an agent's trouble (decision 644: all of it said Claude Code). */
function logKind(agentId) {
  return phoneAgent(agentId)?.tool || 'claudecode';
}
/** The chats whose session is open now, by agent (the memory report): [{ name, chats }] – Claude Code, and any other that runs. */
hooks.agentOpenChats = () =>
  [{ id: AGENT_ID, name: 'Claude Code' }, ...PHONE_AGENTS]
    .map(({ id, name }) => ({ id, name, cl: clients.get(id)?.client }))
    .filter(({ id, cl }) => id === AGENT_ID || (cl && !cl.closed))
    .map(({ name, cl }) => ({ name, chats: (cl && !cl.closed ? [...(cl.sessions || [])] : []).map(chatOfSession).filter(Boolean).map((c) => (c.temp ? 'a temporary chat' : chatTitle(c).trim())) }));

/**
 * How a session from before is opened again: session/resume first when the agent offers it (decision 404) – it goes on
 * without sending the session's history back. session/load replays all of it as updates, which the app reads and
 * drops, on the thread that draws the screen: seconds for a long chat. Load is the way when resume is not offered –
 * and for a Claude Code chat whose last reply does not know where it ended (noEnd), until its next message is answered. A load
 * that fails (more than the app could read, the app closed meanwhile) is not tried again for that reply.
 */
function reopenOrder(client, sid, cwd, opts, conv) {
  const load = () => client.loadSession(sid, cwd, opts);
  const resume = () => client.resumeSession?.(sid, cwd, opts) ?? Promise.resolve(false);
  const caps = client.info?.agentCapabilities;
  if (!caps?.sessionCapabilities?.resume) return [load, resume];
  const cut = caps.loadSession && client.canFork && noEnd(conv);
  if (!cut) return [resume, load];
  return [async () => {
    conv.acp.loadTried = cut.at;
    await persist(conv);
    const ok = await load();
    if (ok) delete conv.acp?.loadTried;
    return ok;
  }, resume];
}
/**
 * Was the app closed in the last reply, or as it ended (decision 705) – or did Claude Code or Linux end in it (721)?
 * Then nobody knows where that turn ended in the session, and the first message after session/resume gets no cursor
 * before it either: Retry on its reply had no point to go back to and started a new session. After session/load the
 * message gets one. Only Claude Code's cursors need it. → that reply
 */
const noEnd = (conv) => {
  if (conv?.acp?.agentId !== AGENT_ID) return null;
  const m = conv.messages?.findLast((x) => x.role === 'assistant' && !x.streaming && !x.acpAside);
  return m && !m.acpEnd?.cursor && (m.cut?.reason === 'closed' || m.error === CLOSED_ERROR || conv.acp.lostIn === m.at) && conv.acp.loadTried !== m.at ? m : null;
};

/** The reply's text: what the agent said, with its tool calls as lines in between. */
function compose(msg) {
  const { rounds, content } = acpRounds(msg.acpParts);
  msg.rounds = rounds;
  return content;
}
/** One rebuild and render per burst of chunks (the parts themselves are kept at once): a long turn is linear now. */
const composing = new Map(); // msg → its pending compose timer
function composeSoon(msg, conv) {
  if (composing.has(msg)) return;
  composing.set(msg, setTimeout(() => {
    composing.delete(msg);
    msg.content = compose(msg);
    if (state.current === conv) rerenderLast();
  }, 120));
}
/** How far one of Chronicle's own tools is, on the agent's card for it while it runs (decision 735). */
hooks.agentDoing = (conv, tool, text) => {
  const msg = conv.messages.findLast((m) => m.role === 'assistant');
  const p = msg?.streaming && msg.acpParts?.findLast((x) => x.t === 'tool' && (x.status === 'pending' || x.status === 'in_progress') && String(x.title).includes(tool));
  if (!p) return;
  p.doing = text;
  composeSoon(msg, conv);
};
/**
 * A step began or ended: the reply is saved with it. Every 8 seconds only, a reply cut off when Android closed the app had
 * lost its latest steps (a short one all of them). Steps that come together are one save.
 */
const stepSaves = new Set(); // the replies whose save is about to come
function saveStepSoon(msg, conv) {
  if (stepSaves.has(msg)) return;
  stepSaves.add(msg);
  setTimeout(() => {
    stepSaves.delete(msg);
    if (msg.streaming && state.runs.has(conv.id)) hooks.saveSteps?.(conv, msg);
  }, 200);
}
const stuck = new Set(); // sessions whose stopped turn has not ended yet: what they still say belongs to it (decision 650)
const lastEnd = new Map(); // session id → when its last turn ended (a chunk just after is that turn's, not new work)
const LATE_MS = 2500;
/**
 * A turn Claude Code took by itself (decision 284): a background command it started ended, and Claude Code went on –
 * with no message of yours. It is a reply in the chat like any other (spinner, notification when the app is away,
 * Stop), marked as one nobody asked for.
 */
function startAuto(conv, sid, client, task) {
  takeOpenTurn(conv, null); // the page was loaded anew in a reply, and it goes on: that reply is settled first (decision 731)
  const prev = conv.messages.findLast((m) => m.role === 'assistant' && m.acpParts);
  const why = String(task?.desc || '').replace(/[_*`]/g, '').slice(0, 200);
  const note = `_(${nameOf(conv)} went on by itself${why && !/without a prompt/i.test(why) ? ` – ${why}` : ' – a task it left running in the background ended'})_\n\n`;
  const msg = { role: 'assistant', content: '', streaming: true, at: Date.now(), model: prev?.model || nameOf(conv), personaId: prev?.personaId || conv.personaId, acpParts: [{ t: 'text', app: true, s: note }], unprompted: true };
  const was = conv.acp?.seen; // messages deleted since are still in the session: this turn does not make them known (decision 650)
  const fits = !was || was === historySig(conv.messages) || was === historySig(conv.messages, { greetings: false });
  const told = historySig(conv.messages);
  conv.messages.push(msg);
  // the app closed during this turn: the next message sent the whole chat again to a new session (decision 731, as 650 for a reply)
  if (conv.acp) {
    delete conv.acp.ends?.[sid];
    if (fits) conv.acp.open = { sid, sig: told, at: msg.at, edited: false };
  }
  const at = { conv, msg, fits, told, phone: !!PHONE[conv.acp?.agentId], auto: true, client, turnTask: task?.id || null, idle: null };
  const run = {
    stopped: false,
    cancel() {
      run.stopped = true;
      // as a turn of your own (decision 607): its open question and the app's tool it runs stop too
      for (const ac of mcpRuns.get(conv.id) || []) ac.abort();
      dropQuestions(conv.id);
      if (at.turnTask && client?.stopTask) client.stopTask(sid, at.turnTask).catch(() => client.cancel(sid));
      else client?.cancel(sid);
      setTimeout(() => finishAuto(sid), STOP_WAIT);
    },
  };
  at.run = run;
  bySession.set(sid, at);
  hooks.beginRun(conv, run);
  if (state.current === conv) rerenderLast();
  return at;
}
/** When such a turn is over: the adapter says so (its task ends), else Claude Code's after-turn usage, else quiet. */
function armAuto(sid, at, r) {
  clearTimeout(at.idle);
  const working = at.msg.acpParts.some((p) => p.t === 'tool' && (p.status === 'pending' || p.status === 'in_progress'));
  // the usage that ends a turn – not one said in the middle of it (decision 607: a tool still ran, and the rest was lost)
  const wait = r.ctx && !at.turnTask && !working ? 1500 : at.turnTask ? 15 * 60000 : working ? 5 * 60000 : 60000;
  at.idle = setTimeout(() => finishAuto(sid), wait);
}
/**
 * Where each session of this chat ended: the chat's fingerprint after its latest turn (decision 389). A reply version
 * is copied whole only when its session ended at it – not when later turns, deleted since, are still in that session.
 */
function noteEnd(conv, sid) {
  if (!conv.acp || !sid) return;
  const e = (conv.acp.ends ||= {});
  delete e[sid];
  e[sid] = conv.acp.seen;
  const ks = Object.keys(e);
  for (const k of ks.slice(0, Math.max(0, ks.length - 20))) delete e[k]; // the newest 20 sessions
}
/**
 * Decision 536 (owner: "If it decided to do a model fall back. Does it update the currently used model in the session?"):
 * Claude Code retried a refused turn on its fallback model, and the adapter moved the session's model to it. The reply is
 * labelled with the model that wrote it ("instead of" the one picked); the next message sets the picked one again.
 */
function noteFallback(at, configOptions) {
  const cfg = readConfig(configOptions);
  if (!cfg.model || cfg.model === at.startModel) return;
  const name = cfg.models.find((o) => o.value === cfg.model)?.name || cfg.model;
  if (!at.msg.fallbackFrom) at.msg.fallbackFrom = at.msg.model;
  at.msg.model = labelled(at.conv, name);
  at.startModel = cfg.model;
  if (at.conv.acp) at.conv.acp.fellBack = { to: name };
  logError('claudecode', `${nameOf(at.conv)} fell back from ${at.msg.fallbackFrom} to ${name} for a reply in "${logTitle(at.conv)}"`, { conv: at.conv.id, title: logTitle(at.conv, '') });
}
/**
 * The chat as its session knows it once a reply is over. Not as it is now when you hid or changed an earlier message
 * while that reply was written: the session still has it as it was, and the next message has to find that out (decision 721)
 * – unless it is as it was again by then: told goes on with what came after it.
 */
const seenAfter = (conv, msg, told) => {
  const i = conv.messages.indexOf(msg);
  return told && i >= 0 ? historySig(conv.messages.slice(i), { from: told }) : historySig(conv.messages);
};
/** quiet: the chat is gone or its agent is – what is written stays, nothing is announced or synced. */
function finishAuto(sid, { quiet = false } = {}) {
  const at = bySession.get(sid);
  if (!at?.auto) return;
  dropQuestions(at.conv.id);
  clearTimeout(at.idle);
  bySession.delete(sid);
  lastEnd.set(sid, Date.now());
  touch(sid);
  const { conv, msg } = at;
  delete conv.acp?.open;
  const pend = composing.get(msg);
  if (pend) {
    clearTimeout(pend);
    composing.delete(msg);
  }
  msg.streaming = false;
  delete msg.note;
  // decision 501: nothing came after the note – no reply to keep (a turn of text alone is one: it was taken out once)
  const said = msg.acpParts.some((p) => p.t !== 'text' || (!p.app && p.s));
  const steps = msg.acpParts.some((p) => p.t !== 'text');
  if (!said) {
    const i = conv.messages.indexOf(msg);
    if (i >= 0) conv.messages.splice(i, 1);
  } else {
    endOpenParts(msg.acpParts, { over: true });
    if (quiet && conv.acp && !at.endCursor) conv.acp.lostIn = msg.at;
    hooks.cleanAgentReply?.(conv, msg, { stopped: at.run?.stopped || quiet }); // decision 608
    msg.content = compose(msg);
  }
  // the session has this turn: not "the chat changed"
  const known = () => {
    if (!at.fits) return;
    if (conv.acp) conv.acp.seen = seenAfter(conv, msg, at.told);
    if (at.phone && conv.acp && conv.messages.at(-1) === msg) msg.acpEnd = { sid, sig: conv.acp.seen, ...(at.endCursor ? { cursor: at.endCursor } : {}) }; // decisions 389, 534
    noteEnd(conv, sid);
  };
  known();
  hooks.endRun(conv, at.run, { finished: true });
  if (at.phone && !quiet) {
    const synced = Promise.resolve(hooks.ccSyncWorkspace?.(conv, 'b')) // what it wrote, into the chat's 📁
      .then(() => conv.git?.auto && steps && hooks.gitAutoCommit?.(conv, msg)) // and a commit (decision 288)
      .catch(() => {});
    hooks.afterReply?.(synced, false);
  }
  persist(conv);
  if (state.current === conv) rerenderLast();
  if (!said || quiet) return;
  // decision 608: a mod may rewrite this reply too – unless the chat went on in the meantime
  const edited = Promise.resolve(at.run?.stopped ? false : hooks.modEditAgent?.(conv, msg, () => conv.messages.at(-1) === msg && conv.acp?.sessionId === sid && !state.runs.has(conv.id)))
    .catch(() => false)
    .then((changed) => {
      if (changed) {
        msg.content = compose(msg);
        known();
        persist(conv);
        if (state.current === conv) rerenderLast();
      }
      if (!steps) return;
      hooks.afterReply?.(hooks.translateReply?.(conv, msg), false); // decision 613
      hooks.replyDone?.(msg);
      hooks.livingLoreAfter?.(conv, msg);
      if (at.phone) hooks.afterAgentReply?.(conv, msg); // decision 400
    });
  hooks.afterReply?.(edited, false); // a slow mod: until what follows it has begun
}
hooks.acpFinishAuto = finishAuto;
/** The chat took out turns its session still has (a quiet scheduled check with nothing new; out: those): not a change of the chat – one made meanwhile still is (decision 721). */
hooks.acpResync = (conv, out = []) => {
  if (conv?.acp && conv.acp.seen === historySig([...conv.messages, ...out])) conv.acp.seen = historySig(conv.messages);
};
/** The chip's Stop on a background task: asked of the adapter (only one that reported the task can stop it). */
hooks.ccStopTask = (conv, t) => {
  const c = clients.get(conv?.acp?.agentId);
  if (!c || c.client.closed || !t?.reported || t.canStop === false) return false;
  noteTask(conv.id, t.sid, { id: t.id, state: 'stopping' });
  c.client.stopTask(t.sid, t.id).catch((e) => {
    noteTask(conv.id, t.sid, { id: t.id, state: 'running' });
    toast(`${phoneAgent(conv.acp.agentId)?.name || 'Claude Code'} did not stop it: ${String(e?.message || e).slice(0, 120)}`);
  });
  return true;
};

/**
 * It goes on by itself while a !command or a /review of yours runs in its chat (decision 721): kept until that is over,
 * then shown. It was dropped: what Claude Code said of a task that had ended was in its session, and nobody saw it.
 */
const heldBack = new Map(); // session id → its updates since then: { conv, all: [{ u, client }] }
const asideRuns = (conv) => state.runs.has(conv.id) && conv.messages.at(-1)?.acpAside === true;
function holdBack(sid, conv, u, client) {
  if (!heldBack.has(sid)) heldBack.set(sid, { conv, all: [] });
  heldBack.get(sid).all.push({ u, client });
}
/** A run of the chat ended: at once, before a message of yours can go – two replies at once are not possible (607), and the words were lost. */
hooks.acpHeld = (conv) => {
  if (asideRuns(conv)) return;
  for (const [sid, h] of [...heldBack]) {
    if (h.conv !== conv) continue;
    heldBack.delete(sid);
    const free = !state.runs.has(conv.id);
    // (should another reply run all the same: what became of a background task is told, or it "runs" for good)
    if (chatOfSession(sid) === conv) for (const x of h.all) if (free || readUpdate(x.u).task) onUpdate(x.u, sid, false, x.client);
  }
};

function onUpdate(u, sid, replay = false, client = null) {
  if (watchers.has(sid)) return watchers.get(sid)(u);
  let at = bySession.get(sid);
  const r = readUpdate(u);
  const owner = at?.conv || chatOfSession(sid);
  if (replay || !owner) return; // a loaded session's history, or a session no chat owns
  hasTools(owner, loadedTools(u), true);
  const starts = !at && ((r.task?.type === 'turn' && r.task.state === 'running') || ((r.text || r.thought || r.tool || r.plan) && !stuck.has(sid) && Date.now() - (lastEnd.get(sid) || 0) >= LATE_MS));
  if (heldBack.has(sid) || (starts && asideRuns(owner))) return holdBack(sid, owner, u, client);
  // Claude Code's background work (decision 284): a command it left running goes on the chip; a turn it takes by
  // itself (when such a command ends) becomes a reply in its chat instead of updates that land nowhere
  if (r.task) {
    if (r.task.type === 'turn' || at?.turnTask === r.task.id) {
      if (!isTerminal(r.task.state) && r.task.state === 'running' && !at && !state.runs.has(owner.id)) startAuto(owner, sid, client, r.task);
      else if (at?.auto && isTerminal(r.task.state)) finishAuto(sid);
      return;
    }
    noteTask(owner.id, sid, { ...r.task, phone: owner.acp?.agentId === AGENT_ID });
    return;
  }
  if (!at) {
    // between turns: content is Claude Code going on by itself – not a late chunk of the turn that just ended
    // – and not while a message of yours is being got ready: two replies at once left the chat "writing" for good (decision 607)
    if (state.runs.has(owner.id) || stuck.has(sid)) return;
    if (!(r.text || r.thought || r.tool || r.plan) || Date.now() - (lastEnd.get(sid) || 0) < LATE_MS) return;
    at = startAuto(owner, sid, client, null);
  }
  const { conv, msg } = at;
  if (at.timing && !at.timing.first && (r.text || r.thought || r.tool)) at.timing.first = performance.now();
  // a command left running in the background, said only in its result (an adapter that reports no tasks)
  // – of a command, and said by itself: a file that speaks of one is none (decision 650)
  const did = r.tool?.output ? r.tool.kind || msg.acpParts.find((p) => p.t === 'tool' && p.id === r.tool.id)?.kind || '' : '';
  const bg = r.tool?.output && (!did || did === 'execute') && bgFromText(r.tool.output.length > 700 ? `${r.tool.output.slice(0, 350)}\n${r.tool.output.slice(-350)}` : r.tool.output);
  if (bg) noteTask(conv.id, sid, { id: bg.id, toolCallId: r.tool.id, ...(bg.out ? { out: bg.out } : {}), desc: msg.acpParts.find((p) => p.t === 'tool' && p.id === r.tool.id)?.title || r.tool.title || '', type: 'shell', fromText: true, reported: false });
  if (at.auto) armAuto(sid, at, r);
  // decision 595: an agent's point that comes after its answer began is where this turn ends, not where it started –
  // Claude Code marks those itself ("after:"); going back to one kept the old answer in the session
  if (r.cursor && at.timing?.first && conv.acp?.agentId === AGY_ID) at.endCursor = r.cursor;
  else if (r.cursor && at.user && !at.cursorTaken) {
    at.cursorTaken = true;
    at.user.acpCursor = r.cursor;
    at.user.acpCursorSid = sid;
    persist(conv);
  }
  if (r.endCursor) at.endCursor = r.endCursor; // where this turn ends (decision 534): kept with the reply
  if (r.text) {
    const last = msg.acpParts[msg.acpParts.length - 1];
    if (last?.t === 'text' && !last.app) last.s += r.text; // the app's own notes stay apart from its words (decision 608)
    else msg.acpParts.push({ t: 'text', s: r.text, at: Date.now() });
  }
  if (r.thought) msg.reasoning = (msg.reasoning || '') + r.thought;
  if (r.tool) {
    const t = msg.acpParts.find((p) => p.t === 'tool' && p.id === r.tool.id);
    const was = t?.status;
    if (t) mergeTool(t, r.tool);
    else msg.acpParts.push(mergeTool({ t: 'tool', at: Date.now() }, r.tool));
    const p = t || msg.acpParts.at(-1);
    if (p.at && p.ms == null && was !== 'unknown' && (p.status === 'completed' || p.status === 'failed')) p.ms = Date.now() - p.at; // the timeline (decision 593)
    if (p.status !== was) saveStepSoon(msg, conv);
  }
  if (r.plan) msg.note = at.plan = r.plan;
  if (r.ctx && conv.acp) {
    // its context fell by much: Claude Code compacted by itself, and the roleplay context it had is summarised away –
    // the next message gives all of it again (decision 403)
    // (the same session's: one gone back in is shorter by itself, decision 650)
    if (conv.acp.ctx?.used > 0 && (!conv.acp.ctx.sid || conv.acp.ctx.sid === sid) && r.ctx.used != null && r.ctx.used < conv.acp.ctx.used * 0.6) {
      delete conv.acp.turnSent;
      conv.acp.cut = true; // and it no longer holds the whole chat: the story memory goes too (decision 608)
      conv.acp.turnResets = (conv.acp.turnResets || 0) + 1; // a turn under way does not keep its record either
    }
    conv.acp.ctx = { ...r.ctx, sid, at: Date.now() }; // the 🪟 chip shows the agent's own context, not Chronicle's estimate
    if (state.current === conv) hooks.updateContextChip?.();
  }
  if (r.config && at.phone) PHONE[conv.acp?.agentId]?.seen(r.config);
  if (r.config && at.startModel) noteFallback(at, r.config);
  composeSoon(msg, conv);
}
/**
 * The ACP client of Claude Code in Linux, the bridge started (again) when it is not running – for the app's own
 * sessions (the model list, the subscription usage). `watch(sid, fn)` gets a session's updates; they go to no chat.
 */
hooks.ccClient = async (id = AGENT_ID) => {
  await PHONE[id].ensure();
  const agent = agents().find((a) => a.id === id);
  if (!agent) throw new Error(`${PHONE[id].name} in Linux is not started`);
  const c = clientFor(agent);
  await c.ready;
  return { client: c.client, watch: (sid, fn) => (fn ? watchers.set(sid, fn) : watchers.delete(sid)) };
};
/** A chat let go of its Claude Code session (it picked a normal model): closed, if that connection is live. */
hooks.acpCloseSession = (agentId, sid, conv = null) => {
  const c = clients.get(agentId);
  if (sid && c && !c.client.closed) c.ready.then(() => c.client.closeSession(sid)).catch(() => {});
  finishAuto(sid, { quiet: true }); // a turn it took by itself ends with it (decision 607)
  bySession.delete(sid);
  // the chat's handle and its tool runs go with the session: a deleted chat's conv is not kept alive
  if (conv) {
    endConvTasks(conv.id);
    const h = mcpHandles.get(conv.id);
    if (h) mcpChats.delete(h);
    mcpHandles.delete(conv.id);
    mcpRuns.delete(conv.id);
  }
};
/** A session's files were deleted (Settings › Storage, decision 625): not live any more, also where the agent cannot close one – the next message finds it gone and starts a new one. */
hooks.acpSessionGone = (agentId, sid) => clients.get(agentId)?.client.sessions?.delete(sid);
/** The phone's own Claude Code: its connection is dropped when the bridge is restarted or stopped. */
hooks.acpForget = (agentId) => {
  clients.get(agentId)?.client.close();
  clients.delete(agentId);
  endAgentTasks(agentId);
};
/** Stop or Restart on the card, the bridge gone (decision 508): the chip and the keep-alive showed their tasks running for good. */
function endAgentTasks(agentId) {
  for (const [sid, at] of [...bySession]) if (at.auto && at.conv.acp?.agentId === agentId) finishAuto(sid, { quiet: true }); // decision 607: they kept "writing"
  for (const cv of openChats()) if (cv.acp?.agentId === agentId) endConvTasks(cv.id);
}
const askAborts = new Map(); // chat id → the AbortController of its open permission questions
/** The chat's turn ended or was stopped: its open permission questions go (decision 508). */
function dropQuestions(convId) {
  askAborts.get(convId)?.abort();
  askAborts.delete(convId);
}
/**
 * What Antigravity or Codex asks in a chat, answered without the user: ⚡ Bypass (decision 595), and what Codex asks that
 * needs no question in any mode (601) → the option to pick, or null – the user is asked.
 */
const bypassPick = (conv, agentId, p, folder = '') => {
  if (!phoneAgent(agentId)) return null;
  if (isBypass(conv)) return agyBypassPick(p, { guard: pref('shellGuard') !== false, askPush: sshAsksPush() });
  return agentId === CODEX_ID ? codexPick(p, { server: SERVER, folder, askFirst: conv.permMode === 'ask' }) : null;
};
/** What a question is about, in the words of its title – or better, where the agent's own say too little. */
const questionOf = (agentId, p, folder = '') => (agentId === CODEX_ID ? codexQuestion(p.toolCall, folder) : p.toolCall?.title || 'do something');
async function onPermission(p) {
  if (permits.has(p.sessionId)) return permits.get(p.sessionId)(p); // a hidden task's question: its own wording, its chat
  // a question goes to the chat that owns its session – never to whichever chat was touched last
  let at = bySession.get(p.sessionId);
  if (!at) {
    const conv = chatOfSession(p.sessionId);
    if (conv) at = { conv, phone: !!PHONE[conv.acp.agentId], folder: PHONE[conv.acp.agentId] ? await chatFolder(conv).catch(() => '') : '' };
  }
  if (!at) {
    logError('claudecode', 'A permission question came from a session no chat owns – answered "cancelled"', { session: p.sessionId });
    return null;
  }
  const opts = p.options || [];
  if (!opts.length) return null;
  const bypass = at.phone && bypassPick(at.conv, at.conv.acp?.agentId, p, at.folder);
  if (bypass) return bypass;
  const title = questionOf(at.conv.acp?.agentId, p, at.folder);
  // decision 508: Stop (and the end of the turn) takes the question away – it stayed on screen, and came before the
  // next turn's questions with an answer the agent no longer waited for
  let ac = askAborts.get(at.conv.id);
  if (!ac) askAborts.set(at.conv.id, (ac = new AbortController()));
  const ans = await hooks.askUser({ questions: [{ question: `${at?.phone ? `${nameOf(at.conv)} wants to` : 'The agent on your PC wants to'}: ${title}`, options: opts.map((o) => o.name) }], convId: at?.conv.id, convTitle: at?.conv.title || 'PC agent', signal: ac.signal }).catch(() => null);
  const { optionId, say } = pickAnswer(opts, ans?.[0]);
  if (say && !ac.signal.aborted) {
    hooks.queueText?.(at.conv, say); // what you typed instead of a yes or no: your next message (decision 607)
    toast(`Not allowed – your answer is sent when ${at.phone ? nameOf(at.conv) : 'the agent'} is done with this turn`, 4500);
  }
  return optionId;
}

/**
 * A task one of Chronicle's models handed to Claude Code with the claude_code tool (decision 167): a hidden session of
 * the user's Claude Code (in no chat's messages) in the calling chat's folder, with the chat's skills, its Chronicle
 * tools (without ask_model: no loops) and the user's MCP servers; Claude Code's permission questions go to the chat's
 * ask sheet; Stop cancels it; the session is closed afterwards. → { text, steps, stopReason, cancelled, model }
 */
hooks.ccTask = async (conv, { task, model = '', effort = '', signal, onProgress = () => {}, agentId = AGENT_ID }) => {
  const kind = PHONE[agentId]; // Claude Code, or Antigravity (decision 590)
  onProgress({ phase: `Starting ${kind.name}…`, steps: [] });
  await kind.ensure();
  const agent = agents().find((a) => a.id === agentId);
  if (!agent) throw new Error(`${kind.name} in Linux did not start`);
  const c = clientFor(agent);
  await c.ready;
  const folder = await chatFolder(conv, true);
  const cwd = folder || agent.cwd || '/root';
  await hooks.ccSyncSkills?.(agentId).catch(() => {});
  const handle = newHandle();
  mcpChats.set(handle, { conv, origin: ORIGIN_MODEL, agentId });
  if (toolsOn(conv)) await renewExpiring(state.settings.mcpServers);
  // the chat's own session's shape, with this task's handle and tools (origin: without ask_model)
  const { toolNames, mcpServers, meta } = ccSessionArgs(conv, agent, ORIGIN_MODEL, handle);
  const stopTools = () => {
    for (const ac of mcpRuns.get(handle) || []) ac.abort(); // a Chronicle tool it is running stops too
  };
  signal?.addEventListener('abort', stopTools, { once: true });
  if (folder) await hooks.ccSyncWorkspace?.(conv, 'a').catch(() => {}); // the chat's files, into the folder
  try {
    const r = await runClaudeCodeTask({
      client: c.client,
      watch: (sid, fn) => (fn ? watchers.set(sid, fn) : watchers.delete(sid)),
      permit: (sid, fn) => (fn ? permits.set(sid, (q) => bypassPick(conv, agentId, q, folder) || fn({ ...q, toolCall: { ...q.toolCall, title: questionOf(agentId, q, folder) } })) : permits.delete(sid)),
      ask: (question, options, sig) => hooks.askUser({ questions: [{ question, options }], convId: conv.id, convTitle: conv.title || 'a chat', signal: sig }).then((a) => a?.[0]),
      cwd,
      task,
      model,
      effort: effort || '',
      systemPrompt: taskSystemPrompt({ toolsLine: [toolsLine(toolNames, folder, agentId === AGENT_ID), agentId === CODEX_ID ? CODEX_NOTE : ''].filter(Boolean).join('\n\n'), cwd: folder }),
      mcpServers,
      meta,
      signal,
      onProgress,
      name: kind.name,
    });
    // pictures it made for the task: into the chat's files, and named there (decision 595)
    const pics = agentId !== AGENT_ID && folder ? agyPictures([{ t: 'tool', title: 'image', output: r.text }, ...(r.outputs || []).map((o) => ({ t: 'tool', ...o }))]) : [];
    if (pics.length) {
      const got = await agyCopyPictures(pics, folder).catch(() => ({}));
      r.text = movedPictures(r.text, got);
      const unsaid = Object.values(got).filter((f) => !r.text.includes(f));
      if (unsaid.length) r.text += `\n\n(Pictures it made, in the workspace: ${unsaid.join(', ')})`;
    }
    return r;
  } catch (e) {
    throw isAuthError(e) || e?.code === -32000 ? new Error(kind.says(e)) : e;
  } finally {
    signal?.removeEventListener?.('abort', stopTools);
    mcpChats.delete(handle);
    mcpRuns.delete(handle);
    if (folder) await hooks.ccSyncWorkspace?.(conv, 'b').catch(() => {}); // what Claude Code wrote, into the chat's 📁
  }
};

/**
 * Background jobs on the user's Claude Code (decision 169): learning, the helper's one-shot jobs, the advisor… each is
 * a hidden session with no tools at all (Claude Code only writes text), closed afterwards. One at a time: every job is
 * a Claude Code process under proot, and several at once would only slow each other down.
 */
const textQueues = Object.fromEntries([AGENT_ID, ...PHONE_AGENTS.map((a) => a.id)].map((id) => [id, Promise.resolve()])); // one job at a time per agent
/**
 * A one-off session's own folder (decision 553): /chats/<name>, so Claude Code keeps its record under its own project
 * (~/.claude/projects/-chats-<name>), not under /root's with the terminal's sessions. `clear()` deletes that record –
 * Claude Code never reopens these, and it never deletes them itself (1.7 GB of them on the owner's phone). '' (and a
 * no-op clear) when the chats' folders are not bound: the job runs in /root as before.
 */
async function scratchFolder(name) {
  const cwd = await chatCwd(name).catch(() => '');
  if (!cwd) return { cwd: '', clear: async () => {} };
  await hostPath(workDir(name)).catch(() => {});
  return { cwd, clear: () => hooks.forgetClaudeChats?.([name]) || Promise.resolve() };
}
hooks.ccScratchFolder = scratchFolder;
export const JOBS_FOLDER = 'cc-jobs';
const CC_TEXT_LIMIT_MS = globalThis.__ocmCcTextLimitMs || 5 * 60 * 1000;
setCcTextRunner(({ value, messages, agentId = '', effort = '' }, h) => {
  const other = phoneAgent(agentId);
  // Antigravity (decision 594), Codex (601): the user's own choice, off unless they switched it on – checked here for every job
  if (other && !hooks.phoneAgents?.[other.id]?.jobsOn()) {
    queueMicrotask(() => h.onError?.(new Error(`Background jobs on ${other.name} are switched off (Settings › Account & models › ${other.name} in Linux)`)));
    return { cancel() {} };
  }
  const id = other?.id || AGENT_ID;
  const { name, ensure, says } = PHONE[id];
  const ac = new AbortController();
  const job = async () => {
    if (ac.signal.aborted) throw new Error('Stopped');
    await ensure();
    const agent = agents().find((a) => a.id === id);
    if (!agent) throw new Error(`${name} in Linux did not start`);
    const c = clientFor(agent);
    await c.ready;
    const { system, task } = flattenForCc(messages);
    // its own folder, its record deleted before (a line written after the last clear) and after (decision 553): jobs run
    // one at a time, so no other job's session is in it
    // Antigravity keeps its own history, which is not the app's to delete; Codex keeps none of these (ephemeral, below)
    const scratch = other ? { ...(await scratchFolder(other.jobsFolder)), clear: async () => {} } : await scratchFolder(JOBS_FOLDER);
    await scratch.clear();
    const r = await runClaudeCodeTask({
      client: c.client,
      watch: (sid, fn) => (fn ? watchers.set(sid, fn) : watchers.delete(sid)),
      permit: (sid, fn) => (fn ? permits.set(sid, fn) : permits.delete(sid)),
      ask: async () => null, // Claude Code has no tools here; the others' cannot be taken away, so what it asks for is refused
      cwd: scratch.cwd || agent.cwd || '/root',
      task,
      model: value && value !== 'default' ? value : '',
      effort: effort || '',
      systemPrompt: [system, 'This is a background text job for the Chronicle app: answer with the requested text only, without tools.'].filter(Boolean).join('\n\n'),
      ...(other ? (id === CODEX_ID ? { meta: { codex: { ephemeral: true } } } : {}) : { meta: { claudeCode: { options: { tools: [] } } } }),
      signal: ac.signal,
    }).finally(() => scratch.clear());
    if (r.cancelled) throw new Error('Stopped');
    if (!r.text) throw new Error(`${name} gave no answer`);
    return r.text;
  };
  // one job at a time – and a job that never answers (a session that does not start, a prompt with no end) gives up
  // after 5 minutes or on its Stop, so the jobs after it are not held up for good (decision 256)
  const limited = () =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => (reject(new Error(`${name} did not answer this background job in 5 minutes`)), ac.abort()), CC_TEXT_LIMIT_MS);
      const onAbort = () => reject(new Error('Stopped'));
      ac.signal.addEventListener('abort', onAbort, { once: true });
      job().then(resolve, reject).finally(() => (clearTimeout(t), ac.signal.removeEventListener('abort', onAbort)));
    });
  const run = textQueues[id].then(limited);
  textQueues[id] = run.catch(() => {});
  run.then(
    (text) => {
      h.onContent?.(text);
      h.onDone?.();
    },
    (e) => h.onError?.(isAuthError(e) ? new Error(says(e)) : e),
  );
  return { cancel: () => ac.abort() };
});

// the inspector's "Next reply" for a chat on Claude Code: the prompt its session starts with, and what goes with your
// next message (decision 241). A session already running keeps the prompt it started with.
hooks.agentPreview = (conv) => {
  const picked = PHONE[conv.acp.agentId] && (conv.acp.cc || conv.acp.model);
  const ccName = picked ? PHONE[conv.acp.agentId].modelName(conv.acp.model) : '';
  const label = ccName ? labelled(conv, ccName) : agents().find((a) => a.id === conv.acp.agentId)?.name || 'PC agent';
  const next = withTurn(picked ? hooks.rpTurnContext?.(conv, { preview: true }) : null, '(your next message)');
  const system = picked ? personaPrompt(conv) : '';
  return {
    label,
    preview: true,
    persona: chatPersona(conv)?.name,
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: next }],
    note: conv.acp.sessionId ? 'The session is already running: it keeps the prompt it started with (a changed prompt starts a new one).' : 'The first message starts a session with this prompt.',
  };
};
/** The agent's own slash command a message starts with ("/compact" → "compact"), or ''. */
hooks.agentCommand = (conv, text) => {
  const kind = PHONE[conv?.acp?.agentId];
  const word = kind ? /^\/([\w:.-]+)(?:\s|$)/.exec(typeof text === 'string' ? text.trim() : '')?.[1] || '' : '';
  if (!word) return '';
  const id = conv?.acp?.agentId;
  const said = (hooks.agentCommands?.(id) || []).some((x) => x?.name === word);
  const known = said || (id === CODEX_ID ? CODEX_COMMANDS.some((x) => x.name === word) : id === AGENT_ID && ['compact', 'context', 'usage', 'cost', 'clear', 'init', 'review'].includes(word));
  return known ? word : '';
};
/** A command it answers itself, about the session: nothing said in front of it would be read. A skill's or /review's is (decision 731). */
const OWN_COMMANDS = ['compact', 'context', 'usage', 'cost', 'clear', 'status'];
const ownCommand = (conv, text) => OWN_COMMANDS.includes(hooks.agentCommand(conv, text));
/**
 * opts.say: what goes to the session instead of your last message (decision 287) – a "carry on" with nothing typed,
 * which adds no message to the chat. opts.guidance: a /guide note for this reply, sent with it. opts.proactive: the
 * chat writes first (decision 392) – the reply is marked as such, so it waits for you before writing first again.
 * opts.extend: with say, Continue on the last reply (decision 396) – the session's answer is added to that reply.
 * opts.as: the member of a group who speaks (guest: somebody else you @mentioned); midway: others answer after it; out.run: this run, to see whether it was stopped.
 * opts.quiet: a scheduled check that is taken back out when it found nothing – nothing is learned from it (608).
 */
hooks.acpRespond = async (conv, { say = '', guidance = '', proactive = false, extend = false, quiet = false, alts = null, as = null, guest = false, midway = false, out = null } = {}) => {
  as = hooks.groupAgent?.(conv) ? as || hooks.groupSpeaker(conv) : null; // a group: whose turn it is (decision 622)
  let agent = agents().find((a) => a.id === conv.acp.agentId);
  // a turn Claude Code took by itself is over once you send (decision 284)
  finishAuto(conv.acp?.sessionId);
  let spare = conv.acp.agentId === AGENT_ID ? early.take(conv) : null; // the session opened while this message was typed: used below, or let go
  // the turn begins: the last turn's entry is dropped, so history replayed by a session/load cannot land in a finished reply
  bySession.delete(conv.acp?.sessionId);
  for (const k of ['resumeAt', 'resumeOf', 'resumeOffer']) delete conv[k]; // a new reply replaces any planned retry (decision 608)
  let failed = null; // the error it ended with
  let link = null; // the connection it went over
  let told = ''; // the chat before this reply, as its session has it
  let toldBefore = ''; // … and before the message it answers
  // a chat that picked Claude Code in the model picker: the bridge is started on the first message (no card needed)
  const kind = PHONE[conv.acp.agentId]; // Claude Code or Antigravity in the phone's Linux; none: an agent on a PC
  const who = kind?.name || 'the agent';
  const picked = kind && (conv.acp.cc || conv.acp.model);
  const ccName = picked ? kind.modelName(conv.acp.model) : '';
  // Continue (decision 396): the last reply goes on in place – what comes is added to it, as Continue does for any model
  // (a reply of the normal model with tool steps has no parts to add to: that one gets a new message)
  const tail = conv.messages.at(-1);
  const ext = extend && say && tail?.role === 'assistant' && (Array.isArray(tail.acpParts) || !tail.rounds?.length) ? tail : null;
  const msg = ext || { role: 'assistant', content: '', streaming: true, at: Date.now(), model: ccName ? labelled(conv, ccName) : agent?.name || (picked ? who : 'PC agent'), personaId: as?.id || conv.personaId, acpParts: [], ...(as && guest ? { guest: true } : {}), ...(proactive ? { proactive: true } : {}), ...olderVersions(alts) };
  if (ext) {
    if (!Array.isArray(ext.acpParts)) ext.acpParts = ext.content ? [{ t: 'text', s: ext.content }] : [];
    noteWas(ext); // for a copy made meanwhile (continueIn takes it away again)
    hooks.settlePics?.(conv, ext);
    if (ext.content && !/\s$/.test(ext.content)) ext.acpParts.push({ t: 'text', s: ' ' });
    ext.streaming = true;
    delete ext.cut;
  } else {
    conv.messages.push(msg);
    // not sent yet: said now, not when the turn ends – the app can be closed before that (decision 650)
    if (picked || agent?.phone) {
      msg.acpUnsent = true;
      const u = say ? null : conv.messages.findLast((m) => m.role === 'user');
      if (u) u.acpUnsent = true;
    }
  }
  if (guidance && !proactive) msg.picAsk = asksPicture(guidance); // asked for with /guide or Retry with guidance? false: perhaps, in words the app does not know (decision 754)
  takeOpenTurn(conv, ext ? null : msg);
  persist(conv);
  rerenderLast();
  // Stop works at every step: while Claude Code is still starting nothing is sent; while it answers it is asked to
  // stop, and the reply ends here after a short wait even if the agent never says it stopped
  let onStop = null;
  let wake = null;
  const stopped = new Promise((res) => (wake = res));
  const run = {
    stopped: false,
    cancel() {
      run.stopped = true;
      onStop?.();
      wake();
    },
  };
  if (out) out.run = run;
  const stopP = stopped.then(() => Promise.reject(STOPPED));
  stopP.catch(() => {}); // only ever awaited through step()
  const step = (p) => Promise.race([p, stopP]);
  // what it is doing, under the dots – a step that hangs is seen, and ends with its name instead of spinning forever
  const stage = (s) => {
    msg.note = s;
    if (state.current === conv) rerenderLast();
  };
  // heard() → when it last gave a sign of life: its time counts from there
  const within = (p, secs, what, heard = null) => {
    let t;
    const late = new Promise((_, rej) => {
      const look = () => {
        const left = (heard?.() || 0) + secs * 1000 - Date.now();
        if (left <= 0) return rej(new Error(`${what} did not finish in ${secs} s`));
        t = setTimeout(look, left);
      };
      t = setTimeout(look, secs * 1000);
    });
    return step(Promise.race([p, late]).finally(() => clearTimeout(t)));
  };
  // a session being made that nobody waits for any more (Stop, a timeout) is closed when it arrives (decision 607): each
  // one left a process of a few hundred MB in Linux until the restart
  const session = (client, p, secs, what) =>
    within(p, secs, what).catch((e) => {
      p.then((nid) => typeof nid === 'string' && client.closeSession?.(nid)).catch(() => {});
      throw e;
    });
  let watch = null;
  // 🩺 how long each step took (decision 251): kept in the Timing history when Timings is on
  const timing = { who, t0: performance.now(), marks: [], first: 0, others: [...state.runs.keys()].filter((id) => id !== conv.id && chatById(id)?.acp).length };
  const mark = (name) => timing.marks.push([name, performance.now()]);
  hooks.beginRun(conv, run);
  let folder = '';
  let sent = false; // the message reached Claude Code's session
  let entryKey = null; // this turn's bySession key, taken back when the turn ends
  let forked = false; // this turn forked the session; rolled back if the send failed
  let priorSid = null; // the session id the fork came from
  let startModel = null; // the session's model when this turn began (decision 536: a change after it is a fallback)
  let freshSid = null; // a session started for this turn (decision 473): let go again when the turn never reached it
  let freshClient = null;
  let fromEarly = false; // the session is the one opened while the message was typed, and it has not answered yet
  let folderNext = null; // the phone folder this message tells the session about (decision 480), kept once it is sent
  let toolsNow = []; // the app's tools as this turn hands them over (decision 743)
  let toolsUntold = null; // puts back what the session has of them, when the message did not reach it after all
  let forkSid = null; // the copy the fork made (decision 473): closed again when the turn rolls back to priorSid
  let forkClient = null;
  let setupFrom = null; // decision 556: the session copied with a new setup ({ sid, sig, nid, client }), rolled back if the send failed
  let reached = false; // the message reached the agent's session (any agent: `sent` is Claude Code's only)
  let turnNext = null; // what this session has of the roleplay context once this message is sent (decision 403)
  let compacting = false; // a /compact: what the session had of it is summarised away
  let asCommand = false; // a slash command it answers itself (/usage): no reply of the story or the persona
  let prefill = ''; // what this reply was asked to start with (decision 608)
  let cutShort = false; // it was stopped before its end
  let resets = 0; // compactions seen before this message (one during it: its record is not kept)
  let made = []; // decision 595: the pictures Antigravity or Codex made this turn, copied into the chat's files
  let again = ''; // decision 595: the last message answered anew in the same session – what the session is told first
  const liAt = say ? null : conv.messages.findLast((m) => m.role === 'user'); // the user message this reply answers, pinned before any step (edits mid-turn must not retarget it)
  try {
    if (!agent && !picked) throw new Error('This PC agent was removed in Settings');
    // Claude Code in Linux: started (again) when it is not running – after the app restarted the secret is gone
    if (picked || agent.phone) {
      stage(`starting ${who}…`);
      const wasUp = !!clients.get(conv.acp.agentId) && !clients.get(conv.acp.agentId).client.closed;
      await within(Promise.resolve(kind?.ensure(conv)), 180, `Starting ${who}`);
      mark(wasUp ? `${who} was running` : `${who} started (it was not running)`);
      agent = agents().find((a) => a.id === conv.acp.agentId) || agent;
      if (!agent) throw new Error('it did not start');
    }
    const cc = !!(picked || agent.phone);
    // a picker chat works in its own workspace (its files show in 📁); the card's chats in the card's folder
    folder = cc ? await within(chatFolder(conv), 60, "Finding this chat's folder in Linux") : '';
    mark("chat's folder found");
    const cwd = agent.phone ? folder || agent.cwd || '/root' : '.';
    const c = clientFor(agent);
    link = c.client;
    stage(cc ? `connecting to ${who}…` : 'connecting to the agent on your PC…');
    await within(c.ready, 90, cc ? `Connecting to ${who}` : 'Connecting to the PC agent');
    mark('connected');
    // it gets Chronicle's skills (Claude Code in ~/.claude/skills, the others in ~/.agents/skills: decision 643), its phone tools (the "chronicle" MCP server on the
    // bridge) and the user's own MCP servers (decision 166)
    let mcpServers = [];
    let meta = null;
    let toolNames = [];
    let defs = [];
    if (cc) {
      const skills = kind ? await within(Promise.resolve(hooks.ccSyncSkills?.(conv.acp.agentId)).catch(() => {}), 60, 'Copying the skills').catch((e) => (e === STOPPED ? Promise.reject(e) : null)) : null;
      if (spare && skills && skills !== spare.skills) spare.key = ''; // skills changed since it opened: it does not know them
      mark('skills copied');
      await step(renewExpiring(toolsOn(conv) ? state.settings.mcpServers : []));
      ({ toolNames, defs, mcpServers, meta } = ccSessionArgs(conv, agent));
      toolsNow = defs;
      if (folder) {
        stage("syncing this chat's files with Linux…");
        await within(Promise.resolve(hooks.ccSyncWorkspace?.(conv, 'a')).catch(() => {}), 180, "Syncing this chat's files"); // files the user added, into the folder
        mark("chat's files synced");
      }
    }
    // a pick-up of this chat's session started when it was shown: waited for, not done a second time beside it (254)
    const warming = prewarming.get(conv);
    if (warming) {
      stage('picking up the earlier session…');
      await within(warming.catch(() => {}), 250, 'Picking up the session').catch((e) => (e === STOPPED ? Promise.reject(e) : null));
    }
    // the chat's persona (Lia, a custom assistant…) goes with the session: Claude Code otherwise only answers as
    // itself. A persona or prompt changed since the session began: a new session, with the chat so far as context
    // (also when the folder, the tools or the MCP servers changed: Claude Code reads those when a session starts)
    if (!conv.acp.sessionId || !conv.acp.promptAt) conv.acp.promptAt = spare?.promptAt || Date.now(); // the clock and the dice of its prompt stand still here (decision 650)
    const persona = cc ? personaPrompt(conv, { tools: toolNames, cwd: folder }) : '';
    const metaOf = (from) => sessionMeta(conv, from, meta, persona);
    let sid = conv.acp.sessionId;
    // why a new session starts, when one does (decision 234): said in the reply and kept in the error log – it costs the
    // whole chat as context again, so "the chat changed" must not stand in for every reason
    let why = '';
    // an MCP server's sign-in was renewed since this session was handed it: opened again with the new one (decision 607)
    if (sid && c.client.sessions?.has(sid) && handed.has(sid) && handed.get(sid) !== signIns(mcpServers) && c.client.info?.agentCapabilities?.sessionCapabilities?.resume && !bgOf(conv.id).some(bgLive)) {
      c.client.sessions.delete(sid);
      await step(Promise.resolve(c.client.closeSession?.(sid)).catch(() => {}));
      mark("session closed to give it an MCP server's new sign-in");
    }
    if (sid && !c.client.sessions?.has(sid)) {
      // Claude Code was started again (Android stops the app's Linux after a while in the background), or the app was:
      // the session is still on disk – reopened by session/load, else session/resume
      stage('picking up the earlier session…');
      // (a long history still coming in is waited for: giving up on it costs the whole chat again, decision 721)
      const tryBack = (fn) => within(fn(), 120, 'Picking up the session', () => c.client.loadHeard?.(sid)).then((ok) => ({ ok }), (e) => (e === STOPPED ? Promise.reject(e) : { ok: false, err: String(e?.message || e) }));
      // session/load is paid only when the adapter said it can load: an adapter that cannot only answers after its
      // whole budget, for nothing. No capabilities reported (an older adapter): both are tried, as before.
      // session/resume first when it is offered: no history sent back (decision 404)
      const caps = c.client.info?.agentCapabilities;
      const [first, second] = reopenOrder(c.client, sid, cwd, { mcpServers, meta: sessionMeta(conv, sid, meta, persona, true) }, conv);
      const skipLoad = caps && caps.loadSession === false;
      const resumeFirst = !!caps?.sessionCapabilities?.resume;
      const a = skipLoad && !resumeFirst ? { ok: false } : await tryBack(first);
      const b = a.ok ? a : skipLoad && resumeFirst ? { ok: false } : await tryBack(second);
      mark(b.ok ? 'earlier session reopened' : 'earlier session could not be reopened');
      handed.delete(sid);
      if (!b.ok) {
        const err = a.err || b.err || '';
        why = `${idleClosed.has(sid) ? `This chat's session had been closed to save memory while you were away, and ${who} could not reopen it` : `${who} had been restarted (Android stops the app's Linux after a while in the background) and could not reopen this chat's session`}${err ? ` (${err.slice(0, 160)})` : c.client.info?.agentCapabilities?.loadSession || c.client.info?.agentCapabilities?.sessionCapabilities?.resume ? '' : ` – this ${who} cannot reopen sessions`}`;
        sid = null;
      }
    }
    // what Claude Code reads when a session starts. Chronicle's own MCP server only by its name: its address carries the
    // bridge's port and this run's handle, which are new after every restart – and a session reopened later is handed
    // the new address anyway (decision 235). Tools sorted: a different order is no change.
    const servers = mcpServers.map((x) => (x.name === SERVER ? x.name : x.name + '@' + (x.url || x.args?.join(' ') || ''))).sort().join(',');
    // decision 608: and the servers' tools you switched off – a session keeps the list it started with, so one switched
    // off (here or in Settings) went on being offered in a running chat
    const deny = [...(meta?.claudeCode?.options?.disallowedTools || [])].sort().join(',');
    const shapeOf = (srv) => (cc ? [cwd, [...toolNames].sort().join(','), srv] : []);
    // 'v2:' marks this form (folder | tools | servers, each on its own): an earlier one-piece form is told apart by it
    const sigWith = (srv, f = sigOf, v = 'v3:') => f(withoutOff(persona)) + (cc ? `#${v}` + shapeOf(srv).map(f).join('|') : '');
    const oldWith = (srv) => sigWith(srv, oldSigOf, 'v2:');
    const all = servers + (deny ? '!' + deny : '');
    const sig = sigWith(all);
    if (sid && conv.acp.promptSig === oldWith(all)) conv.acp.promptSig = sig; // the form before 650 of the same setup
    // a session from before 608 is taken as it is: updating the app should not cost a copy
    if (sid && cc && deny && !conv.acp.denyIn && [sigWith(servers), oldWith(servers)].includes(conv.acp.promptSig)) conv.acp.promptSig = sig;
    if (cc) conv.acp.denyIn = true;
    // a chat saved by an earlier version (its setup in one piece): taken as it is when the persona is the same – updating
    // the app should not cost a new session
    const old = String(conv.acp.promptSig || '').split('#');
    if (sid && cc && old[1] && !/^v\d:/.test(old[1]) && [sig.split('#')[0], oldSigOfPersona(persona)].includes(old[0])) conv.acp.promptSig = sig;
    // a session started before decision 480 (its prompt named the linked folder, as it is now): the same persona – it
    // goes on, and knows the folder from that prompt
    if (sid && cc && toolNames.includes('phone_folder') && conv.acp.promptSig !== sig && old[0] === oldSigOfPersona(personaPrompt(conv, { tools: toolNames, cwd: folder, oldFolderLine: true })) && old[1] === oldWith(all).split('#')[1]) {
      conv.acp.promptSig = sig;
      conv.acp.folderSaid = conv.phoneFolder?.name || '';
    }
    if (sid && (conv.acp.promptSig || '') !== sig) {
      const was = String(conv.acp.promptSig || '').split('#');
      const now = (was[1]?.startsWith('v2:') ? oldWith(all) : sig).split('#'); // what changed is told in the form it was saved in
      const [wf, wt, wm] = String(was[1] || '').replace(/^v\d:/, '').split('|');
      const [nf, nt, nm] = String(now[1] || '').replace(/^v\d:/, '').split('|');
      const parts = [wf !== nf && 'folder', wt !== nt && 'tools', wm !== nm && 'MCP servers'].filter(Boolean);
      why = was[0] !== now[0] ? "this chat's persona or its prompt changed" : `this chat's ${parts.join(' and ') || 'setup'} changed`;
      // decision 556: the session is copied whole with the new prompt, tools and MCP servers (Claude Code reads them when
      // a session starts, and a copy starts with what it is handed) – the conversation goes on with its real turns,
      // instead of a new session with the chat pasted in as text. Not for a new folder: Claude Code keeps a session's
      // record by its folder. Not for an agent that takes no prompt on a new session, when the persona changed.
      if (cc && c.client.canFork && wf === nf && (c.client.takesSystemPrompt || was[0] === now[0])) {
        stage(`${why} – copying the session with the new setup…`);
        try {
          const nid = await session(c.client, c.client.forkSession(sid, null, cwd, { systemPrompt: persona, mcpServers, meta: metaOf(sid) }), 120, 'Copying the session');
          keepSys(conv, sid, nid);
          c.client.closeSession?.(sid).catch?.(() => {});
          endSessionTasks(sid); // decision 508: its background tasks went with it
          setupFrom = { sid, sig: conv.acp.promptSig || '', nid, client: c.client };
          // the roleplay context the session already has is in the copy too (decision 403)
          if (conv.acp.turnSent?.sid === sid) conv.acp.turnSent = { ...conv.acp.turnSent, sid: nid };
          sid = nid;
          conv.acp.sessionId = nid;
          conv.acp.promptSig = sig;
          mark(`session copied with the new setup (${why})`);
          msg.acpParts.push({ t: 'text', app: true, s: `_(${why[0].toUpperCase() + why.slice(1)}: the session was copied with the new setup – it keeps the conversation.)_\n\n` });
          why = '';
        } catch (e) {
          if (e === STOPPED) throw e;
          mark(`copying the session failed (${String(e?.message || e).slice(0, 80)})`);
        }
      }
      if (!setupFrom) {
        c.client.closeSession?.(sid).catch?.(() => {});
        endSessionTasks(sid); // decision 508: its background tasks went with it
        sid = null;
      }
    }
    // the chat changed since the session last saw it (a message edited and resent, a reply retried or edited, a
    // swipe, messages deleted): Claude Code would answer from a conversation the chat no longer has – a new session,
    // with the chat as it is now as context
    // a carry-on answers the whole chat so far (the session has all of it): nothing of it is "changed"
    // (Continue adds to the last reply, which the session has too: the whole chat is "before")
    const li = say ? conv.messages.length - (ext ? 0 : 1) : conv.messages.findLastIndex((m) => m.role === 'user');
    // (a fingerprint saved before greetings counted – decision 281 – still matches the same chat: no new session for that)
    const before = conv.messages.slice(0, Math.max(0, li));
    // the chat as the session has it, or is given it: noted here, not once the message is taken – one hidden while it was
    // on its way stayed with the agent, and nothing noticed (decision 721). A message of yours that never reached it goes along
    // (decision 731: a slash command the agent answers itself goes alone – with a !command's output or a stopped message in front of
    // it it was a plain message, and /compact compacted nothing. What waits to be told stays for the message after it)
    let alone = !say && ownCommand(conv, conv.messages[li]?.content);
    const asTold = (list) => historySig(list.map((m) => (m.role === 'user' && m.acpUnsent && !m.hidden && (!alone || m === conv.messages[li]) ? { ...m, acpUnsent: false } : m)));
    const noteTold = () => {
      toldBefore = asTold(before);
      told = asTold(conv.messages.slice(0, conv.messages.indexOf(msg)));
    };
    noteTold();
    if (sid && cc && conv.acp.seen && conv.acp.seen !== historySig(before) && conv.acp.seen !== historySig(before, { greetings: false })) {
      // only this last message's turn changed (its reply asked again or swiped, the message edited): the session is
      // copied up to just before that message and goes on from there – the whole story as real turns, not a cut-down
      // copy of the chat as text (decision 253)
      // (messages that never reached it are not in the session: the way back is looked for before them, too – decision 650)
      const unsent = [];
      for (let i = li - 1; i >= 0 && (conv.messages[i].acpUnsent || conv.messages[i].acpAside); i--) if (conv.messages[i].role === 'user' && conv.messages[i].acpUnsent) unsent.push(conv.messages[i]);
      const here = historySig(before);
      const here0 = historySig(before, { greetings: false });
      const u = [conv.messages[li], ...unsent].find((m) => m?.acpCursor && !String(m.acpCursor).startsWith('after:') && (m.acpSigBefore === here || m.acpSigBefore === here0)) || conv.messages[li];
      // (an end-of-turn cursor an earlier version kept as this message's is not before it: decision 534)
      if (u?.acpCursor && !String(u.acpCursor).startsWith('after:') && (u.acpSigBefore === historySig(conv.messages.slice(0, li)) || u.acpSigBefore === historySig(conv.messages.slice(0, li), { greetings: false })) && c.client.canFork) {
        stage('going back to before your last message…');
        try {
          priorSid = sid; // the session the fork replaces, rolled back to if the send fails
          // forked from the session the cursor belongs to – after an earlier fork that is the original one, which is closed
          // but whose stored history the adapter forks from (decision 255)
          const nid = await session(c.client, c.client.forkSession(u.acpCursorSid || sid, u.acpCursor, cwd, { systemPrompt: persona, mcpServers, meta: metaOf(u.acpCursorSid || sid) }), 120, 'Going back in the session');
          keepSys(conv, u.acpCursorSid || sid, nid);
          c.client.closeSession?.(sid).catch?.(() => {});
          endSessionTasks(sid); // decision 508: its background tasks went with it
          sid = nid;
          conv.acp.sessionId = nid;
          forked = true;
          forkSid = nid;
          forkClient = c.client;
          mark('session copied to before your last message');
        } catch (e) {
          if (e === STOPPED) throw e;
          mark(`going back failed (${String(e?.message || e).slice(0, 80)})`);
        }
      }
      const p = before.findLast((m) => !m.acpUnsent && !m.acpAside);
      // decision 534: this message has no cursor before it (the first turn in a copied or reopened session gets none),
      // but the reply right before it kept where its own turn ended – the same point: the session is copied up to there
      const sameAsBefore = (sg) => sg === historySig(before) || sg === historySig(before, { greetings: false });
      if (!forked && p?.role === 'assistant' && p.acpEnd?.cursor && sameAsBefore(p.acpEnd.sig) && c.client.canFork) {
        stage('going back to before your last message…');
        try {
          priorSid = sid;
          const nid = await session(c.client, c.client.forkSession(p.acpEnd.sid, p.acpEnd.cursor, cwd, { systemPrompt: persona, mcpServers, meta: metaOf(p.acpEnd.sid) }), 120, 'Going back in the session');
          keepSys(conv, p.acpEnd.sid, nid);
          c.client.closeSession?.(sid).catch?.(() => {});
          endSessionTasks(sid);
          sid = nid;
          conv.acp.sessionId = nid;
          forked = true;
          forkSid = nid;
          forkClient = c.client;
          mark('session copied to the end of the reply before your last message');
        } catch (e) {
          if (e === STOPPED) throw e;
          mark(`going back failed (${String(e?.message || e).slice(0, 80)})`);
        }
      }
      // the reply before this message is a version swiped back to (a retry made another, in a copied session): the
      // session that version ended in has the chat exactly as it is – copied whole, and the story goes on from there
      // (decision 389)
      // (and only when that session ended there: turns deleted since would still be in it)
      if (!forked && p?.role === 'assistant' && p.acpEnd?.sid && p.acpEnd.sig === historySig(before) && conv.acp.ends?.[p.acpEnd.sid] === p.acpEnd.sig && c.client.canFork) {
        stage('going back to this version of the reply…');
        try {
          priorSid = sid;
          const nid = await session(c.client, c.client.forkSession(p.acpEnd.sid, null, cwd, { systemPrompt: persona, mcpServers, meta: metaOf(p.acpEnd.sid) }), 120, 'Going back in the session');
          keepSys(conv, p.acpEnd.sid, nid);
          c.client.closeSession?.(sid).catch?.(() => {});
          endSessionTasks(sid); // decision 508: its background tasks went with it
          sid = nid;
          conv.acp.sessionId = nid;
          forked = true;
          forkSid = nid;
          forkClient = c.client;
          mark('session copied as it was after this version of the reply');
        } catch (e) {
          if (e === STOPPED) throw e;
          mark(`going back failed (${String(e?.message || e).slice(0, 80)})`);
        }
      }
      // decision 595: Antigravity names no point to go back to. When only the last message's turn changed (its reply asked
      // again, the message edited), the session goes on and is told to answer that message anew – before, a new session
      // got the whole chat again as text, for one more reply
      const t = conv.acp.turnOf;
      if (!forked && kind === PHONE[AGY_ID] && !say && t?.sid === sid && sameAsBefore(t.sig)) {
        again = `[From the Chronicle app, not the user: ${t.said === textSig(u?.content) ? 'the user asked for another answer to this same message' : 'the user changed their last message to this one'}. Your answer to it so far was taken out of the chat: act as if it was never written, do not mention it, and answer the message anew.]\n\n`;
        mark('answering the last message again in the same session');
      }
      if (!forked && !again) {
        c.client.closeSession?.(sid).catch?.(() => {});
        endSessionTasks(sid); // decision 508: its background tasks went with it
        sid = null;
        why = `the chat changed since ${who} last saw it (an edit, a retry, a swipe or a deleted message)`;
      }
    }
    let fresh = false;
    let renew = (e) => Promise.reject(e);
    if (!sid) {
      stage(why ? `${why} – starting a new session with the chat so far…` : 'starting a session…');
      // decision 598: your switch – the persona in Antigravity's system prompt, when it offers that
      const inSys = kind === PHONE[AGY_ID] && !!persona && pref('agySysPersona') === true && c.client.takesAppend;
      const openNew = () => c.client.newSession(cwd, { systemPrompt: persona, mcpServers, meta: inSys ? appendMeta(meta, persona) : meta });
      let opening = null;
      if (spare && EarlySession.fits(spare, c.client, await step(setupKey(conv, { cwd, persona, toolNames, mcpServers, meta, folder })))) {
        fromEarly = true;
        opening = spare.opening.catch(() => {
          fromEarly = false;
          return run.stopped ? Promise.reject(STOPPED) : openNew(); // it did not open: as without it
        });
        spare = null; // from here on this turn's own, closed as any new session of it is
      } else if (spare) {
        early.drop(spare);
        spare = null;
      }
      sid = await session(c.client, opening || openNew(), 180, `Starting ${cc ? `a session with ${who}` : 'a session'}`);
      mark(why ? `new session started (${why.split(' (')[0].slice(0, 80)})` : fromEarly ? 'new session started (opened while you typed)' : 'new session started');
      // the early one died before it had a message (Android was short of memory): nothing is lost with it, another one is
      // opened – there is no record of it on disk to go back to
      renew = async (e) => {
        if (!fromEarly || run.stopped || !sessionLost(e)) throw e;
        fromEarly = false;
        const was = sid;
        c.client.sessions?.delete(was);
        sid = await session(c.client, openNew(), 180, `Starting a session with ${who}`);
        mark('the session opened while you typed had ended: another one started');
        conv.acp.sessionId = freshSid = sid;
        handed.set(sid, signIns(mcpServers));
        if (turnNext?.sid === was) turnNext.sid = sid;
        const at = bySession.get(was);
        if (at) {
          bySession.delete(was);
          bySession.set((entryKey = sid), at);
        }
      };
      if (inSys) keepSys(conv, null, sid);
      conv.acp.promptSig = sig;
      delete conv.acp.toolMarks;
      delete conv.acp.toolsTold;
      delete conv.acp.toolsUsed;
      delete conv.acp.folderSaid; // a new session has not been told which folder is linked (decision 480)
      fresh = true;
      freshSid = sid;
      freshClient = c.client;
      if (why && li > 0) {
        msg.acpParts.push({ t: 'text', app: true, s: `_(A new ${cc ? who : 'agent'} session: ${why}. It was given the chat so far as context.)_\n\n` });
        logError(cc ? logKind(agent.id) : 'reply', `New session for "${logTitle(conv)}": ${why}`, { conv: conv.id, title: logTitle(conv, '') });
      } else if (conv.acp.sessionId && !picked && !agent.phone) msg.acpParts.push({ t: 'text', app: true, s: `_(A new session on the PC – it does not remember the earlier turns.)_\n\n` });
      conv.acp.sessionId = sid;
    }
    if (picked) {
      // the model picked for this chat, then the 🧠 effort for it (when that model has effort levels)
      // decision 596: back on the agent's own pick, the model the session started with is set again (it went on with the
      // one picked before, under the other name)
      if (fresh && phoneAgent(agent.id)) {
        conv.acp.ownModel = readConfig(c.client.configs.get(sid)).model;
        delete conv.acp.ownEffort;
      }
      // decision 736: Claude Code runs models it does not list (with telemetry off it lists fewer): asked for by name, once per session
      const byName = () => ({ byName: agent.id === AGENT_ID && !(conv.acp.noModel?.sid === sid && conv.acp.noModel.model === conv.acp.model) });
      const setModel = () => step(c.client.setConfigOption(sid, ...ms)).catch((e) => {
        // it says there is no such model: said below, with the one that answers. Anything else (a limit, no connection) is an error
        if (e?.code !== -32602 || readConfig(c.client.configs.get(sid)).models.some((o) => o.value === ms[1])) throw e;
        hooks.ccModelRefused?.(ms[1]);
      });
      let ms = modelStep(c.client.configs.get(sid), conv.acp.model || (phoneAgent(agent.id) ? conv.acp.ownModel : ''), byName());
      if (ms)
        await setModel().catch(async (e) => {
          await renew(e);
          ms = modelStep(c.client.configs.get(sid), conv.acp.model, byName());
          if (ms) await setModel();
        });
      // the roleplay preset's own effort first, as on any other model (decision 608)
      const want = hooks.agentEffort?.(conv)?.effort || state.settings.effort?.[`${kind.key}${conv.acp.model || 'default'}`];
      let eff = effortStep(c.client.configs.get(sid), want);
      // decision 595: an agent with no "default" among its levels (Antigravity): the level it had before yours is put
      // back when you choose Default again
      const now = readConfig(c.client.configs.get(sid));
      const own = conv.acp.ownEffort;
      if (now.effort && !now.effort.hasDefault) {
        if (eff && !(own?.model === now.model)) conv.acp.ownEffort = { model: now.model, level: now.effort.current };
        else if (!want && own?.model === now.model) eff = effortStep(c.client.configs.get(sid), own.level);
      }
      if (eff) await step(c.client.setConfigOption(sid, ...eff).catch(() => {}));
      if (c.client.configs.get(sid)) kind.seen(c.client.configs.get(sid), { own: !conv.acp.model });
      if (ms || eff) mark('model and effort set');
      // decision 536: the last reply fell back to another model; your pick is set again for this one – and it says so
      if (ms && conv.acp.fellBack) msg.backFrom = conv.acp.fellBack.to;
      delete conv.acp.fellBack;
      const cfgNow = readConfig(c.client.configs.get(sid));
      startModel = cfgNow.model;
      // the picked model is not offered any more: another one answers, so the reply says that one's name (decision 607)
      const asked = conv.acp.model;
      if (asked && asked !== 'default' && cfgNow.models.length && !cfgNow.models.some((o) => o.value === asked) && !runsModel(c.client.configs.get(sid), asked, kind.modelName(asked))) {
        conv.acp.noModel = { sid, model: asked };
        const name = cfgNow.models.find((o) => o.value === cfgNow.model)?.name || cfgNow.model || 'its default model';
        if (conv.acp.notOffered !== asked) msg.acpParts.push({ t: 'text', app: true, s: `_(${kind.modelName(asked)} is not offered by ${who} now – ${name} answers. Pick another one in the model list.)_\n\n` });
        conv.acp.notOffered = asked;
        msg.model = labelled(conv, name);
      } else {
        delete conv.acp.notOffered;
        delete conv.acp.noModel; // it runs again: asked for by name again when it is needed
      }
    }
    if (!handed.has(sid)) handed.set(sid, signIns(mcpServers));
    (c.client.sessions ||= new Set()).add(sid);
    // a chat started from the Claude Code card records cursors too (decision 508: only one that picked a Claude Code model
    // did, so Retry or an edit there always started a new session with the chat as text)
    bySession.set(sid, { conv, msg, phone: !!agent.phone, folder, timing, user: cc && !say ? conv.messages[li] : null, startModel });
    entryKey = sid;
    onStop = () => {
      c.client.cancel(sid);
      for (const ac of mcpRuns.get(conv.id) || []) ac.abort(); // a Chronicle tool it is running stops too
      dropQuestions(conv.id);
    };
    if (run.stopped) throw STOPPED;
    const last = say ? null : conv.messages[li];
    // a chat that comes to Claude Code with messages already in it: the new session gets them as context
    // a roleplay: what this reply needs now (world info the last messages trigger, author's note…) goes with the message
    // Claude Code's (or Codex's) own slash command (/compact, /context…) goes as it was typed: a time line or roleplay context in front
    // of it made it a plain message, which Claude Code answered instead of running the command (decision 403)
    const typed = String(say || last?.content || '').trim();
    const word = say ? '' : hooks.agentCommand(conv, typed);
    const command = !!word;
    compacting = command && word === 'compact';
    asCommand = command && OWN_COMMANDS.includes(word);
    // a roleplay: the parts of it the session already has unchanged are not sent again (decision 403)
    if (cc && !command) await step(Promise.resolve(hooks.readyLore?.(conv)));
    // decision 608: a new session that cannot be given all of the chat needs its story memory
    if (fresh && conv.acp) {
      if (earlierIsCut(before)) {
        conv.acp.cut = true;
        const told = msg.acpParts.findLast((p) => p.app && p.s.startsWith('_(A new '));
        if (told) told.cut = true; // the notice says that the start of the chat is missing (decision 694)
      } else delete conv.acp.cut;
    }
    if (cc && !command) hooks.readyAgentMemory?.(conv, as);
    const full = cc && !command ? hooks.rpTurnContext?.(conv, { as, extend: !!ext, goOn: !!ext || (!!say && !as), first: conv.acp.turnSent?.sid !== sid || (!!as && !conv.acp.turnSent.met?.[as.id]) }) : null;
    prefill = full?.prefill || '';
    const trimmed = full?.pieces ? trimTurn(full, conv.acp.turnSent, sid, repeatEvery(pref('ccRpRepeat'))) : null;
    turnNext = trimmed?.next || null;
    if (as && turnNext) turnNext.met = { ...(conv.acp.turnSent?.sid === sid ? conv.acp.turnSent.met : {}), [as.id]: 1 }; // who spoke in it: each gets their best memories at their first turn
    resets = conv.acp.turnResets || 0;
    const turn = trimmed ? { ...trimmed, rp: full.rp, last: full.last } : full;
    // messages of the user whose reply never reached Claude Code (stopped, or a step timed out before sending): they go
    // with this one, instead of counting as "the chat changed" and costing a new session (decision 252)
    // decision 497: files attached to a message go with it, as they do to any other model – they were left out, so
    // Claude Code never heard of them (a big one in the chat's folder is named with where it is; a text file is read in);
    // the Python workspace's /workspace/ is the agent's own folder here
    // decision 508: the pictures a message carried are named with it (they are saved in the chat's folder) – only the last
    // message's were, so an earlier one's, or one that never reached Claude Code, were never mentioned
    const pics = (m) => (folder && m?.imagePaths?.length ? `[Pictures attached to this message, saved in this folder: ${m.imagePaths.join(', ')} – open them ${kind === PHONE[AGENT_ID] ? 'with your Read tool ' : ''}to see them]` : '');
    const withFiles = (m) => {
      const blocks = (m?.files || []).map((f) => fileToPrompt(f, !!folder)).map((b) => (folder ? b.split('/workspace/').join(`${folder.replace(/\/+$/, '')}/`) : b));
      return [...blocks, String(m?.content || ''), pics(m)].filter((x) => x.trim()).join('\n\n');
    };
    const missed = fresh || alone ? [] : conv.messages.slice(0, Math.max(0, li)).filter((m) => m.acpUnsent && !m.hidden && m.role === 'user' && !ownCommand(conv, m.content) && (String(m.content || '').trim() || m.files?.length || m.imagePaths?.length));
    // going back to before this message: what went along with it then goes along again (decision 607)
    const along = forked && last?.acpWith ? last.acpWith : '';
    if (forked && last && last.acpFolderWas !== undefined) conv.acp.folderSaid = last.acpFolderWas;
    const missedText = along + (missed.length ? `[Earlier message${missed.length > 1 ? 's' : ''} of mine that did not reach you – the reply was stopped before it was sent:\n${missed.map((m) => withFiles(m).trim()).join('\n\n')}]\n\n` : '');
    // what the app's /review found since the last message: told with this one. It made the session start anew, with the
    // whole chat sent again (decision 617)
    const asides = fresh || alone ? [] : conv.messages.slice(0, Math.max(0, li)).filter((m) => m.acpAside === true && !m.hidden && m.role === 'assistant' && m.content?.trim());
    const asideText = asides
      .map((m) => {
        const body = m.content.trim().slice(0, 8000);
        const cmd = conv.messages[conv.messages.indexOf(m) - 1];
        if (m.shellOut) return `[From the Chronicle app: the user ran a command themselves meanwhile: ${(!cmd?.hidden && cmd?.content?.replace(/^!/, '')) || ''}\n${body}]\n\n`;
        if (m.shownImages?.length) return `[From the Chronicle app: the user put a picture they made into the chat meanwhile: ${body}${m.shownImages.flatMap((d) => (d.shown || []).map((x) => x.path)).filter(Boolean).map((p) => ` – ${p}`).join('')}]\n\n`;
        return `[From the Chronicle app: the user had it review the code meanwhile. What it found:\n${body}]\n\n`;
      })
      .join('');
    const note = guidance.trim() ? `\n\n[For this reply only – follow it, never mention it: ${guidance.trim()}]` : '';
    // the phone folder linked, changed or let go since the session was last told (decision 480): said with this message,
    // not in the session's prompt – a new prompt cost a new session with the whole chat sent again
    const folderNow = conv.phoneFolder?.name || '';
    const folderNote = cc && !command && toolNames.includes('phone_folder') && folderNow !== (conv.acp.folderSaid || '') ? (folderNow ? `[From the Chronicle app, not the user: the phone folder "${folderNow}" is now linked to this chat.]\n\n` : '[From the Chronicle app, not the user: no phone folder is linked to this chat now.]\n\n') : '';
    if (cc && !command && toolNames.includes('phone_folder')) folderNext = folderNow;
    // a tool it has that is another one now, after an update of the app (decision 743); a /compact makes it load them anew.
    // Not for Antigravity: whether it keeps the old ones is not known
    const had = forked ? toolsBefore(conv.acp, new Set(before.map((m) => m.at))) : { marks: conv.acp.toolMarks, told: conv.acp.toolsTold || [] };
    const tools = !cc || conv.acp.agentId === AGY_ID || command || !toolNames.length ? null : toolNews(had.marks, defs, conv.acp.toolsUsed);
    // Claude Code is told today's date, not the time: each message says when it was sent, in the user's time (decision 289)
    // – not in a roleplay: the story keeps its own time, and the real one only pulled it out (decision 552)
    const clock = cc && !command && !convIsRp(conv) ? sentLine() + '\n' : '';
    const said = command && !missedText && !asideText ? typed : clock + withTurn(turn, again + folderNote + (tools?.note || '') + asideText + missedText + (say || (command ? last?.content || '' : withFiles(last))) + note);
    const names = hooks.rpCharName?.(conv) ? { userName: userName(conv), charName: hooks.rpCharName(conv), ...(as ? { nameOf: (m) => saidBy(conv, m) } : {}) } : {};
    if (fresh) {
      alone = false; // it gets the chat as it is now
      noteTold();
    }
    let text = (picked || agent.phone) && fresh ? withEarlierTurns(conv.messages.slice(0, Math.max(0, li)).map((m) => (m.acpParts?.length ? { ...m, content: agentReplyText(m.acpParts) } : m.role === 'user' && (m.files?.length || (folder && m.imagePaths?.length)) ? { ...m, content: withFiles(m) } : m)), said, undefined, names) : said;
    // an agent that takes no system prompt: the persona at the top of the session's first message instead
    const hasPersona = c.client.takesSystemPrompt || sysHas(conv, sid);
    if (fresh && persona && !hasPersona) text = `[How to act in this chat]\n${persona}\n\n${text}`;
    hooks.noteAgentSent?.(conv, {
      label: msg.model,
      messages: [...(fresh && persona && hasPersona ? [{ role: 'system', content: persona }] : []), { role: 'user', content: text }],
      note: fresh ? `A new ${cc ? who : 'agent'} session, started with what is shown here.` : `Sent into the ${cc ? who : 'agent'} session already running: it has the prompt it started with, and the turns since.`,
    });
    // this message gets the cursor the session announces for it now (an older one was of another session or turn)
    // the cursor this message already has (from an earlier turn of it) is kept until this turn announces a new one // they reach it now (with this message, or in the chat so far)
    mark(fresh && li > 1 ? `message sent (with the ${li} earlier messages)` : 'message sent');
    // sent: the reply is Claude Code's now. Long quiet stretches can be real work, so no time limit – but it is said
    stage(fresh && li > 1 ? `sent, with the ${li} earlier messages as context – waiting for ${who}…` : `waiting for ${who}…`);
    let seen = -1;
    let quietSince = Date.now();
    watch = setInterval(() => {
      const now = msg.acpParts.length + (msg.content || '').length;
      if (now !== seen) {
        const plan = bySession.get(entryKey)?.plan || ''; // its to-do list stays (decision 721: gone within 15 s)
        if (seen >= 0 && msg.note && msg.note !== plan) stage(plan);
        seen = now;
        quietSince = Date.now();
        return;
      }
      const mins = Math.floor((Date.now() - quietSince) / 60000);
      if (mins >= 2) stage(`no word from ${who} for ${mins} min – it may still be working. ⏹ Stop ends this turn; then send again (a new session starts if needed).`);
    }, 15000);
    // after Stop: the agent's own end of the turn, or this chat moves on after a few seconds without it
    // sent once the bridge has taken the message (decision 254): an error later in the turn does not make it "never
    // reached Claude Code" – the session has it, and sending it again would say it twice
    const onSent = () => {
      sent = cc;
      reached = true;
      for (const m of alone ? [] : conv.messages.slice(0, Math.max(0, li))) if (m.acpAside) m.acpAside = m.hidden ? m.acpAside : 'told'; // (hidden: not told, decision 721)
        else if (m.role === 'user' && !m.hidden) delete m.acpUnsent; // they reach it now
      if (last?.role === 'user') {
        delete last.acpWith;
        delete last.acpFolderWas;
        if (missedText && !fresh) last.acpWith = missedText;
        if (folderNote) last.acpFolderWas = conv.acp.folderSaid || '';
      }
      const [m, t] = [conv.acp.toolMarks, conv.acp.toolsTold];
      toolsUntold ||= () => conv.acp && Object.assign(conv.acp, { toolMarks: m, toolsTold: t });
      setTools(conv, { ...had, ...(tools && { marks: tools.marks }) }, msg, tools?.note && tools.was);
      if (last?.role === 'user') last.acpSigBefore = toldBefore; // the chat before it, as the session has it
      // the session's last turn is this message's (decision 595); a carry-on is no message of its own
      if (last?.role === 'user') conv.acp.turnOf = { sid, sig: last.acpSigBefore, said: textSig(last.content) };
      else delete conv.acp.turnOf;
      // decision 650: kept from this moment on – the app closed during the reply, and the next message sent the whole chat again
      if (cc) {
        delete conv.acp.ends?.[sid]; // it goes on from there now: closed in this reply, Retry copied it whole, with the old answer in it (decision 731)
        delete msg.acpUnsent;
        if (last?.role === 'user') delete last.acpUnsent;
        conv.acp.open = { sid, sig: told, at: msg.at, edited: !!msg.edited };
        persist(conv);
      }
    };
    if (run.stopped) throw STOPPED; // Stop while the message was put together: nothing is sent (decision 607)
    const ask = () => {
      const p = c.client.prompt(sid, text, { onSent });
      return Promise.race([p, stopped.then(() => new Promise((res) => setTimeout(() => {
        const at = sid;
        stuck.add(at);
        const over = () => (stuck.delete(at), lastEnd.set(at, Date.now()));
        p.then(over, over);
        res({ stopReason: 'cancelled', silent: true });
      }, STOP_WAIT)))]);
    };
    const r = await ask().catch(async (e) => {
      if (!cc || !sessionLost(e)) throw e;
      // decision 650: this chat's Claude Code died (Android was short of memory) while the bridge lives. Its session is
      // on disk: opened again, and the message goes – every message failed with "Session not found" until a restart
      c.client.sessions?.delete(sid);
      if (run.stopped || msg.acpParts.some((x) => !x.app)) throw e; // it had begun: the next message opens it
      let ok = fromEarly && !(await renew(e));
      stage(ok ? `connecting to ${who}…` : 'picking up the earlier session…');
      const back = ok ? [] : reopenOrder(c.client, sid, cwd, { mcpServers, meta: sessionMeta(conv, sid, meta, persona, true) }, conv);
      for (const fn of back) ok ||= await within(fn(), 120, 'Picking up the session', () => c.client.loadHeard?.(sid)).catch((x) => (x === STOPPED ? Promise.reject(x) : false));
      if (!ok) {
        sent = false; // it has not got this one: the next message takes it along, in a new session
        throw e;
      }
      c.client.sessions.add(sid);
      const again2 = modelStep(c.client.configs.get(sid), conv.acp.model || (phoneAgent(agent.id) ? conv.acp.ownModel : ''), { byName: agent.id === AGENT_ID && conv.acp.noModel?.model !== conv.acp.model });
      if (picked && again2) await step(c.client.setConfigOption(sid, ...again2));
      const eff = picked && effortStep(c.client.configs.get(sid), hooks.agentEffort?.(conv)?.effort || state.settings.effort?.[`${kind.key}${conv.acp.model || 'default'}`]);
      if (eff) await step(c.client.setConfigOption(sid, ...eff).catch(() => {}));
      stage(`waiting for ${who}…`);
      return ask();
    });
    cutShort = r?.stopReason === 'cancelled';
    if (r?.silent) delete conv.acp?.turnOf; // it never said it stopped: a stuck session is not asked again, a new one is started
    if (r?.stopReason && r.stopReason !== 'end_turn') msg.acpParts.push({ t: 'text', app: true, s: `\n\n_(stopped: ${r.stopReason})_` });
  } catch (e) {
    if (e === STOPPED) {
      if (!msg.acpParts.length) msg.acpParts.push({ t: 'text', app: true, s: '_(stopped before it was sent)_' });
    } else if (ext) toast(`Continue failed: ${kind ? kind.says(e) : e.message}`, 5000); // the reply itself stays as it was
    else {
      msg.error = kind ? kind.says(e) : `The agent on your PC: ${e.message}`;
      failed = e;
    }
    if (msg.error) logError(picked || agent?.phone ? logKind(agent?.id) : 'reply', msg.error, { conv: conv.id, title: logTitle(conv, ''), model: msg.model });
  } finally {
    // also of a turn you stopped or that failed (decision 596); a Linux that does not answer holds the end up only so long
    if (folder && phoneAgent(agent?.id)) made = await Promise.race([bringPictures(conv, msg, folder).catch(() => []), new Promise((res) => setTimeout(() => res([]), 8000))]);
    clearInterval(watch);
    if (spare) early.drop(spare); // the turn ended before it came to a session
    dropQuestions(conv.id); // a question of this turn is not left for the next one (decision 508)
    const pend = composing.get(msg);
    if (pend) { clearTimeout(pend); composing.delete(msg); } // the turn's own final compose replaces the pending one
    const endCursor = bySession.get(entryKey)?.endCursor; // where the turn ended in its session (decision 534)
    bySession.delete(entryKey); // the turn is over: a late chunk lands nowhere, not unseen in a finished reply
    lastEnd.set(entryKey, Date.now());
    touch(entryKey);
    // decision 608: a roleplay's clean-ups and a mod's editReply, as on any other model – before the chat's fingerprint is
    // kept below, or the next message would find "the chat changed" and start a new session
    if (sent && !asCommand) {
      const partial = run.stopped || cutShort || !!msg.error;
      hooks.cleanAgentReply?.(conv, msg, { stopped: partial, prefill });
      if (!partial && !quiet && !ext) await Promise.resolve(hooks.modEditAgent?.(conv, msg)).catch(() => false);
    }
    endOpenParts(msg.acpParts, { over: true }); // stopped or failed in a step: it said "running…" for good (decision 721)
    if (sent && failed && conv.acp && !endCursor && (link?.closed || sessionLost(failed))) conv.acp.lostIn = msg.at;
    msg.content = compose(msg);
    msg.streaming = false;
    delete msg.note;
    // a Claude Code reply that never reached it: it and the message it answered are not part of what the session saw
    if (!sent && !ext && (picked || agent?.phone)) {
      msg.acpUnsent = true;
      if (liAt?.role === 'user') liAt.acpUnsent = true;
    }
    // decision 473: conv.acp may be gone by now (another model picked while it ran): an error here left the chat "writing"
    if (!sent && forked && conv.acp) conv.acp.sessionId = priorSid; // the fork never got the message: next turn resumes from the session it forked from
    if (!sent && forkSid && forkSid !== priorSid) forkClient?.closeSession?.(forkSid)?.catch?.(() => {}); // and the copy is not left open
    // decision 556: a copy made for a new setup that never got the message: back to the session it was copied from, which
    // still has the old setup – the next turn copies it again
    if (!sent && setupFrom && conv.acp?.sessionId === setupFrom.nid) {
      conv.acp.sessionId = setupFrom.sid;
      conv.acp.promptSig = setupFrom.sig;
      setupFrom.client?.closeSession?.(setupFrom.nid)?.catch?.(() => {});
    }
    // decision 473: a new session that never got its first message (Stop, an error before the send) is not kept: the
    // next turn took it as one that had the chat so far and sent only the last message – the story was gone
    if (!reached && freshSid) {
      freshClient?.closeSession?.(freshSid)?.catch?.(() => {});
      if (conv.acp?.sessionId === freshSid) delete conv.acp.sessionId;
    }
    delete conv.acp?.open;
    if (sent && conv.acp) conv.acp.seen = seenAfter(conv, msg, told); // the chat as this session knows it
    if (sent && conv.acp && folderNext != null) conv.acp.folderSaid = folderNext;
    if (!sent) toolsUntold?.();
    // compacted: it loads the tools anew, as they are now (decision 743)
    if (sent && compacting && conv.acp?.toolMarks && !run.stopped && !cutShort && !msg.error) {
      const now = toolMarks(toolsNow);
      setTools(conv, { marks: { ...conv.acp.toolMarks, ...now }, told: conv.acp.toolsTold || [] }, msg, Object.fromEntries(Object.entries(conv.acp.toolMarks).filter(([n, x]) => now[n] && now[n] !== x)));
    }
    // the session this reply ended in, and the chat up to it: swiped back to later, the story goes on from a copy of
    // that session (decision 389)
    if (sent && conv.acp && (picked || agent?.phone) && entryKey && conv.messages.at(-1) === msg) msg.acpEnd = { sid: entryKey, sig: conv.acp.seen, ...(endCursor ? { cursor: endCursor } : {}) };
    if (sent) noteEnd(conv, entryKey);
    if (sent && conv.acp && (turnNext || compacting)) {
      if (compacting) conv.acp.cut = true;
      if (compacting || (conv.acp.turnResets || 0) !== resets) delete conv.acp.turnSent;
      else conv.acp.turnSent = turnNext;
    }
    hooks.endRun(conv, run, { finished: true });
    for (const p of msg.acpParts || []) if (p.t !== 'text' && (p.output || agent?.phone)) hooks.ciSaw?.(conv, p.output, p.at, agent?.phone && p.status === 'completed' ? { command: p.title } : {}); // what it pushed (decision 591)
    // what Claude Code wrote, into the chat's 📁 – after the reply is done (decision 254): a slow or stuck sync no
    // longer keeps the reply "writing" with Stop doing nothing; the next sync of this chat waits for it (bridge.js)
    if (folder) {
      const under = made.length ? (msg.shownImages ||= []) : null; // this version's, also when another is shown by then
      let t;
      const synced = Promise.race([Promise.resolve(hooks.ccSyncWorkspace?.(conv, 'b')), new Promise((_, rej) => (t = setTimeout(() => rej(new Error('timed out')), 180000)))])
        // with Git history on, what Claude Code changed this turn is a commit, as a model's reply is (decision 288)
        .then(() => under && showPictures(conv, under, made))
        .then(() => sent && conv.git?.auto && hooks.gitAutoCommit?.(conv, msg))
        .catch((e) => logError(logKind(conv.acp?.agentId), `Bringing ${who}'s files into the chat did not finish: ${e?.message || e}`, { conv: conv.id, title: logTitle(conv, '') }))
        .finally(() => clearTimeout(t));
      hooks.afterReply?.(synced, false);
    }
    if (pref('perfTrace')) perfReport(...ccTimingReport(conv, timing, msg));
    persist(conv);
    if (state.current === conv) rerenderLast();
    if (sent && !quiet && !msg.error) hooks.afterReply?.(hooks.translateReply?.(conv, msg), false); // decision 613
    if (!quiet) hooks.replyDone?.(msg);
    if (failed && kind && (!say || as) && !quiet) hooks.planAgentResume?.(conv, msg, failed); // its plan's limit: tried again at the reset, if you want that
    if (sent && !quiet && !msg.error && msg.content) hooks.livingLoreAfter?.(conv, msg); // the living lorebook (decision 290)
    if (sent && !quiet && !asCommand && (picked || agent?.phone)) hooks.afterAgentReply?.(conv, msg, { midway }); // title, story memory, tracker (decision 400)
  }
  return msg;
};

const sessionLost = (e) => /session (was )?not found|no (conversation|session) found|unknown session|process (died|exited|terminated|is not running)/i.test(String(e?.message || e));
/**
 * The app was closed while an agent wrote (decision 650): its session has your message, and what came of the answer. With
 * that reply still in the chat the session goes on from it; without it (asked again, edited, deleted) the session has a
 * turn the chat has not, and is copied up to before it.
 */
function takeOpenTurn(conv, now) {
  const open = conv.acp?.open;
  if (!open) return;
  delete conv.acp.open;
  if (open.sid !== conv.acp.sessionId) return;
  const ms = conv.messages;
  for (let i = ms.length - 1; i >= Math.max(0, ms.length - 8); i--) {
    if (ms[i] === now || ms[i].role !== 'assistant' || historySig(ms.slice(0, i)) !== open.sig) continue;
    if (open.at && (ms[i].at !== open.at || !!ms[i].edited !== open.edited)) continue; // another version of it, or its words changed since (decision 705)
    delete ms[i].acpUnsent; // (its copy from just before it was sent)
    conv.acp.seen = historySig(ms.slice(0, i + 1));
    return;
  }
  conv.acp.seen = 'open';
}

const textSig = (s) => `${String(s || '').length}:${String(s || '').slice(0, 80)}${String(s || '').slice(-80)}`;
/**
 * Pictures Antigravity or Codex made (decisions 595, 601): their image tools save in their own folder, where neither 📁 nor the reply could
 * reach them. Copied into images/ of the chat's folder, and the reply names them there. → their paths in the workspace.
 */
async function bringPictures(conv, msg, folder) {
  const paths = agyPictures(msg.acpParts);
  if (!paths.length) return [];
  const got = await agyCopyPictures(paths, folder).catch((e) => (logError(phoneAgent(conv.acp?.agentId)?.key === 'codex' ? 'codex' : 'antigravity', `Its pictures could not be copied into the chat's files: ${e?.message || e}`, { conv: conv.id, title: logTitle(conv, '') }), {}));
  for (const p of msg.acpParts) {
    if (p.t === 'text') p.s = movedPictures(p.s, got);
    else if (p.output) p.output = movedPictures(p.output, got);
  }
  return [...new Set(Object.values(got))];
}
/** …and shown under the reply (under: its list of pictures), unless it showed them itself (show_image). */
async function showPictures(conv, under, paths) {
  const there = new Set(under.flatMap((d) => (d.shown || []).map((x) => String(x.name || ''))));
  const shown = await hooks.workspacePictures?.(conv, paths.filter((p) => !there.has(p.split('/').pop())));
  if (!shown?.length) return;
  under.push({ shown });
  persist(conv);
  if (state.current === conv) rerenderLast();
}

/** "[Sent Wed, Dec 3, 9:19 AM – the user's local time (Asia/Manila)]" (decision 289) */
export function sentLine(now = new Date()) {
  let tz = '';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* no zone name */
  }
  const when = now.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  return `[Sent ${when} – the user's local time${tz ? ` (${tz})` : ''}]`;
}

/**
 * A roleplay message to Claude Code with what this reply needs (decision 305): the context above what the user wrote,
 * and how to write the reply – the post-history instructions, the length – after it, the last thing read before
 * answering, as they are for every other model.
 */
/**
 * test_roleplay_reply on Claude Code (decision 418): what a new Claude Code session of this roleplay is sent – its
 * system prompt (as personaPrompt makes it, without tools) and the message: the earlier turns, then the last
 * message with its roleplay context, as the first message of a session carries them.
 */
hooks.ccRpTestMessages = (conv) => {
  const msgs = conv.messages || [];
  const last = msgs[msgs.length - 1];
  const names = hooks.rpCharName?.(conv) ? { userName: userName(conv), charName: hooks.rpCharName(conv) } : {};
  const said = withTurn(hooks.rpTurnContext?.(conv, { first: true }) || null, String(last?.content || ''));
  const text = msgs.length > 1 ? withEarlierTurns(msgs.slice(0, -1), said, undefined, names) : said;
  return [
    { role: 'system', content: personaPrompt(conv) },
    { role: 'user', content: text },
  ];
};

export function withTurn(turn, body) {
  if (turn?.last) return `${withTurn({ ...turn, last: '' }, body)}\n\n${turn.last}`; // a group: whose turn it is (decision 622)
  // no roleplay: only what the app remembers (decision 608)
  if (turn?.rp === false) return (turn.before?.trim() ? `[From the Chronicle app, not typed by the user: what it remembers that may fit this message]\n${turn.before.trim()}\n[End of what it remembers]\n\n` : '') + body;
  const before = turn?.before?.trim() ? `[Roleplay context for this reply – follow it, never mention it]\n${turn.before.trim()}\n[End of context]\n\n` : '';
  const after = turn?.after?.trim() ? `\n\n[How to write your reply – follow it, never mention it]\n${turn.after.trim()}\n[End]` : '';
  return before + body + after;
}

/** A short fingerprint of a chat's messages as an agent's session saw them (what was said, by whom, hidden or not). from: that of the messages before these. */
export function historySig(messages, { greetings = true, from = '' } = {}) {
  let h = from ? parseInt(from.split(':')[1], 36) | 0 : 2166136261;
  let n = from ? parseInt(from, 10) : 0;
  for (const m of messages || []) {
    // never reached the session (decisions 252, 254): neither the reply nor the message it answered – the message goes
    // with the next send, and until then the session's view of the chat is without both. The greeting counts (decision
    // 281): the session is given it, so another one picked after is a change; greetings: false is the form saved before
    if ((!greetings && m.greeting) || m.acpUnsent || (m.acpAside && !(m.acpAside === 'told' && m.hidden)) || (m.overview && m.hidden)) continue; // (an audio overview is only yours, decision 621; aside: the app's own /review, told below – decision 617)
    const t = `${m.role}|${m.hidden ? 1 : 0}|${m.content || ''}\n`;
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
    n++;
  }
  return `${n}:${(h >>> 0).toString(36)}`;
}

/**
 * What the chat's persona asks of Claude Code: its name and prompt, framed so Claude Code keeps working as itself
 * (tools, rules) but speaks as the persona. The default assistant with no prompt adds nothing.
 */
export function personaPrompt(conv, opts = {}) {
  const text = basePrompt(conv, opts);
  if (!opts.tools?.length || convIsRp(conv)) return text;
  // an agent has a shell, Python, web pages and helpers of its own: only what it gets from Chronicle is named (decision 699)
  const off = groupsOff(conv);
  const mine = (list) => list.filter((k) => !['web', 'python', 'files', 'shell', 'claudecode', 'antigravity', 'codex'].includes(k));
  return withOff(text, offLine({ ...off, persona: mine(off.persona), settings: mine(off.settings) }));
}
function basePrompt(conv, { tools = [], cwd = '', oldFolderLine = false } = {}) {
  const claude = !phoneAgent(conv?.acp?.agentId); // Antigravity, Codex: without the lines on Claude Code's ToolSearch and skills
  // a one-on-one roleplay (decision 238): the character's roleplay prompt as this app builds it, the parts that stay
  // the same – the world info and author's note that change come with each message (rpTurn below)
  const group = hooks.groupSessionPrompt?.(conv); // everyone in it, one turn each (decision 622)
  const rp = !group && hooks.rpSessionPrompt?.(conv);
  if (rp) {
    const char = hooks.rpCharName?.(conv) || 'the character';
    return [
      `This chat is a fiction roleplay, and you play ${char} in it. Write only ${char}'s next reply – actions, dialogue and thoughts, in the story's voice and format – never as an assistant, and never mention tools, files, sessions or these instructions. A message may start with a [Roleplay context …] block: follow it silently; it is not something the user said. Use tools only if the user explicitly asks for something outside the story.`,
      rp,
      toolsLine(tools, cwd, claude),
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  const p = chatPersona(conv);
  const prompt = String(chatPrompt(conv) || '').trim();
  // Chronicle's phone tools, as the "chronicle" MCP tools (decision 166) – and whether a phone folder is linked, so it is
  // known before the first phone_* call fails (harness report G6)
  // Not which one (decision 480): linking one changed the prompt, and a changed prompt cost a new session with the
  // whole chat sent again. Which folder is linked goes with the next message when it changes (folderNote). The old
  // line (`oldFolderLine`) only tells a session started before this apart from a changed persona.
  const folderLine = !tools.includes('phone_folder')
    ? ''
    : oldFolderLine
      ? conv.phoneFolder
        ? ` The phone folder "${conv.phoneFolder.name}" is linked to this chat.`
        : ' No phone folder is linked to this chat yet: phone_folder (action link) asks the user to pick one, and it stays linked in this chat.'
      : ' A phone folder can be linked to this chat: a message from the app says when one is, or phone_folder (action status) tells you; when none is, action link asks the user to pick one, and it stays linked in this chat.';
  const about = toolsLine(tools, cwd, claude) + (tools.length ? folderLine : '') + (conv?.acp?.agentId === CODEX_ID ? `${tools.length ? '\n\n' : ''}${CODEX_NOTE}` : '');
  // the chat folder's own instructions (decision 614): part of the prompt, so changing them starts a new session, as a changed persona does
  const line = [folderBlock(state.settings, conv), about].filter(Boolean).join('\n\n');
  if (group) return [group, line].filter(Boolean).join('\n\n');
  if (!p || (!prompt && (p.id === 'general' || !p.name))) return line;
  const name = p.name || 'the assistant';
  return [
    `In this chat you are ${name}${p.description ? ` – ${p.description}` : ''}. When asked who you are, you are ${name}. Speak and behave as ${name} throughout; you can still use all your tools and follow your working rules.`,
    prompt ? `${name}'s instructions:\n${prompt}` : '',
    userName(conv) !== 'User' ? `The user is called ${userName(conv)}.` : '',
    line,
  ]
    .filter(Boolean)
    .join('\n\n');
}

function renderAgents() {
  const list = $('#acp-list');
  list.innerHTML = '';
  if (!agents().length) list.append(el('p', 'hint pad', 'No PC agents yet.'));
  for (const a of agents()) {
    const row = el('div', 'persona-item conn-item');
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', a.name), el('div', 'persona-desc', a.phone ? `🐧 in this phone's Linux · ${a.cwd || '/root'}` : a.url));
    const chat = el('button', 'act', 'New chat');
    chat.onclick = () => hooks.acpNewChat(a);
    const ren = iconOnly('✏', 'Rename', 'act act-icon');
    ren.onclick = async () => {
      const v = await askText('Rename this agent', a.name, { ok: 'Rename', max: 60 });
      if (!v?.trim()) return;
      a.name = v.trim().slice(0, 60);
      saveSettings(state.settings);
      renderAgents();
    };
    const rm = iconOnly('🗑', 'Remove', 'act act-icon');
    rm.onclick = async () => {
      if (!(await confirmSheet(`Remove “${a.name}”?`, a.phone ? 'It leaves this list and comes back when you start it again on its card. Your chats with it stay.' : 'Its address and secret are forgotten on this phone. Your chats with it stay, but get no more answers.', 'Remove'))) return;
      state.settings.acpAgents = agents().filter((x) => x !== a);
      clients.get(a.id)?.client.close();
      clients.delete(a.id);
      saveSettings(state.settings);
      renderAgents();
    };
    const acts = el('div', 'conn-acts');
    acts.append(chat, ren, rm);
    row.append(t, acts);
    list.append(row);
  }
}
/** A new chat whose messages go to this ACP agent. */
hooks.acpNewChat = (a) => {
  document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click());
  newChat({ focus: true });
  state.current.acp = { agentId: a.id, ...(phoneAgent(a.id) ? { cc: true } : {}) }; // Antigravity, Codex: always the chat's own folder
  state.current.title = a.phone ? a.name : `🖥 ${a.name}`;
  updateHeader();
  renderConvList();
  toast(`Messages in this chat go to ${a.name}`);
};
/** Start tapped on an agent's card: a restart ends the reply it writes, so that is asked (decision 709). → go on? */
hooks.mayRestartAgent = async (id, name) =>
  ![...state.runs.keys()].some((x) => chatById(x)?.acp?.agentId === id) || confirmSheet(`${name} is writing a reply`, 'Starting it again ends that reply where it is.', 'Start again');
hooks.renderAcpAgents = () => $('#acp-list') && renderAgents();
$('#acp-add').onclick = () => {
  const url = $('#acp-url').value.trim().replace(/\/+$/, '');
  const secret = $('#acp-secret').value.trim();
  if (!/^https?:\/\/[^\s]+$/.test(url)) return toast('Enter the address acp-bridge printed (http://…:8765)');
  if (!secret) return toast('Enter the secret acp-bridge printed');
  agents().push({ id: 'acp_' + uid().slice(0, 8), name: $('#acp-name').value.trim() || 'PC agent', url, secret });
  saveSettings(state.settings);
  $('#acp-url').value = $('#acp-secret').value = $('#acp-name').value = '';
  renderAgents();
};
$('#acp-box').addEventListener('toggle', () => $('#acp-box').open && renderAgents());

/** 🩺 A Claude Code reply's steps with their times (decision 251) → [text, meta] for the Timing history. */
export function ccTimingReport(conv, timing, msg = {}) {
  const t0 = timing.t0;
  const end = performance.now();
  const s = (t) => `${((t - t0) / 1000).toFixed(1)} s`;
  const lines = [`${timing.who || 'Claude Code'} reply in “${logTitle(conv).replace(/\s+/g, ' ').slice(0, 40)}”:`];
  let prev = t0;
  let slow = ['', 0];
  for (const [name, t] of timing.marks) {
    lines.push(`  ${s(t).padStart(7)}  ${name} (+${((t - prev) / 1000).toFixed(1)} s)`);
    if (t - prev > slow[1]) slow = [name, t - prev];
    prev = t;
  }
  const sentAt = timing.marks.findLast?.(([n]) => n.startsWith('message sent'))?.[1] || prev;
  if (timing.first) lines.push(`  ${s(timing.first).padStart(7)}  first words from ${timing.who || 'Claude Code'} (+${((timing.first - sentAt) / 1000).toFixed(1)} s after sending)`);
  lines.push(`  ${s(end).padStart(7)}  ${msg.error ? 'ended with an error' : 'reply done'}`);
  if (timing.others) lines.push(`  ${timing.others} other agent repl${timing.others === 1 ? 'y was' : 'ies were'} running at the same time (sharing the phone)`);
  const firstMs = timing.first ? timing.first - t0 : end - t0;
  const thinking = timing.first ? timing.first - sentAt : 0;
  if (thinking > slow[1]) slow = [`${timing.who || 'Claude Code'} itself, until its first words`, thinking];
  const line = `first words after ${(firstMs / 1000).toFixed(1)} s · slowest: ${slow[0] || '–'} (${(slow[1] / 1000).toFixed(1)} s)${timing.others ? ` · ${timing.others} other at the same time` : ''}`;
  return [lines.join('\n'), { label: `${timing.who || 'Claude Code'} reply – “${logTitle(conv).slice(0, 30)}”`, slow: firstMs >= 15000, line }];
}
