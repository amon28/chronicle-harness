// The message box: slash commands, snippets, attachments, and the model picker.
import { PHONE_AGENTS } from '../phoneagents.js';
import { agentOfModel } from '../phoneagents.js';
import { isAgentModel, listModels, setModelRoutes } from '../api.js';
import { withOwnContext } from '../modelcaps.js';
import { saveSettings, cache } from '../store.js';
import { readAttachment, scanAttachments, scanFile, pdfBytesToText, fmtBytes, approxTokens, MAX_FILE_BYTES } from '../files.js';
import { SCAN_MAX_PAGES, SCAN_PAGE_TOKENS, looksScanned, parsePages, pageRanges, scanCost, scanPresets } from '../scanpdf.js';
import { modelPrice } from '../usage.js';
import { canReadClipboardImages, clipboardHasImage, filesFromBase64, readClipboardImages } from '../clip.js';
import { pricesAsOf } from '../claudeprices.js';
import { isFree, isContributor, replacementFor, trackNewModels } from '../models.js';
import { DEFAULT_SNIPPETS, applySnippet } from '../snippets.js';
import { projectCommands } from '../projectfiles.js';
import { looksText, bytesToText } from '../sandbox.js';
import { canUseCamera, cameraError, folderFileAttachment, recordVideo, takePhoto, videoAttachment } from '../camera.js';
import { canPickForChat, pickForChat } from '../phonefolder.js';
import { workDir, readFile as readChatFile } from '../shellfs.js';
import { canUseShell, shellStatus } from '../shell.js';
import { getPrompt, listPrompts, serverOffers, slug } from '../mcp.js';
import { anchorPopover, guardBack, guardForm, newChat, openDrawer, openSheet, persist, placeAbove } from './chatlist.js';
import { comes, waitsFor } from './sides.js';
import { $, appMode, chatPersona, convIsRp, currentModel, effortOptions, el, enabledTools, fmtTokens, groupMembers, hooks, isGroup, personas, pref, rpPersonaFlag, state, supportsImages, toast, toolsOn, uid, userName } from './core.js';
import { avatarEl } from '../personas.js';
import { autoGrow, impersonate, input, send } from './engine.js';
import { modHost } from './modhost.js';
import { askText, chooseOne, confirmSheet } from './choose.js';
import { openSettings } from './settings.js';
import { fillPresetPage } from './rppresets-ui.js';
import { setupFence } from './fence.js';
import { loadWs, openFiles, openWsFile, setPreviewButton, setViewing, wsMem } from './extras.js';
import { renderMessages, updateContextChip } from './render.js';
import { speedSwitch } from '../speedswitch.js';
import { mapEffort } from '../ccmodels.js';
import './ccmodels-ui.js';
import './phoneagent-ui.js';

// ---------- slash menu ----------
let slashSel = 0;
// ready-made questions of your MCP servers (their "prompts", decision 620): read once a run from each, when "/" is typed
const promptsAsked = new Set();
const mcpPrompts = [];
function serverPrompts() {
  const on = (sv) => sv.enabled !== false && serverOffers(sv, 'prompts');
  for (const sv of state.settings.mcpServers.filter((x) => on(x) && !promptsAsked.has(x.id))) {
    promptsAsked.add(sv.id);
    listPrompts(sv)
      .then((list) => {
        mcpPrompts.push(...list.slice(0, 50).map((p) => ({ id: `mcp_${sv.id}_${p.name}`, cmd: `${slug(sv.name)}-${p.name}`.replace(/[^\w-]+/g, '-').slice(0, 60), title: `🔌 ${String(p.description || p.title || p.name).replace(/\s+/g, ' ').slice(0, 120)}`, text: '', prompt: { server: sv.id, name: p.name, args: (p.arguments || []).slice(0, 8) } })));
        if (!$('#slash-menu').hidden) updateSlash();
      })
      .catch(() => {}); // its tools said already that it cannot be reached
  }
  return mcpPrompts.filter((p) => state.settings.mcpServers.some((sv) => sv.id === p.prompt.server && sv.enabled !== false));
}
/** Asks for what the prompt needs and puts its text into the message box: you read it and send it. */
async function fillPrompt({ server, name, args }) {
  const sv = state.settings.mcpServers.find((x) => x.id === server);
  const conv = state.current;
  input.value = '';
  autoGrow();
  const values = {};
  for (const a of args) {
    const v = await askText(`${sv.name}: ${a.title || a.name}`, '', { hint: `${a.description || ''}${a.required ? '' : ' (may stay empty)'}`.trim(), ok: 'Next' });
    if (v === null) return;
    if (v.trim()) values[a.name] = v;
    else if (a.required) return toast(`“${a.title || a.name}” is needed for this one`);
  }
  try {
    const text = await getPrompt(sv, name, values);
    if (state.current !== conv) return;
    input.value = input.value.trim() ? `${input.value.trimEnd()}\n\n${text}` : text;
    autoGrow();
    hooks.updateSend?.();
    input.focus();
  } catch (e) {
    toast(e.message, 5000);
  }
}
function slashMatches() {
  const v = input.value;
  const m = v.match(/^\/([\w-]*)$/) || v.match(/^\/([\w-]*)\s/);
  if (!m || (v.includes(' ') && !v.match(/^\/[\w-]*$/))) return null;
  const q = m[1].toLowerCase();
  const builtins = [{ id: 'b_imp', cmd: 'impersonate', title: `Write my next message (as ${userName()})`, text: '', builtin: 'impersonate' }, { id: 'b_compact', cmd: 'compact', title: 'Summarize older messages now (add what the summary must keep)', text: '', modCmd: true }, { id: 'b_voice', cmd: 'voice', title: 'Voice mode: talk and listen, hands-free (or hold the mic)', text: '', modCmd: true }, { id: 'b_polish', cmd: 'polish', title: 'Tidy my message (spelling, grammar, flow) before I send it', text: '', modCmd: true }, { id: 'b_guide', cmd: 'guide', title: 'Steer the next reply without saying anything (e.g. /guide she finally tells the truth)', text: '', modCmd: true }, { id: 'b_imagine', cmd: 'imagine', title: 'Make an image on this phone (on-device model, offline)', text: '', modCmd: true }, { id: 'b_learn', cmd: 'learn', title: 'Learn from what I corrected in this chat: proposes a rule, memory or skill edit to approve', text: '', modCmd: true }, { id: 'b_cards', cmd: 'cards', title: 'My flashcards: practise what is due today', text: '', modCmd: true }, { id: 'b_council', cmd: 'council', title: 'Ask several models the same question and get one answer made of theirs', text: '', modCmd: true }, { id: 'b_recap', cmd: 'recap', title: 'What happened in my chats lately: topics, decisions, open ends, “previously on…”', text: '', modCmd: true }, { id: 'b_btw', cmd: 'btw', title: 'Side chat: ask about this chat beside it – it can look things up, nothing is added (works while a reply runs)', text: '', modCmd: true }];
  if (toolsOn(state.current)) builtins.push({ id: 'b_plan', cmd: 'plan', title: state.current?.planMode ? 'Turn plan mode off' : 'Plan first: nothing changes until you approve', text: '', builtin: 'plan' });
  if (toolsOn(state.current)) builtins.push({ id: 'b_goal', cmd: 'goal', title: 'Keep working until this is done (/goal off to drop)', text: '', modCmd: true });
  // decision 611: /review reads what changed; the snippet of that name still takes pasted code, so the two are one line
  if (state.current && hooks.ownReview?.(state.current)) builtins.push({ id: 'b_review', cmd: 'review', title: 'Look for mistakes in what changed (or: /review commit, /review a-branch, /review then pasted code)', text: '', modCmd: true });
  if (toolsOn(state.current) && !convIsRp(state.current) && !isGroup(state.current) && !hooks.ccShown?.()) builtins.push({ id: 'b_best', cmd: 'best', title: 'Do a task 2 or 3 times in copies of this chat, compare, take the best (e.g. /best 2 fix the login test) – costs that many replies', text: '', modCmd: true });
  const modCmds = modHost.commands(convIsRp(state.current)).map((c) => ({ id: 'mod_' + c.mod + '_' + c.cmd, cmd: c.cmd, title: c.title, text: '', modCmd: true }));
  // project commands from the chat's workspace (.chronicle/commands/*.md, .claude/commands/*.md)
  const ws = state.current && wsMem.get(state.current.id);
  if (state.current && !ws) loadWs(state.current.id).catch(() => {});
  const proj = projectCommands(ws?.files, (b) => (looksText(b) ? bytesToText(b) : null)).map((c) => ({ id: 'p_' + c.cmd, cmd: c.cmd, title: '📁 ' + c.title, text: '', modCmd: true }));
  const recs = (hooks.recipeNames?.() || []).filter((r) => !proj.some((p) => p.cmd === r.name)).map((r) => ({ id: 'r_' + r.name, cmd: r.name, title: '🧪 ' + (r.description || 'Recipe'), text: '', modCmd: true }));
  const review = builtins.some((b) => b.id === 'b_review') && !proj.some((p) => p.cmd === 'review');
  const ours = [...builtins.filter((b) => b.id !== 'b_review' || review), ...proj, ...recs, ...state.settings.snippets.filter((x) => !proj.some((p) => p.cmd === x.cmd) && !(review && x.cmd === 'review')), ...modCmds, ...serverPrompts()];
  // a Claude Code chat: Claude Code's own commands too, each marked; where Chronicle has one of the same name, both are
  // listed and Chronicle's is marked as well (decision 173)
  const shown = hooks.ccShown?.();
  const cc = shown ? hooks.agentCommands?.(hooks.phoneAgentOf?.(state.current)?.id || (shown.source === 'claudecode' ? '' : agentOfModel(shown.id)?.id)) || [] : [];
  // Codex calls a skill as $name (decision 643)
  const ccItems = cc.map((c) => ({ id: 'cc_' + c.name, cmd: c.name.replace(/^\$/, ''), lead: c.name.startsWith('$') ? '$' : '/', title: c.description + (c.hint ? ` (${c.hint})` : ''), text: '', cc: true }));
  const names = new Set(ccItems.map((c) => c.cmd.toLowerCase()));
  for (const o of ours) if (names.has(o.cmd.toLowerCase())) o.chronicle = true;
  const all = [];
  for (const o of ours) {
    all.push(o);
    const twin = ccItems.find((c) => c.cmd.toLowerCase() === o.cmd.toLowerCase());
    if (twin) all.push(twin); // right under Chronicle's, so the two are seen together
  }
  all.push(...ccItems.filter((c) => !all.includes(c)));
  // the command you typed, then those that begin so, then those only described with it: Enter takes the first (decision 650)
  const rank = (s) => (s.cmd.toLowerCase() === q ? 0 : s.cmd.toLowerCase().startsWith(q) ? 1 : s.title.toLowerCase().includes(q) ? 2 : 3);
  return all
    .map((s) => [rank(s), s])
    .filter(([r]) => r < 3)
    .sort((a, b) => a[0] - b[0])
    .map(([, s]) => s);
}
function hideSlash() {
  $('#slash-menu').hidden = true;
}
function updateSlash() {
  const menu = $('#slash-menu');
  const list = slashMatches();
  if (!list) return updateMentions();
  menu.innerHTML = '';
  slashSel = Math.min(slashSel, Math.max(0, list.length - 1));
  list.slice(0, hooks.ccShown?.() ? 13 : 9).forEach((s, i) => {
    const b = el('button', 'slash-item' + (i === slashSel ? ' sel' : ''));
    // whose command it is, at the start of its description – the columns stay where every other row has them
    const title = el('span', 'slash-title');
    if (s.cc) title.append(el('span', 'slash-tag cc', hooks.phoneAgentOf?.(state.current)?.name || 'Claude Code'), ' ');
    else if (s.chronicle) title.append(el('span', 'slash-tag', 'Chronicle'), ' ');
    title.append(s.title + (s.send ? ' ⏎' : ''));
    b.append(el('span', 'slash-cmd', (s.lead || '/') + s.cmd), title);
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => pickSnippet(s);
    menu.append(b);
  });
  const manage = el('button', 'slash-item manage', '⚡ Manage snippets…');
  manage.onmousedown = (e) => e.preventDefault();
  manage.onclick = () => {
    hideSlash();
    openSnippets();
  };
  menu.append(manage);
  menu.hidden = false;
}
function pickSnippet(s) {
  hideSlash();
  if (s.prompt) return fillPrompt(s.prompt);
  if (s.cc) {
    // Claude Code's command: it goes to Claude Code as it is, past a Chronicle command of the same name
    input.value = `${s.lead || '/'}${s.cmd} `;
    if (s.lead !== '$') input.dataset.ccCmd = s.cmd;
    autoGrow();
    return input.focus();
  }
  if (s.modCmd) {
    input.value = `/${s.cmd} `;
    autoGrow();
    return input.focus();
  }
  if (s.builtin === 'plan') {
    input.value = '';
    autoGrow();
    return hooks.togglePlanMode?.();
  }
  if (s.builtin === 'impersonate') {
    input.value = '';
    return impersonate();
  }
  const rest = input.value.replace(/^\/[\w-]*\s?/, '');
  if (s.send) {
    input.value = applySnippet(s, rest);
    return send();
  }
  // insert the template; put the cursor where {{text}} was
  const filled = s.text.includes('{{text}}') ? s.text.replace(/\{\{text\}\}/g, () => rest) : s.text + (rest ? '\n\n' + rest : '\n\n'); // decision 512: taken as written
  input.value = filled;
  const pos = s.text.includes('{{text}}') ? s.text.indexOf('{{text}}') + rest.length : filled.length;
  input.focus();
  input.setSelectionRange(pos, pos);
  autoGrow();
}
input.addEventListener('keydown', (e) => {
  if ($('#slash-menu').hidden) return;
  const items = [...$('#slash-menu').querySelectorAll('.slash-item:not(.manage)')];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    updateSlash();
  } else if ((e.key === 'Enter' || e.key === 'Tab') && items[slashSel]) {
    e.preventDefault();
    e.stopImmediatePropagation();
    items[slashSel].click();
  } else if (e.key === 'Escape') hideSlash();
}, true);
input.addEventListener('blur', () => setTimeout(() => document.activeElement !== input && hideSlash(), 150)); // a redraw elsewhere can blur it for a moment

// ---------- @mention suggestions: call a persona into this chat ----------
function mentionQuery() {
  const pos = input.selectionStart ?? input.value.length;
  const m = input.value.slice(0, pos).match(/(?:^|\s)@([\p{L}\p{N}_./-]*)$/u);
  return m ? { q: m[1].toLowerCase(), start: pos - m[1].length - 1, end: pos } : null;
}
function updateMentions() {
  const menu = $('#slash-menu');
  const mq = state.current && mentionQuery();
  if (!mq) return hideSlash();
  const rp = convIsRp(state.current);
  const inChat = isGroup() ? groupMembers() : [chatPersona()];
  const others = personas().filter((p) => rpPersonaFlag(p) === rp && !inChat.some((x) => x.id === p.id));
  const list = mq.q.includes('/') || mq.q.includes('.') ? [] : [...inChat.map((p) => [p, true]), ...others.map((p) => [p, false])].filter(([p]) => !mq.q || p.name.toLowerCase().includes(mq.q));
  // workspace files: @path attaches the file's text to the message (like Claude Code)
  const ws = wsMem.get(state.current.id);
  if (!ws) loadWs(state.current.id).then(() => mentionQuery() && updateMentions()).catch(() => {});
  const files = Object.keys(ws?.files || {})
    .filter((f) => !f.startsWith('.out/') && (!mq.q || f.toLowerCase().includes(mq.q)))
    .sort((a, b) => (a.toLowerCase().startsWith(mq.q) ? 0 : 1) - (b.toLowerCase().startsWith(mq.q) ? 0 : 1) || a.length - b.length)
    .slice(0, mq.q ? 6 : 4);
  if (!list.length && !files.length) return hideSlash();
  menu.innerHTML = '';
  slashSel = Math.min(slashSel, list.length + files.length - 1);
  const fileBtns = files.map((f, j) => {
    const i = list.slice(0, 8).length + j;
    const b = el('button', 'slash-item mention-item' + (i === slashSel ? ' sel' : ''));
    b.append(el('span', 'slash-cmd', '📄 @' + f), el('span', 'slash-title', 'attach this file'));
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      const tag = '@' + f + ' ';
      input.value = input.value.slice(0, mq.start) + tag + input.value.slice(mq.end);
      const pos = mq.start + tag.length;
      hideSlash();
      input.focus();
      input.setSelectionRange(pos, pos);
      autoGrow();
    };
    return b;
  });
  list.slice(0, 8).forEach(([p, member], i) => {
    const b = el('button', 'slash-item mention-item' + (i === slashSel ? ' sel' : ''));
    b.append(avatarEl(p.avatar, 22), el('span', 'slash-cmd', '@' + p.name), el('span', 'slash-title', member ? (isGroup() ? 'in this group' : 'this chat') : 'replies once, as a guest'));
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => {
      const tag = '@' + p.name.split(/\s+/)[0] + ' ';
      input.value = input.value.slice(0, mq.start) + tag + input.value.slice(mq.end);
      const pos = mq.start + tag.length;
      hideSlash();
      input.focus();
      input.setSelectionRange(pos, pos);
      autoGrow();
    };
    menu.append(b);
  });
  menu.append(...fileBtns);
  menu.hidden = false;
}

// ---------- quick-reply bar: snippets shown as buttons above the message box ----------
function renderQuickBar() {
  const bar = $('#quick-bar');
  if (!bar) return;
  const items = (state.settings.snippets || []).filter((s) => s.bar === 'all' || s.bar === appMode);
  bar.innerHTML = '';
  for (const s of items) {
    const b = el('button', 'chip quick-reply', s.title || '/' + s.cmd);
    b.title = s.send ? 'Sends right away' : 'Puts it in the box';
    b.onclick = () => {
      input.value = applySnippet(s, input.value);
      input.dispatchEvent(new Event('input'));
      if (s.send) $('#send-btn').click();
      else input.focus();
    };
    bar.append(b);
  }
  bar.hidden = !items.length;
}
hooks.renderQuickBar = renderQuickBar;
// ---------- snippets manager ----------
let snipDraft = null;
function openSnippets() {
  renderQuickBar();
  const list = $('#snip-list');
  list.innerHTML = '';
  for (const s of state.settings.snippets) {
    const b = el('button', 'persona-item');
    b.append(el('span', 'slash-cmd big', '/' + s.cmd));
    const t = el('div', 'persona-text');
    t.append(el('div', 'persona-title', s.title + (s.send ? ' · sends right away' : '') + (s.bar ? ' · on the bar' : '')), el('div', 'persona-desc', s.text.replace(/\s+/g, ' ').slice(0, 90)));
    b.append(t, el('span', 'chev', '›'));
    b.onclick = () => editSnippet(s);
    list.append(b);
  }
  $('#snip-editor').hidden = true;
  $('#snip-main').hidden = false;
  openDrawer(false);
  openSheet('#snippets-sheet', true);
}
function editSnippet(s) {
  snipDraft = s ? { ...s } : { id: 's_' + uid().slice(0, 8), cmd: '', title: '', text: '{{text}}', send: false };
  $('#snip-cmd').value = snipDraft.cmd;
  $('#snip-title').value = snipDraft.title;
  $('#snip-text').value = snipDraft.text;
  $('#snip-send').checked = !!snipDraft.send;
  $('#snip-bar').value = snipDraft.bar || '';
  $('#snip-delete').hidden = !s;
  $('#snip-main').hidden = true;
  $('#snip-editor').hidden = false;
  guardForm($('#snip-editor'));
}
$('#snip-new').onclick = () => editSnippet(null);
guardBack('#snip-back', '#snip-editor', openSnippets);
/** Commands the app takes before a snippet: one of that name never ran (decision 650). /review and /best go to the snippet. */
const APP_COMMANDS = ['impersonate', 'compact', 'voice', 'polish', 'unpolish', 'guide', 'imagine', 'learn', 'cards', 'council', 'recap', 'btw', 'plan', 'goal'];
$('#snip-save').onclick = () => {
  const cmd = $('#snip-cmd').value.trim().replace(/^\//, '').replace(/[^\w-]/g, '');
  if (!cmd) return toast('Give it a command name, e.g. "fix"');
  if (state.settings.snippets.some((x) => x.cmd.toLowerCase() === cmd.toLowerCase() && x.id !== snipDraft.id)) return toast(`/${cmd} already exists`);
  if (APP_COMMANDS.includes(cmd.toLowerCase())) return toast(`/${cmd} is a command of the app – give yours another name`, 4000);
  const text = $('#snip-text').value;
  if (!text.trim()) return toast('Write the snippet text');
  const s = { ...snipDraft, cmd, title: $('#snip-title').value.trim() || cmd, text, send: $('#snip-send').checked, bar: $('#snip-bar').value || undefined };
  const i = state.settings.snippets.findIndex((x) => x.id === s.id);
  if (i >= 0) state.settings.snippets[i] = s;
  else state.settings.snippets.push(s);
  saveSettings(state.settings);
  openSnippets();
};
$('#snip-delete').onclick = async () => {
  const { id, cmd } = snipDraft;
  if (!(await confirmSheet(`Delete the snippet /${cmd}?`, 'Its text goes. This cannot be undone.'))) return;
  state.settings.snippets = state.settings.snippets.filter((x) => x.id !== id);
  saveSettings(state.settings);
  openSnippets();
};
$('#snip-restore').onclick = () => {
  let n = 0;
  for (const d of DEFAULT_SNIPPETS) if (!state.settings.snippets.some((x) => x.id === d.id || x.cmd === d.cmd)) (state.settings.snippets.push({ ...d }), n++);
  saveSettings(state.settings);
  toast(n ? `Restored ${n} snippet${n > 1 ? 's' : ''}` : 'All default snippets are there');
  openSnippets();
};
$('#settings-snippets').onclick = openSnippets;
input.addEventListener('keydown', (e) => {
  // Enter sends on hardware keyboards; on touch devices Enter inserts a newline.
  if (e.key === 'Enter' && !e.shiftKey && !fence.takesEnter() && (pref('enterSends') || !matchMedia('(pointer: coarse)').matches)) {
    e.preventDefault();
    $('#send-btn').click(); // (with its rule for a second tap)
  }
});
$('#drawer-new').onclick = () => {
  newChat({ focus: true });
  openDrawer(false);
};

// ---------- attachments ----------
let attaching = 0;
// the paperclip opens a small menu of quick actions (like Chub's ⋮ by the message box)
$('#attach-btn').onclick = () => {
  $('#cmp-impersonate').hidden = !state.current?.messages?.some((m) => !m.greeting);
  $('#cmp-photo').hidden = $('#cmp-video').hidden = !canUseCamera();
  openSheet('#compose-menu', true);
  anchorPopover('#compose-menu', () => placeAbove($('#compose-menu .sheet-card'), $('#attach-btn'), 264));
};
const closeCompose = () => openSheet('#compose-menu', false);
// ``` sits deep in a phone keyboard's symbols: the same box from here, around what is selected (decision 623)
$('#cmp-code').onclick = () => {
  closeCompose();
  fence.insert();
};
/**
 * What the note on a file in the chat's folder may promise (decision 275): canUseShell() only says the Linux plugin is
 * there – Linux may not be installed, and the chat may not have the shell tool (Settings › Tools & agent, tools on).
 * → { hasLinux, shellOn }
 */
async function linuxReach(conv) {
  if (!canUseShell()) return { hasLinux: false, shellOn: false };
  const st = await shellStatus().catch(() => null);
  const hasLinux = !!st?.installed;
  return { hasLinux, shellOn: hasLinux && toolsOn(conv) && !!enabledTools(conv).shell };
}
// one item for any file (decision 262): on the phone its own picker – a file up to the attachment limit is attached as
// before (a picture stays a picture), a bigger one (a video, a big archive) is copied by Android into the chat's folder
// in Linux, never through the app's memory, and the message carries where it is. Elsewhere the browser's picker.
$('#cmp-attach').onclick = () => attachFrom(false);
// decision 567: Android's file picker lists Drive and the folders but not the gallery; its photo picker has the phone's
// pictures and albums, and Google Photos where that is set up
$('#cmp-gallery').onclick = () => attachFrom(true);
/** What is picked or recorded goes into the chat's own folder: not before the chat you came back to is there (decision 750). */
const stillOpening = () => waitsFor(state.current) && (toast('Your chat is being opened – try again in a moment'), true);
async function attachFrom(photos) {
  closeCompose();
  if (stillOpening()) return;
  if (!canPickForChat()) return $(photos ? '#photo-input' : '#file-input').click();
  if (!state.current) newChat();
  const conv = state.current;
  const over = comes(conv);
  const mb = (n) => (n / 1048576).toFixed(n < 10485760 ? 1 : 0) + ' MB';
  try {
    const got = await pickForChat(`${workDir(conv.id)}/uploads`, { photos, inline: MAX_FILE_BYTES, onProgress: (done, total, name) => toast(`Copying ${name || 'it'} into the chat's folder… ${mb(done)}${total > 0 ? ` of ${mb(total)}` : ''}`, 4000) });
    if (!got.length) return; // (you may be in another chat by now: they are for the one you picked them in, decision 750)
    const small = got.filter((f) => !f.copied).map((f) => new File([f.data], f.name, { type: f.mime || '' }));
    const big = got.filter((f) => f.copied);
    const reach = big.length ? await linuxReach(conv) : null;
    const placed = [];
    for (const f of big) placed.push(...((await bigScan(conv, f)) || [folderFileAttachment({ name: f.name, size: f.size }, reach)]));
    putInto(conv, placed);
    if (big.length) {
      renderAttachments();
      toast(`${big.map((f) => `${f.name} (${mb(f.size)})`).join(', ')} ${big.length === 1 ? 'is' : 'are'} in this chat's folder (uploads/)`, 4500);
    }
    if (small.length) await attachFiles(small, conv);
  } catch (e) {
    toast(e?.message || String(e), 5000);
  } finally {
    over();
  }
}
/** Files and videos that are in this chat's own folder: attached there, wherever you are by now. Another chat cannot open them. */
function putInto(conv, list) {
  if (state.current === conv) state.pending.push(...list);
  else if (list.length && !hooks.keepAttached?.(conv, ...list)) toast('The big file stays in the chat you left – attach it here again', 4000);
}
// the camera (decision 229): a photo is attached like a picked picture; a video is recorded into the chat's folder
$('#cmp-photo').onclick = async () => {
  closeCompose();
  const conv = state.current;
  const over = comes(conv);
  try {
    const f = await takePhoto();
    if (f) await attachFiles([f], conv || state.current); // (a notification can have opened another chat meanwhile: decision 750)
  } catch (e) {
    const why = cameraError(e);
    if (why) toast(why, 4000);
  } finally {
    over();
  }
};
$('#cmp-video').onclick = async () => {
  closeCompose();
  if (stillOpening()) return;
  if (!state.current) newChat();
  const conv = state.current;
  const over = comes(conv);
  try {
    const v = await recordVideo(conv.id);
    if (!v) return;
    const att = videoAttachment(v, { hasLinux: (await linuxReach(conv)).hasLinux });
    putInto(conv, [att]);
    renderAttachments(); // the chip says it is there: no toast over it (decision 264)
  } catch (e) {
    const why = cameraError(e);
    if (why) toast(why, 4500);
  } finally {
    over();
  }
};
$('#cmp-impersonate').onclick = () => (closeCompose(), impersonate());
$('#file-input').onchange = $('#photo-input').onchange = async (e) => {
  const picked = [...e.target.files];
  e.target.value = '';
  attachFiles(picked);
};
/** Can the model of this chat be given pictures? (An agent on a PC takes text only.) */
const seesPictures = (conv) => (conv?.acp && !conv.acp.cc ? false : !!hooks.ccShown?.() || supportsImages(hooks.chatModel()));
/**
 * A scanned PDF (decision 614): its pages are pictures. Asks which ones to send, with what they cost, and makes them.
 * → the attachments, or [] when you closed the question.
 */
async function askScan(conv, scan) {
  const n = scan.pageCount;
  const cc = hooks.ccShown?.();
  const m = cc || hooks.chatModel();
  const tools = !conv || toolsOn(conv);
  const what = scan.chars ? `Its ${n} pages hold almost no text (${scan.chars} characters)` : n === 1 ? 'Its page is a picture, with no text in it' : `Its ${n} pages are pictures, with no text in them`;
  if (!seesPictures(conv)) {
    const pick = await chooseOne(
      `${scan.name} is a scan`,
      [
        ...(scan.chars ? [{ label: 'Attach its text only', value: 'text', sub: 'The little there is' }] : []),
        ...(tools ? [{ label: 'Attach the file anyway', value: 'file', sub: 'The assistant can work on it with its tools, e.g. install text recognition in Linux' }] : []),
        ...(conv?.acp ? [] : [{ label: 'Pick another model…', value: 'model', sub: 'One with the vision badge – then attach the file again' }]),
      ],
      `${what}. ${conv?.acp ? 'This agent takes text only' : `${m?.name || 'This model'} can't see pictures`}, and the app has no text recognition of its own.`,
    );
    if (pick === 'text') return [scanTextFile(scan)];
    if (pick === 'file') return [scanFile(scan)];
    if (pick === 'model') openModels();
    return [];
  }
  const price = cc ? 0 : modelPrice(state.models, m?.id).p.input?.price;
  const ctx = m?.limit?.context;
  const fits = (k) => (ctx && k * SCAN_PAGE_TOKENS > ctx * 0.8 ? ' – may not fit this model’s memory' : '');
  const label = (k) => (k === n ? (n === 1 ? 'Attach the page' : `All ${n} pages`) : `The first ${k} pages`);
  const pick = await chooseOne(
    `${scan.name} is a scan`,
    [
      ...scanPresets(n).map((k) => ({ label: label(k), value: k, sub: scanCost(k, price) + fits(k) })),
      ...(n > 1 ? [{ label: 'Choose pages…', value: 'some', sub: `Like 1-3, 7 – at most ${SCAN_MAX_PAGES} at a time` }] : []),
      ...(scan.chars ? [{ label: 'Attach its text only', value: 'text', sub: 'The little there is' }] : []),
    ],
    `${what}, so the model gets them as pictures. Pictures go along with your newest two messages that have some, so they count more than once.`,
  );
  if (pick === null) return [];
  if (pick === 'text') return [scanTextFile(scan)];
  let pages = pick === 'some' ? null : Array.from({ length: pick }, (_, i) => i + 1);
  let typed = '';
  let hint = `Pages 1 to ${n}, each about ${SCAN_PAGE_TOKENS.toLocaleString('en-US')} tokens.`;
  while (!pages) {
    typed = await askText('Which pages?', typed, { hint, placeholder: '1-3, 7', ok: 'Attach' });
    if (typed === null) return [];
    try {
      pages = parsePages(typed, n);
    } catch (e) {
      hint = e.message; // asked again, with what was wrong
    }
  }
  return scanAttachments(scan, pages, { onPage: (i, of) => of > 1 && toast(`Drawing page ${i} of ${of}…`, 4000) }).then((list) => {
    toast(`${scan.name}: page${pages.length === 1 ? '' : 's'} ${pageRanges(pages)} attached, ${fmtBytes(list.reduce((s, a) => s + (a.kind === 'image' ? a.bytes.length : 0), 0))}`, 2500);
    return list;
  });
}
const scanTextFile = (scan) => ({ kind: 'file', name: scan.name, size: scan.size, lang: '', text: scan.text, note: `PDF, ${scan.pageCount} pages, mostly pictures – only its text`, truncated: false, ...(scan.inFolder ? {} : { bytes: scan.bytes, textCopy: true }) });
/** A PDF too big to attach that is a scan (most are over 10 MB): read from the chat's folder, where Android put it. → attachments, or null */
async function bigScan(conv, f) {
  if (!/\.pdf$/i.test(f.name) || f.size > 80 * 1024 * 1024) return null;
  try {
    const bytes = await readChatFile(workDir(conv.id), `uploads/${f.name}`);
    const r = await pdfBytesToText(bytes.slice(), 4000);
    if (!looksScanned(r.chars, r.pagesRead)) return null;
    const list = await askScan(conv, { name: f.name, size: f.size, bytes, pageCount: r.pageCount, chars: 0, text: '', inFolder: true });
    return list.length ? list : null; // closed: the file is in the folder all the same
  } catch {
    return null; // not a PDF pdf.js can open: the plain note about the file
  }
}
/** conv: the chat they are for (reading a big one takes a moment). */
export async function attachFiles(picked, conv = state.current) {
  const errors = [];
  const over = comes(conv); // (also when nothing else was done in it yet)
  attaching++;
  renderAttachments();
  for (const f of picked) {
    try {
      // a binary data file is refused only in a chat without tools: with them it goes to the workspace (decision 275)
      const att = await readAttachment(f, { allowImages: !!hooks.ccShown?.() || supportsImages(hooks.chatModel()), tools: !conv || toolsOn(conv), scans: true });
      const list = att.kind === 'scan' ? await askScan(conv, att) : [att];
      // you went to another chat meanwhile: it waits in the chat it was picked for (decision 603)
      if (state.current === conv || !hooks.keepAttached?.(conv, ...list)) state.pending.push(...list);
    } catch (err) {
      errors.push(err.message || `Could not read ${f.name}`);
    }
    renderAttachments();
  }
  if (errors.length) toast(errors.join('\n'), 3500 + 1500 * errors.length);
  attaching--;
  over();
  renderAttachments();
}

// ---------- pasting pictures ----------
// 1. the paste event (long-press › Paste, keyboards that hand over pictures, Ctrl+V on a computer)
$('#input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  attachFiles(files);
});
// 1b. a picture the keyboard sends straight into the box (Gboard's clipboard history, stickers, GIFs) – see OcmWebView
globalThis.__ocmCommit = (mime, base64) => attachFiles(filesFromBase64([{ mime, base64 }]));
// 2. the phone's clipboard: when it holds a picture (just copied), offer to paste it
let clipStamp = 0;
let clipDismissed = 0;
async function offerClipboardImage() {
  const bar = $('#clip-offer');
  const { has, stamp } = await clipboardHasImage();
  const fresh = has && stamp !== clipDismissed;
  bar.hidden = !fresh;
  clipStamp = stamp;
}
$('#clip-paste').onclick = async () => {
  $('#clip-offer').hidden = true;
  clipDismissed = clipStamp;
  try {
    const files = await readClipboardImages();
    if (!files.length) return toast('No picture on the clipboard');
    attachFiles(files);
  } catch (e) {
    toast(e.message || 'Could not paste the picture');
  }
};
$('#clip-x').onclick = () => {
  clipDismissed = clipStamp;
  $('#clip-offer').hidden = true;
};
if (canReadClipboardImages()) {
  $('#input').addEventListener('focus', offerClipboardImage);
  document.addEventListener('visibilitychange', () => !document.hidden && offerClipboardImage());
  setTimeout(offerClipboardImage, 1500);
}

function fileChip(f, onRemove) {
  const chip = el('div', 'file-chip');
  const ext = f.name.includes('.') ? f.name.split('.').pop() : 'txt';
  chip.append(el('span', 'file-icon', (f.zip ? 'zip' : f.note?.startsWith('PDF') ? 'pdf' : ext).slice(0, 4).toUpperCase()));
  const info = el('div', 'file-info');
  info.append(el('div', 'file-name', f.name));
  const meta = [f.note || (f.size != null ? fmtBytes(f.size) : ''), f.zip ? 'extracted to workspace' : `~${approxTokens(f.text).toLocaleString()} tokens`, f.truncated && !f.zip ? 'truncated' : '']
    .filter(Boolean)
    .join(' · ');
  info.append(el('div', 'file-meta', meta));
  chip.append(info);
  if (onRemove) {
    const x = el('button', 'file-x', '×');
    x.setAttribute('aria-label', `Remove ${f.name}`);
    x.onclick = onRemove;
    chip.append(x);
  } else {
    chip.onclick = () => (f.zip ? openFiles() : openFilePreview(f));
  }
  return chip;
}

async function openFilePreview(f) {
  if (f.inWorkspace && state.current) {
    const w = await loadWs(state.current.id);
    if (w.files[f.inWorkspace]) return openWsFile(f.inWorkspace);
  }
  // older messages: only the extracted text was kept
  setViewing({ name: f.note?.startsWith('PDF') ? f.name.replace(/\.pdf$/i, '') + '.txt' : f.name, bytes: new TextEncoder().encode(f.text || '') });
  $('#preview-actions').hidden = false;
  $('#preview-delete').hidden = true;
  setPreviewButton(f.name);
  $('#preview-img').hidden = true;
  $('#preview-body').hidden = false;
  $('#preview-title').textContent = f.name;
  $('#preview-body').textContent = f.text.length > 60000 ? f.text.slice(0, 60000) + '\n\n… (preview cut off)' : f.text;
  openSheet('#preview-sheet', true);
}

/** Words quoted from the chat, waiting to go with your message (decision 609). */
function quoteChip(q, onRemove) {
  const chip = el('div', 'file-chip quote-chip');
  if (q.src) {
    // an element you pointed at in the page preview (decision 615)
    const img = el('img', 'quote-pic');
    img.src = q.src;
    img.alt = '';
    chip.append(img);
  }
  chip.append(el('div', 'quote-text', (q.label || q.text).replace(/\s+/g, ' ').slice(0, 200)));
  chip.title = q.text.slice(0, 1000);
  const x = el('button', 'file-x', '×');
  x.setAttribute('aria-label', 'Remove the quote');
  x.onclick = onRemove;
  chip.append(x);
  return chip;
}

function renderAttachments() {
  hooks.attachedChanged?.(); // decision 750
  setTimeout(() => hooks.updateSend?.(), 0);
  const a = $('#attachments');
  a.innerHTML = '';
  state.pending.forEach((att, i) => {
    const remove = () => {
      state.pending.splice(i, 1);
      renderAttachments();
    };
    if (att.kind === 'image') {
      const t = el('div', 'thumb');
      const img = el('img');
      img.src = att.src;
      const x = el('button', 'thumb-x', '×');
      x.onclick = remove;
      t.append(img, x);
      a.append(t);
    } else if (att.kind === 'quote') a.append(quoteChip(att, remove));
    else a.append(fileChip(att, remove));
  });
  if (attaching) a.append(el('div', 'file-chip loading', 'Reading…'));
  const tokens = state.pending.reduce((n, x) => n + (x.text && !(x.zip && toolsOn()) ? approxTokens(x.text) : 0), 0);
  const cm = hooks.chatModel();
  const ctx = cm?.limit?.context;
  if (ctx && tokens > ctx * 0.8) a.append(el('div', 'attach-warn', `Attachments (~${tokens.toLocaleString()} tokens) may not fit ${cm.name}'s context window.`));
}

// ---------- models ----------
/** The model this chat uses (hooks.modelHere, decision 303) – or a Claude Code one (decision 165). */
const shownModel = () => hooks.ccShown?.() || hooks.chatModel?.() || currentModel();
const EFFORT_SUB = {
  off: 'No thinking – fastest',
  none: 'No thinking – fastest',
  minimal: 'Barely thinks',
  low: 'Thinks a little',
  medium: 'Thinks a fair amount',
  high: 'Thinks hard – slower, uses more of your allowance',
  xhigh: 'Thinks very hard – slowest',
  max: 'Thinks as long as it needs – slowest',
  on: 'Thinks before answering – slower, often better',
};
const effortLabel = (o, m) => (o === 'default' ? (m?.source === 'local' ? 'Off' : 'Default') : o === 'on' ? 'On' : o[0].toUpperCase() + o.slice(1));
function updateModelUI() {
  const cc = hooks.ccShown?.();
  const here = cc ? null : hooks.modelHere?.();
  const m = shownModel();
  const label = m?.source === 'claudecode' && !m.name.startsWith('Claude Code') ? `Claude Code · ${m.name}` : m?.name;
  $('#model-name').textContent = (m ? label : state.settings.model || 'Select model') + (here?.by === 'preset' ? ` · ${here.preset?.name || 'preset'}` : '');
  $('#model-btn').title =
    here?.by === 'preset' ? `Picked by the roleplay preset “${here.preset?.name}”` : here?.by === 'persona' ? `${here.persona?.name}’s own model` : here?.by === 'pin' ? 'Picked for this chat' : '';
  renderAttachments();
  updateContextChip();
  const opts = effortOptions(m);
  const eb = $('#effort-btn');
  eb.hidden = !opts.length;
  // an agent's roleplay: its preset's effort, as the nearest level this model has (decision 608)
  const byPreset = cc && hooks.agentEffort?.(state.current, cc.ccValue ?? cc.value);
  const cur = here ? here.effort : byPreset ? mapEffort(byPreset.effort, { levels: opts, hasDefault: true }) : state.settings.effort?.[m?.id];
  // a phone model thinks only when asked (decision 300): its default is off
  eb.textContent = `🧠 ${opts.includes(cur) ? effortLabel(cur, m).toLowerCase() : m?.source === 'local' ? 'off' : 'default'}`;
  eb.title = `Thinking for ${m?.name || 'this model'}`;
  hooks.updatePresetChip?.();
  hooks.refreshStart?.();
  hooks.syncTemp?.();
  hooks.toolsChanged?.(); // the tools chip says when this model cannot use tools (decision 275)
}
hooks.updateModelUI = () => updateModelUI();
// the chat's start screen names the same model as the header (not the app-wide default a Claude Code or preset chat does not use)
hooks.shownModelName = () => { const m = shownModel(); return m ? (m.source === 'claudecode' && !m.name.startsWith('Claude Code') ? `Claude Code · ${m.name}` : m.name) : ''; };

// 🧠 the model's thinking levels in one list (decision 303) – one tap to any level, saved for the model
$('#effort-btn').onclick = async () => {
  const cc = hooks.ccShown?.();
  const here = cc ? null : hooks.modelHere?.();
  const m = shownModel();
  if (!m) return;
  // the preset's effort counts in its roleplays unless a model is picked for the chat (effortFor) – on an agent: unless
  // the preset names another model than the chat's (hooks.agentEffort)
  const preset = cc ? hooks.agentEffort?.(state.current, cc.ccValue ?? cc.value)?.preset : here?.by !== 'pin' && here?.preset?.effort ? here.preset : null;
  if (preset) {
    const v = await chooseOne(`🧠 Thinking – ${m.name}`, [{ label: 'Edit the preset…', sub: 'Settings › Roleplay presets', value: 'edit' }], `The roleplay preset “${preset.name}” sets it to ${preset.effort} in this chat. ${cc && !preset.model ? 'Take it out of the preset' : 'Pick another model for this chat'} to set it here.`);
    if (v === 'edit') {
      openSettings('rppreset');
      fillPresetPage(preset.id); // the chat's preset, not the default one
    }
    return;
  }
  const cur = state.settings.effort?.[m.id] || 'default';
  const local = m.source === 'local';
  const opts = ['default', ...effortOptions(m)].map((o) => ({
    label: effortLabel(o, m),
    sub: o === 'default' ? (local ? 'Answers straight away' : 'As the model does by itself') : EFFORT_SUB[o] || '',
    value: o,
    current: o === cur,
  }));
  const v = await chooseOne(`🧠 Thinking – ${m.name}`, opts, 'Kept for this model in every chat.');
  if (v == null || v === cur) return;
  state.settings.effort = { ...state.settings.effort, [m.id]: v === 'default' ? undefined : v };
  saveSettings(state.settings);
  updateModelUI();
};

const modelNameOf = (id) => state.models.find((x) => x.id === id)?.name || id || 'another model';
const DEFAULT_MODELS = ['glm-5.3', 'kimi-k3', 'deepseek-v4-pro'];
let modelNews = cache('modelNews');
const isNew = (m) => !!modelNews?.fresh?.[m.id];

let goRetries = 0; // OpenCode's model list asked again after it did not come
let listWhy = ''; // decision 764: why there is no list ('' : it is being asked for, or it came)
let refreshSeq = 0; // decision 502: the latest refresh asked for – an older one that answers after it is not used
const notCome = (m) => `The list of models did not come: ${m}.${/^HTTP 40[13]/.test(m) ? ' Is the API key right?' : /^HTTP/.test(m) ? '' : ' Is there a connection?'}`;
async function refreshModels(silent) {
  let fresh = false;
  const mine = ++refreshSeq;
  let why = '';
  try {
    let models = await listModels(state.settings);
    // a newer refresh was asked for meanwhile (a Save after another, a slow endpoint): its list is the one that counts –
    // this one was read with the settings as they were, and laid over it the picker showed the older context
    if (mine !== refreshSeq) return;
    // OpenCode did not answer this time (decision 193): its models from the last good list stay, and nobody is switched
    // away from one – they were never "no longer available", only not fetched
    const failed = new Set(models.failedProviders || []);
    const zenFailed = models.zenFailed;
    const partial = !!models.goFailed || !!zenFailed || failed.size > 0;
    if (partial) {
      // a name typed for an endpoint and since taken out of it goes, though the endpoint did not answer (decision 507)
      const typedNow = (m) => String(state.settings.providers?.find((p) => p.id === m.providerId)?.models || '').split(',').map((x) => x.trim()).includes(m.apiModel);
      const keep = (m) => (models.goFailed && !m.source) || (zenFailed && m.source === 'zen') || (m.source === 'custom' && failed.has(m.providerId) && !(m.typed && !typedNow(m)));
      const kept = state.models.filter(keep);
      // a provider that did not answer gives only stand-ins for its typed-in ids (named by the bare id, abilities
      // guessed): the last good entry for the same id wins over them, so "Claude Opus 5.5" does not turn into "claude-opus-5-5"
      const keptIds = new Set(kept.map((m) => m.id));
      const ids = new Set(models.map((m) => m.id));
      const failedOwn = (m) => m.source === 'custom' && failed.has(m.providerId) && keptIds.has(m.id);
      models = [...kept.filter((m) => !ids.has(m.id) || failedOwn(models.find((x) => x.id === m.id))), ...models.filter((m) => !failedOwn(m))];
      // the kept models keep their routes too (decision 420): listModels routed only what came this time
      setModelRoutes(models, state.settings.providers);
    }
    // …and it is asked again a little later (no restart needed): after 10 s, 30 s, 90 s
    if (partial && goRetries < 3) setTimeout(() => refreshModels(true), [10000, 30000, 90000][goRetries++]);
    else if (!partial) goRetries = 0;
    // decision 502: an endpoint's typed context for every model of it, kept ones too
    models = withOwnContext(models, state.settings.providers);
    // decision 507: every source answered and none has a model (the last endpoint removed or switched off): the picker
    // is emptied too – the removed endpoint's models stayed in it, picked and failing
    if (models.length || !partial) {
      const before = state.models;
      state.models = models;
      cache('models', models);
      modelNews = trackNewModels(models, modelNews);
      cache('modelNews', modelNews);
      fresh = true;
      // The selected model was removed or renamed by OpenCode → switch to the closest one.
      const sel = state.settings.model;
      if (sel && !partial && models.length && !models.some((m) => m.id === sel)) {
        const old = before.find((m) => m.id === sel);
        const rep = replacementFor(sel, old, models, DEFAULT_MODELS);
        state.settings.model = rep.id;
        saveSettings(state.settings);
        toast(`${old?.name || sel} is no longer available – switched to ${rep.name}`, 4500);
      }
    }
    const own = (state.settings.providers || []).filter((p) => p.enabled !== false && p.baseUrl && (!partial || failed.has(p.id))).map((p) => p.name || p.baseUrl);
    if (!state.models.length && own.length) why = partial ? `${own.join(', ')} did not answer with a list of models. Is it running, and are its address and key right?` : `${own.join(', ')} lists no models. Type their names in its settings (Account & models › Custom endpoints).`;
    // the free models did not come, or a list came with nothing in it: “Loading models…” stood there for these too
    else if (!state.models.length && (state.settings.apiKey || state.settings.prefs?.zenFree === true)) why = zenFailed ? notCome(zenFailed) : 'The list of models came, but it is empty.';
  } catch (e) {
    if (!silent) toast('Could not load models: ' + e.message);
    if (mine !== refreshSeq) return;
    why = notCome(e.message || 'no answer');
    if (goRetries < 3) setTimeout(() => refreshModels(true), [10000, 30000, 90000][goRetries++]); // with a Go key alone it was never asked again
  }
  listWhy = why;
  if (!state.settings.model && state.models.length) {
    state.settings.model = (DEFAULT_MODELS.map((id) => state.models.find((m) => m.id === id)).find(Boolean) || state.models[0]).id;
    saveSettings(state.settings);
  }
  const newCount = state.models.filter(isNew).length;
  $('#model-btn').classList.toggle('has-new', fresh && newCount > 0);
  updateModelUI();
  renderModelList();
  if (fresh && !state.current?.messages.length) renderMessages(); // (nothing came: the start screen stays as it is, with the keyboard in its search)
}

let modelFilter = 'all';
const CC_TOO = new Set(['all', 'reasoning', 'vision']);

// ---------- favourite models (decision 176) ----------
// ids of normal models; a Claude Code model is "claude-code:<its value>" (the same id background jobs use)
const favs = () => new Set(state.settings.favModels || []);
const isFav = (key) => favs().has(key);
function toggleFav(key) {
  const f = favs();
  if (f.has(key)) f.delete(key);
  else f.add(key);
  state.settings.favModels = [...f];
  saveSettings(state.settings);
  renderModelList();
}
/** The ☆ on a model row: toggles the favourite without picking the model. */
function favStar(key, name) {
  const on = isFav(key);
  const star = el('span', 'fav-star' + (on ? ' on' : ''), on ? '★' : '☆');
  star.setAttribute('role', 'button');
  star.setAttribute('aria-label', (on ? 'Remove from favorites: ' : 'Add to favorites: ') + name);
  star.onclick = (e) => {
    e.stopPropagation();
    toggleFav(key);
  };
  return star;
}
/**
 * The 👁 on a model row (decision 42, built in 507): the list says whether a model sees images, and it is sometimes
 * wrong or silent (a new release, an endpoint that lists nothing) – a tap says otherwise, a second tap goes back to it.
 */
function visionEye(m) {
  const sees = supportsImages(m);
  const own = typeof state.settings.visionOverride?.[m.id] === 'boolean';
  // next to the ☆, as a small tap of its own – a tap on the row itself still picks the model
  const b = el('span', 'vision-toggle' + (sees ? ' on' : '') + (own ? ' own' : ''), '👁');
  b.setAttribute('role', 'button');
  b.setAttribute('aria-pressed', String(sees));
  b.title = own ? 'Set by you – tap to go back to what the model list says' : sees ? 'The list says it sees images – tap if it does not' : 'The list says it does not see images – tap if it does';
  b.setAttribute('aria-label', `${m.name}: ${sees ? 'sees images' : 'does not see images'}${own ? ' (set by you)' : ''}. ${b.title}`);
  b.onclick = (e) => {
    e.stopPropagation();
    const o = { ...(state.settings.visionOverride || {}) };
    if (own) delete o[m.id];
    else o[m.id] = !sees;
    state.settings.visionOverride = o;
    saveSettings(state.settings);
    renderModelList();
    hooks.updateModelUI?.();
  };
  return b;
}
hooks.isFav = isFav;
hooks.favStar = favStar;

/** A Claude model from a provider (claude-…, anthropic/claude-…), not Claude Code. */
const isClaudeModel = (m) => /(^|\/)claude[-.]/i.test(String(m?.apiModel || m?.id || '').split(':').pop());
/** The agent a chip stands for (its key), once it is there; and how many models all of them have. */
const agentHere = (key) => (hooks.eachPhoneAgent?.() || []).find((a) => a.key === key) || null;
const agentModels = (onlyFav = false) => (hooks.eachPhoneAgent?.() || []).reduce((n, a) => n + a.modelCount(onlyFav), 0);
const MODEL_FILTERS = {
  all: ['All', () => true],
  fav: ['★ Favorites', (m) => isFav(m.id)],
  // the models on this phone (decision 298), with the way to get more
  local: ['📴 Local', (m) => m.source === 'local'],
  // every Claude: the user's own Claude Code in Linux (ccmodels-ui.js – its models are not in state.models) and Claude
  // models from a provider (an Anthropic key, OpenRouter…), so the chip is there in a roleplay too (decision 237)
  claude: ['Claude', (m) => isClaudeModel(m)],
  // the user's own Antigravity and Codex in Linux (decisions 595, 601): their models are not in state.models
  ...Object.fromEntries(PHONE_AGENTS.map((a) => [a.key, [a.name, () => false]])),
  free: ['Free', isFree],
  new: ['New', isNew],
  vision: ['Vision', (m) => supportsImages(m)],
  reasoning: ['Reasoning', (m) => !!m.capabilities?.reasoning?.supported],
};

/**
 * The chips: the fixed ones, with a chip for each provider of the user's own (beaver-net…) and OpenCode Zen after
 * Claude (decision 447) – a provider added later gets its chip with its first model.
 */
function modelFilters() {
  const own = new Map();
  for (const m of state.models) if (m.source === 'custom' && m.providerId && !own.has(m.providerId)) own.set(m.providerId, m.providerName || m.providerId);
  const prov = Object.fromEntries([...own].map(([id, name]) => [`prov:${id}`, [name, (m) => m.source === 'custom' && m.providerId === id]]));
  if (state.models.some((m) => m.source === 'zen')) prov['prov:zen'] = ['Zen', (m) => m.source === 'zen'];
  const out = {};
  for (const [k, v] of Object.entries(MODEL_FILTERS)) {
    out[k] = v;
    if (k === 'claude') Object.assign(out, prov);
  }
  return out;
}

function renderModelFilters() {
  const bar = $('#model-filters');
  bar.innerHTML = '';
  for (const [key, [label, fn]] of Object.entries(modelFilters())) {
    // Claude Code's models count under Claude, and under Reasoning and Vision (they all think and see pictures)
    const n = key === 'claude' ? (hooks.ccModelCount?.() || 0) + state.models.filter(fn).length : agentHere(key) ? agentHere(key).modelCount() : key === 'fav' ? state.models.filter(fn).length + (hooks.ccFavCount?.() || 0) + agentModels(true) : state.models.filter(fn).length + (CC_TOO.has(key) ? (hooks.ccModelCount?.() || 0) + agentModels() : 0);
    // Favorites is always there: it says how to add one; Local too where models can run on the phone (it says how to get one)
    if (key !== 'all' && key !== 'fav' && !n && !(key === 'local' && hooks.onDevicePossible?.())) continue;
    const b = el('button', 'filter-chip' + (modelFilter === key ? ' active' : '') + (key === 'fav' ? ' fav' : '') + (key === 'local' ? ' local' : ''), key === 'all' || (!n && (key === 'fav' || key === 'local')) ? label : `${label} ${n}`);
    b.onclick = () => {
      modelFilter = key;
      renderModelList();
    };
    bar.append(b);
  }
}

// Each letter in the search draws the whole list again. With some hundred models (OpenRouter as an own endpoint) that
// takes longer than typing one: the rows off screen are not laid out (style.css), and the letter is shown first.
const quickPicker = speedSwitch({ id: 'picker-short-list', group: 'chats', name: 'Search a long model list without delay' });
const LONG_LIST = 150; // a shorter list is drawn as it was: nothing to gain there
const longList = () => state.models.length > LONG_LIST && quickPicker();
let searchF = 0;
let searchT = 0;
function noSearch() {
  cancelAnimationFrame(searchF);
  clearTimeout(searchT);
}
function searchModels() {
  noSearch();
  if (!longList()) return renderModelList();
  searchF = requestAnimationFrame(() => (searchT = setTimeout(renderModelList))); // (a wait of 100 ms made the list later, not the letters sooner)
}

let listOf = ''; // the chip and the search the list was drawn for
const rowKey = (r) => r.dataset.id || r.querySelector('.model-title')?.textContent; // (Claude Code's and other agents' rows have no id)
function renderModelList() {
  noSearch();
  const list = $('#model-list');
  const q = $('#model-search').value.trim().toLowerCase();
  const quick = longList();
  // the same list again (a ☆, more models): a row keeps the height it had, or the list would move under your finger –
  // the browser only guesses the height of a row that was not laid out yet
  const had = new Map();
  if (quick && listOf === `${modelFilter}|${q}`) for (const r of list.querySelectorAll('.model-item')) had.set(rowKey(r), r.getBoundingClientRect().height);
  list.classList.toggle('quick', quick);
  drawModelList(list, q);
  listOf = `${modelFilter}|${q}`;
  if (!had.size) return;
  const css = getComputedStyle(list.querySelector('.model-item') || list); // its frame is not part of the height a row is given
  const frame = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce((n, k) => n + parseFloat(css[k]), 0);
  for (const r of list.querySelectorAll('.model-item')) if (had.get(rowKey(r)) > frame) r.style.containIntrinsicHeight = `auto ${had.get(rowKey(r)) - frame}px`;
}

function drawModelList(list, q) {
  list.innerHTML = '';
  const filters = modelFilters();
  if (!filters[modelFilter] || (modelFilter === 'claude' ? !hooks.ccModelCount?.() && !state.models.some(isClaudeModel) : agentHere(modelFilter) ? !agentHere(modelFilter).modelCount() : modelFilter !== 'all' && modelFilter !== 'fav' && !(modelFilter === 'local' && hooks.onDevicePossible?.()) && !state.models.some(filters[modelFilter][1]) && !(CC_TOO.has(modelFilter) && (hooks.ccModelCount?.() || agentModels())))) modelFilter = 'all';
  renderModelFilters();
  // Local: the phone's models, and the way to download more or change their settings
  if (modelFilter === 'local') {
    const manage = el('button', 'ghost-btn btn-2line model-local-manage');
    manage.id = 'model-local-manage';
    manage.append(el('span', 'b-ico', '📴'));
    const txt = el('span', 'b-txt');
    txt.append(el('b', null, 'On-device models'), el('small', null, state.models.some((m) => m.source === 'local') ? 'Download more, or change a model’s settings (⚙)' : 'Download a model that runs on this phone – offline, private, free'));
    manage.append(txt, el('span', 'chev', '›'));
    manage.onclick = () => {
      openSheet('#model-sheet', false);
      hooks.openModelsSheet?.();
    };
    list.append(manage);
    // the model in memory, let go of here too (decision 429) – as in the Models sheet
    const mem = hooks.localInMemory?.();
    if (mem) {
      const row = el('div', 'model-local-mem');
      row.id = 'model-local-mem';
      row.append(el('span', null, `In memory: ${mem.name}`));
      const go = el('button', 'ghost-btn small', mem.busy ? 'Let it go after this reply' : 'Let it go');
      go.title = 'Frees its memory now; the next reply loads it again';
      go.onclick = async () => {
        go.disabled = true;
        await hooks.letGoLocal?.();
        renderModelList();
      };
      row.append(go);
      list.append(row);
    }
    if (!state.models.some((m) => m.source === 'local')) return;
  }
  if (agentHere(modelFilter)) {
    agentHere(modelFilter).renderModels(list, q, shownModel());
    if (!list.childElementCount) list.append(el('p', 'hint pad', 'No matches.'));
    return;
  }
  // the Claude chip: the user's own Claude Code in Linux alone, under its heading (ccmodels-ui.js)
  if (modelFilter === 'claude') {
    hooks.renderCcModels?.(list, q, shownModel());
    // …then the Claude models from a provider, under their own heading when Claude Code is listed above them
    const api = state.models.filter((m) => isClaudeModel(m) && (!q || m.name.toLowerCase().includes(q) || m.id.includes(q)));
    if (!api.length) {
      if (!list.childElementCount) list.append(el('p', 'hint pad', 'No matches.'));
      return;
    }
    if (list.childElementCount) {
      const head = el('div', 'cc-models-head');
      head.append(el('span', 'cc-models-title', 'Claude from your providers'));
      list.append(head);
    }
  }
  // elsewhere its models are in the same A–Z as the others (their "claude" badge tells them apart); under Favorites
  // only the starred ones
  const cc = CC_TOO.has(modelFilter) || modelFilter === 'fav' ? hooks.ccModelRows?.(q, shownModel(), { onlyFav: modelFilter === 'fav' }) || { notes: [], rows: [] } : { notes: [], rows: [] };
  if (CC_TOO.has(modelFilter) || modelFilter === 'fav') for (const a of hooks.eachPhoneAgent?.() || []) cc.rows.push(...a.modelRows(q, shownModel(), { onlyFav: modelFilter === 'fav' })); // Antigravity's (decision 589), Codex's (601)
  if (modelFilter === 'fav' && !cc.rows.length && !state.models.some((m) => isFav(m.id))) {
    list.append(el('p', 'hint pad', 'No favorites yet – tap ☆ on a model to keep it here.'));
    return;
  }
  list.append(...cc.notes);
  // A–Z by name (the owner's choice), whatever the provider's own order
  const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const models = state.models.filter((m) => filters[modelFilter][1](m) && (!q || m.name.toLowerCase().includes(q) || m.id.includes(q)));
  if (!models.length && !cc.rows.length) {
    // decision 764: it said "Loading models…" for ever, with nothing to load from and after the list had failed
    const s = state.settings;
    const none = !s.apiKey && s.prefs?.zenFree !== true && !(s.providers || []).some((p) => p.enabled !== false && p.baseUrl);
    list.append(el('p', 'hint pad', state.models.length ? 'No matches.' : none ? 'No models yet. Settings › Account & models has every way to get one: a key, your own endpoint, or a model on this phone.' : listWhy || 'Loading models…'));
    if (state.models.length || !(none || listWhy)) return;
    const go = el('button', 'ghost-btn', none ? 'Open settings' : 'Try again');
    go.onclick = none ? () => (openSheet('#model-sheet', false), openSettings('account')) : () => ((listWhy = ''), renderModelList(), refreshModels(true));
    list.append(go);
    return;
  }
  if (modelFilter === 'free')
    list.append(el('p', 'hint', 'These models are listed at $0, so they shouldn’t use up your Go allowance. Some are free only for a limited time, “Contributor” models may use your chats for training, and ZEN ones come from OpenCode Zen’s free tier.'));
  const rows = [...models.map((m) => ({ name: m.name, m })), ...cc.rows].sort((a, b) => byName(a.name, b.name));
  for (const { m, node } of rows) {
    if (node) {
      list.append(node);
      continue;
    }
    const b = el('button', 'model-item' + (m.id === (shownModel()?.id || state.settings.model) ? ' active' : ''));
    b.dataset.id = m.id;
    const top = el('div', 'model-top');
    top.append(el('span', 'model-title', m.name));
    if (m.id === (shownModel()?.id || state.settings.model)) top.append(el('span', 'check', '✓'));
    top.append(visionEye(m), favStar(m.id, m.name));
    b.append(top);
    const badges = el('div', 'badges');
    if (isNew(m)) badges.append(el('span', 'badge new', 'NEW'));
    if (isFree(m)) badges.append(el('span', 'badge free', 'FREE'));
    if (m.source === 'zen') badges.append(el('span', 'badge zen', 'ZEN'));
    if (m.source === 'custom') badges.append(el('span', 'badge custom', m.providerName || 'custom'));
    if (m.source === 'local') badges.append(el('span', 'badge local', 'LOCAL'));
    if (m.source === 'local' && m.engine) badges.append(el('span', 'badge', m.engine === 'llama' ? 'llama.cpp' : 'LiteRT'));
    if (isContributor(m)) badges.append(el('span', 'badge warn', 'trains on data'));
    if (m.limit?.context) badges.append(el('span', 'badge', fmtTokens(m.limit.context) + ' ctx'));
    if (m.capabilities?.reasoning?.supported) badges.append(el('span', 'badge', 'reasoning'));
    if (supportsImages(m)) badges.append(el('span', 'badge', 'vision'));
    if (m.open_weights) badges.append(el('span', 'badge', 'open'));
    const c = m.cost?.text;
    if (c?.input?.price != null && !isFree(m))
      badges.append(Object.assign(el('span', 'badge dim', `$${c.input.price}/$${c.output?.price ?? '?'} /M`), m.cost.asOf ? { title: `Input / output per million tokens, ${pricesAsOf(m.cost.asOf)}` } : {}));
    b.append(badges);
    if (m.description) b.append(el('div', 'model-desc', m.description));
    if (isContributor(m)) b.append(el('div', 'model-desc warn', 'Needs “Allow paid endpoints that train on request data” in the OpenCode Console → Settings → Privacy.'));
    if (m.source === 'zen') b.append(el('div', 'model-desc', 'Free model from OpenCode Zen (not in the Go list). Often a limited-time or “stealth” preview; may log prompts for training.'));
    b.onclick = () => {
      if (hooks.ccLeave?.() === false) return; // a chat that had picked Claude Code is a normal chat again (not while it writes)
      // a chat whose preset or character picks the model: this chat keeps the one picked here (neither is changed)
      const here = hooks.modelHere?.();
      // a preset on Claude Code or another agent decides too (decisions 388, 644): a normal model picked here is this chat's only
      const ccPreset = state.current ? hooks.presetAgentName?.(state.current) : '';
      if ((here?.decides || ccPreset) && state.current) {
        if (m.id === here.base && !ccPreset) delete state.current.modelPin;
        else state.current.modelPin = m.id;
        if (state.current.messages.some((x) => !x.greeting)) persist();
        const who = (ccPreset ? isAgentModel(here?.preset?.model) : here.baseBy === 'preset') ? `its preset “${here.preset?.name}”` : here.persona?.name || 'its character';
        if (ccPreset) toast(`${m.name} for this chat – ${who} picks ${ccPreset} elsewhere`);
        else if (!here.base) toast(`${m.name} for this chat`); // its folder's model picked over (decision 614)
        else if (m.id !== here.base) toast(`${m.name} for this chat – ${who} picks ${modelNameOf(here.base)} elsewhere`);
        updateModelUI();
        openSheet('#model-sheet', false);
        return;
      }
      state.settings.model = m.id;
      saveSettings(state.settings);
      updateModelUI();
      openSheet('#model-sheet', false);
      if (!state.current.messages.length) renderMessages();
    };
    list.append(b);
  }
}

function openModels() {
  $('#model-search').value = '';
  renderModelList();
  openSheet('#model-sheet', true);
  refreshModels(true);
  hooks.ccPickerOpened?.();
  for (const a of hooks.eachPhoneAgent?.() || []) a.pickerOpened();
}
hooks.renderModelList = () => renderModelList();
$('#model-btn').onclick = openModels;
$('#model-search').addEventListener('input', searchModels);

export { attaching, fileChip, hideSlash, openModels, refreshModels, renderAttachments, updateModelUI, updateSlash };

// ``` in the message box: its lines are tinted as a code box
const fence = setupFence($('#input'), { onChange: () => (autoGrow(), hooks.updateSend?.())});
hooks.refreshFence = fence.refresh;
