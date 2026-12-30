// Shared core: app state, preferences, persona lookups and small DOM helpers.
// Imports nothing from the other app modules, so it is always fully initialised first.
import { PHONE_AGENTS } from '../phoneagents.js';
import { localParts } from '../localfigures.js';
import { Capacitor } from '@capacitor/core';
import { isCcModel, setModelRoutes } from '../api.js';
import { withOwnContext } from '../modelcaps.js';
import { isErrorText, logError } from '../errorlog.js';
import { setRpGlobal } from '../memory.js';
import { lockNameOf } from '../chatlock.js';
import { canSpeak } from '../speech.js';
import { loadSettings, saveSettings, settingsBack, cache, setSaveErrorHandler, setSecretsLostHandler } from '../store.js';
import { onRoom } from '../freeroom.js';
import { drawnMath, renderMarkdown as mdRender, tappedPics } from '../markdown.js';
import { ensureSnippets } from '../snippets.js';
import { cardPrompt } from '../cards.js';
import { addNewBuiltins, ensurePersonas } from '../personas.js';
import { addBuiltinSkills } from '../skills.js';
import { setPromptSource } from '../prompts.js';
import { canUsePhoneFolder } from '../phonefolder.js';
/** android_intent: on Android, or with the test stand-in. */
const canOpenApps = () => !!globalThis.__ocmIntents || Capacitor.isNativePlatform();
/** calendar, contacts, location: on Android, or with the test stand-in. */
const canUseDevice = () => !!globalThis.__ocmDevice || Capacitor.isNativePlatform();
/** phone_status, phone_control, take_photo: on Android, or with the test stand-in. */
const canUsePhoneCtl = () => !!globalThis.__ocmPhone || Capacitor.isNativePlatform();
import { canControlBrowser } from '../browsercontrol.js';
import { canUseShell } from '../shell.js';
import { TOOL_GROUPS, applyToolset, personaToolset } from '../toolset.js';
import { privateFlags } from '../private.js';
import { pcList } from '../pcfiles.js';
import { textCache } from '../textcache.js';
/** notifications, texts & calls, place triggers: each on Android (or with its test stand-in) and switched on. */
const privateOn = () => privateFlags(state.settings, { notify: !!globalThis.__ocmNotify || Capacitor.isNativePlatform(), messages: !!globalThis.__ocmMessages || Capacitor.isNativePlatform(), geofence: !!globalThis.__ocmGeofence || Capacitor.isNativePlatform() });

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
/**
 * A button that is only an icon (decision 517: on a phone the words took the room of the row) – its name in its tooltip
 * (a long press) and for screen readers.
 */
const iconOnly = (icon, label, cls = 'ghost-btn small') => {
  const b = el('button', `${cls} ico-only`, icon);
  b.type = 'button';
  b.title = label;
  b.setAttribute('aria-label', label);
  return b;
};
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

const settingsAtStart = loadSettings();
const state = {
  settings: settingsAtStart,
  // decision 502: the cached list with each endpoint's typed context (an endpoint whose list does not answer keeps these)
  models: withOwnContext(cache('models') || [], settingsAtStart.providers),
  convs: [],
  current: null, // conversation object
  runs: new Map(), // chat id → { cancel } for every chat that is writing right now (they keep going in the background)
  unseen: new Set(), // chats that finished a reply while you were in another chat (blue dot)
  asking: new Set(), // chats with a question waiting for you
  queues: new Map(), // chat id → messages waiting to be sent when the reply finishes: [{ id, text, pending, urgent }]
  stopped: new Set(), // chats whose reply YOU stopped (their queue waits)
  pending: [], // attachments: {kind:'image', src} | {kind:'file', name, text, ...}
};
// the reply of the chat you are looking at (null when it is idle)
Object.defineProperty(state, 'stream', { get: () => state.runs.get(state.current?.id) || null, enumerable: true });
setPromptSource(() => state.settings.prompts);
if (ensurePersonas(state.settings)) saveSettings(state.settings);
if (!state.settings.zenFreeMigrated) {
  // Zen's free models refuse Go keys outside the official OpenCode apps → off unless turned on again
  state.settings.prefs = { ...state.settings.prefs, zenFree: false };
  state.settings.zenFreeMigrated = true;
  saveSettings(state.settings);
}
if (!Array.isArray(state.settings.providers)) state.settings.providers = [];
// Chub blocks the native client (Cloudflare) – existing Chub endpoints switch to browser requests
for (const pv of state.settings.providers) if (!pv.via && /chub\.ai/i.test(pv.baseUrl || '')) Object.assign(pv, { via: 'browser', auth: 'ch-api-key' });
setModelRoutes(state.models, state.settings.providers); // cached list: route Zen / custom models before the first refresh
// the old in-browser model (Qwen2.5 0.5B on transformers.js) is gone (decision 298): a chat that used it picks again
if (state.settings.model === 'local:qwen2.5-0.5b' || state.settings.prefs?.localModel != null) {
  if (state.settings.model === 'local:qwen2.5-0.5b') delete state.settings.model;
  delete state.settings.prefs?.localModel;
  saveSettings(state.settings);
}
// …and from the model list kept from last time, so an offline start does not offer it (decision 298 review)
if (state.models.some((m) => m.id === 'local:qwen2.5-0.5b')) {
  state.models = state.models.filter((m) => m.id !== 'local:qwen2.5-0.5b');
  cache('models', state.models);
}
if (!Array.isArray(state.settings.memories)) state.settings.memories = [];
if (ensureSnippets(state.settings)) saveSettings(state.settings);
if (!Array.isArray(state.settings.lorebooks)) state.settings.lorebooks = [];
if (!Array.isArray(state.settings.skills)) state.settings.skills = [];
if (!Array.isArray(state.settings.mcpServers)) state.settings.mcpServers = [];
if (!Array.isArray(state.settings.pcServers)) state.settings.pcServers = [];
{
  const newPersonas = addNewBuiltins(state.settings);
  const newSkills = addBuiltinSkills(state.settings); // (both run: no short-circuit)
  if (newPersonas || newSkills) saveSettings(state.settings);
}
// ---------- your persona(s): who you are in roleplay ({{user}} / {{persona}}) ----------
if (!Array.isArray(state.settings.userPersonas) || !state.settings.userPersonas.length) {
  state.settings.userPersonas = [{ id: 'up_default', name: (state.settings.prefs?.userName || '').trim() || 'User', description: '' }];
  state.settings.defaultUserPersonaId = 'up_default';
  saveSettings(state.settings);
}
const userPersonaById = (id) => state.settings.userPersonas.find((u) => u.id === id);
const userPersona = (conv = state.current) => userPersonaById(conv?.userPersonaId) || userPersonaById(state.settings.defaultUserPersonaId) || state.settings.userPersonas[0];
/** The chats, with the one on screen that is not in the list: a temporary one, or one not saved yet (decision 649). */
function openChats() {
  const list = state.convs || [];
  return state.current && !list.some((x) => x.id === state.current.id) ? [...list, state.current] : list;
}
/** A chat by its id, also the one on screen that is not in the list (decision 596). */
function chatById(id) {
  return openChats().find((c) => c.id === id) || null;
}
/** How you see it in your lists: its ID name (decision 646), else its name. Never sent: the agent gets `name`. */
const userPersonaLabel = (u) => u?.label || u?.name || 'User';
const userName = (conv) => (userPersona(conv)?.name || '').trim() || 'User';
// card personas imported before the structured prompt existed: switch them to card mode
for (const p of state.settings.personas) {
  if (p.card && p.cardMode == null && typeof p.card.description === 'string' && p.prompt === cardPrompt(p.card)) p.cardMode = true;
}
const lorebookById = (id) => state.settings.lorebooks.find((b) => b.id === id);
// Memory can be off for the whole app (Settings › Memory), one chat (incognito) or one persona in every chat (decision
// 360). A group has no one persona: each speaker is checked where it learns or is sent its memories.
const memoryOn = (conv = state.current, p = isGroup(conv) ? null : chatPersona(conv)) => pref('useMemory') && !conv?.noMemory && !p?.noMemory;
// Two sides of the app: 💬 Chats (assistants, agents) and 🎭 Roleplay (characters, groups)
const rpPersonaFlag = (p) => !!(p?.cardMode || p?.rp || ['roleplay', 'narrator'].includes(p?.id));
const convIsRp = (c) =>
  c?.group?.members?.length ? c.group.members.some((id) => rpPersonaFlag(state.settings.personas.find((p) => p.id === id))) : rpPersonaFlag(state.settings.personas.find((p) => p.id === c?.personaId));
const toolsOn = (conv = state.current) => conv?.tools ?? chatPersona(conv)?.tools ?? (convIsRp(conv) ? pref('toolsRp') : pref('tools'));
/** A persona's tools: from its tool kits when it has any (decision 453), else its own groups and single picks. */
const personaTools = (p) => personaToolset(p, state.settings.toolKits);
const enabledTools = (conv = state.current) => applyToolset(enabledToolsAll(conv), personaTools(chatPersona(conv)).toolset);
// the switches of the groups in Settings (decision 699)
const GROUP_PREFS = { web: 'toolWeb', python: 'toolPython', shell: 'toolShell', browser: 'toolBrowser', preview: 'toolPreview', image: 'toolImage', delegate: 'toolDelegate', creator: 'toolCreate', phone: 'toolPhone', intents: 'toolIntents', device: 'toolDevice', phonectl: 'toolPhoneCtl' };
/** Which tool groups YOU switched off for this chat: in its persona, or in Settings – not what is only not set up (no computer, no picture model). */
function groupsOff(conv = state.current) {
  const all = enabledToolsAll(conv);
  const p = chatPersona(conv);
  const t = personaTools(p);
  const there = (k) => (k === 'mcp' ? state.settings.mcpServers.some((s) => s.enabled !== false) : k === 'mods' ? !!state.settings.mods?.length : Array.isArray(all[k]) ? all[k].length : all[k]);
  return {
    name: p?.name || '',
    kits: !!t.kits.length,
    persona: TOOL_GROUPS.map(([k]) => k).filter((k) => t.toolset?.[k] === false && there(k)),
    settings: [...Object.keys(GROUP_PREFS).filter((k) => !all[k] && !pref(GROUP_PREFS[k])), ...(all.private ? [] : ['private'])],
  };
}
const enabledToolsAll = (conv = state.current) => ({ web: pref('toolWeb'), python: pref('toolPython'), files: true, phone: canUsePhoneFolder() && pref('toolPhone'), pc: pcList(state.settings).length ? pcList(state.settings) : false, intents: canOpenApps() && pref('toolIntents'), voice: canSpeak() && pref('voiceClips'), device: canUseDevice() && pref('toolDevice'), phonectl: canUsePhoneCtl() && pref('toolPhoneCtl'), private: privateOn(), skills: (state.settings.agentSkills || []).filter((k) => k.enabled !== false), delegate: pref('toolDelegate'), helperCopies: pref('toolDelegate') && pref('helperCopies'), creator: pref('toolCreate'), browser: canControlBrowser() && pref('toolBrowser'), shell: canUseShell() && pref('toolShell'), preview: canControlBrowser() && pref('toolPreview'), modAuthor: !!(pref('modTools') || chatPersona(conv)?.modTools), autonomy: true, memoryTool: memoryOn(conv), goal: conv?.goal || null, planMode: !!conv?.planMode, plan: conv?.plan || null, advisor: !!pref('advisorModel') && (state.models.some((m) => m.id === pref('advisorModel')) || (isCcModel(pref('advisorModel')) && !!hooks.ccJobModels?.().length)), claudecode: (pref('toolClaudeCode') && hooks.ccTaskInfo?.(conv)) || false, ...Object.fromEntries(PHONE_AGENTS.map((a) => [a.tool, (pref(a.prefs.tool) && hooks.phoneAgents?.[a.id]?.taskInfo(conv)) || false])), image: pref('toolImage') !== false && !!hooks.canMakeImage?.() && (hooks.imageChoices?.() || true) });

// ---------- preferences ----------
const pref = (k) => state.settings.prefs?.[k] ?? PREF_DEFAULTS[k];
const PREF_DEFAULTS = { voiceStudio: null, neuTune: {}, neuLift: {}, neuAct: true, capModel: '', capLang: '', capDrafts: true, capTo: '', capTrModel: '', capBoth: false, capSave: false, sendGuard: true, helperCopies: false, voiceProgress: false, voiceWork: false, showAgyUsage: true, agyJobs: false, agySysPersona: false, agyCompactAt: '', codexCompactAt: 0, codexMemories: false, showCodexUsage: true, codexJobs: false, codeCheck: true, ciFollow: true, voicePause: '1800', elevenModel: '', voiceClips: false, rpAboutYou: false, livingEvery: '4', ccIdleAgent: true, ccIdleRp: false, thinking: 'stream', compactStyle: 'both', checkWork: true, shellGuard: true, bypassDefault: false, advisorModel: '', textSize: 'm', enterSends: false, showStats: true, showTimes: true, updateCheck: true, notifyDone: true, autoResume: true, proactive: false, proactiveCap: 3, quietFrom: '22:00', quietTo: '08:00', autoContinue: true, ttsAuto: false, ttsDialogue: true, ttsSkipActions: false, ttsRate: 1, ttsEngine: '', ttsVoice: '', episodes: true, episodeEvery: 16, highlight: true, useMemory: true, learn: true, learnEvery: 3, crossRecall: false, learnModel: 'auto', tools: true, toolWeb: true, toolPython: true, maxSteps: 20, wrapUp: true, leanTools: 'auto', pyTimeout: 120, codeCollapse: 20, codeWrap: false, searchProvider: 'auto', autoTitle: true, autoCompact: true, compactAt: 0.8, outputStyle: 'default', showGoUsage: true, showClaudeUsage: true, perfTrace: false, memLimit: 12, smartMemory: false, toolPhone: true, toolIntents: true, toolDevice: true, toolPhoneCtl: true, modTools: false, fallbackModel: '', toolDelegate: true, toolClaudeCode: false, lazyTools: true, toolCreate: true, toolImage: true, dailyBudgetM: 0, toolBrowser: false, tracker: false, trackerFields: '', autoTurns: '10', suggestNext: false, livingLore: false, toolShell: false, toolPreview: true, helperModel: 'auto', agentMode: 'ask', ctxLimitRp: 0, ctxLimitOther: 0, storyMemory: true, storyEvery: 16, storyModel: 'auto', userName: '', theme: 'system', iconPack: 'line', accent: '', toolsRp: false, mode: 'chat', rpColors: true, rpAction: '', rpQuote: '', tint: true, chatBg: 'none', rpBg: 'none', bgDim: 72, rpImpersonate: '', rpNames: false, rpNoEmoji: false, rpChoices: false, rpPics: 'tap', rpPicEvery: 'fit', webPics: 'show', rpPortraits: 'avatar', ccRpRepeat: '10', asrLang: '', asrModel: '', asrTimes: false, asrTo: 'English', asrTrModel: '', asrKind: 'talk', asrWords: '', asrBackend: 'cpu', asrBackendLlama: 'cpu', asrBackendNpu: 'npu', rpPrefill: '', rpNote: '', rpNoteDepth: 4, rpNoteRole: 'system', rpTrim: false, rpFixMarks: true, rpLore: true, rpRecall: true, shotHours: 24, rpNameLinks: true, autoResumeAgents: false, ttsNarrator: null, continueCut: false, keepAwake: true, cardsRemind: '', councilModels: [], councilJudge: '', recapModel: '', talkMine: '', talkTheirs: 'Spanish', talkAuto: false, talkSpeak: true, talkOnline: false, overviewModel: '', overviewMinutes: 5, overviewVoiceA: null, overviewVoiceB: null };
// The roleplay colours were stored even when never changed (the Settings form saves every field), as the dark theme's
// values – on the light theme those are unreadable (2.4:1 and 1.8:1). Those two values count as "not picked".
const OLD_RP_DEFAULTS = { rpAction: '#9aa4b2', rpQuote: '#f0b35a' };
/** The roleplay colour you picked ('' = the theme's default). */
const rpColor = (k) => {
  const v = String(pref(k) || '').toLowerCase();
  return v && v !== OLD_RP_DEFAULTS[k] ? v : '';
};
const ACCENTS = ['', '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4'];
/** White words on an accent, or dark ones where white can hardly be read (orange, yellow, green, teal, cyan). */
const inkOn = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) < 3 ? '#0b0b0c' : '#fff';
};
function applyPrefs() {
  setRpGlobal(pref('rpAboutYou'));
  const root = document.documentElement;
  root.style.setProperty('--fs', { s: '14px', m: '16px', l: '18px', xl: '20px' }[pref('textSize')] || '16px');
  document.body.classList.toggle('hide-stats', !pref('showStats'));
  document.body.classList.toggle('hide-times', !pref('showTimes'));
  document.body.classList.toggle('hide-go-usage', !pref('showGoUsage'));
  // theme
  const theme = pref('theme');
  if (theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = theme;
  const accent = pref('accent');
  if (accent) {
    root.dataset.accent = '1';
    root.style.setProperty('--accent-c', accent);
    root.style.setProperty('--accent-c-ink', inkOn(accent));
  } else {
    delete root.dataset.accent;
    root.style.removeProperty('--accent-c');
  }
  // roleplay colours: only a colour you picked is set; otherwise the theme's own default (style.css --rp-*-def)
  for (const [k, v] of [['--rp-action', rpColor('rpAction')], ['--rp-quote', rpColor('rpQuote')]]) {
    if (v) root.style.setProperty(k, v);
    else root.style.removeProperty(k);
  }
  if (pref('tint')) root.dataset.tint = '1';
  else delete root.dataset.tint;
  // chat background
  // (older versions had one background for everything: it becomes the roleplay one, and chats start without)
  const sp = state.settings.prefs;
  if (sp && sp.chatBg !== undefined && sp.rpBg === undefined) {
    sp.rpBg = sp.chatBg;
    if (sp.chatBg === 'card') sp.chatBg = 'none';
  }
  queueMicrotask(() => hooks.applyChatArt?.()); // pictures (character art / your photo) go on their own layer; later, as this also runs while core.js loads
  // browser/status bar colours
  const dark = theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : theme !== 'light';
  const bgColor = getComputedStyle(root).getPropertyValue('--bg').trim() || '#0b0b0c';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', bgColor);
  if (Capacitor.isNativePlatform()) {
    import('@capacitor/core').then(({ SystemBars }) => SystemBars?.setStyle?.({ style: dark ? 'DARK' : 'LIGHT' }).catch(() => {}));
  }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  applyPrefs();
  if (pref('theme') === 'system') hooks.themeChanged?.(); // diagrams and maps, too (decision 650)
});
applyPrefs();

// ---------- personas ----------
const personas = () => state.settings.personas;
const personaById = (id) => personas().find((p) => p.id === id);
const defaultChatPersona = () => {
  const p = personaById(state.settings.defaultPersonaId);
  return p && !rpPersonaFlag(p) ? p : personas().find((x) => !rpPersonaFlag(x)) || personas()[0];
};
const defaultRpPersona = () => {
  const p = personaById(state.settings.defaultRpPersonaId);
  return p && rpPersonaFlag(p) ? p : personas().find((x) => x.cardMode) || personas().find(rpPersonaFlag) || personas()[0];
};
let appMode = 'chat'; // set from prefs at boot
const setAppMode = (m) => (appMode = m);
// late-bound callbacks other modules register (core imports nothing from the app modules)
const hooks = {};
const defaultPersona = () => (appMode === 'rp' ? defaultRpPersona() : defaultChatPersona());
const chatPersona = (conv = state.current) => personaById(conv?.personaId) || defaultPersona();
const isGroup = (conv = state.current) => !!conv?.group?.members?.length;
const groupMembers = (conv = state.current) => (conv?.group?.members || []).map(personaById).filter(Boolean);
/** Someone who spoke in a group and was deleted since: their words are nobody else's (decision 730: the group's first member's, on screen and in the story's summary). */
const GONE = { name: 'Someone', avatar: { emoji: '👤', bg: '#64748b' } };
/** Who said this reply: { name, avatar… } – the chat's persona when it does not say. */
const speakerIn = (conv, m) => personaById(m?.personaId) || (isGroup(conv) && m?.personaId ? GONE : chatPersona(conv));
const saidBy = (conv, m) => speakerIn(conv, m)?.name || 'Assistant';
/** The character card as used in this chat: the persona's card with this chat's own overrides on top. */
const cardFor = (p, conv = state.current) => {
  const base = p?.card || {};
  const o = conv && !conv.group && p?.id === conv.personaId ? conv.cardOverride : null;
  return o ? { ...base, ...o } : base;
};
const chatPrompt = (conv = state.current) => (conv?.systemPrompt != null ? conv.systemPrompt : chatPersona(conv)?.prompt || '');

// a failed save (storage full, IndexedDB unavailable) must never be silent
let saveErrShown = 0;
let fullSaid = false;
/** Your settings are in the database, but this start could not read them (decision 760): once more, by itself, then said. */
function unreadSettings({ shut }) {
  try {
    if (!shut && !sessionStorage.getItem('ocm_unread')) {
      sessionStorage.setItem('ocm_unread', '1');
      return location.reload();
    }
  } catch {
    /* no storage: said */
  }
  if (Date.now() - saveErrShown < 60000) return;
  saveErrShown = Date.now();
  const text = shut ? 'Your settings cannot be read right now, so the app looks new. They are still there, and come back at a start that can read them. What you add until then is kept.' : 'Your settings could not be read, so this is not how you left the app. Nothing is saved over them: close the app and open it again.';
  setTimeout(() => toast(`⚠️ ${text}`, 12000), 1500);
}
if (settingsBack()) setTimeout(() => toast('Your settings can be read again and are back, with what you added meanwhile.', 9000), 2500);
setSecretsLostHandler(() => setTimeout(() => toast('🔑 Your saved API keys could not be read just now. Close the app fully and open it again. If they are still missing, enter them again in Settings.', 8000), 1500));
setSaveErrorHandler((e) => {
  if (e?.unread) return unreadSettings(e);
  // (e.full: it is saved by itself once there is room, and that is said: here every 3 minutes is enough, decision 751)
  if (!e?.full) fullSaid = false; // (that is not over with more room)
  if (Date.now() - saveErrShown < (!e?.full ? 10000 : fullSaid ? 180000 : 60000)) return; // (a minute: the room comes and goes a little while Chromium tidies up)
  saveErrShown = Date.now();
  fullSaid = !!e?.full;
  const full = /quota|full|space/i.test(String(e?.name) + String(e?.message));
  setTimeout(() => toast(e?.full ? '⚠️ Phone storage is full – your last changes could not be saved yet. Free some space or delete big chats/files, and keep the app open: they are saved by themselves then.' : full ? '⚠️ Phone storage is full – your last changes could not be saved. Free some space or delete big chats/files.' : `⚠️ Could not save your changes: ${e?.message || e}`, e?.full ? 9000 : 7000), 0);
});
onRoom(() => {
  if (!fullSaid) return;
  fullSaid = false;
  toast('There is room on the phone again: your last changes are saved.', 5000);
}, true);

// ---------- helpers ----------
const TOAST_OK = /\b(saved|copied|added|imported|exported|updated|installed|restored|undone|deleted|removed|created|made|moved|renamed|sent|done|ready|forked)\b/i;
const TOAST_ICONS = {
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  bad: '<path d="M12 7v6.5M12 17v.2"/>',
  info: '<path d="M12 11v6M12 7v.2"/>',
};
function toast(msg, ms = 2600) {
  // an error message vanishes after a few seconds: the error log keeps it (decision 177)
  if (isErrorText(msg)) logError('message', msg, { conv: state.current?.id, title: state.current?.locked ? lockNameOf(state.current) : state.current?.title });
  const t = $('#toast');
  // decision 567: a card in the app's own style – what kind of message it is, and how long it stays
  const kind = isErrorText(msg) ? 'bad' : TOAST_OK.test(msg) ? 'ok' : 'info';
  t.dataset.kind = kind;
  const mark = el('span', 'toast-ico');
  mark.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${TOAST_ICONS[kind]}</svg>`;
  const time = el('i', 'toast-time');
  time.style.animationDuration = ms + 'ms';
  t.replaceChildren(mark, el('span', 'toast-text', String(msg ?? '')), time);
  t.classList.add('show');
  clearTimeout(toast._t);
  t.style.transform = t.style.opacity = t.style.transition = ''; // one just swiped away left these
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
  const strips = $('#mod-strips'); // a mod's strip above the message box stays readable (decision 633)
  const top = strips && !strips.hidden ? strips.getBoundingClientRect().top : 0;
  t.style.bottom = top > innerHeight / 2 ? `${Math.round(innerHeight - top + 8)}px` : '';
}

// swiped away (decision 586): to either side or down, with a finger or the mouse
{
  let at = null;
  let tapped = false; // the last touch did not move: a tap, not a swipe
  const t = $('#toast');
  const back = () => ((t.style.transform = ''), (t.style.opacity = ''), (t.style.transition = ''));
  t?.addEventListener('pointerdown', (e) => {
    at = { x: e.clientX, y: e.clientY, id: e.pointerId, dx: 0, dy: 0 };
    clearTimeout(toast._t); // it waits while it is held
    t.classList.add('held');
    t.setPointerCapture?.(e.pointerId);
  });
  t?.addEventListener('pointermove', (e) => {
    if (at?.id !== e.pointerId) return;
    at.dx = e.clientX - at.x;
    at.dy = Math.max(0, e.clientY - at.y);
    t.style.transition = 'none';
    t.style.transform = `translate(calc(-50% + ${at.dx}px), ${at.dy}px)`;
    t.style.opacity = String(Math.max(0.2, 1 - Math.max(Math.abs(at.dx), at.dy) / 220));
  });
  const done = (e) => {
    if (at?.id !== e.pointerId) return;
    const { dx, dy } = at;
    tapped = e.type === 'pointerup' && Math.hypot(e.clientX - at.x, e.clientY - at.y) < 8;
    at = null;
    t.classList.remove('held');
    t.style.transition = '';
    if (e.type === 'pointerup' && (Math.abs(dx) > 60 || dy > 36)) {
      t.style.transform = Math.abs(dx) > dy ? `translate(calc(-50% + ${Math.sign(dx) * window.innerWidth}px), 0)` : 'translate(-50%, 160px)';
      t.style.opacity = '0';
      t.classList.remove('show');
      toast._t = setTimeout(back, 260);
      return;
    }
    back();
    toast._t = setTimeout(() => t.classList.remove('show'), 1600);
  };
  t?.addEventListener('pointerup', done);
  t?.addEventListener('pointercancel', done);
  // never in the way of a tap (decision 567): it goes, and what is under it gets the tap
  t?.addEventListener('click', (e) => {
    if (!tapped) return;
    tapped = false;
    clearTimeout(toast._t);
    t.classList.remove('show');
    t.style.pointerEvents = 'none';
    const under = document.elementFromPoint(e.clientX, e.clientY);
    t.style.pointerEvents = '';
    if (under?.matches('input, textarea, select, [contenteditable]')) under.focus();
    under?.click?.();
  });
}

// a picture's address can carry something out, and it is asked for as soon as it is drawn: a chat that has read both text
// by others and data of yours loads pictures from the web when you tap them (decision 629)
const picsMayTell = (c) => !!c?.readOut && !!c.readMine && pref('sendGuard') !== false;
const mdOpts = (streaming) => ({ highlight: pref('highlight'), streaming, collapseLines: Number(pref('codeCollapse')) || 0, wrap: pref('codeWrap'), rp: pref('rpColors') && convIsRp(state.current), ...((pref('webPics') === 'tap' || picsMayTell(state.current)) && { webPics: 'tap', tapped: tappedPics() }) }); // tapped: in the cache's key, so a picture you loaded is not a button again
// finished messages render the same every time (switching chats, retries, scrolling) – keep the HTML
const mdCache = textCache();
// The formulas are put in after the cache: drawn, one is far longer than its TeX. Only in the chat's own messages, where
// hydrateRich draws the rest: a reply being written says true or false, a finished one is a message of this chat. The side
// chat, the tries and a mod's panel have no hydrateRich, and would show some formulas drawn and some as TeX for good.
const renderMarkdown = (text, streaming) => {
  const html = undrawn(text, streaming);
  if (typeof streaming !== 'boolean' && !(html.includes(' data-tex="') && state.current?.messages?.some((m) => m.content === text))) return html;
  return drawnMath(html, streaming === true ? 20 : 0);
};
const undrawn = (text, streaming) => {
  const opts = mdOpts(streaming);
  if (streaming || !text || text.length > 60000) return mdRender(text, opts);
  const key = JSON.stringify(opts) + '\u0000' + text;
  let html = mdCache.get(key);
  if (html === undefined) {
    html = mdRender(text, opts);
    mdCache.set(key, html);
  }
  return html;
};

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = el('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copied');
}

const currentModel = () => state.models.find((m) => m.id === state.settings.model);
/** Can this model see images? As the model list says. */
// what the list says, unless you said otherwise with 👁 on the model's row (decision 42, built in 507: it was written
// down and never made)
const listedImages = (m) => !!m?.modalities?.input?.some((x) => x.startsWith('image'));
const supportsImages = (m) => {
  const o = m?.id != null ? state.settings?.visionOverride?.[m.id] : undefined;
  return typeof o === 'boolean' ? o : listedImages(m);
};
/**
 * Does nobody say whether this model reads pictures (decision 715)? Not its list, not your 👁, and its own endpoint's
 * Vision switch is off, as it is when nobody touched it. Then a picture is sent, and what the model says to it is learned.
 */
const picturesUnsure = (id) => {
  const m = state.models.find((x) => x.id === id);
  return !!m?.switches?.vision && !listedImages(m) && typeof state.settings?.visionOverride?.[id] !== 'boolean';
};
/** Is it known that it cannot? Your 👁 or its list says so – or, where they say nothing, it refused them within the week. */
const readsTextOnly = (m) => (picturesUnsure(m?.id) ? Date.now() - (state.settings.noPictures?.[m.id] || 0) < 7 * 86400000 : !supportsImages(m));
/**
 * The 🧠 levels a model takes, as OpenCode's list gives them. "off" too for an OpenCode Go model that can switch its
 * thinking off (reasoning.toggle) and runs on the Anthropic-style API – the way OpenCode's own client switches it off
 * (decision 204). A model that lists "none" already has its off.
 */
const effortOptions = (m) => {
  const r = m?.capabilities?.reasoning;
  if (!r?.supported) return [];
  const levels = Array.isArray(r.effort) ? r.effort : [];
  const off = r.toggle === true && !!m.api?.messages && !m.source && !levels.includes('none') ? ['off'] : [];
  return [...off, ...levels];
};

function fmtTokens(n) {
  if (n == null) return '';
  if (n >= 1e6) return +(n / 1e6).toFixed(1) + 'M';
  if (n >= 1e4) return Math.round(n / 1e3) + 'K';
  if (n >= 1e3) return +(n / 1e3).toFixed(1) + 'K';
  return String(n);
}

function fmtUsage(u) {
  if (!u) return '';
  const parts = [];
  if (u.usage) {
    const inT = u.usage.prompt_tokens ?? u.usage.input_tokens;
    const outT = u.usage.completion_tokens ?? u.usage.output_tokens;
    if (inT != null) parts.push(`${fmtTokens(inT)} in`);
    if (inT > 0 && u.usage.cached_tokens != null) parts.push(`${Math.round((100 * u.usage.cached_tokens) / inT)}% cached`);
    if (outT != null) parts.push(`${fmtTokens(outT)} out`);
  }
  // an on-device model (decision 353): the engine's own figures
  const lo = u.local;
  if (lo) parts.push(...localParts(lo));
  // output tokens per second while it was writing (thinking included); the wait for the first token is apart
  else if (u.speed?.ms >= 200 && u.speed.out > 0) parts.push(`${(u.speed.out / (u.speed.ms / 1000)).toFixed(u.speed.out / (u.speed.ms / 1000) < 10 ? 1 : 0)} tok/s`);
  if (!lo && u.speed?.ttft != null) parts.push(`${(u.speed.ttft / 1000).toFixed(1)} s to first`);
  const a = u.opencode?.allowance ?? u.opencode;
  if (typeof a === 'number') parts.push(`$${a.toFixed(4)}`);
  else if (a && typeof a === 'object') {
    const cost = a.cost ?? a.spent ?? a.used;
    const left = a.remaining ?? a.left;
    if (typeof cost === 'number') parts.push(`$${cost.toFixed(4)}`);
    if (typeof left === 'number') parts.push(`$${left.toFixed(2)} left`);
  }
  return parts.join(' · ');
}

export { saidBy, speakerIn, chatById, openChats, cardFor, iconOnly, personaTools, $, ACCENTS, rpColor, PREF_DEFAULTS, appMode, applyPrefs, chatPersona, chatPrompt, convIsRp, copyText, currentModel, defaultChatPersona, defaultPersona, defaultRpPersona, effortOptions, el, groupsOff, enabledTools, enabledToolsAll, fmtTokens, fmtUsage, groupMembers, hooks, isGroup, lorebookById, mdOpts, memoryOn, personaById, personas, picturesUnsure, pref, readsTextOnly, renderMarkdown, rpPersonaFlag, setAppMode, state, supportsImages, toast, toolsOn, uid, userName, userPersona, userPersonaById, userPersonaLabel };
