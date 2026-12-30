// Rendering the chat: message bubbles, character art, tool cards, lazy loading, in-chat search,
// the context meter and the HTML preview.
import { timeOf } from '../convgroups.js';
import { clipArgs, foldedSteps } from '../foldcontext.js';
import { pruneBoundary, trimResult } from '../context.js';
import { bigParts, canShorten, toolGroups } from '../ctxparts.js';
import { agentModelValue, agentOfModel } from '../phoneagents.js';
import { isPicRef, ownPicUrl, picDataUrl, releasePicUrls, setPicImg } from '../picstore.js';
import { finishedUpTo } from '../streamcut.js';
import { toolBlock } from '../localtools.js';
import { mcpDestructive } from '../mcphints.js';
import { fmtResume, sameResumer } from '../autoresume.js';
import { parseChoices, stripChoices } from '../choices.js';
import { picStreamText as picText, withPicSlots } from '../rppics.js';
import { voiceAsText, withVoiceSlots } from '../voicetag.js';
import { fillVoice, voiceClip } from './voiceclip.js';
import { fillPics, latestScene, livePics, showPortrait } from './rppics-ui.js';
import { unfenceHtml } from '../richhtml.js';
import { art, saveSettings } from '../store.js';
import { cleanPath } from '../sandbox.js';
import { wsPathIn as wsPath } from './wspath.js';
import { liveByMsg, liveImageNode } from './imagelive.js';
import { fileToPrompt } from '../files.js';
import { renderUserText, previewDoc, hydrateRich, loadWebPic, richBlocks, showTapped } from '../markdown.js';
import { cardPicKey } from '../cardpics.js';
import { speedSwitch } from '../speedswitch.js';
import { memoryBlock } from '../memory.js';
import { groupBlock } from '../group.js';
import { toolLabel, toolsSystemPrompt, TOOL_LABELS } from '../tools.js';
import { unsureCalls } from '../cutstep.js';
import { starredBlock } from '../starred.js';
import { expandMacros, onlyLooking, DEFAULT_MAIN, RP_GUIDE } from '../rp.js';
import { avatarEl } from '../personas.js';
import { openSheet, persist, selectConv } from './chatlist.js';
import { waitsFor } from './sides.js'; // decision 750
import { makeSortable } from './sortable.js';
import { fileChip, openModels } from './composer.js';
import { applyRegexScripts } from '../regexscripts.js';
import { schedParts, whenWords } from '../schedmsg.js';
import { $, appMode, cardFor, chatPersona, chatPrompt, convIsRp, copyText, el, fmtTokens, fmtUsage, groupMembers, hooks, iconOnly, isGroup, mdOpts, memoryOn, personaById, personas, pref, renderMarkdown, rpPersonaFlag, saidBy, speakerIn, state, toast, toolsOn, userName, userPersona } from './core.js';
import { firstToSee, personaLine, personaText } from '../readable.js';
import { chatTitle } from './lock-ui.js';
import { undoFileChanges, apiMessages, autoGrow, contextLimit, continueReply, undoMemory, openMsgMenu, editMessage, editReply, loreFor, nextSpeaker, pager, regenerate, rpCtx, storyOn, switchAlt, switchVersion } from './engine.js';
import { openExternal, openImageViewer, openMemory, openWsFile, wsCacheSync } from './extras.js';
import { isCreditsOut } from '../anthropic.js';
import { folderBlock } from '../folders.js';
import { openChatSheet, openGroupEditor, openPersonaEditor } from './personas-ui.js';
import { openSettings } from './settings.js';
import { appMessageNotice, layoutOf, noticeOf, piecesFor, wordsOf } from '../notices.js';
import { findIn, searchPattern } from '../foldtext.js';
import { overLines } from '../lore.js';

// ---------- messages ----------
const messagesEl = $('#messages');
// Auto-scroll follows a streaming reply only while you're at the bottom. Any scroll *you* make
// (touch, wheel, scrollbar) away from the bottom stops it immediately; scrolling back down or
// tapping the ↓ button resumes it. Our own programmatic scrolls are ignored by the handler.
let stickToBottom = true;
let touching = false;
let ownScroll = 0; // scrollTop we set ourselves
const distFromBottom = () => messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
/** Does the view follow the end of the chat? (With the keyboard open or a finger on it, it can be away from the end.) */
const following = () => stickToBottom;
function setStick(v) {
  stickToBottom = v;
  $('#jump-btn').hidden = v || distFromBottom() < 40;
  if (v) trimSoon();
}
messagesEl.addEventListener('scroll', () => {
  if (Math.abs(messagesEl.scrollTop - ownScroll) < 2 && !touching) return; // caused by scrollBottom()
  setStick(distFromBottom() < 24);
});
let touchTimer = 0;
// the fingers that went down in the chat, by id: a finger elsewhere (the composer, the keyboard) does not keep the chat
// "touched", and a finger whose message was drawn again under it still ends its touch (decision 323 review)
const fingers = new Set();
const endTouch = (e) => {
  for (const t of e?.changedTouches || []) fingers.delete(t.identifier);
  if (fingers.size) return;
  clearTimeout(touchTimer);
  // allow for momentum scrolling; then catch up with what was added at the end meanwhile
  touchTimer = setTimeout(() => {
    touching = false;
    if (stickToBottom && distFromBottom() > 2 && !messagesEl.querySelector(':scope > .empty')) scrollBottom(); // (a tap on the start screen threw it to its end, decision 757)
    if (stickToBottom) trimSoon();
  }, 700);
};
messagesEl.addEventListener(
  'touchstart',
  (e) => {
    clearTimeout(touchTimer); // an earlier finger's release must not end this touch (decision 323)
    touching = true;
    for (const t of e.changedTouches || []) fingers.add(t.identifier);
    // a touch's end goes to the node it started on: when that node is replaced meanwhile, the end no longer reaches the chat
    const t = e.target;
    if (t && t !== messagesEl) {
      const once = (ev) => {
        t.removeEventListener('touchend', once);
        t.removeEventListener('touchcancel', once);
        if (!messagesEl.contains(t)) endTouch(ev); // still in the chat: the chat's own listener has it
      };
      t.addEventListener('touchend', once, { passive: true });
      t.addEventListener('touchcancel', once, { passive: true });
    }
  },
  { passive: true },
);
messagesEl.addEventListener('touchend', endTouch, { passive: true });
messagesEl.addEventListener('touchcancel', endTouch, { passive: true });
messagesEl.addEventListener('wheel', (e) => e.deltaY < 0 && setStick(false), { passive: true });
$('#jump-btn').onclick = () => {
  setStick(true);
  scrollBottom(true);
};

const toEnd = () => {
  messagesEl.scrollTop = messagesEl.scrollHeight;
  ownScroll = messagesEl.scrollTop;
};
const scrollBottom = (force) => {
  if (!force && (!stickToBottom || touching)) {
    if (!stickToBottom) $('#jump-btn').hidden = distFromBottom() < 40;
    return;
  }
  if (force) {
    stickToBottom = true; // a forced jump to the end means: stay there
    trimSoon();
  }
  toEnd();
  $('#jump-btn').hidden = true;
  // messages off screen are laid out with a guessed height (content-visibility); the ones that come into view at the
  // bottom then grow and push the end down. Follow the end for a few frames until it holds still.
  let n = 0;
  const conv = state.current;
  const follow = () => {
    if (!stickToBottom || touching || n++ > 12 || state.current !== conv) return;
    if (distFromBottom() > 2) toEnd();
    requestAnimationFrame(follow);
  };
  if (messagesEl.querySelector('.msg, .char-card')) requestAnimationFrame(follow); // (the characters' cards have a guessed height too, decision 757)
};

/** Another model on the start screen's line, or an agent picked where it asked for one: drawn again when its words differ (decision 644). */
hooks.refreshStart = () => {
  const old = messagesEl.querySelector(':scope > .empty');
  if (!old || !state.current || state.current.messages?.length) return;
  if (messagesEl.scrollTop) keepCardRoom();
  const now = emptyState();
  if (now.textContent !== old.textContent) old.replaceWith(now);
};
function emptyState() {
  const wrap = el('div', 'empty');
  // decision 504: only when nothing else can answer either – your own endpoint, an on-device model or Claude Code works
  // without an OpenCode Go key
  if (!state.settings.apiKey && !state.models.some((m) => m.source && m.source !== 'claudecode' && m.source !== 'zen') && !hooks.ccModelCount?.() && !hooks.ccShown?.()) {
    wrap.append(el('div', 'empty-logo', 'chronicle'));
    // decision 644: only Antigravity or Codex is set up – a new chat does not start on them by itself (589)
    const ready = (hooks.eachPhoneAgent?.() || []).filter((a) => a.canAnswer()).map((a) => a.name);
    if (ready.length) {
      wrap.append(el('p', null, `Pick ${ready.join(' or ')} for this chat to start.`));
      const pick = el('button', 'primary-btn', 'Pick a model');
      pick.onclick = openModels;
      wrap.append(pick);
      return wrap;
    }
    wrap.append(el('p', null, 'Add an OpenCode Go API key, your own endpoint, an on-device model, Claude Code, Antigravity or Codex to start chatting.'));
    const b = el('button', 'primary-btn', 'Open settings');
    b.onclick = () => openSettings('account');
    wrap.append(b);
    return wrap;
  }
  if (isGroup()) {
    const ms = groupMembers();
    wrap.append(groupAvatar(ms, 72));
    wrap.append(el('div', 'empty-name', state.current.group.name || 'Group chat'));
    wrap.append(el('p', 'empty-sub', ms.map((x) => x.name).join(' · ')));
    const scene = ms.find((p) => p.id === state.current.group.sceneId);
    if (scene) wrap.append(el('p', 'hint', `🎬 ${scene.name} is the scenario – it narrates the world and plays everyone you meet.`));
    const lead = ms.find((p) => p.id === state.current.group.mainId);
    if (lead) wrap.append(el('p', 'hint', `⭐ ${lead.name} is the main character – their card sets the scene.`));
    wrap.append(el('p', 'hint', state.current.group.mode !== 'all' ? 'The conversation decides who answers each message. @mention someone to ask them directly.' : 'Everyone answers in turn. @mention someone to ask only them.'));
    const edit = el('button', 'ghost-btn', 'Edit group');
    edit.onclick = () => openGroupEditor();
    const single = el('button', 'ghost-btn', 'Back to a single persona');
    single.onclick = () => {
      delete state.current.group;
      updateHeader();
      renderMessages();
    };
    const row = el('div', 'row gap');
    row.append(edit, single);
    wrap.append(row);
    return wrap;
  }
  const p = chatPersona();
  wrap.append(avatarEl(p.avatar, 64, 'empty-avatar'));
  wrap.append(el('div', 'empty-name', p.name));
  const mName = hooks.shownModelName?.() || hooks.chatModel()?.name;
  wrap.append(el('p', 'empty-sub', mName ? `${personaLine(p, { user: userName() }) || 'Custom persona'} · ${mName}` : 'Pick a model to start.'));
  if (!mName) {
    const b = el('button', 'primary-btn', 'Choose model');
    b.onclick = openModels;
    wrap.append(b);
  }
  wrap.append(el('div', 'empty-label', appMode === 'rp' ? 'Roleplay with' : 'Talk to'));
  const row = el('div', 'persona-row');
  const picks = [];
  for (const x of personas().filter((q) => rpPersonaFlag(q) === (appMode === 'rp') || q.id === p.id)) {
    const b = appMode === 'rp' ? charCard(x, x.id === p.id) : el('button', 'persona-pick' + (x.id === p.id ? ' active' : ''));
    b.dataset.pid = x.id;
    if (appMode !== 'rp') b.append(avatarEl(x.avatar, 40), el('span', null, x.name));
    // roleplay: a tap opens the character's page (with Chat / Edit); assistants start straight away
    b.onclick = () => (appMode === 'rp' && hooks.openCharacter ? hooks.openCharacter(x) : setChatPersona(x.id));
    picks.push(b);
  }
  const add = el('button', 'persona-pick add');
  add.append(el('div', 'avatar add-avatar', '+'), el('span', null, 'New'));
  add.onclick = () => openPersonaEditor(null, { rp: appMode === 'rp' });
  const grp = el('button', 'persona-pick add');
  grp.append(el('div', 'avatar add-avatar', '👥'), el('span', null, 'Group'));
  grp.onclick = () => openGroupEditor();
  if (appMode === 'rp') {
    const imp = el('button', 'persona-pick add');
    imp.append(el('div', 'avatar add-avatar', '⤵'), el('span', null, 'Import card'));
    imp.onclick = () => $('#card-file').click();
    row.append(add, imp, grp);
  } else row.append(add, grp);
  // New / Import / Group first, so they stay reachable however many personas there are
  wrap.append(row);
  const reorder = (box) => makeSortable(box, { item: '.persona-pick[data-pid]', onHold: (e) => hooks.holdPersona?.(e.dataset.pid, e), onDone: (els) => savePersonaOrder(els.map((e) => e.dataset.pid)) });
  if (appMode === 'rp') {
    const grid = el('div', 'char-grid');
    const sorted = sortCharacters(picks, charSort);
    grid.append(...sorted);
    if (picks.length > 3) wrap.append(charTools(grid, picks));
    wrap.append(grid);
    reorder(grid); // dragging changes "Your order" – it is offered only there (see charTools)
    grid.classList.toggle('no-drag', charSort !== 'own');
    filterCharacters(grid);
  } else {
    row.append(...picks);
    reorder(row);
  }
  return wrap;
}

// ---------- 🎭 the Roleplay start screen: search and sort the characters ----------
let charQuery = ''; // kept while the app is open (the screen is redrawn often)
let charSort = (() => {
  try {
    return localStorage.getItem('ocm-char-sort') || 'own';
  } catch {
    return 'own';
  }
})();
const CHAR_SORTS = [
  ['own', 'Your order'],
  ['recent', 'Recently chatted'],
  ['name', 'Name A–Z'],
  ['added', 'Newest added'],
  ['chats', 'Most chats'],
];
/** Each character's chats: how many, and when the last one was used. */
function chatStats() {
  const out = new Map();
  for (const c of state.convs || []) {
    const ids = c.group?.members?.length ? c.group.members : [c.personaId];
    for (const id of ids) {
      const s = out.get(id) || { n: 0, last: 0 };
      s.n++;
      s.last = Math.max(s.last, c.updatedAt || c.createdAt || 0);
      out.set(id, s);
    }
  }
  return out;
}
/** The cards (buttons with data-pid) in the chosen order. */
function sortCharacters(cards, how) {
  if (how === 'own') return cards;
  const list = state.settings.personas;
  const at = new Map(list.map((p, i) => [p.id, i])); // a new or imported character is added at the end
  const stats = chatStats();
  const by = {
    name: (a, b) => (personaById(a)?.name || '').localeCompare(personaById(b)?.name || '', undefined, { sensitivity: 'base' }),
    added: (a, b) => (at.get(b) ?? 0) - (at.get(a) ?? 0),
    recent: (a, b) => (stats.get(b)?.last || 0) - (stats.get(a)?.last || 0) || (at.get(a) ?? 0) - (at.get(b) ?? 0),
    chats: (a, b) => (stats.get(b)?.n || 0) - (stats.get(a)?.n || 0) || (at.get(a) ?? 0) - (at.get(b) ?? 0),
  }[how];
  return by ? [...cards].sort((a, b) => by(a.dataset.pid, b.dataset.pid)) : cards;
}
/** Hide the cards that do not match the search (no redraw: typing keeps its place and the keyboard). */
function filterCharacters(grid) {
  const q = charQuery.trim().toLowerCase();
  const me = userName();
  let shown = 0;
  for (const b of grid.querySelectorAll('.persona-pick[data-pid]')) {
    const hit = !q || q.split(/\s+/).every((w) => personaText(personaById(b.dataset.pid) || {}, me).includes(w));
    b.hidden = !hit;
    if (hit) shown++;
  }
  let none = grid.querySelector(':scope > .char-none');
  if (!shown && q) {
    if (!none) grid.append((none = el('p', 'hint char-none')));
    none.textContent = `No character matches “${charQuery.trim()}”.`;
  } else none?.remove();
  grid.classList.toggle('no-drag', charSort !== 'own' || !!q);
  showArt(grid.querySelectorAll('.char-card'));
}
/** The search field and the sort menu above the characters. */
function charTools(grid, picks) {
  const bar = el('div', 'char-tools');
  const search = el('input', 'field char-search search-field');
  search.type = 'search';
  search.placeholder = 'Search'; // like Files' search: a longer word is cut off beside the sort menu at a big text size
  search.setAttribute('aria-label', 'Search characters');
  search.value = charQuery;
  search.oninput = () => {
    charQuery = search.value;
    filterCharacters(grid);
  };
  const sort = el('select', 'field char-sort');
  sort.setAttribute('aria-label', 'Sort characters');
  for (const [v, label] of CHAR_SORTS) sort.append(new Option(label, v));
  sort.value = charSort;
  sort.onchange = () => {
    charSort = sort.value;
    try {
      localStorage.setItem('ocm-char-sort', charSort);
    } catch {
      /* the order is kept for this visit only */
    }
    const none = grid.querySelector(':scope > .char-none');
    grid.replaceChildren(...sortCharacters(picks, charSort));
    if (none) grid.append(none);
    filterCharacters(grid);
  };
  bar.append(search, sort);
  return bar;
}

/** The order of the characters/assistants on the start screen is yours: dragged ones take each other's slots. */
function savePersonaOrder(ids) {
  const list = state.settings.personas;
  const slots = ids.map((id) => list.findIndex((p) => p.id === id)).filter((i) => i >= 0).sort((a, b) => a - b);
  const moved = ids.map((id) => list.find((p) => p.id === id)).filter(Boolean);
  slots.forEach((slot, i) => (list[slot] = moved[i]));
  saveSettings(state.settings);
}

// Decision 757: a card's picture is put in when the card comes near the screen (each one is unpacked and read twice by the
// browser, which with 80 characters held the start of the app). One that was shown before is there at once: no blink when the page is drawn again.
const artShown = new Set(); // ids
const artNear = globalThis.IntersectionObserver && new IntersectionObserver((list) => {
  for (const e of list) if (e.isIntersecting) artNear.unobserve(e.target), e.target.querySelector('.cc-art')._show?.();
}, { root: messagesEl, rootMargin: '800px 0px' }); // the cards are watched, not their pictures: inside a card that is not laid out nothing is ever "near"
/** The pictures of these cards, in the order they stand in: the first screens now, the others once they come near. */
function showArt(cards) {
  let n = 0;
  for (const b of cards) {
    const first = !b.hidden && n++ < 12; // of those the search found
    const art = b.querySelector('.cc-art');
    if (!art?._show) continue;
    if (first || !artNear || artShown.has(b.dataset.pid)) art._show();
    else artNear.observe(b);
  }
}
/** Before the start page is drawn again far down: each card keeps the room it takes now until it is laid out, or what you look at moved (more with a big text size). */
const cardRoom = new Map(); // id → height
function keepCardRoom() {
  for (const c of messagesEl.querySelectorAll('.char-card')) if (!c.hidden) cardRoom.set(c.dataset.pid, c.getBoundingClientRect().height);
}
/** A Chub-style card: name on top, art on the left, the character's blurb and tags beside it. */
function charCard(x, active) {
  const b = el('button', 'persona-pick char-card' + (active ? ' active' : ''));
  b.append(el('div', 'cc-title', x.name));
  const body = el('div', 'cc-body');
  const art = el('div', 'cc-art');
  if (x.avatar?.image) art._show = () => (artShown.add(x.id), (art.style.backgroundImage = `url("${x.avatar.image}")`), (art._show = null));
  else {
    art.style.background = x.avatar?.bg || 'var(--bg-3, #333)';
    art.textContent = x.avatar?.emoji || '🎭';
  }
  const side = el('div', 'cc-side');
  const blurb = personaLine(x, { max: 200, user: userName() }); // decision 747: words, not the card's HTML
  side.append(el('div', 'cc-blurb', blurb || 'No description'));
  const tags = (x.card?.tags || []).filter((t) => typeof t === 'string').slice(0, 4);
  if (tags.length) {
    const tr = el('div', 'cc-tags');
    for (const t of tags) tr.append(el('span', 'cc-tag', t));
    side.append(tr);
  }
  body.append(art, side);
  b.append(body);
  b.setAttribute('aria-label', [x.name, blurb, ...tags].filter(Boolean).join(', ')); // off the screen its words are not laid out, and a screen reader found a button without a name (decision 757)
  if (cardRoom.has(x.id)) b.style.containIntrinsicHeight = `auto ${cardRoom.get(x.id) - 18}px`; // (without its padding and border)
  return b;
}

function setChatPersona(id) {
  if (state.current.personaId !== id) {
    hooks.learnPending?.(state.current);
    delete state.current.modelPin; // picked over the old persona's model (decision 303)
    delete state.current.cardOverride; // "customized in this chat" was the old character's card, not this one's
  }
  state.current.personaId = id;
  state.current.systemPrompt = null;
  const onlyGreeting = state.current.messages.every((m) => m.greeting);
  if (onlyGreeting) {
    state.current.messages = [];
    addGreeting(state.current);
  }
  updateHeader();
  if (onlyGreeting) renderMessages();
  else persist();
}

/** Characters with a greeting (first message) open the chat with it; alternate greetings are swipes. */
function addGreeting(conv) {
  if (conv.messages.length) return;
  // a group opens with the scenario card's (or the main character's) first message
  const p = isGroup(conv) ? groupMembers(conv).find((x) => x.id === conv.group.sceneId) || groupMembers(conv).find((x) => x.id === conv.group.mainId) : chatPersona(conv);
  if (!p) return;
  const pc = cardFor(p, conv);
  // a V3 card's group-only greetings (decision 506) are swipes of a group's opening, not of a one-on-one chat
  const greetings = [pc.first_mes, ...(pc.alternate_greetings || []), ...(isGroup(conv) ? pc.group_only_greetings || [] : [])].filter((g) => g && g.trim());
  if (!greetings.length) return;
  const ctx = rpCtx(conv, p);
  const mk = (g) => ({ content: expandMacros(g, ctx), personaId: p.id, model: '' });
  conv.messages.push({ role: 'assistant', greeting: true, ...mk(greetings[0]), alts: greetings.length > 1 ? greetings.map(mk) : undefined, altIndex: 0 });
}

function groupAvatar(members, size) {
  const g = el('div', 'group-avatar');
  g.style.width = g.style.height = size + 'px';
  members.slice(0, 3).forEach((p, i) => {
    const a = avatarEl(p.avatar, Math.round(size * 0.62));
    a.classList.add('ga-' + i);
    g.append(a);
  });
  return g;
}

// ---------- character art ----------
/** "Character art" chat background: the current roleplay character's full card art. */
let artToken = 0;
hooks.applyChatArt = () => applyChatArt();
/** The art scaled down to about screen size once (full card art can be thousands of pixels; painting that behind
 * a scrolling chat made every send/scroll stall on phones). Kept for the last few backgrounds, by picture. */
const ART_KEPT = 12; // (small copies: with fewer, going round more characters than that made each one again)
const screenArt = new Map(); // key → { url: what to show now, read, sized: promises }, the one used last at the end
const artUrls = new Set(); // the object URLs made here: never shared with the chat's own pictures, which go with the chat
/** What is on screen and what is kept stay; every other address is let go. */
function tidyArt(shown) {
  for (const k of screenArt.keys()) {
    if (screenArt.size <= ART_KEPT) break;
    screenArt.delete(k);
  }
  const used = new Set([shown, ...[...screenArt.values()].map((a) => a.url)]);
  for (const u of artUrls) if (!used.has(u)) (URL.revokeObjectURL(u), artUrls.delete(u));
}
const ownArt = (u) => (u && artUrls.add(u), u);
/** → a smaller copy's address, or the picture's own when it needs none */
async function screenSized(url) {
  try {
    const img = new Image();
    img.src = url;
    // a huge picture can take very long to decode on a phone: give up and use it as it is
    await Promise.race([img.decode(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
    const max = Math.round(Math.max(window.innerWidth, window.innerHeight) * Math.min(2, window.devicePixelRatio || 1));
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    if (s < 1) {
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      if (blob) return URL.createObjectURL(blob);
    }
  } catch {
    /* use the original */
  }
  return url;
}
function applyChatArt() {
  const m = document.getElementById('messages');
  const bg = document.getElementById('chat-bg');
  if (!m) return;
  // chats with assistants and roleplays each have their own background setting
  const kind = state.current && convIsRp(state.current) ? pref('rpBg') : pref('chatBg');
  m.classList.remove('bg-dots', 'bg-grid', 'bg-gradient');
  if (['dots', 'grid', 'gradient'].includes(kind)) m.classList.add('bg-' + kind);
  const p = (kind === 'card' || kind === 'avatar' || kind === 'scene') && state.current && !isGroup() ? chatPersona() : null;
  const t = ++artToken;
  const show = (url) => {
    m.classList.toggle('bg-image', !!url);
    if (bg) bg.hidden = !url;
    if (url && bg) {
      bg.style.setProperty('--bg-url', `url("${url}")`);
      bg.style.setProperty('--bg-dim', String(Number(pref('bgDim')) / 100));
    }
    tidyArt(url);
  };
  const set = async (url, key = p?.id) => {
    if (!url) return t === artToken && show(null);
    // a picture kept apart (decision 486) by its reference: its address is another one each time it is read
    const ref = isPicRef(url);
    const k = ref ? url : `${key}:${url.length}:${url.slice(-32)}`;
    const a = screenArt.get(k) || { url: ref ? '' : url };
    screenArt.delete(k);
    screenArt.set(k, a);
    if (!a.url) await (a.read ||= ownPicUrl(url).then((u) => (a.url = ownArt(u))));
    if (!a.url && screenArt.get(k) === a) screenArt.delete(k); // gone: looked for again next time
    // this chat's picture goes up at once (as it is, until the screen-sized copy is ready): the last chat's must
    // never stay behind while a big picture is being resized
    if (t === artToken) show(a.url || null);
    if (!a.url) return;
    await (a.sized ||= screenSized(a.url).then((u) => (a.url = u === a.url ? u : ownArt(u))));
    if (t === artToken) show(a.url);
  };
  // "Scene" (decision 414): the newest place drawn in the story; before the first, the character's art
  const scene = kind === 'scene' && state.current ? latestScene(state.current) : null;
  if (scene) return set(scene, 'scene:' + state.current.id);
  if (!p) return kind === 'image' && state.settings.bgImage ? set(state.settings.bgImage, 'photo') : set(null);
  // "Character avatar": the picture you gave the character; "Character art": its full card picture if it has one
  if ((kind === 'card' || kind === 'scene') && p.hasArt) {
    show(p.avatar?.image || null); // until the card art has loaded
    art.get(p.id).then((u) => set(u || p.avatar?.image || null)).catch(() => set(p.avatar?.image || null));
  } else set(p.avatar?.image || null);
}
/** Tap a character's / persona's picture → full-screen preview (full card art when there is one). */
async function openArt(p) {
  if (!p || document.querySelector('.art-view')) return;
  const url = (p.hasArt && (await art.get(p.id).catch(() => null))) || p.avatar?.image;
  const box = el('div', 'art-view');
  if (url) {
    const img = el('img');
    img.src = url;
    img.alt = p.name;
    box.append(img);
  } else {
    const big = avatarEl(p.avatar, 160, 'art-emoji');
    box.append(big);
  }
  const cap = el('div', 'art-cap', p.name);
  // the full blurb (the stored short description is clipped), scrollable
  const full = firstToSee([p.card?.creator_notes, p.card?.description, p.description]);
  const desc = (full.length >= (p.description || '').length || p.cardMode ? full : p.description).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  box.append(cap);
  if (desc) {
    const d = el('div', 'art-desc md');
    d.innerHTML = renderMarkdown(unfenceHtml(desc.slice(0, 12000)), mdOpts(false)); // decision 419
    hydrateRich(d).catch(() => {}); // its pictures (decision 430)
    d.onclick = (e) => e.stopPropagation();
    box.append(d);
  }
  const img = box.querySelector('img');
  if (img) {
    // tap the picture: full resolution (scroll around); tap again: fit to screen
    img.onclick = (e) => {
      e.stopPropagation();
      const zoom = !box.classList.contains('zoomed');
      const r = img.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width;
      const fy = (e.clientY - r.top) / r.height;
      box.classList.toggle('zoomed', zoom);
      if (zoom) requestAnimationFrame(() => box.scrollTo(fx * box.scrollWidth - box.clientWidth / 2, fy * box.scrollHeight - box.clientHeight / 2));
    };
    img.onload = () => img.naturalWidth && cap.append(el('span', 'art-res', ` · ${img.naturalWidth}×${img.naturalHeight}`));
  }
  const x = el('button', 'art-close', '✕');
  x.setAttribute('aria-label', 'Close');
  x.onclick = (e) => {
    e.stopPropagation();
    closeArt();
  };
  box.append(x);
  box.onclick = () => closeArt();
  document.body.append(box);
}
const closeArt = () => {
  const v = document.querySelector('.art-view');
  if (v) v.remove();
  return !!v;
};


/** Regex scripts that only change what you see (the stored message stays as it is). */
const rxShow = (text, who, personaId) => (state.settings.regexScripts?.length ? applyRegexScripts(text, state.settings.regexScripts, { who, stage: 'display', personaId: personaId || chatPersona(state.current)?.id }) : text);

function updateHeader() {
  applyChatArt(); // first: nothing below may keep the last chat's background up
  hooks.syncBrowserBtn?.();
  hooks.syncTemp?.();
  hooks.toolsChanged?.(); // a persona can turn tools on by itself (Skill Creator)
  hooks.updatePresetChip?.(); // 🎛 only in roleplays: a new chat or another persona must not keep the last chat's chip
  const slot = $('#persona-avatar');
  slot.innerHTML = '';
  const incog = state.current && !memoryOn() && pref('useMemory') ? ' 🕶' : ''; // this chat, or its persona, has memory off
  if (isGroup()) {
    const ms = groupMembers();
    slot.append(groupAvatar(ms, 32));
    $('#persona-name').textContent = (state.current.group.name || ms.map((p) => p.name).join(', ')) + incog;
  } else {
    const p = chatPersona();
    slot.append(avatarEl(p.avatar, 30));
    $('#persona-name').textContent = p.name + (state.current?.systemPrompt != null || state.current?.cardOverride ? ' ✎' : '') + incog;
  }
  renderMentionBar();
  hooks.updateModelUI?.(); // decision 567: another persona can mean another model – the header kept the last one's
}

hooks.autoTalkChanged = () => renderMentionBar();
function renderMentionBar() {
  const bar = $('#mention-bar');
  bar.innerHTML = '';
  bar.hidden = !isGroup();
  if (!isGroup()) return;
  const leadId = state.current.group.mainId;
  const sceneId = state.current.group.sceneId;
  for (const p of groupMembers()) {
    const b = el('button', 'mention-chip' + (p.id === sceneId ? ' scene' : p.id === leadId ? ' lead' : ''));
    b.append(avatarEl(p.avatar, 18), el('span', null, '@' + p.name.split(/\s+/)[0]));
    b.onclick = () => {
      const i = $('#input');
      const tag = '@' + p.name.split(/\s+/)[0] + ' ';
      if (!i.value.includes(tag.trim())) i.value = (i.value && !i.value.endsWith(' ') ? i.value + ' ' : i.value) + tag;
      i.focus();
      autoGrow();
    };
    bar.append(b);
  }
  const next = el('button', 'mention-chip next', '▶ Next');
  next.title = 'Let the next member speak without writing anything';
  next.onclick = () => nextSpeaker();
  bar.append(next);
  const talk = hooks.autoTalk?.();
  const auto = el('button', 'mention-chip next' + (talk ? ' on' : ''), talk ? `⏹ Auto ${talk.n}/${hooks.autoTurns()}` : '⏵ Auto');
  auto.id = 'auto-talk';
  auto.title = `The members go on talking by themselves, up to ${hooks.autoTurns()} replies (Settings › Roleplay) – tap again, or write something, to stop`;
  auto.onclick = () => hooks.toggleAutoTalk?.();
  bar.append(auto);
  const add = el('button', 'mention-chip add', '＋');
  add.title = 'Add or remove members';
  add.onclick = () => openGroupEditor();
  bar.append(add);
  const mode = el('span', 'mention-mode', state.current.group.mode !== 'all' ? 'natural replies' : 'everyone replies');
  bar.append(mode);
}

// formatters made once (each toLocale…String call makes a new one: a tenth of opening a long chat, decision 258)
const F_TIME = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const F_DAY = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' });
const F_DAY_Y = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', year: 'numeric' });
const F_FULL = new Intl.DateTimeFormat([], { dateStyle: 'medium', timeStyle: 'medium' });
function fmtTime(at) {
  const d = new Date(at);
  const t = F_TIME.format(d);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return t;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
  return `${(d.getFullYear() !== now.getFullYear() ? F_DAY_Y : F_DAY).format(d)}, ${t}`;
}
const timeEl = (at) => {
  const t = el('span', 'msg-time', fmtTime(at));
  t.title = F_FULL.format(new Date(at));
  return t;
};

// monochrome line icons for the message actions (the words stay in the page for screen readers and tests)
const ICONS = {
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  next: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  retry: '<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>',
  speak: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
};
function iconAct(icon, label, onclick, extra = '') {
  const b = el('button', 'act act-icon' + (extra ? ' ' + extra : ''));
  b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
  b.append(el('span', 'sr-only', label));
  b.setAttribute('aria-label', label);
  b.title = label;
  b.onclick = onclick;
  return b;
}

/** A note of the app itself in the chat (decision 694): one quiet line in the middle, all of it after a tap. Nobody's words. */
function noticeRow({ icon, line, more }, key) {
  const d = el('details', 'app-notice');
  d.dataset.k = `notice-${key}`; // opened, it stays open when the message is drawn again
  const s = el('summary');
  s.setAttribute('aria-label', `Note from the app: ${line}`);
  s.append(el('span', 'app-notice-icon', icon), el('span', 'app-notice-line', line));
  d.append(s, el('div', 'app-notice-more', more));
  return d;
}
/** A finished reply's words, or a piece of them, drawn into `body`. */
function drawWords(body, msg, text) {
  // a picture tag (decision 413) becomes a card: the picture, or its Draw button
  const nonce = Math.random().toString(36).slice(2, 8);
  const voices = withVoiceSlots(rxShow(stripChoices(text), 'ai', msg.personaId), nonce); // decision 568
  const slots = withPicSlots(voices.text, nonce);
  if (msg.findings && hooks.findingsCard) body.append(hooks.findingsCard(msg)); // a /review: its findings as cards (decision 611)
  else body.innerHTML = renderMarkdown(slots.text);
  markWsPaths(body);
  hooks.markNames?.(body); // decision 523: the story's people, tappable
  if (slots.tags.length) fillPics(body, msg, slots.tags, nonce);
  if (voices.clips.length) fillVoice(body, voices.clips, nonce, { personaId: msg.personaId });
}
const notices = (list, key) => list.map((n, i) => noticeRow(noticeOf(n), `${key}.${i}`));

/** reuse: the node this one replaces – while a reply streams, its finished part is moved over instead of drawn again. */
function messageNode(msg, index, reuse = null) {
  const node = el('div', `msg ${msg.role}${msg.streaming ? ' streaming-msg' : ''}${msg.hidden ? ' ai-hidden' : ''}${msg.star ? ' starred' : ''}`);
  node.dataset.mi = index;
  // a message the app itself sent into the chat (an ask_model job that ended, decision 181): a notice, not a user bubble
  if (msg.role === 'user' && msg.fromApp) {
    node.className = 'msg app-note';
    const agent = state.current?.acp ? (hooks.phoneAgentName?.(state.current) || 'the agent') : 'the assistant';
    node.append(noticeRow(appMessageNotice(msg.content, agent), 'app'));
    return node;
  }
  // decision 521: a scheduled task, check or trigger is a small card – what it is, how often, the first lines of its
  // prompt (tap for all of it) – not its whole prompt in a bubble every time it runs; the model still gets the text
  const sched = msg.role === 'user' && msg.scheduled ? schedParts(msg.content) : null;
  if (sched?.length) {
    node.className = 'msg user sched-note';
    const tasks = state.current?.schedules || [];
    for (const p of sched) {
      const card = el('div', 'sched-card');
      const live = tasks.some((t) => t.id === p.id);
      const head = el('div', 'sched-head');
      head.append(el('span', 'sched-kind', p.kind === 'trigger' ? '⚡ Trigger' : p.kind === 'watch' ? '⏰ Watch' : p.kind === 'check' ? '⏰ Scheduled check' : '⏰ Scheduled task'), el('span', 'sched-when', [whenWords(p.when), live ? '' : 'no longer scheduled'].filter(Boolean).join(' · ')));
      const manage = iconOnly('⚙', 'Scheduled tasks', 'act act-icon sched-manage');
      manage.onclick = () => hooks.openScheduled?.();
      head.append(manage);
      const body = el('button', 'sched-prompt', p.prompt);
      body.type = 'button';
      body.setAttribute('aria-expanded', 'false');
      body.onclick = () => body.setAttribute('aria-expanded', String(card.classList.toggle('open')));
      card.append(head, body);
      if (p.detail) card.append(el('div', 'sched-detail', p.detail));
      node.append(card);
    }
    return node;
  }
  if (msg.role === 'user') {
    const bubble = el('div', 'bubble');
    if (msg.recipe) bubble.append(el('div', 'recipe-tag', `🧪 ${msg.recipe.label}`));
    // the brief of a chat the assistant started (decision 520): where it came from
    if (msg.startedBy) {
      const tag = el('div', 'recipe-tag started-by', '↗ Started by the assistant in ');
      tag.append(chatLink(msg.startedBy.id, msg.startedBy.title, 'back to'));
      bubble.append(tag);
    }
    if (msg.images?.length) {
      const imgs = el('div', 'msg-images');
      msg.images.forEach((src, n) => {
        const i = el('img');
        i.src = src;
        i.onclick = () => openImageViewer(src, (msg.imagePaths?.[n] || `image-${n + 1}.jpg`).split('/').pop());
        imgs.append(i);
      });
      bubble.append(imgs);
    }
    if (msg.files?.length) {
      const files = el('div', 'msg-files');
      msg.files.forEach((f) => files.append(fileChip(f)));
      bubble.append(files);
    }
    if (msg.content) {
      const t = el('div', 'user-text md');
      t.innerHTML = renderUserText(rxShow(hooks.shownText?.(msg) ?? msg.content, 'user', msg.personaId), mdOpts(false));
      if (t.querySelector('.code-wrap')) bubble.classList.add('has-code');
      bubble.append(t);
      const tr = hooks.trRow?.(msg); // decision 613: what was sent, one tap away
      if (tr) bubble.append(tr);
    }
    node.append(bubble);
    const actions = el('div', 'msg-actions user-actions');
    const copy = iconAct('copy', 'Copy', () => copyText(hooks.shownText?.(msg) ?? (msg.content || '')));
    const edit = iconAct('edit', 'Edit', () => editMessage(state.current.messages.indexOf(msg)));
    if (msg.versions?.length > 1) actions.append(pager(msg.vIndex, msg.versions.length, () => switchVersion(index, -1), () => switchVersion(index, 1)));
    const more = el('button', 'act act-more', '⋯');
    more.setAttribute('aria-label', 'More');
    more.onclick = () => openMsgMenu(index);
    actions.append(copy, edit);
    hooks.modButtons?.(actions, msg);
    actions.append(more);
    if (timeOf(msg.at)) actions.append(timeEl(timeOf(msg.at)));
    node.append(actions);
  } else {
    const p = speakerIn(state.current, msg);
    const av = avatarEl(p.avatar, 32, 'msg-avatar');
    if (p.id) {
      av.classList.add('tappable');
      av.onclick = () => openArt(p);
    }
    const said = wordsOf(msg);
    const notes = layoutOf(msg); // the app's own notes in it: shown as notices, not as this one's words (decision 694)
    if (notes?.start.length) {
      node.classList.add('has-divider'); // above the picture and the name, in the message's own node, as the dividers are
      node.append(...notices(notes.start, 's'));
      // nothing but "stopped before it was sent": nobody spoke, so there is no picture and no name either
      if (notes.only && !msg.streaming && !msg.reasoning) node.classList.add('only-notice');
    }
    node.append(av);
    const col = el('div', 'msg-col');
    node.append(col);
    const who = el('div', 'msg-model');
    who.append(el('b', null, p.name));
    if (msg.model) who.append(document.createTextNode(' · ' + modelName(msg.model) + (msg.fallbackFrom ? ` (instead of ${modelName(msg.fallbackFrom)})` : '') + (msg.backFrom ? ` (back from the ${msg.backFrom} fallback)` : '')));
    if (timeOf(msg.at) && !msg.streaming) who.append(timeEl(timeOf(msg.at)));
    col.append(who);
    // the portrait for the reply's mood (decision 414), once it is written
    if (!msg.streaming && said && state.current && convIsRp(state.current)) showPortrait(p, said, av, who, msg);
    const thinking = pref('thinking');
    if (msg.reasoning && thinking !== 'hidden') {
      const det = el('details', 'reasoning');
      if (thinking === 'stream' && msg.streaming && !said) det.open = true;
      det.append(el('summary', null, msg.streaming && !said ? 'Thinking…' : 'Thought process'));
      const rb = el('div', 'reasoning-body', msg.reasoning);
      rb._text = msg.reasoning;
      det.append(rb);
      col.append(det);
    }
    // tool calls in a row (no text between them) are drawn as one folded "N steps" box once there are a few
    let run = [];
    const cache = liveCache(msg);
    const flush = () => {
      col.append(...toolRun(run, cache));
      run = [];
    };
    const held = msg.streaming && state.current ? livePics(state.current, msg) : null; // decision 754: a picture before its turn does not show
    const folded = foldedSteps(msg.rounds);
    (msg.rounds || []).forEach((r, ri) => {
      let pieces = notes?.rounds[ri] || [{ s: r.content || '' }];
      if (held) pieces = pieces.map((x) => (x.note ? x : { ...x, s: held(x.s) }));
      pieces.forEach((x, k) => {
        if (!x.note && !x.s.trim()) return;
        flush();
        col.append(...(x.note ? notices([x.note], `r${ri}.${k}`) : [roundText(x.s, cache, `r${ri}.${k}`)]));
      });
      r.calls.forEach((c, ci) => run.push({ c, k: `${ri}.${ci}` }));
      if (r.auto === 'goal' || r.steer) {
        flush();
        if (r.auto === 'goal') col.append(el('div', 'steer-note goal-note', '🎯 Goal still open – kept working'));
        else if (r.auto === 'check') {
          // which files: so nobody (you, or the next agent reading the chat) has to go looking for "what changed"
          const files = /exactly these files: (.*?) – and ran nothing/.exec(r.steer || '')?.[1] || '';
          col.append(el('div', 'steer-note check-note', `🔎 ${files ? `Wrote ${files}` : 'Files were written'} and ran nothing to check them – sent back once to check (Settings › Tools & agent)`));
        }
        else if (r.auto === 'lint') col.append(el('div', 'steer-note check-note', '🔎 The project’s own checks found errors in what was edited – sent back to fix them (Settings › Tools & agent)'));
        else if (r.auto === 'todo') {
          // the to-do check (decision 280): how many items were still open when it tried to finish
          const n = /still has (\d+) open item/.exec(r.steer || '')?.[1] || '';
          col.append(el('div', 'steer-note check-note', `📋 ${n ? `${n} to-do item${n === '1' ? ' was' : 's were'}` : 'The to-do list was'} still open – sent back once to update the list`));
        }
        else col.append(el('div', 'steer-note', `↪ You added: ${r.steer}`));
      }
      if (ri === folded - 1) {
        flush();
        // the same node while the reply is written: opened, it stays open
        col.append(
          cachedNode(cache, 'fold' + ri, [r.fold], () => {
            const d = el('details', 'steer-note fold-note');
            d.append(el('summary', null, `📝 The ${folded === 1 ? 'step' : `${folded} steps`} above ${folded === 1 ? 'is' : 'are'} sent to the model as a short record now, so this reply can go on. Nothing is deleted.`), el('div', 'fold-text', r.fold));
            return d;
          }),
        );
      }
    });
    (msg.live || []).forEach((c, li) => run.push({ c: { ...c, status: 'writing' }, k: `live.${li}` }));
    flush();
    const mySide = msg.streaming ? said : (hooks.shownText?.(msg) ?? said); // decision 613: your language, when it is translated
    // notes in the middle of it (a stopped reply that went on) cut the words in pieces; the last piece is the body
    const cut = notes?.body && (mySide === said ? notes.body : piecesFor(mySide, notes.body));
    const lastSaid = cut ? cut.findLastIndex((x) => !x.note) : -1;
    for (const [k, x] of (cut || []).slice(0, Math.max(0, lastSaid)).entries()) {
      if (x.note) col.append(...notices([x.note], `b${k}`));
      else {
        const piece = el('div', 'md md-piece');
        if (msg.streaming) piece.innerHTML = renderMarkdown(picStreamText(stripChoices(held ? held(x.s.trim()) : x.s.trim())), false);
        else drawWords(piece, msg, x.s.trim());
        col.append(piece);
      }
    }
    const bodyText = cut ? cut[lastSaid]?.s || '' : mySide;
    const body = el('div', 'md');
    const coming = msg.streaming ? (held ? held(cut ? bodyText.trimStart() : said) : cut ? bodyText.trimStart() : said) : '';
    if (msg.streaming) streamInto(body, msg, reuse, coming);
    else drawWords(body, msg, cut ? bodyText.trim() : bodyText);
    const busyTool = (msg.rounds || []).some((r) => r.calls.some((c) => c.status === 'running')) || msg.live?.length;
    if (msg.streaming && (!said || (held && !coming.trim())) && !busyTool && (!msg.reasoning || thinking === 'hidden'))
      body.innerHTML = `<span class="dots"><i></i><i></i><i></i></span>${msg.reasoning ? '<span class="dots-label">thinking</span>' : ''}`;
    if (msg.council && hooks.councilNode) col.append(hooks.councilNode(msg)); // /council: each model's own answer (decision 616)
    col.append(body);
    if (cut) for (const [k, x] of cut.slice(lastSaid + 1).entries()) col.append(...notices([x.note], `e${k}`));
    const trRow = hooks.trRow?.(msg);
    if (trRow) col.append(trRow);
    // pictures the assistant showed you (show_image, decision 225): under the reply, not folded into the tool steps
    const shown = [...(msg.rounds || []).flatMap((r) => r.calls.filter((c) => (c.name === 'show_image' || c.name === 'make_image') && c.display?.shown?.length).map((c) => c.display)), ...(msg.shownImages || [])];
    for (const d of shown) {
      const imgs = el('div', 'msg-images shown-images');
      for (const x of d.shown) {
        const i = el('img');
        setPicImg(i, x.url); // decision 486: a picture kept apart is read when shown
        i.alt = x.name;
        i.title = x.path;
        i.loading = 'lazy';
        i.onclick = async () => openImageViewer(await picDataUrl(x.url), x.name);
        imgs.append(i);
      }
      col.append(imgs);
      if (d.caption) col.append(el('div', 'shown-caption dim', d.caption));
    }
    // voice messages and sounds the assistant sent (decisions 568, 570)
    const sent = [...(msg.rounds || []).flatMap((r) => r.calls.filter((c) => c.name === 'send_audio' || c.name === 'send_voice').map((c) => c.display?.clip)), ...(msg.shownClips || [])];
    for (const c of sent) if (c?.text || c?.path) col.append(voiceClip(c, { personaId: msg.personaId }));
    const ov = msg.overview && !msg.streaming && hooks.overviewNode?.(msg); // ▶ in two voices, and the sound file (decision 619)
    if (ov) col.append(ov);
    if (msg.recap && !msg.streaming && hooks.recapChats) col.append(hooks.recapChats(msg)); // /recap: the chats it is about (decision 616)
    // a picture being made on the phone for this reply (decision 314): the picture so far, a slow bar and the step
    const lp = liveByMsg.get(msg);
    if (lp) {
      const n = liveImageNode(lp, liveNodes.get(msg));
      liveNodes.set(msg, n);
      col.append(n);
    } else liveNodes.delete(msg);
    const choices = !msg.streaming && index === state.current.messages.length - 1 ? parseChoices(said) : [];
    if (choices.length) {
      const row = el('div', 'choice-chips');
      const said = parseChoices(mySide); // the same options in your language, when all of them came back
      const label = said.length === choices.length ? said : choices;
      for (const [i, c] of choices.entries()) {
        const b = el('button', 'chip choice', label[i]);
        b.onclick = () => hooks.pickChoice?.(label[i], c);
        row.append(b);
      }
      col.append(row);
    }
    if (msg.proactive && !msg.streaming) col.append(el('div', 'msg-note proactive-note', '💬 Wrote first, while you were away'));
    if (msg.note && msg.streaming) {
      const now = el('div', 'msg-note app-progress', `⏳ ${msg.note}`); // what the app is doing: as quiet as a notice, gone when the reply starts
      now.setAttribute('role', 'status');
      col.append(now);
    }
    if (msg.error) col.append(el('div', 'msg-error', msg.error));
    // out of Anthropic credits (decision 227): top up in the browser, or send it again with another model
    if (msg.error && !msg.streaming && isCreditsOut(msg.error)) {
      const row = el('div', 'msg-resume-row credits-row');
      const bill = el('button', 'act', '💳 Open Billing');
      bill.onclick = () => openExternal('https://platform.claude.com/settings/billing');
      const other = el('button', 'act', '↻ Another model');
      other.title = 'Send it again with a model from another provider';
      other.onclick = () => {
        openMsgMenu(state.current.messages.indexOf(msg));
        document.getElementById('mm-retry-model')?.click();
      };
      row.append(bill, other);
      col.append(row);
    }
    // an agent reply that stopped after some tool steps goes on from them – Retry starts it over (decision 199)
    const resumable = !msg.streaming && hooks.canResume?.(state.current, msg);
    if (resumable && msg.error) {
      const row = el('div', 'msg-resume-row');
      const go = el('button', 'act', '▶ Resume');
      go.title = 'Go on from the steps it finished – they are not run again';
      go.onclick = () => hooks.resumeReply?.();
      const n = (msg.rounds || []).reduce((k, r) => k + r.calls.length, 0);
      row.append(go, el('span', 'dim', ` from its ${n} finished step${n === 1 ? '' : 's'} (Retry starts over)`));
      col.append(row);
    }
    if (msg.error && state.current?.resumeAt && index === state.current.messages.length - 1) {
      // an agent starts over with your message (decision 608); a model goes on from its finished steps
      const agent = state.current.resumeOf && hooks.phoneAgentName?.(state.current);
      const row = el('div', 'msg-resume', agent ? `Sends your message again at ${fmtResume(state.current.resumeAt)}, when your ${agent} limit resets. ` : `Tries again at ${fmtResume(state.current.resumeAt)}, when your allowance resets. `);
      const x = el('button', 'link-btn', 'Cancel');
      x.onclick = () => hooks.cancelResume?.(state.current);
      row.append(x);
      col.append(row);
    }
    // an agent's limit, with that switch off: once for this message, by your tap (decision 608)
    if (msg.error && state.current?.resumeOffer > Date.now() && index === state.current.messages.length - 1 && sameResumer(state.current)) {
      const row = el('div', 'msg-resume', `Your ${hooks.phoneAgentName?.(state.current) || 'plan'} limit resets at ${fmtResume(state.current.resumeOffer)}. `);
      const go = el('button', 'link-btn', 'Send my message again then');
      go.onclick = () => hooks.acceptResume?.(state.current);
      row.append(go);
      col.append(row);
    }
    // its spending limit paused it (decision 630): going on gives it the same amount again
    if (msg.paused && !msg.streaming && index === state.current.messages.length - 1) {
      const row = el('div', 'msg-resume paused-row', '⏸ Your limit for one reply. ');
      const go = el('button', 'act', '▶ Continue');
      go.onclick = () => hooks.goOnPaused?.();
      const set = el('button', 'link-btn', 'Change the limit');
      set.onclick = () => hooks.openUsage?.();
      row.append(go, ' ', set);
      col.append(row);
    }
    if (msg.cut && !msg.streaming) {
      const note = el('div', 'msg-cut');
      const lim = msg.cut.maxTokens ? ` (${msg.cut.maxTokens} tokens)` : '';
      if (msg.cut.reason === 'length')
        note.append(el('b', null, said.trim() ? `✂ Cut off – this reply hit its length limit${lim}.` : `✂ No reply – the model used up its length limit${lim} before writing anything.`), el('span', 'dim', ' Raise “Max reply length” in the character’s or this chat’s sampler settings, in Settings › Roleplay presets › samplers, or the endpoint’s max tokens.'));
      else if (msg.cut.reason === 'closed') {
        note.append(el('b', null, '⚠ The app was closed (or Android stopped it) before this reply was finished.'));
        const q = unsureCalls(msg.rounds, !!msg.acpParts);
        // decision 666: said to you as to the model
        if (q.length) note.append(el('span', 'dim', ` Not known whether ${q.length === 1 ? 'this was' : 'these were'} done: ${q.map((c) => [toolLabel(c.name), (toolSubject(c) || callArgs(c).command || '').replace(/\s+/g, ' ').slice(0, 80)].filter(Boolean).join(': ')).join('; ')}.`));
      }
      else if (msg.cut.reason === 'repeat') note.append(el('b', null, '🔁 Stopped: the model kept writing the same words over and over. One copy is kept – Retry, or try another model.'));
      else note.append(el('b', null, '⚠ The connection ended before the reply was finished.'));
      // text was being written when it stopped: Continue finishes the text; stopped between tool steps: Resume
      if (resumable && !msg.content?.trim()) {
        const go = el('button', 'act', '▶ Resume');
        go.onclick = () => hooks.resumeReply?.();
        note.append(go);
      } else if (!msg.recap && index === state.current.messages.length - 1 && (msg.content?.trim() || (state.current.acp && msg.acpParts?.length))) {
        // (an agent of its own cut off at a tool step, no text yet: its session goes on – there was no button, decision 611)
        const go = el('button', 'act', '↻ Continue');
        go.onclick = continueReply;
        note.append(go);
      }
      col.append(note);
    }
    if (!msg.streaming && msg.checkpoint?.files?.length && !msg.checkpoint.undone) col.append(changesCard(msg.checkpoint.files));
    if (!msg.streaming && msg.outside?.length) col.append(outsideCard(msg.outside));
    // 📖 what this reply changed in the chat's living lorebook (decision 290)
    if (!msg.streaming && msg.loreChanges?.length) {
      const lore = el('div', 'lore-note');
      lore.append(el('span', null, `📖 Lorebook: ${hooks.livingSummary?.(msg.loreChanges) || ''}`));
      const undo = el('button', 'act', 'Undo');
      undo.onclick = () => hooks.undoLivingLore?.(state.current, msg);
      lore.append(undo);
      col.append(lore);
    }
    if (!msg.streaming) {
      const actions = el('div', 'msg-actions');
      if (!node.classList.contains('only-notice')) actions.append(iconAct('copy', 'Copy', () => copyText(mySide || '')));
      const here = () => state.current.messages.indexOf(msg); // by message, not by the position it had when drawn
      actions.append(iconAct('edit', 'Edit', () => editReply(here(), node)));
      if (index === state.current.messages.length - 1 && msg.content && !msg.error && msg.reviewOf == null && !msg.overview && !msg.recap) actions.append(iconAct('next', 'Continue', continueReply)); // an agent's reply goes on in its session (decision 396)
      if (msg.checkpoint && !msg.checkpoint.undone && !msg.streaming) {
        const undo = iconAct('undo', `Undo ${msg.checkpoint.count} file change${msg.checkpoint.count === 1 ? '' : 's'}`, () => undoFileChanges(msg), 'with-count');
        undo.append(el('span', 'act-count', String(msg.checkpoint.count)));
        actions.append(undo);
      }
      if (msg.alts?.length > 1) actions.append(pager(msg.altIndex, msg.alts.length, () => switchAlt(here(), -1), () => switchAlt(here(), 1), !msg.greeting, () => hooks.showVersions?.(here())));
      if (!msg.greeting) actions.append(iconAct('retry', 'Retry', () => (state.stream ? toast('Wait for the reply to finish') : regenerate({ index: here() }))));
      if (hooks.speak && said.trim()) actions.append(iconAct('speak', 'Read aloud', () => hooks.speak(msg)));
      hooks.modButtons?.(actions, msg);
      const more = el('button', 'act act-more', '⋯');
      more.setAttribute('aria-label', 'More');
      more.onclick = () => openMsgMenu(index);
      actions.append(more);
      const u = fmtUsage(msg.usage);
      if (u) actions.append(el('span', 'act-meta', u));
      col.append(actions);
      if (msg.storyNote) {
        const sn = el('button', 'act story-note', '📜 Story memory updated');
        sn.onclick = () => {
          openChatSheet({ settings: true });
          $('#story-box').open = true;
        };
        col.append(sn);
      }
      if (msg.memoryNotes?.length) {
        const det = el('details', 'mem-note');
        det.append(el('summary', null, `🧠 ${saidBy(state.current, msg)} remembered (${msg.memoryNotes.length})`));
        const ul = el('ul');
        msg.memoryNotes.forEach((n) => ul.append(el('li', null, n)));
        const manage = el('button', 'act', 'Manage memory');
        manage.onclick = () => openMemory(msg.personaId);
        det.append(ul, manage);
        if (msg.memoryLog) {
          const undo = el('button', 'act', 'Undo');
          undo.title = 'Forget what this reply taught';
          undo.onclick = () => undoMemory(msg);
          det.append(undo);
        }
        col.append(det);
      }
    }
  }
  // a chat that only has a character's greeting: let the user still pick another character
  if (msg.greeting && index === 0 && state.current?.messages.every((m) => m.greeting) && !isGroup()) {
    const strip = el('div', 'greet-picker');
    strip.append(el('span', 'empty-label', appMode === 'rp' ? 'Roleplay with' : 'Talk to'));
    const row = el('div', 'persona-row compact');
    for (const x of personas().filter((q) => rpPersonaFlag(q) === (appMode === 'rp') || q.id === msg.personaId)) {
      const b = el('button', 'persona-pick' + (x.id === msg.personaId ? ' active' : ''));
      b.append(avatarEl(x.avatar, 34), el('span', null, x.name));
      b.onclick = () => setChatPersona(x.id);
      row.append(b);
    }
    strip.append(row);
    node.classList.add('has-divider');
    node.prepend(strip);
  }
  // the summary divider lives inside the first message that's still sent in full,
  // so messagesEl.children stays index-aligned with conv.messages
  const ws = state.current?.windowStart;
  if (ws && ws === index && ws > (state.current.summary?.upto || 0)) {
    node.classList.add('has-divider');
    const lim = contextLimit(state.current);
    node.prepend(el('div', 'window-divider', `🪟 ${ws} older message${ws === 1 ? '' : 's'} above are no longer sent (${lim.auto ? `kept just under the model's limit: ${fmtTokens(lim.tokens)} tokens` : `this chat is limited to ${fmtTokens(lim.tokens)} tokens`}).${state.current.story?.text ? ' 📜 Story memory keeps the important events.' : storyOn(state.current) ? ' 📜 Story memory will record them.' : ''}`));
  }
  if (state.current?.summary?.upto && state.current.summary.upto === index) {
    node.classList.add('has-divider');
    node.prepend(summaryDivider());
  }
  if (msg.role === 'assistant') hooks.keepEdit?.(msg, node);
  return node;
}

// ---------- tool cards ----------
// a call's arguments, parsed once per change (the subject and the card both need them, every frame while streaming)
const argsSeen = new WeakMap();
/** message → its live picture block, kept so a redraw moves the same node (the bar keeps moving, the preview is not reloaded) */
const liveNodes = new WeakMap();
/**
 * A step of a picture being made in a chat (decision 323): its block is updated where it is, not the whole message
 * drawn again. Redrawing a tall reply with pictures on every step made scrolling stutter on a phone and pulled the
 * view back down. → false when the block is not on screen yet (the message is then drawn once, as before).
 */
function updateLive(msg) {
  const n = liveNodes.get(msg);
  const lp = liveByMsg.get(msg);
  if (!lp || !n?.isConnected) return false;
  // only measured when it will follow the end: reading the height lays the chat out, on every step (323 review)
  const follow = stickToBottom && !touching;
  const h = follow ? messagesEl.scrollHeight : 0;
  liveImageNode(lp, n);
  if (follow && messagesEl.scrollHeight !== h) scrollBottom();
  return true;
}
function callArgs(c) {
  const raw = c.arguments || '{}';
  const got = argsSeen.get(c);
  if (got?.raw === raw) return got.a;
  let a = {};
  try {
    a = JSON.parse(raw);
  } catch {
    /* streaming / partial */
  }
  argsSeen.set(c, { raw, a });
  return a;
}
function toolSubject(c) {
  const a = callArgs(c);
  if (c.name === 'pc_write' && a.from_phone) return `${a.from_phone} → ${a.path || ''}`; // which file of the phone leaves it (decision 735)
  if (c.name === 'web_search') return a.query || '';
  if (c.name === 'places' || c.name === 'phone_status' || c.name === 'phone_control' || c.name === 'take_photo' || c.name === 'usb_storage' || c.name === 'notifications' || c.name === 'messages') return c.display?.path || a.category || a.name || a.action || a.what || '';
  if (c.name === 'save_tool') return 'tool_' + (a.name || '');
  if (c.name === 'claude_code' || c.name === 'antigravity' || c.name === 'codex') return String(a.task || '').replace(/\s+/g, ' ').slice(0, 80);
  if (c.name.startsWith('mcp_') && mcpDestructive(c.name)) return '⚠ its server says this can delete or overwrite · ' + Object.values(a).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ').slice(0, 70);
  if (c.name.startsWith('tool_') || c.name.startsWith('mcp_')) return Object.values(a).map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ').slice(0, 80);
  if (c.name === 'browser') return [a.action, a.url || a.selector || a.text || (a.element != null ? '#' + a.element : '') || a.property].filter(Boolean).join(' ').slice(0, 80);
  if (c.name === 'find_symbol') return a.name || '';
  if (c.name === 'shell_job' && a.action === 'send') return `types ${[a.text, a.key].filter(Boolean).join(' ')}`.replace(/\s+/g, ' ').slice(0, 80); // decision 615
  if (c.name === 'fetch_url') return (a.urls || []).map((u) => u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)).join(', ');
  if (c.name === 'run_python') return (a.code || c.arguments || '').split('\n').find((l) => l.trim() && !l.startsWith('import') && !l.startsWith('from')) || '';
  return a.path || '';
}

/** The point of a failure in one line: the last line of a Python traceback, or the first line of the message. */
function shortError(c) {
  const raw = String(c.display?.error || c.result || '').replace(/^Error:\s*/i, '').trim();
  if (!raw) return '';
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const pick = /Traceback|File "/.test(raw) ? lines.filter((l) => !/^(File |Traceback|\^|~)/.test(l)).at(-1) : lines[0];
  return (pick || lines[0]).slice(0, 110);
}

/** Which files a reply changed, each with its diff (folded). */
function changesCard(files) {
  const det = el('details', 'changes-card');
  const add = files.reduce((n, f) => n + (f.added || 0), 0);
  const del = files.reduce((n, f) => n + (f.removed || 0), 0);
  const sum = el('summary', null, `📝 ${files.length} file${files.length === 1 ? '' : 's'} changed `);
  sum.append(el('span', 'ch-add', `+${add}`), ' ', el('span', 'ch-del', `−${del}`));
  det.append(sum);
  for (const f of files) {
    const fd = el('details', 'ch-file');
    const s = el('summary', null, f.path + ' ');
    s.append(el('span', 'ch-kind', f.kind === 'created' ? 'new ' : f.kind === 'deleted' ? 'deleted ' : ''), el('span', 'ch-add', f.added ? `+${f.added} ` : ''), el('span', 'ch-del', f.removed ? `−${f.removed}` : ''));
    fd.append(s);
    if (f.diff?.length) {
      const pre = diffBlock(f.diff);
      hooks.noteLines?.(pre, f.path, f.diff); // tap a line to comment on it (decision 611)
      fd.append(pre);
    }
    else fd.append(el('div', 'hint', f.binary ? 'Binary file' : 'No text changes'));
    det.append(fd);
  }
  if (hooks.notesBar && files.some((f) => f.diff?.length)) det.append(hooks.notesBar());
  return det;
}

/** Files the shell changed in a clone outside /workspace (decision 402): names only, and why there is no undo. */
function outsideCard(paths) {
  const det = el('details', 'changes-card outside-card');
  det.append(el('summary', null, `🐧 ${paths.length} file${paths.length === 1 ? '' : 's'} changed outside /workspace`));
  det.append(el('div', 'hint', 'In the Linux shell only: Undo does not bring these back. git diff in that folder shows the changes, git checkout puts a file back.'));
  for (const p of paths) det.append(el('div', 'ch-file ch-outside', p));
  return det;
}

/** [{ t: ' ' | '+' | '-' | '…', s }] → a small coloured diff. */
export function diffBlock(ops) {
  const pre = el('pre', 'tool-out tool-diff');
  for (const o of ops) pre.append(el('span', o.t === '+' ? 'd-add' : o.t === '-' ? 'd-del' : o.t === '…' ? 'd-gap' : 'd-same', (o.t === '…' ? '  … ' : o.t + ' ') + (o.s || ' ')));
  return pre;
}

const GROUP_AT = 3; // this many calls in a row fold into one box
const toolName = (c) => (TOOL_LABELS[c.name] || [null, c.name.startsWith('tool_') ? c.name.slice(5) : c.name])[1];

/**
 * A run of tool calls → nodes for the chat. A short run is drawn card by card; a longer one becomes one folded box
 * whose header says how many steps, which tools (browser ×7 · python ×2 …), what is running now and what failed.
 * The pictures calls made stay visible under the box. run: [{ c, k }] (k: a stable key, for keeping the box open).
 */
// A reply still arriving is drawn again on every update (paintMessage). Its earlier rounds' text and its finished tool
// cards do not change any more: each is built once (markdown, code colouring) and copied after that, with the HTML it was
// built as noted, so patchStreaming does not have to read it back either (decision 256). Kept per message by place
// (round n, call n.m) and checked against what it was built from – a Claude Code reply's rounds and calls are new objects
// on every update. Only while it streams: a finished reply is built fresh, so a changed setting (maths, code colours) shows.
const builtOnce = new WeakMap();
let builtSeq = 0; // each build's own number (_v): a "N steps" box is the same as before when all its cards are (258)
function cachedNode(cache, key, of, build) {
  const hit = cache?.get(key);
  if (hit && hit.of.length === of.length && hit.of.every((v, i) => v === of[i])) {
    const n = hit.tpl.cloneNode(true);
    n._src = hit.src;
    n._v = hit.v;
    return n;
  }
  const n = build();
  n._v = ++builtSeq;
  if (!cache) return n;
  const tpl = n.cloneNode(true); // kept as built: the copy on screen gets its emoji turned into icons
  n._src = tpl.outerHTML;
  cache.set(key, { of, tpl, src: n._src, v: n._v });
  return n;
}
// what a finished card's output is compared by: a Claude Code call's display is a new { output } on every update – its
// text is compared; any other display is set once when the call ends, so the object itself (no copy to text, 258)
const displayKey = (d) => {
  if (!d) return null;
  const k = Object.keys(d);
  return k.length === 1 && k[0] === 'output' ? d.output : k.length ? d : null;
};
const liveCache = (msg) => {
  if (!msg.streaming) return (builtOnce.delete(msg), streamMd.delete(msg), null); // finished: they were kept as long as the chat was
  let c = builtOnce.get(msg);
  if (!c) builtOnce.set(msg, (c = new Map()));
  return c;
};
function roundText(text, cache, key) {
  return cachedNode(cache, key, [text], () => {
    const t = el('div', 'md round-text');
    t.innerHTML = renderMarkdown(text);
    return t;
  });
}
const FINISHED = new Set(['done', 'error', 'cancelled']);
// The cards of a finished reply's closed "N steps" box are built when it is opened, and what is in one of them (coloured
// code, output) when that card is: all of it at once made an agent chat many times the elements it showed. Opened by a
// tap it is there before the box opens (the click listener below), opened by code a moment later (its toggle event);
// a message drawn again fills what was in use first (fillUsed).
const unfilled = new WeakMap(); // the box or card → builds what is in it
function fillFold(det) {
  const build = unfilled.get(det);
  if (!build) return;
  unfilled.delete(det);
  build();
}
/** The step boxes and cards of a redrawn message that were open, or have something open inside, are filled before the two are compared. */
function fillUsed(old, node) {
  if (!old || node.classList.contains('streaming-msg')) return; // a reply being written has everything built
  const was = new Map([...old.querySelectorAll('.tool-group, .tool-card')].map((d) => [d.dataset.k, d]));
  const loose = old.querySelector('.msg-col > .tool-card[data-touched]'); // it can be in one of the boxes now
  // the boxes first: that puts the cards there
  for (const kind of ['.tool-group', '.tool-card'])
    for (const nd of node.querySelectorAll(kind)) {
      const od = was.get(nd.dataset.k);
      if (od ? od.open || od.querySelector('[data-touched], .code-wrap.expanded, [data-wrap-touched]') : loose) fillFold(nd);
    }
}
function toolRun(run, cache = null) {
  if (!run.length) return [];
  const later = !cache && run.length >= GROUP_AT;
  const card = ({ c, k }) => {
    const build = () => {
      const d = toolCard(c, later);
      d.dataset.k = 'c' + k;
      return d;
    };
    // a call still running or being written changes from one update to the next: built each time
    if (!cache || !FINISHED.has(c.status)) {
      const n = build();
      n._v = ++builtSeq;
      return n;
    }
    return cachedNode(cache, 'c' + k, [c.name, c.status, c.statusText, c.arguments, c.result, c.error, displayKey(c.display)], build);
  };
  const page = (x) => hooks.mcpAppBox?.(x.c); // the page its MCP server gave with the result (decision 620)
  if (run.length < GROUP_AT) return run.flatMap((x) => [card(x), callGallery(x.c), page(x)].filter(Boolean));
  const calls = run.map((x) => x.c);
  const busy = calls.filter((c) => c.status === 'running' || c.status === 'writing');
  const failed = calls.filter((c) => c.status === 'error').length;
  const stopped = calls.filter((c) => c.status === 'cancelled').length;
  const counts = new Map();
  for (const c of calls) counts.set(toolName(c), (counts.get(toolName(c)) || 0) + 1);
  const det = el('details', `tool-group${busy.length ? ' running' : ''}${failed ? ' has-error' : ''}`);
  det.dataset.k = 'g' + run[0].k;
  const sum = el('summary');
  sum.append(el('span', 'tool-icon', '🛠'), el('span', 'tool-label', `${calls.length} steps`));
  sum.append(el('span', 'tool-subj tg-kinds', [...counts].map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(' · ')));
  const ms = calls.reduce((t, c) => t + (c.display?.ms || 0), 0);
  sum.append(
    busy.length
      ? el('span', 'tool-status spin', 'working…')
      : el('span', 'tool-status', ([failed && `✗ ${failed} failed · `, stopped && `– ${stopped} not finished · `].filter(Boolean).join('') || '✓') + (ms ? ` ${(ms / 1000).toFixed(1)}s` : '')),
  );
  // what it is doing right now, so the folded box still shows progress
  const now = busy[busy.length - 1];
  if (now) {
    const line = el('span', 'tg-now');
    const subj = toolSubject(now);
    line.append(el('b', null, toolName(now)), subj ? ' ' + subj.slice(0, 80) : '', now.statusText ? ` – ${now.statusText}` : '');
    sum.append(line);
  }
  det.append(sum);
  const body = el('div', 'tool-group-body');
  const fill = () => body.append(...run.map(card));
  if (later) unfilled.set(det, fill);
  else fill();
  det.append(body);
  // while the reply streams: the box is told apart by its cards' build numbers – not by reading back its HTML (all its
  // cards) on every update to see whether it changed (258)
  if (cache) det._src = `g:${det.dataset.k}:${[...body.children].map((n) => n._v).join(',')}`;
  const pics = run.flatMap((x) => [callGallery(x.c), page(x)]).filter(Boolean);
  return [det, ...pics];
}

/** later: what is in the card is built when it is opened (fillFold). */
function toolCard(c, later = false) {
  const mcpName = c.name.startsWith('mcp_') && c.name !== 'mcp';
  const [icon, label] =
    TOOL_LABELS[c.name] ||
    (c.name.startsWith('tool_') ? ['🧰', c.name.slice(5)] : mcpName ? ['🔌', c.display?.server ? `${c.display.server}: ${c.name.split('_').slice(2).join('_')}` : c.name.slice(4)] : c.name === 'mcp' ? ['🔌', 'MCP'] : ['🛠', c.name]);
  const det = el('details', `tool-card ${c.status || ''}`);
  const sum = el('summary');
  sum.append(el('span', 'tool-icon', icon), el('span', 'tool-label', label));
  const subj = toolSubject(c);
  if (subj) sum.append(el('span', 'tool-subj', subj.slice(0, 80)));
  const st = c.status === 'running' || c.status === 'writing' ? el('span', 'tool-status spin', c.statusText || (c.status === 'writing' ? 'writing…' : 'running…')) : el('span', 'tool-status', c.status === 'error' ? '✗' : c.status === 'cancelled' ? '–' : '✓' + (c.display?.ms ? ` ${(c.display.ms / 1000).toFixed(1)}s` : ''));
  sum.append(st);
  det.append(sum);
  const body = el('div', 'tool-body');
  if (later) unfilled.set(det, () => fillCard(body, c));
  else fillCard(body, c);
  det.append(body);
  // a failed step stays folded (an opened code box per failure buries the chat); its reason is one line under the title
  if (c.status === 'error') {
    const why = shortError(c);
    if (why) {
      det.classList.add('has-err');
      sum.append(el('span', 'tool-errmsg', why));
    }
  }
  return det;
}

function fillCard(body, c) {
  const d = c.display || {};
  const args = callArgs(c);
  if (c.name === 'save_tool') {
    const code = el('div', 'md');
    code.innerHTML = renderMarkdown('```python\n' + (args.code ?? '') + '\n```', c.status === 'writing');
    body.append(el('div', 'hint', args.description || ''), code);
  } else if (c.name === 'run_python') {
    const code = el('div', 'md');
    code.innerHTML = renderMarkdown('```python\n' + (args.code ?? c.arguments ?? '') + '\n```', c.status === 'writing');
    body.append(code);
    if (d.output) body.append(el('pre', 'tool-out', d.output));
    if (c.status === 'error' && !d.output && c.result) body.append(el('pre', 'tool-out err', c.result.slice(0, 3000))); // the full reason is in here when you open the card
  } else if (c.name === 'run_script') {
    // the program, then each tool call it made (what it was about, and whether it worked), then what it printed
    const code = el('div', 'md');
    code.innerHTML = renderMarkdown('```js\n' + (args.code ?? d.code ?? '') + '\n```', c.status === 'writing');
    body.append(code);
    if (d.steps?.length) {
      body.append(el('div', 'hint', `${d.calls} tool call${d.calls === 1 ? '' : 's'} from the script:`));
      const ul = el('ul', 'todo-list script-steps');
      for (const s of d.steps) ul.append(el('li', s.status === 'error' ? 'todo-pending' : 'todo-done', `${s.status === 'error' ? '✗' : s.status === 'running' ? '…' : '✓'} ${s.name === 'delegate' ? '🤝 Helper' : s.name}${s.label ? ' · ' + s.label : ''}`));
      if (d.more) ul.append(el('li', 'dim', `… and ${d.more} more`));
      body.append(ul);
    }
    if (d.output) body.append(el('pre', 'tool-out', d.output.slice(0, 3000)));
    else if (c.result) body.append(el('pre', 'tool-out', c.result.slice(0, 3000)));
  } else if (c.name === 'todo_write' || (d.todos && d.todos.length)) {
    const ul = el('ul', 'todo-list');
    for (const it of d.todos || []) ul.append(el('li', 'todo-' + it.status, `${it.status === 'done' ? '☑' : it.status === 'in_progress' ? '▶' : '☐'} ${it.text}`));
    body.append(ul);
  } else if (c.name === 'ask_user' && d.answer) {
    body.append(el('div', 'hint', `You answered: ${d.answer}`));
  } else if (c.name === 'web_search' && d.results?.length) {
    if (d.engines?.length) body.append(el('div', 'tool-engines', 'via ' + d.engines.join(', ')));
    const ul = el('ul', 'tool-links');
    d.results.forEach((r) => {
      const li = el('li');
      const a = el('a', null, r.title || r.url);
      a.href = r.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      li.append(a, el('span', 'dim', ' ' + r.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]));
      ul.append(li);
    });
    body.append(ul);
  } else if ((c.name === 'delegate' || c.name === 'claude_code' || c.name === 'antigravity' || c.name === 'codex') && (d.task || args.task)) {
    // what the helper (or Claude Code, decision 167) was asked, which steps it took on its own, and what it answered
    if (c.name === 'claude_code') body.append(el('div', 'hint', `${d.path || 'Claude Code'} · in this chat's files, on your Claude plan`));
    else if (c.name === 'antigravity') body.append(el('div', 'hint', `${d.path || 'Antigravity'} · in this chat's files, on your Google account`));
    else if (c.name === 'codex') body.append(el('div', 'hint', `${d.path || 'Codex'} · in this chat's files, on your ChatGPT account`));
    else body.append(el('div', 'hint', `${d.path ? d.path + ' · ' : ''}${{ read: 'may read', full: 'may run code and write' }[d.mode || args.tools] || 'no tools'}`));
    body.append(el('pre', 'tool-out', String(d.task || args.task).slice(0, 600)));
    if (d.steps?.length) {
      const ul = el('ul', 'todo-list');
      const mark = { error: '✗', running: '…', waiting: '⏳', 'not run': '–' };
      for (const s of d.steps) ul.append(el('li', s.status === 'error' || s.status === 'not run' ? 'todo-pending' : 'todo-done', `${mark[s.status] || '✓'} ${s.name}${s.label ? ' · ' + s.label : ''}${s.status === 'not run' ? ' (not run)' : ''}`));
      body.append(ul);
    }
    if (d.copy?.conflicts.length) body.append(el('div', 'tool-checks bad', `⚠ Changed in the chat too, so not written over: ${d.copy.conflicts.join(', ')}. The assistant settles it.`)); // decision 618
    if (d.output) body.append(el('pre', 'tool-out', d.output.slice(0, 3000)));
    else if (c.result) body.append(el('pre', 'tool-out', c.result.slice(0, 3000)));
  } else if (d.diff?.length) {
    // edit_file / write_file over an existing file: what changed, not the whole result
    if (d.syntax) body.append(el('div', 'tool-syntax', '⚠ ' + d.syntax));
    if (d.checks) body.append(el('div', 'tool-checks' + (d.checks.includes('⚠') ? ' bad' : ''), d.checks)); // decision 592
    body.append(diffBlock(d.diff));
  } else if (c.result) body.append(el('pre', 'tool-out', c.result.slice(0, 3000)));
  // a command that still runs can be typed into (decision 615); the line for it is by the message box, where it stays put
  if (d.job && d.running && hooks.jobRuns?.(d.job)) {
    const b = el('button', 'ghost-btn small job-open', '⌨ See it and type into it');
    b.onclick = () => hooks.openJob(d.job);
    body.append(b);
  }
  if (d.error && c.name === 'run_python' && !d.output) body.append(el('pre', 'tool-out err', d.error));
  if (d.files?.length) {
    const files = el('div', 'tool-files');
    d.files.forEach((f) => files.append(wsFileChip(f)));
    body.append(files);
  }
}

const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', csv: 'text/csv', json: 'application/json', html: 'text/html', txt: 'text/plain', md: 'text/markdown', zip: 'application/zip' };
const mimeOf = (p) => MIME[p.split('.').pop().toLowerCase()] || 'application/octet-stream';
// a picture's address for an <img>: the newest 150 used are kept, older ones let go (each held a full copy of its file for
// the whole session, decision 258). A picture already shown stays on screen; drawn again, it gets a new address.
const blobUrls = new Map();
const BLOBS_KEPT = 150;
function wsBlobUrl(convId, path, data) {
  const k = convId + ':' + path + ':' + data.byteLength;
  let u = blobUrls.get(k);
  if (u) blobUrls.delete(k);
  else u = URL.createObjectURL(new Blob([data], { type: mimeOf(path) }));
  blobUrls.set(k, u);
  while (blobUrls.size > BLOBS_KEPT) {
    const [old, url] = blobUrls.entries().next().value;
    blobUrls.delete(old);
    URL.revokeObjectURL(url);
  }
  return u;
}
/** img.src = make() once the picture comes near the screen: a long list of files makes addresses only for what you see. */
let nearScreen = null;
function lazySrc(img, make) {
  if (typeof IntersectionObserver !== 'function') return void (img.src = make());
  nearScreen ||= new IntersectionObserver(
    (list) => {
      for (const e of list) {
        if (!e.isIntersecting) continue;
        nearScreen.unobserve(e.target);
        const m = e.target._make;
        delete e.target._make;
        if (m) e.target.src = m();
      }
    },
    { rootMargin: '300px' },
  );
  img._make = make;
  nearScreen.observe(img);
}

/** Images one tool call made or changed (run_python, saved tools, screenshots). */
function callGallery(c) {
  // start_chat (decision 520): the chat it started, a tap away
  if (c.name === 'start_chat') return c.status === 'done' && c.display?.chatId ? chatLink(c.display.chatId, c.display.path) : null;
  const ws = state.current && wsCacheSync(state.current.id);
  if (!ws || c.status === 'error' || c.status === 'cancelled' || c.status === 'running' || c.status === 'writing') return null;
  if (!(c.name === 'run_python' || c.name === 'screenshot_page' || c.name === 'take_photo' || c.name.startsWith('tool_'))) return null;
  const paths = [];
  for (const f of c.display?.files || []) {
    const p = String(f).replace(/^\/?workspace\//, '').replace(/^\/+/, '');
    if (IMG_EXT.test(p) && ws.files[p] && !paths.includes(p)) paths.push(p);
  }
  return paths.length ? imageGallery(paths) : null;
}
/** A button that opens another chat (one start_chat started, or the one that started this). */
function chatLink(id, title, label = 'Open') {
  const there = (state.convs || []).find((x) => x.id === id);
  const b = el('button', 'ghost-btn small chat-link', there ? `↗ ${label} “${chatTitle(there, title || 'chat')}”` : `↗ “${title || 'chat'}” (deleted)`);
  b.type = 'button';
  b.disabled = !there;
  b.onclick = () => selectConv(id);
  return b;
}
function imageGallery(all) {
  const paths = all.slice(-8); // a long session can write dozens of intermediate pictures: show the newest
  const g = el('div', 'agent-images' + (paths.length === 1 ? ' one' : ''));
  if (all.length > paths.length) g.append(el('div', 'msg-image-more', `${all.length - paths.length} earlier image${all.length - paths.length === 1 ? '' : 's'} are in the chat's files`));
  for (const p of paths) {
    const b = el('button', 'msg-image');
    const img = el('img');
    img.src = wsBlobUrl(state.current.id, p, wsCacheSync(state.current.id).files[p].data);
    img.alt = p.split('/').pop();
    img.loading = 'lazy';
    b.append(img, el('span', 'msg-image-name', p.split('/').pop()));
    b.onclick = () => openWsFile(p);
    g.append(b);
  }
  return g;
}

function wsFileChip(path) {
  path = cleanPath(path) || path; // "/workspace/x" from a tool → the workspace's own name for it
  const conv = state.current;
  const chip = el('button', 'ws-chip');
  const ws = wsCacheSync(conv.id);
  const f = ws?.files[path];
  if (f && IMG_EXT.test(path)) {
    const img = el('img');
    img.src = wsBlobUrl(conv.id, path, f.data);
    chip.classList.add('img');
    chip.append(img);
  }
  chip.append(el('span', null, path.split('/').pop()));
  chip.onclick = (e) => {
    e.preventDefault();
    openWsFile(path);
  };
  return chip;
}

function summaryDivider() {
  const sum = state.current.summary;
  const d = el('details', 'summary-divider');
  d.append(el('summary', null, `📝 ${sum.upto} earlier messages were ${sum.style === 'structured' ? 'folded into a structured record (no model call)' : 'summarized'} to save context – tap to read`));
  const body = el('div', 'md');
  body.innerHTML = renderMarkdown(sum.text);
  const undo = el('button', 'act', 'Remove summary (send everything again)');
  undo.onclick = () => {
    delete state.current.summary;
    persist();
    hooks.redrawChat();
  };
  d.append(body, undo);
  return d;
}

function modelName(id) {
  // a background job on Claude Code (decision 169): "Claude Code · Sonnet"
  if (typeof id === 'string' && id.startsWith('claude-code:')) return `Claude Code · ${hooks.ccModelName?.(id.slice(12)) || id.slice(12)}`;
  const agent = agentOfModel(id);
  if (agent) return hooks.phoneAgents?.[agent.id]?.modelName(agentModelValue(id)) || id; // decision 594
  return state.models.find((m) => m.id === id)?.name || id;
}

const RENDER_CHUNK = 24;
const RENDER_FIRST = 8; // drawn at once when a chat opens; the rest of the chunk right after it is on screen (decision 561)
var renderedFrom = 0;
const msgNode = (i) => messagesEl.querySelector(`:scope > .msg[data-mi="${i}"]`);
const olderObserver = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && renderOlder(), { root: messagesEl, rootMargin: '600px 0px 0px 0px' });
function olderSentinel() {
  const b = el('button', 'older-msgs', `↑ ${renderedFrom} earlier message${renderedFrom === 1 ? '' : 's'}`);
  b.onclick = () => renderOlder();
  setTimeout(() => b.isConnected && olderObserver.observe(b), 400);
  return b;
}
/** Prepend the next chunk of older messages, keeping the visible position. */
function renderOlder(all = false, upto = null) {
  const sentinel = messagesEl.querySelector(':scope > .older-msgs');
  if (!sentinel || !state.current) return;
  olderObserver.unobserve(sentinel);
  clearTimeout(trimTimer); // drawn to be looked at (trimOld)
  const from = all ? 0 : upto ?? Math.max(0, renderedFrom - RENDER_CHUNK);
  const frag = document.createDocumentFragment();
  for (let i = from; i < renderedFrom; i++) frag.append(messageNode(state.current.messages[i], i));
  const h0 = messagesEl.scrollHeight;
  const top0 = messagesEl.scrollTop;
  renderedFrom = from;
  sentinel.after(frag);
  sentinel.remove();
  if (renderedFrom > 0) messagesEl.prepend(olderSentinel());
  messagesEl.scrollTop = top0 + (messagesEl.scrollHeight - h0);
}

/** Draw the messages back to this one, when it is further up than what is drawn (decision 596). */
const reachMessage = (i) => {
  clearTimeout(trimTimer); // it is about to be shown
  if (i < renderedFrom) renderOlder(false, Math.max(0, i - 4));
};

// Back at the end of a chat you scrolled far up in, the older messages are taken off the page again: drawn, they were
// kept until another chat was opened. The ones you used stay, with all that follow them.
const trimTop = speedSwitch({ id: 'trim-top', group: 'chats', name: 'Take old messages off the page when you are back at the end of a chat', hint: 'When more than 48 are drawn, all but the newest 24. The chat keeps them, and scrolling up shows them again. Off: they stay in memory until you open another chat.' });
var trimTimer = 0;
function trimSoon() {
  clearTimeout(trimTimer);
  if ((state.current?.messages?.length || 0) - renderedFrom > 2 * RENDER_CHUNK) trimTimer = setTimeout(trimOld, 300);
}
// what in a message can be opened, turned, filled in or played: its state is only on the page, so the message is noted
const USES = 'button, summary, input, textarea, select, audio, video, canvas, .code-wrap, .voice-clip';
const noteUse = (e) => {
  const n = e.target.closest?.(USES) && !e.target.closest('.msg-actions') && e.target.closest('.msg[data-mi]');
  if (n) n._used = true;
};
for (const ev of ['click', 'input', 'play']) messagesEl.addEventListener(ev, noteUse, true);
messagesEl.addEventListener('pointerdown', (e) => e.target.closest?.('.map-view') && noteUse(e), { capture: true, passive: true }); // a map is dragged, not tapped
function trimOld() {
  const msgs = state.current?.messages;
  if (!trimTop() || !msgs || renderedConv !== state.current || !stickToBottom || touching || !$('#find-bar').hidden) return;
  const sel = getSelection();
  const marked = sel?.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
  // a page in a frame (a mod's, an MCP server's) would start anew, and whether it was used cannot be seen from here
  const inUse = (n) => n._used || msgs[n.dataset.mi]?.streaming || liveByMsg.has(msgs[n.dataset.mi]) || marked?.intersectsNode(n) || n.querySelector('iframe, .edit-box');
  const nodes = [...messagesEl.querySelectorAll(':scope > .msg[data-mi]')];
  let k = 0;
  while (k < nodes.length - RENDER_CHUNK && !inUse(nodes[k])) k++;
  // what stays reaches further up than where older messages are drawn by themselves (olderObserver)
  const vt = messagesEl.getBoundingClientRect().top;
  while (k > 0 && nodes[k].getBoundingClientRect().top > vt - 700) k--;
  if (k < RENDER_CHUNK) return; // not worth it
  const dist = distFromBottom();
  const sentinel = messagesEl.querySelector(':scope > .older-msgs');
  if (sentinel) {
    olderObserver.unobserve(sentinel);
    sentinel.remove();
  }
  for (const n of nodes.slice(0, k)) n.remove();
  renderedFrom = Number(nodes[k].dataset.mi);
  messagesEl.prepend(olderSentinel());
  messagesEl.scrollTop = messagesEl.scrollHeight - messagesEl.clientHeight - dist; // what you see stays where it is
  ownScroll = messagesEl.scrollTop;
}

// While streaming, finished paragraphs are rendered once and cached; only the unfinished tail is
// re-rendered each frame (long replies used to be fully re-parsed and re-highlighted per frame).
const picStreamText = (t) => picText(voiceAsText(t));
const streamMd = new WeakMap();
/**
 * A streaming reply drawn as two parts: the finished paragraphs (.md-done, the same element frame after frame while
 * they do not change, so they are not parsed, styled and laid out again) and the unfinished tail (.md-tail).
 */
function streamInto(body, msg, reuse, text) {
  const p = streamingParts(msg, text);
  const prev = reuse?.querySelector('.md > .md-done');
  const done = el('div', 'md-done');
  done.dataset.n = String(p.parts.length);
  done.dataset.k = String(p.key);
  const have = prev ? Number(prev.dataset.n) || 0 : -1;
  // the one on screen holds the first parts of this one: it stays, and only the newly finished parts are added to it
  if (prev && have <= p.parts.length && prev.dataset.k === String(have ? p.ends[have - 1] : 0)) {
    done.dataset.keep = '1';
    done._add = p.parts.slice(have); // see patchStreaming
    done._html = p.parts; // for when it cannot stay after all
  } else fillParts(done, p.parts);
  const tail = el('div', 'md-tail');
  tail.innerHTML = p.tail;
  body.append(done, tail);
}
function fillParts(done, parts) {
  done.replaceChildren(
    ...parts.map((h) => {
      const d = el('div', 'md-part');
      d.innerHTML = h;
      showTapped(d);
      return d;
    }),
  );
}

function streamingHtml(msg) {
  const p = streamingParts(msg);
  return p.parts.join('') + p.tail;
}
/**
 * A streaming reply in finished parts (each rendered once, when it was finished) and the unfinished tail.
 * → { parts: [html], ends: [length of the text each part ends at], key: finished length, tail: html }
 */
function streamingParts(msg, text = wordsOf(msg)) {
  let c = streamMd.get(msg);
  if (!c || !text.startsWith(c.prefix)) c = { prefix: '', parts: [], ends: [] };
  // up to the newest blank line that's outside a code fence / display math everything is final
  const cut = finishedUpTo(text, c.prefix.length);
  if (cut > c.prefix.length + 400 || (cut > c.prefix.length && !c.prefix)) {
    const seg = text.slice(c.prefix.length, cut);
    c = { prefix: text.slice(0, cut), parts: [...c.parts, renderMarkdown(picStreamText(stripChoices(seg)), false)], ends: [...c.ends, cut] };
    streamMd.set(msg, c);
  }
  return { parts: c.parts, ends: c.ends, key: c.prefix.length, tail: renderMarkdown(picStreamText(stripChoices(text.slice(c.prefix.length))), true) };
}

// the device self-test (src/perfsim.js) times these on the phone
globalThis.__ocmRenderTest = {
  // with every step box and card filled: it looks at what is in them
  messageNode: (...a) => {
    const node = messageNode(...a);
    for (const kind of ['.tool-group', '.tool-card']) node.querySelectorAll(kind).forEach(fillFold);
    return node;
  },
  streamingHtml,
  patchStreaming,
};

let renderedConv = null;
/** Another chat is open: the last one's messages go at once, its own are drawn a moment later (renderMessages). */
function clearMessages() {
  hooks.parkApps?.(messagesEl);
  messagesEl.innerHTML = '';
}
function renderMessages({ all = false } = {}) {
  // the search bar is open: another chat is searched anew; in the same one you stay where you are
  if (!$('#find-bar').hidden) {
    const same = renderedConv === state.current && findHits.length > 0;
    setTimeout(() => !$('#find-bar').hidden && (same ? findAgain() : runFind()), 0);
  }
  // the same chat drawn again: code boxes you opened stay open
  const before = new Map();
  if (renderedConv === state.current) messagesEl.querySelectorAll('.code-wrap.expanded, .code-wrap[data-wrap-touched]').forEach((b) => {
    const m = b.closest('.msg[data-mi]');
    if (m) before.set(m.dataset.mi, m);
  });
  // another chat: the last one's pictures are let go from memory (decision 486; they stay in the picture store)
  if (renderedConv !== state.current) releasePicUrls();
  const opening = renderedConv !== state.current;
  const startAt = messagesEl.querySelector(':scope > .empty') && state.current && !state.current.messages?.length ? messagesEl.scrollTop : 0; // the start screen drawn again (another character picked): it stays where you were (decision 586)
  if (startAt) keepCardRoom();
  hooks.stageSync?.(); // decision 572: this chat's stage, or none
  hooks.ambientSync?.(); // decision 613: this chat's background sound, or none
  hooks.modSync?.(); // decision 583: the mods for this kind of chat
  renderedConv = state.current;
  const typing = document.activeElement?.closest?.('#messages .edit-box') ? document.activeElement : null;
  hooks.parkApps?.(messagesEl);
  messagesEl.innerHTML = '';
  messagesEl.classList.toggle('rp-on', !!(pref('rpColors') && state.current && convIsRp(state.current)));
  if (state.current) {
    try {
      const conv = state.current;
      onlyLooking(conv, state.settings, () => apiMessages(conv, { agent: toolsOn(conv), modelId: hooks.modelFor?.(conv) }), { window: false }); // sets windowStart for the divider
    } catch {
      /* ignore */
    }
  }
  const msgs = state.current?.messages || [];
  if (!msgs.length) messagesEl.append(waitsFor(state.current) ? el('div', 'side-wait', 'Opening…') : emptyState()); // (decision 750: the chat you left open on this side comes)
  // long chats: render only the newest messages; older ones load when you scroll up
  renderedFrom = all ? 0 : Math.max(0, msgs.length - (opening ? RENDER_FIRST : RENDER_CHUNK));
  if (renderedFrom > 0) messagesEl.append(olderSentinel());
  for (let i = renderedFrom; i < msgs.length; i++) {
    const node = messageNode(msgs[i], i);
    const old = before.get(String(i));
    if (old) {
      fillUsed(old, node);
      keepCodeBoxes(old, node);
      node._used = true;
    }
    messagesEl.append(node);
  }
  if (msgs.length) scrollBottom(true);
  else (stickToBottom = true), trimSoon(), ($('#jump-btn').hidden = true); // (the start screen's own place is set below: going to its end first laid out all of it, decision 757)
  if (typing?.isConnected) typing.focus({ preventScroll: true }); // the keyboard stays for the reply you are editing
  if (opening && !all && renderedFrom > 0) {
    const conv = state.current;
    const upto = Math.max(0, msgs.length - RENDER_CHUNK);
    const sentinel = messagesEl.querySelector(':scope > .older-msgs');
    requestAnimationFrame(() =>
      setTimeout(() => {
        // the same drawing still (not another chat, not drawn again, nothing loaded by scrolling)
        if (state.current !== conv || !sentinel?.isConnected || renderedFrom <= upto) return;
        renderOlder(false, upto);
        if (stickToBottom) scrollBottom(true);
      }),
    );
  }
  if (!msgs.length) {
    // the start screen is read from the top: on a short phone it does not fit, and it opened scrolled to its end
    // with the persona's picture and name cut off
    messagesEl.scrollTop = opening ? 0 : startAt;
    ownScroll = messagesEl.scrollTop;
  }
  updateContextChip();
  hooks.updateSend?.();
}

// ---------- search in this chat ----------
var findHits = [];
var findPos = -1;
const hlOk = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';
function openFind() {
  $('#find-bar').hidden = false;
  document.body.classList.add('finding');
  $('#find-input').focus();
  $('#find-input').select();
  if ($('#find-input').value) runFind();
}
function closeFind() {
  $('#find-bar').hidden = true;
  document.body.classList.remove('finding');
  findHits = [];
  findPos = -1;
  if (hlOk) {
    CSS.highlights.delete('find');
    CSS.highlights.delete('find-cur');
  }
  document.querySelectorAll('.msg.find-cur').forEach((n) => n.classList.remove('find-cur'));
  $('#find-count').textContent = '';
}
const plainSpaces = (t) => t.replace(/\s/g, ' ');
const FIND_BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, dd, dt, summary, pre, div';
/** The text of a message in blocks, each as one string: bold, a link or the colours of code cut a line into many nodes. */
function findBlocks(root) {
  const blocks = new Map(); // block → { text, nodes: [{ n, at }] }
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n) =>
    n.nodeType === 3 || n.localName === 'br' ? NodeFilter.FILTER_ACCEPT : n.matches('button, .code-bar, .katex-mathml, style, script') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  );
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const box = n.parentElement.closest(FIND_BLOCK);
    let b = blocks.get(box);
    if (!b) blocks.set(box, (b = { text: '', nodes: [] }));
    if (n.nodeType === 3) b.nodes.push({ n, at: b.text.length });
    b.text += n.nodeType === 3 ? n.data : '\n';
  }
  return blocks.values();
}
/** Every place where the words stand, in the chat as it is drawn now (skips buttons, thinking and tool output). */
function findAll(q) {
  const rx = searchPattern(q); // “cafe” finds “Café” (decision 744)
  findHits = [];
  if (hlOk) CSS.highlights.delete('find');
  if (!rx) return;
  if (renderedFrom > 0) renderOlder(true);
  for (const node of messagesEl.querySelectorAll('.msg')) {
    const roots = node.querySelectorAll(':scope .bubble, :scope .msg-col > .md, :scope .round-text');
    for (const root of roots)
      for (const { text, nodes } of findBlocks(root)) {
        const s = plainSpaces(text);
        const at = (i) => nodes.findLast((x) => x.at <= i);
        for (let h = findIn(s, rx); h; h = findIn(s, rx, h[1])) {
          const [a, b] = [at(h[0]), at(h[1] - 1)];
          const range = document.createRange();
          range.setStart(a.n, h[0] - a.at);
          range.setEnd(b.n, h[1] - b.at);
          findHits.push({ range, node });
        }
      }
  }
  if (hlOk) CSS.highlights.set('find', new Highlight(...findHits.map((h) => h.range)));
}
const findWords = () => plainSpaces($('#find-input').value.trim());
/** The messages were drawn again (a reply went on, one was hidden): the same match, in what is there now. */
function findAgain() {
  findAll(findWords());
  findPos = Math.min(findPos, findHits.length - 1);
  document.querySelectorAll('.msg.find-cur').forEach((n) => n.classList.remove('find-cur'));
  findHits[findPos]?.node.classList.add('find-cur');
  if (hlOk) findPos < 0 ? CSS.highlights.delete('find-cur') : CSS.highlights.set('find-cur', new Highlight(findHits[findPos].range));
  $('#find-count').textContent = findHits.length ? `${findPos + 1}/${findHits.length}` : '0';
}
function runFind() {
  const q = findWords();
  findPos = -1;
  document.querySelectorAll('.msg.find-cur').forEach((n) => n.classList.remove('find-cur'));
  findAll(q);
  if (!q) {
    $('#find-count').textContent = '';
    return;
  }
  if (!findHits.length) {
    $('#find-count').textContent = '0';
    return;
  }
  findPos = findHits.length; // start from the newest match
  stepFind(-1);
}
function stepFind(dir) {
  if (findHits.some((h) => !h.node.isConnected || h.range.collapsed)) findAgain(); // a reply was drawn anew: its matches were gone, and the chat jumped to nowhere
  if (!findHits.length) return;
  findPos = (findPos + dir + findHits.length) % findHits.length;
  const h = findHits[findPos];
  document.querySelectorAll('.msg.find-cur').forEach((n) => n.classList.remove('find-cur'));
  h.node.classList.add('find-cur');
  if (hlOk) CSS.highlights.set('find-cur', new Highlight(h.range));
  setStick(false);
  const rect = h.range.getBoundingClientRect();
  const box = messagesEl.getBoundingClientRect();
  messagesEl.scrollTo({ top: messagesEl.scrollTop + rect.top - box.top - box.height / 3, behavior: 'smooth' });
  $('#find-count').textContent = `${findPos + 1}/${findHits.length}`;
}
let findTimer;
$('#find-input').addEventListener('input', () => {
  clearTimeout(findTimer);
  findTimer = setTimeout(runFind, 200);
});
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    stepFind(e.shiftKey ? 1 : -1);
  } else if (e.key === 'Escape') closeFind();
});
$('#find-prev').onclick = () => stepFind(-1);
$('#find-next').onclick = () => stepFind(1);
$('#find-close').onclick = closeFind;

// ---------- context window meter ----------
const estTokens = (s) => Math.ceil((s || '').length / 3.6);
const IMAGE_TOKENS = 1100; // rough cost of one resized image

/** Estimate what the next request would contain, split into parts. */
function contextBreakdown(conv = state.current) {
  const persona = isGroup(conv) ? groupMembers(conv).find((p) => memoryOn(conv, p)) || groupMembers(conv)[0] || chatPersona(conv) : chatPersona(conv);
  const agent = toolsOn(conv);
  const wsCount = wsCacheSync(conv.id) ? Object.keys(wsCacheSync(conv.id).files).length : 0;
  const parts = { persona: 0, memory: 0, tools: 0, messages: 0, files: 0, toolResults: 0, images: 0 };
  parts.persona = estTokens(isGroup(conv) ? persona.prompt + groupBlock(persona, groupMembers(conv), conv.group.scenario) : chatPrompt(conv));
  if (memoryOn(conv, persona)) parts.memory = estTokens(memoryBlock(state.settings.memories, persona.id, conv.id, { rp: convIsRp(conv), limit: pref('memLimit'), query: conv.messages.slice(-3).map((x) => x.content || '').join('\n'), ...hooks.memorySims?.(conv, persona) }));
  parts.summary = estTokens(conv.summary?.text) + estTokens(starredBlock(conv.messages, Math.max(conv.summary?.upto || 0, conv.windowStart || 0))); // with the bookmarked ones among them (609)
  const lb = loreFor(conv, persona);
  parts.lore = estTokens(lb.text + lb.depth.map((d) => d.content).join(''));
  if (persona?.cardMode && persona.card) {
    const c = cardFor(persona, conv);
    parts.persona = estTokens([DEFAULT_MAIN, RP_GUIDE, c.system_prompt, c.description, c.personality, c.scenario, c.mes_example, c.depth_prompt?.prompt, c.post_history_instructions].filter(Boolean).join('\n'));
  }
  parts.persona += estTokens(folderBlock(state.settings, conv)) + estTokens(userPersona(conv)?.description || '') + estTokens(conv.authorsNote?.text || '');
  // decision 499: the tools as the request sends them (the persona's single tools, and the ones waiting in load_tools)
  // – not every tool of every group on
  const est = agent ? hooks.toolsEstimate?.(conv) : null;
  if (agent && est?.phone) parts.tools = estTokens(toolBlock(est.tools)); // a phone model's small set (decision 299)
  else if (agent && est) parts.tools = estTokens(toolsSystemPrompt(est.opts, wsCount, conv.phoneFolder, hooks.agentMode?.(conv), conv.lastReview) + JSON.stringify(est.tools));
  parts.story = estTokens(conv.story?.text);
  // results of earlier turns go as a short head (engine.js), so they are counted that way too
  const keepFrom = agent ? pruneBoundary(conv.messages, 2) : 0;
  const callSize = (m, c) => estTokens(c.short ? clipArgs(c.arguments) : c.arguments) + estTokens(c.short || conv.messages.indexOf(m) < keepFrom ? trimResult(c.result) : c.result);
  for (const m of conv.messages.slice(Math.max(conv.summary?.upto || 0, conv.windowStart || 0))) {
    if (m.role === 'user') {
      parts.messages += estTokens(m.content);
      for (const f of m.files || []) parts.files += estTokens(fileToPrompt(f, agent));
      parts.images += (m.images?.length || 0) * IMAGE_TOKENS;
    } else {
      parts.messages += estTokens(m.content);
      const folded = foldedSteps(m.rounds); // the steps sent as a record (decision 628)
      if (folded) parts.messages += estTokens(m.rounds[folded - 1].fold);
      for (const r of (m.rounds || []).slice(folded)) {
        parts.messages += estTokens(r.content);
        for (const c of r.calls) parts.toolResults += callSize(m, c);
      }
    }
  }
  parts.routine = estTokens(hooks.routineNote?.(conv, persona, { switchedOff: true })); // decision 619
  const off = new Set(conv.ctxOff || []);
  const full = { routine: parts.routine, memory: parts.memory, lore: parts.lore, story: parts.story, examples: persona?.cardMode && persona.card ? estTokens(cardFor(persona, conv).mes_example) : 0 };
  for (const k of off) if (k in parts) parts[k] = 0;
  if (off.has('examples')) parts.persona = Math.max(0, parts.persona - full.examples);
  for (const m of conv.messages.slice(Math.max(conv.summary?.upto || 0, conv.windowStart || 0))) {
    if (!m.hidden) continue;
    parts.messages -= estTokens(m.content);
    for (const f of m.files || []) parts.files -= estTokens(fileToPrompt(f, agent));
    parts.images -= (m.images?.length || 0) * IMAGE_TOKENS;
    const folded = foldedSteps(m.rounds);
    if (folded) parts.messages -= estTokens(m.rounds[folded - 1].fold);
    for (const r of (m.rounds || []).slice(folded)) {
      parts.messages -= estTokens(r.content);
      for (const c of r.calls) parts.toolResults -= callSize(m, c);
    }
  }
  for (const k of ['messages', 'files', 'images', 'toolResults']) parts[k] = Math.max(0, parts[k]);
  const pending = state.pending.reduce((n, a) => n + (a.kind === 'image' ? IMAGE_TOKENS : estTokens(a.text)), 0) + estTokens($('#input').value);
  const total = Object.values(parts).reduce((a, b) => a + b, 0);
  return { parts, total, pending, persona, full, off, near: lb.hits.filter((h) => h.near), over: overLines(lb.over) };
}

/** Current context: the real count from the last reply if it used this model, else an estimate. */
function contextNow(conv = state.current) {
  const b = contextBreakdown(conv);
  const lastA = [...conv.messages].reverse().find((m) => m.role === 'assistant' && !m.streaming);
  const lastIdx = lastA ? conv.messages.lastIndexOf(lastA) : -1;
  const afterLast = conv.messages.slice(lastIdx + 1).filter((m) => m.role === 'user');
  const exact = lastA?.ctx && lastA.ctx.model === hooks.modelHere(conv)?.model && !isGroup(conv) && !(conv.summary && conv.summary.at > lastA.ctx.at);
  // real count of the last request + estimate for anything added since
  const tokens = exact ? Math.max(0, lastA.ctx.tokens - (lastA.ctx.less || 0)) + afterLast.reduce((n, m) => n + estTokens(m.content) + (m.files || []).reduce((k, f) => k + estTokens(fileToPrompt(f, toolsOn(conv))), 0), 0) : b.total;
  return { tokens, exact, breakdown: b };
}

// the estimate walks the whole prompt, so it runs just after the screen has been painted
let chipTimer = null;
function updateContextChip() {
  clearTimeout(chipTimer);
  chipTimer = setTimeout(updateContextChipNow, 40);
}
hooks.updateContextChip = updateContextChip;
/** Add the newest message to the screen without redrawing the whole (long) chat. */
function appendMessage(i) {
  if (i === 0 || !messagesEl.querySelector('.msg')) return renderMessages();
  paintMessage(i);
  scrollBottom(true);
  hooks.updateSend?.();
  updateContextChip();
}
/**
 * A chat with Claude Code (or a PC agent): the agent keeps its own context and compacts it itself – none of Chronicle's
 * limits (the model selected for other chats, Settings' or the persona's cap, the sliding window) apply. The chip shows
 * what the agent last reported, else its model's window.
 */
function agentContext(conv = state.current) {
  if (!conv?.acp && !hooks.ccShown?.()) return null;
  const r = conv.acp?.ctx;
  return { used: r ? r.used : null, size: r?.size || hooks.ccWindow?.() || 0, name: conv.acp ? hooks.phoneAgentName?.(conv) || 'The agent' : 'Claude Code' };
}
hooks.agentContext = agentContext;
function updateContextChipNow() {
  const chip = $('#ctx-btn');
  if (!chip || !state.current) return;
  const ag = agentContext();
  if (ag) {
    chip.hidden = !ag.size && ag.used == null;
    const pct = ag.size && ag.used != null ? ag.used / ag.size : 0;
    chip.textContent = `${ag.used == null ? '–' : fmtTokens(ag.used)} / ${ag.size ? fmtTokens(ag.size) : '?'}`;
    chip.title = `${ag.name}'s own context${ag.used == null ? ' (reported after its first reply)' : ''}`;
    chip.classList.toggle('warn', pct >= 0.8 && pct < 0.95);
    chip.classList.toggle('full', pct >= 0.95);
    chip.style.setProperty('--pct', Math.min(100, pct * 100).toFixed(1) + '%');
    return;
  }
  const m = hooks.chatModel();
  const lim = contextLimit(state.current);
  const max = lim.tokens;
  if (!max) return (chip.hidden = true);
  const { tokens, exact } = contextNow();
  const pct = tokens / max;
  chip.hidden = false;
  chip.textContent = `${lim.windowed ? '🪟 ' : ''}${exact ? '' : '~'}${fmtTokens(Math.min(tokens, lim.windowed ? max : Infinity))} / ${fmtTokens(max)}`;
  chip.title = lim.windowed ? `Sliding window: the chat is limited to ${fmtTokens(max)} tokens (model allows ${fmtTokens(lim.max)})` : `Context: ${Math.round(pct * 100)}% of ${m?.name}'s window`;
  chip.classList.toggle('warn', pct >= 0.8 && pct < 0.95);
  chip.classList.toggle('full', pct >= 0.95);
  chip.style.setProperty('--pct', Math.min(100, pct * 100).toFixed(1) + '%');
}

function toggleBtn(key, isOff) {
  const b = el('button', 'ctx-toggle', isOff ? 'Include' : 'Drop');
  b.title = isOff ? 'Send this part to the AI again' : 'Stop sending this part (nothing is deleted)';
  b.onclick = () => {
    const set = new Set(state.current.ctxOff || []);
    if (isOff) set.delete(key);
    else set.add(key);
    state.current.ctxOff = [...set];
    if (!set.size) delete state.current.ctxOff;
    persist();
    updateContextChip();
    openContextSheet();
  };
  return b;
}

/**
 * The context sheet of a Claude Code (or PC agent) chat (decision 173): the same sheet, with what the agent reported –
 * its own context, which Chronicle's limits, breakdown and prompt do not describe.
 */
// how big the context is that goes with a message to an agent in the phone's Linux – a roleplay's, and what the app
// remembers (decision 608) – and that it is not repeated (decision 403)
function rpTurnRow() {
  if (!hooks.phoneAgentName?.(state.current)) return [];
  let t = null;
  try {
    t = hooks.rpTurnContext?.(state.current, { first: true });
  } catch {
    return [];
  }
  const n = t ? (String(t.before || '').length + String(t.after || '').length) / 3.6 : 0;
  if (n > 0 && t.rp === false) return [['What the app remembers that fits now (Settings › Memory). Each memory is sent once, and again only when it changes', '~' + fmtTokens(Math.round(n))]];
  // how often it goes again unchanged: Settings › Roleplay (decision 417)
  const v = pref('ccRpRepeat');
  const how = v === 'always' ? 'Sent in full with every message (Settings › Roleplay)' : v === 'never' ? 'Sent again only when it changes (Settings › Roleplay)' : `Sent again only when it changes, and in full every ${Number(v) || 10} messages (Settings › Roleplay)`;
  return n > 0 ? [[`Roleplay context with a message (world info, notes, scene sheet, memories, how to write). ${how}`, '~' + fmtTokens(Math.round(n))]] : [];
}

const BIG_FIRST = 5;
let bigAll = false;
/** What takes the most space, piece by piece: tap one to go there, or send just that one short (decision 637). */
function drawBig(conv) {
  const box = $('#ctx-big');
  box.replaceChildren();
  const busy = !!state.runs?.has(conv.id) || !!state.stream;
  const list = bigParts(hooks.sentHistory?.(conv) || [], conv.messages).filter((p) => p.tokens >= 200 || p.call?.short);
  if (list.length) box.append(el('h3', '', 'Takes the most space'));
  const newest = conv.messages.length - 2;
  // the count of the last request is from before the change: what it saves is taken off until the next reply
  const change = (fn) => {
    const sum = () => bigParts(hooks.sentHistory(conv), conv.messages).reduce((n, p) => n + p.tokens, 0);
    const was = sum();
    fn();
    const less = was - sum();
    const last = conv.messages.findLast((m) => m.role === 'assistant' && !m.streaming);
    if (last?.ctx) last.ctx.less = (last.ctx.less || 0) + less;
    persist();
    updateContextChip();
    openContextSheet();
    toast(less >= 0 ? `About ${fmtTokens(less)} tokens less from your next message on` : `About ${fmtTokens(-less)} tokens more from your next message on`);
  };
  for (const p of list.slice(0, bigAll ? 40 : BIG_FIRST)) {
    const m = conv.messages[p.mi];
    const row = el('div', 'ctx-row ctx-item');
    const said = wordsOf(m).replace(/\s+/g, ' ').trim().slice(0, 70);
    const n = p.kind === 'user' ? (m.files?.length || 0) + (m.images?.length || 0) : 0;
    // a long path by its end: the file's name is what tells them apart
    const about = p.call ? toolSubject(p.call).replace(/^\S{12,}\/(?=[^\s/]+$)/, '…/') : '';
    const what = p.kind === 'tool' ? `${toolName(p.call)}${about ? ` · ${about}` : ''}` : `${p.kind === 'user' ? 'You' : 'Reply'}${said ? `: ${said}` : ''}${n ? ` (${n} attached)` : ''}`;
    const go = el('button', 'ctx-label ctx-go', what);
    go.title = 'Show it in the chat';
    go.onclick = () => {
      openSheet('#ctx-sheet', false);
      hooks.goToMessage?.(conv, p.mi);
    };
    row.append(go, el('span', 'ctx-num', '~' + fmtTokens(p.tokens)));
    const act = (label, title, fn) => {
      const b = el('button', 'ctx-toggle', label);
      b.title = title;
      b.disabled = busy;
      b.onclick = () => change(fn);
      row.append(b);
    };
    if (p.call?.short) act('In full', 'Send this step in full again', () => delete p.call.short);
    else if (canShorten(p)) act('Shorten', 'Send only the start, the end and errors of it (the chat keeps it whole)', () => (p.call.short = true));
    else if (p.kind !== 'tool' && p.mi < newest && !m.rounds?.length) act('Leave out', 'Hide this message from the AI (it stays on screen)', () => (m.hidden = true));
    box.append(row);
  }
  if (list.length > BIG_FIRST) {
    const more = el('button', 'ghost-btn small', bigAll ? 'Show fewer' : `Show ${Math.min(40, list.length) - BIG_FIRST} more`);
    more.onclick = () => {
      bigAll = !bigAll;
      drawBig(conv);
    };
    box.append(more);
  }
  if (list.some((p) => canShorten(p))) box.append(el('p', 'hint', 'Shorten or leave out several at once: after such a change the provider reads the chat from there on anew once, without its cache.'));
  const est = toolsOn(conv) ? hooks.toolsEstimate?.(conv) : null;
  const groups = est ? toolGroups(est.tools, { servers: state.settings.mcpServers || [], mods: state.settings.mods || [] }) : [];
  if (groups.length) {
    const d = el('details', 'ctx-tools');
    d.append(el('summary', '', `Tools: ${est.tools.length}, ~${fmtTokens(groups.reduce((n, g) => n + g.tokens, 0))} with every message`));
    for (const g of groups) {
      const row = el('div', 'ctx-row');
      row.append(el('span', 'ctx-label', `${g.name} (${g.count})`), el('span', 'ctx-num', '~' + fmtTokens(g.tokens)));
      d.append(row);
    }
    box.append(d);
  }
}

function openAgentContextSheet(ag) {
  $('#ctx-big').replaceChildren(); // the agent keeps its context itself: what is in it is not known here

  const pct = ag.size && ag.used != null ? ag.used / ag.size : 0;
  const model = hooks.ccShown?.()?.name;
  $('#ctx-model').textContent = `${ag.name}${model && model !== ag.name ? ` · ${model.replace(`${ag.name} · `, '')}` : ''} · context window ${ag.size ? fmtTokens(ag.size) : 'unknown'} tokens`;
  $('#ctx-total').textContent = ag.used == null ? 'Not reported yet' : `${ag.used.toLocaleString()} tokens used · ${Math.round(pct * 1000) / 10}%`;
  const at = state.current.acp?.ctx?.at;
  $('#ctx-source').textContent = ag.used == null ? `${ag.name} reports its context after its first reply.` : `As ${ag.name} reported it after its last reply${at ? ` (${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })})` : ''}.`;
  const fill = $('#ctx-bar');
  fill.innerHTML = '';
  const seg = el('i');
  seg.style.width = Math.min(100, pct * 100) + '%';
  seg.style.background = pct >= 0.95 ? 'var(--danger)' : pct >= 0.8 ? '#e0a43a' : '#3b82f6';
  fill.append(seg);
  const rows = $('#ctx-rows');
  rows.innerHTML = '';
  for (const [label, num] of [
    [`Kept by ${ag.name}: its own instructions and tools, this chat's messages and what its tools returned`, ag.used == null ? '–' : fmtTokens(ag.used)],
    ["Chronicle's context cap, sliding window and auto-compact", "don't apply"],
    ...rpTurnRow(),
  ]) {
    const row = el('div', 'ctx-row');
    row.append(el('span', 'ctx-label', label), el('span', 'ctx-num', num));
    rows.append(row);
  }
  // (only a roleplay's lorebooks go to the agent)
  if (hooks.phoneAgentName?.(state.current) && hooks.isRpConv?.(state.current) && !state.current.ctxOff?.includes('lore')) for (const t of overLines(loreFor(state.current, chatPersona(state.current)).over)) rows.append(el('p', 'hint ctx-near', t));
  const can = ag.name === 'Claude Code' || ag.name === 'Codex'; // both have /compact; Antigravity only does it by itself
  $('#ctx-tips').textContent = pct > 0.7 ? `${ag.name} compacts its context by itself when it is nearly full.${can ? ` To do it now, use Compact below (${ag.name}’s /compact).` : ''}` : '';
  const compact = $('#ctx-compact');
  compact.hidden = !can;
  compact.textContent = `📝 Compact now – ${ag.name}’s /compact`;
  compact.disabled = !!state.stream || ag.used == null;
  // the inspector shows what Chronicle gives the agent: the session's prompt and what goes with the next message (decision 394)
  $('#ctx-inspect').hidden = !hooks.agentPreview;
  openSheet('#ctx-sheet', true);
}

function openContextSheet() {
  const ag = hooks.agentContext?.();
  if (ag) return openAgentContextSheet(ag);
  $('#ctx-compact').hidden = false;
  $('#ctx-compact').textContent = '📝 Compact now – summarize older messages';
  $('#ctx-inspect').hidden = false;
  const m = hooks.chatModel();
  const lim = contextLimit(state.current);
  const max = lim.tokens || 0;
  const { tokens, exact, breakdown } = contextNow();
  const { parts, pending, persona, full, off, near, over } = breakdown;
  $('#ctx-model').textContent = `${m?.name || 'Model'} · context window ${fmtTokens(lim.max)} tokens${lim.windowed ? ` · 🪟 this chat is limited to ${fmtTokens(max)} (oldest messages slide out)` : ''}${m?.limit?.output ? ` · max reply ${fmtTokens(m.limit.output)}` : ''}`;
  $('#ctx-total').textContent = `${exact ? '' : '~'}${tokens.toLocaleString()} tokens used · ${max ? Math.round((tokens / max) * 1000) / 10 : 0}%`;
  $('#ctx-source').textContent = exact
    ? 'Exact count reported by the model for the last request (plus an estimate for anything you sent since).'
    : 'Estimate (about 3.6 characters per token) – the exact count appears after the next reply.';
  const fill = $('#ctx-bar');
  fill.innerHTML = '';
  const rows = $('#ctx-rows');
  rows.innerHTML = '';
  const labels = [
    ['persona', isGroup() ? `Persona & group prompt (${persona.name})` : `System prompt (${persona.name}${state.current.systemPrompt != null ? ', custom' : ''})`, '#8b5cf6'],
    ['memory', 'Memories', '#ec4899'],
    ['summary', 'Summary of earlier messages', '#64748b'],
    ['story', 'Story memory', '#0ea5e9'],
    ['lore', 'World info (lorebook entries)', '#a855f7'],
    ['routine', 'Where they are now (their day)', '#84cc16'],
    ['tools', 'Tool instructions & definitions', '#14b8a6'],
    ['messages', `Messages (${state.current.messages.length})`, '#3b82f6'],
    ['files', 'Attached files', '#f97316'],
    ['images', 'Images', '#eab308'],
    ['toolResults', 'Tool calls & results', '#22c55e'],
  ];
  const est = Object.values(parts).reduce((a, b) => a + b, 0) || 1;
  for (const [k, label, color] of labels) {
    if (!parts[k] && !(off.has(k) && full[k])) continue;
    const seg = el('i');
    seg.style.width = (max ? (parts[k] / est) * Math.min(1, tokens / max) * 100 : 0) + '%';
    seg.style.background = color;
    fill.append(seg);
    const row = el('div', 'ctx-row');
    const dot = el('span', 'ctx-dot');
    dot.style.background = color;
    row.append(dot, el('span', 'ctx-label', label), el('span', 'ctx-num', off.has(k) ? 'off' : '~' + fmtTokens(parts[k])));
    if (full[k]) row.append(toggleBtn(k, off.has(k)));
    if (off.has(k)) row.classList.add('off');
    rows.append(row);
    // which lorebook entries came by their meaning, and how alike they are (decision 612)
    if (k === 'lore' && near.length && !off.has(k)) rows.append(el('p', 'hint ctx-near', `Found by meaning: ${near.map((h) => `${h.entry.name || h.entry.keys?.[0] || 'an entry'} (${Math.round(h.near * 100)} % alike)`).join(', ')}`));
  }
  // the entries that started and did not fit (decision 744: nothing said so)
  if (!off.has('lore')) for (const t of over) rows.append(el('p', 'hint ctx-near', t));
  {
    if (full.examples) {
      const row = el('div', `ctx-row${off.has('examples') ? ' off' : ''}`);
      row.append(el('span', 'ctx-dot'), el('span', 'ctx-label', 'Example dialogues'), el('span', 'ctx-num', off.has('examples') ? 'off' : '~' + fmtTokens(full.examples)), toggleBtn('examples', off.has('examples')));
      rows.append(row);
    }
  }
  const nearBad = hooks.loreNearBad?.(state.current);
  if (nearBad) rows.append(el('p', 'hint ctx-near', `⚠ Lorebook entries could not be looked up by meaning for the last message, only by keyword: ${nearBad}`));
  const hiddenN = state.current.messages.filter((x) => x.hidden).length;
  if (hiddenN) {
    const row = el('div', 'ctx-row');
    const b = el('button', 'ghost-btn small', 'Show all again');
    b.onclick = () => {
      state.current.messages.forEach((x) => delete x.hidden);
      persist();
      hooks.redrawChat();
      updateContextChip();
      openContextSheet();
    };
    row.append(el('span', 'ctx-label', `🙈 ${hiddenN} message${hiddenN === 1 ? '' : 's'} hidden from the AI`), b);
    rows.append(row);
  }
  if (pending) rows.append(el('div', 'ctx-row pending', `+ ~${fmtTokens(pending)} in the message you’re writing`));
  const tips = [];
  if (max && tokens / max > 0.7) tips.push('The chat is getting long. Start a new chat (memories carry over) or switch to a model with a bigger window.');
  if (parts.files > est * 0.4) tips.push('Attached files take most of the space. With 🛠 Tools on, large files are read on demand instead of being pasted in full.');
  if (parts.toolResults > est * 0.4) tips.push('Tool results (searches, Python output) take a lot of space.');
  drawBig(state.current);
  $('#ctx-tips').textContent = tips.join(' ');
  $('#ctx-compact').disabled = state.current.messages.length - (state.current.summary?.upto || 0) < 4 || !!state.stream;
  openSheet('#ctx-sheet', true);
}

// Repaints are batched per animation frame. Every message that asked for a repaint is remembered, not
// just "the last one at frame time": in group chats one speaker finishes and the next starts within the
// same frame, and the finished reply must still get its final repaint.
let rafPending = false;
const PAINT_GAP = 100;
let paintGap = PAINT_GAP; // longer when an update takes long: at most about a quarter of the time goes to redrawing (decision 561)
const INPUT_QUIET = 150;
let lastPaint = 0;
let paintTimer = 0;
let lastInput = -1e9;
for (const ev of ['keydown', 'pointerdown', 'input']) addEventListener(ev, () => (lastInput = performance.now()), { capture: true, passive: true });
const dirtyMsgs = new Set();
// A finger (or its fling) on a box that scrolls by itself – the thinking box, code being written, tool output –
// holds the repaints: replacing the node under the finger on every token killed the gesture, which is what made
// the thinking box so hard to scroll. The text catches up the moment the box is let go.
const INNER = '.reasoning-body, .tool-body pre, .tool-out';
let innerHeld = false;
let innerUntil = 0;
const innerBusy = () => innerHeld || Date.now() < innerUntil;
messagesEl.addEventListener('touchstart', (e) => e.target.closest?.(INNER) && (innerHeld = true), { passive: true });
const letGo = () => {
  if (!innerHeld) return;
  innerHeld = false;
  innerUntil = Date.now() + 450; // the fling after the finger lifts
};
messagesEl.addEventListener('touchend', letGo, { passive: true });
messagesEl.addEventListener('touchcancel', letGo, { passive: true });
messagesEl.addEventListener('scroll', (e) => !innerHeld && e.target.matches?.(INNER) && Date.now() < innerUntil && (innerUntil = Date.now() + 200), { capture: true, passive: true });
function rerenderLast() {
  const msgs = state.current?.messages;
  const msg = msgs?.[msgs.length - 1];
  if (state.current?.stageId && msg && !msg.streaming) hooks.stageSync?.(); // decision 572
  if (state.current?.ambient && msg && !msg.streaming) hooks.ambientSync?.(); // decision 613
  if (msg && !msg.streaming) hooks.modSync?.();
  if (msg) dirtyMsgs.add(msg);
  const done = msg && !msg.streaming;
  // a reply that has just finished does not wait behind a slowed-down redraw already queued: it is drawn now
  if (rafPending && done && paintTimer) {
    clearTimeout(paintTimer);
    paintTimer = 0;
    rafPending = false;
  }
  if (rafPending) return;
  rafPending = true;
  // a reply arriving is drawn at most ~10 times a second, and not right after a key or a tap: on a mid-range phone a
  // redraw takes a good part of a frame, and one landing on a keystroke is what made typed letters show up late (239)
  const now = performance.now();
  // a message not on screen yet (a reply just started) and a reply that has just finished are drawn at once: the wait
  // is only for the updates in between
  const fresh = msg && (!msgNode(msgs.length - 1) || done);
  const wait = innerBusy() ? 120 : fresh ? 0 : Math.max(paintGap - (now - lastPaint), now - lastPaint < 1000 ? INPUT_QUIET - (now - lastInput) : 0, 0); // typing non-stop still sees it once a second
  if (wait > 0) {
    paintTimer = setTimeout(() => {
      paintTimer = 0;
      rafPending = false;
      rerenderLast();
    }, wait);
    return;
  }
  requestAnimationFrame(() => {
    rafPending = false;
    lastPaint = performance.now();
    const msgs = state.current?.messages || [];
    const todo = [...dirtyMsgs].map((m) => msgs.indexOf(m)).filter((i) => i >= 0).sort((a, b) => a - b);
    dirtyMsgs.clear();
    for (const i of todo) paintMessage(i);
    scrollBottom();
    void messagesEl.scrollHeight; // its layout is part of the cost
    paintGap = Math.min(600, Math.max(PAINT_GAP, 3 * (performance.now() - lastPaint)));
  });
}
/**
 * What of a message you are looking at, to keep in place while it is replaced: its bottom edge when it is above the
 * screen, the top of the reply text (the n-th bubble) when that is on screen and the message starts above it.
 * A message that starts on screen needs nothing – its top does not move.
 */
function viewAnchor(old) {
  const vt = messagesEl.getBoundingClientRect().top;
  const r = old.getBoundingClientRect();
  if (r.top >= vt) return null;
  if (r.bottom <= vt) return { edge: 'bottom', y: r.bottom };
  const bubbles = [...old.querySelectorAll('.bubble')];
  for (let k = bubbles.length - 1; k >= 0; k--) {
    const b = bubbles[k].getBoundingClientRect();
    if (b.top < vt + messagesEl.clientHeight && b.bottom > vt) return { bubble: k, of: bubbles.length, y: b.top };
  }
  return { edge: 'bottom', y: r.bottom };
}
function holdAnchor(a, node) {
  let y;
  if (a.edge === 'bottom') y = node.getBoundingClientRect().bottom;
  else {
    const bubbles = node.querySelectorAll('.bubble');
    // a reply that changed shape (steps folded into one box): the last text block is the one you were reading
    const b = bubbles.length === a.of ? bubbles[a.bubble] : a.bubble === a.of - 1 ? bubbles[bubbles.length - 1] : null;
    if (!b) return;
    y = b.getBoundingClientRect().top;
  }
  const d = Math.round(y - a.y);
  // scrollBy, not setting scrollTop from a value read earlier: a fling in progress keeps its own position
  if (d) messagesEl.scrollBy(0, d);
}
/** Redraw one finished message (a note was added under it) without redrawing the chat: if you were at the end you stay at the end, otherwise nothing moves. */
function repaintMessage(i) {
  if (i < 0 || !msgNode(i)) return;
  paintMessage(i); // keeps what you are looking at in place when you are not at the end
  if (stickToBottom) scrollBottom();
}
/** The code boxes of a message by their tool card and place in it: a step box that has no cards yet moves no other box's place. */
function codeBoxes(root) {
  const out = new Map();
  const seen = new Map();
  for (const b of root.querySelectorAll('.code-wrap')) {
    const card = b.closest('.tool-card')?.dataset.k || '';
    const n = seen.get(card) || 0;
    seen.set(card, n + 1);
    out.set(`${card}#${n}`, b);
  }
  return out;
}
/** A redrawn message keeps the code boxes you opened (Show all) or switched to wrap, box by box. */
function keepCodeBoxes(old, node) {
  const was = codeBoxes(old);
  codeBoxes(node).forEach((nb, k) => {
    const ob = was.get(k);
    if (!ob) return;
    if (ob.classList.contains('expanded') && nb.classList.contains('collapsible')) {
      nb.classList.add('expanded');
      const btn = nb.querySelector('.code-more');
      if (btn) btn.textContent = 'Show less ▴';
    }
    if (ob.dataset.wrapTouched) {
      const on = ob.classList.contains('wrapped');
      nb.classList.toggle('wrapped', on);
      nb.dataset.wrapTouched = '1';
      const wb = nb.querySelector('[data-wrap]');
      if (wb) wb.textContent = on ? '⇥ No wrap' : '↩ Wrap';
    }
  });
}

/**
 * A streaming reply whose finished part did not change: update the message on screen in place – only the parts that
 * differ and the live tail – so the browser does not lay out the whole reply again every frame. → false when the
 * shape changed (a new tool card, …): then the node is replaced as usual.
 */
function patchStreaming(old, node) {
  const ph = node.querySelector('.md > .md-done[data-keep]');
  if (!ph) return patchThinking(old, node);
  const fill = () => {
    fillParts(ph, ph._html || []);
    delete ph.dataset.keep;
    return false;
  };
  const oDone = old.querySelector('.md > .md-done');
  const oMd = oDone?.parentElement;
  const nMd = ph.parentElement;
  const oCol = oMd?.parentElement;
  const nCol = nMd.parentElement;
  if (!oDone || old.className !== node.className || !oCol || oCol.children.length !== nCol.children.length || [...oCol.children].indexOf(oMd) !== [...nCol.children].indexOf(nMd) || old.children.length !== node.children.length) return fill();
  // the rest of the message (avatar, name, thinking, tool cards, notes): swap only what differs
  // compared as they were built: the ones on screen had their emoji turned into icons, so their HTML never matched a
  // fresh one and every tool card was replaced (and its icons redrawn) on every frame (decision 239)
  swapParts(old, node, nCol);
  swapParts(oCol, nCol, nMd);
  // newly finished parts: added once, the ones already there are not touched
  for (const h of ph._add || []) {
    const d = el('div', 'md-part');
    d.innerHTML = h;
    oDone.append(d);
  }
  oDone.dataset.n = ph.dataset.n;
  oDone.dataset.k = ph.dataset.k;
  const nt = nMd.querySelector(':scope > .md-tail');
  const ot = oMd.querySelector(':scope > .md-tail');
  if (ot && nt) morph(ot, nt);
  return true;
}
const built = (x) => (x._src ??= x.outerHTML);
function swapParts(o, n, skip) {
  const os = [...o.children];
  [...n.children].forEach((c, k) => {
    if (c !== skip && built(os[k]) !== built(c) && !growThinking(os[k], c)) os[k].replaceWith(c);
  });
}
/**
 * The thinking box with more text at its end: only that is added (decision 561). Replaced, the browser laid out all of
 * a long thought again on every update.
 */
function growThinking(o, n) {
  const ob = o.matches?.('details.reasoning') && o.querySelector(':scope > .reasoning-body');
  const nb = n.matches?.('details.reasoning') && n.querySelector(':scope > .reasoning-body');
  if (!ob || !nb || !ob._text || !nb._text?.startsWith(ob._text) || o.open !== n.open) return false;
  if (o.firstChild.textContent !== n.firstChild.textContent) return false; // "Thinking…" → "Thought process"
  const more = nb._text.slice(ob._text.length);
  if (ob.lastChild?.nodeType === 3) ob.lastChild.appendData(more);
  else ob.append(more);
  ob._text = nb._text;
  o._src = built(n);
  return true;
}
/** A reply that is only thinking so far, updated in place. → false when it has anything else to change shape */
function patchThinking(old, node) {
  const oCol = old.querySelector(':scope > .msg-col');
  const nCol = node.querySelector(':scope > .msg-col');
  if (!oCol || !nCol || old.className !== node.className || !node.classList.contains('streaming-msg')) return false;
  if (old.children.length !== node.children.length || oCol.children.length !== nCol.children.length) return false;
  if ([...oCol.children].some((c, k) => c.className !== nCol.children[k].className)) return false;
  const od = oCol.querySelector(':scope > .reasoning');
  const nd = nCol.querySelector(':scope > .reasoning');
  if (!od || !nd || nCol.querySelector(':scope > .md') || (built(od) !== built(nd) && !growThinking(od, nd))) return false;
  swapParts(old, node, nCol);
  swapParts(oCol, nCol, null);
  return true;
}
const attrsOf = (e) => [...e.attributes].map((a) => `${a.name}=${a.value}`).join('\n');
/**
 * Make o's content the same as n's by changing only what differs (decision 561): a code block, a list or a table being
 * written grows at its end, and what is above it is not laid out again. An element's attributes are compared as it was
 * built, so a code box you opened stays open.
 */
function morph(o, n) {
  let a = o.firstChild;
  let b = n.firstChild;
  while (b) {
    const nextB = b.nextSibling;
    if (!a) o.append(b);
    else {
      const nextA = a.nextSibling;
      if (a.nodeType === 3 && b.nodeType === 3) {
        if (a.data !== b.data) {
          // only from the first difference on (a code block always ends with a line break, so its text never just continues)
          const was = a.data;
          const is = b.data;
          let k = 0;
          while (k < was.length && was.charCodeAt(k) === is.charCodeAt(k)) k++;
          a.replaceData(k, was.length - k, is.slice(k));
        }
      } else if (a.nodeType === 1 && b.nodeType === 1 && a.nodeName === b.nodeName && (a._attrs ??= attrsOf(a)) === attrsOf(b)) morph(a, b);
      else a.replaceWith(b);
      a = nextA;
    }
    b = nextB;
  }
  while (a) {
    const nextA = a.nextSibling;
    a.remove();
    a = nextA;
  }
}

/** The scrollable output boxes of a message, keyed by their card and place; shut: inside a folded card or box. */
function scrollBoxes(root) {
  const out = [];
  const seen = new Map();
  for (const x of root.querySelectorAll(OUTPUT)) {
    const card = x.closest('[data-k]')?.dataset.k || '';
    const n = seen.get(card) || 0;
    seen.set(card, n + 1);
    out.push({ key: `${card}#${n}`, x, shut: !!x.closest('details:not([open])') });
  }
  return out;
}
const OUTPUT = '.tool-body pre, .tool-out';
// where you scrolled each is noted as you do it. One that a new step folded into a box gets its place back when that is
// opened: in a folded box it can be neither read nor set (decision 703)
messagesEl.addEventListener('scroll', (e) => e.target.matches?.(OUTPUT) && (e.target._at = [e.target.scrollTop, e.target.scrollLeft]), { capture: true, passive: true });
messagesEl.addEventListener(
  'toggle',
  (e) => {
    if (e.target.open) for (const { x, shut } of scrollBoxes(e.target)) if (x._at && !shut) [x.scrollTop, x.scrollLeft] = x._at;
  },
  true,
);

function paintMessage(i) {
  const msgs = state.current.messages;
  const old = msgNode(i);
  if (old && hooks.editingIn?.(msgs[i], old)) return; // you are editing it: a note that came under it shows after Save or Cancel
  const node = messageNode(msgs[i], i, old);
  // the message is redrawn on every token while it streams: keep every box you opened or closed (thinking, tool
  // cards) as it was, and keep the scroll position inside boxes that scroll
  fillUsed(old, node);
  const oldDets = old ? [...old.querySelectorAll('details')] : [];
  const newDets = [...node.querySelectorAll('details')];
  // tool cards and step boxes carry a key (cards move into a box when a run gets long); the rest match by position
  // among themselves (a step box without its cards would move them)
  const byKey = new Map(oldDets.filter((d) => d.dataset.k).map((d) => [d.dataset.k, d]));
  const oldRest = oldDets.filter((d) => !d.dataset.k);
  let k = 0;
  newDets.forEach((nd) => {
    const od = nd.dataset.k ? byKey.get(nd.dataset.k) : oldRest[k++];
    if (od && od.className.split(' ')[0] === nd.className.split(' ')[0] && od.dataset.touched) {
      nd.open = od.open;
      nd.dataset.touched = '1';
    }
  });
  if (old) {
    // the thinking box scrolls on its own: keep where you were (or keep following the newest text if you were at the end)
    const ob = old.querySelector('.reasoning-body');
    const atEnd = ob ? ob.scrollHeight - ob.scrollTop - ob.clientHeight < 12 : true;
    const top = ob?.scrollTop || 0;
    // other scrollable boxes (code being written, tool output): remember where each was
    // only boxes you can see, and only where they were scrolled: reading or setting the scroll of a box inside a folded
    // card makes the browser lay out its hidden output – a Claude Code turn of 70+ cards froze the screen for seconds on
    // every update (decision 258)
    const oldBoxes = new Map();
    for (const { key, x, shut } of scrollBoxes(old)) {
      const at = shut ? x._at : [x.scrollTop, x.scrollLeft];
      if (at?.[0] || at?.[1]) oldBoxes.set(key, at);
    }
    // a streaming reply is updated in place when it can be; otherwise the node is replaced
    const patched = patchStreaming(old, node);
    if (!patched) {
      node._used = old._used; // (trimOld)
      keepCodeBoxes(old, node);
      // replacing the node takes away the element the browser's own scroll anchoring holds on to, and a finished
      // reply changes shape (its steps fold into one box, it becomes content-visibility:auto). If you are not at the
      // end, keep what you are looking at where it is on screen.
      const anchor = stickToBottom ? null : viewAnchor(old);
      // the finished node starts at the height it had: an off-screen reply would otherwise shrink to the 240px guess
      if (old.offsetHeight) node.style.containIntrinsicSize = `auto ${old.offsetHeight}px`;
      // a reply still arriving: its parts are noted as built before the icons change them, so the next update keeps
      // the ones that did not change instead of replacing them all once (decision 239)
      if (node.classList.contains('streaming-msg')) {
        const col = node.querySelector('.md')?.parentElement;
        for (const c of [...node.children, ...(col ? col.children : [])]) c._src ??= c.outerHTML;
      }
      hooks.parkApps?.(old); // a page in it goes on in the new node
      old.replaceWith(node);
      if (anchor) holdAnchor(anchor, node);
    }
    const root = patched ? old : node;
    const nb = root.querySelector('.reasoning-body');
    if (ob && nb && (nb !== ob || atEnd)) nb.scrollTop = atEnd ? nb.scrollHeight : top;
    if (oldBoxes.size)
      for (const { key, x, shut } of scrollBoxes(root)) {
        const at = oldBoxes.get(key);
        if (!at) continue;
        x._at = at;
        if (!shut) [x.scrollTop, x.scrollLeft] = at;
      }
    return;
  }
  messagesEl.querySelector(':scope > .empty')?.remove();
  for (let j = i + 1; j < msgs.length; j++) {
    const next = msgNode(j);
    if (next) return next.before(node);
  }
  messagesEl.append(node);
}
// a picture kept from a character's text (decision 430)
richBlocks.cardPic = (hash) => art.get(cardPicKey(hash));
// render math & diagrams in whatever gets added to the chat (lazy-loads KaTeX / Mermaid only when needed)
let hydrateTimer = null;
new MutationObserver(() => {
  clearTimeout(hydrateTimer);
  hydrateTimer = setTimeout(() => hydrateRich(messagesEl).catch((e) => console.warn('render failed', e)), 60);
}).observe(messagesEl, { childList: true, subtree: true });

// horizontal swipe on a reply with alternatives switches between them
let swipe0 = null;
messagesEl.addEventListener('touchstart', (e) => {
  const node = e.target.closest('.msg');
  if (!node || e.target.closest('pre, .code-wrap, .tool-card, table, textarea, input, .math-block')) return (swipe0 = null);
  swipe0 = { node, x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
}, { passive: true });
messagesEl.addEventListener('touchend', (e) => {
  if (!swipe0) return;
  const dx = e.changedTouches[0].clientX - swipe0.x;
  const dy = e.changedTouches[0].clientY - swipe0.y;
  const idx = Number(swipe0.node.dataset.mi ?? -1);
  const m = state.current?.messages[idx];
  const quick = Date.now() - swipe0.t < 600;
  swipe0 = null;
  if (!m || !quick || Math.abs(dx) < 70 || Math.abs(dy) > 40) return;
  if (m.role === 'assistant' && m.alts?.length > 1) switchAlt(idx, dx < 0 ? 1 : -1);
  else if (m.role === 'user' && m.versions?.length > 1) switchVersion(idx, dx < 0 ? 1 : -1);
}, { passive: true });

messagesEl.addEventListener(
  'toggle',
  (e) => {
    if (!e.target.matches?.('details')) return;
    if (e.target.open) fillFold(e.target); // opened by code, not by a tap
    e.target.dataset.touched = '1';
  },
  true,
);
// a tap that opens or closes a card (a tool call, the thinking, the files changed) is reading, not waiting for the end:
// the chat stops following the end, or the card's content pushed it down 0.7 s after the tap (endTouch caught up with
// "the end" that the opened card had moved). The ↓ button brings it back.
messagesEl.addEventListener(
  'click',
  (e) => {
    if (e.target.closest?.('summary') && messagesEl.contains(e.target)) setStick(false);
  },
  true,
);
// opened by a tap while it is still thinking: start at the newest thought (repaints follow it from there)
messagesEl.addEventListener('click', (e) => {
  const det = e.target.closest?.('.reasoning > summary')?.parentElement;
  if (!det || !det.closest('.msg')?.classList.contains('streaming-msg')) return;
  const mi = det.closest('.msg').dataset.mi;
  setTimeout(() => {
    // a repaint may have replaced the box in between: find this message's box as it is now
    const rb = messagesEl.querySelector(`.msg[data-mi="${mi}"] .reasoning[open] .reasoning-body`);
    if (rb) rb.scrollTop = rb.scrollHeight;
  }, 0);
});
// the toggle event arrives a moment after the tap; a redraw in between (while a reply streams) must still know you opened it
messagesEl.addEventListener('click', (e) => {
  const d = e.target.closest?.('summary')?.parentElement;
  if (d?.tagName !== 'DETAILS') return;
  fillFold(d); // what is in it is there when it opens
  d.dataset.touched = '1';
}, true);
// code boxes: expand/collapse long code, toggle line wrapping (also works in sheets)
function codeBoxClick(e) {
  const dt = e.target.closest('[data-diagram-toggle]');
  if (dt) {
    const box = dt.closest('.code-wrap');
    const showCode = box.classList.toggle('show-code');
    dt.textContent = showCode ? `◇ ${{ map: 'Map', chart: 'Chart', cards: 'Cards' }[box.dataset.lang] || 'Diagram'}` : '</> Code';
    return true;
  }
  const wrapBtn = e.target.closest('[data-wrap]');
  if (wrapBtn) {
    const box = wrapBtn.closest('.code-wrap');
    const on = box.classList.toggle('wrapped');
    box.dataset.wrapTouched = '1';
    wrapBtn.textContent = on ? '⇥ No wrap' : '↩ Wrap';
    return true;
  }
  const more = e.target.closest('[data-expand]');
  const box = e.target.closest('.code-wrap.collapsible');
  // tap the faded code (or the bar) to expand; tap the bar again to collapse
  if (more || (box && !box.classList.contains('expanded') && e.target.closest('pre') && !getSelection().toString())) {
    const b = more ? more.closest('.code-wrap') : box;
    const open = b.classList.toggle('expanded');
    const btn = b.querySelector('.code-more');
    btn.textContent = open ? 'Show less ▴' : `Show all ${btn.dataset.lines} lines ▾`;
    if (!open && b.getBoundingClientRect().top < 0) b.scrollIntoView({ block: 'start' });
    return true;
  }
  return false;
}
// a picture from the web that waits for a tap (decisions 413, 605): wherever it is – a reply, one being written, a
// character's page. First, so the tap does not also follow a link around it.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('.web-pic-load[data-web-pic]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  loadWebPic(b);
}, true);
document.addEventListener('click', (e) => {
  if (!e.target.closest('#messages') && e.target.closest('.code-wrap')) codeBoxClick(e);
});

messagesEl.addEventListener('click', (e) => {
  if (codeBoxClick(e)) return;
  const b = e.target.closest('[data-copy]');
  if (b) copyText(b.closest('.code-wrap').querySelector('pre').innerText);
  const pv = e.target.closest('[data-preview]');
  if (pv) openHtmlPreview(pv.dataset.preview, pv.closest('.code-wrap').querySelector('pre').innerText);
  // a link to a file (Claude Code writes [pc-files.py](send/pc-files.py)): the chat's file, never the app's own page –
  // the WebView made https://localhost/send/pc-files.py of it and showed "could not be loaded" (decision 407)
  const a = e.target.closest('a[href]');
  if (a && messagesEl.contains(a)) {
    const p = fileLink(a);
    if (p != null) {
      e.preventDefault();
      const ws = p && wsPathIn(p, { any: true });
      const missing = () => toast(`${p || 'That link'} is not one of this chat's files`);
      if (!ws || !hooks.openWsFile) missing();
      else hooks.openWsFile(ws).then((ok) => ok || missing());
      return;
    }
  }
  // a file path written in the reply opens that file – however it is written (see wsPathIn); only a file that is there
  const code = e.target.closest('code');
  if (code && !code.closest('pre')) {
    const p = wsPathIn(code.textContent, { any: true });
    if (p) hooks.openWsFile?.(p);
  }
});

/**
 * A link in a reply that is not another site's: its path, decoded (a relative href, or one the WebView resolved to the
 * app's own address). null: another site, a mail link, a #footnote – left to the browser as before.
 */
export function fileLink(a, origin = location.origin) {
  const raw = (a.getAttribute('href') || '').trim();
  if (!raw || raw.startsWith('#')) return null;
  let path;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    if (/^file:/i.test(raw)) path = raw.replace(/^file:\/\/[^/]*/i, '');
    else if (a.origin === origin) path = a.pathname;
    else return null;
  } else path = raw;
  path = path.split('#')[0].split('?')[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    /* as written */
  }
  return path;
}

// a path in a reply → the chat's file it names, however it is written (wspath.js)
const wsPathIn = (text, { any = false } = {}) => wsPath(text, { convId: state.current?.id || '', files: wsCacheSync(state.current?.id)?.files || null, any });
/** Inline code naming one of the chat's files is drawn as a link (underlined) – only when that file exists. */
function markWsPaths(root) {
  for (const code of root.querySelectorAll(':not(pre) > code')) code.classList.toggle('ws-file', !!wsPathIn(code.textContent));
}
// the chat's file list loaded or changed: the replies already on screen are marked again (once per frame at most)
let remark = 0;
hooks.wsChanged = (id) => {
  if (id !== state.current?.id || remark) return;
  remark = requestAnimationFrame(() => {
    remark = 0;
    for (const md of messagesEl.querySelectorAll('.md')) markWsPaths(md);
  });
};

// ---------- HTML preview (sandboxed webview) ----------
let lastPreview = '';
function openHtmlPreview(lang, code, name = '') {
  lastPreview = code;
  const frame = $('#html-frame');
  frame.srcdoc = previewDoc(lang, code);
  hooks.previewOpened?.(name); // 🎯 Point starts off (decision 615)
  openSheet('#html-sheet', true);
}
$('#html-reload').onclick = () => {
  const f = $('#html-frame');
  const d = f.srcdoc;
  f.srcdoc = '';
  requestAnimationFrame(() => (f.srcdoc = d));
};
$('#html-copy').onclick = () => copyText(lastPreview);
window.addEventListener('message', (e) => {
  // external links clicked inside an HTML preview → open in the system browser
  if (e.source === $('#html-frame').contentWindow && typeof e.data?.ocmOpen === 'string' && /^(https?:|mailto:|tel:)/i.test(e.data.ocmOpen)) {
    if (confirm(`Open this link in your browser?\n\n${e.data.ocmOpen}`)) window.open(e.data.ocmOpen, '_blank');
  }
});
$('#html-sheet').addEventListener('transitionend', () => {
  if (!$('#html-sheet').classList.contains('open')) $('#html-frame').srcdoc = '';
});

export { changesCard, repaintMessage, updateLive, IMG_EXT, addGreeting, applyChatArt, closeArt, closeFind, clearMessages, contextNow, groupAvatar, messageNode, messagesEl, mimeOf, modelName, msgNode, openArt, openContextSheet, openFind, openHtmlPreview, appendMessage, reachMessage, renderMessages, rerenderLast, scrollBottom, setChatPersona, following, setStick, toolSubject, updateContextChip, updateHeader, wsBlobUrl, lazySrc };
