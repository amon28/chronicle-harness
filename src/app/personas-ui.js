// Personas and characters: chat/persona sheets, your personas, group setup, the persona editor,
// character card import and lorebooks.
import { cutOff, cutWords, lengthCut } from '../transient.js';
import { stepsFromLines } from '../quest.js';
import { Capacitor } from '@capacitor/core';
import { CC_MODEL, streamChat, downloadCardFromLink } from '../api.js';
import { agentModelValue, agentOfModel } from '../phoneagents.js';
import { streamJob } from '../wholejobs.js';
import { canCallModel } from '../models.js';
import { drawPortrait, drawnInOrder, keepCastPic, lookEditor, picEvery, picsMode, removePortraits, shrinkPic } from './rppics-ui.js';
import { CLOTHES_SYSTEM, clothesAsk, splitLook } from '../outfits.js';
import { APPEARANCE_SYSTEM, applyCastChanges, cleanAppearance, cleanLook, MAX_CAST_PICS } from '../rppics.js';
import { moodsOf, portraitKey } from '../rpmoods.js';
import { alreadyHere, bookPrint, cardEntries, cardPrint, copies, differs, editsOf, importNote, justCame, keepsLore } from '../samecard.js';
import { canBrowseChub, browseSite, cardInbox, onLateCard, SITES, bytesFromBase64 } from '../chubbrowser.js';
import { conversations, saveSettings, settingsKept, art } from '../store.js';
import { moveInSettings, swapId } from '../movepersona.js';
import { cardPicHashes, cardPicKey, cardPicText, picHash as textPicHash } from '../cardpics.js';
import { makeCharx, pointTexts, TEXT_FIELDS } from '../charx.js';
import { readCard, cardLorebook, cardPrompt, cardSummary, exportCardPng, fillMacros, personaToCard } from '../cards.js';
import { cardLine, ownLine, personaLine, personaText, readable } from '../readable.js';
import { cardSource, sourceSite, applyReimport, undoReimport, cardChanges } from '../reimport.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { sha256Hex, shortHash } from '../hash.js';
import { discardEdits, pickNear, newLorebook, newEntry, importLorebook, splitKeys, withTyped, worldInfoJson } from '../lore.js';
import { runsAway } from '../saferegex.js';
import { ensurePersonas, restoreBuiltins, builtinFor, avatarEl, imageToAvatar, imageToArt, newPersonaId, AVATAR_COLORS } from '../personas.js';
import { anchorPopover, chatDeleted, closeSheetAsked, guardBack, guardForm, openDrawer, openSheet, persist, placeBeside, renderConvList, selectConv, setMode, sheetMayLeave, sheetUnsaved, unsavedForm } from './chatlist.js';
import { memEdits } from './memedit.js';
import { mergeForm } from '../mergeform.js';
import { begunBooks, bookChanged, forgetForm, formClosed, formSaved, keepBook, keepForm } from './formdrafts.js';
import { $, appMode, cardFor, chatById, chatPersona, chatPrompt, convIsRp, currentModel, defaultChatPersona, defaultRpPersona, el, enabledToolsAll, fmtTokens, groupMembers, hooks, iconOnly, isGroup, lorebookById, memoryOn, personaById, personas, pref, rpPersonaFlag, state, toast, uid, userName, userPersona, userPersonaById, userPersonaLabel } from './core.js';
import { chatShut, chatTitle, openShut, titleById } from './lock-ui.js';
import { BUILTIN_STYLES } from '../outputstyles.js';
import { KITS_MAX, TOOL_GROUPS, TOOLSET_PRESETS, cleanKit, opensTools, personaToolset, picksFrom, toolsetFrom } from '../toolset.js';
import { TOOL_LABELS, toolDefs } from '../tools.js';
import { projectStyles } from '../projectfiles.js';
import { looksText, bytesToText } from '../sandbox.js';
import { autoLoreIds, suggestLore, fillSamplerBox, isRpConv, readSamplerBox, storyOn, updateStory, trackerOn, updateTracker } from './engine.js';
import { askForgetMemory, setPref, openImageViewer, openMemory, shareBytes, updateShortcuts, wsMem } from './extras.js';
import { addGreeting, applyChatArt, openArt, renderMessages, setChatPersona, updateContextChip, updateHeader } from './render.js';
import { P } from '../prompts.js';
import { presetSamplers } from '../rppresets.js';
import { findPersona } from '../findpersona.js';
import { collapseDiff, diffStats, lineDiff } from '../diff.js';
import { GLOBAL, hiddenBook, hiddenMemory, learnCandidates, isEvent, newMemory, selectMemories, visibleMemories } from '../memory.js';
import { canSpeak, listVoices, speak } from '../speech.js';
import { voicePick } from './readvoices.js';
import { cleanRoutine, parseRoutine, ROUTINE_SYSTEM } from '../routine.js';
import { routineEditor } from './routine-ui.js';
import { localSamplerHints, withoutThoughts } from '../localllm.js';
import { wordsOf } from '../notices.js';

// ---------- persona & chat-prompt sheets ----------
/** The line under a persona's name in every list here (decision 747: readable text, not the card's HTML). */
const lineOf = (p) => personaLine(p, { user: userName() });
function fillPersonaSelect(sel, value, filter = () => true) {
  sel.innerHTML = '';
  for (const p of personas().filter(filter)) {
    const o = el('option', null, `${p.avatar?.emoji && !p.avatar.image ? p.avatar.emoji + ' ' : ''}${p.name}`);
    o.value = p.id;
    sel.append(o);
  }
  sel.value = value;
}

// "This chat" sheet: pick persona + edit this chat's system prompt
// "This chat": the current character on one line; the full list only when you tap Change
// (filtered to this side of the app – roleplay characters or assistants – and searchable).
function renderChatPersonaCurrent() {
  const cur = chatPersona();
  const box = $('#chat-persona-current');
  box.innerHTML = '';
  const row = el('div', 'persona-item active');
  row.append(avatarEl(cur.avatar, 40));
  const t = el('div', 'persona-text');
  t.append(el('div', 'persona-title', cur.name), el('div', 'persona-desc', lineOf(cur)));
  const change = el('button', 'ghost-btn small', $('#chat-persona-picker').hidden ? 'Change' : 'Close');
  change.onclick = () => {
    const pk = $('#chat-persona-picker');
    pk.hidden = !pk.hidden;
    renderChatPersonaCurrent();
    if (!pk.hidden) {
      renderChatPersonaList();
      $('#chat-persona-search').focus();
    }
  };
  row.append(t, change);
  box.append(row);
}
function renderChatPersonaList() {
  const list = $('#chat-persona-list');
  list.innerHTML = '';
  const cur = chatPersona();
  const rp = rpPersonaFlag(cur);
  const q = $('#chat-persona-search').value.trim().toLowerCase();
  const me = userName();
  const all = $('#chat-persona-all').checked;
  $('#chat-persona-all-label').textContent = rp ? 'Show assistants too' : 'Show roleplay characters too';
  const shown = personas().filter((p) => (all || rpPersonaFlag(p) === rp) && (!q || personaText(p, me).includes(q)));
  if (!shown.length) list.append(el('p', 'hint pad', 'No matches.'));
  for (const p of shown) {
    const b = el('button', 'persona-item' + (p.id === cur.id ? ' active' : ''));
    b.append(avatarEl(p.avatar, 36));
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', p.name), el('div', 'persona-desc', lineOf(p)));
    b.append(t);
    if (p.id === cur.id) b.append(el('span', 'check', '✓'));
    b.onclick = async () => {
      if (!(await sheetMayLeave($('#chat-sheet')))) return; // the forms are filled again for the other one
      setChatPersona(p.id);
      $('#chat-persona-picker').hidden = true;
      openChatSheet();
    };
    list.append(b);
  }
}
$('#chat-persona-search').addEventListener('input', renderChatPersonaList);
$('#chat-persona-all').addEventListener('change', renderChatPersonaList);

/**
 * This chat's settings. A group chat opens its members (the group editor) unless its settings are asked for
 * (settings: true – the chat menu's Settings, the group editor's "This chat's settings"): then the same sheet, without
 * what belongs to one persona (the persona, its card, its prompt) – decision 304.
 */
function openChatSheet({ settings = false } = {}) {
  const group = isGroup();
  if (group && !settings) return openGroupEditor();
  $('#chat-persona-box').hidden = group;
  $('#chat-make-group').textContent = group ? '👥 Members' : '👥 Group chat';
  $('#chat-manage').hidden = group;
  // a group never writes first (the scheduler leaves groups out): not offered there
  $('label[for="chat-proactive"]').hidden = group;
  $('#chat-proactive').hidden = group;
  if (!group) {
    if (!$('#chat-sheet').classList.contains('open')) {
      $('#chat-persona-picker').hidden = true; // opens compact; the list only on "Change"
      $('#chat-persona-search').value = '';
    }
    renderChatPersonaCurrent();
    if (!$('#chat-persona-picker').hidden) renderChatPersonaList();
  }
  renderChatLore();
  updateLoreSuggestBtn();
  fillCtxSelect($('#chat-ctx'), state.current.ctxLimit, `Default (${(() => {
    const p = group ? null : chatPersona(); // a group's members each bring their own limit
    const v = Number(p?.ctxLimit ?? (isRpConv(state.current) ? pref('ctxLimitRp') : pref('ctxLimitOther'))) || 0;
    return v ? fmtTokens(v) : isRpConv(state.current) ? 'automatic – just under the model limit' : 'model max';
  })()})`, hooks.chatModel?.() || currentModel()); // the model this chat answers with (its preset, character or pin)
  fillStyleSelect();
  renderStoryBox();
  renderTrackerBox();
  renderGoalBox();
  hooks.renderWearBox?.(); // decision 753
  hooks.renderTranslateBox?.(); // decision 613
  hooks.renderAmbientRow?.();
  renderLivingBox();
  // story memory and the scene tracker are roleplay tools: in an ordinary chat they only show when switched on
  const rpish = isRpConv(state.current);
  $('#story-box').hidden = !rpish && !storyOn(state.current) && !state.current.story;
  $('#tracker-box').hidden = !rpish && !trackerOn(state.current) && !state.current.tracker;
  $('#goal-box').hidden = !rpish && !state.current.quest;
  $('#living-box').hidden = !rpish && !hooks.livingOn?.(state.current);
  renderChatMemories();
  renderForkBox();
  fillUserPersonaSelect($('#chat-me'), state.current.userPersonaId || '');
  const an = state.current.authorsNote || {};
  $('#an-text').value = an.text || '';
  $('#an-depth').value = an.depth ?? 4;
  $('#an-role').value = an.role || 'system';
  {
    // a group's members each bring their own samplers: what shows under the chat's is its preset's
    const p = group ? null : chatPersona();
    // on a phone model, what its ⚙ in On-device models sets (or the engine's defaults) is what an empty field gives
    const lm = hooks.chatModel?.();
    fillSamplerBox('cs', state.current.samplers || {}, { ...(lm?.source === 'local' ? localSamplerHints(lm.id, isRpConv(state.current)) : {}), ...(isRpConv(state.current) ? presetSamplers(state.settings, state.current) : {}), ...(p?.samplers || {}), ...(p?.temperature != null ? { temperature: p.temperature } : {}) });
    hooks.fillChatPreset?.();
    $('#chat-samplers').open = !!state.current.samplers;
  }
  {
    // decision 754: in the words of the setting
    const own = state.current.picEvery;
    const all = [...$('#pref-rp-pic-every').options].map((o) => [o.value, o.text]);
    const here = all.find(([v]) => v === picEvery(null))[1];
    $('#chat-pic-every').replaceChildren(new Option(`As in Settings (${here[0].toLowerCase()}${here.slice(1)})`, ''), ...all.map(([v, t]) => new Option(t, v)));
    $('#chat-pic-every').value = all.some(([v]) => v === own) ? own : '';
    $('#chat-pic-row').hidden = !rpish || picsMode() === 'off';
  }
  $('#chat-proactive').value = String(state.current.proactive?.hours || '');
  $('#chat-routine-row').hidden = !rpish || ![group ? null : chatPersona(), ...groupMembers(state.current)].some((p) => p?.routine?.on);
  $('#chat-routine').checked = !state.current.ctxOff?.includes('routine');
  // the persona's own switch (decision 360) is in its editor: while it is off, this chat's switch shows off and is
  // greyed – what the chat keeps comes back when the persona's memory is on again (a group's members each have theirs)
  const pm = group ? null : chatPersona();
  const personaOff = !!pm?.noMemory;
  $('#chat-memory').checked = !state.current.noMemory && !personaOff;
  $('#chat-memory').disabled = !pref('useMemory') || personaOff;
  $('#chat-memory-note').hidden = !personaOff || !pref('useMemory');
  if (personaOff) $('#chat-memory-note').textContent = `Memory is off for ${pm.name} in its persona settings, so nothing is learned or used in any chat with it.`;
  renderCardBox();
  $('#chat-prompt-box').hidden = group; // each member speaks from its own prompt (the group's scenario is in the group editor)
  if (group) return openSheet('#chat-sheet', true);
  fillChatPrompt();
  openSheet('#chat-sheet', true);
}
function fillChatPrompt() {
  $('#chat-prompt').value = chatPrompt();
  $('#chat-prompt-note').textContent = state.current.systemPrompt != null ? 'Custom prompt for this chat (overrides the persona).' : `Using ${chatPersona().name}'s prompt. Edit it to customize just this chat.`;
  guardForm($('#chat-prompt-box'));
}
/** Close This chat to go somewhere else: false when a text in it is not saved and you keep editing. */
const leaveChatSheet = async () => !$('#chat-sheet').classList.contains('open') || closeSheetAsked($('#chat-sheet'));
$('#persona-btn').onclick = () => (isGroup() ? openChatSheet() : openArt(chatPersona()));
$('#persona-name-btn').onclick = openChatSheet;
// their day (decision 619): the chat's own switch, the same as Drop in the context sheet
$('#chat-routine').onchange = (e) => {
  const off = new Set(state.current.ctxOff || []);
  e.target.checked ? off.delete('routine') : off.add('routine');
  state.current.ctxOff = [...off];
  if (!off.size) delete state.current.ctxOff;
  if (state.current.messages.length) persist();
  updateContextChip();
};
$('#chat-pic-every').onchange = (e) => {
  if (e.target.value) state.current.picEvery = e.target.value;
  else delete state.current.picEvery;
  if (state.current.messages.length) persist();
  updateContextChip();
};
$('#chat-proactive').onchange = (e) => {
  const h = Number(e.target.value) || 0;
  if (h) state.current.proactive = { hours: h };
  else delete state.current.proactive;
  if (state.current.messages.length) persist();
  hooks.syncWakePlan?.();
  if (h && !pref('proactive')) toast('Also switch on Settings › Notifications & background › Characters can message me first', 4000);
};
$('#chat-memory').onchange = (e) => {
  state.current.noMemory = !e.target.checked;
  updateHeader();
  if (state.current.messages.length) persist();
  toast(e.target.checked ? 'Memory on for this chat' : 'Memory off for this chat – nothing is learned or used');
};
const CTX_CHOICES = [0, 8192, 16384, 24576, 32768, 49152, 65536, 98304, 131072, 200000];
/** model: the model the limit is for (the chat's, the persona's); the app-wide one when not given. */
function fillCtxSelect(sel, value, inheritLabel, model = currentModel()) {
  sel.innerHTML = '';
  const max = model?.limit?.context || 0;
  const steps = CTX_CHOICES.filter((v) => v && (!max || v < max));
  const list = [...(max ? [[String(max), `Model maximum (${fmtTokens(max)})`]] : []), ...steps.map((v) => [String(v), `${fmtTokens(v)} tokens`])]
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  const known = new Set(list.map((o) => o[0]));
  const own = Number(value) > 0 && !known.has(String(value)) ? [[String(value), `Custom: ${fmtTokens(Number(value))} tokens`]] : [];
  const opts = [...(inheritLabel ? [['', inheritLabel]] : []), ['0', max ? 'Automatic (roleplay keeps ~80% of the window)' : 'Automatic'], ...list, ...own, ['custom', 'Custom…']];
  for (const [v, l] of opts) {
    const o = el('option', null, l);
    o.value = v;
    sel.append(o);
  }
  sel.value = value == null ? '' : String(value);
  if (sel.value === '' && !inheritLabel) sel.value = '0';
  if (!sel.dataset.custom) {
    sel.dataset.custom = '1';
    let before = sel.value;
    sel.addEventListener('focus', () => (before = sel.value));
    sel.addEventListener('change', (e) => {
      if (sel.value !== 'custom') return (before = sel.value);
      e.stopImmediatePropagation();
      const raw = (globalThis.prompt('Context size in tokens (e.g. 60000 or 60k)', before > 0 ? before : '') || '').trim().toLowerCase().replace(/[, ]/g, '');
      const n = Math.round(parseFloat(raw) * (raw.endsWith('k') ? 1000 : raw.endsWith('m') ? 1e6 : 1));
      if (!(n >= 1000 && n <= 2e6)) {
        sel.value = before;
        return toast('Enter a number between 1,000 and 2,000,000');
      }
      let o = [...sel.options].find((x) => x.value === String(n));
      if (!o) {
        o = el('option', null, `Custom: ${fmtTokens(n)} tokens`);
        o.value = String(n);
        sel.insertBefore(o, sel.querySelector('option[value="custom"]'));
      }
      sel.value = before = String(n);
      sel.dispatchEvent(new Event('change'));
    }, true);
  }
}
$('#chat-ctx').onchange = (e) => {
  state.current.ctxLimit = e.target.value === '' ? undefined : Number(e.target.value);
  if (state.current.messages.some((m) => !m.greeting)) persist();
  renderMessages();
};

/** 🌿 Where this chat was forked from, and the forks made from it. */
function renderForkBox() {
  const box = $('#chat-fork-box');
  const c = state.current;
  box.innerHTML = '';
  const forks = state.convs.filter((x) => x.forkOf?.id === c.id);
  const parent = c.forkOf && state.convs.find((x) => x.id === c.forkOf.id);
  // decision 520: the chat the assistant started this one from, and the ones it started from here
  const from = c.startedFrom && state.convs.find((x) => x.id === c.startedFrom.id);
  const started = state.convs.filter((x) => x.startedFrom?.id === c.id);
  box.hidden = !c.forkOf && !forks.length && !c.startedFrom && !started.length;
  if (box.hidden) return;
  const go = async (id) => (await leaveChatSheet()) && selectConv(id);
  if (c.forkOf) {
    box.append(el('div', null, `🌿 Forked from “${titleById(c.forkOf.id, c.forkOf.title)}”${c.forkOf.at != null ? ` at message ${c.forkOf.at + 1}` : ''}${parent ? '' : ' (the original was deleted)'}`));
    if (parent) {
      const b = el('button', 'ghost-btn small', 'Open the original');
      b.onclick = () => go(parent.id);
      box.append(el('div', 'row', ''));
      box.lastChild.append(b);
    }
  }
  if (c.startedFrom) {
    box.append(el('div', null, `↗ Started by the assistant in “${titleById(c.startedFrom.id, c.startedFrom.title)}”${from ? '' : ' (that chat was deleted)'}`));
    if (from) {
      const b = el('button', 'ghost-btn small', 'Open that chat');
      b.onclick = () => go(from.id);
      box.append(el('div', 'row', ''));
      box.lastChild.append(b);
    }
  }
  if (started.length) {
    box.append(el('div', null, `↗ ${started.length} chat${started.length === 1 ? '' : 's'} the assistant started from this one`));
    const row = el('div', 'row gap-sm wrap');
    for (const f of started) {
      const b = el('button', 'ghost-btn small', chatTitle(f, 'Chat'));
      b.onclick = () => go(f.id);
      row.append(b);
    }
    box.append(row);
  }
  if (forks.length) {
    box.append(el('div', null, `🌿 ${forks.length} fork${forks.length === 1 ? '' : 's'} of this chat`));
    const row = el('div', 'row gap-sm');
    for (const f of forks) {
      const b = el('button', 'ghost-btn small', chatTitle(f, 'Fork'));
      b.onclick = () => go(f.id);
      row.append(b);
    }
    box.append(row);
  }
}

const chatMemEdits = memEdits('#chat-sheet');
const halfTyped = new Map(); // chat id → { text, where }: the memory you are adding stays when the list is drawn again, or for another chat in between (decision 716)
/** What this chat's persona remembers, and which of it goes out with the next message. */
function renderChatMemories() {
  const conv = state.current;
  // a group: the first member whose memory is on (each member has its own switch, decision 360)
  const persona = isGroup(conv) ? groupMembers(conv).find((p) => memoryOn(conv, p)) || groupMembers(conv)[0] || chatPersona(conv) : chatPersona(conv);
  const list = $('#chat-mem-list');
  const adding = halfTyped.get(conv.id);
  list.innerHTML = '';
  $('#chat-mem-count').textContent = '';
  if (!persona) return;
  if (!memoryOn(conv, persona)) {
    $('#chat-mem-info').textContent = conv.noMemory || !pref('useMemory') ? 'Memory is off for this chat (incognito) – nothing is learned or used.' : isGroup(conv) ? 'Memory is off for every member of this group – each one has its own switch in its persona editor.' : `Memory is off for ${persona.name} – in every chat with it, nothing is learned or used. Switch it on in its persona settings.`;
    return;
  }
  const rp = isRpConv(conv, persona);
  const all = state.settings.memories || [];
  const facts = visibleMemories(all, persona.id, conv.id, rp);
  const query = conv.messages.filter((x) => !x.streaming && x.content).slice(-3).map((x) => x.content.slice(0, 1200)).join('\n');
  const sent = new Set(selectMemories(facts, query, pref('memLimit')).map((m) => m.id));
  const notes = all
    .filter((m) => isEvent(m) && m.scope === persona.id && (rp ? m.conv === conv.id : m.conv !== conv.id && !m.rp && !hiddenMemory(m, conv.id)))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const total = facts.length + notes.length;
  $('#chat-mem-count').textContent = total ? `(${total})` : '';
  $('#chat-mem-info').textContent = total
    ? `${persona.name} sends ${sent.size} of ${facts.length} fact${facts.length === 1 ? '' : 's'} with each message${notes.length ? ' plus its notes' : ''}. ${rp ? 'In a roleplay these belong to this chat only.' : 'Facts about you are shared by every persona.'}`
    : `Nothing remembered yet. ${persona.name} learns from your messages as you chat.`;
  const refresh = () => {
    saveSettings(state.settings);
    renderChatMemories();
  };
  const row = (m, isNote) => {
    const r = el('div', 'cm-item' + (!isNote && !sent.has(m.id) ? ' off' : ''));
    r.append(el('div', 'cm-text', m.text));
    if (!isNote && !sent.has(m.id)) r.append(el('span', 'cm-tag', 'not sent now'));
    if (!isNote) {
      const pin = el('button', 'mem-btn', '📌');
      pin.style.opacity = m.pinned ? '1' : '0.35';
      pin.setAttribute('aria-label', m.pinned ? 'Unpin' : 'Always send');
      pin.onclick = () => ((m.pinned = !m.pinned), refresh());
      r.append(pin);
    }
    const edit = el('button', 'mem-btn', '✎');
    edit.setAttribute('aria-label', 'Edit memory');
    const openEdit = () => {
      const ta = el('textarea', 'field');
      const was = m.text;
      ta.value = was;
      ta.rows = isNote ? 5 : 2;
      ta.maxLength = isNote ? 900 : 300; // no letter is cut off after Save
      const save = el('button', 'primary-btn small', 'Save');
      const cancel = el('button', 'ghost-btn small', 'Cancel');
      save.onclick = () => {
        const v = ta.value.trim();
        chatMemEdits.close(m);
        if (!v) state.settings.memories = state.settings.memories.filter((x) => x.id !== m.id);
        else if (v !== was) {
          const now = chatMemEdits.stored(m);
          now.text = v.slice(0, ta.maxLength);
          now.updatedAt = Date.now();
          delete now.vec; // re-read by Smart memory next time
        }
        refresh();
      };
      cancel.onclick = () => (chatMemEdits.close(m), renderChatMemories());
      const box = el('div', 'cm-edit');
      box.append(ta, el('div', 'row gap-sm'));
      box.lastChild.append(save, cancel);
      r.replaceChildren(box);
      chatMemEdits.open(m, box, [ta]);
      return ta;
    };
    edit.onclick = () => openEdit().focus();
    const del = el('button', 'mem-btn', '×');
    del.setAttribute('aria-label', 'Delete memory');
    del.onclick = async () => {
      if (!(await askForgetMemory(m))) return;
      state.settings.memories = state.settings.memories.filter((x) => x !== m && x.id !== m.id);
      refresh();
    };
    r.append(edit, del);
    if (chatMemEdits.has(m)) openEdit();
    return r;
  };
  const section = (title, items, isNote) => {
    if (!items.length) return;
    list.append(el('div', 'cm-head', title));
    for (const m of items) list.append(row(m, isNote));
  };
  // decision 567: in a roleplay only when they are used there (Settings › Memory)
  section('About you (all personas)', facts.filter((m) => (m.scope || GLOBAL) === GLOBAL));
  section(rp ? `Learned in this roleplay` : `${persona.name} learned`, facts.filter((m) => m.scope === persona.id));
  section(rp ? 'Notes on this roleplay' : 'Notes from other chats', notes, true);
  // add one by hand: for everyone, or only for this persona (in a roleplay: only this roleplay)
  const add = el('div', 'cm-add');
  const input = el('input', 'field');
  input.placeholder = 'Add a memory…';
  input.maxLength = 300;
  const where = el('select', 'field');
  for (const [v, l] of [...(rp && !pref('rpAboutYou') ? [] : [[GLOBAL, 'About you (everyone)']]), [persona.id, rp ? 'Only this roleplay' : `Only ${persona.name}`]]) {
    const o = el('option', null, l);
    o.value = v;
    where.append(o);
  }
  where.value = persona.id;
  if (adding) {
    input.value = adding.text;
    if ([...where.options].some((o) => o.value === adding.where)) where.value = adding.where;
  }
  const keep = () => (input.value ? halfTyped.set(conv.id, { text: input.value, where: where.value }) : halfTyped.delete(conv.id));
  input.addEventListener('input', keep);
  where.addEventListener('change', keep);
  const go = el('button', 'primary-btn small', 'Add');
  go.onclick = () => {
    const v = input.value.trim();
    if (!v) return;
    const m = newMemory(v, where.value);
    if (rp && where.value !== GLOBAL) m.conv = conv.id;
    state.settings.memories.push(m);
    halfTyped.delete(conv.id);
    refresh();
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), go.click()));
  add.append(input, where, go);
  list.append(add);
  $('#chat-mem-open').onclick = () => openMemory(persona.id);
}
$('#chat-mem-box').addEventListener('toggle', () => $('#chat-mem-box').open && renderChatMemories());

function fillStyleSelect() {
  const sel = $('#chat-style');
  const w = wsMem.get(state.current.id);
  const proj = projectStyles(w?.files, (b) => (looksText(b) ? bytesToText(b) : null));
  sel.innerHTML = '';
  for (const [v, label] of [...BUILTIN_STYLES.map((s) => [s.name, s.label]), ...proj.map((s) => [s.name, `📁 ${s.name}${s.description ? ' – ' + s.description.slice(0, 40) : ''}`])]) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    sel.append(o);
  }
  sel.value = state.current.outputStyle || 'default';
  const rp = isRpConv(state.current);
  sel.hidden = rp;
  $('#chat-style-row').hidden = rp;
}
$('#chat-style').onchange = (e) => {
  state.current.outputStyle = e.target.value === 'default' ? undefined : e.target.value;
  persist();
};

/** 📖 The living lorebook of this chat (decision 290): on/off, what it holds, update now. */
function renderLivingBox() {
  const c = state.current;
  $('#living-on').checked = !!hooks.livingOn?.(c);
  const book = state.settings.lorebooks.find((b) => b.chatId === c.id);
  const list = $('#living-list');
  list.innerHTML = '';
  $('#living-sum').textContent = book?.entries.length ? `· ${book.entries.length} entr${book.entries.length === 1 ? 'y' : 'ies'}` : '';
  if (!book?.entries.length) return void list.append(el('p', 'hint', hooks.livingOn?.(c) ? 'Nothing yet – entries appear as the story introduces people and places.' : 'Off for this chat.'));
  for (const e of book.entries) {
    const d = el('details', 'living-entry');
    d.append(el('summary', null, `${e.name} `), el('div', 'dim', `🔑 ${(e.keys || []).join(', ')}`), el('div', 'hint', e.content));
    d.querySelector('summary').append(el('span', 'dim', e.updatedAt ? 'updated' : 'added'));
    list.append(d);
  }
  list.append(el('p', 'hint', `Kept in the lorebook “${book.name}” – edit or delete entries in 📚 Lorebooks.`));
}
hooks.livingLoreChanged = () => $('#chat-sheet').classList.contains('open') && renderLivingBox();
$('#living-on').onchange = (e) => {
  state.current.livingLore = e.target.checked;
  persist();
  renderLivingBox();
};
$('#living-update').onclick = async () => {
  $('#living-update').disabled = true;
  try {
    if (hooks.livingBusy?.(state.current)) return toast('The lorebook is being updated already – try again in a moment');
    const done = await hooks.updateLivingLore?.(state.current); // undefined: it failed, and that was said
    if (done !== undefined) toast(done == null ? 'Nothing to read yet' : done.length ? `📖 Lorebook: ${hooks.livingSummary(done)}` : 'Nothing new for the lorebook');
  } finally {
    $('#living-update').disabled = false;
    renderLivingBox();
  }
};

// ---------- 🎯 story goal (decision 571) ----------
/** Texts the app keeps up to date by itself: never written over while you are in them. */
const OWN_TEXTS = {
  '#goal-text': (c) => c.quest?.goal,
  '#goal-steps-text': (c) => (c.quest?.steps || []).map((s) => s.text).join('\n'),
  '#tracker-text': (c) => c.tracker?.text,
  '#story-text': (c) => c.story?.text,
};
const fillBox = (id) => document.activeElement !== $(id) && ($(id).value = OWN_TEXTS[id](state.current) || '');
// left as it was: what came in meanwhile shows now (what you typed is saved before this, and wins)
for (const id of Object.keys(OWN_TEXTS)) $(id).addEventListener('blur', () => setTimeout(() => $('#chat-sheet').classList.contains('open') && fillBox(id)));
function renderGoalBox() {
  const q = state.current.quest;
  fillBox('#goal-text');
  $('#goal-sum').textContent = q?.steps?.length ? `${q.steps.filter((s) => s.done).length} of ${q.steps.length}` : q?.goal ? 'on' : '';
  fillBox('#goal-steps-text');
  const list = $('#goal-steps');
  list.innerHTML = '';
  for (const s of q?.steps || []) {
    const l = el('label', 'toggle small');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = !!s.done;
    c.onchange = () => {
      if (c.checked) s.done = true;
      else delete s.done;
      persist();
      renderGoalBox();
    };
    l.append(c, el('span', null, s.text));
    list.append(l);
  }
}
hooks.questChanged = () => $('#chat-sheet').classList.contains('open') && renderGoalBox();
function saveGoal() {
  const goal = $('#goal-text').value.trim();
  const steps = stepsFromLines($('#goal-steps-text').value, state.current.quest?.steps);
  state.current.quest = goal || steps.length ? { goal, steps } : undefined; // steps alone are kept, and do nothing until there is a goal
  persist();
  renderGoalBox();
}
for (const id of ['#goal-text', '#goal-steps-text']) $(id).addEventListener('change', saveGoal);
$('#goal-plan').onclick = async () => {
  if (!$('#goal-text').value.trim()) return toast('Write the goal first');
  saveGoal();
  const conv = state.current;
  $('#goal-plan').disabled = true;
  try {
    const goal = conv.quest.goal;
    const before = JSON.stringify(conv.quest.steps);
    const steps = await hooks.planGoal(conv);
    if (conv.quest?.goal !== goal) return toast('No steps written: the goal is another one now', 4000);
    if (JSON.stringify(conv.quest.steps) !== before) return toast('You changed the steps meanwhile: your own steps are kept', 4000);
    if (!steps.length) return toast('No steps came back – try again, or write them yourself');
    conv.quest = { goal, steps };
    persist(conv);
    if (state.current === conv) renderGoalBox();
  } catch (e) {
    toast('Could not plan the steps: ' + e.message, 4000);
  } finally {
    $('#goal-plan').disabled = false;
  }
};

function renderTrackerBox() {
  const c = state.current;
  $('#tracker-on').checked = trackerOn(c);
  fillBox('#tracker-text');
  $('#tracker-info').textContent = c.tracker ? `Updated ${new Date(c.tracker.at).toLocaleString()}` : trackerOn(c) ? 'Fills in after the next reply.' : 'Off for this chat.';
}
hooks.trackerChanged = () => $('#chat-sheet').classList.contains('open') && renderTrackerBox();
$('#tracker-on').onchange = (e) => {
  state.current.trackerOn = e.target.checked;
  persist();
  renderTrackerBox();
};
$('#tracker-text').addEventListener('change', (e) => {
  const t = e.target.value.trim();
  state.current.tracker = t ? { ...(state.current.tracker || {}), text: t, at: Date.now() } : undefined;
  persist();
});
$('#tracker-update').onclick = async () => {
  $('#tracker-info').textContent = 'Updating…';
  const ok = await updateTracker(state.current, { manual: true });
  renderTrackerBox();
  if (ok) toast('Scene sheet updated');
};

function renderStoryBox() {
  const c = state.current;
  $('#story-auto').checked = storyOn(c);
  fillBox('#story-text');
  const n = c.story?.upto || 0;
  $('#story-info').textContent = c.story
    ? `Covers the first ${n} message${n === 1 ? '' : 's'} · updated ${new Date(c.story.at).toLocaleString()}${c.messages.length > n ? ` · ${c.messages.length - n} newer not included yet` : ''}`
    : storyOn(c) ? `Updates automatically every ${pref('storyEvery')} messages, or when messages slide out of the context window.` : 'Off for this chat.';
}
$('#story-auto').onchange = (e) => {
  state.current.storyAuto = e.target.checked;
  persist();
  renderStoryBox();
};
$('#story-text').addEventListener('change', (e) => {
  const t = e.target.value;
  state.current.story = t.trim() ? { ...(state.current.story || { upto: state.current.messages.length, at: Date.now() }), text: t, at: Date.now() } : undefined;
  persist();
  updateContextChip();
});
const storyPart = (conv) => (i, n) => state.current === conv && ($('#story-info').textContent = `Reading the chat: part ${i} of ${n}…`);
$('#story-update').onclick = async () => {
  $('#story-info').textContent = 'Updating…';
  const ok = await updateStory(state.current, { manual: true, onPart: storyPart(state.current) });
  renderStoryBox();
  if (ok) toast('Story memory updated');
};
$('#story-rebuild').onclick = async () => {
  if (!confirm('Rebuild the story memory from the whole chat? Your edits will be replaced.')) return;
  $('#story-info').textContent = 'Rebuilding from the whole chat…';
  await updateStory(state.current, { manual: true, fresh: true, onPart: storyPart(state.current) }); // the old one stays when this fails (decision 650)
  renderStoryBox();
};

function fillUserPersonaSelect(sel, value) {
  sel.innerHTML = '';
  const def = userPersonaById(state.settings.defaultUserPersonaId);
  [['', `Default (${userPersonaLabel(def)})`], ...state.settings.userPersonas.map((u) => [u.id, userPersonaLabel(u)])].forEach(([v, l]) => {
    const o = el('option', null, l);
    o.value = v;
    sel.append(o);
  });
  sel.value = value;
}
$('#chat-me').onchange = (e) => {
  hooks.learnPending?.(state.current); // said as who you were
  state.current.userPersonaId = e.target.value || undefined;
  if (state.current.messages.every((m) => m.greeting)) {
    state.current.messages = [];
    addGreeting(state.current);
    renderMessages();
  } else persist();
  updateContextChip();
};
function saveAuthorsNote() {
  const text = $('#an-text').value;
  const d = Number($('#an-depth').value);
  state.current.authorsNote = text.trim() ? { text, depth: Number.isFinite(d) ? Math.max(0, d) : 4, role: $('#an-role').value } : undefined;
  if (state.current.messages.some((m) => !m.greeting)) persist();
  updateContextChip();
}
['#an-text', '#an-depth', '#an-role'].forEach((id) => $(id).addEventListener('change', saveAuthorsNote));

// ---------- your personas (user side of roleplay) ----------
let meDraft = null;
let meLook = null;
function openMePersonas() {
  const list = $('#me-list');
  list.innerHTML = '';
  for (const u of state.settings.userPersonas) {
    const b = el('button', 'persona-item');
    b.append(el('span', 'slash-cmd big', '👤'));
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', userPersonaLabel(u) + (u.id === state.settings.defaultUserPersonaId ? ' · default' : '')), el('div', 'persona-desc', `${u.label && u.label !== u.name ? `The agent sees “${u.name}” · ` : ''}${u.description || 'No description'}`));
    b.append(t, el('span', 'chev', '›'));
    b.onclick = () => editMe(u);
    list.append(b);
  }
  $('#me-edit').hidden = true;
  $('#me-main').hidden = false;
  formClosed('me');
  openSheet('#chat-sheet', false); // (it lies above this sheet; Settings, below it, stays – decision 303)
  openSheet('#me-sheet', true);
}
function editMe(u) {
  meDraft = u ? { ...u } : { id: 'up_' + uid().slice(0, 8), name: '', description: '' };
  $('#me-label').value = meDraft.label || '';
  $('#me-name').value = meDraft.name;
  $('#me-desc').value = meDraft.description;
  fillLoreSelect($('#me-lorebook'), meDraft.lorebookId);
  meLook = lookEditor($('#me-look-box'), meDraft.look, { describe: () => appearanceFrom($('#me-name').value, $('#me-desc').value), split: (name, parts) => clothesFrom(name || $('#me-name').value, parts) }); // decision 413
  $('#me-default').checked = meDraft.id === state.settings.defaultUserPersonaId;
  $('#me-delete').hidden = !u || state.settings.userPersonas.length <= 1;
  $('#me-main').hidden = true;
  $('#me-edit').hidden = false;
  guardForm($('#me-edit'));
  keepForm($('#me-edit'), `me:${u ? u.id : 'new'}`);
}
$('#me-sheet').addEventListener('sheet-close', () => formClosed('me'));
$('#me-new').onclick = () => editMe(null);
guardBack('#me-back', '#me-edit', openMePersonas);
$('#me-save').onclick = () => {
  const name = $('#me-name').value.trim();
  if (!name) return toast('Give your persona a name the agent sees');
  const label = $('#me-label').value.trim().slice(0, 40);
  const u = { ...meDraft, name: name.slice(0, 40), label: label && label !== name ? label : undefined, description: $('#me-desc').value, lorebookId: $('#me-lorebook').value || undefined, look: meLook?.read() };
  const i = state.settings.userPersonas.findIndex((x) => x.id === u.id);
  if (i >= 0) state.settings.userPersonas[i] = u;
  else state.settings.userPersonas.push(u);
  if ($('#me-default').checked) state.settings.defaultUserPersonaId = u.id;
  formSaved('me', saveSettings(state.settings));
  openMePersonas();
};
$('#me-delete').onclick = async () => {
  if (!(await confirmSheet(`Delete “${userPersonaLabel(meDraft)}”?`, 'Its description and look are gone for good. Chats that use it go back to the default one.'))) return;
  state.settings.userPersonas = state.settings.userPersonas.filter((x) => x.id !== meDraft.id);
  if (state.settings.defaultUserPersonaId === meDraft.id) state.settings.defaultUserPersonaId = state.settings.userPersonas[0].id;
  saveSettings(state.settings);
  formClosed('me', true);
  openMePersonas();
};
$('#open-me').onclick = openMePersonas;
$('#chat-me-manage').onclick = async () => (await leaveChatSheet()) && openMePersonas();

// ---------- character definitions for this chat (like Chub's "Override Character Definitions") ----------
const CC_FIELDS = ['first_mes', 'description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions'];
function renderCardBox() {
  const c = state.current;
  const p = chatPersona();
  const card = !isGroup(c) && p?.cardMode && p.card ? cardFor(p, c) : null;
  $('#chat-card-box').hidden = !card;
  // a character card edits its definitions field by field; the whole combined prompt is the advanced option
  $('#chat-prompt-sum').textContent = card ? 'Advanced: replace the whole prompt' : 'System prompt for this chat';
  $('#chat-prompt-hint').textContent = card ? 'Everything combined as one text. Editing this REPLACES the character definitions above for this chat (examples, notes and so on are no longer built in).' : '';
  if (!card) return;
  $('#chat-card-box').open = !!c.cardOverride;
  for (const k of CC_FIELDS) $('#cc-' + k).value = card[k] || '';
  $('#cc-depth_prompt').value = card.depth_prompt?.prompt || '';
  $('#cc-depth').value = card.depth_prompt?.depth ?? 4;
  guardForm($('#chat-card-box'));
  $('#cc-note').textContent = c.cardOverride ? `Customized in this chat: ${Object.keys(c.cardOverride).map((k) => k.replace(/_/g, ' ')).join(', ')}.` : `Using ${p.name}'s own definitions.`;
}
/** The definitions were saved or reset: the whole prompt made of them, unless you are writing your own. */
const promptOfCard = () => !unsavedForm($('#chat-prompt-box')) && fillChatPrompt();
const norm = (s) => String(s || '').replace(/\r/g, '').trim();
$('#cc-save').onclick = () => {
  const c = state.current;
  const p = chatPersona();
  const base = p.card || {};
  const over = {};
  for (const k of CC_FIELDS) if (norm($('#cc-' + k).value) !== norm(base[k])) over[k] = $('#cc-' + k).value.trim();
  const dp = $('#cc-depth_prompt').value.trim();
  const depth = Math.max(0, Math.min(50, Number($('#cc-depth').value) || 0));
  if (dp !== norm(base.depth_prompt?.prompt) || (dp && depth !== (base.depth_prompt?.depth ?? 4))) over.depth_prompt = { ...(base.depth_prompt || {}), prompt: dp, depth };
  if (Object.keys(over).length) c.cardOverride = over;
  else delete c.cardOverride;
  // the greeting is only a message so far: show the new one
  if (c.messages.length === 1 && c.messages[0].greeting) {
    c.messages = [];
    addGreeting(c);
    renderMessages();
  }
  updateHeader();
  updateContextChip();
  persist();
  renderCardBox();
  promptOfCard();
  toast(c.cardOverride ? 'Saved for this chat' : 'Back to the character’s own definitions');
};
$('#cc-reset').onclick = () => {
  const c = state.current;
  if (!c.cardOverride) return toast('Nothing customized');
  delete c.cardOverride;
  if (c.messages.length === 1 && c.messages[0].greeting) {
    c.messages = [];
    addGreeting(c);
    renderMessages();
  }
  updateHeader();
  updateContextChip();
  persist();
  renderCardBox();
  promptOfCard();
  toast('Reset to the character');
};

$('#chat-prompt-save').onclick = () => {
  const v = $('#chat-prompt').value;
  state.current.systemPrompt = v === chatPersona().prompt ? null : v;
  updateHeader();
  persist();
  fillChatPrompt();
  // the definitions or a memory typed and not saved yet: the sheet stays
  if (sheetUnsaved($('#chat-sheet'))) return toast('Chat prompt saved. Something else you changed here is not saved yet.', 4000);
  openSheet('#chat-sheet', false);
  toast('Chat prompt saved');
};
$('#chat-prompt-reset').onclick = () => {
  state.current.systemPrompt = null;
  fillChatPrompt();
  updateHeader();
  persist();
  toast('Reset to persona prompt');
};
$('#chat-make-group').onclick = async () => {
  if (!(await leaveChatSheet())) return;
  if (isGroup() && $('#group-sheet').classList.contains('open')) return; // came from the group editor: back to it, as it was
  openGroupEditor(isGroup() ? undefined : [chatPersona().id]);
};
// over the group editor, which stays as it is: members or a scenario changed there are not lost (decision 304)
$('#ge-chat').onclick = () => openChatSheet({ settings: true });
$('#chat-manage').onclick = async () => (await leaveChatSheet()) && openPersonaManager();

// Group editor
let groupDraft = null;
$('#ge-search').addEventListener('input', () => renderGroupMembers());
$('#ge-all').addEventListener('change', () => renderGroupMembers());
function openGroupEditor(preselect) {
  const g = state.current.group;
  groupDraft = g ? { ...g, members: [...g.members] } : { members: preselect || [], mode: 'auto', name: '', scenario: '' };
  if (!g) groupDraft.mainId = (preselect || []).map(personaById).find((p) => p?.cardMode && !p.scenarioCard)?.id;
  $('#ge-search').value = '';
  $('#ge-all').checked = false;
  $('#ge-name').value = groupDraft.name || '';
  $('#ge-scenario').value = groupDraft.scenario || '';
  $('#ge-mode').value = groupDraft.mode || 'all';
  $('#ge-main').onchange = () => (groupDraft.mainId = $('#ge-main').value || null);
  $('#ge-scene').onchange = () => {
    groupDraft.sceneId = $('#ge-scene').value || null;
    if (groupDraft.mainId === groupDraft.sceneId) groupDraft.mainId = null;
    renderGroupMembers();
  };
  $('#ge-remove').hidden = !g;
  $('#ge-chat').hidden = !g; // a group that exists has its own context, samplers, author's note, lore… (decision 304)
  $('#ge-memory').checked = !state.current.noMemory;
  renderGroupMembers();
  openSheet('#chat-sheet', false);
  openSheet('#group-sheet', true);
}
function renderGroupMembers() {
  const list = $('#ge-members');
  list.innerHTML = '';
  // only this side of the app (assistants in Chats, characters in Roleplay); members you already
  // picked always stay visible; a checkbox shows the other side too
  const rp = convIsRp(state.current) || (appMode === 'rp' && !state.current.group);
  const q = $('#ge-search').value.trim().toLowerCase();
  const me = userName();
  const all = $('#ge-all').checked;
  $('#ge-all-label').textContent = rp ? 'Show assistants too' : 'Show roleplay characters too';
  const shown = personas().filter((p) => groupDraft.members.includes(p.id) || ((all || rpPersonaFlag(p) === rp) && (!q || personaText(p, me).includes(q))));
  for (const p of shown) {
    const on = groupDraft.members.includes(p.id);
    const b = el('button', 'persona-item' + (on ? ' active' : ''));
    b.append(avatarEl(p.avatar, 36));
    const t = el('div', 'persona-text');
    const mdl = p.model && state.models.find((x) => x.id === p.model);
    t.append(el('div', 'persona-title', p.name), el('div', 'persona-desc', (mdl ? `${mdl.name} · ` : '') + lineOf(p)));
    b.append(t, el('span', 'check', on ? '✓' : ''));
    b.onclick = () => {
      groupDraft.members = on ? groupDraft.members.filter((x) => x !== p.id) : [...groupDraft.members, p.id];
      renderGroupMembers();
    };
    list.append(b);
  }
  if (!shown.length) list.append(el('p', 'hint pad', 'No matches.'));
  $('#ge-count').textContent = `${groupDraft.members.length} selected – order of selection = order of replies${hooks.groupAgent?.({ ...state.current, group: groupDraft }) ? `. ${hooks.phoneAgentName(state.current)} writes all of them in this chat, one turn each; a model of their own is not used` : ''}`;
  // roleplay groups: a scenario card (narrates the world) and/or a main character (their card sets the scene)
  const cardMembers = groupDraft.members.map(personaById).filter((p) => p?.cardMode);
  $('#ge-scene-row').hidden = !cardMembers.length;
  const sc = $('#ge-scene');
  sc.innerHTML = '';
  sc.append(new Option('None', ''));
  cardMembers.forEach((p) => sc.append(new Option(p.name, p.id)));
  if (groupDraft.sceneId && !groupDraft.members.includes(groupDraft.sceneId)) groupDraft.sceneId = undefined;
  if (groupDraft.sceneId === undefined) groupDraft.sceneId = cardMembers.find((p) => p.scenarioCard)?.id || null; // cards marked as scenario cards are picked automatically
  sc.value = groupDraft.sceneId || '';
  const rpMembers = groupDraft.members.map(personaById).filter((p) => p && rpPersonaFlag(p) && p.id !== groupDraft.sceneId);
  $('#ge-main-row').hidden = !rpMembers.length;
  const sel = $('#ge-main');
  sel.innerHTML = '';
  sel.append(new Option('None – every character is equal', ''));
  rpMembers.forEach((p) => sel.append(new Option(p.name + (p.cardMode ? '' : ' (no card)'), p.id)));
  if (groupDraft.mainId && !rpMembers.some((p) => p.id === groupDraft.mainId)) groupDraft.mainId = undefined;
  if (groupDraft.mainId === undefined) groupDraft.mainId = groupDraft.sceneId ? null : rpMembers.find((p) => p.cardMode && !p.scenarioCard)?.id || null;
  sel.value = groupDraft.mainId || '';
}
$('#ge-save').onclick = () => {
  if (groupDraft.members.length < 2) return toast('Pick at least 2 personas');
  const agent = hooks.phoneAgentOf?.(state.current);
  if (agent) return toast(`${agent.name} cannot write a group chat – pick another model for this chat first`, 5000);
  groupDraft.name = $('#ge-name').value.trim().slice(0, 60);
  groupDraft.scenario = $('#ge-scenario').value;
  groupDraft.mode = $('#ge-mode').value;
  groupDraft.mainId = $('#ge-main-row').hidden ? undefined : $('#ge-main').value || null;
  groupDraft.sceneId = $('#ge-scene-row').hidden ? undefined : $('#ge-scene').value || null;
  if (!state.current.group) hooks.learnPending?.(state.current);
  state.current.group = groupDraft;
  // a group with a scenario card / main character opens with its first message
  if (state.current.messages.every((m) => m.greeting)) {
    state.current.messages = [];
    addGreeting(state.current);
  }
  state.current.noMemory = !$('#ge-memory').checked;
  state.current.personaId = groupDraft.members[0];
  state.current.systemPrompt = null;
  openSheet('#group-sheet', false);
  updateHeader();
  if (state.current.messages.length) persist();
  renderMessages();
  toast('Group ready – say hi to everyone');
};
$('#ge-remove').onclick = () => {
  hooks.learnPending?.(state.current);
  delete state.current.group;
  openSheet('#group-sheet', false);
  updateHeader();
  if (state.current.messages.length) persist();
  renderMessages();
};

// Persona manager
// Persona manager: New / Import at the top, one side at a time (Assistants | Roleplay), searchable
let personaTab = 'chat';
function openPersonaManager(tab) {
  if (!$('#personas-sheet').classList.contains('open')) {
    personaTab = tab || (appMode === 'rp' ? 'rp' : 'chat');
    $('#persona-search').value = '';
  } else if (tab) personaTab = tab;
  renderPersonaManager();
  openDrawer(false);
  openSheet('#personas-sheet', true);
}
function renderPersonaManager() {
  const list = $('#persona-list');
  list.innerHTML = '';
  const q = $('#persona-search').value.trim().toLowerCase();
  const me = userName();
  document.querySelectorAll('#persona-tabs [data-ptab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.ptab === personaTab);
    b.querySelector('.mode-count').textContent = personas().filter((p) => (rpPersonaFlag(p) ? 'rp' : 'chat') === b.dataset.ptab).length;
  });
  $('#persona-new').textContent = '+ New';
  $('#chub-row').hidden = personaTab !== 'rp';
  $('#chub-browse').hidden = $('#botbooru-browse').hidden = $('#chararc-browse').hidden = personaTab !== 'rp' || !canBrowseChub();
  $('#persona-new').title = personaTab === 'rp' ? 'New roleplay character' : 'New assistant';
  const shown = personas().filter((p) => (rpPersonaFlag(p) ? 'rp' : 'chat') === personaTab && (!q || personaText(p, me).includes(q)));
  if (!shown.length) list.append(el('p', 'hint pad', q ? 'No matches.' : personaTab === 'rp' ? 'No characters yet – import a card or create one.' : 'No assistants yet.'));
  const twice = personaTab === 'rp' && !q ? copies(personas(), lorebookById) : [];
  if (twice.length) {
    // decision 746: only a quiet line, and only while there are any
    const b = el('button', 'link-btn copies-row', `${twice.length === 1 ? `${twice[0][0].p.name} is` : `${twice.length} characters are`} here more than once – look at the copies`);
    b.id = 'copies-open';
    b.onclick = openCopies;
    list.append(b);
  }
  for (const p of shown) {
    const b = el('button', 'persona-item');
    b.append(avatarEl(p.avatar, 40));
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', p.name + (p.id === defaultChatPersona().id || p.id === defaultRpPersona().id ? ' · default' : '')), el('div', 'persona-desc', lineOf(p)));
    b.append(t, el('span', 'chev', '›'));
    b.onclick = () => openPersonaEditor(p.id);
    list.append(b);
  }
}
document.querySelectorAll('#persona-tabs [data-ptab]').forEach((b) => (b.onclick = () => ((personaTab = b.dataset.ptab), renderPersonaManager())));
$('#persona-search').addEventListener('input', () => renderPersonaManager());
$('#open-personas').onclick = () => openPersonaManager();
$('#settings-personas').onclick = () => openPersonaManager();
$('#persona-new').onclick = () => openPersonaEditor(null, { rp: personaTab === 'rp' });
$('#persona-restore').onclick = () => {
  const n = restoreBuiltins(state.settings);
  saveSettings(state.settings);
  toast(n ? `Restored ${n} persona${n > 1 ? 's' : ''}` : 'All built-in personas are already there');
  openPersonaManager();
};

// Persona editor / system prompt creator
let draft = null;
let opened = null; // the stored one when its editor opened, and what the editor made of it then: { was, shown }
let pendingArt; // undefined = unchanged, null = remove, string = new art

// ---------- per-persona voice (read aloud) ----------
function voiceLabel(v) {
  return `${v.label || v.name.replace(/[-_#]+/g, ' ').trim()}${v.lang ? ` · ${v.lang}` : ''}${v.network ? ' · online' : ''}`;
}
let voiceTurn = 0; // a list for another engine, or another persona, that comes late is dropped
let voicesIn = false; // the list is there: what the select shows is what is meant
let engineBy = false; // the engine was changed by hand
async function fillVoices(engine, selected) {
  const mine = ++voiceTurn;
  voicesIn = false;
  const sel = $('#pe-voice');
  const status = $('#pe-voice-status');
  sel.innerHTML = '';
  sel.append(new Option('Default voice', ''));
  status.textContent = 'Loading voices…';
  try {
    const r = await listVoices(engine || null);
    if (mine !== voiceTurn) return;
    const eng = $('#pe-voice-engine');
    if (!eng.options.length) {
      eng.append(new Option(`Phone default${r.defaultEngine ? ` (${(r.engines.find((e) => e.name === r.defaultEngine) || {}).label || r.defaultEngine})` : ''}`, ''));
      for (const e of r.engines) if (e.name !== 'browser') eng.append(new Option(e.label || e.name, e.name));
      if (engine && ![...eng.options].some((o) => o.value === engine)) eng.append(new Option(`${engine} (not on this phone)`, engine));
      eng.value = engine || '';
    }
    const vs = [...r.voices].sort((a, b) => !!b.own - !!a.own || (a.network - b.network) || a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
    for (const v of vs) sel.append(new Option(voiceLabel(v), v.name));
    // deleted, or the list could not be asked for: saving something else must not take it away
    if (selected && !vs.some((v) => v.name === selected)) sel.append(new Option(`${draft?.voice?.label || selected} (not found)`, selected));
    sel.value = selected || '';
    voicesIn = true;
    status.textContent = r.error || (vs.length ? `${vs.length} voices` : 'This engine reports no separate voices – it uses its default.');
  } catch (e) {
    if (mine !== voiceTurn) return;
    status.textContent = e.message || 'Could not load voices';
  }
  updateVoiceSummary();
}
function updateVoiceSummary() {
  const v = $('#pe-voice').value;
  $('#pe-voice-sum').textContent = v ? `– ${$('#pe-voice').selectedOptions[0]?.textContent || v}` : '';
}
function initVoicePicker() {
  const box = $('#pe-voice-box');
  box.hidden = !canSpeak();
  voiceTurn++;
  voicesIn = engineBy = false;
  initNarrator();
  if (box.hidden) return;
  $('#pe-voice-engine').innerHTML = '';
  $('#pe-voice').innerHTML = '';
  const v = draft.voice || {};
  box.open = false;
  $('#pe-voice-sum').textContent = v.name ? `– ${v.label || v.name}` : '';
  // voices load when the section is opened (asking the engines takes a moment)
  box.ontoggle = () => box.open && !voicesIn && (engineBy ? fillVoices($('#pe-voice-engine').value, '') : fillVoices(v.engine, v.name));
}
// decision 613: who reads the narration of this character's replies
let narratorPick = null;
function initNarrator() {
  const box = $('#pe-narrator');
  narratorPick = voicePick({ title: 'Narrator', value: draft.narrator, none: 'the one in Settings › Voice', sample: 'The door creaked open, and a cold wind blew through the hall.' });
  const hint = el('p', 'hint', 'Reads what is not in quotes. The other people of this card get their voices under 🎨 Look in pictures › 👥 Cast.');
  box.replaceChildren(narratorPick.box, hint);
  if (!pref('ttsDialogue')) return;
  // the narrator would never be heard: said here, with the way out one tap away
  const off = el('p', 'hint pe-narr-off', 'Only the dialogue is read aloud now, so no narrator is heard. ');
  const b = el('button', 'ghost-btn small', 'Read the narration too');
  b.type = 'button';
  b.onclick = () => {
    setPref('ttsDialogue', false);
    $('#pref-tts-dialogue').checked = false; // Settings may be open under this, and saves what it shows
    off.replaceChildren('✓ The narration is read too, in every roleplay (Settings › Voice).');
  };
  off.append(b);
  box.append(off);
}
function readVoicePicker() {
  const engine = $('#pe-voice-engine').value;
  if (!voicesIn) return engineBy ? (engine ? { engine } : undefined) : draft.voice; // never opened, or still loading: unchanged
  const name = $('#pe-voice').value;
  return name || engine ? { name: name || undefined, engine: engine || undefined, ...(name && (engine === 'elevenlabs' || engine === 'neutts') ? { label: $('#pe-voice').selectedOptions[0]?.textContent.replace(/ \(not found\)$/, '') } : {}) } : undefined;
}
$('#pe-voice-engine').addEventListener('change', () => {
  engineBy = true;
  fillVoices($('#pe-voice-engine').value, '');
});
$('#pe-voice').addEventListener('change', updateVoiceSummary);
$('#pe-voice-test').onclick = () => {
  const name = $('#pe-name').value.trim() || 'this persona';
  speak(`Hi, I'm ${name}. This is how I sound.`, { voice: $('#pe-voice').value || null, engine: $('#pe-voice-engine').value || null, rate: Number(pref('ttsRate')) || 1 }).catch((e) => toast(e.message));
};
/** A chat assistant waits for you to write first – the greeting field only matters for roleplay characters. */
function updateGreetingBox() {
  $('#pe-stage-row').hidden = !($('#pe-rp').checked || draft?.cardMode); // decision 576
  $('#pe-narrator').hidden = $('#pe-stage-row').hidden; // decision 613
  $('#pe-routine-box').hidden = $('#pe-stage-row').hidden; // only sent in a roleplay (decision 619)
  $('#pe-greeting-box').hidden = !($('#pe-rp').checked || draft?.cardMode || $('#pe-greeting').value.trim());
}
$('#pe-rp').addEventListener('change', updateGreetingBox);

// ---------- a persona's toolset (which tool groups its chats get, and single tools on top) ----------
let toolsetOn = new Set();
let pickOn = new Set(); // single tools given although their group is off
let pickOff = new Set(); // single tools taken away although their group is on
let toolMap = null; // { groups: [[key, label, names]], groupOf: { name: [keys] } } – read from the tool list once per editor
const openGroups = new Set();
const TOOL_BASE = { web: false, python: false, files: false, shell: false, browser: false, preview: false, delegate: false, claudecode: false, antigravity: false, codex: false, creator: false, phone: false, pc: false, intents: false, device: false, phonectl: false, private: false, skills: false, autonomy: false, advisor: false, modAuthor: false, planMode: false, agents: [], models: [] };
/** Which tools each group brings (the ones every chat has are "base"): from the app's own tool list. */
function readToolMap() {
  const names = (en) => {
    try {
      return toolDefs(en).map((d) => d.function.name);
    } catch {
      return [];
    }
  };
  const base = names(TOOL_BASE);
  const baseSet = new Set(base);
  const mine = enabledToolsAll(state.current);
  const groupOf = Object.fromEntries(base.map((n) => [n, ['base']]));
  const groups = [['base', '⚙ In every chat', base]];
  for (const [k, label] of TOOL_GROUPS) {
    const v = mine[k] && mine[k] !== true ? mine[k] : k === 'skills' ? state.settings.agentSkills || [] : true;
    const list = k === 'mcp' || k === 'mods' ? [] : names({ ...TOOL_BASE, [k]: v }).filter((n) => !baseSet.has(n));
    for (const n of list) (groupOf[n] ||= []).push(k);
    groups.push([k, label, list]);
  }
  return { groups, groupOf };
}
// ---------- tool kits (decision 453): named sets of tools in Settings, ticked here instead of picking tools by hand ----------
let kitsOn = new Set(); // the persona's kits (ids) while the editor is open
const kitList = () => state.settings.toolKits || [];
/** What the list below shows: the kits' tools (read-only) when a kit is ticked, else the persona's own. */
function toolView() {
  if (!kitsOn.size) return { groups: toolsetOn, on: pickOn, off: pickOff, kits: false };
  const t = personaToolset({ toolKits: [...kitsOn] }, kitList());
  return { groups: new Set(TOOL_GROUPS.map(([k]) => k).filter((k) => t.toolset?.[k] !== false)), on: new Set(t.toolPicks?.on || []), off: new Set(t.toolPicks?.off || []), kits: true };
}
function paintKits() {
  const box = $('#pe-kits');
  box.innerHTML = '';
  for (const k of kitList()) {
    const l = el('label', 'toggle small kit-chip');
    const c = el('input');
    c.type = 'checkbox';
    c.dataset.kit = k.id;
    c.checked = kitsOn.has(k.id);
    c.onchange = () => {
      if (c.checked) kitsOn.add(k.id);
      else kitsOn.delete(k.id);
      paintToolset();
    };
    l.append(c, el('span', null, k.name));
    box.append(l);
  }
  const save = el('button', 'ghost-btn small', '＋ Save these tools as a kit');
  save.type = 'button';
  save.id = 'pe-kit-save';
  save.onclick = () => saveKit();
  box.append(save);
  if (kitList().length) {
    const more = el('button', 'ghost-btn small', '⚙ Kits…');
    more.type = 'button';
    more.id = 'pe-kit-more';
    more.onclick = () => manageKits();
    box.append(more);
  }
  const names = kitList().filter((k) => kitsOn.has(k.id)).map((k) => k.name);
  const note = $('#pe-kits-note');
  note.hidden = !names.length;
  note.textContent = names.length ? `From ${names.join(' + ')}: untick the kits to pick tools by hand (what you picked before comes back).` : '';
  $('#pe-toolset-presets').hidden = !!names.length;
}
let kitEditing = ''; // the name of a kit whose tools were loaded below to be changed
async function saveKit() {
  toolMap ||= readToolMap();
  const v = toolView();
  const picks = picksFrom(v.on, v.off, toolMap.groupOf, new Set([...v.groups, 'base']));
  const name = (await askText('Name this tool kit', kitEditing, { hint: `${v.groups.size} of ${TOOL_GROUPS.length} groups${picks?.on?.length ? `, +${picks.on.length} single` : ''}${picks?.off?.length ? `, −${picks.off.length} single` : ''}. Any persona can be given it.`, placeholder: 'coder, drawing…', ok: 'Save kit', max: 40 }))?.trim();
  if (!name) return;
  const kits = (state.settings.toolKits ||= []);
  const same = kits.find((k) => k.name.toLowerCase() === name.toLowerCase());
  if (same && !(await confirmSheet(`Replace the kit “${same.name}”?`, 'Every persona that has it gets these tools.', 'Replace', 'Cancel'))) return;
  if (!same && kits.length >= KITS_MAX) return toast(`At most ${KITS_MAX} tool kits`);
  const kit = cleanKit({ id: same?.id, name, groups: [...v.groups], on: picks?.on, off: picks?.off });
  if (same) Object.assign(same, kit);
  else kits.push(kit);
  saveSettings(state.settings);
  kitEditing = '';
  kitsOn = new Set([kit.id]); // this persona gets the kit it was made from
  paintToolset();
  toast(same ? `🧰 “${kit.name}” updated – for every persona that has it` : `🧰 Kit “${kit.name}” saved and given to this persona`);
}
async function manageKits() {
  const id = await chooseOne('Tool kits', kitList().map((k) => ({ label: `🧰 ${k.name}`, value: k.id, sub: kitSummary(k) })));
  const kit = kitList().find((k) => k.id === id);
  if (!kit) return;
  const what = await chooseOne(kit.name, [
    { label: '✏️ Change its tools (load them below)', value: 'load' },
    { label: 'Rename', value: 'rename' },
    { label: 'Delete', value: 'delete', danger: true },
  ]);
  if (what === 'load') {
    kitsOn.clear();
    toolsetOn = new Set(kit.groups);
    pickOn = new Set(kit.on);
    pickOff = new Set(kit.off);
    kitEditing = kit.name;
    paintToolset();
    toast(`Change the tools, then “Save these tools as a kit” as “${kit.name}”`, 4000);
  } else if (what === 'rename') {
    const name = (await askText('Rename the kit', kit.name, { ok: 'Rename', max: 40 }))?.trim();
    if (!name || name === kit.name) return;
    if (kitList().some((k) => k !== kit && k.name.toLowerCase() === name.toLowerCase())) return toast('Another kit has that name');
    kit.name = name;
    saveSettings(state.settings);
    paintKits();
  } else if (what === 'delete') {
    const users = personas().filter((p) => p.toolKits?.includes(kit.id)).map((p) => p.name);
    if (!(await confirmSheet(`Delete the kit “${kit.name}”?`, users.length ? `${users.join(', ')} ${users.length === 1 ? 'has' : 'have'} it: they go back to the tools picked for them by hand.` : 'No persona has it.'))) return;
    state.settings.toolKits = kitList().filter((k) => k !== kit);
    saveSettings(state.settings);
    kitsOn.delete(kit.id);
    paintToolset();
  }
}
const kitSummary = (k) => {
  const g = TOOL_GROUPS.filter(([x]) => k.groups.includes(x)).map(([, l]) => l.split(' ')[0]);
  return `${g.join(' ') || 'no groups'}${k.on.length ? ` +${k.on.length}` : ''}${k.off.length ? ` −${k.off.length}` : ''}`;
};

const groupOnFor = (n, v = toolView()) => (toolMap.groupOf[n] || []).some((g) => g === 'base' || v.groups.has(g));
const toolOn = (n, v = toolView()) => (groupOnFor(n, v) ? !v.off.has(n) : v.on.has(n));
function paintToolset() {
  toolMap ||= readToolMap();
  paintKits();
  const v = toolView();
  const box = $('#pe-toolset');
  box.innerHTML = '';
  box.classList.toggle('from-kits', v.kits);
  for (const [k, label, list] of toolMap.groups) {
    const row = el('div', 'toolset-group');
    if (k !== 'base') {
      const l = el('label', 'toggle small');
      const c = el('input');
      c.type = 'checkbox';
      c.disabled = v.kits;
      c.checked = v.groups.has(k);
      c.onchange = () => {
        if (c.checked) toolsetOn.add(k);
        else toolsetOn.delete(k);
        paintToolset();
      };
      l.append(c, el('span', null, label));
      row.append(l);
    }
    if (list.length) {
      const d = el('details', 'toolset-tools');
      d.dataset.group = k;
      d.open = openGroups.has(k);
      d.ontoggle = () => (d.open ? openGroups.add(k) : openGroups.delete(k));
      const on = list.filter((n) => toolOn(n, v)).length;
      d.append(el('summary', null, `${k === 'base' ? label + ' – ' : ''}${on} of ${list.length} tool${list.length === 1 ? '' : 's'}${on && k !== 'base' && !v.groups.has(k) ? ' (given one by one)' : ''}`));
      for (const n of list) {
        const l = el('label', 'toggle small tool-pick');
        const c = el('input');
        c.type = 'checkbox';
        c.dataset.tool = n;
        c.disabled = v.kits;
        c.checked = toolOn(n, v);
        c.onchange = () => {
          if (groupOnFor(n)) c.checked ? pickOff.delete(n) : pickOff.add(n);
          else c.checked ? pickOn.add(n) : pickOn.delete(n);
          paintToolset();
        };
        const t = el('span');
        t.append(el('code', null, n));
        const what = TOOL_LABELS[n]?.[1];
        if (what) t.append(el('span', 'dim', ' ' + what));
        l.append(c, t);
        d.append(l);
      }
      row.append(d);
    }
    box.append(row);
  }
  sumToolset();
}
function sumToolset() {
  const kits = kitList().filter((k) => kitsOn.has(k.id));
  const n = toolsetOn.size;
  const v = $('#pe-tools-on').value;
  if (kits.length) return ($('#pe-tools-sum').textContent = `(${v === 'off' ? 'off · ' : v === 'on' ? 'on · ' : ''}🧰 ${kits.map((k) => k.name).join(' + ')})`);
  const picks = toolMap ? picksFrom(pickOn, pickOff, toolMap.groupOf, new Set([...toolsetOn, 'base'])) : null;
  const single = [picks?.on?.length && `+${picks.on.length}`, picks?.off?.length && `−${picks.off.length}`].filter(Boolean).join(' ');
  $('#pe-tools-sum').textContent = `(${v === 'off' ? 'off · ' : v === 'on' ? 'on · ' : ''}${n === TOOL_GROUPS.length ? 'all tools' : n ? `${n} of ${TOOL_GROUPS.length} groups` : 'no tools'}${single ? ` · ${single} single` : ''})`;
}
function fillToolset(p) {
  toolMap = null;
  openGroups.clear();
  toolsetOn = new Set(TOOL_GROUPS.map(([k]) => k).filter((k) => p.toolset?.[k] !== false));
  pickOn = new Set(p.toolPicks?.on || []);
  pickOff = new Set(p.toolPicks?.off || []);
  kitsOn = new Set((p.toolKits || []).filter((id) => kitList().some((k) => k.id === id)));
  kitEditing = '';
  $('#pe-tools-on').value = p.tools === true ? 'on' : p.tools === false ? 'off' : '';
  paintToolset();
}
/** The assistant's add_tools / remove_tools (creatortools.js picksArg) over the persona's picks: a list given replaces that list. */
function mergePicks(old, p) {
  const on = p.keepOn ? old?.on || [] : p.on || [];
  const off = p.keepOff ? old?.off || [] : p.off || [];
  return on.length || off.length ? { ...(on.length ? { on } : {}), ...(off.length ? { off } : {}) } : undefined;
}
/** The single tools to store with the persona (only what differs from its groups). */
const toolPicksNow = () => (toolMap ? picksFrom(pickOn, pickOff, toolMap.groupOf, new Set([...toolsetOn, 'base'])) : undefined);
$('#pe-tools-on').onchange = sumToolset;
document.querySelectorAll('#pe-toolset-presets [data-preset]').forEach((b) => {
  b.onclick = () => {
    toolsetOn = new Set(TOOLSET_PRESETS[b.dataset.preset]);
    paintToolset();
  };
});

let peLook = null;
let peRoutine = null;
/** What the helper model of background jobs makes of a character's description (one request, on your tap). */
async function fromDescription(system, name, text, what = 'Description') {
  if (!text.trim()) throw new Error('write a description first');
  const model = learnCandidates(state.models, pref('helperModel'), state.settings.model, { anywhere: true }).find((id) => canCallModel(state.settings, state.models, id));
  if (!model) throw new Error('pick a model you can use first (an API key, your own endpoint or a model on the phone)');
  const local = state.models.find((x) => x.id === model)?.source === 'local';
  let out = '';
  await new Promise((resolve, reject) =>
    streamChat(state.settings, { model, sessionId: 'appearance-' + uid(), temperature: 0.2, kind: 'helper', messages: [{ role: 'system', content: system }, { role: 'user', content: `The character is ${name.trim() || 'unnamed'}. ${what}:\n\n${cardPicText(text).slice(0, local ? 5000 : 16000)}` }] }, { onContent: (t) => (out += t), onReasoning: () => {}, onDone: resolve, onError: reject }),
  );
  if (!withoutThoughts(out).trim()) throw new Error('the model sent nothing back');
  return withoutThoughts(out);
}
/** ✨ The appearance words a description gives (decision 613). → '' when it tells nothing */
const appearanceFrom = async (name, text) => cleanAppearance(await fromDescription(APPEARANCE_SYSTEM, name, text));
/** ✂ Which of the appearance's parts are clothes (decision 753): the model only names them. → { body, clothes } or null */
const clothesFrom = async (name, parts) => splitLook(parts, await fromDescription(CLOTHES_SYSTEM, name, clothesAsk(parts), 'Appearance words'));
function openPersonaEditor(id, opts = {}) {
  const p = id ? personaById(id) : null;
  stopWriters();
  pendingArt = undefined;
  fillWriterModels();
  draft = p
    ? JSON.parse(JSON.stringify(p))
    : { id: null, name: '', description: '', avatar: { emoji: opts.rp ? '🎭' : '🤖', bg: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] }, prompt: '', rp: !!opts.rp };
  $('#pe-rp').checked = rpPersonaFlag(draft);
  $('#pe-rp').disabled = !!draft.cardMode;
  $('#pe-memory').checked = !draft.noMemory;
  fillToolset(draft);
  $('#pe-title').textContent = p ? 'Edit persona' : 'New persona';
  $('#pe-name').value = draft.name;
  $('#pe-desc').value = (draft.cardMode ? ownLine(draft) || cardLine(draft.card || {}) : draft.description) || ''; // (one from before decision 747 held the card's code)
  $('#pe-prompt').value = draft.prompt;
  $('#pe-emoji').value = draft.avatar.image ? '' : draft.avatar.emoji || '';
  $('#pe-temp').value = draft.temperature == null ? '' : String(draft.temperature);
  fillSamplerBox('pes', draft.samplers || {});
  initVoicePicker();
  const mine = draft; // drawing goes on when you open another one meanwhile (decision 763: its portraits were noted in that one)
  peLook = lookEditor($('#pe-look-box'), draft.look, {
    // expression portraits (decision 414): kept on the saved character as soon as they are drawn
    portraitsFor: draft.id,
    // decision 613: from what is in the editor now, saved or not
    describe: () => appearanceFrom($('#pe-name').value, draft.cardMode ? [$('#pc-desc').value, $('#pc-personality').value].join('\n\n') : $('#pe-prompt').value),
    split: (name, parts) => clothesFrom(name || $('#pe-name').value, parts), // decision 753
    // card help (decision 416): a test picture as the avatar (and the full art), kept when the character is saved
    onAvatar: async (url) => {
      const blob = await (await fetch(url)).blob();
      draft.avatar = { ...draft.avatar, image: await imageToAvatar(blob, 256) };
      pendingArt = url;
      renderAvatarEditor();
    },
    onPortraits: (list, expressions) => {
      const saved = personaById(mine.id);
      if (!saved) return;
      // only what changed here: opened again meanwhile, its new editor or the assistant may have drawn others, or changed the expressions
      const had = mine.look?.portraits || [], now = saved.look?.portraits || [];
      const own = draft === mine ? expressions : [...(saved.look?.expressions || []), ...expressions.filter((x) => list.includes(x.name) && !had.includes(x.name) && !saved.look?.expressions?.some((y) => y.name === x.name))];
      saved.look = cleanLook({ ...(saved.look || {}), portraits: [...now.filter((m) => list.includes(m) || !had.includes(m)), ...list.filter((m) => !had.includes(m))], expressions: own });
      mine.look = cleanLook({ ...(mine.look || {}), portraits: list, expressions });
      saveSettings(state.settings);
    },
  }); // decision 413
  peRoutine = routineEditor($('#pe-routine-box'), draft.routine, {
    draft: async () => parseRoutine(await fromDescription(ROUTINE_SYSTEM, $('#pe-name').value, draft.cardMode ? [$('#pc-desc').value, $('#pc-personality').value, $('#pc-scenario').value].join('\n\n') : $('#pe-prompt').value)),
  }); // decision 619
  $('#pe-samplers').open = !!draft.samplers;
  $('#pe-greeting').value = draft.card?.first_mes || '';
  updateGreetingBox();
  fillCtxSelect($('#pe-ctx'), draft.ctxLimit, 'Default (from Settings)', state.models.find((m) => m.id === draft.model) || currentModel());
  $('#pe-history').hidden = !draft.history?.length;
  const cm = !!draft.cardMode;
  $('#pe-card').hidden = !cm;
  $('#pe-prompt-block').hidden = cm;
  $('#pe-to-card').hidden = cm;
  const c = draft.card || {};
  $('#pc-desc').value = c.description || '';
  $('#pe-scenario-card').checked = !!draft.scenarioCard;
  $('#pc-personality').value = c.personality || '';
  $('#pc-scenario').value = c.scenario || '';
  $('#pc-examples').value = c.mes_example || '';
  $('#pc-note').value = c.depth_prompt?.prompt || '';
  $('#pc-note-depth').value = c.depth_prompt?.depth ?? 4;
  $('#pc-note-role').value = c.depth_prompt?.role || 'system';
  $('#pc-system').value = c.system_prompt || '';
  $('#pc-phi').value = c.post_history_instructions || '';
  $('#pc-creator').textContent = [readable(c.creator_notes, { max: 4000, char: c.nickname || c.name || draft.name || '', user: userName(), lines: true }), c.creator && `by ${c.creator}`, c.tags?.length && `tags: ${c.tags.join(', ')}`, c.related_lorebooks?.length && `links ${c.related_lorebooks.length} lorebook(s) on chub.ai${c.chub_path ? ` (${c.chub_path})` : ''} – download it there and import it in 📚 Lorebooks`].filter(Boolean).join('\n');
  $('#pc-creator').hidden = !$('#pc-creator').textContent;
  $('#pe-alt-count').textContent = draft.card?.alternate_greetings?.length ? `+ ${draft.card.alternate_greetings.length} alternate greetings (swipe in chat)` : '';
  fillLoreSelect($('#pe-lorebook'), draft.lorebookId);
  $('#pe-stage').replaceChildren(...(hooks.stageOptions?.() || []).map(([v, l]) => Object.assign(el('option', null, l), { value: v })));
  $('#pe-stage').value = draft.stageId || '';
  if ($('#pe-stage').selectedIndex < 0) $('#pe-stage').value = ''; // deleted since
  loreEditLabel();
  $('#pe-export').hidden = !p;
  $('#pe-to-chat').hidden = !p || !rpPersonaFlag(p);
  $('#pe-pin').hidden = !p || !Capacitor.isNativePlatform();
  const ms = $('#pe-model');
  ms.innerHTML = '';
  // a model that is not in the list right now (its provider did not answer, a phone model removed) stays picked, so
  // saving the persona does not drop it – as the preset's and advisor's selects keep theirs (decision 303)
  // Claude Code's models too (decision 567): only the providers' were offered, so a new Claude model never showed here
  const cc = hooks.ccJobModels?.() || [];
  const agents = hooks.agentChatModels?.() || []; // Antigravity's and Codex's (decision 644)
  const known = draft.model && [...cc, ...agents.flatMap(([, rows]) => rows)].some(([id]) => id === draft.model);
  const whose = agentOfModel(draft.model);
  const gone = draft.model && !known && !state.models.some((m) => m.id === draft.model) ? [[draft.model, `${whose ? `${whose.name} · ${agentModelValue(draft.model) || 'its own pick'}` : draft.model.replace(CC_MODEL, 'Claude Code · ')} (not available now)`]] : [];
  [['', 'Chat’s selected model (default)'], ...state.models.map((m) => [m.id, m.name]), ...gone].forEach(([v, l]) => {
    const o = el('option', null, l);
    o.value = v;
    ms.append(o);
  });
  if (cc.length) {
    const g = document.createElement('optgroup');
    g.label = 'Claude Code (your subscription) – for a group, pick it in the chat';
    for (const [id, name] of cc) g.append(new Option(name, id));
    ms.append(g);
  }
  for (const [title, rows] of agents) {
    const g = document.createElement('optgroup');
    g.label = `${title} – not in groups`;
    for (const [id, name] of rows) g.append(new Option(name, id));
    ms.append(g);
  }
  ms.value = draft.model || '';
  $('#pe-default').checked = !!p && (p.id === state.settings.defaultPersonaId || p.id === state.settings.defaultRpPersonaId);
  $('#pe-delete').hidden = !p || personas().length <= 1;
  $('#pe-reset').hidden = !(p && builtinFor(p.id));
  $('#pe-gen-input').value = '';
  $('#pe-gen-status').textContent = '';
  renderAvatarEditor();
  openSheet('#personas-sheet', false);
  openSheet('#chat-sheet', false);
  openSheet('#persona-editor', true);
  opened = p ? structuredClone({ was: p, shown: readPersonaForm() }) : null;
  const back = keepForm($('#persona-editor'), `pe:${draft.id || (draft.rp ? 'new-rp' : 'new')}${opts.from ? `#chat-${opts.from}` : ''}`);
  if (!cm && back.some((f) => f.startsWith('pc-'))) {
    // it was being made a card: its fields are shown, or Save left them out
    const desc = $('#pc-desc').value;
    $('#pe-to-card').click();
    if (desc) $('#pc-desc').value = desc;
  }
  return back.length > 0;
}
$('#persona-editor').addEventListener('sheet-close', () => formClosed('pe'));

function renderAvatarEditor() {
  const slot = $('#pe-avatar');
  slot.innerHTML = '';
  slot.append(avatarEl(draft.avatar, 72));
  const colors = $('#pe-colors');
  colors.innerHTML = '';
  for (const c of AVATAR_COLORS) {
    const b = el('button', 'swatch' + (!draft.avatar.image && draft.avatar.bg === c ? ' active' : ''));
    b.style.background = c;
    b.setAttribute('aria-label', 'Color ' + c);
    b.onclick = () => {
      draft.avatar = { emoji: draft.avatar.emoji || $('#pe-emoji').value || '🤖', bg: c };
      renderAvatarEditor();
    };
    colors.append(b);
  }
  $('#pe-photo-remove').hidden = !draft.avatar.image;
}
$('#pe-emoji').addEventListener('input', () => {
  const v = [...new Intl.Segmenter().segment($('#pe-emoji').value.trim())].map((x) => x.segment)[0] || '';
  if (!v) return;
  draft.avatar = { emoji: v, bg: draft.avatar.bg || AVATAR_COLORS[0] };
  renderAvatarEditor();
});
$('#pe-photo').onclick = () => $('#pe-photo-input').click();
$('#pe-avatar').onclick = () => $('#pe-photo-input').click();
$('#pe-photo-input').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    draft.avatar = { ...draft.avatar, image: await imageToAvatar(f) };
    pendingArt = await imageToArt(f);
    renderAvatarEditor();
  } catch (err) {
    toast(err.message);
  }
};
$('#pe-photo-remove').onclick = () => {
  delete draft.avatar.image;
  pendingArt = null;
  if (!draft.avatar.emoji) draft.avatar.emoji = '🤖';
  if (!draft.avatar.bg) draft.avatar.bg = AVATAR_COLORS[0];
  renderAvatarEditor();
};

let genStream = null;
/** ✨ Generate and ✨ Edit belong to the persona they were started for (decision 650: they wrote into the next one opened). */
function stopWriters() {
  genStream?.cancel();
  genStream = null;
  $('#pe-generate').textContent = '✨ Generate';
  $('#pe-gen-status').textContent = '';
  aiRun?.handle?.cancel?.();
  aiRun = null;
  aiPrev = null;
  $('#ai-run').disabled = false;
  $('#ai-undo').hidden = true;
  $('#ai-status').textContent = '';
}
$('#pe-generate').onclick = () => {
  if (genStream) {
    genStream.cancel();
    genStream = null;
    $('#pe-generate').textContent = '✨ Generate';
    $('#pe-gen-status').textContent = 'Stopped.';
    return;
  }
  const idea = $('#pe-gen-input').value.trim() || $('#pe-name').value.trim();
  const status = $('#pe-gen-status');
  if (!idea) return (status.textContent = 'Describe the assistant you want first.');
  const model = writerModel(state.settings.model);
  if (!canCallModel(state.settings, state.models, model)) return (status.textContent = 'Pick a model you can use first (an API key, your own endpoint or a model on the phone).'); // decision 391
  const before = $('#pe-prompt').value;
  writePrompt({
    model,
    messages: [
      { role: 'system', content: P('prompt_writer') },
      { role: 'user', content: `Assistant description: ${idea}` + (before.trim() ? `\n\nCurrent draft to improve:\n${before}` : '') },
    ],
    onDone: () => {
      if (!$('#pe-name').value.trim() && $('#pe-gen-input').value.trim()) $('#pe-name').value = $('#pe-gen-input').value.trim().split(/\s+/).slice(0, 3).join(' ').replace(/^./, (c) => c.toUpperCase());
    },
  });
};

// ---------- roleplay character → chat persona ----------
// Rewrites a character card (and, from a roleplay chat, what happened in it) as a system prompt for a
// one-on-one chat persona that *is* the character – like a hand-written "You *are* Vesper…" prompt.

function personaSource(src, conv) {
  const c = src.card || {};
  const userN = conv ? userPersona(conv)?.name || 'User' : userPersonaById(state.settings.defaultUserPersonaId)?.name || 'User';
  const fill = (t) => fillMacros(String(t || ''), src.name, userN).trim();
  const parts = [`CHARACTER NAME: ${src.name}`, `THE USER'S NAME: ${userN}`];
  if (src.cardMode) {
    if (c.description) parts.push(`DESCRIPTION:\n${fill(c.description)}`);
    if (c.personality) parts.push(`PERSONALITY:\n${fill(c.personality)}`);
    if (c.scenario) parts.push(`SCENARIO (the roleplay's setup):\n${fill(c.scenario)}`);
    if (c.mes_example) parts.push(`EXAMPLE DIALOGUE FROM THE CARD:\n${fill(c.mes_example)}`);
    if (c.system_prompt) parts.push(`CARD'S OWN INSTRUCTIONS:\n${fill(c.system_prompt)}`);
    if (c.creator_notes) parts.push(`CREATOR NOTES:\n${fill(c.creator_notes).slice(0, 1500)}`);
  } else parts.push(`CHARACTER PROMPT:\n${fill(src.prompt)}`);
  if (conv) {
    const me = userPersona(conv);
    if (me?.description?.trim()) parts.push(`THE USER'S OWN PERSONA IN THE ROLEPLAY:\n${me.description.trim()}`);
    if (conv.story?.text?.trim()) parts.push(`STORY SO FAR (from the roleplay with the user):\n${conv.story.text.trim()}`);
    const recent = conv.messages
      .filter((m) => typeof m.content === 'string' && wordsOf(m).trim() && !m.greeting)
      .slice(-30)
      .map((m) => `${m.role === 'user' ? userN : personaById(m.personaId)?.name || src.name}: ${wordsOf(m)}`)
      .join('\n\n');
    if (recent) parts.push(`RECENT ROLEPLAY MESSAGES (for the voice and what the user is like):\n${recent.slice(-14000)}`);
  }
  return parts.join('\n\n');
}

/** Model that writes persona prompts: your pick in the editor, else the chat's / character's model. */
const writerModel = (fallback) => {
  const v = $('#pe-gen-model').value;
  if (v && state.models.some((x) => x.id === v)) return v;
  return (fallback && state.models.some((x) => x.id === fallback) && fallback) || state.settings.model;
};
function fillWriterModels() {
  const sel = $('#pe-gen-model');
  const keep = sel.value;
  sel.innerHTML = '';
  sel.append(new Option('Same as the chat', ''));
  for (const m of state.models) sel.append(new Option(m.name || m.id, m.id));
  sel.value = state.models.some((x) => x.id === keep) ? keep : state.settings.prefs?.personaWriter && state.models.some((x) => x.id === state.settings.prefs.personaWriter) ? state.settings.prefs.personaWriter : '';
}
$('#pe-gen-model').addEventListener('change', () => {
  state.settings.prefs = { ...state.settings.prefs, personaWriter: $('#pe-gen-model').value };
  saveSettings(state.settings);
});

/** Open the persona editor with a new chat persona made from `src` (its prompt is written by the model). */
async function makeChatPersona(src, conv = null) {
  const model = writerModel(conv?.model || src.model);
  if (!canCallModel(state.settings, state.models, model)) return toast('Pick a model you can use first'); // decision 391
  const back = openPersonaEditor(null, { rp: false, from: src.id });
  draft.avatar = JSON.parse(JSON.stringify(src.avatar || { emoji: '🤖', bg: AVATAR_COLORS[0] }));
  if (src.hasArt) pendingArt = (await art.get(src.id).catch(() => null)) || undefined;
  if (back) return renderAvatarEditor(); // (begun before the app was closed: not written over)
  $('#pe-name').value = src.name;
  $('#pe-desc').value = `Chat persona of ${src.name}`.slice(0, 80);
  $('#pe-gen-input').value = `Chat persona made from the roleplay character ${src.name}${conv ? ' and your roleplay with them' : ''}`;
  renderAvatarEditor();
  writePrompt({
    model,
    messages: [
      { role: 'system', content: P('to_chat_persona') },
      { role: 'user', content: personaSource(src, conv) },
    ],
    doneMsg: `Done – read it over, edit anything, then Save. (It's a new persona; ${src.name} the roleplay character stays as it is.)`,
  });
}

/** Stream a generated system prompt into the editor's prompt box (Stop button, status line). */
function writePrompt({ model, messages, doneMsg = 'Done – edit it as you like.', onDone }) {
  const out = $('#pe-prompt');
  const status = $('#pe-gen-status');
  const before = out.value;
  const name = state.models.find((x) => x.id === model)?.name || model;
  out.value = '';
  status.textContent = `Writing with ${name}…`;
  $('#pe-generate').textContent = '■ Stop';
  let text = '';
  const finish = (msg) => {
    genStream = null;
    $('#pe-generate').textContent = '✨ Generate';
    status.textContent = msg;
  };
  let mine = null;
  const gone = () => mine && mine !== genStream; // stopped, or another persona is open
  mine = genStream = streamJob(
    state.settings,
    state.models,
    // long output: lift any per-endpoint reply cap for this job
    { model, sessionId: 'persona-' + uid(), kind: 'persona', messages, samplers: { max_tokens: 8000 }, temperature: 0.7 },
    {
      onContent(t) {
        if (gone()) return;
        text += t;
        out.value = text.replace(/^```\w*\n?|```\s*$/g, '').trimStart();
        out.scrollTop = out.scrollHeight;
      },
      onReasoning() {
        if (!gone()) status.textContent = `${name} is thinking…`;
      },
      onDone(reason) {
        if (gone()) return;
        if (!text.trim()) out.value = before;
        finish(!text.trim() ? 'No output. Try another model.' : lengthCut(reason) ? '⚠ Cut off (the model hit its length limit) – sections may be missing. Press ✨ Generate to extend it, or try another model.' : cutOff(reason) ? `✗ The connection ended before it was finished. Press ✨ Generate to extend it, or try again.` : doneMsg);
        if (text.trim()) onDone?.();
      },
      onError(e) {
        if (gone()) return;
        if (!text.trim()) out.value = before;
        finish('✗ ' + e.message);
      },
    },
  );
}
$('#pe-to-chat').onclick = () => {
  const src = personaById(draft.id);
  if (!src) return;
  if (genStream) genStream.cancel();
  const conv = state.current && !isGroup() && chatPersona().id === src.id && state.current.messages.some((m) => !m.greeting) ? state.current : null;
  makeChatPersona(src, conv);
};

$('#pe-reset').onclick = () => {
  const b = builtinFor(draft.id);
  if (!b) return;
  $('#pe-prompt').value = b.prompt;
  $('#pe-name').value = b.name;
  $('#pe-desc').value = b.description;
  draft.avatar = { ...b.avatar };
  renderAvatarEditor();
};

$('#pe-to-card').onclick = () => {
  draft.cardMode = true;
  draft.card = { ...(draft.card || {}), description: draft.card?.description ?? $('#pe-prompt').value };
  $('#pc-desc').value = draft.card.description;
  $('#pe-card').hidden = false;
  $('#pe-prompt-block').hidden = true;
  $('#pe-to-card').hidden = true;
};
// ---------- version history of a persona's prompt ----------
const HIST_CARD_FIELDS = ['description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions', 'depth_prompt', 'first_mes'];
const histCard = (c) => (c ? Object.fromEntries(HIST_CARD_FIELDS.filter((k) => c[k] != null).map((k) => [k, c[k]])) : undefined);
/** A persona's versions with the one it has now in front – before another text takes its place (decision 614). */
export function withHistory(old) {
  return [{ at: Date.now(), prompt: old.prompt, card: histCard(old.card) }, ...(old.history || [])].slice(0, 20);
}
/** old: the persona as it was. Its version is kept when the prompt or the character's definitions really changed. */
function keepVersion(p, old) {
  if (old.prompt !== p.prompt || JSON.stringify(histCard(old.card)) !== JSON.stringify(histCard(p.card))) p.history = withHistory(old);
}
function renderHistory() {
  const box = $('#history-list');
  box.innerHTML = '';
  const nowPrompt = draft.cardMode ? cardPrompt({ ...(draft.card || {}), description: $('#pc-desc').value, personality: $('#pc-personality').value, scenario: $('#pc-scenario').value, mes_example: $('#pc-examples').value, name: draft.name, alternate_greetings: draft.card?.alternate_greetings || [] }) : $('#pe-prompt').value;
  for (const h of draft.history || []) {
    const ops = lineDiff(h.prompt, nowPrompt);
    const st = diffStats(ops);
    const item = el('div', 'hist-item');
    const head = el('div', 'hist-head');
    head.append(el('span', null, new Date(h.at).toLocaleString()), el('span', 'dim', st.added || st.removed ? `now: +${st.added} −${st.removed} lines` : 'same as now'));
    const row = el('div', 'row gap-sm');
    const cmp = el('button', 'ghost-btn small', 'Compare with now');
    const res = el('button', 'primary-btn small', 'Restore into the editor');
    const out = el('div');
    cmp.onclick = () => {
      if (out.firstChild) return (out.innerHTML = '');
      const pre = el('pre', 'diff');
      for (const o of collapseDiff(ops)) pre.append(el('div', o.t === '+' ? 'd-add' : o.t === '-' ? 'd-del' : o.t === '…' ? 'd-skip' : '', o.t === '…' ? `… ${o.s} …` : `${o.t === ' ' ? '  ' : o.t + ' '}${o.s}`));
      out.append(pre, el('p', 'hint', '− = in that version only, + = in the editor now'));
    };
    res.onclick = () => {
      if (draft.cardMode && h.card) {
        $('#pc-desc').value = h.card.description || '';
        $('#pc-personality').value = h.card.personality || '';
        $('#pc-scenario').value = h.card.scenario || '';
        $('#pc-examples').value = h.card.mes_example || '';
        $('#pc-system').value = h.card.system_prompt || '';
        $('#pc-phi').value = h.card.post_history_instructions || '';
        $('#pc-note').value = h.card.depth_prompt?.prompt || '';
        $('#pe-greeting').value = h.card.first_mes || '';
      } else if (draft.cardMode) {
        // from before "Use character-card fields": its text goes where that put it (decision 650: nothing happened)
        for (const x of ['personality', 'scenario', 'examples', 'system', 'phi', 'note']) $('#pc-' + x).value = '';
        $('#pc-desc').value = h.prompt;
      } else $('#pe-prompt').value = h.prompt;
      openSheet('#history-sheet', false);
      toast('Restored into the editor – tap Save to keep it');
    };
    row.append(cmp, res);
    item.append(head, row, out);
    box.append(item);
  }
}
$('#pe-history').onclick = () => {
  renderHistory();
  openSheet('#history-sheet', true);
};

/** The persona as the editor's fields say it now. */
function readPersonaForm() {
  const d = { ...draft, ctxLimit: $('#pe-ctx').value === '' ? undefined : Number($('#pe-ctx').value), rp: $('#pe-rp').checked || undefined };
  const name = $('#pe-name').value.trim();
  if (d.cardMode) {
    // card fields → card; the flat prompt is kept for export / non-card use
    const nd = Number($('#pc-note-depth').value);
    d.card = {
      ...(d.card || {}),
      description: $('#pc-desc').value,
      personality: $('#pc-personality').value,
      scenario: $('#pc-scenario').value,
      mes_example: $('#pc-examples').value,
      system_prompt: $('#pc-system').value,
      post_history_instructions: $('#pc-phi').value,
      depth_prompt: $('#pc-note').value.trim() ? { prompt: $('#pc-note').value, depth: Number.isFinite(nd) ? Math.max(0, nd) : 4, role: $('#pc-note-role').value } : null,
      name,
    };
  }
  const temp = $('#pe-temp').value;
  const greeting = $('#pe-greeting').value;
  const card = greeting.trim() || d.card ? { ...(d.card || {}), first_mes: greeting } : undefined;
  return { ...d, name, prompt: $('#pe-prompt').value.trim(), description: $('#pe-desc').value.trim(), temperature: temp === '' ? undefined : Number(temp), model: $('#pe-model').value || undefined, card, lorebookId: $('#pe-lorebook').value || undefined, stageId: $('#pe-stage').value || undefined, samplers: readSamplerBox('pes'), voice: readVoicePicker(), narrator: narratorPick?.read(), look: peLook?.read(), routine: peRoutine?.read(), scenarioCard: (d.cardMode && $('#pe-scenario-card').checked) || undefined, tools: $('#pe-tools-on').value === 'on' ? true : $('#pe-tools-on').value === 'off' ? false : undefined, toolset: toolsetFrom([...toolsetOn]), toolPicks: toolPicksNow(), toolKits: kitsOn.size ? [...kitsOn] : undefined, noMemory: !$('#pe-memory').checked || undefined };
}
$('#pe-save').onclick = () => {
  let p = readPersonaForm();
  if (p.cardMode && !p.card.description.trim()) return toast('Write a description for the character');
  if (!p.name) return toast('Give the persona a name');
  const stored = p.id && personaById(p.id);
  if (stored && opened) p = mergeForm(opened.was, opened.shown, p, stored, ['card', 'look']); // what the assistant changed meanwhile stays (decision 760)
  if (stored && p.cardMode) p.look = cleanLook({ ...(p.look || {}), portraits: stored.look?.portraits }); // its portraits are kept as they are drawn or removed: this form may not know all of them (decision 763)
  if (p.cardMode) $('#pe-prompt').value = p.prompt = cardPrompt(p.card).trim();
  if (!p.prompt) return toast('Write a system prompt (or tap ✨ Generate)');
  p.stageId = hooks.stageTake?.(p.stageId); // (a ready-made one is added now)
  if (!p.id) {
    p.id = newPersonaId();
    state.settings.personas.push(p);
  } else {
    const i = state.settings.personas.findIndex((x) => x.id === p.id);
    const old = state.settings.personas[i];
    hooks.dropCastPics?.(old?.look, p.look, p.id); // decision 527: pictures of cast rows (or of one) taken out
    if (old) keepVersion(p, old);
    if (i >= 0) state.settings.personas[i] = p;
    else {
      // the assistant deleted it while you were writing: put back, without the pictures that went (decision 716)
      delete p.hasArt;
      if (p.look) delete p.look.portraits;
      state.settings.personas.push(p);
    }
  }
  if ($('#pe-default').checked) state.settings[rpPersonaFlag(p) ? 'defaultRpPersonaId' : 'defaultPersonaId'] = p.id;
  if (pendingArt !== undefined) {
    p.hasArt = !!pendingArt || undefined;
    art.put(p.id, pendingArt).then(applyChatArt).catch((e) => toast('Could not save the picture: ' + e.message));
  }
  formSaved('pe', saveSettings(state.settings));
  openSheet('#persona-editor', false);
  toast('Persona saved');
  peRoutine?.warn();
  hooks.syncWakePlan?.(); // when they may write first can have changed with their day
  updateShortcuts();
  if (!state.current.messages.length && !draft.id) state.current.personaId = p.id;
  updateHeader();
  renderMessages();
  renderConvList();
};

/** The pictures of a character beside its main one (decision 613): the moods drawn, the cast's, the ones in its texts. */
function picsOf(p) {
  const c = p.card || {};
  return {
    moods: p.look?.portraits || [],
    cast: [...new Set((p.look?.cast || []).flatMap((r) => r.pics || []))],
    text: cardPicHashes([...TEXT_FIELDS.flatMap((f) => c[f] || []), c.description == null ? p.prompt : ''].join('\n')),
  };
}
const count = (n, one) => n && `${n} ${one}${n === 1 ? '' : 's'}`;
/** Export a character as a card: PNG (picture with the card inside – what Chub and SillyTavern use), .charx or JSON. */
async function exportCharacter(p) {
  if (!p) return;
  const pics = picsOf(p);
  const beside = [count(pics.moods.length, 'expression portrait'), count(pics.cast.length, 'cast picture'), count(pics.text.length, 'picture') && `${count(pics.text.length, 'picture')} in the texts`].filter(Boolean).join(', ');
  const stage = p.stageId ? hooks.stages?.card(p.stageId) : null;
  const left = [pics.moods.length || pics.cast.length ? 'expression portraits and cast pictures stay here' : '', pics.text.length ? 'pictures in the texts become their captions' : ''].filter(Boolean).join(', ');
  const hint = [beside && `Besides the main picture there ${/^1 [^,]*$/.test(beside) ? 'is' : 'are'} ${beside}. Only .charx takes them along; in PNG and JSON the ${left}.`, stage && `The stage “${stage.name}” goes along with every one of them; whoever imports the card is asked before it is added.`].filter(Boolean).join(' ');
  const pick = await chooseOne(`Export ${p.name} as…`, [
    { label: 'PNG', sub: `the picture with the card inside – for Chub, SillyTavern and most apps${beside ? ' (without the other pictures)' : ''}`, value: 'PNG' },
    { label: 'CHARX', sub: beside ? 'the card with all its pictures in one file – for Chronicle, SillyTavern and RisuAI' : 'the card and its picture in one file – for Chronicle, SillyTavern and RisuAI', value: 'CHARX' },
    { label: 'JSON', sub: 'the card as text, without any picture', value: 'JSON' },
  ], hint);
  if (!pick) return;
  const book = p.lorebookId ? lorebookById(p.lorebookId) : null;
  const base = p.name.replace(/[^\w-]+/g, '_') || 'character';
  try {
    const main = async () => (p.hasArt ? await art.get(p.id) : null) || null;
    if (pick === 'JSON') await shareBytes(`${base}.json`, new TextEncoder().encode(JSON.stringify(personaToCard(p, book, { stage }), null, 2)));
    else if (pick === 'CHARX') {
      const all = async (keys, at) => Object.fromEntries((await Promise.all(keys.map(async (k) => [k, await art.get(at(k)).catch(() => null)]))).filter(([, u]) => u));
      const got = { portraits: await all(pics.moods, (m) => portraitKey(p.id, m)), cast: await all(pics.cast, (k) => k), text: await all(pics.text, cardPicKey) };
      await shareBytes(`${base}.charx`, makeCharx(personaToCard(p, book, { stage, keepPics: true }), { icon: (await main()) || p.avatar?.image, look: cleanLook(p.look), ...got }));
    } else await shareBytes(`${base}.png`, await exportCardPng(p, book, await main(), { stage }));
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) toast('Export failed: ' + e.message);
  }
}
hooks.exportCharacter = exportCharacter;
$('#pe-export').onclick = () => exportCharacter(personaById(draft.id));

// ---------- ⟳ re-import a character from where it came from ----------
/** A fingerprint of a card's picture: for a PNG only its pixel data (IDAT), since the card text lives in the same file. */
async function picHash(img) {
  if (!img) return '';
  const b = img instanceof Blob ? new Uint8Array(await img.arrayBuffer()) : new Uint8Array(img);
  let data = b;
  if (b[0] === 0x89 && b[1] === 0x50) {
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const parts = [];
    for (let at = 8; at + 8 <= b.length; ) {
      const len = dv.getUint32(at);
      if (String.fromCharCode(...b.subarray(at + 4, at + 8)) === 'IDAT') parts.push(b.subarray(at + 8, at + 8 + len));
      at += 12 + len;
    }
    if (parts.length) {
      data = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
      let o = 0;
      for (const x of parts) (data.set(x, o), (o += x.length));
    }
  }
  return shortHash(await sha256Hex(data));
}
const checks = new Map(); // persona id → { at, result }
let checksGen = 0; // decision 473: a check that started before the list was cleared does not write its old answer back
/**
 * Download the newest version and compare it with what you have (nothing is changed yet).
 * → { card, image, book, changes: [...], picture: 'same' | 'changed' | 'unknown' | 'none', link }
 */
async function checkReimport(p, { fresh = false } = {}) {
  const c = checks.get(p.id);
  if (!fresh && c && Date.now() - c.at < 10 * 60 * 1000) return c.result;
  const gen = checksGen;
  const link = cardSource(p);
  if (!link) throw new Error('This character has no link to download it from');
  const { bytes, name } = await downloadCardFromLink(link);
  const { card, image } = await readCard(new File([bytes], name, { type: 'image/png' }));
  if (!card?.name) throw new Error('The download was not a character card');
  const result = await compareCard(p, { card, image }, link);
  if (gen === checksGen) checks.set(p.id, { at: Date.now(), result });
  return result;
}
/** What a card would change in a character: a check, for applyReimportCheck. */
async function compareCard(p, { card, image, pics }, link) {
  const raw = card;
  const { chronicle: _c, ...extensions } = card.extensions || {}; // a stage or look in it is only taken when you import the card (decision 613)
  card = { ...card, extensions };
  if (pics) await keepCardPics(card, null, pics); // a .charx: the pictures in its texts
  const book = keepsLore(p, personas()) ? null : cardLorebook(card, 'lb_' + p.id);
  const oldBook = p.lorebookId ? lorebookById(p.lorebookId) : null;
  const key = (e) => ({ keys: e.keys, content: e.content, enabled: e.enabled !== false });
  const changes = cardChanges(p.card, card, oldBook ? cardEntries(oldBook).map(key) : null, book ? book.entries.map(key) : null);
  const h = await picHash(image);
  const picture = !image ? 'none' : !p.sourcePicHash ? 'unknown' : p.sourcePicHash === h ? 'same' : 'changed';
  return { raw, card, image, book, changes, picture, picHash: h, link };
}
/** A card's lorebook for a character that has none now; one it had before is not written over. */
function addBook(b) {
  const was = lorebookById(b.id);
  if (was && bookPrint(was) === bookPrint(b)) return was;
  if (was) b.id += '_' + uid().slice(0, 4);
  state.settings.lorebooks.push(b);
  return b;
}
/** Apply a check: the text and lorebook, and the picture when usePicture. → the list of changes. */
async function applyReimportCheck(p, chk, usePicture) { // chk.item: the download it came in as
  let picture = null;
  if (usePicture && chk.image) {
    const file = new File([chk.image], 'card.png', { type: chk.image.type || 'image/png' });
    picture = { avatar: await imageToAvatar(file, 256), art: await imageToArt(file).catch(() => null) };
  }
  const r = await applyReimport(p, chk.card, chk.book, { lorebookById, personas: personas(), newLorebook: addBook, cardPrompt, picture, raw: chk.raw, item: chk.item, putArt: (id, a) => art.put(id, a) });
  if (!p.sourceUrl && chk.link) p.sourceUrl = chk.link;
  if (chk.picHash && (usePicture || !p.sourcePicHash)) p.sourcePicHash = chk.picHash; // the source's picture as of now
  checks.delete(p.id);
  saveSettings(state.settings);
  return r.changes;
}
/** The whole re-import, asking about the picture only when it differs from the one you got before. */
async function reimportCharacter(p, { force = false } = {}) {
  return updateFrom(p, await checkReimport(p, { fresh: force }), force);
}
/** → the list of changes, or null when you closed the question about the picture. */
async function updateFrom(p, chk, force = false) {
  const site = chk.link ? sourceSite(chk.link) : 'the card';
  let usePicture = false;
  if (chk.picture === 'changed' || chk.picture === 'unknown' || (force && chk.image)) {
    const v = await chooseOne(
      chk.picture === 'changed' ? chk.link ? `${p.name}'s picture changed on ${site}` : `${p.name}'s picture is another one in this card` : `Also take ${p.name}'s picture from ${site}?`,
      [
        { label: 'Keep my picture', value: 'keep' },
        { label: 'Use the picture from ' + site, value: 'new', sub: 'Undo brings back the one you have, but only small' },
      ],
    );
    if (v == null) return null;
    usePicture = v === 'new';
  }
  return applyReimportCheck(p, chk, usePicture);
}
hooks.checkReimport = checkReimport;
globalThis.__ocmClearReimportChecks = () => (checks.clear(), checksGen++); // tests: the source changed
hooks.reimportCharacter = reimportCharacter;
hooks.undoReimport = (p) => {
  const ok = undoReimport(p, lorebookById);
  if (ok) saveSettings(state.settings);
  return ok;
};
hooks.cardSource = cardSource;
// after a re-import: names and pictures may have changed everywhere they are shown
hooks.renderPersonaLists = () => {
  updateHeader();
  if (!state.current.messages.some((m) => !m.greeting)) renderMessages();
  if ($('#personas-sheet')?.classList.contains('open')) renderPersonaManager();
};

// ---------- character card import ----------
$('#persona-import').onclick = () => $('#card-file').click();
let importSaid = ''; // what the last import brought, in words
/** Import one character card as a roleplay character. Returns the persona. read: what readCard gave. url: the page it is from; at, item: when and as what it came in; both: "keep both" was said. */
async function importRead(read, { quiet = false, byAgent = false, url = '', at, item, both } = {}) {
      const { image, pics } = read;
      // decision 613: what another Chronicle put in: the look and the stage – the page is asked about (askStages) and not
      // kept with the card; an agent adds one with save_stage, which shows it to you
      const { chronicle, ...extensions } = read.card.extensions || {};
      const card = { ...read.card, extensions };
      const stage = byAgent ? null : hooks.stages?.fromCard(chronicle?.stage);
      const added = { left: read.left || 0, n: 0, ...(pics ? await keepCardPics(card, chronicle?.look, pics) : { look: cleanLook(chronicle?.look) }) };
      const routine = cleanRoutine(chronicle?.routine); // their day (decision 619)
      const id = newPersonaId();
      let avatar = { emoji: '🎭', bg: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] };
      let hasArt;
      const sourcePicHash = await picHash(image).catch(() => '');
      if (image) {
        const file = new File([image], 'card.png', { type: image.type || 'image/png' });
        avatar = { ...avatar, image: await imageToAvatar(file, 256) };
        try {
          await art.put(id, await imageToArt(file));
          hasArt = true;
        } catch {
          /* keep just the avatar */
        }
      }
      const book = cardLorebook(card, 'lb_' + id);
      if (book) state.settings.lorebooks.push(book);
      state.settings.personas.push({
        id,
        name: card.name,
        avatar,
        description: cardSummary(card),
        prompt: cardPrompt(card),
        card: { ...card, character_book: undefined },
        cardMode: true,
        lorebookId: book?.id,
        hasArt,
        ...(added.look ? { look: added.look } : {}),
        ...(routine ? { routine } : {}),
        ...(sourcePicHash ? { sourcePicHash } : {}),
        ...(url ? { sourceUrl: url } : {}), // for ⟳ Re-import later
        imported: importNote(read.card, card, book, { at, item, both }), // decision 746
      });
      for (const [m, u] of Object.entries(added.moods || {})) await art.put(portraitKey(id, m), u);
      if (stage) stageAsks.push({ id, stage });
      await saveSettings(state.settings);
      const notes = [added.n && count(added.n, 'more picture'), added.left && `(${count(added.left, 'picture')} in the file could not be used)`, book && `a ${book.entries.length}-entry lorebook`, routine && 'a day plan', card.depth_prompt && "a character's note", card.related_lorebooks?.length && `${card.related_lorebooks.length} linked chub lorebook${card.related_lorebooks.length > 1 ? 's' : ''} (import it from 📚 Lorebooks)`].filter(Boolean);
      importSaid = `Imported ${card.name}${notes.length ? ' with ' + notes.join(', ') : ''}`;
      if (!quiet) toast(importSaid, 4500);
      return state.settings.personas.find((p) => p.id === id);
}
/** The pictures of a .charx into the app's store: the card's texts and the look's cast then point at them. → { look, moods, n } */
async function keepCardPics(card, rawLook, { portraits, files }) {
  const kept = {};
  for (const [path, url] of Object.entries(files)) {
    if (!TEXT_FIELDS.some((f) => JSON.stringify(card[f] ?? '').includes(path))) continue;
    const u = await shrinkPic(url, 2048);
    kept[path] = await textPicHash(u);
    await art.put(cardPicKey(kept[path]), u);
  }
  Object.assign(card, pointTexts(card, kept));
  let n = Object.keys(kept).length;
  const cast = [];
  for (const r of Array.isArray(rawLook?.cast) ? rawLook.cast.slice(0, 100) : []) {
    const pics = [];
    for (const path of Array.isArray(r?.pics) ? r.pics.slice(0, MAX_CAST_PICS) : []) if (files[path]) pics.push(await keepCastPic(files[path]));
    cast.push({ ...r, pics });
    n += pics.length;
  }
  const moods = {};
  for (const [m, u] of Object.entries(portraits)) moods[m] = await shrinkPic(u);
  const look = cleanLook({ ...(rawLook || {}), cast, portraits: Object.keys(moods) });
  for (const m of Object.keys(moods)) if (!look?.portraits?.includes(m)) delete moods[m];
  return { look, moods, n: n + Object.keys(moods).length };
}
// decision 613: the stages that came with imported cards, asked about one by one once the import is over (and the
// site's screen is closed). Nothing of them runs, or is kept, before that
const stageAsks = [];
async function askStages() {
  const list = stageAsks.splice(0);
  for (const { id, stage } of list) {
    const p = personaById(id);
    const stageId = p && (await hooks.stages.offer(stage, p.name));
    if (!stageId || !personaById(id)) continue;
    personaById(id).stageId = stageId;
    saveSettings(state.settings);
    hooks.stageSync?.();
  }
}
/** Use a picture (data URL) as a persona's avatar and, for characters, its full card art. */
async function setPersonaPicture(p, dataUrl) {
  if (!p) return;
  const blob = await (await fetch(dataUrl)).blob();
  const file = new File([blob], 'picture.png', { type: blob.type || 'image/png' });
  p.avatar = { ...(p.avatar || { emoji: '🎭', bg: AVATAR_COLORS[0] }), image: await imageToAvatar(file, 256) };
  try {
    await art.put(p.id, await imageToArt(file));
    p.hasArt = true;
  } catch {
    /* keep just the avatar */
  }
  saveSettings(state.settings);
}
/** Kit names (or ids) → ids; an unknown name is an error that lists the kits there are (decision 453). */
function kitIds(names) {
  const ids = names.map((n) => {
    const k = kitList().find((x) => x.id === n || x.name.toLowerCase() === String(n).toLowerCase());
    if (!k) throw new Error(`There is no tool kit "${n}". ${kitList().length ? 'Kits: ' + kitList().map((x) => x.name).join(', ') : 'The user has made no tool kits (persona editor › Tools).'}`);
    return k.id;
  });
  return ids.length ? [...new Set(ids)] : undefined;
}
const setKits = (t, names) => {
  const ids = kitIds(names);
  if (ids) t.toolKits = ids;
  else delete t.toolKits;
};
/**
 * A look the tools set (decision 431): only the fields given change, "" clears one; the expression portraits stay.
 * Decision 527: a cast the tool sends whole keeps each person's pictures (by name), and castPics adds (kept in the
 * store) or takes out (1-based, as read_persona lists them) a person's pictures.
 */
async function setLook(p, look) {
  if (!p) return;
  const { castPics: picOps, castChanges, castIgnored, ...rest } = look || {};
  void castIgnored;
  const before = p.look;
  const next = { ...(p.look || {}), ...rest };
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  if (Array.isArray(rest.cast))
    next.cast = rest.cast.map((r) => {
      const was = (before?.cast || []).find((o) => same(o.name, r.name));
      return { ...r, pics: r.pics || was?.pics, voice: r.voice || was?.voice, outfits: r.outfits || was?.outfits }; // decision 613: the voice you picked for them stays too; 753: outfits it did not speak of
    });
  // decision 529: one person at a time – the others as they are; their pictures go with them when they are taken out
  const changed = applyCastChanges(next.cast, castChanges);
  if (castChanges?.length) next.cast = changed.cast;
  const castPics = [...(picOps || []), ...changed.picOps];
  for (const op of castPics) {
    const row = (next.cast || []).find((r) => same(r.name, op.name));
    if (!row) continue;
    const pics = [...(row.pics || [])];
    for (const n of [...new Set(op.remove || [])].sort((a, b) => b - a)) if (n >= 1 && n <= pics.length) pics.splice(n - 1, 1);
    for (const url of op.add || []) if (pics.length < MAX_CAST_PICS) pics.push(await hooks.keepCastPic(url));
    if (op.main >= 1 && op.main <= pics.length) pics.unshift(...pics.splice(op.main - 1, 1));
    Object.assign(row, { pics });
  }
  p.look = cleanLook(next);
  if (!p.look) delete p.look;
  hooks.dropCastPics?.(before, p.look, p.id);
}
/**
 * Decision 524: what a look can hold, always in read_persona – an empty look showed nothing, and an agent asked for a
 * card's cast said there was no such thing and wrote the other characters into the description.
 */
const LOOK_FIELDS = 'Its look (for pictures drawn on this phone; set with edit_persona / save_character look – null above means none is set yet): appearance (body, hair, face), outfits [{name, words, when?}] (clothes, the first is the default), style, negative, model, loras, seed, shape, size, expressions, and cast – the OTHER characters of a card with more than one, each {name, aliases? (titles and other names the story calls them, e.g. Captain Ashby), appearance, outfits?, loras?, seed?, negative?}, with up to 12 pictures each (poses; add_pictures, remove_pictures, main_picture – pictures: N shows how many); a picture that names one of them is drawn with their own look instead of the card\'s. To change, rename or take out one of them, or their pictures, use look.cast_changes with just that person.';
/** The look as read_persona shows it: in the tools' words. */
const lookForModel = (l) => {
  const c = cleanLook(l);
  if (!c) return null;
  const { words, portraits, cast, ...rest } = c;
  // a cast member's pictures by number (1 = the main one), as remove_pictures / main_picture take them (decision 527)
  return { ...(words ? { appearance: words } : {}), ...rest, ...(cast?.length ? { cast: cast.map(({ words: w, pics, voice: _v, ...r }) => ({ ...r, ...(w ? { appearance: w } : {}), ...(pics?.length ? { pictures: pics.length } : {}) })) } : {}), ...(portraits?.length ? { portraits_drawn: portraits } : {}) };
};
hooks.creator = {
  stages: () => hooks.stages, // decision 576
  list: () => personas().map((p) => ({ id: p.id, name: p.name, kind: p.cardMode ? 'character' : 'persona', builtin: !!p.builtin, description: p.cardMode ? lineOf(p) : p.description || '', lorebook: p.lorebookId ? lorebookById(p.lorebookId)?.name || '' : '' })),
  // kind: 'character' (roleplay cards) or 'persona' (chat personas) – two things can share a name, e.g. a chat persona and the roleplay character made from it
  find: (q, kind) => {
    const pool = personas().filter((x) => (kind === 'character' ? !!x.cardMode : kind === 'persona' ? !x.cardMode : true));
    const r = findPersona(pool, q);
    return r.persona ? { id: r.persona.id, name: r.persona.name, builtin: !!r.persona.builtin, character: !!r.persona.cardMode } : r.candidates.length ? { ambiguous: r.candidates.map((x) => `${x.name} (${x.id}, ${x.cardMode ? 'roleplay character' : 'chat persona'})`) } : null;
  },
  read: (q) => {
    const p = findPersona(personas(), q).persona;
    if (!p) return null;
    return { id: p.id, name: p.name, builtin: !!p.builtin, character: !!p.cardMode, description: p.description || '', prompt: p.cardMode ? '' : p.prompt, card: p.cardMode ? { ...p.card, character_book: undefined } : null,
      // a persona that is not a card keeps its greeting in a small card of its own (decision 265)
      ...(p.cardMode ? {} : { roleplay: !!p.rp, greeting: p.card?.first_mes || '', alternate_greetings: p.card?.alternate_greetings || [] }), lorebook: p.lorebookId ? lorebookById(p.lorebookId) : null, ...(p.stageId ? { stage: hooks.stages?.nameOf(p.stageId) || undefined } : {}), tools: p.tools ?? null, toolset: p.toolset ? TOOL_GROUPS.map(([k]) => k).filter((k) => p.toolset[k] !== false) : 'all', add_tools: p.toolPicks?.on || [], remove_tools: p.toolPicks?.off || [], tool_kits: kitList().filter((k) => p.toolKits?.includes(k.id)).map((k) => ({ name: k.name, groups: k.groups, add_tools: k.on, remove_tools: k.off })), tool_kits_there_are: kitList().map((k) => k.name), ...(kitList().some((k) => p.toolKits?.includes(k.id)) ? { tools_note: 'Its tool kits decide its tools; toolset, add_tools and remove_tools are what it gets when the kits are taken off.' } : {}), look: lookForModel(p.look), look_fields: LOOK_FIELDS };
  },
  /** Its picture: { url (a data URL), kind: 'card art' | 'avatar' } – the full card art, else the avatar picture; null for an
   * emoji avatar (decision 266). */
  picture: async (id) => {
    const p = personas().find((x) => x.id === id);
    if (!p) return null;
    const full = p.hasArt ? await art.get(p.id).catch(() => null) : null;
    if (full) return { url: full, kind: 'card art' };
    return p.avatar?.image ? { url: p.avatar.image, kind: 'avatar' } : null;
  },
  // the phone's image models and LoRAs, for a look the tools set (decision 431)
  imageChoices: () => hooks.imageChoices?.() || null,
  // expression portraits for the tools (decision 443): which moods, from the look as it will be after the change
  portraitPlan: (id, asked, look) => {
    const t = personaById(id);
    if (!t?.cardMode) return { error: 'Expression portraits are for roleplay characters' };
    if (!hooks.canMakeImage?.()) return { error: 'No image model is on this phone – download one in the Image Studio first' };
    const lk = cleanLook({ ...(t.look || {}), ...(look || {}) }) || {};
    if (!lk.words) return { error: 'The character has no appearance yet – give look.appearance too' };
    const names = moodsOf(lk).map((m) => m[0]);
    const want = asked.map((x) => String(x).toLowerCase().trim());
    const bad = want.filter((x) => x !== 'missing' && !names.includes(x));
    if (bad.length) return { error: `No mood ${bad.join(', ')} – it has ${names.join(', ')} (add your own with look.expressions)` };
    const moods = want.includes('missing') ? names.filter((n) => !(lk.portraits || []).includes(n) || want.includes(n)) : names.filter((n) => want.includes(n));
    return { moods };
  },
  drawPortraits: async (id, moods) => {
    let t = personaById(id);
    const drawn = [];
    try {
      // one seed for all of them, so they show the same person (as the editor's button does)
      if (t.look?.seed == null) await setLook(t, { seed: Math.floor(Math.random() * 2147483647) });
      for (const m of moods) {
        await drawPortrait(id, t.look, m);
        t = personaById(id); // (you saved it in its editor meanwhile: that is another object – decision 763)
        if (!t) throw new Error('that character no longer exists');
        drawn.push(m);
        t.look = cleanLook({ ...t.look, portraits: drawnInOrder(t.look, [...(t.look.portraits || []), m]) });
        saveSettings(state.settings);
      }
      return { drawn };
    } catch (e) {
      return { drawn, error: String(e?.message || e) };
    }
  },
  // pictures in a character's texts (decision 430), kept once each by their content
  textPics: async (pics) => {
    for (const p of pics) await art.put(cardPicKey(p.hash), p.url);
  },
  /** What this change would switch on in a persona of the chat that asks (decision 699). [] when it is another persona, or nothing is opened. */
  opens: (convId, id, { toolset, toolPicks, toolKits, gone } = {}) => {
    const conv = chatById(convId);
    const t = conv && [chatPersona(conv), ...groupMembers(conv)].find((x) => x?.id === id);
    if (!t) return [];
    const next = gone ? {} : { ...t };
    if (Array.isArray(toolset)) next.toolset = toolsetFrom(toolset);
    if (toolPicks !== undefined) next.toolPicks = mergePicks(t.toolPicks, toolPicks);
    if (toolKits !== undefined) setKits(next, toolKits);
    return opensTools(t, next, state.settings.toolKits);
  },
  edit: async (id, { persona, card, tools, toolset, toolPicks, toolKits, image, look }) => {
    const t = personas().find((x) => x.id === id);
    if (!t) throw new Error('That persona no longer exists');
    if (look) await setLook(t, look);
    if (image) await setPersonaPicture(t, image); // a picture the user sent (decision 265)
    const old = { ...t }; // in its version history, as when you save it yourself (decision 716: your text was gone)
    if (card) {
      const c = { ...(t.card || {}), ...card, character_book: undefined };
      Object.assign(t, { name: c.name || t.name, description: cardSummary(c), prompt: cardPrompt(c), card: c });
    }
    if (persona) {
      if (!t.builtin && persona.name) t.name = persona.name;
      if (persona.description != null) t.description = persona.description;
      if (persona.prompt != null) t.prompt = persona.prompt;
      if (persona.emoji) t.avatar = { ...(t.avatar || {}), emoji: persona.emoji };
      // its greeting and extra greetings, only when they changed (a persona without any gets no card for nothing)
      const alt = persona.alternate_greetings || [];
      if (persona.greeting != null && (persona.greeting !== (t.card?.first_mes || '') || JSON.stringify(alt) !== JSON.stringify(t.card?.alternate_greetings || [])))
        t.card = { ...(t.card || {}), first_mes: persona.greeting, alternate_greetings: alt };
    }
    keepVersion(t, old);
    if (typeof tools === 'boolean') t.tools = tools;
    if (Array.isArray(toolset)) t.toolset = toolsetFrom(toolset);
    if (toolPicks !== undefined) t.toolPicks = mergePicks(t.toolPicks, toolPicks);
    if (toolKits !== undefined) setKits(t, toolKits);
    saveSettings(state.settings);
    renderConvList();
    updateShortcuts();
    if (state.current && chatPersona(state.current)?.id === id) hooks.toolsChanged?.();
  },
  remove: async (id) => {
    const t = personas().find((x) => x.id === id);
    if (!t) throw new Error('That persona no longer exists');
    if (t.builtin) throw new Error('Built-in personas cannot be deleted (they can be restored to the original in their editor)');
    state.settings.personas = personas().filter((p) => p.id !== id);
    art.remove(id).catch(() => {});
    removePortraits(t);
    state.settings.memories = (state.settings.memories || []).filter((m) => m.scope !== id);
    ensurePersonas(state.settings);
    saveSettings(state.settings);
    updateHeader();
    renderConvList();
  },
  removeLorebook: async (id) => {
    state.settings.lorebooks = (state.settings.lorebooks || []).filter((b) => b.id !== id);
    for (const p of personas()) if (p.lorebookId === id) delete p.lorebookId;
    saveSettings(state.settings);
  },
  findLorebook: (q, convId) => {
    const s = String(q || '').toLowerCase().trim();
    const byName = (state.settings.lorebooks || []).find((b) => !hiddenBook(b, convId) && (String(b.name || '').toLowerCase() === s || b.id === q));
    if (byName) return byName;
    const p = findPersona(personas(), q).persona;
    return p?.lorebookId ? lorebookById(p.lorebookId) : null;
  },
  setLoreEntries: async (id, entries) => {
    const b = lorebookById(id);
    if (!b) throw new Error('That lorebook no longer exists');
    // open in its editor: its fields write into the entries it was drawn from, so what you typed there went nowhere (decision 760)
    const shown = b === loreBook && $('#lore-sheet').classList.contains('open') && !$('#lb-edit').hidden;
    if (shown) {
      const opened = JSON.parse(loreWas), all = withTyped(b.entries, opened.entries, entries, loreTouched);
      b.entries = all.entries;
      loreWas = JSON.stringify({ ...opened, entries: all.was });
      bookChanged(all.was);
      renderLoreEntries();
    } else b.entries = entries;
    saveSettings(state.settings);
  },
  /** The character this card already is (decision 746), so an assistant does not add it a second time. → { id, name } | null */
  already: async (card) => {
    const { card: c } = await readCard(new File([JSON.stringify(card)], 'card.json', { type: 'application/json' }));
    const p = alreadyHere(personas(), c)?.p;
    return p ? { id: p.id, name: p.name } : null;
  },
  /** What was changed in a character since its import and a whole new card would write over: [labels], or null when nobody noted it (decision 746). */
  overwrites: async (id, card) => {
    const p = personaById(id);
    const { card: c } = await readCard(new File([JSON.stringify(card)], 'card.json', { type: 'application/json' }));
    const edits = editsOf(p, p.lorebookId ? lorebookById(p.lorebookId) : null);
    const diff = differs(p, c);
    if (!p.imported?.parts) return diff.length ? null : [];
    return [...diff.filter((d) => d.yours).map((d) => d.name), ...(c.character_book ? edits.filter((e) => /lorebook entr(y|ies)/.test(e)) : []), ...(ownLine(p) ? ['the line about it'] : [])];
  },
  character: async (card, image, replaceId, ts = {}) => {
    const applyTs = async (t) => {
      if (typeof ts.tools === 'boolean') t.tools = ts.tools;
      if (Array.isArray(ts.toolset)) t.toolset = toolsetFrom(ts.toolset);
      if (ts.toolPicks !== undefined) t.toolPicks = mergePicks(t.toolPicks, ts.toolPicks);
      if (ts.toolKits !== undefined) setKits(t, ts.toolKits);
      if (ts.look) await setLook(t, ts.look);
    };
    if (replaceId) {
      const t = personas().find((x) => x.id === replaceId && x.cardMode);
      if (!t) throw new Error('That character no longer exists');
      const { card: c } = await readCard(new File([JSON.stringify(card)], 'card.json', { type: 'application/json' }));
      const old = { ...t };
      Object.assign(t, { name: c.name, description: cardSummary(c), prompt: cardPrompt(c), card: { ...c, character_book: undefined } });
      keepVersion(t, old);
      if (c.character_book) {
        const book = cardLorebook(c, t.lorebookId || 'lb_' + t.id);
        if (book) {
          const i = state.settings.lorebooks.findIndex((b) => b.id === book.id);
          if (i >= 0) state.settings.lorebooks[i] = { ...state.settings.lorebooks[i], entries: book.entries };
          else state.settings.lorebooks.push(book);
          t.lorebookId = book.id;
        }
      }
      if (image) await setPersonaPicture(t, image);
      await applyTs(t);
      saveSettings(state.settings);
      renderConvList();
      return { name: t.name, updated: true, lorebook: t.lorebookId ? lorebookById(t.lorebookId)?.entries.length : 0 };
    }
    const { made: p, here } = await inTurn(async () => {
      const read = await readCard(new File([JSON.stringify(card)], `${card.data.name}.json`, { type: 'application/json' }));
      const was = alreadyHere(personas(), read.card)?.p; // made while the user was being asked about this one
      return was ? { here: was } : { made: await importRead(read, { byAgent: true }) };
    });
    if (here) return { name: here.name, id: here.id, here: true };
    if (image) await setPersonaPicture(p, image);
    await applyTs(p);
    saveSettings(state.settings);
    renderConvList();
    return { name: p.name, lorebook: p.lorebookId ? state.settings.lorebooks.find((b) => b.id === p.lorebookId)?.entries.length : 0 };
  },
  lorebook: async (name, json, attachTo) => {
    const id = 'lb_' + uid().slice(0, 8);
    const book = importLorebook(json, name, id);
    book.id = id;
    book.name = name;
    state.settings.lorebooks.push(book);
    let attached = '';
    if (attachTo) {
      const p = state.settings.personas.find((x) => x.name.toLowerCase() === attachTo.toLowerCase());
      if (p) {
        p.lorebookId = id;
        attached = p.name;
      }
    }
    saveSettings(state.settings);
    return { entries: book.entries.length, attached };
  },
  persona: async ({ name, prompt, description, emoji, tools, toolset, toolPicks, toolKits, image, look, id }) => {
    // an existing persona (yours or a built-in one, found by id or name) is updated in place instead of copied
    const mine = state.settings.personas.find((p) => !p.cardMode && (id ? p.id === id : p.name.toLowerCase() === name.toLowerCase()));
    const avatar = { emoji: emoji || mine?.avatar?.emoji || '🧑‍🎨', bg: mine?.avatar?.bg || AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)] };
    const ts = { ...(typeof tools === 'boolean' ? { tools } : {}), ...(Array.isArray(toolset) ? { toolset: toolsetFrom(toolset) } : {}), ...(toolPicks !== undefined ? { toolPicks: mergePicks(mine?.toolPicks, toolPicks) } : {}), ...(toolKits !== undefined ? { toolKits: kitIds(toolKits) } : {}) };
    const p = mine || { id: newPersonaId(), name, avatar, description, prompt, ...ts };
    if (mine) {
      const old = { ...mine };
      Object.assign(mine, { name: mine.builtin ? mine.name : name, prompt, description: description || mine.description, avatar: emoji || image ? avatar : mine.avatar, ...ts });
      keepVersion(mine, old);
    } else state.settings.personas.push(p);
    // (this one, not the first with its name: a character and the chat persona made from it can share one – decision 716)
    if (image) await setPersonaPicture(p, image);
    if (look) await setLook(p, look);
    saveSettings(state.settings);
    updateShortcuts();
    return { updated: !!mine };
  },
};
/** After an import: the list, and what is still to be asked (a stage that came with a card, then what you have already). */
async function afterCardImport(known = []) {
  openPersonaManager('rp');
  if (appMode !== 'rp' && state.settings.personas.some((x) => x.cardMode)) setMode('rp'); // cards live on the Roleplay side
  else if (!state.current.messages.some((m) => !m.greeting)) renderMessages();
  await askStages().catch((e) => toast(e.message));
  await askKnown(known);
}

// ---------- one card, one character (decision 746) ----------
let turn = Promise.resolve();
/** Imports run one after the other: the second of two looks at what is there after the first one is stored. */
const inTurn = (fn) => (turn = turn.then(fn, fn));
/**
 * Take a card that came in: { made: p } a new character, { again: p } it became this one a moment ago (one tap can bring
 * a card twice), { known: { p, … } } you have it already – nothing is changed, askKnown asks. tap, since: what counts as
 * the same tap (justCame).
 */
const storedAt = new Map(); // persona id → when its import was done
const takeCard = (f, { url = '', at, item, since, tap } = {}) =>
  inTurn(async () => {
    const read = await readCard(f);
    const again = personas().find((p) => item && p.imported?.item === item) || justCame(personas(), read.card, { url, at, since, tap, storedAt });
    if (again) {
      await completeFrom(again, read);
      return { again };
    }
    const here = alreadyHere(personas(), read.card, url);
    if (here) return await pictureBack(here.p, read).catch(() => {}), { known: { ...here, read, url, items: item ? [item] : [] } };
    const made = await importRead(read, { quiet: true, url, at, item });
    storedAt.set(made.id, Date.now());
    return { made, said: importSaid };
  });
/** Its big picture is not on the phone (it was full, or the app was closed too early: decision 755), and this is the card it came from: put back, unless you chose another one since. */
async function pictureBack(p, { image }) {
  if (!p.hasArt || !image || (await art.read(p.id)) || p.sourcePicHash !== (await picHash(image))) return;
  const file = new File([image], 'card.png', { type: image.type || 'image/png' });
  if ((await imageToAvatar(file, 256)) !== p.avatar?.image) return;
  await art.put(p.id, await imageToArt(file));
  applyChatArt();
}
/** The second file of one tap can have more in it than the first: a lorebook, more greetings. Only while you changed nothing. */
async function completeFrom(p, read) {
  if (editsOf(p, lorebookById(p.lorebookId))?.length) return;
  const more = (read.card.alternate_greetings || []).length > (p.card.alternate_greetings || []).length;
  const book = !p.lorebookId && cardLorebook(read.card, 'lb_' + p.id);
  if (!more && !book) return;
  if (more) p.card = { ...p.card, alternate_greetings: read.card.alternate_greetings };
  if (book) (state.settings.lorebooks.push(book), (p.lorebookId = book.id));
  p.imported = importNote(read.card, p.card, book || lorebookById(p.lorebookId), p.imported);
  await saveSettings(state.settings);
}
/** The same card twice among those to ask about is one question. */
function addKnown(list, k) {
  const was = list.find((x) => x.p === k.p && cardPrint(x.read.card) === cardPrint(k.read.card));
  if (was) was.items.push(...k.items);
  else list.push(k);
}
const listed = (names, n = 6) => names.slice(0, n).join(', ') + (names.length > n ? ` and ${names.length - n} more` : '');
const KEEPS = 'Its chats, memories, voice, look, settings, the line you wrote about it and your own lorebook entries stay.';
/** What "Update it" would do to this character, before anything is changed. */
function updateSays(k) {
  const book = k.p.lorebookId ? lorebookById(k.p.lorebookId) : null;
  const fresh = keepsLore(k.p, personas()) ? null : cardLorebook(k.read.card, 'x');
  const diff = differs(k.p, k.read.card);
  const lore = fresh && bookPrint(fresh) !== bookPrint({ entries: cardEntries(book) });
  const edits = editsOf(k.p, book);
  const mine = [...diff.filter((d) => d.yours).map((d) => d.name), ...(lore ? (edits || []).filter((e) => /lorebook entr(y|ies)$/.test(e)) : [])];
  const all = [...diff.map((d) => d.name), ...(lore ? ['lorebook'] : [])];
  // from before decision 746, or its text was changed and nobody noted where: it cannot be told whose words they are
  const unsure = !k.p.imported && all.length > 0;
  return { mine, all, unsure, sub: mine.length ? `Overwrites what you changed: ${mine.join(', ')}. ${KEEPS}` : unsure ? `Replaces its ${all.join(', ')} with the card’s – your own words too, if you changed them. ${KEEPS}` : all.length ? `New in this card: ${all.join(', ')}. ${KEEPS}` : 'Nothing is different in this card.' };
}
hooks.overwrites = (p, chk) => updateSays({ p, read: { card: chk.raw } }).mine;
const updateKnown = async (k) => {
  const chk = await compareCard(k.p, k.read, k.url || cardSource(k.p));
  chk.item = k.items[0]; // handed over again after a crash: done already
  const changes = await (k.many ? applyReimportCheck(k.p, chk, false) : updateFrom(k.p, chk));
  if (changes) storedAt.set(k.p.id, Date.now()); // (a slow second file of that tap)
  return changes;
};
const keepBoth = (k) => inTurn(() => importRead(k.read, { quiet: true, url: k.url, item: k.items[0], both: true }));
const inHand = new Set(); // downloads that are being imported, or wait for an answer
let asking = Promise.resolve(); // one question at a time: a second one would close the first
/** You have these already: one question for one, and one for many. Closing it imports nothing. list: takeCard's known. */
const askKnown = (list) => (list.length ? (asking = asking.then(() => askThese(list))) : undefined);
async function askThese(list) {
  const items = list.flatMap((k) => k.items);
  try {
    for (const k of list.filter((x) => !personaById(x.p.id))) await inTurn(() => importRead(k.read, { quiet: true, url: k.url })); // deleted meanwhile: it is a new one
    list = list.map((k) => ({ ...k, p: personaById(k.p.id) })).filter((k) => k.p);
    if (list.length === 1) await askOne(list[0]);
    else if (list.length) await askMany(list);
  } catch (e) {
    toast(`Couldn’t do that: ${e.message}`, 5000);
  } finally {
    await saveSettings(state.settings);
    for (const id of items) (inHand.delete(id), settingsKept() && cardInbox()?.done(id)?.catch?.(() => {}));
    hooks.renderPersonaLists();
  }
}
async function askOne(k) {
  const { p } = k;
  const say = updateSays(k);
  const v = await chooseOne(`You already have ${p.name}`, [
    { label: 'Open it', value: 'open', sub: 'The one you have. Nothing is imported.' },
    { label: 'Update it', value: 'update', sub: say.sub, danger: say.mine.length > 0 || say.unsure },
    { label: 'Keep both', value: 'both', sub: 'Import the card as a second character' },
  ], `${k.same ? 'It was made from this very card.' : 'This looks like another version of its card.'} If you close this, nothing is imported.`);
  if (v === 'open') {
    openSheet('#personas-sheet', false);
    return hooks.openCharacter?.(p);
  }
  if (v === 'update') {
    const changes = await updateKnown(k);
    toast(!changes ? `Nothing changed – ${p.name} is as it was` : changes.length ? `Updated ${p.name}: ${changes.join(', ')}. ↩ on its page undoes it` : `${p.name} is up to date – nothing was different`, 5000);
  } else if (v === 'both') toast(`Imported a second ${(await keepBoth(k)).name}`, 4000);
  if (!v) toast(`Nothing imported – ${p.name} is as it was`, 3500);
}
async function askMany(list) {
  const said = list.map((k) => ({ k, ...updateSays(k) }));
  const risky = said.filter((x) => x.mine.length || x.unsure);
  const safe = said.filter((x) => !risky.includes(x));
  const v = await chooseOne(`You already have ${list.length} of these characters`, [
    { label: 'Leave them as they are', value: '', sub: 'These cards are not imported' },
    ...(risky.length && safe.length ? [{ label: `Update the ${safe.length} you did not change`, value: 'safe', sub: listed(safe.map((x) => x.k.p.name)) }] : []),
    { label: `Update all ${list.length}`, value: 'all', danger: risky.length > 0, sub: `${risky.length ? `Overwrites the text of ${listed(risky.map((x) => x.k.p.name))}, also what you changed there. ` : ''}Chats, memories, voices, looks, pictures, settings and your own lorebook entries stay.` },
    { label: 'Keep both', value: 'both', sub: `Import all ${list.length} as second characters` },
  ], `${listed(list.map((k) => k.p.name), 12)}. If you close this, none of them is imported.`);
  if (!v) return toast('Nothing changed in the ones you have', 3500);
  const chosen = v === 'safe' ? safe.map((x) => x.k) : list;
  for (const k of chosen) await (v === 'both' ? keepBoth(k) : updateKnown({ ...k, many: true }));
  toast(v === 'both' ? `Imported ${chosen.length} second characters` : `Updated ${chosen.length}: ${listed(chosen.map((k) => k.p.name), 3)}`, 4500);
}

$('#card-file').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  const since = Date.now();
  const [made, known] = [[], []];
  let twice = 0;
  let said = '';
  for (const f of files) {
    try {
      const r = await takeCard(f, { since });
      if (r.made) (made.push(r.made.name), (said = r.said));
      else if (r.known) addKnown(known, r.known);
      else twice++;
    } catch (err) {
      toast(`${f.name}: ${err.message}`, 4500);
    }
  }
  if (made.length) toast(`${made.length === 1 ? said : `Imported ${made.length}: ${listed(made, 3)}`}${twice ? ` (${twice === 1 ? 'one file was' : `${twice} files were`} the same card again)` : ''}`, 4500);
  await afterCardImport(known);
};
// Paste a chub.ai / botbooru.com character link → download its card (with lorebook and full art) and import it
$('#chub-go').onclick = async () => {
  const link = $('#chub-url').value.trim();
  if (!link) return toast('Paste a chub.ai or botbooru.com character link');
  const btn = $('#chub-go');
  if (btn.disabled) return; // Enter in the field while the first one is on its way
  btn.disabled = true;
  btn.textContent = 'Downloading…';
  let known = null;
  try {
    const since = Date.now();
    const { bytes, name } = await downloadCardFromLink(link);
    const r = await takeCard(new File([bytes], name, { type: 'image/png' }), { url: link, since });
    if (r.made) toast(r.said, 4500);
    known = r.known ? [r.known] : [];
    $('#chub-url').value = '';
  } catch (err) {
    toast(`Couldn't import that link: ${err.message}`, 5000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Import';
  }
  if (known) await afterCardImport(known);
};
/** One download of a character site. known: collects the ones you have, asked about when the site is closed. → { made: name | '', text: for the site's message bar } */
async function importItem(it, known, { left = false } = {}) {
  const done = async () => (inHand.delete(it.id), settingsKept() && it.id && cardInbox()?.done(it.id)?.catch?.(() => {})); // stored: the app need not keep the file
  inHand.add(it.id);
  const opts = { at: it.at, tap: it.tap, item: it.id };
  try {
    let r;
    if (it.link) {
      const { bytes, name } = await downloadCardFromLink(it.link);
      r = await takeCard(new File([bytes], name, { type: 'image/png' }), { ...opts, url: it.link });
    } else {
      const bytes = bytesFromBase64(it.base64);
      const book = await inTurn(() => importLorebookFile(it.name, bytes, { quiet: true, once: true }));
      if (book) {
        await saveSettings(state.settings);
        await done();
        return book.here ? { made: '', text: `You already have the lorebook “${book.name}”` } : { made: book.name, text: `Imported the lorebook “${book.name}” (${book.entries.length} entries)` };
      }
      r = await takeCard(new File([bytes], it.name || 'card.png'), opts);
    }
    if (r.known) {
      addKnown(known, r.known); // the file stays with the app until you have answered
      return { made: '', text: `You already have ${r.known.p.name} – close this page to choose: open it, update it or keep both` };
    }
    await done();
    // (the slow second file of one tap: "Imported" would sound like another one)
    if (r.again && it.at - r.again.imported.at > 10000) return { made: '', text: `You got ${r.again.name} a moment ago – not imported again` };
    return { made: r.made?.name || '', text: `Imported ${(r.made || r.again).name} ✓` };
  } catch (err) {
    if (left && it.link) inHand.delete(it.id);
    else await done(); // said, and not tried again at every start (a link the network was missing for: a few more times)
    return { made: '', error: err.message, text: `Couldn't import that: ${err.message}` };
  }
}
// 🌐 Browse Chub inside the app: each download is imported as it comes, and the site stays open for more
let browsing = false;
async function browseAndImport(site, btn) {
  if (browsing) return; // a double tap opened the site twice, and each download went to both
  browsing = true;
  btn.disabled = true;
  const names = [];
  const known = [];
  let lastErr = '';
  // one item: imported quietly (the browser's own message bar says how it went – no second pop-up over it)
  const one = async (it) => {
    const r = await importItem(it, known);
    if (r.made) names.push(r.made);
    if (r.error) lastErr = r.error;
    return r.text;
  };
  try {
    const { items = [] } = await browseSite(site, one); // the screen is open until the user closes it
    for (const it of items) await one(it); // older app screens hand everything back at the end
    if (names.length) toast(names.length === 1 ? `Imported ${names[0]}` : `Imported ${names.length}: ${listed(names, 3)}`, 4500);
    else if (lastErr && !known.length) toast(`Couldn't import that download: ${lastErr}`, 5000);
  } catch (e) {
    toast(e.message || `Could not open the ${SITES[site]} browser`, 5000);
  } finally {
    btn.disabled = browsing = false;
  }
  if (names.length || known.length) await afterCardImport(known);
  await hooks.importLeft(); // one that came while the screen was closing
}
$('#chub-browse').onclick = () => browseAndImport('chub', $('#chub-browse'));
$('#botbooru-browse').onclick = () => browseAndImport('botbooru', $('#botbooru-browse'));
$('#chararc-browse').onclick = () => browseAndImport('chararc', $('#chararc-browse'));
/** At the start: downloads the app was closed over before they were imported, or before you answered. */
let left = null; // one look at a time
let more = false; // one that came while a look was on (it can wait for your answer): looked for after it
hooks.importLeft = async () => {
  if (left) return void (more = true);
  do {
    more = false;
    await (left = importLeft().finally(() => (left = null)));
  } while (more);
};
onLateCard(() => hooks.importLeft().catch(() => {}));
async function importLeft() {
  const box = cardInbox();
  if (!box || browsing) return;
  const names = [];
  const known = [];
  for (const it of await box.list().catch(() => [])) {
    if (inHand.has(it.id)) continue;
    if (browsing) break; // the site was opened meanwhile: what is new comes from there
    const base64 = await box.read(it.id).catch(() => ''); // (a link too: each reading counts, and after three it is given up)
    const full = it.link ? it : { ...it, base64 };
    if (!it.link && !full.base64) continue;
    const r = await importItem(full, known, { left: true });
    if (r.error && !it.link) toast(`${it.name}: ${r.error}`, 4500);
    if (r.made) names.push(r.made);
  }
  if (names.length) toast(`Imported ${listed(names, 3)} – downloaded before the app was closed`, 5000);
  if (names.length && !state.current.messages.some((m) => !m.greeting)) renderMessages();
  await askStages().catch(() => {});
  await askKnown(known);
}

/** A downloaded Chub lorebook (JSON with entries, no character) → lorebooks. Returns the lorebook when it was one. */
async function importLorebookFile(name, bytes, { quiet = false, once = false } = {}) {
  if (!/\.json$/i.test(name || '') && bytes[0] !== 0x7b) return false;
  let j;
  try {
    j = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return false;
  }
  const d = j?.data && (j.spec || j.data.name) ? j.data : j;
  if (d?.name && !j.entries && !d.entries) return false; // a character card
  if (!j.entries && !d?.entries) return false;
  const base = String(name || 'Lorebook').replace(/\.json$/i, '');
  const book = importLorebook(j.entries ? j : d, base, 'lb_' + uid().slice(0, 8));
  // decision 746: one tap can bring it twice, and word for word the same one again adds nothing
  const here = once && state.settings.lorebooks.find((b) => !b.chatId && b.name === book.name && bookPrint(b) === bookPrint(book));
  if (here) return { name: here.name, entries: here.entries, here: true };
  state.settings.lorebooks.push(book);
  saveSettings(state.settings);
  if (!quiet) toast(`Imported the lorebook “${book.name}” (${book.entries.length} entries) – find it under 📚 Lorebooks`, 5000);
  return book;
}
$('#chub-url').addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), $('#chub-go').click()));

// ---------- lorebooks ----------
let loreBook = null;
// opened from the character editor's button (decision 442): its own lorebook straight away, Save goes back to the
// character, and a lorebook made there for a character with none becomes its lorebook
let loreFrom = '';
let loreMade = null;
let loreKept = false; // …and saved
let loreWas = ''; // the lorebook as it was when its editor opened: the fields write into it as you type
const loreTouched = new Set(); // the entries you changed, added or deleted in it
/** The chat a lorebook belongs to while that chat is locked and shut (decision 617: its name and its story are in it). */
const shutBookChat = (b) => {
  const c = b?.chatId && (state.convs || []).find((x) => x.id === b.chatId);
  return c && chatShut(c) ? c : null;
};
const bookName = (b) => (shutBookChat(b) ? `🔒 ${chatTitle(shutBookChat(b))} – living lore` : b.name);
async function editCharLore() {
  const b = lorebookById($('#pe-lorebook').value);
  openLorebooks();
  loreFrom = 'pe';
  loreMade = null;
  if (b && (!shutBookChat(b) || (await openShut(shutBookChat(b), { menu: true })))) editLorebook(b);
}
/** The character editor's button says what it opens: the chosen lorebook, else the list. */
function loreEditLabel() {
  const b = lorebookById($('#pe-lorebook').value);
  $('#pe-lore-edit').textContent = b ? `📚 Edit “${bookName(b)}”…` : '📚 Lorebooks…';
}
function openLorebooks() {
  formClosed('lb');
  for (const id of begunBooks()) if (!lorebookById(id)) state.settings.lorebooks.push({ ...newLorebook(), id }); // begun, and the app was closed (decision 756)
  // "+ New lorebook" and straight back: nothing was made (decision 650)
  if (loreMade && !loreMade.entries.length && $('#lb-name').value === newLorebook().name && loreMade.name === newLorebook().name && !loreKept) {
    state.settings.lorebooks = state.settings.lorebooks.filter((b) => b !== loreMade);
    loreMade = null;
  }
  const list = $('#lb-list');
  list.innerHTML = '';
  if (!state.settings.lorebooks.length) list.append(el('p', 'hint pad', 'No lorebooks yet. Import a character card that has one, or create one.'));
  for (const b of state.settings.lorebooks) {
    const users = personas().filter((p) => p.lorebookId === b.id).map((p) => p.name);
    const row = el('button', 'persona-item');
    row.append(el('span', 'slash-cmd big', '📚'));
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', bookName(b)), el('div', 'persona-desc', `${b.entries.length} entries${users.length ? ' · used by ' + users.join(', ') : ''}`));
    row.append(t, el('span', 'chev', '›'));
    row.onclick = async () => (!shutBookChat(b) || (await openShut(shutBookChat(b), { menu: true }))) && editLorebook(b);
    list.append(row);
  }
  $('#lb-main').hidden = false;
  $('#lb-edit').hidden = true;
  openSheet('#lore-sheet', true); // over whatever opened it (the persona list or editor, Settings, This chat): unsaved edits there stay
}
/** The "Lorebook" choice of the persona editor and the "me" sheet: None plus every lorebook, keeping `value` if it still exists. */
function fillLoreSelect(sel, value) {
  sel.innerHTML = '';
  for (const [v, l] of [['', 'None'], ...state.settings.lorebooks.filter((b) => b.id === value || !shutBookChat(b)).map((b) => [b.id, `📚 ${bookName(b)} (${b.entries.length})`])]) {
    const o = el('option', null, l);
    o.value = v;
    sel.append(o);
  }
  sel.value = value && lorebookById(value) ? value : '';
}
// a lorebook made, renamed or deleted in 📚 Lorebooks shows in the sheets under it at once
$('#lore-sheet').addEventListener('sheet-close', () => {
  formClosed('lb');
  if ($('#persona-editor').classList.contains('open')) {
    const made = loreFrom === 'pe' && !$('#pe-lorebook').value && loreMade && lorebookById(loreMade.id) ? loreMade.id : '';
    fillLoreSelect($('#pe-lorebook'), made || $('#pe-lorebook').value);
    loreEditLabel();
  }
  loreFrom = '';
  loreMade = null;
  if ($('#me-sheet').classList.contains('open')) fillLoreSelect($('#me-lorebook'), $('#me-lorebook').value);
  if ($('#chat-sheet').classList.contains('open') && state.current) renderChatLore();
});
function editLorebook(b) {
  loreBook = b;
  for (const e of b.entries) e.id ||= newEntry().id; // (what you change is known by it)
  $('#lb-name').value = b.name;
  renderLoreEntries();
  $('#lb-main').hidden = true;
  $('#lb-edit').hidden = false;
  loreWas = JSON.stringify(b);
  loreTouched.clear();
  guardForm($('#lb-edit'));
  if (begunBooks().includes(b.id)) [loreMade, loreKept] = [b, false];
  keepBook($('#lb-edit'), b, { made: b === loreMade && !loreKept, touched: loreTouched, name: () => $('#lb-name').value, draw: (name) => (($('#lb-name').value = name), renderLoreEntries()) });
}
$('#lb-edit').addEventListener('discard', () => discardEdits(loreBook, JSON.parse(loreWas), loreTouched));
function renderLoreEntries() {
  const wrap = $('#lb-entries');
  wrap.innerHTML = '';
  $('#lb-scan').value = loreBook.scanDepth ?? 4;
  $('#lb-budget').value = loreBook.budgetTokens ?? 2048;
  $('#lb-recursive').checked = loreBook.recursive !== false;
  $('#lb-meaning').checked = !!loreBook.byMeaning;
  showNearness();
  loreBook.entries.forEach((e) => {
    const box = el('div', 'lore-entry' + (e.enabled !== false ? '' : ' off'));
    box.addEventListener('input', () => loreTouched.add(e.id));
    const field = (tag, cls, attrs, get, set) => {
      const x = el(tag, cls);
      Object.assign(x, attrs);
      if (x.type === 'checkbox') {
        x.checked = !!get();
        x.onchange = () => set(x.checked);
      } else {
        x.value = get() ?? '';
        x.oninput = () => set(x.value);
      }
      return x;
    };
    const keys = field('input', 'field', { placeholder: 'Keywords, comma separated (or /regex/i)' }, () => (e.keys || []).join(', '), (v) => (e.keys = splitKeys(v)));
    const content = field('textarea', 'field', { rows: 3, placeholder: 'What the model should know when a keyword comes up' }, () => e.content, (v) => (e.content = v));
    const row = el('div', 'row lore-opts');
    const chk = (label, get, set) => {
      const l = el('label', 'toggle small');
      l.append(field('input', '', { type: 'checkbox' }, get, (v) => (set(v), box.classList.toggle('off', e.enabled === false))), el('span', null, label));
      return l;
    };
    const del = iconOnly('🗑', 'Delete', 'act act-icon');
    del.onclick = () => {
      loreTouched.add(e.id);
      loreBook.entries.splice(loreBook.entries.indexOf(e), 1);
      renderLoreEntries();
    };
    row.append(chk('On', () => e.enabled !== false, (v) => (e.enabled = v)), chk('Always', () => e.constant, (v) => (e.constant = v)), del);
    // advanced
    const adv = el('details', 'lore-adv');
    adv.append(el('summary', null, 'More options'));
    const sel = (opts, get, set) => {
      const x = el('select', 'field');
      for (const [v, l] of opts) {
        const o = el('option', null, l);
        o.value = v;
        x.append(o);
      }
      x.value = get();
      x.onchange = () => set(x.value);
      return x;
    };
    const line = (label, ...els) => {
      const d = el('div', 'lore-line');
      d.append(el('span', 'lore-lbl', label), ...els);
      return d;
    };
    const sec = field('input', 'field', { placeholder: 'Optional filter keywords' }, () => (e.secondaryKeys || []).join(', '), (v) => {
      e.secondaryKeys = splitKeys(v);
      e.selective = e.secondaryKeys.length > 0;
    });
    const logic = sel([['and_any', 'AND ANY of them'], ['and_all', 'AND ALL of them'], ['not_any', 'NOT ANY of them'], ['not_all', 'NOT ALL of them']], () => e.logic || 'and_any', (v) => (e.logic = v));
    const pos = sel([['before', 'Before the character'], ['after', 'After the character'], ['depth', 'In the chat, at depth…']], () => e.position || 'before', (v) => {
      e.position = v;
      depthBox.hidden = v !== 'depth';
    });
    const depthBox = el('span', 'lore-depth');
    depthBox.append(field('input', 'field num', { type: 'number', min: 0, max: 50 }, () => e.depth ?? 4, (v) => (e.depth = Number(v) || 0)), sel([['system', 'system'], ['user', 'user'], ['assistant', 'character']], () => e.role || 'system', (v) => (e.role = v)));
    depthBox.hidden = (e.position || 'before') !== 'depth';
    adv.append(
      line('Filter', sec, logic),
      line('Position', pos, depthBox),
      line('Order', field('input', 'field num', { type: 'number' }, () => e.order ?? 100, (v) => (e.order = Number(v) || 0)), el('span', 'hint inline', 'lower = earlier')),
      line('Chance %', field('input', 'field num', { type: 'number', min: 0, max: 100 }, () => e.probability ?? 100, (v) => (e.probability = Math.max(0, Math.min(100, Number(v) || 0))))),
      line('Timing', el('span', 'hint inline', 'sticky'), field('input', 'field num', { type: 'number', min: 0, max: 200, title: 'Stays on for this many messages after it fires' }, () => e.sticky || 0, (v) => (e.sticky = Math.max(0, Number(v) || 0))), el('span', 'hint inline', 'cooldown'), field('input', 'field num', { type: 'number', min: 0, max: 200, title: 'Cannot fire again for this many messages after it ends' }, () => e.cooldown || 0, (v) => (e.cooldown = Math.max(0, Number(v) || 0))), el('span', 'hint inline', 'delay'), field('input', 'field num', { type: 'number', min: 0, max: 1000, title: 'Not before the chat has this many messages' }, () => e.delay || 0, (v) => (e.delay = Math.max(0, Number(v) || 0)))),
      line('One of', field('input', 'field', { placeholder: 'Group name, e.g. road events', title: 'Of the entries with the same group name that start together, one is drawn' }, () => e.group || '', (v) => (e.group = v.trim() || undefined)), el('span', 'hint inline', 'weight'), field('input', 'field num', { type: 'number', min: 0, max: 10000 }, () => e.groupWeight ?? 100, (v) => (e.groupWeight = Math.max(0, Number(v) || 0)))),
      line('Match', chk('Case-sensitive', () => e.caseSensitive, (v) => (e.caseSensitive = v)), chk('Whole words', () => e.wholeWords !== false, (v) => (e.wholeWords = v))),
      line('Title', field('input', 'field', { placeholder: 'For you only – not sent' }, () => e.name, (v) => (e.name = v))),
      lorePicLine(e, line, field),
    );
    box.append(keys, content, row, adv);
    wrap.append(box);
  });
}
/**
 * Picture words for an entry (decision 415): a picture in a reply that names one of its keys is drawn with these
 * words, so a place or a thing keeps its look; a test picture from here.
 */
function lorePicLine(e, line, field) {
  const words = field('input', 'field lore-pic', { placeholder: 'e.g. black stone tower, red banners, ivy', maxLength: 300 }, () => e.pic || '', (v) => (e.pic = v.trim() || undefined));
  const test = el('button', 'act lore-pic-test', '🎨');
  test.type = 'button';
  test.title = 'Draw a test picture of it';
  test.setAttribute('aria-label', test.title);
  const out = el('div', 'lore-pic-out');
  test.onclick = async () => {
    if (!e.pic) return toast('Write the picture words first');
    if (!hooks.canMakeImage?.()) return toast('No image model is on this phone yet: download one in On-device models › Image');
    test.disabled = true;
    out.textContent = 'Drawing…';
    try {
      const r = await hooks.makeImage({ prompt: e.pic, negative: 'blurry, text, watermark', onProgress: (p) => p?.step && (out.textContent = `Drawing… step ${p.step} of ${p.total}`) });
      out.textContent = '';
      const img = el('img', 'look-test-img');
      img.src = r.url;
      img.onclick = () => openImageViewer(r.url, 'Test picture');
      out.append(img);
    } catch (err) {
      out.textContent = `Could not draw it: ${err.message}`;
    } finally {
      test.disabled = false;
    }
  };
  const d = line('Picture', words, test);
  d.title = 'Words for pictures that show it: a picture in a reply that names one of the keywords gets them';
  const wrap = el('div');
  wrap.append(d, out);
  return wrap;
}
$('#lb-scan').oninput = (e) => (loreBook.scanDepth = Math.max(1, Number(e.target.value) || 4));
$('#lb-budget').oninput = (e) => (loreBook.budgetTokens = Math.max(100, Number(e.target.value) || 2048));
$('#lb-recursive').onchange = (e) => (loreBook.recursive = e.target.checked);
$('#lb-meaning').onchange = (e) => {
  loreBook.byMeaning = e.target.checked || undefined;
  showNearness();
};
/** How close an entry's meaning has to be, and – on a tap, it runs the model – how close each is now (decision 612). */
function showNearness() {
  const on = !!loreBook.byMeaning;
  const smart = !!pref('smartMemory');
  $('#lb-meaning-off').hidden = !on || smart;
  $('#lb-near').hidden = !on || !smart;
  $('#lb-nearness').value = loreBook.nearness || '';
  $('#lb-near-check').hidden = !state.current?.messages?.length;
  $('#lb-near-list').hidden = true;
}
$('#lb-nearness').onchange = (e) => {
  loreBook.nearness = e.target.value || undefined;
  if (!$('#lb-near-list').hidden) $('#lb-near-check').click(); // the marks move with the choice
};
$('#lb-near-check').onclick = async () => {
  const book = loreBook;
  const ul = $('#lb-near-list');
  const say = (...lines) => ul.replaceChildren(...lines.map((t) => el('li', null, t)));
  ul.hidden = false;
  say('Comparing…');
  try {
    const sims = await hooks.loreSims(state.current, [book]);
    if (book !== loreBook) return;
    const used = pickNear([book], sims);
    const name = (id) => ((e) => e?.name || e?.keys?.[0] || 'an entry with no name')(book.entries.find((e) => e.id === id));
    const top = [...sims].sort((a, b) => b[1] - a[1]).slice(0, 8);
    say(...(top.length ? top.map(([id, s]) => `${used.has(id) ? '✓ ' : ''}${name(id)}: ${Math.max(0, Math.round(s * 100))} % alike${used.has(id) ? ' – would be added' : ''}`) : ['There is no entry to compare (one that is always on needs no finding).']));
  } catch (e) {
    say(`Could not compare: ${e.message}`);
  }
};
$('#lb-import').onclick = () => $('#lb-file').click();
$('#lb-file').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  for (const f of files) {
    try {
      let book;
      if (/\.png$/i.test(f.name) || f.type === 'image/png' || /\.charx$/i.test(f.name)) {
        const { card } = await readCard(f);
        book = cardLorebook(card, 'lb_' + uid().slice(0, 8));
        if (!book) throw new Error('this card has no lorebook inside');
      } else book = importLorebook(JSON.parse(await f.text()), f.name.replace(/\.json$/i, ''), 'lb_' + uid().slice(0, 8));
      state.settings.lorebooks.push(book);
      saveSettings(state.settings);
      toast(`Imported “${book.name}” (${book.entries.length} entries)`);
    } catch (err) {
      toast(`${f.name}: ${err.message}`, 4500);
    }
  }
  openLorebooks();
};
$('#lb-add-entry').onclick = () => {
  const e = newEntry();
  loreTouched.add(e.id);
  loreBook.entries.push(e);
  renderLoreEntries();
  $('#lb-entries').lastElementChild?.querySelector('input')?.focus();
};
$('#lb-save').onclick = () => {
  loreBook.name = $('#lb-name').value.trim() || 'Lorebook';
  loreBook.entries = loreBook.entries.filter((e) => e.content.trim() || e.keys.length);
  if (!lorebookById(loreBook.id)) state.settings.lorebooks.push(loreBook); // (the assistant deleted it while you were writing: put back, as a character is; decision 760)
  formSaved('lb', saveSettings(state.settings));
  loreKept = true;
  const slow = loreBook.entries.flatMap((e) => [...(e.keys || []), ...(e.secondaryKeys || [])]).filter((k) => /^\/.+\/[a-z]*$/i.test(k) && runsAway(k.slice(1, k.lastIndexOf('/')), k.slice(k.lastIndexOf('/') + 1)));
  toast(slow.length ? `Saved. ${slow[0].slice(0, 40)} would freeze the app, so that key is not used` : 'Lorebook saved', slow.length ? 6000 : undefined);
  if (loreFrom === 'pe') return openSheet('#lore-sheet', false); // back to the character
  openLorebooks();
};
// decision 506: a lorebook on its own, as a SillyTavern World Info file (what is on the page, saved or not)
$('#lb-export').onclick = async () => {
  const book = { ...loreBook, name: $('#lb-name').value.trim() || loreBook.name || 'Lorebook' };
  const base = book.name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'lorebook';
  try {
    await shareBytes(`${base}.json`, new TextEncoder().encode(JSON.stringify(worldInfoJson(book), null, 2)));
  } catch (e) {
    if (!/cancel/i.test(e.message || '')) toast(`Couldn’t export it: ${e.message}`);
  }
};
$('#lb-delete').onclick = () => {
  if (!confirm(`Delete lorebook “${loreBook.name}”?`)) return;
  state.settings.lorebooks = state.settings.lorebooks.filter((b) => b !== loreBook);
  personas().forEach((p) => p.lorebookId === loreBook.id && delete p.lorebookId);
  saveSettings(state.settings);
  formClosed('lb', true);
  openLorebooks();
};
$('#lb-new').onclick = () => {
  const b = newLorebook();
  state.settings.lorebooks.push(b);
  loreMade = b;
  loreKept = false;
  editLorebook(b);
};
guardBack('#lb-back', '#lb-edit', openLorebooks);
$('#open-lorebooks').onclick = () => openLorebooks();
$('#settings-lorebooks').onclick = () => openLorebooks();
$('#pe-lore-edit').onclick = editCharLore;
$('#pe-lorebook').addEventListener('change', loreEditLabel);

function renderChatLore() {
  const box = $('#chat-lore');
  const wasOpen = box.querySelector('details')?.open;
  box.innerHTML = '';
  if (!state.settings.lorebooks.length) return (box.hidden = true);
  box.hidden = false;
  const auto = new Set(autoLoreIds(state.current, chatPersona()));
  const on = (b) => auto.has(b.id) || (state.current.lorebookIds || []).includes(b.id);
  const active = state.settings.lorebooks.filter(on).length;
  // folded, searchable and scrollable: the list grows with every lorebook you add
  const det = el('details', 'pc-adv lore-pick');
  det.open = !!wasOpen;
  det.append(el('summary', null, `📚 World info for this chat `), Object.assign(el('span', 'dim'), { textContent: `(${active} on of ${state.settings.lorebooks.length})` }));
  det.querySelector('summary').append(det.lastChild);
  const search = el('input', 'field');
  search.type = 'search';
  search.placeholder = 'Search lorebooks…';
  search.hidden = state.settings.lorebooks.length < 7;
  const list = el('div', 'lore-list');
  const fill = () => {
    list.innerHTML = '';
    const q = search.value.trim().toLowerCase();
    // the ones that are on come first
    const books = [...state.settings.lorebooks].filter((b) => (on(b) || !shutBookChat(b)) && (!q || bookName(b).toLowerCase().includes(q))).sort((a, b) => Number(on(b)) - Number(on(a)));
    for (const b of books) {
      const l = el('label', 'toggle small');
      const c = el('input');
      c.type = 'checkbox';
      c.checked = on(b);
      c.disabled = auto.has(b.id);
      c.onchange = () => {
        const ids = new Set(state.current.lorebookIds || []);
        c.checked ? ids.add(b.id) : ids.delete(b.id);
        state.current.lorebookIds = [...ids];
        persist();
        updateContextChip();
        det.querySelector('.dim').textContent = `(${state.settings.lorebooks.filter(on).length} on of ${state.settings.lorebooks.length})`;
      };
      l.append(c, el('span', null, `${bookName(b)} (${b.entries.length})${auto.has(b.id) ? (userPersona(state.current)?.lorebookId === b.id ? ' – comes with your persona' : ' – comes with the character') : ''}`));
      list.append(l);
    }
    if (!books.length) list.append(el('p', 'hint', 'No lorebook matches.'));
  };
  search.oninput = fill;
  fill();
  det.append(search, list);
  box.append(det);
}

/** Delete a persona with its picture, portraits and memories, after asking. → deleted? */
function deletePersona(p) {
  if (personas().length <= 1) return toast('The last one cannot be deleted'), false;
  if (!confirm(`Delete persona “${p.name}”? Chats that used it will switch to the default persona, and its learned memories are deleted.`)) return false;
  dropPersona(p);
  return true;
}
function dropPersona(p) {
  state.settings.personas = personas().filter((x) => x.id !== p.id);
  art.remove(p.id).catch(() => {});
  removePortraits(p);
  forgetForm('pe:' + p.id);
  state.settings.memories = (state.settings.memories || []).filter((m) => m.scope !== p.id);
  ensurePersonas(state.settings);
  saveSettings(state.settings);
  updateHeader();
  renderMessages();
  renderConvList();
}

// ---------- characters that are there more than once (decision 746): shown, and you choose ----------
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
/** What goes with a character: its chats, its memories. Of a locked chat nothing is said here, not that there is one. */
function usedBy(p) {
  const chats = (state.convs || []).filter((c) => !c.locked && (c.group?.members?.length ? c.group.members.includes(p.id) : c.personaId === p.id));
  return { chats: chats.length, memories: (state.settings.memories || []).filter((m) => m.scope === p.id && !hiddenMemory(m)).length };
}
/**
 * What a removed copy had goes to the one you keep: its chats (locked ones too, and what it said in groups and as a
 * guest), memories, its place in folders and rules, and its lorebook when the other has none. The chats are saved
 * first, while both are still there: closed in the middle, nothing is lost, and a save that fails removes nothing.
 */
async function moveToKept(p, kept) {
  const mine = (c) => c.personaId === p.id || c.group?.members?.includes(p.id);
  // looked through until nothing is left to move: while the chats are saved, a scheduled task, a reply or you can begin another one
  for (let again = true; again; ) {
    again = false;
    await hooks.loadAllMessages?.();
    const all = [...new Set([...(state.convs || []), state.current].filter(Boolean))];
    if (all.some((c) => state.runs.has(c.id) && (mine(c) || c.messages.some((m) => m.personaId === p.id)))) throw new Error('a reply is being written in one of the chats');
    if (all.some((c) => mine(c) && !hooks.messagesLoaded(c))) throw new Error('one of the chats could not be read');
    for (const c of all) {
      const { messages, ...head } = c;
      const inHead = swapId(head, p.id, kept.id); // (its objects are the chat's own; what stands in it directly is put back)
      if (inHead) Object.assign(c, head);
      const inText = swapId(messages, p.id, kept.id);
      if ((!inHead && !inText) || !state.convs.includes(c) || chatDeleted(c.id)) continue; // (one being deleted just now would come back)
      again = true;
      await (inText ? conversations.put(c) : conversations.putHead(c));
    }
  }
  if (!kept.lorebookId && p.lorebookId) kept.lorebookId = p.lorebookId;
  moveInSettings(state.settings, p.id, kept.id);
}
function openCopies() {
  const groups = copies(personas(), lorebookById);
  const box = $('#copies-list');
  box.innerHTML = '';
  const rows = [];
  for (const g of groups) {
    box.append(el('h3', 'copies-name', g[0].p.name));
    const group = g.map((x) => ({ ...x, ...usedBy(x.p), g }));
    const plain = (x) => !x.chats && !x.memories && !x.edits.length && !x.pic && x.p.id !== state.settings.defaultRpPersonaId;
    // one stays: the one you use, else the first
    const stays = group.find((x) => !plain(x)) || group[0];
    for (const x of group) {
      const row = el('label', 'persona-item copies-item');
      const tick = el('input');
      tick.type = 'checkbox';
      tick.checked = x !== stays && plain(x);
      tick.onchange = sum;
      const book = x.p.lorebookId && lorebookById(x.p.lorebookId);
      const at = x.p.imported?.at;
      x.uses = [x.chats && plural(x.chats, 'chat'), x.memories && plural(x.memories, 'memory', 'memories')].filter(Boolean).join(', ');
      const t = el('div', 'persona-text');
      t.append(el('div', 'persona-title', x.p.name + (x.p.id === state.settings.defaultRpPersonaId ? ' · default' : '')));
      t.append(el('div', 'persona-desc', [x.uses || 'no chats, no memories', book ? `lorebook with ${plural(book.entries.length, 'entry', 'entries')}` : 'no lorebook', at ? `imported ${new Date(at).toLocaleDateString()}` : 'its date was not kept'].join(' · ')));
      t.append(el('div', 'persona-desc', x.edits.length ? `Not just a copy, it has its own: ${x.edits.join(', ')}` : x.pic ? 'The same card with another picture' : 'An exact copy'));
      row.append(tick, avatarEl(x.p.avatar, 48), t);
      box.append(row);
      rows.push({ ...x, tick });
    }
  }
  const chosen = () => rows.filter((x) => x.tick.checked);
  const go = $('#copies-go');
  function sum() {
    const n = chosen().length;
    go.disabled = !n;
    go.textContent = n ? `Remove ${plural(n, 'character')}…` : 'Tick what to remove';
  }
  sum();
  go.onclick = async () => {
    const out = chosen();
    // the one that takes over what a removed one had: of those that stay, the one you use
    const keeper = (x) => rows.filter((y) => y.g === x.g && !y.tick.checked).sort((a, b) => b.chats + b.memories - a.chats - a.memories)[0]?.p;
    const kept = new Map(out.map((x) => [x, keeper(x)]));
    const books = (x) => x.p.lorebookId && !kept.get(x)?.lorebookId;
    const gone = groups.filter((g) => !rows.some((y) => y.g === g && !y.tick.checked)).map((g) => g[0].p.name);
    const more = [
      ...out.filter((x) => kept.get(x) && (x.uses || books(x))).map((x) => `${x.p.name}: ${[x.uses, books(x) && 'the lorebook'].filter(Boolean).join(' and ')} ${x.chats + x.memories + !!books(x) === 1 ? 'moves' : 'move'} to the one you keep.`),
      ...out.map((x) => [x, [...x.edits.filter((e) => !/lorebook/.test(e)), x.pic && 'picture'].filter(Boolean)]).filter(([, l]) => l.length).map(([x, l]) => `${x.p.name} has its own ${l.join(', ')}: ${l.length === 1 ? 'that is' : 'these are'} lost.`),
      ...out.filter((x) => !books(x) && x.edits.some((e) => /lorebook/.test(e))).map((x) => `${x.p.name}’s own lorebook stays under 📚 Lorebooks.`),
      gone.length && `No ${listed(gone)} is left then: ${gone.length === 1 ? 'its' : 'their'} chats go on with the default character, and ${gone.length === 1 ? 'its' : 'their'} memories are deleted.`,
      'This cannot be undone.',
    ].filter(Boolean);
    if (!(await confirmSheet(`Remove ${out.length === 1 ? out[0].p.name : plural(out.length, 'character')}?`, more.join(' '), 'Remove'))) return;
    go.disabled = true; // moving many chats takes a moment
    let n = 0;
    let failed = '';
    for (const x of out) {
      const p = personaById(x.p.id);
      if (!p || personas().length <= 1) continue;
      const own = 'lb_' + p.id;
      try {
        const k = kept.get(x) && personaById(kept.get(x).id);
        if (kept.get(x) && !k) throw new Error('the one you keep is not there any more');
        if (k) await moveToKept(p, k);
      } catch (e) {
        failed = e.message;
        break;
      }
      n++;
      dropPersona(p);
      // the lorebook that came with it, when a copy of it stays and nothing else uses this one
      const print = bookPrint(lorebookById(own));
      const twin = x.g.some((y) => y.p !== x.p && personaById(y.p.id)?.lorebookId && personaById(y.p.id).lorebookId !== own && bookPrint(lorebookById(personaById(y.p.id).lorebookId)) === print);
      if (twin && ![...personas(), ...(state.settings.userPersonas || [])].some((q) => q.lorebookId === own) && !(state.convs || []).some((c) => c.lorebookIds?.includes(own))) state.settings.lorebooks = state.settings.lorebooks.filter((b) => b.id !== own);
    }
    await saveSettings(state.settings);
    if (failed) openCopies(); // the list as it is now
    else openSheet('#copies-sheet', false);
    hooks.renderPersonaLists();
    if (failed || settingsKept()) toast(failed ? `${n ? `Removed ${plural(n, 'character')}. The rest` : 'Nothing'} was ${n ? 'not ' : ''}removed: ${failed}` : `Removed ${plural(n, 'character')}`, failed ? 6000 : 3500);
  };
  openSheet('#copies-sheet', true);
}
$('#pe-delete').onclick = () => {
  if (!deletePersona(draft)) return;
  openSheet('#persona-editor', false);
  openPersonaManager();
};

// ---------- held on the start screen: a small menu beside it (decision 586) ----------
let held = null;
hooks.holdPersona = (id, node) => {
  held = personaById(id);
  if (!held) return null;
  $('#hm-title').textContent = held.name;
  $('#hm-delete').disabled = personas().length <= 1;
  const def = rpPersonaFlag(held) ? defaultRpPersona() : defaultChatPersona();
  $('#hm-default .cm-label').textContent = def?.id === held.id ? '⭐ Used for new chats' : `⭐ Use for new ${rpPersonaFlag(held) ? 'roleplays' : 'chats'}`;
  openSheet('#hold-menu', true);
  anchorPopover('#hold-menu', () => placeBeside($('#hold-menu .sheet-card'), node, 264));
  return () => openSheet('#hold-menu', false);
};
const onHeld = (sel, fn) =>
  ($(sel).onclick = () => {
    openSheet('#hold-menu', false);
    if (personaById(held?.id)) fn(personaById(held.id));
  });
onHeld('#hm-edit', (p) => openPersonaEditor(p.id));
onHeld('#hm-share', (p) => exportCharacter(p));
onHeld('#hm-delete', (p) => deletePersona(p) && toast(`${p.name} deleted`));
onHeld('#hm-memory', (p) => hooks.openMemory?.(p.id));
onHeld('#hm-pin', (p) => hooks.pinPersona?.(p));
onHeld('#hm-default', (p) => {
  // the setting new chats read (decision 604: it went into one nothing reads, so nothing changed)
  state.settings[rpPersonaFlag(p) ? 'defaultRpPersonaId' : 'defaultPersonaId'] = p.id;
  saveSettings(state.settings);
  toast(`New ${rpPersonaFlag(p) ? 'roleplays' : 'chats'} start with ${p.name}`);
});
onHeld('#hm-copy', async (p) => {
  const copy = JSON.parse(JSON.stringify(p));
  copy.id = uid();
  copy.name = `${p.name} (copy)`;
  for (const k of ['builtin', 'shipped', 'createdAt', 'lastUsed', 'hasArt', 'imported']) delete copy[k];
  if (copy.look) delete copy.look.portraits; // their files belong to the first one
  const picture = p.hasArt ? await art.get(p.id).catch(() => null) : null;
  if (picture) {
    await art.put(copy.id, picture);
    copy.hasArt = true;
  }
  const list = state.settings.personas;
  list.splice(list.findIndex((x) => x.id === p.id) + 1, 0, copy);
  saveSettings(state.settings);
  renderMessages();
  toast(`${copy.name} added`);
});

hooks.openChatSheet = () => openChatSheet({ settings: true }); // the chat menu's Settings: a group's settings too
hooks.openGroupEditor = () => openGroupEditor();
hooks.openPersonaEditor = (id) => openPersonaEditor(id);

export { draft, fillCtxSelect, fillPersonaSelect, makeChatPersona, openChatSheet, openGroupEditor, openPersonaEditor, renderStoryBox };

// ---------- ✨ lore suggestions ----------
function loreTarget() {
  const p = chatPersona();
  return p && !isGroup(state.current) ? p : null;
}
function updateLoreSuggestBtn() {
  $('#lore-suggest').hidden = !(convIsRp(state.current) && loreTarget() && state.current.messages.some((m) => m.role === 'user'));
}
let loreAsk = 0;
async function runLoreSuggest() {
  const p = loreTarget();
  if (!p) return;
  const turn = ++loreAsk; // asked again before the answer came: the first one's is not shown (decision 763)
  const book = p.lorebookId ? lorebookById(p.lorebookId) : null;
  $('#loresug-intro').textContent = 'Reading the chat…';
  $('#loresug-list').innerHTML = '';
  $('#loresug-add').disabled = true;
  openSheet('#loresug-sheet', true);
  let list;
  try {
    list = await suggestLore(state.current, book?.entries || []);
  } catch (e) {
    if (turn === loreAsk) $('#loresug-intro').textContent = 'Could not get suggestions: ' + e.message;
    return;
  }
  if (turn !== loreAsk) return;
  $('#loresug-intro').textContent = list.length ? `Entries the chat established. They go into ${book ? `“${book.name}”` : `a new lorebook for ${p.name}`}, so every chat with ${p.name} can use them. Untick any you don't want.` : 'Nothing new worth saving yet – keep playing and try again later.';
  const box = $('#loresug-list');
  list.forEach((s) => {
    const item = el('div', 'review-item');
    const head = el('label', 'toggle small');
    const c = el('input');
    c.type = 'checkbox';
    c.checked = true;
    s.pick = c;
    head.append(c, el('b', null, ` ${s.name}`), el('span', 'dim', `  🔑 ${s.keys.join(', ')}`));
    item.append(head, el('div', 'hint', s.content));
    box.append(item);
  });
  $('#loresug-add').disabled = !list.length;
  $('#loresug-add').onclick = () => {
    const chosen = list.filter((s) => s.pick.checked);
    if (!chosen.length) return toast('Nothing ticked');
    let target = book;
    if (!target) {
      target = newLorebook(`${p.name} – lore`);
      state.settings.lorebooks.push(target);
      personas().find((x) => x.id === p.id).lorebookId = target.id;
    }
    for (const s of chosen) target.entries.push({ ...newEntry(), name: s.name, keys: s.keys, content: s.content });
    saveSettings(state.settings);
    openSheet('#loresug-sheet', false);
    renderChatLore();
    updateContextChip();
    toast(`Added ${chosen.length} entr${chosen.length === 1 ? 'y' : 'ies'} to “${target.name}”`);
  };
}
$('#lore-suggest').onclick = runLoreSuggest;
$('#loresug-redo').onclick = runLoreSuggest;

// ---------- ✨ edit one card field with AI ----------
const AI_CHIPS = ['More concrete detail', 'Tighten it up', 'Fix grammar and typos', 'Show, don\'t tell', 'Make the tone darker', 'Make it warmer'];
const AI_SYSTEM = `You edit one field of a roleplay character card. You get the character's name, the field's current text, and an instruction.
Rewrite ONLY that field so it follows the instruction. Keep every fact, name and detail that the instruction does not ask you to change, keep the existing format and perspective, and keep {{char}} and {{user}} macros as they are. Do not add commentary, quotes around the text, or a heading – reply with the new field text and nothing else.`;
let aiPrev = null;
let aiRun = null; // the rewrite going on: { handle }
for (const c of AI_CHIPS) {
  const b = el('button', 'ghost-btn small', c);
  b.onclick = () => ($('#ai-inst').value = c);
  $('#ai-chips').append(b);
}
$('#ai-run').onclick = () => {
  const id = $('#ai-field').value;
  const ta = $('#' + id);
  const inst = $('#ai-inst').value.trim();
  const status = $('#ai-status');
  if (!inst) return (status.textContent = 'Say what should change first.');
  if (!ta.value.trim()) return (status.textContent = 'That field is empty – write something first, or use Generate.');
  const model = learnCandidates(state.models, pref('helperModel'), state.settings.model, { anywhere: true })[0] || state.settings.model;
  if (!canCallModel(state.settings, state.models, model)) return (status.textContent = 'Pick a model you can use first (an API key, your own endpoint or a model on the phone).'); // decision 391
  const before = ta.value;
  $('#ai-run').disabled = true;
  status.textContent = 'Rewriting…';
  let out = '';
  const run = (aiRun = { handle: null });
  run.handle = streamJob(state.settings, state.models, { model, sessionId: 'card-edit', temperature: 0.6, kind: 'helper', messages: [{ role: 'system', content: AI_SYSTEM }, { role: 'user', content: `Character: ${$('#pe-name').value.trim() || 'unnamed'}\nField: ${$('#ai-field').selectedOptions[0].textContent}\n\nCurrent text:\n${before}\n\nInstruction: ${inst}` }] }, {
    onContent: (t) => (out += t),
    onReasoning: () => {},
    onDone: (why) => {
      if (aiRun !== run) return;
      $('#ai-run').disabled = false;
      if (cutOff(why)) return (status.textContent = `Failed: ${cutWords(why)}`);
      const text = out.trim().replace(/^```\w*\n?|\n?```$/g, '');
      if (!text) return (status.textContent = 'The model sent nothing back.');
      aiPrev = { id, text: before };
      ta.value = text;
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      $('#ai-undo').hidden = false;
      status.textContent = 'Done – check it, then Save. Not right? Undo.';
    },
    onError: (e) => {
      if (aiRun !== run) return;
      $('#ai-run').disabled = false;
      status.textContent = 'Failed: ' + e.message;
    },
  });
};
$('#ai-undo').onclick = () => {
  if (!aiPrev) return;
  $('#' + aiPrev.id).value = aiPrev.text;
  aiPrev = null;
  $('#ai-undo').hidden = true;
  $('#ai-status').textContent = 'Restored.';
};
