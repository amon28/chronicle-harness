// The drawer: usage meters, chat list, search across chats, pins, chat menu and automatic chat names.
import { forgetKeptChats, withoutThoughts } from '../localllm.js';
import { browserOpen, onBrowserChange, viewBrowser } from '../browsercontrol.js';
import { streamChat, getUsage } from '../api.js';
import { canCallModel } from '../models.js';
import { CLOSED_ERROR } from '../cutreply.js';
import { art, conversations, gitData, liveReplies, saveSettings, vectors } from '../store.js';
import { externalizePics, hasInlinePics, picRefsIn, sweepPics, withPicData } from '../picstore.js';
import { getWorkspace, deleteWorkspace, sweepShots } from '../sandbox.js';
import { setWorkspaceOf, wsKey } from '../shellfs.js';
import { expireCallImages, shotTtl } from '../shotttl.js';
import { expandMapBlocks } from '../mapblock.js';
import { expandChartBlocks } from '../chartblock.js';
import { expandCardBlocks } from '../flashcards.js';
import { avatarEl, newPersonaId, AVATAR_COLORS } from '../personas.js';
import { parseStChat, toStChat, toReadable } from '../stchat.js';
import { chatHtml } from '../chathtml.js';
import { convTime, groupConvs, shortTime } from '../convgroups.js';
import { folderSetUp, folderStart, setFolderUp } from '../folders.js';
import { modelRows } from '../memory.js';
import { buildChatExport, chatPersonaIds, detectChatFile, parseChatExport, planChatImport } from '../chatexport.js';
import { updateModelUI } from './composer.js';
import { $, appMode, chatPersona, convIsRp, defaultPersona, el, groupMembers, hooks, isGroup, personaById, pref, rpPersonaFlag, setAppMode, state, toast, uid } from './core.js';
import { confirmSheet } from './choose.js';
import { canLock, chatShut, chatTitle, logTitle, openShut, shutOthers, titleById, toggleChatLock } from './lock-ui.js';
import { compactChat, openInspector, setEditing } from './engine.js';
import { setPref, shareBytes, updateFilesChip, updateShortcuts, updateToolsChip } from './extras.js';
import { addGreeting, groupAvatar, openFind, renderMessages, updateHeader } from './render.js';
import { openUsageHistory } from './settings.js';
import { makeChatPersona, withHistory } from './personas-ui.js';
import { askChanged } from './chatmove-ui.js';
import { P } from '../prompts.js';
import { unfinishedQuietCheck } from '../autonomy.js';
import { splitQuotes } from '../quotes.js';
import { keepShown } from '../versions.js';
import { perfMark, perfStart } from '../perf.js';
import { keptTemp, setTempIds, tempIds } from '../tempchats.js';

// decision 532 (owner: "The scroll of agent chat list also affect roleplay chat list. It shouldn't."): one list, two
// tabs – each tab keeps where you had scrolled to
const listScroll = { chat: 0, rp: 0 };
let scrollBackTo = null; // put back once the other tab's list is drawn (it may wait while a chat opens)

// ---------- Go allowance meters ----------
function fmtReset(ms) {
  if (!ms || Number.isNaN(ms)) return '';
  const d = ms - Date.now();
  if (d <= 0) return 'now';
  const mins = Math.ceil(d / 6e4);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h >= 48) return `${Math.round(h / 24)}d`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/**
 * The side menu's usage cards fold with a tap on their title (decision 205): folded, each is one line ("5h 0% · wk 9% ·
 * mo 12%") so the chat list has the room; tap again for the meters. Remembered on this phone.
 */
const FOLD_KEY = 'ocm.usageFolded';
const folded = () => {
  try {
    return localStorage.getItem(FOLD_KEY) === '1';
  } catch {
    return false;
  }
};
const applyFold = () => document.body.classList.toggle('usage-folded', folded());
function toggleUsageFold() {
  try {
    localStorage.setItem(FOLD_KEY, folded() ? '0' : '1');
  } catch {
    /* just for this run */
    document.body.classList.toggle('usage-folded');
    return;
  }
  applyFold();
}
/** The card's title: a button that folds both cards, with the one-line summary shown while folded. */
function usageName(text, key) {
  const b = el('button', 'go-usage-name');
  b.type = 'button';
  b.setAttribute('aria-label', `${text} – tap to fold or unfold`);
  const name = el('span', null, text.replace(/ usage$/, ''));
  if (/ usage$/.test(text)) name.append(el('span', 'usage-word', ' usage'));
  b.append(el('span', 'usage-chev', '▾'), name, el('small', 'usage-sum', ''));
  b.querySelector('.usage-sum').dataset.usage = key;
  b.onclick = toggleUsageFold;
  return b;
}
function setUsageSum(key, text) {
  document.querySelectorAll(`.usage-sum[data-usage="${key}"]`).forEach((s) => (s.textContent = text));
}
applyFold();
hooks.usageName = usageName;
hooks.setUsageSum = setUsageSum;

let usageAt = 0;
const resetUsageAt = () => (usageAt = 0);
async function refreshUsage(force) {
  if (!pref('showGoUsage') || !state.settings.apiKey || (!force && Date.now() - usageAt < 15000)) return;
  usageAt = Date.now();
  const box = $('#go-usage');
  const head = () => {
    box.innerHTML = '';
    const title = el('div', 'go-usage-title');
    title.append(usageName('OpenCode Go usage', 'go'));
    const hist = el('button', 'go-usage-link', 'History');
    hist.onclick = (e) => {
      e.preventDefault();
      openUsageHistory();
    };
    title.append(hist);
    const link = el('a', 'go-usage-link', 'Console ↗');
    link.href = consoleUsageUrl();
    link.target = '_blank';
    link.rel = 'noopener';
    title.append(link);
    box.append(title);
    box.hidden = false;
  };
  const hint = state.settings.workspaceId ? '' : 'Add your Workspace ID in Settings to see usage here. ';
  let u;
  try {
    u = await getUsage(state.settings);
  } catch (e) {
    head();
    box.append(el('div', 'go-usage-msg', `${hint}(${e.message.slice(0, 120)})`));
    return;
  }
  head();
  if (!u) {
    box.append(el('div', 'go-usage-msg', hint || 'Usage isn’t available for this key/workspace. Check it in the Console.'));
    return;
  }
  // folded (tap the title): one line of percentages instead of the meters (decision 205)
  setUsageSum('go', [['rolling', '5h'], ['weekly', 'wk'], ['monthly', 'mo']].filter(([k]) => u[k]).map(([k, s]) => `${s} ${u[k].limited ? 'limited' : Math.round(Math.max(0, Math.min(100, u[k].percent))) + '%'}`).join(' · '));
  for (const [key, label] of [['rolling', '5-hour'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]) {
    const m = u[key];
    if (!m) continue;
    const pct = Math.max(0, Math.min(100, m.percent));
    const row = el('div', 'meter' + (m.limited ? ' limited' : pct >= 80 ? ' high' : ''));
    const top = el('div', 'meter-top');
    top.append(el('span', null, label), el('span', 'dim', m.limited ? `limited · resets ${fmtReset(m.resetsAt)}` : `${Math.round(pct)}% · resets ${fmtReset(m.resetsAt)}`));
    const bar = el('div', 'meter-bar');
    const fill = el('i');
    fill.style.width = (m.limited ? 100 : pct) + '%';
    bar.append(fill);
    row.append(top, bar);
    box.append(row);
  }
}

function consoleUsageUrl() {
  const id = state.settings.workspaceId;
  return id ? `https://opencode.ai/console/${id}/activity/overview` : 'https://opencode.ai/console';
}

// ---------- drawer / sheets ----------
function openDrawer(open) {
  if (open) refreshUsage();
  if (open) for (const a of hooks.eachPhoneAgent?.() || []) a.drawer(); // Antigravity's and Codex's limits (decisions 595, 601)
  if (open) hooks.ccDrawer?.(); // Claude Code's subscription usage, a line under the Go one (decision 165)
  if (open && (listStale || listDay !== new Date().toDateString())) renderConvList(); // stale, or "Today" became "Yesterday" while the app was open
  document.body.classList.toggle('drawer-open', open);
  $('#drawer').setAttribute('aria-hidden', String(!open));
}
/**
 * Open or close a sheet. A sheet opened over another one sits on top of it whatever their order in index.html, so a
 * sheet opened from Settings, the persona editor or This chat stacks over it and closing it shows what was under it
 * (sheets that set their own layer – the pickers and dialogs – keep it).
 */
const layer = (x) => Number(getComputedStyle(x).zIndex) || 0;
function openSheet(id, open) {
  const s = $(id);
  const was = s.classList.contains('open');
  if (open && !was) {
    hooks.leaveAppPage?.(); // an MCP server's page on the full screen would hide it (decision 620)
    s.style.zIndex = '';
    if (s.dataset.layered || getComputedStyle(s).zIndex === '40') {
      s.dataset.layered = '1';
      // one above the highest sheet open now (of those that take a layer): the depth stays as small as the stack, so a
      // sheet never climbs over the toasts (60) however often sub-sheets are opened and closed
      const under = [...document.querySelectorAll('.sheet.open[data-layered]')].map(layer);
      s.style.zIndex = String(Math.min(Math.max(40, ...under) + 1, 59));
    }
  }
  s.classList.toggle('open', open);
  s.setAttribute('aria-hidden', String(!open));
  if (open && !was && s.hasAttribute('data-guard')) guardForm(s);
  if (was && !open) {
    hooks.sheetClosed?.(id);
    s.dispatchEvent(new Event('sheet-close'));
  }
}
/**
 * A small menu anchored to a button (the 📎 and tools menus): placed now, and again whenever the screen size changes
 * while it is open – tapping the button closes the keyboard, the message box drops to the bottom, and a menu placed
 * only once was left stuck in the middle of the screen (decision 228).
 */
function anchorPopover(id, place) {
  const s = $(id);
  place();
  requestAnimationFrame(place); // its height is known once it is drawn
  let t = 0;
  const again = () => {
    if (!s.classList.contains('open')) {
      window.removeEventListener('resize', again);
      window.visualViewport?.removeEventListener('resize', again);
      return;
    }
    place();
    // the keyboard slides away over a few frames: once more after it has settled
    clearTimeout(t);
    t = setTimeout(() => s.classList.contains('open') && place(), 250);
  };
  window.addEventListener('resize', again);
  window.visualViewport?.addEventListener('resize', again);
}
/** place(): the card above the button, inside the screen. */
function placeAbove(card, btn, width) {
  const r = btn.getBoundingClientRect();
  const w = Math.min(width, window.innerWidth - 16);
  card.style.width = w + 'px';
  card.style.maxHeight = Math.max(160, r.top - 16) + 'px'; // a short screen (keyboard open): the menu scrolls, it never covers its button
  card.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px';
  card.style.top = Math.max(8, r.top - card.getBoundingClientRect().height - 8) + 'px';
}
/** place(): the card above the item (or below it, where there is more room), inside the screen. */
function placeBeside(card, node, width) {
  const r = node.getBoundingClientRect();
  const w = Math.min(width, window.innerWidth - 16);
  card.style.width = w + 'px';
  card.style.maxHeight = '';
  const h = card.getBoundingClientRect().height;
  const above = r.top - 16 >= h || r.top > window.innerHeight - r.bottom;
  const room = Math.max(160, (above ? r.top : window.innerHeight - r.bottom) - 16);
  card.style.maxHeight = room + 'px';
  card.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  card.style.top = (above ? Math.max(8, r.top - Math.min(h, room) - 8) : r.bottom + 8) + 'px';
}
// the top one: the highest layer (a sheet opened over another is above it – decision 304), then the later in the page
const anySheetOpen = () => [...document.querySelectorAll('.sheet.open')].reduce((top, x) => (!top || layer(x) >= layer(top) ? x : top), null);

// ---------- editors with a Save button (data-guard): Back or a tap outside asks before throwing away what you typed ----------
const formOf = (s) => JSON.stringify([...s.querySelectorAll('input:not([type=file]), textarea, select')].map((e) => (e.type === 'checkbox' || e.type === 'radio' ? e.checked : e.value)));
const cleanForm = new Map();
function guardForm(s) {
  cleanForm.set(s.id, formOf(s));
  // what an editor fills in a moment later (a picture, a list read from storage) is not a change of yours
  let typed = false;
  const mark = () => (typed = true);
  s.addEventListener('input', mark, { once: true });
  setTimeout(() => {
    s.removeEventListener('input', mark);
    if (!typed && (s.classList.contains('open') || s.offsetParent)) cleanForm.set(s.id, formOf(s));
  }, 400);
}
/** May this editor be left? Asks when something in it is not saved. */
async function mayLeave(s) {
  if (!cleanForm.has(s.id) || cleanForm.get(s.id) === formOf(s)) return true;
  if (!(await confirmSheet('Discard your changes?', 'What you changed here is not saved yet.', 'Discard', 'Keep editing'))) return false;
  s.dispatchEvent(new Event('discard')); // for an editor that writes as you type
  return true;
}
// A sheet with a list and an editor in it (endpoints, your personas, lorebooks, snippets, recipes, stages): the editor
// itself has the data-guard, and is guarded each time it is filled (guardForm). Its Back button, Android's Back, ✕ and a
// tap outside all threw away what was typed, without a word (decision 604)
const innerEditor = (s) => [...s.querySelectorAll('[data-guard]')].find((b) => !b.hidden);
/** The Back button of such an editor: `go` shows the list. */
// (a function, not a const: files that load before this one is done use it at once)
function guardBack(btn, box, go) {
  $(btn).onclick = async () => (await mayLeave($(box))) && go();
}
/** Close a sheet the way Back and a tap outside do: an editor with unsaved changes asks first. */
async function closeSheetAsked(s) {
  const box = s.hasAttribute('data-guard') ? s : innerEditor(s);
  if (box && !(await mayLeave(box))) return;
  openSheet('#' + s.id, false);
}
document.querySelectorAll('.sheet').forEach((s) => {
  s.addEventListener('click', (e) => {
    if (e.target === s && !s.classList.contains('modal')) return closeSheetAsked(s);
    if (e.target.closest('[data-close]')) return innerEditor(s) ? closeSheetAsked(s) : openSheet('#' + s.id, false);
  });
});
$('#menu-btn').onclick = () => openDrawer(true);
$('#scrim').onclick = () => openDrawer(false);

// ---------- conversations ----------
let loadedOnce = false;
const liveSaved = new Set(); // chats with a reply saved on its own (removed once the chat is saved after its run)
hooks.saveLiveReply = (c, at) => {
  if (c.temp) return;
  liveSaved.add(c.id);
  // without the versions before it (decision 603): they are in the chat, saved whole when the reply began, and can hold
  // the whole later conversation – too much to write again every few seconds
  const { alts: _a, ...msg } = c.messages[at];
  liveReplies.put(c.id, { index: at, at: Date.now(), msg }).catch(() => {});
};
// ---------- chats whose messages are not loaded yet (decision 260) ----------
// At start only the chats' records are read (title, times, settings): the list shows at once. Each chat's messages are
// loaded when it is opened, and the rest a few at a time while the app is idle, newest first. Until then a chat's
// messages read as an empty list that cannot be changed, and saving it writes only its record – its stored messages stay.
const NONE = Object.freeze([]);
const unloaded = new WeakSet();
const loadingMsgs = new Map();
const failedMsgs = new WeakSet();
let liveByChat = new Map(); // replies saved on their own (258), put back when their chat's messages are loaded
const toConvert = []; // chats saved by an earlier version (messages in the record): saved apart in the background
function asUnloaded(rec) {
  const { split: _s, ...c } = rec;
  Object.defineProperty(c, 'messages', { get: () => NONE, enumerable: false, configurable: true });
  unloaded.add(c);
  return c;
}
/** Are this chat's messages in memory? */
const messagesLoaded = (c) => !!c && !unloaded.has(c);
/** The chat with its messages, read from the database if they were not yet. */
function loadMessages(c) {
  if (!c || !unloaded.has(c)) return Promise.resolve(c);
  if (loadingMsgs.has(c)) return loadingMsgs.get(c);
  const p = conversations
    .messagesOf(c.id)
    .then((m) => {
      if (!unloaded.has(c)) return c;
      Object.defineProperty(c, 'messages', { value: Array.isArray(m) ? m : [], writable: true, enumerable: true, configurable: true });
      unloaded.delete(c);
      afterLoad(c);
      return c;
    })
    .catch(() => (failedMsgs.add(c), c))
    .finally(() => loadingMsgs.delete(c));
  loadingMsgs.set(c, p);
  return p;
}
/** Every chat's messages loaded (for a search over all of them, the storage view, the background tasks). */
async function loadAllMessages() {
  for (const c of [...(state.convs || [])]) if (unloaded.has(c) && !failedMsgs.has(c)) await loadMessages(c);
}
const allMessagesLoaded = () => !(state.convs || []).some((c) => unloaded.has(c) && !failedMsgs.has(c));
let background = null;
function loadInBackground() {
  if (background) return background;
  const idle = () => new Promise((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => r(), { timeout: 400 }) : setTimeout(r, 20)));
  background = (async () => {
    for (;;) {
      const next = (state.convs || []).find((c) => unloaded.has(c) && !failedMsgs.has(c));
      if (!next) break;
      await idle();
      await loadMessages(next);
    }
    while (toConvert.length) {
      const c = toConvert.shift();
      await idle();
      if (state.convs.includes(c) && messagesLoaded(c)) await conversations.put(c).catch(() => {});
    }
    await sweepPicsDaily();
  })().finally(() => (background = null));
  return background;
}
/**
 * Decision 486: the pictures no chat refers to any more (deleted chats and replies, pictures drawn again) are deleted
 * from the picture store – at most once a day, once every chat's messages are in memory (a chat that could not be read
 * might refer to any of them: then nothing is deleted).
 */
async function sweepPicsDaily() {
  if ((state.convs || []).some((c) => unloaded.has(c) || failedMsgs.has(c))) return;
  let last = 0;
  try {
    last = Number(localStorage.getItem('ocm.picSweep')) || 0;
  } catch {
    /* no storage: swept each start */
  }
  if (Date.now() - last < 864e5) return;
  try {
    localStorage.setItem('ocm.picSweep', String(Date.now()));
  } catch {
    /* ignore */
  }
  await sweepPics(async () => {
    const keep = new Set();
    for (const c of [...(state.convs || []), state.current].filter(Boolean)) picRefsIn(c.messages, keep);
    for (const r of liveByChat.values()) picRefsIn([r?.msg], keep);
    return keep;
  }).catch(() => 0);
}
/** What a chat whose messages were just loaded may still need: a reply saved on its own, a cut-off one marked as such. */
function afterLoad(c) {
  let changed = false;
  const r = liveByChat.get(c.id);
  if (r) {
    liveByChat.delete(c.id);
    liveReplies.remove(c.id).catch(() => {});
    const was = c.messages[r.index];
    // put back unless the chat was saved after the reply (its copy is the newer one). Decision 501: only as the chat's
    // last message – a later one in the stored chat was saved after this copy (a second turn Claude Code took by itself
    // while the first was open), and cutting the chat after this one took it out.
    if (r.msg && r.index >= 0 && r.index >= c.messages.length - 1 && r.index <= c.messages.length && (!was || was.streaming)) {
      c.messages[r.index] = { ...r.msg, ...(was?.alts && !r.msg.alts ? { alts: was.alts, altIndex: was.altIndex } : {}), streaming: true };
      changed = true;
    }
  }
  // a quiet check whose run the app did not live to finish: it would have been taken out, so it is now
  const q = unfinishedQuietCheck(c.messages);
  if (q >= 0) {
    c.messages.splice(q);
    changed = true;
  }
  // a reply that was still being written when the app was closed would otherwise look "writing" forever
  for (const m of c.messages) {
    if (!m.streaming) continue;
    delete m.streaming;
    delete m.live;
    if (!m.content?.trim() && !(m.rounds || []).length) m.error = CLOSED_ERROR;
    // a half-written reply says it was cut off, with Continue, instead of looking finished (decision 172)
    else if (!m.error) m.cut = { reason: 'closed' };
    if (c.id !== state.current?.id && m === c.messages.at(-1)) state.unseen.add(c.id); // it waits for you (decision 609)
    if (m === c.messages.at(-1)) (hooks.cutReplies ||= []).push({ conv: c, msg: m, at: r?.at || m.at || 0 }); // offered on this start (decision 611)
    keepShown(m); // a retried one: its place among its versions was still empty (decision 603)
  }
  hooks.repliesCut?.();
  // decision 518: the pictures the assistant was shown (its screenshots) are kept inside a message only for a while
  if (expireCallImages(c.messages, shotTtl(pref('shotHours')))) changed = true;
  if (state.unseen.has(c.id)) convListChanged();
  if (changed) conversations.put(c).catch(() => {});
  // decision 486: pictures inside its messages (saved by an earlier version) go to the picture store, and the chat is
  // saved without them – a few at a time while it is in memory anyway, so they leave the page's memory for good
  if (hasInlinePics(c.messages)) externalizePics(c.messages).then((n) => n && !deleted.has(c.id) && conversations.put(c).catch(() => {}));
}
/**
 * Decision 518: the assistant's screenshots past their time – out of every chat's files, and out of the messages of
 * the chats in memory (a chat read later drops its own when it is read). Soon after the start, then every hour.
 */
export async function sweepAgentShots(now = Date.now()) {
  const ttl = shotTtl(pref('shotHours'));
  if (!ttl) return { files: 0, pictures: 0 };
  const files = await sweepShots(ttl, now).catch(() => 0);
  let pictures = 0;
  for (const c of [...(state.convs || [])]) {
    if (unloaded.has(c) || deleted.has(c.id) || !Array.isArray(c.messages)) continue;
    const n = expireCallImages(c.messages, ttl, now);
    if (n) {
      pictures += n;
      conversations.put(c).catch(() => {});
    }
  }
  if (files && state.current) updateFilesChip();
  return { files, pictures };
}
hooks.sweepAgentShots = sweepAgentShots;
setTimeout(() => {
  sweepAgentShots();
  setInterval(() => sweepAgentShots(), 3600 * 1000);
}, 20000);

async function loadConvs() {
  const stored = await conversations.heads();
  // a chat that is already open in the app stays the same object: the chat on screen, a reply that is being written and
  // every later save hold on to it. Swapping in the stored copy would leave two versions of the chat, and the older
  // one (the list's) would be shown – and saved over the newer – the next time the chat is opened.
  const open = new Map((state.convs || []).map((c) => [c.id, c]));
  if (state.current) open.set(state.current.id, state.current);
  const fresh = [];
  state.convs = stored.map((r) => {
    const had = open.get(r.id);
    if (had) return had;
    if (r.split) return asUnloaded(r);
    fresh.push(r); // an earlier version's record, messages and all
    toConvert.push(r);
    return r;
  });
  if (!loadedOnce) {
    const live = await liveReplies.all().catch(() => []);
    const ids = new Set(state.convs.map((c) => c.id));
    for (const r of live) {
      if (ids.has(r.id)) liveByChat.set(r.id, r);
      else liveReplies.remove(r.id).catch(() => {});
    }
    loadedOnce = true;
    for (const id of storedUnseen()) if (ids.has(id) && id !== state.current?.id) state.unseen.add(id);
  }
  for (const c of fresh) afterLoad(c);
  renderConvList();
  syncMenuDot(); // the dots kept from last time
  loadInBackground();
}
hooks.loadMessages = loadMessages;
hooks.messagesLoaded = messagesLoaded;
hooks.loadAllMessages = loadAllMessages;
hooks.allMessagesLoaded = allMessagesLoaded;

// the chats with a reply you have not seen, also after Android closed the app (decision 609): the dots were gone with it
const UNSEEN_KEY = 'ocm.unseen';
let unseenSaved = null;
function storedUnseen() {
  try {
    const ids = JSON.parse(localStorage.getItem(UNSEEN_KEY) || '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}
function keepUnseen() {
  if (!loadedOnce) return; // not read back yet: it would be written over with nothing
  const now = JSON.stringify([...state.unseen].filter((id) => state.convs.some((c) => c.id === id)));
  if (now === unseenSaved) return;
  unseenSaved = now;
  try {
    localStorage.setItem(UNSEEN_KEY, now);
  } catch {
    /* no storage: the dots last until the app closes, as before */
  }
}

let showArchived = false;
let listDay = '';
let listStale = false; // a save changed something the shut drawer didn't redraw
const titled = new Map(); // the title each chat had when the list was last drawn
// open on a phone, or always on a wide screen (tablet, unfolded phone) where the drawer sits beside the chat
const listShown = () => document.body.classList.contains('drawer-open') || matchMedia('(min-width: 900px)').matches;
// while a chat is being opened, the list is drawn once at the end – not also for each step on the way (the send button's
// state, the mode tab): it was drawn two or three times per switch (decision 258)
let listHeld = 0;
/** Something the list shows changed (a spinner, a dot): redrawn now if you can see the list, else when it opens. */
function convListChanged() {
  if (listShown() && !listHeld) renderConvList();
  else listStale = true;
  syncMenuDot();
}
/**
 * Decision 531 (owner: "add a little circle on the burger menu when the agent finishes or asks a question. Sometimes
 * when the agent is working I go to the roleplay section"): a dot on ☰ while a chat you are not in has a new reply
 * (blue) or a question waiting for you (amber) – the chat list's own marks, seen without opening it.
 */
function syncMenuDot() {
  const b = $('#menu-btn');
  if (!b) return;
  keepUnseen();
  hooks.syncNeeds?.(); // decision 609
  const away = (id) => id !== state.current?.id && state.convs.some((c) => c.id === id);
  const ask = [...state.asking].some(away);
  const fresh = [...state.unseen].some(away);
  b.classList.toggle('has-dot', ask || fresh);
  b.classList.toggle('dot-ask', ask);
  b.setAttribute('aria-label', ask ? 'Menu – a chat is waiting for your answer' : fresh ? 'Menu – a chat has a new reply' : 'Menu');
  // decision 545: and on the Chats / Roleplay tab that holds it, so the dot on ☰ leads somewhere
  const rpOf = (id) => convIsRp(state.convs.find((c) => c.id === id));
  document.querySelectorAll('.mode-tab').forEach((t) => {
    const here = (id) => away(id) && rpOf(id) === (t.dataset.mode === 'rp');
    const a = [...state.asking].some(here);
    t.classList.toggle('has-dot', a || [...state.unseen].some(here));
    t.classList.toggle('dot-ask', a);
  });
}
function convItem(c, nested = false) {
  const item = el('div', 'conv-item' + (state.current?.id === c.id ? ' active' : '') + (c.archived ? ' archived' : '') + (nested ? ' in-folder' : ''));
  const title = el('button', 'conv-title');
  const shut = chatShut(c); // decision 610: neither its name nor who it is with
  title.append(shut ? el('span', 'conv-lock', '🔒') : isGroup(c) ? groupAvatar(groupMembers(c), 24) : avatarEl(chatPersona(c).avatar, 22), el('span', 'conv-name', chatTitle(c))); // the name is yours: its emoji stay
  if (state.asking.has(c.id)) title.append(el('i', 'ask-mark', '❓'), el('span', 'sr-only', 'waiting for your answer'));
  else if (state.runs.has(c.id)) title.append(el('i', 'run-spin', ''), Object.assign(el('span', 'sr-only', 'writing'), {}));
  else if (state.unseen.has(c.id) && state.current?.id !== c.id) title.append(el('i', 'unseen-dot', ''), el('span', 'sr-only', 'new reply'));
  if (c.pinned) title.append(el('i', 'pin-mark', '📌'));
  if (c.forkOf) {
    title.append(el('i', 'fork-mark', '🌿'));
    if (!shut) title.title = `Forked from “${titleById(c.forkOf.id, c.forkOf.title)}”`;
  } else if (c.startedFrom) {
    title.append(el('i', 'fork-mark', '↗'));
    if (!shut) title.title = `Started by the assistant in “${titleById(c.startedFrom.id, c.startedFrom.title)}”`;
  }
  const t = convTime(c);
  if (t) {
    const when = el('time', 'conv-time', shortTime(t));
    when.dateTime = new Date(t).toISOString();
    title.append(when);
  }
  title.onclick = () => {
    selectConv(c.id);
    openDrawer(false);
  };
  const more = el('button', 'conv-more', '⋮');
  more.setAttribute('aria-label', 'Chat options');
  more.onclick = (e) => {
    e.stopPropagation();
    openChatMenu(c, more, { compact: true });
  };
  item.append(title, more);
  return item;
}

/**
 * Roleplay and chats each remember their own selected model: leaving one keeps what was picked there, coming back
 * brings it back (a chat opened afterwards still selects its own last model).
 */
function swapModelFor(from, to) {
  if (from === to) return;
  const by = (state.settings.modelByMode ||= {});
  // Claude Code picked in the picker is remembered the same way (it is a choice for new chats, not a chat's own)
  by[from] = { model: state.settings.model || '', cc: state.settings.ccPick || null };
  const back = by[to];
  if (!back) return saveSettings(state.settings);
  if (back.model && state.models.some((m) => m.id === back.model)) state.settings.model = back.model;
  state.settings.ccPick = back.cc || null;
  saveSettings(state.settings);
  updateModelUI();
}

function setMode(mode, { fresh = true } = {}) {
  const from = appMode;
  listScroll[from] = $('#conv-list').scrollTop;
  setAppMode(mode === 'rp' ? 'rp' : 'chat');
  swapModelFor(from, appMode);
  if (pref('mode') !== appMode) setPref('mode', appMode);
  document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === appMode));
  $('#drawer-new').textContent = appMode === 'rp' ? '+ New roleplay' : '+ New chat';
  document.body.classList.toggle('mode-rp', appMode === 'rp');
  if (fresh && state.current && convIsRp(state.current) !== (appMode === 'rp')) newChat();
  if (from !== appMode) scrollBackTo = listScroll[appMode];
  renderConvList();
  hooks.renderQuickBar?.();
}
document.querySelectorAll('.mode-tab').forEach((t) => (t.onclick = () => setMode(t.dataset.mode)));

// ---------- search across all chats ----------
let convQuery = '';
let convSearchTimer;
$('#conv-search').addEventListener('input', () => {
  clearTimeout(convSearchTimer);
  convSearchTimer = setTimeout(() => {
    convQuery = $('#conv-search').value.trim();
    renderConvList();
  }, 150);
});
function snippetAround(text, i, len) {
  const a = Math.max(0, i - 40);
  const b = Math.min(text.length, i + len + 60);
  return { pre: (a > 0 ? '…' : '') + text.slice(a, i).replace(/\s+/g, ' '), hit: text.slice(i, i + len), post: text.slice(i + len, b).replace(/\s+/g, ' ') + (b < text.length ? '…' : '') };
}
// each message's text in lower case, made once (and again when it changes): every search made it again for every message
// of every chat, on each key (decision 258)
const lowered = new WeakMap();
function lowerOf(m) {
  const text = typeof m.content === 'string' ? m.content : '';
  const h = lowered.get(m);
  if (h && h.src === text) return h.low;
  const low = text.toLowerCase();
  lowered.set(m, { src: text, low });
  return low;
}
function renderConvSearch(list) {
  // a search goes over every chat: the ones not loaded yet are read first, then it is drawn again (decision 260)
  if (!allMessagesLoaded()) {
    const asked = convQuery;
    loadAllMessages().then(() => asked === convQuery && renderConvList());
  }
  const q = convQuery.toLowerCase();
  const results = [];
  for (const c of state.convs) {
    const shut = chatShut(c); // a locked chat is found by the name you gave it, not by what is in it (decision 610)
    const tHit = chatTitle(c, '').toLowerCase().includes(q);
    let first = null;
    let n = 0;
    for (const [mi, m] of (shut ? [] : c.messages || []).entries()) {
      const text = typeof m.content === 'string' ? m.content : '';
      const i = lowerOf(m).indexOf(q);
      if (i < 0) continue;
      n++;
      if (!first) first = { mi, ...snippetAround(text, i, q.length) };
    }
    if (tHit || n) results.push({ c, first, n, tHit });
  }
  // title hits first, then most recent
  results.sort((a, b) => b.tHit - a.tHit || b.c.updatedAt - a.c.updatedAt);
  // and, with smart memory, the chats that are about it in other words (shown under the word matches)
  if (hooks.semanticChats && convQuery.length >= 3) {
    const asked = convQuery;
    const box = el('div', 'meaning-hits');
    list.append(box);
    hooks
      .semanticChats(asked, 8)
      .then((hits) => {
        if (asked !== convQuery || !box.isConnected) return;
        const seen = new Set(results.map((r) => r.c.id));
        const more = hits.filter((h) => !seen.has(h.id)).slice(0, 6);
        if (!more.length) return;
        box.append(el('div', 'conv-section', '≈ About this, in other words'));
        for (const h of more) {
          const c = state.convs.find((x) => x.id === h.id);
          if (!c) continue;
          const b = el('button', 'search-hit-item');
          const head = el('div', 'search-hit-head');
          head.append(avatarEl(chatPersona(c).avatar, 20), el('b', null, c.title || 'New chat'), el('span', 'dim', convIsRp(c) ? '🎭' : '💬'));
          b.append(head, el('div', 'search-snip', h.snippet));
          b.onclick = () => {
            selectConv(c.id);
            openDrawer(false);
          };
          box.append(b);
        }
      })
      .catch((e) => asked === convQuery && box.isConnected && box.append(el('p', 'hint pad', `Only the words were searched – the search by meaning failed: ${e?.message || e}`)));
  }
  if (!results.length) return list.prepend(el('p', 'hint pad no-hits', `No chat says “${convQuery}”.`));
  const box0 = list.querySelector('.meaning-hits');
  const put = (x) => (box0 ? list.insertBefore(x, box0) : list.append(x));
  put(el('div', 'conv-section', `${results.length} chat${results.length === 1 ? '' : 's'}`));
  for (const r of results.slice(0, 80)) {
    const b = el('button', 'search-hit-item');
    const head = el('div', 'search-hit-head');
    head.append(chatShut(r.c) ? el('span', 'conv-lock', '🔒') : isGroup(r.c) ? groupAvatar(groupMembers(r.c), 20) : avatarEl(chatPersona(r.c).avatar, 20), el('b', null, chatTitle(r.c)), el('span', 'dim', `${convIsRp(r.c) ? '🎭' : '💬'}${r.n ? ` · ${r.n} match${r.n === 1 ? '' : 'es'}` : ''}${r.c.archived ? ' · archived' : ''}`));
    b.append(head);
    if (r.first) {
      const sn = el('div', 'search-snip');
      sn.append(document.createTextNode(r.first.pre), el('mark', null, r.first.hit), document.createTextNode(r.first.post));
      b.append(sn);
    }
    b.onclick = () => {
      selectConv(r.c.id);
      openDrawer(false);
      if (r.n) {
        $('#find-input').value = convQuery;
        setTimeout(openFind, 150);
      }
    };
    put(b);
  }
}

function renderConvList() {
  if (listHeld) return void (listStale = true);
  if (scrollBackTo != null) {
    const top = scrollBackTo;
    scrollBackTo = null;
    drawConvList();
    $('#conv-list').scrollTop = top;
    return;
  }
  drawConvList();
}
function drawConvList() {
  listStale = false;
  const list = $('#conv-list');
  list.innerHTML = '';
  listDay = new Date().toDateString();
  const mine = state.convs.filter((c) => convIsRp(c) === (appMode === 'rp'));
  if (convQuery) return renderConvSearch(list);
  const active = mine.filter((c) => !c.archived);
  const archived = mine.filter((c) => c.archived);
  const pinned = active.filter((c) => c.pinned).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
  const counts = { chat: state.convs.filter((c) => !c.archived && !convIsRp(c)).length, rp: state.convs.filter((c) => !c.archived && convIsRp(c)).length };
  document.querySelectorAll('.mode-tab').forEach((t) => (t.querySelector('.mode-count').textContent = counts[t.dataset.mode] || ''));
  if (!active.length && !archived.length && !folderList().length) {
    list.append(el('p', 'hint pad', appMode === 'rp' ? 'No roleplays yet. Pick a character on the right, or import a character card in 🎭 Personas.' : 'No chats yet.'));
    return;
  }
  if (pinned.length) {
    list.append(el('div', 'conv-section', '📌 Pinned'));
    pinned.forEach((c) => list.append(convItem(c)));
  }
  // folders (of this mode); a chat shows once: pinned first, then in its folder, otherwise under its time (Today, …)
  const folders = folderList();
  const inFolder = new Set();
  for (const f of folders) {
    const chats = active.filter((c) => !c.pinned && c.folderId === f.id);
    chats.forEach((c) => inFolder.add(c.id));
    list.append(folderHeader(f, chats));
    if (!f.collapsed) chats.forEach((c) => list.append(convItem(c, true)));
  }
  const rest = active.filter((c) => !c.pinned && !inFolder.has(c.id));
  // each time group is its own box, so its sticky header leaves with it (the next one pushes it up, no overlap)
  for (const g of groupConvs(rest)) {
    const box = el('div', 'conv-group');
    box.dataset.group = g.key;
    box.append(el('div', 'conv-section conv-when', g.label));
    g.items.forEach((c) => box.append(convItem(c)));
    list.append(box);
  }
  if (!active.length) list.append(el('p', 'hint pad', 'No active chats.'));
  if (archived.length) {
    const t = el('button', 'archived-toggle', `${showArchived ? '▾' : '▸'} Archived (${archived.length})`);
    t.onclick = () => {
      showArchived = !showArchived;
      renderConvList();
    };
    list.append(t);
    if (showArchived) archived.sort((a, b) => convTime(b) - convTime(a)).forEach((c) => list.append(convItem(c)));
  }
}

// ---------- folders ----------
const folderMode = () => (appMode === 'rp' ? 'rp' : 'chat');
const folderList = () => (state.settings.folders || []).filter((f) => (f.mode || 'chat') === folderMode());
const folderById = (id) => (state.settings.folders || []).find((f) => f.id === id);
function folderHeader(f, chats) {
  const count = chats.length;
  const row = el('div', 'folder-row');
  const t = el('button', 'folder-title');
  t.append(el('span', 'folder-caret', f.collapsed ? '▸' : '▾'), el('span', 'folder-name', `📁 ${f.name}`));
  // decision 545: a shut folder shows its chats' marks (a question, writing, a new reply), as an open one shows them on each chat
  const mark = el('span', 'folder-mark');
  const syncMark = () => {
    mark.replaceChildren();
    if (!f.collapsed) return;
    if (chats.some((c) => state.asking.has(c.id))) mark.append(el('i', 'ask-mark', '❓'), el('span', 'sr-only', 'a chat in it is waiting for your answer'));
    else if (chats.some((c) => state.runs.has(c.id))) mark.append(el('i', 'run-spin', ''), el('span', 'sr-only', 'a chat in it is writing'));
    else if (chats.some((c) => state.unseen.has(c.id) && state.current?.id !== c.id)) mark.append(el('i', 'unseen-dot', ''), el('span', 'sr-only', 'a chat in it has a new reply'));
  };
  syncMark();
  t.append(mark, el('span', 'folder-count', String(count)));
  // only this folder's rows go or come: the whole list was drawn again for one folder (decision 258)
  t.onclick = () => {
    f.collapsed = !f.collapsed;
    saveSettings(state.settings);
    if (!row.isConnected) return renderConvList();
    t.querySelector('.folder-caret').textContent = f.collapsed ? '▸' : '▾';
    syncMark();
    if (f.collapsed) while (row.nextElementSibling?.classList.contains('in-folder')) row.nextElementSibling.remove();
    else {
      const frag = document.createDocumentFragment();
      chats.forEach((c) => frag.append(convItem(c, true)));
      row.after(frag);
    }
  };
  const more = el('button', 'conv-more', '⋮');
  more.setAttribute('aria-label', 'Folder options');
  more.onclick = (e) => {
    e.stopPropagation();
    openFolderMenu(f);
  };
  row.append(t, more);
  return row;
}
let menuFolder = null;
function openFolderMenu(f) {
  menuFolder = f;
  $('#fm-title').textContent = `📁 ${f.name}`;
  $('#fm-actions').hidden = false;
  $('#fm-rename-box').hidden = $('#fm-setup-box').hidden = true;
  $('#fm-setup-now').textContent = folderSetUp(f) ? `– ${folderSetUp(f)}` : '';
  openSheet('#folder-menu', true);
}
async function newFolder(name, mode = folderMode()) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!n) return null;
  const f = { id: 'f_' + uid().slice(0, 8), name: n, mode, createdAt: Date.now() };
  (state.settings.folders ||= []).push(f);
  saveSettings(state.settings);
  return f;
}
$('#new-folder').onclick = () => {
  $('#nf-input').value = '';
  openSheet('#new-folder-sheet', true);
  $('#nf-input').focus();
};
$('#nf-create').onclick = async () => {
  const f = await newFolder($('#nf-input').value);
  if (!f) return toast('Give the folder a name');
  openSheet('#new-folder-sheet', false);
  renderConvList();
};
$('#nf-input').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), $('#nf-create').click()));
$('#fm-rename').onclick = () => {
  $('#fm-actions').hidden = true;
  $('#fm-rename-box').hidden = false;
  $('#fm-rename-input').value = menuFolder.name;
  $('#fm-rename-input').focus();
};
$('#fm-rename-save').onclick = () => {
  const v = $('#fm-rename-input').value.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!v) return toast('Enter a name');
  menuFolder.name = v;
  saveSettings(state.settings);
  openSheet('#folder-menu', false);
  renderConvList();
};
$('#fm-rename-cancel').onclick = () => {
  $('#fm-rename-box').hidden = true;
  $('#fm-actions').hidden = false;
};
$('#fm-new-chat').onclick = () => {
  const f = menuFolder;
  openSheet('#folder-menu', false);
  openDrawer(false);
  newChat({ folder: f });
  toast(`New chat in “${f.name}”`);
};
// decision 614: the folder's own instructions, and what a new chat in it starts with
$('#fm-setup').onclick = () => {
  const f = menuFolder;
  const rp = f.mode === 'rp';
  $('#fm-actions').hidden = true;
  $('#fm-setup-box').hidden = false;
  $('#fm-prompt').value = f.prompt || '';
  $('#fm-persona-label').textContent = rp ? 'New chats start with this character' : 'New chats start with this persona';
  const fill = (sel, rows, value) => {
    sel.replaceChildren(
      ...rows.map(([v, label]) => {
        const o = el('option', null, label);
        o.value = v;
        return o;
      }),
    );
    sel.value = rows.some(([v]) => v === value) ? value : '';
  };
  const people = state.settings.personas.filter((p) => !!rpPersonaFlag(p) === rp);
  fill($('#fm-persona'), [['', rp ? 'None – I pick one each time' : 'The usual one'], ...people.map((p) => [p.id, p.name])], f.personaId);
  fill($('#fm-model'), [['', 'The usual one'], ...modelRows(state.models, f.model)], f.model);
  $('#fm-files-row').hidden = rp; // a roleplay has no workspace of its own to share
  fill($('#fm-files'), [['', 'Each chat has its own'], ...(f.workspace && namedWs(f.workspace) ? [] : [['new', `Shared by the new chats here (“${f.name}”)`]]), ...namedWorkspaces().map((w) => [w.id, `In the workspace “${w.name}”`])], f.workspace);
  guardForm($('#fm-setup-box')); // Back asks before what you typed is thrown away
};
$('#fm-setup-cancel').onclick = () => {
  $('#fm-setup-box').hidden = true;
  $('#fm-actions').hidden = false;
};
$('#fm-setup-save').onclick = () => {
  const f = menuFolder;
  let workspace = f.mode === 'rp' ? '' : $('#fm-files').value;
  if (workspace === 'new') workspace = newWorkspace(f.name)?.id || '';
  if (setFolderUp(f, { prompt: $('#fm-prompt').value, personaId: $('#fm-persona').value, model: $('#fm-model').value, workspace })) saveSettings(state.settings);
  openSheet('#folder-menu', false);
  updateHeader();
  toast(folderSetUp(f) ? `“${f.name}”: ${folderSetUp(f)} set` : `“${f.name}” has nothing of its own now`);
};
$('#fm-delete').onclick = async () => {
  const f = menuFolder;
  const inside = state.convs.filter((c) => c.folderId === f.id);
  if (!confirm(`Delete the folder “${f.name}”? ${inside.length ? `Its ${inside.length} chat${inside.length === 1 ? '' : 's'} stay, just not in a folder.` : ''}`)) return;
  for (const c of inside) {
    delete c.folderId;
    await conversations.put(JSON.parse(JSON.stringify(c)));
  }
  if (state.current?.folderId === f.id) delete state.current.folderId;
  state.settings.folders = state.settings.folders.filter((x) => x.id !== f.id);
  saveSettings(state.settings);
  openSheet('#folder-menu', false);
  renderConvList();
};
// the chat menu: move to a folder
function renderFolderPicker() {
  const box = $('#cm-folder-list');
  box.innerHTML = '';
  const mode = convIsRp(menuConv) ? 'rp' : 'chat';
  const folders = (state.settings.folders || []).filter((f) => (f.mode || 'chat') === mode);
  for (const f of folders) {
    const b = el('button', 'menu-item' + (menuConv.folderId === f.id ? ' current' : ''), `${menuConv.folderId === f.id ? '✓ ' : ''}📁 ${f.name}`);
    b.onclick = () => moveToFolder(f.id);
    box.append(b);
  }
  if (menuConv.folderId && folderById(menuConv.folderId)) {
    const b = el('button', 'menu-item', '✕ Remove from its folder');
    b.onclick = () => moveToFolder(null);
    box.append(b);
  }
  if (!folders.length) box.append(el('p', 'hint', 'No folders yet – make one below.'));
}
async function moveToFolder(id) {
  const c = menuConv;
  if (id) c.folderId = id;
  else delete c.folderId;
  openSheet('#chat-menu', false);
  if (isSaved(c)) await saveConv(c);
  else renderConvList();
  toast(id ? `Moved to “${folderById(id)?.name}”` : 'Removed from its folder');
}
$('#cm-folder').onclick = () => {
  $('#cm-actions').hidden = true;
  $('#cm-folder-box').hidden = false;
  $('#cm-folder-new').value = '';
  renderFolderPicker();
};
$('#cm-folder-add').onclick = async () => {
  const f = await newFolder($('#cm-folder-new').value, convIsRp(menuConv) ? 'rp' : 'chat');
  if (!f) return toast('Give the folder a name');
  moveToFolder(f.id);
};
$('#cm-folder-cancel').onclick = () => {
  $('#cm-folder-box').hidden = true;
  $('#cm-actions').hidden = false;
};

// ---------- chat menu: rename / auto-name / archive / delete ----------
let menuConv = null;
let lastAnchor = null;
function openChatMenu(c, anchor = null, opts = {}) {
  if (!c) return;
  // the menu's actions (fork, export, auto-name, compact…) need the chat's messages: read first if not loaded (260)
  if (!messagesLoaded(c)) return void loadMessages(c).then(() => messagesLoaded(c) && openChatMenu(c, anchor, opts));
  if (chatShut(c)) return void openShut(c, { menu: true }).then((ok) => ok && openChatMenu(c, anchor, opts)); // decision 610
  const { compact = false } = opts;
  // from the side menu only the chat-list actions (pin, rename, folder, fork, archive, delete); the chat's own ⋮ has everything
  if (compact) $('#chat-menu').dataset.compact = '1';
  else delete $('#chat-menu').dataset.compact;
  lastAnchor = anchor;
  menuConv = c;
  const saved = state.convs.some((x) => x.id === c.id);
  $('#cm-title').textContent = c.title || 'New chat';
  const label = (id, text) => ($(id).querySelector('.cm-label').textContent = text);
  label('#cm-archive', c.archived ? 'Unarchive' : 'Archive');
  label('#cm-pin', c.pinned ? 'Unpin' : 'Pin');
  $('#cm-pin').title = c.pinned ? 'Unpin this chat' : 'Pin to the top of the list';
  $('#cm-pin').disabled = !saved || !!c.archived;
  $('#cm-archive').disabled = !saved;
  $('#cm-delete').disabled = !saved;
  $('#cm-rename-ai').disabled = !c.messages?.some((m) => m.role === 'assistant' && m.content);
  $('#cm-compact').disabled = (c.messages?.length || 0) - (c.summary?.upto || 0) < 6;
  $('#cm-to-persona').hidden = !convIsRp(c) || isGroup(c);
  // the pictures drawn in replies (decision 451): a roleplay's, or a chat that has some – not every agent chat
  $('#cm-gallery').hidden = !convIsRp(c) && !c.messages?.some((m) => m.pics && Object.keys(m.pics).length);
  label('#cm-to-persona', `Make a chat persona from ${chatPersona(c).name}`);
  $('#cm-rename-box').hidden = true;
  $('#cm-folder-box').hidden = true;
  $('#cm-export-box').hidden = true;
  label('#cm-folder', c.folderId && folderById(c.folderId) ? `Folder: ${folderById(c.folderId).name}…` : 'Move to a folder…');
  $('#cm-new-here').hidden = convIsRp(c) || !saved;
  $('#cm-workspace').hidden = convIsRp(c) || c.id !== state.current?.id; // the sheet is the open chat's
  $('#cm-character').hidden = isGroup(c);
  $('#cm-lock').hidden = !saved || (!c.locked && !canLock());
  label('#cm-lock', c.locked ? 'Remove the lock' : 'Lock this chat…');
  $('#cm-stage').hidden = !convIsRp(c) && !c.stageId; // decision 575: for roleplays (one set before can still be taken off)
  $('#cm-more-list').hidden = true;
  $('#cm-more').setAttribute('aria-expanded', 'false');
  $('#cm-export').disabled = !c.messages?.some((m) => !m.greeting);
  hooks.modMenu?.(c, compact); // decision 583
  $('#cm-actions').hidden = false;
  openSheet('#chat-menu', true);
  placeMenu(anchor);
}
/** The menu is a small popover under the button that opened it (or in the corner), not a full-width sheet. */
function placeMenu(anchor) {
  const card = $('#chat-menu .sheet-card');
  const W = Math.min(296, window.innerWidth - 16);
  card.style.width = W + 'px';
  const r = anchor?.getBoundingClientRect?.() || { right: window.innerWidth - 8, bottom: 56 };
  card.style.left = Math.max(8, Math.min(window.innerWidth - W - 8, r.right - W)) + 'px';
  card.style.top = Math.max(8, r.bottom + 6) + 'px';
  requestAnimationFrame(() => {
    const h = card.getBoundingClientRect().height;
    const room = window.innerHeight - 12;
    if (parseFloat(card.style.top) + h > room) card.style.top = Math.max(8, room - h) + 'px';
  });
}
$('#cm-more').onclick = () => {
  const open = $('#cm-more-list').hidden;
  $('#cm-more-list').hidden = !open;
  $('#cm-more').setAttribute('aria-expanded', String(open));
  $('#cm-more .cm-chev').textContent = open ? '▴' : '▾';
  if (open) setTimeout(() => $('#cm-more-list').scrollIntoView({ block: 'nearest' }), 30);
  placeMenu(lastAnchor);
};
// shortcuts to the screens that have their own page (the chat has to be the one on screen)
const goTo = (fn) => () => {
  openSheet('#chat-menu', false);
  if (menuConv && state.current?.id !== menuConv.id) selectConv(menuConv.id);
  fn();
};
$('#cm-settings').onclick = goTo(() => hooks.openChatSheet?.());
$('#cm-character').onclick = goTo(() => hooks.openPersonaEditor?.(chatPersona(state.current)?.id));
$('#cm-memory').onclick = goTo(() => hooks.openMemory?.(chatPersona(state.current)?.id));
const isSaved = (c) => state.convs.some((x) => x.id === c.id);
async function saveConv(c) {
  await conversations.put(JSON.parse(JSON.stringify(c)));
  renderConvList();
  if (state.current?.id === c.id) updateHeader();
}
$('#cm-rename').onclick = () => {
  $('#cm-actions').hidden = true;
  $('#cm-rename-box').hidden = false;
  const i = $('#cm-rename-input');
  i.value = menuConv.title || '';
  i.focus();
  i.select();
};
$('#cm-rename-save').onclick = async () => {
  const v = $('#cm-rename-input').value.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!v) return toast('Enter a name');
  menuConv.title = v;
  menuConv.titleSource = 'user';
  openSheet('#chat-menu', false);
  if (isSaved(menuConv)) await saveConv(menuConv);
  else updateHeader();
  toast('Renamed');
};
$('#cm-rename-input').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), $('#cm-rename-save').click()));
$('#cm-rename-cancel').onclick = () => {
  $('#cm-rename-box').hidden = true;
  $('#cm-actions').hidden = false;
};
// decision 537 (owner: "rename it with AI move it to rename … inside there will be like a star symbol"): ✨ in the
// name box suggests a name – put in the box, saved with Save like a typed one (it was its own menu item, saved at once)
$('#cm-rename-ai').onclick = async () => {
  const c = menuConv;
  const b = $('#cm-rename-ai');
  const i = $('#cm-rename-input');
  if (!c || b.classList.contains('busy')) return;
  b.classList.add('busy');
  b.disabled = true;
  const before = i.placeholder;
  i.placeholder = 'Thinking of a name…';
  try {
    const t = await suggestTitle(c);
    if (menuConv !== c || $('#cm-rename-box').hidden) return; // closed meanwhile
    if (!t) return toast('Could not create a name');
    i.value = t;
    i.focus();
    i.select();
  } finally {
    b.classList.remove('busy');
    b.disabled = false;
    i.placeholder = before;
  }
};
$('#cm-fork').onclick = async () => {
  const c = menuConv;
  openSheet('#chat-menu', false);
  if (!c || !c.messages?.some((m) => !m.greeting)) return toast('Nothing to fork yet');
  if (state.current?.id === c.id) await persist();
  openDrawer(false);
  hooks.forkChat?.(c);
};
$('#cm-pin').onclick = async () => {
  const c = menuConv;
  c.pinned = !c.pinned || undefined;
  c.pinnedAt = c.pinned ? Date.now() : undefined;
  openSheet('#chat-menu', false);
  await saveConv(c);
  toast(c.pinned ? 'Pinned' : 'Unpinned');
};
$('#cm-archive').onclick = async () => {
  const c = menuConv;
  c.archived = !c.archived;
  openSheet('#chat-menu', false);
  await saveConv(c);
  if (c.archived && state.current?.id === c.id) newChat();
  toast(c.archived ? 'Chat archived – find it under “Archived” in the menu' : 'Chat restored');
};
// decision 610: 🔒 its content waits for the fingerprint – not shown, not found, not read by other chats
$('#cm-lock').onclick = async () => {
  const c = menuConv;
  openSheet('#chat-menu', false);
  if (!(await toggleChatLock(c))) return;
  if (c.locked) {
    vectors.remove(c.id).catch(() => {}); // the search index holds pieces of it
    hooks.clearAskNotification?.(c.id); // and so does a notification that is still up
  }
  await saveConv(c);
  if (state.current?.id === c.id) shutOthers(); // the phone knows a locked chat is on the screen now, or no longer
  hooks.lockChanged();
  toast(c.locked ? (state.current?.id === c.id ? 'Locked – it asks for your fingerprint the next time you open it' : 'Locked') : 'The lock is off');
};
hooks.lockChanged = () => {
  if (menuConv && chatShut(menuConv)) openSheet('#chat-menu', false);
  hooks.filesLocked?.(); // Files on a locked chat, and its file on screen (decision 650)
  hooks.closeShutPreview?.();
  convListChanged();
  updateShortcuts();
  hooks.syncWakePlan?.(); // what Android says when it could not run a task
  hooks.refreshWork?.();
  hooks.syncWidgets?.(); // the home screen (decision 616)
};
/** A roleplay's memories belong to that chat: deleting the chat deletes them. */
function forgetChatMemories(convId) {
  const before = state.settings.memories.length;
  state.settings.memories = state.settings.memories.filter((m) => m.conv !== convId);
  if (state.settings.memories.length !== before) saveSettings(state.settings);
}
// ---------- export a chat / import chats (Chronicle .json, SillyTavern .jsonl) ----------
$('#cm-export').onclick = () => {
  $('#cm-actions').hidden = true;
  $('#cm-export-box').hidden = false;
};
function exportNames(c) {
  const userN = (state.settings.userPersonas.find((u) => u.id === c.userPersonaId) || state.settings.userPersonas.find((u) => u.id === state.settings.defaultUserPersonaId) || state.settings.userPersonas[0])?.name || 'User';
  const nameOf = (m) => personaById(m.personaId)?.name || chatPersona(c).name;
  const character = isGroup(c) ? c.group.name || groupMembers(c).map((p) => p.name).join(', ') : chatPersona(c).name;
  return { user: userN, nameOf, character };
}
async function exportChat(kind) {
  const c = menuConv;
  const n = exportNames(c);
  const base = (c.title || n.character || 'chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50) || 'chat';
  if (kind === 'json') {
    openSheet('#chat-menu', false);
    try {
      await shareBytes(`${base}.chronicle.json`, new TextEncoder().encode(JSON.stringify(await chronicleExport(c))));
    } catch (e) {
      if (!/cancel/i.test(e?.message || '')) toast('Export failed: ' + e.message);
    }
    return;
  }
  if (kind === 'html') {
    // an illustrated page (decision 416): the pictures drawn in the chat in place, inside the one file
    openSheet('#chat-menu', false);
    await loadMessages(c)?.catch?.(() => {});
    try {
      await shareBytes(`${base}.html`, new TextEncoder().encode(chatHtml({ ...c, messages: await withPicData(c.messages) }, { title: c.title || n.character, user: n.user, nameOf: n.nameOf })));
    } catch (e) {
      if (!/cancel/i.test(e?.message || '')) toast('Export failed: ' + e.message);
    }
    return;
  }
  let text = kind === 'st' ? toStChat(c, n) : toReadable(c, { title: c.title || n.character, user: n.user, nameOf: n.nameOf, markdown: kind === 'md' });
  if (kind !== 'st' && text.includes('```map')) {
    // a map is a path into the chat's files: outside the app it is written out as the list of its places
    const files = (await getWorkspace(c.id).catch(() => null))?.files || {};
    text = expandMapBlocks(text, (p) => (files[p] ? new TextDecoder().decode(files[p].data) : null));
  }
  if (kind !== 'st') text = expandCardBlocks(expandChartBlocks(text)); // a chart's numbers as a table, cards as questions and answers (decision 616)
  openSheet('#chat-menu', false);
  try {
    await shareBytes(`${base}.${kind === 'st' ? 'jsonl' : kind}`, new TextEncoder().encode(text));
  } catch (e) {
    if (!/cancel/i.test(e?.message || '')) toast('Export failed: ' + e.message);
  }
}
$('#cm-export-md').onclick = () => exportChat('md');
$('#cm-export-html').onclick = () => exportChat('html');
$('#cm-gallery').onclick = () => {
  const c = menuConv;
  openSheet('#chat-menu', false);
  hooks.openGallery?.(c);
};
$('#cm-export-txt').onclick = () => exportChat('txt');
$('#cm-export-st').onclick = () => exportChat('st');
$('#cm-export-json').onclick = () => exportChat('json');

/** A chat as its Chronicle file (decision 516: Settings › Storage moving it out): { name, bytes }; it imports back. */
export async function chatFile(c) {
  await loadMessages(c)?.catch?.(() => {});
  const n = exportNames(c);
  const base = (c.title || n.character || 'chat').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 50) || 'chat';
  return { name: `${base}-${String(c.id).slice(0, 8)}.chronicle.json`, bytes: new TextEncoder().encode(JSON.stringify(await chronicleExport(c))) };
}

/** The Chronicle file of a chat: the chat with copies of its characters (and their pictures), you and its lorebooks. */
async function chronicleExport(c) {
  const pics = {};
  for (const id of chatPersonaIds(c)) if (personaById(id)?.hasArt) pics[id] = await art.get(id).catch(() => null);
  const s = state.settings;
  // the chat's pictures inside the file again (decision 486: kept apart on this phone, a file must carry them)
  return buildChatExport({ ...c, messages: await withPicData(c.messages) }, { personas: s.personas, userPersonas: s.userPersonas, defaultUserPersonaId: s.defaultUserPersonaId, lorebooks: s.lorebooks, art: pics, memories: s.memories, app: 'Chronicle' });
}

/** Import a Chronicle chat file: characters that are not on this phone are made from the copy inside it. */
export async function importChronicleChat(text, { choices = {} } = {}) {
  const data = parseChatExport(text);
  const s = state.settings;
  const plan = planChatImport(data, { choices, personas: s.personas, userPersonas: s.userPersonas, lorebooks: (s.lorebooks ||= []), newId: uid, newPersonaId, newMemoryId: () => 'm_' + uid().replace(/-/g, '').slice(0, 10) });
  for (const a of plan.art) await art.put(a.id, a.dataUrl).catch(() => {});
  s.personas.push(...plan.addPersonas);
  // you chose the file's version of a character that is here (decision 614): the text it had stays under its History
  for (const p of plan.replacePersonas) {
    const i = s.personas.findIndex((x) => x.id === p.id);
    if (i >= 0) s.personas[i] = { ...p, history: withHistory(s.personas[i]) };
  }
  s.userPersonas.push(...plan.addUserPersonas);
  s.lorebooks.push(...plan.addLorebooks);
  if (plan.memories.length) (s.memories ||= []).push(...plan.memories);
  if (plan.replacePersonas.length || plan.addPersonas.length || plan.addUserPersonas.length || plan.addLorebooks.length || plan.memories.length) saveSettings(s);
  await conversations.put(plan.conv);
  return { conv: plan.conv, made: [], added: plan.made };
}
async function importChatFile(file, forPersona = null) {
  const text = await file.text();
  const kind = detectChatFile(text);
  if (kind === 'chronicle') {
    const r = await importChronicleChat(text, { choices: await askChanged(parseChatExport(text), {}) });
    // from a character's page: the chat is this character's (a group chat keeps its members)
    if (forPersona && r.conv && !r.conv.group?.members?.length && r.conv.personaId !== forPersona.id) {
      r.conv.personaId = forPersona.id;
      await conversations.put(r.conv);
    }
    return r;
  }
  if (kind === 'st' || /\.jsonl$/i.test(file.name)) return importStChat(file, forPersona);
  throw new Error(/^\s*\{/.test(text) ? 'not a chat file (a character card? import it in 🎭 Personas)' : 'not a Chronicle (.json) or SillyTavern (.jsonl) chat');
}

/** Import a SillyTavern chat: characters are matched by name (a placeholder is made if there's none). */
async function importStChat(file, forPersona = null) {
  const c = parseStChat(await file.text());
  const made = [];
  const lower = (s) => String(s || '').trim().toLowerCase();
  const personaFor = (name) => {
    // from a character's page: the chat's character is that one, whatever the file calls it
    if (forPersona && lower(name) === lower(c.character)) return forPersona;
    let p = state.settings.personas.find((x) => lower(x.name) === lower(name)) || state.settings.personas.find((x) => lower(x.name).split(/\s+/)[0] === lower(name).split(/\s+/)[0]);
    if (!p) {
      p = { id: newPersonaId(), name, avatar: { emoji: '🎭', bg: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] }, description: 'From a SillyTavern chat – import its card to give it a full character', prompt: `You are ${name}.`, rp: true };
      state.settings.personas.push(p);
      made.push(name);
    }
    return p;
  };
  const members = (c.characters.length ? c.characters : [c.character]).map(personaFor);
  const conv = {
    id: uid(),
    title: `${c.character} (imported)`.slice(0, 80),
    titleSource: 'user',
    createdAt: c.created || c.messages[0]?.at || Date.now(),
    updatedAt: Date.now(),
    personaId: members[0].id,
    messages: c.messages.map((m) => {
      if (m.role === 'user') return { role: 'user', content: m.content, at: m.at };
      const pid = personaFor(m.name || c.character).id;
      return { role: 'assistant', content: m.content, at: m.at, personaId: pid, model: '', ...(m.swipes ? { alts: m.swipes.map((s) => ({ content: s, personaId: pid })), altIndex: m.swipeIndex } : {}) };
    }),
  };
  if (members.length > 1) conv.group = { members: members.map((p) => p.id), mode: 'auto', name: '', scenario: '' };
  if (made.length) saveSettings(state.settings);
  await conversations.put(conv);
  return { conv, made };
}
// ⤵ Import chat on a character's page: the chats picked next are that character's (Import chats… in Settings: nobody's)
let importFor = null;
hooks.importChatFor = (p, wait = false) => {
  importFor = p;
  if (!wait) $('#st-file').click();
};
hooks.menuChat = () => menuConv;
$('#st-file').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const forPersona = importFor;
  importFor = null;
  let last = null;
  let n = 0;
  const made = new Set();
  const added = new Set();
  for (const f of files) {
    try {
      if (await hooks.importMoved(f)) continue; // a .zip of chats, or another app's export (decision 614): it says itself what came in
      const r = await importChatFile(f, forPersona);
      last = r.conv;
      n++;
      r.made.forEach((x) => made.add(x));
      (r.added || []).forEach((x) => added.add(x));
    } catch (err) {
      toast(`${f.name}: ${err.message}`, 5000);
    }
  }
  if (!last) return;
  await loadConvs();
  document.querySelectorAll('.sheet.open').forEach((x) => openSheet('#' + x.id, false));
  openDrawer(false);
  selectConv(last.id); // also switches to its side (💬 Chats or 🎭 Roleplay)
  const notes = [added.size ? `added ${[...added].join(', ')} from the file` : '', made.size ? `no character called ${[...made].join(', ')} yet, so a placeholder was made (import the card to replace it)` : ''].filter(Boolean);
  toast(`Imported ${n > 1 ? `${n} chats` : `“${last.title}”`}${notes.length ? ` – ${notes.join('; ')}` : ''}`, 6000);
};

// ---------- decision 546: chats that work in another chat's workspace ----------
const chatOf = (id) => (state.current?.id === id ? state.current : (state.convs || []).find((c) => c.id === id));
// conv.workspace: the id of the workspace the chat works in (another chat's id); none = its own
setWorkspaceOf((id) => chatOf(id)?.workspace || id);
/** The other chats working in a workspace (its owner included when it is another chat). */
export const chatsIn = (key, but = '') => (state.convs || []).filter((c) => c.id !== but && !deleted.has(c.id) && wsKey(c.id) === key);
/** Decision 547: workspaces you made yourself, not begun by a chat: state.settings.workspaces [{ id, name, createdAt }]. */
export const namedWorkspaces = () => state.settings.workspaces || [];
export const namedWs = (key) => namedWorkspaces().find((w) => w.id === key) || null;
const wsName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
/** A new workspace of your own, by name. → it, or null without a name */
export function newWorkspace(name) {
  const n = wsName(name);
  if (!n) return null;
  const w = { id: 'ws-' + uid(), name: n, createdAt: Date.now() };
  (state.settings.workspaces ||= []).push(w);
  saveSettings(state.settings);
  return w;
}
export function renameWorkspace(key, name) {
  const w = namedWs(key);
  const n = wsName(name);
  if (!w || !n) return false;
  w.name = n;
  saveSettings(state.settings);
  return true;
}
/** A workspace of your own goes, with its files and history; the chats in it go back to their own. */
export async function removeWorkspace(key) {
  if (!namedWs(key)) return;
  for (const c of chatsIn(key)) {
    delete c.workspace;
    if (isSaved(c)) await saveConv(c);
  }
  if (state.current?.workspace === key) delete state.current.workspace;
  state.settings.workspaces = namedWorkspaces().filter((w) => w.id !== key);
  saveSettings(state.settings);
  gitData.remove(key).catch(() => {});
  hooks.forgetClaudeChats?.([key]);
  await deleteWorkspace(key);
}
/** What a workspace is called: its name when you made it, after the chat it began in, else after a chat that works in it. */
export function wsLabel(key) {
  if (namedWs(key)) return namedWs(key).name;
  const own = chatOf(key);
  if (own && !deleted.has(key)) return chatTitle(own);
  const user = chatsIn(key)[0];
  return user ? `${chatTitle(user)} (shared)` : 'a deleted chat';
}
/** Work in a workspace: another chat's (its key), or '' for the chat's own. The files stay where they are. */
export async function useWorkspace(conv, key) {
  const to = key && key !== conv.id ? key : ''; // the workspace picked, not where the chat of that id works now (559)
  if ((conv.workspace || '') === to) return;
  if (to) conv.workspace = to;
  else delete conv.workspace;
  hooks.workspaceChanged?.(conv);
  if (isSaved(conv)) await saveConv(conv);
  updateFilesChip();
}
hooks.useWorkspace = useWorkspace;
$('#cm-new-here').onclick = () => {
  const key = wsKey(menuConv.id);
  openSheet('#chat-menu', false);
  newChat({ focus: true });
  useWorkspace(state.current, key);
  openDrawer(false);
  toast(namedWs(key) ? `New chat in “${wsLabel(key)}”` : `New chat in the workspace of “${wsLabel(key)}”`);
};

// decision 547: the files sheet, and its workspace line, also when the chat has no files yet (the 📁 chip is hidden then)
$('#cm-workspace').onclick = () => {
  openSheet('#chat-menu', false);
  hooks.openFiles?.();
};

$('#cm-delete').onclick = async () => {
  const c = menuConv;
  const others = chatsIn(c.id, c.id).length;
  if (!confirm(`Delete “${chatTitle(c, 'New chat')}”? ${others ? `Its files stay: ${others} other chat${others === 1 ? ' works' : 's work'} in them.` : 'This also deletes its files.'}${c.locked ? ' Its pictures in the Image Studio’s history go too.' : ''}`)) return;
  openSheet('#chat-menu', false);
  await deleteChat(c);
  toast('Chat deleted');
};
/** A chat and everything that is its own (also from Settings › Storage, decision 514). The caller asks first. */
export async function deleteChat(c, { reload = true } = {}) {
  markDeleted(c.id);
  if (c.locked) hooks.lockedGone?.(c); // its pictures in the picture history (decision 619)
  hooks.clearAskNotification?.(c.id); // a notification with its text goes too (decision 596)
  // a Claude Code / PC agent chat: its session goes too (in Claude Code each one is a running process)
  if (c.acp?.sessionId) hooks.acpCloseSession?.(c.acp.agentId, c.acp.sessionId, c);
  // decision 516: and the phone's Claude Code's folder for it (~/.claude/projects/-chats-<id>), its sessions' history
  // decision 546: its workspace stays while other chats work in it (and so does Claude Code's folder for it)
  const shared = chatsIn(c.id, c.id).length > 0;
  if (!shared) hooks.forgetClaudeChats?.([c.id]);
  await conversations.remove(c.id);
  vectors.remove(c.id).catch(() => {}); // its search index goes with it
  forgetKeptChats(); // and what an on-device model kept of it
  if (!shared) {
    gitData.remove(c.id).catch(() => {}); // and its files' git history (decision 511: kept for good, and in exports)
    deleteWorkspace(c.id);
  }
  forgetChatMemories(c.id);
  // its living lorebook (decision 290) is the chat's own: it goes with it
  if (state.settings.lorebooks?.some((b) => b.chatId === c.id)) {
    state.settings.lorebooks = state.settings.lorebooks.filter((b) => b.chatId !== c.id);
    saveSettings(state.settings);
  }
  if (state.current?.id === c.id) newChat();
  if (reload) await loadConvs();
}
const syncBrowserBtn = () => { $('#browser-view-btn').hidden = !browserOpen(state.current?.id); };
hooks.syncBrowserBtn = syncBrowserBtn;
onBrowserChange(syncBrowserBtn);
$('#browser-view-btn').onclick = async () => { if (!(await viewBrowser(state.current?.id))) toast('No browser page is open in this chat.'); };
$('#chat-more-btn').onclick = () => openChatMenu(state.current, $('#chat-more-btn'));
$('#cm-to-persona').onclick = () => {
  openSheet('#chat-menu', false);
  makeChatPersona(chatPersona(menuConv), menuConv.messages.some((m) => !m.greeting) ? menuConv : null);
};
$('#cm-compact').onclick = () => {
  openSheet('#chat-menu', false);
  if (menuConv !== state.current) selectConv(menuConv.id);
  compactNow();
};
$('#cm-find').onclick = () => {
  openSheet('#chat-menu', false);
  if (menuConv !== state.current) selectConv(menuConv.id);
  openFind();
};
$('#cm-inspect').onclick = () => {
  openSheet('#chat-menu', false);
  if (menuConv !== state.current) selectConv(menuConv.id);
  openInspector();
};
$('#ctx-inspect').onclick = () => {
  openSheet('#ctx-sheet', false);
  openInspector();
};
$('#ctx-compact').onclick = () => {
  openSheet('#ctx-sheet', false);
  compactNow();
};
/** Compact the open chat: a Claude Code or PC-agent chat compacts its own context (its /compact, sent as a message). */
function compactNow() {
  if (hooks.phoneAgentName?.(state.current) === 'Antigravity') return toast('Antigravity keeps its own context and compacts it by itself');
  if (hooks.agentContext?.()) return hooks.sendClaudeCommand?.('compact');
  return compactChat(state.current, { keep: 4 });
}

// ---------- automatic chat names from the chat's model ----------
function cleanTitle(t) {
  return withoutThoughts(t) // <think> and Gemma 4's thought channel (decision 341 review)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)[0]
    ?.replace(/^(title|name)\s*[:：-]\s*/i, '')
    .replace(/^["'“”‘’*#`\s]+|["'“”‘’*`.\s]+$/g, '')
    .slice(0, 70);
}

/** Ask the chat's model for a title. force = also when one exists (but never over a user's own name unless forced). */
async function autoTitle(conv, force = false) {
  if (!force && (conv.titleSource === 'user' || conv.titleSource === 'auto')) return false;
  const t = await suggestTitle(conv);
  if (!t || (conv.titleSource === 'user' && !force)) return false;
  conv.title = t;
  conv.titleSource = 'auto';
  if (isSaved(conv)) await saveConv(conv);
  return true;
}
/** A name for the chat from its first exchange, or null (no reply yet, no model that can be asked, an error). */
function suggestTitle(conv) {
  const user = conv.messages.find((m) => m.role === 'user');
  const reply = conv.messages.find((m) => m.role === 'assistant' && m.content);
  // a Claude Code chat names itself with Claude Code (decision 400)
  const model = hooks.ccJobModel?.(conv) || conv.model || state.settings.model;
  if (!user || !reply || !canCallModel(state.settings, state.models, model)) return Promise.resolve(null); // decision 391
  const userText = [user.content, ...(user.files || []).map((f) => `[file: ${f.name}]`), user.images?.length ? '[image]' : ''].filter(Boolean).join('\n');
  return new Promise((resolve) => {
    let out = '';
    streamChat(
      state.settings,
      {
        model,
        sessionId: conv.id + '-title',
        temperature: 0.3,
        messages: [
          { role: 'system', content: P('title') },
          { role: 'user', content: `USER: ${userText.slice(0, 2000)}\n\nASSISTANT: ${reply.content.slice(0, 1200)}\n\nTitle:` },
        ],
      },
      {
        onContent: (t) => (out += t),
        onReasoning: () => {},
        onDone: () => resolve(cleanTitle(out) || null),
        onError: () => resolve(null),
      },
    );
  });
}

/** A fresh chat. The keyboard only opens when you asked for a new chat yourself (not when switching tabs or at start-up). */
/** A hint put in the message box for one chat (decision 471: "Ask about the recording…"): gone in any other chat. */
export function dropChatPlaceholder() {
  const input = document.getElementById('input');
  if (!input?.dataset.placeholderFor || input.dataset.placeholderFor === state.current?.id) return;
  input.placeholder = 'Message…';
  delete input.dataset.placeholderFor;
}
// ---------- 👻 temporary chats (decision 588) ----------
// Never saved (store.js refuses them) nor listed, nothing learned from them. Leaving one deletes what it made on the side:
// its files, its Claude Code session, its lorebook. If Android closes the app meanwhile, that happens at the next start.
/** Leaving a chat: an ordinary one keeps its draft and its place, a temporary one ends here. */
function leaving(c, next) {
  if (!c?.temp) return hooks.leaveChat?.(c), next();
  hooks.dropDraft?.();
  next();
  endTemp(c);
}
function endTemp(c) {
  setTempIds(tempIds().filter((x) => x !== c.id));
  if (deleted.has(c.id)) return; // it was deleted: that brought us here
  deleteChat(c, { reload: false }).catch(() => {});
}
setTimeout(() => {
  const left = tempIds().filter((id) => id !== state.current?.id);
  setTempIds(tempIds().filter((id) => !left.includes(id)));
  for (const id of left) deleteChat({ id }, { reload: false }).catch(() => {});
}, 4000);
/** Keep a temporary chat after all: from now on an ordinary one. Its memory stays off, as it was written. */
export async function keepTemp(c = state.current) {
  if (!c?.temp) return;
  delete c.temp;
  keptTemp(c.id);
  updateHeader();
  await persist(c);
  if (c === state.current) renderMessages();
  toast(c.messages.some((m) => !m.greeting) ? 'Kept – it is in your chats now. Its memory stays off (This chat)' : 'An ordinary chat now');
}
$('#temp-keep').onclick = () => keepTemp();
$('#drawer-temp').onclick = () => {
  newChat({ focus: true, temp: true });
  openDrawer(false);
};
hooks.syncTemp = () => {
  $('#temp-bar').hidden = !state.current?.temp;
  // Antigravity and Codex keep each session in a history of their own, which the app does not touch (decisions 589, 644)
  const a = hooks.phoneAgentOf?.(state.current)?.name;
  const says = a ? `👻 Temporary chat – not saved here, but ${a} keeps it in its own history` : '👻 Temporary chat – not saved, gone when you leave it';
  const line = $('#temp-bar span');
  if (line.dataset.says !== says) line.textContent = line.dataset.says = says; // not each time: its emoji is drawn as an icon
};

function newChat(opts = {}) {
  leaving(state.current, () => startChat(opts));
}
function startChat({ focus = false, temp = false, folder = null }) {
  hooks.stopForeground?.(state.current); // a reply that is still writing carries on in the background
  if (typeof setEditing === 'function') setEditing(null);
  $('#usage').textContent = '';
  state.current = { id: uid(), title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: [], personaId: defaultPersona().id, ...(temp ? { temp: true, noMemory: true } : {}) };
  // decision 614: in a folder it starts with what the folder has set up
  const start = folderStart(folder, { personas: state.settings.personas, models: state.models, workspaces: namedWorkspaces(), isRp: rpPersonaFlag });
  if (folder) Object.assign(state.current, { folderId: folder.id }, start);
  if (temp) setTempIds([...tempIds(), state.current.id]);
  dropChatPlaceholder();
  // ⚡ Bypass for new chats (Settings › Tools & agent) – agent chats only: a roleplay has no tools to run unasked
  if (pref('bypassDefault') === true && appMode !== 'rp') state.current.permMode = 'bypass';
  shutOthers();
  hooks.syncRuns?.();
  openSheet('#settings-sheet', false);
  // roleplay: start on the character grid (like Chats); the greeting appears once you pick someone
  if (appMode !== 'rp' || start.personaId) addGreeting(state.current);
  updateHeader();
  hooks.updateModelUI?.(); // a Claude Code chat before: the button shows what this one will use (decision 165)
  updateToolsChip();
  updateFilesChip();
  if (start.workspace) getWorkspace(state.current.id).catch(() => {}).then(updateFilesChip); // the folder's shared files
  renderMessages();
  renderConvList();
  if (focus && appMode !== 'rp') $('#input').focus(); // a roleplay starts on the character grid
}

function selectConv(id) {
  hooks.closeWho?.(); // decision 523: who's who belongs to the chat it was opened in
  const c0 = state.convs.find((x) => x.id === id);
  // a locked chat: the fingerprint first (decision 610) – every way to a chat goes through here
  if (c0 && chatShut(c0)) return openShut(c0).then((ok) => (ok ? selectConv(id) : undefined));
  // its messages first, if they are not loaded yet (decision 260)
  if (c0 && !messagesLoaded(c0)) return loadMessages(c0).then(() => (messagesLoaded(c0) ? selectConv(id) : toast('Could not read this chat from storage')));
  // 🩺 switching chats is measured as its own trace (decision 246): it was reported under "While typing" before
  if (c0 && state.current?.id !== id && pref('perfTrace')) perfStart(`Opening “${logTitle(c0).replace(/\s+/g, ' ').slice(0, 40)}”`, { ms: 4000, extra: hooks.linuxTop });
  if (state.current && state.current.id !== id) {
    const left = state.current;
    if (left.temp) {
      hooks.dropDraft?.(); // before the other chat puts its own draft into the box
      queueMicrotask(() => endTemp(left)); // once the other chat is open
    }
    else hooks.leaveChat?.(left);
    hooks.stopForeground?.(state.current); // a reply that is still writing carries on in the background
  }
  setEditing(null);
  const c = c0;
  if (!c) return;
  // a chat opened from a sheet over Settings (a persona's "Chat", a memory's chat): the chat, not Settings, shows
  openSheet('#settings-sheet', false);
  state.current = c;
  shutOthers(); // decision 610
  dropChatPlaceholder();
  state.unseen.delete(c.id);
  listHeld++;
  try {
    hooks.syncRuns?.(); // the send button shows whether THIS chat is writing
    if (convIsRp(c) !== (appMode === 'rp')) setMode(convIsRp(c) ? 'rp' : 'chat', { fresh: false });
  } finally {
    listHeld--;
  }
  updateHeader();
  updateToolsChip();
  getWorkspace(c.id).catch(() => {}).then(updateFilesChip);
  // the chat's last model becomes the selected one – unless the chat picks its own (its preset, its character, a
  // model picked for it), which is that chat's and not the app's (decision 303)
  if (c.model && state.models.some((m) => m.id === c.model) && !hooks.modelHere?.(c)?.decides) {
    // written only when it changes: opening a chat saved every character and lorebook again (decision 561)
    if (state.settings.model !== c.model) {
      state.settings.model = c.model;
      saveSettings(state.settings);
    }
  }
  updateModelUI(); // also when nothing was selected: the button shows this chat's preset (or no longer the last chat's)
  perfMark('header and buttons');
  renderMessages();
  perfMark(`messages drawn (${c.messages.length})`);
  renderConvList(); // once, after the steps above (they no longer draw it themselves, 258)
  perfMark('chat list drawn');
  hooks.enterChat?.(c);
  hooks.modChatOpen?.(c);
  perfMark('chat opened');
  requestAnimationFrame(() => perfMark('…and on screen'));
}

const deleted = new Set(); // chats deleted in this session: a reply that was still running must not save them back
const chatDeleted = (id) => deleted.has(id);
/** A chat is being deleted: a reply (or a queued message) of it must not bring it back – stop it, and never save it again. */
function markDeleted(id) {
  deleted.add(id);
  state.queues.delete(id);
  state.stopped.add(id); // a recipe stops at this step
  hooks.readingGone?.(id); // it is not read aloud any further (decision 616)
  state.runs.get(id)?.cancel?.();
}
async function persist(conv = state.current) {
  const c = conv;
  // a chat with only a greeting isn't saved yet; one whose messages are not loaded is (its record: a schedule, a pin…,
  // its stored messages untouched, decision 260)
  if (!c || deleted.has(c.id) || (messagesLoaded(c) && !('tries' in c) && !c.messages.some((m) => !m.greeting))) return; // (tries: /best in a new chat, decision 615)
  c.updatedAt = Date.now();
  if (!c.title && messagesLoaded(c)) {
    const first = c.messages.find((m) => m.role === 'user');
    // no message of yours (the character wrote first, or ▶▶ carry on after the greeting): the character's or group's name
    const who = isGroup(c) ? c.group.name || groupMembers(c).map((p) => p.name).join(', ') : chatPersona(c)?.name;
    c.title = (first ? splitQuotes(first.content).own || first.content || first.files?.[0]?.name || 'Image' : who || 'Chat').replace(/\s+/g, ' ').slice(0, 60);
  }
  if (c.temp) return; // titled, and no more
  // decision 486: a picture just made in a reply goes to the picture store before the chat is saved (not into the chat)
  if (messagesLoaded(c) && hasInlinePics(c.messages)) await externalizePics(c.messages).catch(() => {});
  try {
    await conversations.put(c);
  } catch {
    return false; // said by the store (a toast); the chat stays in memory and the next save tries again (decision 256)
  }
  if (liveSaved.has(c.id) && !state.runs.has(c.id)) {
    liveSaved.delete(c.id);
    liveReplies.remove(c.id).catch(() => {});
  }
  const before = state.convs.map((x) => x.id).join();
  if (!state.convs.some((x) => x.id === c.id)) state.convs.unshift(c);
  state.convs.sort((a, b) => b.updatedAt - a.updatedAt);
  // the list is rebuilt when you can see it, or when a chat moved or arrived; while the drawer is shut and the order is the
  // same (a reply being saved every few seconds), it is only marked stale and rebuilt when the drawer opens (decision 239)
  if (listShown() || before !== state.convs.map((x) => x.id).join() || c.title !== titled.get(c.id)) renderConvList();
  else listStale = true;
  titled.set(c.id, c.title);
  if (c === state.current) updateShortcuts();
}

export { messagesLoaded, loadMessages, newFolder, anchorPopover, placeAbove, placeBeside, anySheetOpen, closeSheetAsked, guardBack, guardForm, autoTitle, chatDeleted, convListChanged, loadConvs, markDeleted, newChat, openDrawer, openSheet, persist, refreshUsage, renderConvList, resetUsageAt, selectConv, setMode, usageAt };
