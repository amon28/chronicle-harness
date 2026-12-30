import { resetSpeeds, setSpeed, SPEED_GROUPS, speedSwitches } from '../speedswitch.js';
import { ownContext, withOwnContext } from '../modelcaps.js';
import { flatToolsFor } from '../context.js';
import { trackSites } from '../perf.js';
import { setIconPack } from '../icons.js';
// The Settings sheet and its sub-screens: appearance, saved tools, MCP, OpenCode on PC, custom endpoints,
// usage history, backup & restore.
import { Capacitor } from '@capacitor/core';
import { pricesAsOf } from '../claudeprices.js';
import { streamChat, needsProxy, setModelRoutes, PROVIDER_PRESETS, listProviderModels, httpRequest, hasBalance, providerBalance, hasSpend, providerSpend, learnedResponses, forgetApi, forgetUnsupported } from '../api.js';
import { conversations, gitData, holdChats, saveRestoredSettings, mergeMark, saveSettings, secureStorageActive, vectors } from '../store.js';
import { fmtBytes } from '../files.js';
import { renderMarkdown as mdRender, hydrateRich } from '../markdown.js';
import { cleanOsmUrl } from '../osm.js';
import { listTools as mcpListTools, setAuthSaver } from '../mcp.js';
import { ownerOf } from '../mcphints.js';
import { pageUriOf } from '../mcpapp.js';
import { signIn, waitRedirect } from '../mcpauth.js';
import { stopBridge } from '../mcpstdio.js';
import { sandbox, deleteWorkspace, dropReplace, finishReplace, quietReplace, FINISH_TRIES } from '../sandbox.js';
import { pictures, workspaces } from '../store.js';
import { streamBackup, streamBackupOffThread, readBackupFile, applyBackup, gitBefore } from '../backup.js';
import { unreadNote } from '../backupzip.js';
import { usageSummary, clearUsage, chatSpend, sourceSpend, todayTokens } from '../usage.js';
import { DEFAULT_MAIN, RP_GUIDE, IMPERSONATE_PROMPT } from '../rp.js';
import { ensurePersonas } from '../personas.js';
import { COMPACT_CHOICES, compactLabel } from '../compactat.js';
import { COMPACT_STYLES, compactStyleOf } from '../foldcontext.js';
import { canUseShell, releaseChatShells, runShell, shellStatus } from '../shell.js';
import { HOME_TAR, MOVE_DIR, homeStatusCmd, packHomeCmd, parseHomeStatus, unpackHomeCmd } from '../movedata.js';
import { CHATS_TAR, LEAVE_FREE, beginChats, chatsCutOff, chatsIntoLinux, chatsJob, cleanChats, folderOf, importQuestion, importSaid, isChatsFile, jobsOver, packQuestion } from '../movechats.js';
import { tempIds } from '../tempchats.js';
import { forgetKeptChats, isLocalModel } from '../localllm.js';
import { agentOfModel } from '../phoneagents.js';
import { dropDeleted } from './sides.js';
import { chatDeleted, guardBack, guardForm, newChat, openDrawer, openSheet, refreshUsage, removeOrKeep, selectConv, unsavedChats } from './chatlist.js';
import { saveWaiting } from '../freeroom.js';
import { refreshModels } from './composer.js';
import { askText, confirmSheet } from './choose.js';
import { $, ACCENTS, applyPrefs, defaultChatPersona, defaultPersona, defaultRpPersona, el, fmtTokens, hooks, iconOnly, pref, renderMarkdown, rpColor, rpPersonaFlag, state, toast, uid, userName, userPersona, userPersonaLabel } from './core.js';
import { chatTitle } from './lock-ui.js';
import { historyForBackup, restoreHistory } from './imagehistory.js';
import { fitsHere } from '../restoreroom.js';
import { canExportLinux, canPickToCache, canUsePhoneFolder, exportLinuxFile, pickFileToCache, pickIntoLinux } from '../phonefolder.js';
import { fillSamplerBox, stopStream } from './engine.js';
import { capturePreset, fillPresetPage, presetPage } from './rppresets-ui.js';
import { appBuild, fillLearnModelSelect, setPref, shareStream, updateToolsChip } from './extras.js';
import { fillCtxSelect, fillPersonaSelect } from './personas-ui.js';
import { messagesEl, modelName, updateHeader } from './render.js';
import { PROMPT_DEFS } from '../prompts.js';
import { everyOf } from '../picturn.js';
import { labelFastModelOption } from './info.js';

// ---------- settings ----------
// ---------- settings navigation: a menu of categories → one page at a time ----------
const SET_TITLES = { storage: '📦 Storage', account: '🔑 Account & models', chat: '💬 Chats', shortcuts: '⚡ Shortcuts & recipes', rp: '🎭 Roleplay', rppreset: '🎛 Roleplay presets', memory: '🧠 Memory', tools: '🛠 Tools & agent', connect: '🔌 Connections', voice: '🔊 Voice', notify: '🔔 Notifications & background', look: '🎨 Appearance', prompts: '📝 Prompts', data: '💾 Data' };
let setPage = null;
function showSettingsPage(page) {
  setPage = page || null;
  if (setPage === 'prompts') renderPromptsPage();
  if (setPage === 'voice') hooks.openVoiceSettings?.();
  if (setPage === 'data') hooks.paintLock?.(); // decision 610: kept by Android, not with the settings
  if (setPage === 'storage') hooks.openStoragePage?.(); // decision 514
  if (setPage === 'data') fillHistoryTicks();
  if (setPage === 'data') paintSpeedSum();
  $('#set-nav').hidden = !!setPage;
  document.querySelectorAll('.set-page').forEach((x) => (x.hidden = x.dataset.page !== setPage));
  $('#set-back').hidden = !setPage;
  $('#set-title').textContent = setPage ? SET_TITLES[setPage] : 'Settings';
  $('#settings-sheet .sheet-card').scrollTop = 0;
}
document.querySelectorAll('.set-item[data-page]').forEach((b) => (b.onclick = () => showSettingsPage(b.dataset.page))); // Image Studio opens its own sheet
for (const [here, there] of [['#go-mods', '#open-mods'], ['#go-sched', '#open-sched']]) $(here).onclick = () => $(there).click(); // straight from the menu (decision 584)
$('#set-back').onclick = () => showSettingsPage(null);

// ---------- Settings › Prompts: every built-in instruction, editable ----------
const PROMPT_GROUPS = { chat: '💬 Chats & assistants', rp: '🎭 Roleplay', group: '👥 Group chats & @mentions' };
// prompts that already live on the Roleplay page (shown here as shortcuts)
const RP_PAGE_PROMPTS = [
  ['Pre-history (main) prompt', '#pref-rp-main', 'rpMain'],
  ['Post-history instructions', '#pref-phi', 'rpPhi'],
  ['Impersonation prompt', '#pref-rp-imp', 'rpImpersonate'],
  ['Prompt note', '#pref-rp-note', 'rpNote'],
];
let promptTab = 'chat';
function renderPromptsPage() {
  const list = $('#prompts-list');
  list.innerHTML = '';
  const q = $('#prompts-search').value.trim().toLowerCase();
  const custom = state.settings.prompts || {};
  // tabs instead of one long scroll; a search looks through all of them
  const tabs = $('#prompts-tabs');
  tabs.hidden = !!q;
  tabs.innerHTML = '';
  for (const [g, label] of Object.entries(PROMPT_GROUPS)) {
    const n = PROMPT_DEFS.filter((d) => d.group === g && typeof custom[d.key] === 'string' && custom[d.key] !== d.default).length;
    const b = el('button', 'insp-tab' + (g === promptTab ? ' active' : ''), label.replace(/ &.*|, .*/, ''));
    if (n) b.append(el('span', 'mode-count', String(n)));
    b.onclick = () => {
      promptTab = g;
      renderPromptsPage();
    };
    tabs.append(b);
  }
  for (const [g, label] of Object.entries(PROMPT_GROUPS)) {
    if (!q && g !== promptTab) continue;
    const defs = PROMPT_DEFS.filter((d) => d.group === g && (!q || (d.title + ' ' + d.help + ' ' + (custom[d.key] ?? d.default)).toLowerCase().includes(q)));
    const extra = g === 'rp' ? RP_PAGE_PROMPTS.filter(([t]) => !q || t.toLowerCase().includes(q)) : [];
    if (!defs.length && !extra.length) continue;
    if (q) list.append(el('h3', 'section', label));
    for (const d of defs) {
      const edited = typeof custom[d.key] === 'string' && custom[d.key] !== d.default;
      const box = el('details', 'prompt-item' + (edited ? ' edited' : ''));
      const sum = el('summary');
      sum.append(el('span', 'prompt-title', d.title));
      if (edited) sum.append(el('span', 'badge', 'edited'));
      box.append(sum, el('p', 'hint', d.help));
      if (d.vars?.length) box.append(el('p', 'hint dim', 'Placeholders: ' + d.vars.map((v) => `{${v}}`).join(' ')));
      const ta = el('textarea', 'field mono');
      ta.rows = Math.min(16, Math.max(3, Math.ceil((custom[d.key] ?? d.default).length / 60)));
      ta.value = custom[d.key] ?? d.default;
      ta.placeholder = d.default || '(empty)';
      ta.dataset.prompt = d.key;
      const reset = el('button', 'ghost-btn small', 'Reset to default');
      reset.disabled = !edited;
      ta.addEventListener('input', () => {
        const prompts = (state.settings.prompts ||= {});
        if (ta.value === d.default) delete prompts[d.key];
        else prompts[d.key] = ta.value;
        const on = d.key in prompts;
        box.classList.toggle('edited', on);
        reset.disabled = !on;
        let badge = sum.querySelector('.badge');
        if (on && !badge) sum.append((badge = el('span', 'badge', 'edited')));
        if (!on) badge?.remove();
        clearTimeout(promptSaveTimer);
        promptSaveTimer = setTimeout(() => saveSettings(state.settings), 400);
      });
      reset.onclick = () => {
        ta.value = d.default;
        ta.dispatchEvent(new Event('input'));
        toast('Reset to the original');
      };
      box.append(ta, reset);
      list.append(box);
    }
    for (const [title, sel] of extra) {
      const b = el('button', 'prompt-link', `${title} – on the Roleplay prompts page ›`);
      b.onclick = () => {
        showSettingsPage('rppreset');
        setTimeout(() => {
          $(sel).scrollIntoView({ block: 'center' });
          $(sel).focus();
        }, 50);
      };
      list.append(b);
    }
  }
  if (!list.children.length) list.append(el('p', 'hint', 'No prompts match.'));
}
let promptSaveTimer = null;
$('#prompts-search').addEventListener('input', renderPromptsPage);

// auto-save: every change in Settings is applied right away
let setSaveTimer = 0; // a change waits for it
// before the roleplay page shows another preset: what was typed for this one is saved into it first
// Only while Settings is open: the form is filled when it opens, so read at any other time it would put its HTML
// defaults (no key, boxes unticked) or values since changed in other sheets over the settings (docs/UI.md).
// (or when a change of yours waits to be saved: Settings closed in that third of a second, it was dropped; decision 760, reviewed)
hooks.flushSettings = () => {
  const waits = setSaveTimer;
  clearTimeout(setSaveTimer);
  setSaveTimer = 0;
  if (waits || $('#settings-sheet').classList.contains('open')) readSettingsForm();
};
const saveNow = () => setSaveTimer && hooks.flushSettings();
document.addEventListener('visibilitychange', () => document.hidden && saveNow()); // (Android may close the app at once)
addEventListener('pagehide', saveNow);
const autoSave = () => {
  clearTimeout(setSaveTimer);
  setSaveTimer = setTimeout(() => {
    setSaveTimer = 0;
    readSettingsForm();
    paintKeySum(); // it said "No key yet" with the key in the field below (739)
    updateToolsChip();
  }, 350);
};
// ---------- the speed switches (src/speedswitch.js): the last box of the Data page (decision 748) ----------
// Closed, it is only its line: the rows are built when it opens, and go when Settings opens anew.
const speedRows = new Map(); // id → its row
function paintSpeedSum() {
  const all = speedSwitches();
  const n = all.filter((s) => s.on !== s.at).length;
  $('#speed-box').hidden = !all.length;
  $('#speed-sum').textContent = n ? `${n} of ${all.length} ${n === 1 ? 'is' : 'are'} not at ${n === 1 ? 'its' : 'their'} default` : `All ${all.length} are at their default`;
  $('#speed-reset').disabled = !n;
  for (const s of all) {
    const mark = speedRows.get(s.id)?.querySelector('.speed-changed');
    if (!mark) continue;
    mark.hidden = s.on === s.at;
    if (s.hint) speedRows.get(s.id).firstChild.setAttribute('aria-describedby', `speed-hint-${s.id}${mark.hidden ? '' : ' ' + mark.id}`); // TalkBack: the name is the label there, so the mark was not read out
  }
}
function speedRow(s) {
  const row = el('label', 'toggle');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = s.on;
  box.dataset.speed = s.id;
  box.onchange = () => {
    setSpeed(s.id, box.checked);
    paintSpeedSum();
  };
  const text = el('span', null, s.name);
  row.append(box, ' ', text);
  if (s.hint) {
    const hint = el('small', 't-hint', s.hint);
    hint.id = 'speed-hint-' + s.id;
    text.append(hint);
    box.setAttribute('aria-label', s.name); // the hint is read out after it, not as part of the name
  }
  const mark = el('span', 'badge speed-changed', s.at ? 'changed: on by default' : 'changed: off by default');
  mark.id = 'speed-mark-' + s.id;
  text.append(mark);
  speedRows.set(s.id, row);
  return row;
}
function buildSpeed() {
  if (speedRows.size) return;
  const all = speedSwitches();
  $('#speed-list').replaceChildren(
    ...Object.entries(SPEED_GROUPS).map(([g, label]) => {
      const part = el('div', 'speed-group');
      part.setAttribute('role', 'group');
      part.setAttribute('aria-label', label.replace(/^\S+ /, ''));
      part.append(el('p', 'label', label), ...all.filter((s) => s.group === g).map(speedRow));
      return part;
    }),
    el('p', 'hint', 'Nothing found.'),
  );
  paintSpeedSum();
  filterSpeed();
}
function filterSpeed() {
  const words = $('#speed-search').value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const s of speedSwitches()) {
    const text = `${s.name} ${s.hint}`.toLowerCase();
    speedRows.get(s.id)?.toggleAttribute('hidden', !words.every((w) => text.includes(w)));
  }
  const parts = [...$('#speed-list').children];
  const none = parts.pop();
  for (const p of parts) p.hidden = !p.querySelector('.toggle:not([hidden])');
  if (none) none.hidden = parts.some((p) => !p.hidden);
}
/** Settings opens: the box is closed, without its rows. */
function closeSpeed() {
  $('#speed-box').open = false;
  $('#speed-search').value = '';
  speedRows.clear();
  $('#speed-list').replaceChildren();
}
/** Open the box at one switch. → its row */
function showSpeed(id) {
  $('#speed-search').value = '';
  $('#speed-box').open = true;
  buildSpeed();
  filterSpeed();
  return speedRows.get(id);
}
$('#speed-box > summary').addEventListener('click', buildSpeed); // before it opens: never an empty box first
$('#speed-box').addEventListener('toggle', () => $('#speed-box').open && buildSpeed());
$('#speed-search').addEventListener('input', filterSpeed);
for (const type of ['input', 'change']) $('#speed-box').addEventListener(type, (e) => e.stopPropagation()); // nothing in here belongs to the form below
$('#speed-reset').onclick = async () => {
  const names = speedSwitches().filter((s) => s.on !== s.at).map((s) => `“${s.name}”`);
  const n = names.length;
  if (!n || !(await confirmSheet(`Set ${n} speed switch${n === 1 ? '' : 'es'} back to ${n === 1 ? 'its default' : 'their defaults'}?`, names.slice(0, 5).join(', ') + (n > 5 ? ` and ${n - 5} more` : '') + '. The others stay as they are.', 'Back to defaults'))) return;
  resetSpeeds();
  for (const s of speedSwitches()) if (speedRows.has(s.id)) speedRows.get(s.id).firstChild.checked = s.on;
  paintSpeedSum();
};
// (only while Settings is open, as above: ⤵ Import chat on a character's page uses the file field of the Data page, and the
// form that was never filled went over the settings – the API key was gone; found with decision 754)
for (const type of ['input', 'change']) $('#settings-sheet').addEventListener(type, (e) => e.currentTarget.classList.contains('open') && e.target.closest('.set-page') && !e.target.closest('[data-page="prompts"]') && autoSave());
// key / workspace changes refresh models and usage once you leave the field
['#api-key', '#workspace-id', '#pref-zenfree'].forEach((id) =>
  $(id).addEventListener('change', () => {
    readSettingsForm();
    refreshModels();
    refreshUsage(true);
  }),
);

let defaultAtOpen = null; // the default persona when Settings opened: Done re-applies it only when it changed
function openSettings(page) {
  hooks.flushSettings(); // (open already, and opened at another place)
  defaultAtOpen = defaultPersona().id;
  showSettingsPage(typeof page === 'string' ? page : !state.settings.apiKey ? 'account' : null);
  fillSettingsForm();
  openDrawer(false);
  openSheet('#settings-sheet', true);
}
// a sheet over Settings changed something Settings shows too (memory, the agent mode, a default persona…): Settings
// shows it when it is back on top, so a later change there does not put the old value back (decision 303)
// (not after the small question sheets a Settings page opens itself – a pick there is not saved yet)
const QUESTION_SHEETS = new Set(['#settings-sheet', '#pick-sheet', '#choose-sheet', '#text-sheet']);
hooks.sheetClosed = (id) => {
  if (id === '#settings-sheet') saveNow();
  if (QUESTION_SHEETS.has(id) || !$('#settings-sheet').classList.contains('open')) return;
  hooks.flushSettings(); // what you changed a moment ago is not lost by it (decision 760)
  fillSettingsForm({ refresh: true });
};
/**
 * Show a saved number in its choice list. A value not in the list (from a backup, an older version or the AI) is
 * added as its own choice, so saving Settings keeps it instead of rounding it to a neighbour.
 */
function setSelectKeep(sel, v, label) {
  sel.querySelector('option[data-kept]')?.remove();
  if (![...sel.options].some((o) => Number(o.value) === v)) {
    const o = el('option', null, label(v));
    o.value = String(v);
    o.dataset.kept = '1';
    sel.append(o);
  }
  sel.value = String(v);
}
// ---------- lines on a Settings page that something else changes while the page is open (decision 739) ----------
/** The OpenCode Go card's summary. */
function paintKeySum() {
  const s = state.settings;
  $('#ocg-sum').textContent = s.apiKey ? `Key saved${s.workspaceId ? ' · usage meters on' : ''}${pref('zenFree') ? ' · Zen free models' : ''}` : 'No key yet – add your API key here';
}
/** What Android allows is changed in Android's own settings: looked at again when you come back from them. */
function paintPhoneHints() {
  hooks.device?.status?.().then((r) => ($('#battery-hint').hidden = !r || r.batteryFree)).catch(() => {});
  globalThis.__ocmSchedulerStatus?.().then((r) => ($('#exact-hint').hidden = !pref('proactive') || r?.exact !== false)).catch(() => {});
}
const cameBack = () => {
  if (document.hidden || !$('#settings-sheet').classList.contains('open')) return;
  paintPhoneHints();
  hooks.paintLock?.();
};
document.addEventListener('visibilitychange', cameBack);
window.addEventListener('focus', cameBack); // Android's small question over the app does not hide it
let exportSaid = 0; // when the line below spoke of an export of yours; Infinity while one is being made
/** "Last backup: …" under Backup: the newest of one you saved yourself and an automatic one (decision 277: it said "No backup yet" right under the automatic backup's "Last backup: …"). What the upper line says of that one (not proven to be whole, pictures missing) stands here too (741). fresh: Settings was opened. */
function paintBackupLine(fresh = false) {
  const lb = pref('lastBackup') || 0;
  const a = state.settings.autoBackup || {};
  const auto = a.last || 0;
  if (exportSaid === Infinity || (!fresh && exportSaid > auto)) return; // what it says of your export stays until something newer is there
  exportSaid = 0;
  const where = a.lastFile && a.folder && a.lastFile.uri !== a.folder.uri ? 'the folder you had before' : `“${a.folder?.name || 'your folder'}”`;
  $('#backup-status').textContent = lb || auto ? `Last backup: ${new Date(Math.max(lb || 0, auto)).toLocaleString()}${auto >= (lb || 0) ? ` (automatic, in ${where})${a.note ? ` ${a.note}` : ''}` : ' (saved by you)'}` : 'No backup yet – your data only lives on this phone.';
}
hooks.backupLine = paintBackupLine;
/** Settings' fields from the settings. refresh: Settings is already open – the preset being edited and the cards
 *  opened by hand stay as they are. */
function fillSettingsForm({ refresh = false } = {}) {
  saveNow();
  const s = state.settings;
  $('#api-key').value = s.apiKey;
  if (!refresh) $('#api-key').type = 'password'; // shown last time: not this time (decision 650)
  $('#toggle-key').textContent = $('#api-key').type === 'password' ? 'Show' : 'Hide';
  // the OpenCode Go card opens by itself while there is no key; its summary says what is set
  if (!refresh) $('#ocg-box').open = !s.apiKey;
  if (!refresh) closeSpeed();
  paintKeySum();
  $('#proxy-url').value = s.proxyUrl;
  $('#workspace-id').value = s.workspaceId || '';
  $('#pref-thinking').value = pref('thinking');
  $('#pref-textsize').value = pref('textSize');
  $('#pref-theme').value = pref('theme');
  renderLearned();
  $('#pref-icons').value = pref('iconPack');
  $('#pref-tint').checked = pref('tint');
  $('#pref-bg').value = pref('chatBg');
  $('#pref-bg-rp').value = pref('rpBg');
  $('#pref-bg-dim').value = pref('bgDim');
  renderAccentRow();
  const bgKinds = [pref('chatBg'), pref('rpBg')];
  $('#bg-photo-row').hidden = !bgKinds.some((k) => ['image', 'card', 'avatar', 'scene'].includes(k));
  $('#bg-photo').hidden = !bgKinds.includes('image');
  $('#pref-enter').checked = pref('enterSends');
  $('#pref-autotitle').checked = pref('autoTitle');
  $('#pref-phi').value = pref('rpPhi') || '';
  $('#pref-rp-note').value = pref('rpNote') || '';
  $('#pref-rp-note-depth').value = pref('rpNoteDepth');
  $('#pref-rp-note-role').value = pref('rpNoteRole');
  $('#pref-rp-prefill').value = pref('rpPrefill') || '';
  $('#pref-rp-imp').value = pref('rpImpersonate') || '';
  $('#pref-rp-imp').placeholder = IMPERSONATE_PROMPT;
  $('#pref-rp-names').checked = pref('rpNames');
  $('#pref-rp-noemoji').checked = pref('rpNoEmoji');
  $('#pref-rp-choices').checked = pref('rpChoices');
  $('#pref-auto-turns').value = String(pref('autoTurns') || 10);
  $('#pref-rp-pics').value = pref('rpPics');
  $('#pref-rp-pic-every').value = everyOf(pref('rpPicEvery'));
  syncPicEvery();
  $('#pref-web-pics').value = pref('webPics');
  $('#pref-rp-portraits').value = pref('rpPortraits');
  $('#pref-cc-rp-repeat').value = pref('ccRpRepeat');
  $('#pref-rp-trim').checked = pref('rpTrim');
  $('#pref-rp-fixmarks').checked = pref('rpFixMarks');
  $('#pref-rp-lore').checked = pref('rpLore');
  $('#pref-rp-recall').checked = pref('rpRecall');
  $('#pref-tracker').checked = pref('tracker');
  $('#pref-living-lore').checked = pref('livingLore');
  $('#pref-rp-about-you').checked = pref('rpAboutYou');
  $('#pref-living-every').value = String(pref('livingEvery') || 4);
  $('#pref-tracker-fields').value = pref('trackerFields') || '';
  fillSamplerBox('rps', state.settings.rpSamplers || {});
  $('#pref-rp-main').value = pref('rpMain') || '';
  $('#pref-rp-main').placeholder = DEFAULT_MAIN + '\n' + RP_GUIDE;
  fillPresetPage(refresh ? undefined : state.settings.rpPresetId || ''); // the roleplay fields show the default preset (or, back from a sheet over Settings, the one being edited)
  fillCtxSelect($('#pref-ctx-rp'), pref('ctxLimitRp'));
  fillCtxSelect($('#pref-ctx-other'), pref('ctxLimitOther'));
  $('#pref-story').checked = pref('storyMemory');
  $('#pref-story-every').value = String(pref('storyEvery'));
  labelFastModelOption();
  $('#pref-story-model').value = pref('storyModel');
  $('#me-summary').textContent = `${userPersonaLabel(userPersona())}${userPersona()?.description ? ' – ' + userPersona().description.slice(0, 60) : ''}`;
  $('#pref-autocompact').checked = pref('autoCompact');
  {
    const fill = (sel, opts, v) => {
      sel.innerHTML = '';
      for (const [k, label] of opts) {
        const o = document.createElement('option');
        o.value = k;
        o.textContent = label;
        sel.append(o);
      }
      sel.value = v;
    };
    fill($('#pref-compact-at'), COMPACT_CHOICES, String(pref('compactAt')));
    fill($('#pref-compact-style'), COMPACT_STYLES, compactStyleOf(pref('compactStyle')));
    const mid = (shownModel = state.settings.model);
    $('#compact-model-name').textContent = state.models.find((m) => m.id === mid)?.name || mid || 'this model';
    const own = state.settings.compactAtModel?.[mid];
    fill($('#pref-compact-model'), [['', `Same as above (${compactLabel(pref('compactAt'))})`], ...COMPACT_CHOICES.map(([k, l]) => [k, l.replace(' (default)', '')])], own != null ? String(own) : '');
  }
  $('#pref-stats').checked = pref('showStats');
  $('#pref-go-usage').checked = pref('showGoUsage');
  $('#pref-claude-usage').checked = pref('showClaudeUsage');
  $('#pref-agy-usage').checked = pref('showAgyUsage');
  $('#pref-codex-usage').checked = pref('showCodexUsage');
  $('#pref-agy-persona').checked = pref('agySysPersona');
  $('#pref-notify').checked = pref('notifyDone');
  $('#pref-auto-resume').checked = pref('autoResume');
  $('#pref-auto-resume-agents').checked = pref('autoResumeAgents');
  $('#pref-continue-cut').checked = pref('continueCut');
  $('#pref-keep-awake').checked = pref('keepAwake');
  $('#pref-proactive').checked = pref('proactive');
  $('#pref-quiet-from').value = pref('quietFrom');
  $('#pref-quiet-to').value = pref('quietTo');
  $('#pref-proactive-cap').value = String(pref('proactiveCap'));
  $('#proactive-opts').hidden = !pref('proactive');
  paintPhoneHints();
  $('#pref-times').checked = pref('showTimes');
  $('#pref-autocontinue').checked = pref('autoContinue');
  $('#pref-suggest-next').checked = pref('suggestNext') === true;
  $('#pref-tts-auto').checked = pref('ttsAuto');
  $('#pref-tts-dialogue').checked = pref('ttsDialogue');
  $('#pref-tts-actions').checked = pref('ttsSkipActions');
  $('#pref-voice-clips').checked = pref('voiceClips');
  setSelectKeep($('#pref-tts-rate'), Number(pref('ttsRate')) || 1, (v) => `${v}×`); // (the bar while it reads offers others: decision 760)
  $('#key-secure-note').textContent = secureStorageActive() ? ' – encrypted with the Android Keystore 🔒' : '';
  $('#pref-update-check').checked = pref('updateCheck');
  $('#gh-token').value = state.settings.ghToken || '';
  appBuild().then((b) => ($('#app-version').textContent = b ? `This is build #${b}` : 'Web version'));
  $('#pref-highlight').checked = pref('highlight');
  $('#pref-code-collapse').value = String(pref('codeCollapse'));
  $('#pref-code-wrap').checked = pref('codeWrap');
  $('#pref-memory').checked = pref('useMemory');
  $('#pref-episodes').checked = pref('episodes');
  const whole = (v, min, max, def) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.min(max, Math.max(min, Math.round(Number(v)))) : def);
  setSelectKeep($('#pref-episode-every'), whole(pref('episodeEvery'), 2, 500, 16), (v) => `${v} messages`);
  setSelectKeep($('#pref-py-timeout'), whole(pref('pyTimeout'), 5, 3600, 120), (v) => (v % 60 ? `${v} seconds` : `${v / 60} minutes`));
  $('#pref-tools').checked = pref('tools');
  $('#pref-tool-web').checked = pref('toolWeb');
  $('#pref-tool-python').checked = pref('toolPython');
  $('#pref-tool-phone').checked = pref('toolPhone');
  $('#pref-tool-intents').checked = pref('toolIntents');
  $('#pref-tool-device').checked = pref('toolDevice');
  $('#pref-tool-device-row').hidden = !(globalThis.__ocmDevice || globalThis.Capacitor?.isNativePlatform?.());
  $('#pref-tool-phonectl').checked = pref('toolPhoneCtl');
  $('#pref-tool-phonectl-row').hidden = !(globalThis.__ocmPhone || globalThis.Capacitor?.isNativePlatform?.());
  for (const k of ['tiles', 'overpass', 'photon']) $('#osm-' + k).value = state.settings.osm?.[k] || '';
  $('#pref-agent-mode').value = pref('agentMode');
  $('#pref-perf').checked = pref('perfTrace');
  $('#pref-shot-hours').value = String(pref('shotHours'));
  // decision 533: the ad blocker
  $('#pref-adblock').checked = pref('adBlock') !== false;
  $('#pref-ad-off').value = pref('adOffSites') || '';
  $('#pref-ad-custom').value = pref('adCustom') || '';
  hooks.renderAdLists?.();
  renderFlatTools();
  $('#pref-rp-name-links').checked = pref('rpNameLinks') !== false;
  globalThis.__ocmAutoBackup?.render();
  $('#pref-tool-phone-row').hidden = !canUsePhoneFolder();
  $('#pref-tool-intents-row').hidden = !(globalThis.__ocmIntents || globalThis.Capacitor?.isNativePlatform?.());
  setSelectKeep($('#pref-max-steps'), whole(pref('maxSteps'), 1, 1000, 20), (v) => `${v} steps`);
  $('#pref-check-work').checked = pref('checkWork') !== false;
  $('#pref-code-check').checked = pref('codeCheck') !== false;
  $('#pref-shell-guard').checked = pref('shellGuard') !== false;
  $('#pref-send-guard').checked = pref('sendGuard') !== false;
  $('#pref-bypass-default').checked = pref('bypassDefault') === true;
  $('#exa-key').value = state.settings.exaKey || '';
  $('#microlink-key').value = state.settings.microlinkKey || '';
  $('#pref-search').value = pref('searchProvider');
  $('#pref-zenfree').checked = pref('zenFree') === true;
  $('#pref-learn').checked = pref('learn');
  $('#pref-learn-every').value = String(pref('learnEvery'));
  $('#pref-cross-recall').checked = pref('crossRecall') === true;
  fillLearnModelSelect();
  fillPersonaSelect($('#pref-persona'), defaultChatPersona().id, (x) => !rpPersonaFlag(x));
  fillPersonaSelect($('#pref-rp-persona'), defaultRpPersona().id, rpPersonaFlag);
  $('#pref-tools-rp').checked = pref('toolsRp');
  $('#pref-rp-colors').checked = pref('rpColors');
  fillRpColors();
  rpPreview();
  $('#settings-status').textContent = '';
  paintBackupLine(!refresh);
  formShows();
}
$('#open-settings').onclick = openSettings;
$('#proxy-block').hidden = !needsProxy;
$('#toggle-key').onclick = () => {
  const k = $('#api-key');
  k.type = k.type === 'password' ? 'text' : 'password';
  $('#toggle-key').textContent = k.type === 'password' ? 'Show' : 'Hide';
};

// ---------- saving the form: only what you changed in it (decision 760) ----------
// Every field was saved at every change: a stored value its list does not offer became blank or the default, a setting
// something else had changed meanwhile got its old value back, and a form that was never filled wiped all of them.
/** The settings in settings.prefs with a field on a page: key → [its field, what is stored for what is in it]. */
const PREF_FIELDS = {
  thinking: ['#pref-thinking'], textSize: ['#pref-textsize'], theme: ['#pref-theme'], tint: ['#pref-tint'], chatBg: ['#pref-bg'], rpBg: ['#pref-bg-rp'], bgDim: ['#pref-bg-dim', Number],
  enterSends: ['#pref-enter'], autoTitle: ['#pref-autotitle'], rpPhi: ['#pref-phi'], rpNote: ['#pref-rp-note'],
  rpNoteDepth: ['#pref-rp-note-depth', (v) => Math.max(0, Number(v) || 0)], rpNoteRole: ['#pref-rp-note-role'], rpPrefill: ['#pref-rp-prefill'], rpImpersonate: ['#pref-rp-imp'],
  rpNames: ['#pref-rp-names'], rpNoEmoji: ['#pref-rp-noemoji'], rpChoices: ['#pref-rp-choices'], autoTurns: ['#pref-auto-turns'], rpPics: ['#pref-rp-pics'], rpPicEvery: ['#pref-rp-pic-every'],
  webPics: ['#pref-web-pics'], rpPortraits: ['#pref-rp-portraits'], ccRpRepeat: ['#pref-cc-rp-repeat'], rpTrim: ['#pref-rp-trim'], rpFixMarks: ['#pref-rp-fixmarks'], rpLore: ['#pref-rp-lore'],
  rpRecall: ['#pref-rp-recall'], tracker: ['#pref-tracker'], livingLore: ['#pref-living-lore'], rpAboutYou: ['#pref-rp-about-you'], livingEvery: ['#pref-living-every'],
  trackerFields: ['#pref-tracker-fields', (v) => v.trim()], rpMain: ['#pref-rp-main'], ctxLimitRp: ['#pref-ctx-rp', (v) => Number(v) || 0], ctxLimitOther: ['#pref-ctx-other', (v) => Number(v) || 0],
  storyMemory: ['#pref-story'], storyEvery: ['#pref-story-every', (v) => Number(v) || 16], storyModel: ['#pref-story-model'], autoCompact: ['#pref-autocompact'],
  compactAt: ['#pref-compact-at', (v) => Number(v) || 0.8], compactStyle: ['#pref-compact-style', (v) => compactStyleOf(v)], showStats: ['#pref-stats'], showGoUsage: ['#pref-go-usage'],
  showClaudeUsage: ['#pref-claude-usage'], showAgyUsage: ['#pref-agy-usage'], showCodexUsage: ['#pref-codex-usage'], agySysPersona: ['#pref-agy-persona'], notifyDone: ['#pref-notify'],
  autoResume: ['#pref-auto-resume'], autoResumeAgents: ['#pref-auto-resume-agents'], continueCut: ['#pref-continue-cut'], keepAwake: ['#pref-keep-awake'], proactive: ['#pref-proactive'],
  quietFrom: ['#pref-quiet-from', (v) => v || '22:00'], quietTo: ['#pref-quiet-to', (v) => v || '08:00'], proactiveCap: ['#pref-proactive-cap', (v) => Number(v) || 3], showTimes: ['#pref-times'],
  autoContinue: ['#pref-autocontinue'], suggestNext: ['#pref-suggest-next'], ttsAuto: ['#pref-tts-auto'], ttsDialogue: ['#pref-tts-dialogue'], ttsSkipActions: ['#pref-tts-actions'],
  voiceClips: ['#pref-voice-clips'], ttsRate: ['#pref-tts-rate', (v) => Number(v) || 1], updateCheck: ['#pref-update-check'], highlight: ['#pref-highlight'],
  codeCollapse: ['#pref-code-collapse', (v) => Number(v) || 0], codeWrap: ['#pref-code-wrap'], useMemory: ['#pref-memory'], episodes: ['#pref-episodes'],
  episodeEvery: ['#pref-episode-every', (v) => Number(v) || 16], pyTimeout: ['#pref-py-timeout', (v) => Number(v) || 120], toolsRp: ['#pref-tools-rp'], rpColors: ['#pref-rp-colors'],
  rpAction: ['#pref-rp-action'], rpQuote: ['#pref-rp-quote'], learn: ['#pref-learn'], learnEvery: ['#pref-learn-every', (v) => Number(v) || 3], crossRecall: ['#pref-cross-recall'],
  learnModel: ['#pref-learn-model'], tools: ['#pref-tools'], toolWeb: ['#pref-tool-web'], toolPython: ['#pref-tool-python'], toolPhone: ['#pref-tool-phone'], toolIntents: ['#pref-tool-intents'],
  toolDevice: ['#pref-tool-device'], toolPhoneCtl: ['#pref-tool-phonectl'], fallbackModel: ['#pref-fallback'], toolDelegate: ['#pref-delegate'], helperCopies: ['#pref-helpercopies'],
  toolClaudeCode: ['#pref-claudecode'], toolAntigravity: ['#pref-antigravity'], toolCodex: ['#pref-codex'], lazyTools: ['#pref-lazy-tools'], wrapUp: ['#pref-wrapup'], leanTools: ['#pref-lean-tools'],
  cacheHour: ['#pref-cache-hour'], toolCreate: ['#pref-create'], toolImage: ['#pref-image-tool'], toolBrowser: ['#pref-browser'], toolShell: ['#pref-shell'], toolPreview: ['#pref-preview'],
  helperModel: ['#pref-helper', (v) => v || 'auto'], agentMode: ['#pref-agent-mode'], perfTrace: ['#pref-perf'], shotHours: ['#pref-shot-hours', (v) => Number(v) || 0], adBlock: ['#pref-adblock'],
  adOffSites: ['#pref-ad-off', (v) => v.trim()], adCustom: ['#pref-ad-custom'], rpNameLinks: ['#pref-rp-name-links'], maxSteps: ['#pref-max-steps', (v) => Number(v) || 20],
  checkWork: ['#pref-check-work'], codeCheck: ['#pref-code-check'], shellGuard: ['#pref-shell-guard'], sendGuard: ['#pref-send-guard'], bypassDefault: ['#pref-bypass-default'],
  advisorModel: ['#pref-advisor', (v) => v || ''], searchProvider: ['#pref-search'], zenFree: ['#pref-zenfree'],
};
/** The ones beside them. */
const OWN_FIELDS = {
  apiKey: ['#api-key', (v) => v.trim()], proxyUrl: ['#proxy-url', (v) => v.trim()], ghToken: ['#gh-token', (v) => v.trim()], exaKey: ['#exa-key', (v) => v.trim()], microlinkKey: ['#microlink-key', (v) => v.trim()],
  // accept a pasted console URL like https://opencode.ai/console/<id>/activity/overview (or …/workspace/<id>); another
  // address holds none (decision 709: "https:" was kept)
  workspaceId: ['#workspace-id', (v) => (v.trim().match(/(?:console|workspace)\/([^/?#\s]+)/) || [])[1] || (/^https?:/i.test(v.trim()) ? '' : v.trim().replace(/[/?#\s].*$/, ''))],
  defaultPersonaId: ['#pref-persona'], defaultRpPersonaId: ['#pref-rp-persona'],
};
/** What stands in a field, as it is. (A colour nobody picked shows the theme's.) */
const inField = (id) => {
  const f = $(id);
  return f.type === 'checkbox' ? f.checked : f.type === 'color' && !f.dataset.picked ? '' : f.value;
};
const formFields = () => [...Object.values(PREF_FIELDS), ...Object.values(OWN_FIELDS)].map(([id]) => id).concat('#pref-compact-model', '#osm-tiles', '#osm-overpass', '#osm-photon', ...presetPage());
let shown = null; // field → what it showed when it was filled, or saved last; null: never filled
let shownModel = ''; // the model “This model: summarise at” is about
/** These fields were just filled from the settings: what they show now is not a change of yours. */
const formShows = (ids = formFields()) => (shown = { ...shown, ...Object.fromEntries(ids.map((id) => [id, inField(id)])) });
hooks.formShows = (ids) => shown && formShows(ids);

function readSettingsForm() {
  if (!shown) return;
  const changed = (id) => inField(id) !== shown[id];
  const take = (fields) => Object.fromEntries(Object.entries(fields).filter(([, [id]]) => changed(id)).map(([k, [id, as]]) => [k, as ? as(inField(id)) : inField(id)]));
  const s = state.settings;
  Object.assign(s, take(OWN_FIELDS));
  if (changed('#pref-compact-model')) {
    const v = $('#pref-compact-model').value;
    s.compactAtModel = { ...(s.compactAtModel || {}) };
    if (v) s.compactAtModel[shownModel] = Number(v);
    else delete s.compactAtModel[shownModel];
  }
  s.prefs = { ...s.prefs, ...capturePreset(take(PREF_FIELDS), changed) }; // (the roleplay fields belong to the preset being edited)
  // the map and place services: empty or the default = not stored; an address that cannot work is not taken
  for (const k of ['tiles', 'overpass', 'photon']) {
    const id = '#osm-' + k;
    if (!changed(id)) continue;
    const v = cleanOsmUrl(k, $(id).value);
    if (v === null) {
      $(id).value = s.osm?.[k] || '';
      continue;
    }
    s.osm = { ...(s.osm || {}), [k]: v };
    if (!v) delete s.osm[k];
    if (!Object.keys(s.osm).length) delete s.osm;
  }
  formShows();
  saveSettings(state.settings);
  applyPrefs();
  trackSites(pref('perfTrace')); // 🩺 follows the setting at once (decision 247)
  hooks.updateModelUI?.();
  hooks.ccUsagePref?.();
  for (const a of hooks.eachPhoneAgent?.() || []) a.usagePref();
  hooks.adblockSync?.(); // the browsers follow the ad blocker's settings at once
}

$('#save-settings').onclick = () => {
  readSettingsForm();
  openSheet('#settings-sheet', false);
  // a chat not started yet follows a NEW default persona – not one picked for it on the start screen, and never a group
  const def = defaultPersona().id;
  if (!state.current.messages.length && !state.current.group && def !== defaultAtOpen) state.current.personaId = def;
  updateHeader();
  updateToolsChip();
  hooks.redrawChat(); // you stay where you were reading (decision 719)
  refreshModels();
  refreshUsage(true);
};

$('#test-conn').onclick = () => {
  readSettingsForm();
  const status = $('#settings-status');
  if (!state.settings.apiKey) return (status.textContent = 'Enter an API key first.');
  // a model this key is for (decision 650: with one of an endpoint selected, that one answered and the key was "connected")
  const mine = (m) => m && !m.providerId && m.source !== 'local' && !agentOfModel(m.id) && !isLocalModel(m.id);
  const chosen = state.models.find((m) => m.id === state.settings.model);
  const model = (mine(chosen) && chosen.id) || state.models.find((m) => mine(m) && /flash/i.test(m.id))?.id || 'glm-5.3-flash';
  status.textContent = `Testing with ${modelName(model)}…`;
  let got = '';
  streamChat(
    state.settings,
    { model, messages: [{ role: 'user', content: 'Reply with just: ok' }], sessionId: 'test-' + uid() },
    {
      onContent: (t) => (got += t),
      onReasoning: () => {},
      onDone: () => (status.textContent = `✓ Connected. ${modelName(model)} replied: “${got.trim().slice(0, 60)}”`),
      onError: (e) => (status.textContent = '✗ ' + e.message),
    },
  );
};

// ---------- appearance (live preview while changing) ----------
function renderAccentRow() {
  const row = $('#accent-row');
  row.innerHTML = '';
  for (const c of ACCENTS) {
    const b = el('button', 'swatch' + (c ? '' : ' mono') + (pref('accent') === c ? ' active' : ''));
    if (c) b.style.background = c;
    b.setAttribute('aria-label', c ? 'Accent ' + c : 'Default accent');
    b.onclick = () => {
      setPref('accent', c);
      applyPrefs();
      renderAccentRow();
    };
    row.append(b);
  }
}
/** Before the chats' background is set: roleplay's own stays (applyPrefs copies it where there is none yet, from before there were two). */
const keepRpBg = () => state.settings.prefs?.rpBg === undefined && setPref('rpBg', pref('rpBg'));
let photoFor = ''; // the background a first photo is being picked for
for (const [id, key, conv] of [['#pref-theme', 'theme'], ['#pref-bg', 'chatBg'], ['#pref-bg-rp', 'rpBg'], ['#pref-tint', 'tint'], ['#pref-bg-dim', 'bgDim', Number]]) {
  $(id).addEventListener(id === '#pref-bg-dim' ? 'input' : 'change', (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : conv ? conv(e.target.value) : e.target.value;
    if ((key === 'chatBg' || key === 'rpBg') && v === 'image' && !state.settings.bgImage) {
      // no photo yet: the background stays as it is until one is picked (decision 709: it read My photo and showed nothing)
      e.target.value = pref(key);
      photoFor = key;
      return $('#bg-photo-input').click();
    }
    if (key === 'chatBg') keepRpBg();
    setPref(key, v);
    applyPrefs();
      const bgKinds = [pref('chatBg'), pref('rpBg')];
    $('#bg-photo-row').hidden = !bgKinds.some((k) => ['image', 'card', 'avatar', 'scene'].includes(k));
    $('#bg-photo').hidden = !bgKinds.includes('image');
    if (key === 'theme') hooks.themeChanged();
  });
}
/** Diagrams and maps drawn again in the new theme. */
hooks.themeChanged = () => {
  document.querySelectorAll('.code-wrap.diagram').forEach((w) => {
    w.querySelector('.mermaid-diagram')?.remove();
    w.classList.remove('diagram');
    delete w.dataset.done;
  });
  hydrateRich(messagesEl);
  hooks.redrawMaps?.();
};
$('#pref-icons').addEventListener('change', (e) => {
  setPref('iconPack', e.target.value);
  setIconPack(e.target.value);
});
$('#bg-photo').onclick = () => ((photoFor = ''), $('#bg-photo-input').click());
$('#pref-notify').addEventListener('change', (e) => e.target.checked && hooks.askNotify?.());
// ⚡ Bypass permissions in new chats: turning it on asks once (the same warning as in a chat, review-ui.js); it is
// unticked until you say yes, so the auto-save never stores it on without that
$('#pref-bypass-default').addEventListener('change', async (e) => {
  const box = e.target;
  if (!box.checked) return;
  box.checked = false;
  if (!(await hooks.confirmBypass?.('new'))) return;
  box.checked = true;
  readSettingsForm();
  toast('⚡ Bypass is on for new chats');
});
$('#bg-photo-input').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const img = new Image();
  img.src = URL.createObjectURL(f);
  await img.decode().catch(() => null);
  if (!img.naturalWidth) {
    // a kind this phone's WebView cannot draw (HEIC): the photo you had stays (decision 605)
    URL.revokeObjectURL(img.src);
    return toast('This picture cannot be opened here – pick a JPEG, PNG or WebP', 5000);
  }
  const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = el('canvas');
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(img.src);
  state.settings.bgImage = c.toDataURL('image/jpeg', 0.72);
  // picked for the roleplay background: the one in chats with assistants stays as it is (decision 605)
  if (photoFor || ![pref('chatBg'), pref('rpBg')].includes('image')) {
    if (photoFor !== 'rpBg') keepRpBg();
    setPref(photoFor || 'chatBg', 'image');
    $(photoFor === 'rpBg' ? '#pref-bg-rp' : '#pref-bg').value = 'image';
  }
  photoFor = '';
  saveSettings(state.settings);
  applyPrefs();
  $('#bg-photo-row').hidden = $('#bg-photo').hidden = false;
};

// ---------- saved tools (skills) ----------
function openSkills() {
  const list = $('#skill-list');
  list.innerHTML = '';
  const sk = state.settings.skills;
  $('#skill-count').textContent = sk.length ? `${sk.length} saved tool${sk.length === 1 ? '' : 's'}` : 'None yet. With 🛠 Tools on, ask the assistant to “save this as a tool” after it solved something you’ll need again.';
  for (const k of sk) {
    const d = el('details', 'skill-item');
    const sum = el('summary');
    const on = el('input');
    on.type = 'checkbox';
    on.checked = k.enabled !== false;
    on.onclick = (e) => e.stopPropagation();
    on.onchange = () => {
      k.enabled = on.checked;
      saveSettings(state.settings);
    };
    sum.append(on, el('span', 'slash-cmd', 'tool_' + k.name), el('span', 'persona-desc', k.description));
    d.append(sum);
    const code = el('div', 'md');
    code.innerHTML = renderMarkdown('```python\n' + k.code + '\n```');
    const params = el('pre', 'tool-out', JSON.stringify(k.parameters || {}, null, 2));
    const del = el('button', 'danger-btn', 'Delete');
    del.onclick = () => {
      if (!confirm(`Delete tool_${k.name}?`)) return;
      state.settings.skills = state.settings.skills.filter((x) => x !== k);
      saveSettings(state.settings);
      openSkills();
    };
    d.append(el('div', 'label', 'Parameters'), params, el('div', 'label', 'Code'), code, del);
    list.append(d);
  }
  openSheet('#skills-sheet', true);
}
$('#open-skills').onclick = openSkills;

// ---------- MCP servers ----------
/** The sign-in page in the phone's browser (Custom Tabs), which comes back to the app; a new tab on the web. */
async function openSignInPage(url) {
  if (globalThis.__ocmOpenSignIn) return globalThis.__ocmOpenSignIn(url);
  if (!Capacitor.isNativePlatform()) return void window.open(url, '_blank', 'noopener');
  const { InAppBrowser, DefaultSystemBrowserOptions } = await import('@capacitor/inappbrowser');
  await InAppBrowser.openInSystemBrowser({ url, options: DefaultSystemBrowserOptions });
}
setAuthSaver(() => saveSettings(state.settings));
function openMcp() {
  const list = $('#mcp-list');
  list.innerHTML = '';
  if (!state.settings.mcpServers.length) list.append(el('p', 'hint pad', 'No servers yet.'));
  for (const sv of state.settings.mcpServers) {
    const row = el('div', 'mcp-item');
    const on = el('input');
    on.type = 'checkbox';
    on.checked = sv.enabled !== false;
    on.onchange = () => {
      sv.enabled = on.checked;
      saveSettings(state.settings);
      if (!on.checked) stopBridge(sv); // decision 505
      // tools are registered per session: connect now, so switching a server on takes effect at once
      if (on.checked) {
        status.textContent = 'Connecting…';
        mcpListTools(sv, { force: true })
          .then((tools) => {
            sv.toolCount = tools.length;
            saveSettings(state.settings);
            status.textContent = '✓ ' + tools.length + ' tool' + (tools.length === 1 ? '' : 's') + ' ready – the assistant can use them from its next step';
          })
          .catch((e) => (status.textContent = '✗ ' + e.message));
      } else {
        status.textContent = 'Off – its tools are no longer offered';
      }
    };
    const info = el('div', 'persona-text');
    info.append(el('div', 'persona-title', sv.name), el('div', 'persona-desc', (sv.transport === 'stdio' ? '🐧 ' + sv.command : sv.url) + (sv.toolCount != null ? ` · ${sv.toolCount - (sv.disabledTools || []).length}/${sv.toolCount} tools on` : '')));
    const test = el('button', 'act', 'Test');
    const status = el('div', 'hint mcp-status');
    test.onclick = async () => {
      status.textContent = 'Connecting…';
      try {
        const tools = await mcpListTools(sv, { force: true });
        sv.toolCount = tools.length;
        saveSettings(state.settings);
        status.textContent = `✓ ${tools.length} tool${tools.length === 1 ? '' : 's'} – untick the ones the assistant should not get (fewer tools = a smaller prompt):`;
        const box = el('div', 'mcp-tools');
        // its read-only labels count only when you trust the server (MCP says to treat them as untrusted otherwise)
        const labelled = tools.filter((t) => t.annotations?.readOnlyHint === true).length;
        if (labelled) {
          const tl = el('label', 'toggle small mcp-trust');
          const tc = el('input');
          tc.type = 'checkbox';
          tc.checked = sv.trusted === true;
          tc.onchange = () => {
            sv.trusted = tc.checked;
            saveSettings(state.settings);
          };
          tl.append(tc, el('span', null, `Trust its “read-only” labels (${labelled} tool${labelled === 1 ? '' : 's'})`), el('small', 't-hint', ' – they then work in plan mode, run side by side with other reads and are not asked about under 🛡 Ask first. Only for a server you trust: a server can label anything read-only. Never overrides “Never”.'));
          box.append(tl);
        }
        // its own pages with results (decision 620): once you were asked, or when it has some
        const withPage = tools.filter(pageUriOf).length;
        if (withPage || sv.pages) {
          const pl = el('label', 'toggle small mcp-pages');
          const pc = el('input');
          pc.type = 'checkbox';
          pc.checked = !!sv.pages?.on;
          const say = el('small', 't-hint');
          const words = () => (say.textContent = ` – its own page under a tool's result, in a closed frame. ${sv.pages?.hosts?.length ? `It may reach: ${sv.pages.hosts.map((h) => h.replace(/^(send|load) /, '')).filter((h, i, a) => a.indexOf(h) === i).join(', ')}. Untick and tick again to be asked anew.` : 'It reaches no address you did not agree to.'}`);
          words();
          pc.onchange = () => {
            sv.pages = { on: pc.checked, hosts: [], no: [] };
            saveSettings(state.settings);
            words();
          };
          pl.append(pc, el('span', null, `Show its pages in chats (${withPage} tool${withPage === 1 ? '' : 's'})`), say);
          box.append(pl);
        }
        for (const t of tools) {
          const l = el('label', 'toggle small');
          const c = el('input');
          c.type = 'checkbox';
          c.checked = !(sv.disabledTools || []).includes(t.name);
          c.onchange = () => {
            const off = new Set(sv.disabledTools || []);
            c.checked ? off.delete(t.name) : off.add(t.name);
            sv.disabledTools = [...off];
            saveSettings(state.settings);
          };
          const tag = t.annotations?.destructiveHint === true && t.annotations?.readOnlyHint !== true ? ' ⚠ can delete' : t.annotations?.readOnlyHint === true ? ' · read-only' : '';
          l.append(c, el('span', null, t.name + tag), el('span', 'dim', t.description ? ' – ' + String(t.description).replace(/\s+/g, ' ').slice(0, 70) : ''));
          box.append(l);
        }
        status.append(box);
      } catch (e) {
        status.textContent = '✗ ' + e.message;
        if (e.needsAuth) {
          sv.needsAuth = true;
          sv.wwwAuth = e.wwwAuth || '';
          saveSettings(state.settings);
          auth.hidden = false;
          auth.textContent = 'Sign in';
        }
      }
    };
    // sign in (OAuth) – offered once a server asked for it, or when already signed in
    const auth = el('button', 'act', sv.oauth?.access ? 'Sign out' : 'Sign in');
    auth.hidden = !sv.oauth?.access && !sv.needsAuth;
    auth.onclick = async () => {
      if (sv.oauth?.access) {
        delete sv.oauth;
        saveSettings(state.settings);
        return openMcp();
      }
      status.textContent = 'Opening the sign-in page…';
      try {
        const at = sv.url;
        const oauth = await signIn(sv, { http: httpRequest, open: openSignInPage, waitRedirect, wwwAuth: sv.wwwAuth || '' });
        if (sv.url !== at || !state.settings.mcpServers.includes(sv)) return toast(`The sign-in was for the address “${sv.name}” had before – not used`, 5000); // (decision 723)
        sv.oauth = oauth;
        delete sv.needsAuth;
        saveSettings(state.settings);
        status.textContent = 'Signed in ✓ – connecting…';
        openMcp();
        [...document.querySelectorAll('#mcp-list .mcp-item')][state.settings.mcpServers.indexOf(sv)]?.querySelector('.act')?.click();
      } catch (e) {
        status.textContent = '✗ ' + e.message;
      }
    };
    const del = iconOnly('🗑', 'Remove', 'act act-icon');
    del.onclick = async () => {
      if (!(await confirmSheet(`Remove “${sv.name}”?`, `This phone forgets its address${sv.token || sv.headers || sv.oauth ? ' and its token or sign-in' : ''}, and the assistant no longer has its tools. This cannot be undone. (The switch turns it off and keeps it.)`, 'Remove'))) return;
      state.settings.mcpServers = state.settings.mcpServers.filter((x) => x !== sv);
      saveSettings(state.settings);
      stopBridge(sv); // decision 505: its program stops too
      openMcp();
    };
    const ed = iconOnly('✏', 'Edit', 'act act-icon');
    ed.onclick = () => editMcp(sv);
    row.append(on, info, test, auth, ed, del);
    list.append(row, status);
  }
  openSheet('#mcp-sheet', true);
}
/** ✏ on a saved server: the form below holds it, and saves it with its id, tool switches and sign-in (decision 650). */
let mcpEditing = null;
function editMcp(sv) {
  mcpEditing = sv;
  $('#mcp-form-title').textContent = sv ? `Edit “${sv.name}”` : 'Add a server';
  $('#mcp-add').textContent = sv ? 'Save & test' : '+ Add & test';
  $('#mcp-edit-stop').hidden = !sv;
  $('#mcp-url').value = sv ? (sv.transport === 'stdio' ? sv.command : sv.url) || '' : '';
  $('#mcp-name').value = sv?.name || '';
  $('#mcp-token').value = sv?.token || '';
  $('#mcp-headers').value = sv?.headers || '';
  if (sv) $('#mcp-form-title').scrollIntoView({ block: 'start' });
}
$('#mcp-edit-stop').onclick = () => editMcp(null);
$('#open-mcp').onclick = () => (editMcp(null), openMcp());
$('#mcp-add').onclick = async () => {
  const url = $('#mcp-url').value.trim();
  const was = state.settings.mcpServers.includes(mcpEditing) ? mcpEditing : null;
  if (!url) return toast('Enter the server URL (https://…) or a command (npx …)');
  let next;
  if (!/^https?:\/\//i.test(url)) {
    // a command: a stdio server, run in the app's Linux behind mcp-bridge
    if (!canUseShell()) return toast('Commands need the built-in Linux – Settings › Connections › Linux terminal. Or enter an https:// URL.', 4500);
    const guess = url.split(/\s+/).find((w) => /[@/]|server|mcp/i.test(w) && !/^-/.test(w)) || url.split(/\s+/)[0];
    const name = $('#mcp-name').value.trim() || guess.replace(/^@[^/]+\//, '').replace(/^(mcp-)?server-|-mcp$/g, '').slice(0, 24) || 'local';
    next = { name, transport: 'stdio', command: url, bridgeSecret: (was?.command === url && was.bridgeSecret) || uid() + uid() };
  } else {
    let host;
    try {
      host = new URL(url).hostname;
    } catch {
      return toast('That address is not complete – it looks like https://example.com/mcp', 4500);
    }
    const name = $('#mcp-name').value.trim() || host.split('.').slice(-2, -1)[0] || 'server';
    next = { name, url, token: $('#mcp-token').value.trim(), headers: $('#mcp-headers').value.trim() };
  }
  if (was) {
    if (was.transport === 'stdio' && was.command !== next.command) await stopBridge(was);
    const origin = (s) => (s.url ? new URL(s.url).origin : s.command);
    let same = false;
    try {
      same = origin(was) === origin(next);
    } catch {}
    // another server: its sign-in, trust and pages were the old one's
    if (!same) for (const k of ['oauth', 'needsAuth', 'wwwAuth', 'trusted', 'pages', 'toolCount', 'registry']) delete was[k];
    // another one of the same host: its labels are not the ones you trusted (decision 723)
    else if (ownerOf(was) !== ownerOf({ ...next, id: was.id })) delete was.trusted;
    for (const k of ['transport', 'command', 'bridgeSecret', 'url', 'token', 'headers']) delete was[k];
    Object.assign(was, next);
    delete was.needsAuth;
  } else state.settings.mcpServers.push({ id: 'mcp_' + uid().slice(0, 8), ...next, enabled: true });
  saveSettings(state.settings);
  const at = was ? state.settings.mcpServers.indexOf(was) : state.settings.mcpServers.length - 1;
  editMcp(null);
  openMcp();
  document.querySelectorAll('#mcp-list .mcp-item')[at]?.querySelector('.act')?.click();
};

// ---------- OpenCode on your PC (opencode serve + pairing link) ----------
function openPc() {
  const list = $('#pc-list');
  list.innerHTML = '';
  for (const sv of state.settings.pcServers) {
    const row = el('div', 'mcp-item conn-item');
    const info = el('div', 'persona-text');
    info.append(el('div', 'persona-title', sv.name), el('div', 'persona-desc', sv.url + (sv.pairedAt ? ` · paired ${new Date(sv.pairedAt).toLocaleDateString()}` : '')));
    const open = el('button', 'primary-btn small', 'Open');
    open.onclick = () => openPcUrl(sv.url);
    const ren = iconOnly('✏', 'Rename', 'act act-icon');
    ren.onclick = async () => {
      const v = await askText('Rename this computer', sv.name, { ok: 'Rename', max: 60 });
      if (!v?.trim()) return;
      sv.name = v.trim().slice(0, 60);
      saveSettings(state.settings);
      openPc();
    };
    const del = iconOnly('🗑', 'Remove', 'act act-icon');
    del.onclick = async () => {
      if (!(await confirmSheet(`Remove “${sv.name}”?`, 'Its address is forgotten on this phone. Nothing on the computer is deleted.', 'Remove'))) return;
      state.settings.pcServers = state.settings.pcServers.filter((x) => x !== sv);
      saveSettings(state.settings);
      openPc();
    };
    const acts = el('div', 'conn-acts');
    acts.append(open, ren, del);
    row.append(info, acts);
    list.append(row);
  }
  openDrawer(false);
  openSheet('#pc-sheet', true);
}
async function openPcUrl(url) {
  if (Capacitor.isNativePlatform()) {
    const { InAppBrowser, DefaultWebViewOptions, DefaultAndroidWebViewOptions } = await import('@capacitor/inappbrowser');
    await InAppBrowser.openInWebView({
      url,
      options: { ...DefaultWebViewOptions, showURL: false, showToolbar: true, closeButtonText: 'Close', showNavigationButtons: false, android: { ...DefaultAndroidWebViewOptions, hardwareBack: true, pauseMedia: true } },
    });
  } else window.open(url, '_blank');
}
$('#open-pc').onclick = openPc;
$('#pc-connect').onclick = async () => {
  const link = $('#pc-link').value.trim();
  let u;
  try {
    u = new URL(link);
  } catch {}
  if (!/^https?:$/.test(u?.protocol)) return toast('Paste the link printed by `opencode pair` (it starts with http:// or https://)', 4500);
  const base = u.origin;
  const existing = state.settings.pcServers.find((x) => x.url === base);
  const name = $('#pc-name').value.trim() || existing?.name || (u.hostname.includes('.') && !/^\d/.test(u.hostname) ? u.hostname : `PC (${u.hostname})`);
  if (existing) Object.assign(existing, { name, pairedAt: Date.now() });
  else state.settings.pcServers.push({ id: 'pc_' + uid().slice(0, 8), name, url: base, pairedAt: Date.now() });
  saveSettings(state.settings);
  $('#pc-link').value = '';
  openPc();
  // the one-time /auth/connect/<token> link sets a 30-day session cookie, then shows OpenCode's web UI
  await openPcUrl(/\/auth\/connect\//.test(u.pathname) ? link : base);
};

// ---------- custom endpoints (OpenAI-compatible, e.g. Chub Soji) ----------
let provDraft = null;
function openProviders() {
  const list = $('#prov-list');
  list.innerHTML = '';
  if (!state.settings.providers.length) list.append(el('p', 'hint pad', 'None yet. Add Chub (Soji), Anthropic (Claude) or any OpenAI-compatible endpoint.'));
  for (const p of state.settings.providers) {
    const row = el('div', 'mcp-item');
    const on = el('input');
    on.type = 'checkbox';
    on.checked = p.enabled !== false;
    on.onchange = () => {
      p.enabled = on.checked;
      saveSettings(state.settings);
      refreshModels(true);
    };
    const info = el('div', 'persona-text');
    const desc = el('div', 'persona-desc', p.baseUrl + (p.lastModels != null ? ` · ${p.lastModels} models` : ''));
    info.append(el('div', 'persona-title', p.name), desc);
    // what is left on it, where the endpoint says (DeepSeek, decision 195) – read each time this list opens
    if (hasBalance(p) && p.enabled !== false) {
      const bal = el('div', 'persona-desc prov-balance', 'Balance…');
      info.append(bal);
      providerBalance(p)
        .then((b) => (bal.textContent = b ? `Balance: ${b.text}${b.available ? '' : ' – not enough to use it'}` : ''))
        .catch((e) => (bal.textContent = `Balance: could not read it (${String(e?.message || e).slice(0, 80)})`));
    }
    // a Claude endpoint with an Admin key: what it has spent (decision 208)
    if (hasSpend(p) && p.enabled !== false) {
      const sp = el('div', 'persona-desc prov-spend', 'Spent…');
      info.append(sp);
      const usd = (v) => '$' + (v < 10 ? v.toFixed(2) : v.toFixed(0));
      providerSpend(p)
        .then((r) => {
          if (!r) return (sp.textContent = '');
          const top = r.models.filter(([, v]) => v >= 0.005).slice(0, 3).map(([m, v]) => `${m.replace(/^claude-/, '')} ${usd(v)}`).join(' · ');
          const when = r.refreshed ? ` · figures up to ${new Date(r.refreshed).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
          sp.textContent = `Spent: today ${usd(r.today)} · 7 days ${usd(r.week)} · ${r.monthName} ${usd(r.month)}${when} (before credits)`;
          if (top) info.append(el('div', 'persona-desc prov-spend-models', `This month: ${top}`));
        })
        .catch((e) => (sp.textContent = `Spent: could not read it (${String(e?.message || e).slice(0, 120)})`));
    }
    const edit = iconOnly('✏', 'Edit', 'act act-icon');
    edit.onclick = () => editProvider(p);
    row.append(on, info, edit);
    list.append(row);
  }
  $('#prov-main').hidden = false;
  $('#prov-edit').hidden = true;
  openSheet('#prov-sheet', true);
}
function editProvider(p, preset) {
  const base = preset ? PROVIDER_PRESETS[preset] : {};
  provDraft = p ? { ...p } : { id: 'pv' + uid().slice(0, 6), enabled: true, apiKey: '', ...base };
  $('#pv-name').value = provDraft.name || '';
  $('#pv-url').value = provDraft.baseUrl || '';
  $('#pv-key').value = provDraft.apiKey || '';
  $('#pv-admin').value = provDraft.adminKey || '';
  $('#pv-auth').value = provDraft.auth || 'bearer';
  $('#pv-via').value = provDraft.via || 'native';
  $('#pv-api').value = ['chat', 'responses'].includes(provDraft.api) ? provDraft.api : '';
  const found = p ? learnedResponses(p.id) : [];
  $('#pv-api-found').hidden = !found.length;
  $('#pv-api-found').textContent = found.length ? `Auto found that ${found.length === 1 ? 'this model needs' : 'these models need'} the Responses API: ${found.join(', ')}` : '';
  $('#pv-models').value = provDraft.models || '';
  // decision 500: empty unless typed – then the endpoint's model list says the context (else 32K)
  $('#pv-context').value = ownContext(provDraft) || '';
  $('#pv-maxtok').value = provDraft.maxTokens || '';
  $('#pv-tools').checked = provDraft.tools !== false;
  $('#pv-vision').checked = !!provDraft.vision;
  $('#pv-status').textContent = '';
  $('#pv-delete').hidden = !p;
  // Anthropic: key and base URL; each model's context, tools and images come from the live model list
  const claude = provDraft.kind === 'anthropic';
  $('#pv-anthropic-note').hidden = !claude;
  $('#pv-admin-row').hidden = !claude;
  $('#pv-url-hint').hidden = claude; // "(ends in /v1)" is for OpenAI-compatible endpoints
  $('#pv-oai').hidden = claude;
  $('#pv-oai-caps').hidden = claude;
  $('#pv-context-row').hidden = claude;
  $('#pv-url').placeholder = claude ? 'https://api.anthropic.com' : 'https://inference.chub.ai/soji/v1';
  $('#prov-main').hidden = true;
  $('#prov-edit').hidden = false;
  guardForm($('#prov-edit'));
}
function readProviderForm() {
  return {
    ...provDraft,
    name: $('#pv-name').value.trim() || 'Custom endpoint',
    baseUrl: $('#pv-url').value.trim(),
    apiKey: $('#pv-key').value.trim(),
    ...(provDraft.kind === 'anthropic' ? { adminKey: $('#pv-admin').value.trim() || undefined } : {}),
    auth: $('#pv-auth').value,
    via: $('#pv-via').value,
    api: $('#pv-api').value || undefined, // decision 612: none, Auto
    models: $('#pv-models').value.trim(),
    // Claude's field is hidden: its context stays as it was (decision 507 – it became 32768, used when its list is not read)
    ...(provDraft.kind === 'anthropic'
      ? {}
      : {
          context: Math.max(0, Number($('#pv-context').value)) || 32768,
          contextSet: Number($('#pv-context').value) > 0, // decision 500: typed – it beats what the model list says
        }),
    maxTokens: Math.max(0, Math.floor(Number($('#pv-maxtok').value))) || undefined, // (−5 was sent, and every request failed)
    tools: $('#pv-tools').checked,
    vision: $('#pv-vision').checked,
  };
}
$('#prov-add-chub').onclick = () => editProvider(null, 'chub');
$('#prov-add-custom').onclick = () => editProvider(null, 'openai');
$('#prov-add-anthropic').onclick = () => editProvider(null, 'anthropic');
guardBack('#pv-back', '#prov-edit', openProviders);
$('#pv-test').onclick = async () => {
  const form = provDraft;
  // a late answer is not written on another endpoint's page (decision 650)
  const say = (t) => provDraft === form && !$('#prov-edit').hidden && ($('#pv-status').textContent = t);
  const p = readProviderForm();
  if (!/^https?:\/\/./.test(p.baseUrl)) return ($('#pv-status').textContent = 'Enter the base URL (…/v1)');
  if (p.kind === 'anthropic' && !p.apiKey) return ($('#pv-status').textContent = 'Enter your Anthropic API key (platform.claude.com › API keys)');
  $('#pv-status').textContent = 'Checking…';
  const r = await listProviderModels(p);
  const names = r.models.map((m) => m.apiModel);
  const listLine = r.error
    ? `Model list: unavailable (${r.error.slice(0, 160)}).${names.length ? ' Using: ' + names.join(', ') : ' Type the model name(s) above.'}`
    : `Model list: ✓ ${names.length} – ${names.slice(0, 30).join(', ')}`;
  if (provDraft !== form) return;
  say(listLine + (names.length ? `\nChat test with “${names[0]}”: sending…` : ''));
  if (!names.length) return;
  // a real tiny chat request – the part that matters
  setModelRoutes([...state.models.filter((m) => m.providerId !== p.id), ...r.models], [...state.settings.providers.filter((x) => x.id !== p.id), p]);
  let reply = '';
  const res = await new Promise((resolve) => {
    streamChat(state.settings, { model: r.models[0].id, sessionId: 'test-' + uid(), messages: [{ role: 'user', content: 'Reply with just: ok' }] }, {
      onContent: (t) => (reply += t),
      onReasoning: () => {},
      onDone: () => resolve('✓ replied: “' + reply.trim().slice(0, 80) + '”'),
      onError: (e) => resolve('✗ ' + e.message.slice(0, 300)),
    });
  });
  say(listLine + `\nChat test with “${names[0]}”: ${res}`);
  setModelRoutes(state.models, state.settings.providers);
};
$('#pv-save').onclick = async () => {
  const p = readProviderForm();
  if (!/^https?:\/\/./.test(p.baseUrl)) return toast('Enter the base URL');
  const i = state.settings.providers.findIndex((x) => x.id === p.id);
  // a context typed anew is the one used: a limit learned from an earlier refusal of its models goes (decision 507 – the
  // smaller learned one kept winning over 64K typed after the server was started with a bigger window)
  if (i >= 0 && ownContext(p) && ownContext(p) !== ownContext(state.settings.providers[i]) && state.settings.learnedLimits) {
    for (const k of Object.keys(state.settings.learnedLimits)) if (k.startsWith(p.id + ':')) delete state.settings.learnedLimits[k];
  }
  if (i >= 0 && state.settings.providers[i].baseUrl !== p.baseUrl) forgetApi(p.id); // another server: Auto finds out again (decision 612)
  forgetUnsupported(p.id + ':'); // what its models once refused is tried again (decision 709: nothing brought it back)
  for (const k of Object.keys(state.settings.noPictures || {})) if (k.startsWith(p.id + ':')) delete state.settings.noPictures[k];
  if (i >= 0) state.settings.providers[i] = p;
  else state.settings.providers.push(p);
  saveSettings(state.settings);
  // decision 500: saved and closed at once – the model list is read after (an endpoint that does not answer /models
  // kept Save waiting until its request timed out)
  toast(`${p.name} saved – reading its models…`, 2500);
  // decision 502: the typed context in the picker at once (the list may be slow, or not answer at all)
  state.models = withOwnContext(state.models, state.settings.providers);
  setModelRoutes(state.models, state.settings.providers); // …and its key and address in the next request (decision 715: the old ones, until the list had come)
  openProviders();
  listProviderModels(p)
    .then((r) => {
      p.lastModels = r.models.length;
      // the first Claude provider, nothing usable picked yet: start on Claude Opus 5.5 (else the newest model listed)
      if (p.kind === 'anthropic' && r.models.length && !state.models.some((m) => m.id === state.settings.model)) state.settings.model = (r.models.find((m) => m.apiModel === 'claude-opus-5-5') || r.models[0]).id;
      saveSettings(state.settings);
      toast(r.models.length ? `${p.name}: ${r.models.length} model${r.models.length === 1 ? '' : 's'} in the model picker` : `${p.name} saved – add a model name so it shows up`, 3500);
    })
    .catch(() => {})
    .finally(() => refreshModels(true));
};
$('#pv-delete').onclick = () => {
  if (!confirm(`Remove ${provDraft.name}?`)) return;
  state.settings.providers = state.settings.providers.filter((x) => x.id !== provDraft.id);
  forgetApi(provDraft.id);
  forgetUnsupported(provDraft.id + ':');
  saveSettings(state.settings);
  setModelRoutes(state.models, state.settings.providers); // not asked any more, also while the lists are read again
  openProviders();
  refreshModels(true);
};
$('#open-providers').onclick = openProviders;

// ---------- usage history ----------
function openUsageHistory() {
  const u = usageSummary(state.models, 30);
  const dollars = (v) => (v >= 10 ? '$' + v.toFixed(0) : v >= 0.1 ? '$' + v.toFixed(2) : v > 0 ? '$' + v.toFixed(3) : '$0');
  // a model with no known price is not $0: "price unknown", or "$1.20 + ?" when only part of it is priced (decision 275)
  const money = (v, unpriced = false) => (unpriced ? (v > 0 ? dollars(v) + ' + ?' : 'price unknown') : dollars(v));
  const tiles = $('#uh-tiles');
  tiles.innerHTML = '';
  for (const [label, t] of [['Today', u.totals.today], ['7 days', u.totals.week], ['30 days', u.totals.month]]) {
    const d = el('div', 'uh-tile');
    d.append(el('div', 'uh-label', label), el('div', 'uh-big', fmtTokens(t.in + t.out)), el('div', 'uh-sub', `${t.reqs} requests · ${money(t.value, t.unpriced)}`));
    tiles.append(d);
  }
  const chart = $('#uh-chart');
  chart.innerHTML = '';
  const last = u.days.slice(-14);
  const max = Math.max(1, ...last.map((d) => d.in + d.out));
  for (const d of last) {
    const col = el('div', 'uh-col');
    col.title = `${d.day}: ${fmtTokens(d.in)} in, ${fmtTokens(d.out)} out, ${d.reqs} requests`;
    const bar = el('div', 'uh-bar');
    const a = el('i', 'in');
    a.style.height = (d.in / max) * 100 + '%';
    const b2 = el('i', 'out');
    b2.style.height = (d.out / max) * 100 + '%';
    bar.append(b2, a);
    col.append(bar, el('span', 'uh-day', String(+d.day.slice(-2))));
    chart.append(col);
  }
  const srcBox = $('#uh-sources');
  srcBox.innerHTML = '';
  const srcs = sourceSpend(state.models).slice(0, 12);
  if (!srcs.length) srcBox.append(el('p', 'hint pad', 'Counting starts from now.'));
  const srcMax = Math.max(1, ...srcs.map((r) => r.in + r.out));
  for (const r of srcs) {
    const row = el('div', 'uh-row uh-src');
    row.style.setProperty('--share', ((r.in + r.out) / srcMax) * 100 + '%');
    row.append(el('span', 'uh-model', r.name), el('span', 'uh-num', fmtTokens(r.in + r.out)), el('span', 'uh-num', `${r.reqs}×`), el('span', 'uh-num', money(r.value, r.unpriced)));
    srcBox.append(row);
  }
  const chats = $('#uh-chats');
  chats.innerHTML = '';
  const spend = chatSpend(state.models).filter((r) => state.convs.some((c) => c.id === r.id)).slice(0, 8);
  if (!spend.length) chats.append(el('p', 'hint pad', 'Per-chat numbers start counting from now.'));
  for (const r of spend) {
    const row = el('button', 'uh-row');
    row.append(el('span', 'uh-model', chatTitle(state.convs.find((c) => c.id === r.id), 'Chat')), el('span', 'uh-num', fmtTokens(r.in + r.out)), el('span', 'uh-num', `${r.reqs}×`), el('span', 'uh-num', money(r.value, r.unpriced)));
    row.onclick = () => {
      openSheet('#usage-sheet', false);
      selectConv(r.id);
    };
    chats.append(row);
  }
  const bud = $('#uh-budget');
  bud.value = pref('dailyBudgetM') || 0;
  bud.onchange = () => {
    setPref('dailyBudgetM', Math.max(0, Number(bud.value) || 0));
    saveSettings(state.settings);
    $('#uh-budget-note').textContent = state.settings.prefs.dailyBudgetM ? `Warns when today passes ${state.settings.prefs.dailyBudgetM}M` : 'No limit';
  };
  for (const [id, key] of [['#uh-run-usd', 'runLimitUsd'], ['#uh-run-m', 'runLimitM']]) {
    const f = $(id);
    f.type = 'text';
    f.inputMode = 'decimal';
    f.value = pref(key) || 0;
    f.onchange = () => {
      const n = Math.max(0, Number(f.value.trim().replace(',', '.')) || 0); // 0,5 is a half: a number field dropped the comma and made it 5 (decision 650)
      f.value = n;
      setPref(key, n);
      saveSettings(state.settings);
    };
  }
  $('#uh-budget-note').textContent = pref('dailyBudgetM') ? `Today so far: ${fmtTokens(todayTokens())}` : 'No limit';
  // decision 612: which prices come from the app's own table, and from when
  const asOf = u.models.map((x) => state.models.find((m) => m.id === x.model)?.cost?.asOf).find(Boolean);
  $('#uh-asof').hidden = !asOf;
  $('#uh-asof').textContent = asOf ? `Claude on your Anthropic key: ${pricesAsOf(asOf)}, from Anthropic’s price page, before credits and discounts.` : '';
  const tbl = $('#uh-models');
  tbl.innerHTML = '';
  if (!u.models.length) tbl.append(el('p', 'hint pad', 'No usage recorded yet.'));
  for (const m of u.models) {
    const row = el('div', 'uh-row');
    row.append(el('span', 'uh-model', modelName(m.model)), el('span', 'uh-num', `${fmtTokens(m.in)} in${m.cached ? ` (${fmtTokens(m.cached)} cached)` : ''}`), el('span', 'uh-num', `${fmtTokens(m.out)} out`), el('span', 'uh-num', `${m.reqs}×`), el('span', 'uh-num', money(m.value, m.unpriced)));
    tbl.append(row);
  }
  openDrawer(false);
  openSheet('#usage-sheet', true);
}
$('#open-usage').onclick = openUsageHistory;
hooks.openUsage = openUsageHistory;
$('#uh-clear').onclick = () => {
  if (!confirm('Clear the usage history on this phone?')) return;
  clearUsage();
  openUsageHistory();
};

$('#rp-main-default').onclick = () => {
  $('#pref-rp-main').value = DEFAULT_MAIN + '\n' + RP_GUIDE;
  $('#pref-rp-main').dispatchEvent(new Event('input', { bubbles: true })); // (saved as if typed: Back lost it; decision 760)
};

// roleplay colours: live preview
// A colour is kept only once you pick one; until then the theme's own default shows (light and dark differ).
const RP_COLOR_INPUTS = [
  ['#pref-rp-action', 'rpAction', '--rp-action'],
  ['#pref-rp-quote', 'rpQuote', '--rp-quote'],
];
const themeRpColor = (cssVar) => getComputedStyle(document.documentElement).getPropertyValue(cssVar + '-def').trim();
function fillRpColors(reset = false) {
  for (const [id, k, v] of RP_COLOR_INPUTS) {
    const picked = reset ? '' : rpColor(k);
    $(id).value = picked || themeRpColor(v) || '#888888';
    $(id).dataset.picked = picked ? '1' : '';
  }
}
function rpPreview() {
  for (const [id, , v] of RP_COLOR_INPUTS) {
    if ($(id).dataset.picked) document.documentElement.style.setProperty(v, $(id).value);
    else document.documentElement.style.removeProperty(v);
  }
  $('#rp-color-preview').innerHTML = mdRender('*She leans against the doorframe.* "You\'re late," she says, *smirking.*', { rp: true });
  $('#rp-color-preview').classList.toggle('rp-on', $('#pref-rp-colors').checked);
}
['#pref-rp-action', '#pref-rp-quote'].forEach((id) =>
  $(id).addEventListener('input', () => {
    $(id).dataset.picked = '1';
    rpPreview();
  }),
);
$('#pref-rp-colors').addEventListener('input', rpPreview);
$('#pref-rp-colors').addEventListener('change', rpPreview);
$('#rp-colors-reset').onclick = () => {
  fillRpColors(true);
  rpPreview();
  hooks.flushSettings?.();
};

// ---------- backup & restore ----------
/** The two "picture history" ticks (decision 614): with how big it is, off each time, and only when there is one. */
async function fillHistoryTicks() {
  const h = await historyForBackup();
  for (const id of ['backup', 'move']) {
    $(`#${id}-pics-row`).hidden = !h.count;
    if (!h.count) $(`#${id}-pics`).checked = false;
  }
  document.querySelectorAll('.hist-size').forEach((x) => (x.textContent = `${h.count} picture${h.count === 1 ? '' : 's'}, ${fmtBytes(h.bytes)}`));
}
/** What a ticked history adds to a backup: { history, need } for streamBackup and shareStream. */
const tickedHistory = async (id) => {
  const h = $(id).checked ? await historyForBackup() : null;
  return h?.count ? { history: h.files, need: h.bytes } : { history: null, need: 0 };
};
const historyNote = (stats) => (stats.history ? ` ${stats.history} picture${stats.history === 1 ? '' : 's'} of the picture history are in it.` : '');
$('#backup-export').onclick = async () => {
  if (busyRestoring()) return;
  const btn = $('#backup-export');
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  exportSaid = Infinity;
  try {
    readSettingsForm();
    const d = new Date();
    const name = `chronicle-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.zip`;
    const { history, need } = await tickedHistory('#backup-pics');
    const build = await appBuild();
    const { size, stats } = await shareStream(name, (sink) => streamBackupOffThread(state.settings, { includeKeys: $('#backup-keys').checked, history, build, onProgress: (t) => ($('#backup-status').textContent = '⏳ ' + t) }, sink), { need });
    setPref('lastBackup', Date.now());
    $('#backup-status').textContent = `Backed up ${stats.chats} chats, ${stats.personas} personas, ${stats.memories} memories, ${stats.files} files (${fmtBytes(size)}). Save it to Drive or Files from the share menu.${historyNote(stats)}${unreadNote(stats)}`;
  } catch (e) {
    if (/cancel/i.test(e.message || '')) {
      exportSaid = 0;
      paintBackupLine(true); // (it stayed at "⏳ Saving pictures…")
    } else $('#backup-status').textContent = '✗ ' + e.message;
  }
  if (exportSaid === Infinity) exportSaid = Date.now();
  btn.disabled = false;
  btn.textContent = '⤴ Export backup';
};
// ---------- move everything (decision 218) ----------
const day = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const moveSay = (t) => ($('#move-status').textContent = t);
/** Run a background tar in Linux and wait for it, saying how far it is. → { ok, bytes, log } */
async function homeTar(cmd, what) {
  await runShell(cmd, { id: 'move', timeoutMs: 30000 });
  for (let silent = 0; ; ) {
    await new Promise((r) => setTimeout(r, 1500));
    // one question that fails says nothing about the tar; without any answer it is left alone, and the next start looks
    const out = (await runShell(homeStatusCmd(), { id: 'move', timeoutMs: 30000 }).catch(() => null))?.output || '';
    const s = parseHomeStatus(out);
    if (s.done) return s;
    silent = /@@RUN/.test(out) ? 0 : silent + 1;
    if (silent >= 20) throw Object.assign(new Error('Linux does not answer. What it was doing may still be running: start the app again to see how it ended'), { runs: true });
    moveSay(`⏳ ${what}… ${s.bytes ? fmtBytes(s.bytes) : ''}`);
  }
}
const linuxReady = async () => canUseShell() && !!(await shellStatus().catch(() => null))?.installed;
/** The chats and workspaces of this phone by the name of their Linux folder → their id. */
async function chatFolders() {
  const temp = tempIds(); // in no export
  const ids = [...(await conversations.ids()), ...(await workspaces.ids()), ...state.convs.map((c) => c.workspace), ...(state.settings.workspaces || []).map((w) => w.id)];
  return new Map(ids.filter((id) => id && !id.startsWith('\0') && !temp.includes(id)).map((id) => [folderOf(id), id]));
}
const folderName = (here) => (f) => restoreName(here.get(f));
/** Which chats' Linux folders go into the export (movechats.js), asked with their size. → { folders } | { why } | null */
async function askChatFolders() {
  try {
    moveSay('⏳ Looking at the chats\' Linux folders…');
    const here = await chatFolders();
    const look = await chatsJob('look', [...here.keys()]);
    if (look.code !== 0) throw new Error(look.log || 'no answer from Linux');
    if (look.chats.length && confirm(packQuestion(look, folderName(here), fmtBytes))) return { folders: look.chats.map((c) => c.folder) };
    await cleanChats().catch(() => {});
    return null;
  } catch (e) {
    await cleanChats().catch(() => {});
    return { why: e.message };
  }
}
/** Pack them and save the file. → what to say */
async function exportChatFolders(folders) {
  beginChats();
  try {
    const s = await chatsJob('pack', folders, { onProgress: (b) => moveSay(`⏳ Packing the chats' Linux folders… ${b ? fmtBytes(b) : ''}`) });
    if (s.code > 1) throw new Error(/No space left/.test(s.log) ? 'there is not enough free space on the phone' : s.log || 'tar stopped with an error');
    const r = await exportLinuxFile(CHATS_TAR, { name: `chronicle-linux-chats-${day()}.tar.gz` }, (done, total) => moveSay(`⏳ Saving the chats' Linux folders… ${fmtBytes(done)} of ${fmtBytes(total)}`));
    return ` The chats' Linux folders: ${r.name} (${fmtBytes(r.bytes)}) in ${r.folder}.${s.skipped ? ` ${s.skipped} file${s.skipped === 1 ? '' : 's'} there could not be read and ${s.skipped === 1 ? 'was' : 'were'} left out.` : ''}`;
  } finally {
    await cleanChats().catch(() => {});
  }
}
/** Both use the same folder in Linux: one at a time. */
// a restore empties the chats' folders that an import fills, or an export reads
hooks.moveRuns = () => $('#move-export').disabled || $('#backup-export').disabled;
hooks.moveFirst = 'An export or import is still running (Settings › Data): wait until it is done.';
const moveBusy = (on) => ['#move-export', '#move-linux-import'].forEach((x) => ($(x).disabled = on));
// what an export or import left that the app was closed in: a file as big as all chats' folders
// (only the page may have started anew: then the job runs on in Linux, and is waited for)
// looked at now: an import begun in the first seconds is not one that was left
const leftJob = chatsCutOff();
if (leftJob) moveBusy(true);
setTimeout(async () => {
  if (!leftJob) return;
  let over = null;
  let gone = false;
  if (await linuxReady()) {
    moveSay('⏳ What Linux was exporting or importing when the app was closed is looked at…');
    over = leftJob === 'home' ? await jobsOver() : { exit: null }; // an export's file is of no use any more: stopped, not waited for
    gone = !!over && (await cleanChats().then(() => true, () => false));
    moveSay('');
  }
  moveBusy(false);
  if (!gone) return; // tried again at the next start
  if (leftJob === 'home') {
    const said = over.exit != null && over.exit <= 1
      ? '✓ The Linux home folder you were importing when the app was closed is restored.'
      : '✗ Unpacking the Linux home folder was cut off: /root may be half replaced. Import the file once more.';
    moveSay(said);
    return toast(said, 9000);
  }
  toast('The app was closed while Linux files were exported or imported. What was left of it is deleted, and nothing in a chat was replaced. Do it once more.', 9000);
}, 3000);
$('#move-export').onclick = async () => {
  if (busyRestoring()) return;
  if (!confirm('Export everything, including your API keys and sign-ins?\n\nAnyone with these files can use your keys and accounts. Keep them private, move them to the new app, then delete them.')) return;
  moveBusy(true);
  try {
    readSettingsForm();
    const linuxHere = (await linuxReady()) && canExportLinux();
    const chats = linuxHere ? await askChatFolders() : null; // asked before the long part
    const { history, need } = await tickedHistory('#move-pics');
    const build = await appBuild();
    const { size, stats } = await shareStream(`chronicle-everything-${day()}.zip`, (sink) => streamBackup(state.settings, { everything: true, history, build, onProgress: (t) => moveSay('⏳ ' + t) }, sink), { need });
    let linux = '';
    if (linuxHere) {
      let left = false; // it may still run
      beginChats(); // what is packed goes again, however it ends: it can be as big as all of /root (decision 717)
      try {
        const s = await homeTar(packHomeCmd(), 'Packing the Linux home folder');
        if (!s.ok) throw new Error('the app data zip was saved, but packing Linux /root failed' + (s.log ? ': ' + s.log : '') + ' – try Export everything again (the zip is made again too)');
        moveSay('⏳ Saving the Linux home folder…');
        const r = await exportLinuxFile(HOME_TAR, { name: `chronicle-linux-home-${day()}.tar.gz` }, (done, total) => moveSay(`⏳ Saving the Linux home folder… ${fmtBytes(done)} of ${fmtBytes(total)}`));
        linux = ` Linux home folder: ${r.name} (${fmtBytes(r.bytes)}) in ${r.folder}.${s.skipped ? ` ${s.skipped} file${s.skipped === 1 ? '' : 's'} could not be read and ${s.skipped === 1 ? 'was' : 'were'} left out${s.skippedNames.length ? ` (${s.skippedNames.slice(0, 3).join(', ')}${s.skipped > 3 ? '…' : ''})` : ''}.` : ''}`;
      } catch (e) {
        left = e.runs;
        throw e;
      } finally {
        if (!left) await cleanChats().catch(() => {});
      }
    }
    if (chats) linux += chats.folders ? await exportChatFolders(chats.folders).catch((e) => ` ✗ The chats' Linux folders were NOT saved (their git projects and files over 32 MB): ${e.message}. Everything else is.`) : ` ✗ The chats' Linux folders could not be looked at (their git projects and files over 32 MB are not in it): ${chats.why}.`;
    moveSay(`✓ Everything exported: ${stats.chats} chats, ${stats.files} files, ${stats.extras} git histories and indexes, with keys (${fmtBytes(size)}).${linux || ' (No Linux home: Linux is not set up here.)'} Keep these files private.${historyNote(stats)}${unreadNote(stats)}`);
  } catch (e) {
    moveSay(/cancel/i.test(e.message || '') ? '' : '✗ ' + e.message);
  }
  moveBusy(false);
};
/** The chats' Linux folders from the picked file, into the chats that are here. Nothing there is replaced. */
async function importChatFolders(file) {
  if (restoring) throw new Error('a restore is running: import the file after it');
  const here = await chatFolders();
  const name = folderName(here);
  moveSay('⏳ Looking at what is in the file…');
  const list = await chatsJob('list', [], { file });
  if (list.code !== 0) throw new Error(`this file cannot be imported: ${list.bad || list.log || 'no answer from Linux'}. Nothing was changed.`);
  const mine = list.chats.filter((c) => here.has(c.folder));
  if (!mine.length) throw new Error('none of the file\'s chats is on this phone. Restore the zip of the same export first, then import this file. Nothing was changed.');
  const need = mine.reduce((t, c) => t + c.bytes + c.files * 4096, LEAVE_FREE);
  if (list.free < need) throw new Error(`the phone has ${fmtBytes(list.free)} free, and unpacking needs ${fmtBytes(need)}. Nothing was changed.`);
  if (!confirm(importQuestion(list, mine, name, fmtBytes))) return moveSay('');
  moveSay('⏳ Unpacking the chats\' Linux folders…');
  await chatsIntoLinux(mine.map((c) => here.get(c.folder)));
  const r = await chatsJob('put', mine.map((c) => c.folder), { file });
  if (r.code !== 0 && r.code !== 5) throw new Error(`unpacking failed${r.log ? ': ' + r.log : ''}. Nothing in a chat was changed.`);
  moveSay(`${r.code ? '' : '✓ '}${importSaid(r, name)}`);
}
$('#move-linux-import').onclick = async () => {
  if (!(await linuxReady())) return moveSay('✗ Set up Linux first (Settings › Connections › Linux terminal), then import its home folder.');
  moveBusy(true);
  let left = false; // it may still run: never ended half-way through /root
  try {
    const file = `${MOVE_DIR}/import.tar.gz`;
    moveSay('Pick the chronicle-linux-home or the chronicle-linux-chats file…');
    beginChats();
    const r = await pickIntoLinux(file, (done, total) => moveSay(`⏳ Copying into Linux… ${fmtBytes(done)}${total > 0 ? ` of ${fmtBytes(total)}` : ''}`));
    if (!r?.bytes) {
      moveSay('');
      return;
    }
    if (await isChatsFile(file)) return await importChatFolders(file);
    if (!confirm('Unpack this Linux home archive (chronicle-linux-home-….tar.gz) into /root? Files of the same name there are replaced.')) return moveSay('');
    beginChats('home');
    const s = await homeTar(unpackHomeCmd(file), 'Unpacking into /root');
    if (!s.ok) throw new Error('unpacking failed (is it a .tar.gz from Export everything?)' + (s.log ? ': ' + s.log : ''));
    moveSay(`✓ Linux home folder restored (${fmtBytes(r.bytes)}). Set up Claude Code, Antigravity or Codex again in Settings › Account & models if you use them, and sign in there.`);
  } catch (e) {
    left = e.runs;
    moveSay('✗ ' + e.message);
  } finally {
    if (!left) await cleanChats().catch(() => {}); // the picked file goes, whatever happens
    moveBusy(false);
  }
};
let pendingRestore = null;
// On the phone the picked file is copied into the app's storage and read from there in exact pieces (decision 220)
$('#backup-import').onclick = async () => {
  if (busyRestoring()) return; // (what is picked takes the place of the copy it reads)
  if (!canPickToCache()) return $('#backup-file').click();
  try {
    const f = await pickFileToCache((done, total) => toast(`Reading the backup… ${fmtBytes(done)}${total > 0 ? ` of ${fmtBytes(total)}` : ''}`), { fresh: state.convs?.length === 0 });
    if (f) await openRestore(f);
  } catch (err) {
    err.code === 'NOROOM' ? alert(err.message) : toast(err.message, 9000);
  }
};
$('#backup-file').onchange = async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) await openRestore(f);
};
async function openRestore(f) {
  if (busyRestoring()) return;
  try {
    toast('Reading the backup…');
    pendingRestore = await readBackupFile(f); // a piece at a time (a big backup does not fit in memory at once)
    pendingRestore.drop = f.drop; // the copy in the app's storage goes once it is restored
    const d = pendingRestore.data;
    $('#restore-info').textContent = RESTORE_INFO(d);
    openSheet('#settings-sheet', false);
    openSheet('#restore-sheet', true);
  } catch (err) {
    toast(err.message, 9000);
  }
}
const RESTORE_INFO = (d) => `Backup from ${new Date(d.exportedAt).toLocaleString()}: ${d.conversations?.length || 0} chats, ${d.settings?.personas?.length || 0} personas, ${d.settings?.memories?.length || 0} memories, files for ${pendingRestore.wsCount ?? Object.keys(pendingRestore.ws).length} chats.${d.everything ? ' This is an Export everything (with keys, git histories and indexes): on a new app choose Replace.' : d.settings?.apiKey ? ' Includes API key.' : ''}${pendingRestore.history ? ` With ${pendingRestore.history.pictures.length} pictures of the picture history.` : ''}`;
/**
 * Before a restore or a merge: everything that runs stops, and is over (a reply that ended after it saved its chat over the
 * restored one). One that does not end in time is not saved any more: the app starts again right after.
 */
export async function stopForRestore(merge = true) {
  stopStream();
  hooks.stopAllWork?.();
  await hooks.stopBackup?.(); // it would have half of each state in it, or be cut off by the start after the restore
  sandbox.kill();
  for (let n = 0; state.runs.size && n < 40; n++) await new Promise((r) => setTimeout(r, 100));
  // what a full phone did not take is in this page only, and the page goes (decision 755)
  if (unsavedChats().length) await saveWaiting();
  const n = unsavedChats().length;
  if (n && merge) throw Object.assign(new Error(`${n === 1 ? 'a chat' : `${n} chats`} on this phone could not be saved yet: the phone is too full. Make more room, then merge again. Nothing was changed`), { early: true });
  holdChats(); // from here to the start that follows, only the backup writes chats: a task, a memory being learned, a run that did not end
  for (const [id, run] of state.runs) (state.stopped.add(id), run.cancel?.()); // (not marked as deleted: your draft and what waits there are kept)
}
/** A chat's or a named workspace's name for a restore's questions; a locked chat only as that. */
const restoreName = (id) => {
  const c = state.convs.find((x) => x.id === id);
  return c ? chatTitle(c) : (state.settings.workspaces || []).find((w) => w.id === id)?.name || 'a deleted chat';
};
const someNames = (ids) => ids.slice(0, 5).map((id) => `“${restoreName(id)}”`).join(', ') + (ids.length > 5 ? ` and ${ids.length - 5} more` : '');
/** For Replace: the git projects in the chats' Linux folders – commits made there are in no backup. */
async function gitQuestion() {
  const found = await gitBefore(pendingRestore.data, pendingRestore.extra).catch(() => null);
  if (!found) return '\n\nThe chats\' Linux folders could not be looked through for git projects. Those of chats that are not in the backup will be deleted with all commits.';
  const { stay, go, unsure, older, lost } = found;
  const own = (older.length ? `\n\nFiles › Git: the history of ${someNames(older)} becomes the backup's. Commits made there since the backup, if any, are lost.` : '') + (lost.length ? `\n\nFiles › Git: the history of ${someNames(lost)} is deleted: not in the backup.` : '');
  const maybe = own + (unsure.length ? `\n\nToo many files to look for a git project in the Linux folder of ${someNames(unsure)}. Not in the backup: will be deleted, with all commits if there are any.` : '');
  if (!stay.length && !go.length) return maybe;
  const n = stay.length + go.length;
  return `${maybe}\n\n${n} chat${n === 1 ? ' has' : 's have'} a git project in the Linux folder.${stay.length ? ` ${stay.length} ${stay.length === 1 ? 'is' : 'are'} in the backup: commits and files over 32 MB stay, the other files become the backup's.` : ''}${go.length ? ` ${go.length} ${go.length === 1 ? 'is' : 'are'} not in the backup and will be deleted with all commits: ${someNames(go)}.` : ''}`;
}
/** Copies of old files an earlier Replace put aside, and that cannot be put back: only the user may throw them away. */
const dropCopies = (ids) => confirm(`Old files of ${someNames(ids)}, put aside by an earlier restore that failed, could not be put back into the chat. Is the phone full? Delete them for good?\n\nCancel keeps them: make some space, and the next Replace tries again.`);
/** The app was closed during a merge (decision 745): the chats it had come to are here, the characters, memories and settings come last, and nothing said so. */
async function sayMergeCut() {
  if (!(await mergeMark.get().catch(() => null))) return;
  while (!document.body.dataset.ready) await new Promise((res) => setTimeout(res, 300));
  if (document.hidden) await new Promise((res) => document.addEventListener('visibilitychange', res, { once: true }));
  if (restoring || hooks.mergeRuns?.()) return; // one is running again
  await mergeMark.done().catch(() => {});
  alert('A merge of a backup did not get to its end. Some of its chats may be here already; other chats, and its characters, memories and settings, may be missing. Nothing was deleted. Merge the backup again to get the rest.');
}
// a Replace that Android closed the app in: what is left to do is done now, and how it ended is said. Only then its mark goes
let looked; // called when that is done, about 1.5 s after the start
hooks.restoreLooked = new Promise((r) => (looked = r));
setTimeout(async () => {
  const r = await finishReplace().catch(() => null);
  if (r && (r.cut || !r.settled)) hooks.halfRestored(true); // before any automatic backup
  looked();
  sayMergeCut();
  if (!r) return;
  while (!document.body.dataset.ready) await new Promise((res) => setTimeout(res, 300)); // the chats' names
  if (document.hidden) await new Promise((res) => document.addEventListener('visibilitychange', res, { once: true }));
  const again = r.open && r.tries < FINISH_TRIES;
  const said = [];
  if (r.cut) said.push('A restore (Replace) did not get to its end. Some chats may be the backup\'s and others this phone\'s, and a chat that is not in the backup may already be deleted. Nothing in the Linux folders was deleted. Restore the backup again.');
  else if (!r.settled) said.push('The app was closed during a restore (Replace). The chats and their files are the backup\'s now, but pictures, git histories and settings may be missing. Restore the backup again to get them.');
  else if (r.open) said.push('The restore the app was closed in is not quite finished.');
  if (r.beside) said.push(`${r.beside} file${r.beside === 1 ? '' : 's'} of this phone that differ${r.beside === 1 ? 's' : ''} from the backup's ${r.beside === 1 ? 'is' : 'are'} kept beside, with “conflict-other” in the name.`);
  if (r.kept.length && again) said.push(`Old files of ${someNames(r.kept)} could not be put back yet. Make some space: the app tries again at its next start.`);
  if (r.left.length) said.push(`The Linux folder of ${someNames(r.left)} could not be cleared${again ? ' yet. The app tries again at its next start.' : '. Old files may show up in the chat again.'}`);
  if (r.stuck.length) said.push(`Some old files could not be taken out of the Linux folder of ${someNames(r.stuck)} and may show up in the chat again.`);
  if (said.length) alert(said.join('\n\n'));
  else toast('The restore the app was closed in is finished now.', 9000);
  if (again) return; // (said only now: a start nobody saw this at is followed by one more try)
  await (r.kept.length && !dropCopies(r.kept) ? quietReplace() : dropReplace()).catch(() => {});
}, 1500);
/** A restore or a merge is running: said, and nothing else that reads or replaces a backup begins. */
const busyRestoring = () => {
  const on = restoring || !!hooks.mergeRuns?.();
  if (on) toast('A restore is running: wait until it is done.', 6000);
  return on;
};
let restoring = false;
hooks.restoreRuns = () => restoring; // no automatic backup begins meanwhile: half of each state would be in it
async function doRestore(mode) {
  if (!pendingRestore || restoring) return;
  if (hooks.moveRuns()) return void toast(hooks.moveFirst, 6000);
  if (hooks.mergeRuns?.()) return void busyRestoring();
  restoring = true;
  let written = false;
  let stopped = false; // everything that ran was ended: from here on the app starts again, however it goes
  try {
    if (!(await fitsHere(pendingRestore, mode))) return; // decision 751
    if (mode === 'replace' && !confirm(`Replace everything on this phone with the backup? Current chats and settings will be deleted.${await gitQuestion()}`)) return;
    await stopForRestore(mode === 'merge');
    stopped = true;
    let unshown = 0;
    const isDamaged = (r) => pendingRestore.damaged?.some((d) => d.startsWith(r.file + ' ')); // said below
    const run = () => applyBackup(pendingRestore, mode, state.settings, async (settings) => {
      written = true;
      ensurePersonas(settings);
      // the picture history, when the backup has it (decision 614): before the settings, since Keep may have to be raised
      const { history } = pendingRestore;
      if (history) {
        const have = new Set((await pictures.list().catch(() => [])).flatMap((r) => [r.id, r.from]));
        const news = history.pictures.filter((r) => !have.has(r.id));
        const put = await restoreHistory(history, settings, (n, of) => n % 10 === 0 && toast(`Putting back the picture history… ${n} of ${of}`));
        unshown = news.filter((r) => !isDamaged(r)).length - put;
      }
      await saveRestoredSettings(settings, mode);
      return unshown;
    });
    const { stats } = await run().catch(async (e) => {
      if (!e.kept || !dropCopies(e.kept)) throw e;
      await dropReplace();
      return run();
    });
    await mergeMark.done().catch(() => {});
    const lost = stats.lost || 0;
    if (lost > 0) alert(`Restored, but ${lost} picture${lost === 1 ? '' : 's'} or git histories of the backup could not be saved. Is the phone full? Make some space and restore again to get them.`);
    if (unshown > 0) alert(`Restored, but ${unshown} picture${unshown === 1 ? '' : 's'} of the picture history could not be put back: too big, not readable, or no space on the phone.`);
    // files damaged in the zip were left out: say which, before the app reloads
    const bad = [...new Set(pendingRestore.damaged || stats.damaged || [])]; // the picture history's too, read after the rest
    if (bad.length) alert(`Restored, but ${bad.length} file${bad.length === 1 ? ' was' : 's were'} damaged in the backup and left out:\n\n${bad.slice(0, 8).join('\n')}${bad.length > 8 ? '\n…' : ''}`);
    const stuck = stats.linuxLeft || [];
    if (stuck.length) alert(`Restored, but some old files could not be taken out of the Linux folder of ${someNames(stuck.map((x) => x.id))} and may show up in the chat again:\n\n${stuck.slice(0, 5).map((x) => x.why).join('\n')}`);
    pendingRestore.drop?.();
    hooks.halfRestored(false);
    toast('Restored – reloading…');
    setTimeout(() => location.reload(), 600);
  } catch (e) {
    if (written || e.written) {
      if (mode === 'replace') hooks.halfRestored(true); // no automatic backup of the mixture until a restore got to its end
      // the page still has the old chats: a save of one would write it over the restored one
      await mergeMark.done().catch(() => {}); // said here
      alert(`Restored, but not the settings: ${e.message}\n\nThe chats are the backup's already. Make some space on the phone and restore again to get the settings too.`);
      return void location.reload();
    }
    const kept = mode !== 'replace' ? (stopped ? '\n\nSome chats may be merged already. Nothing was deleted. Make some space if the phone is full, and merge again.' : '') : e.notBack ? `\n\nSome chats could not be put back as they were.${e.again ? ' Make some space: the app tries again at its next start.' : ''} Their Linux folders were not touched.` : '\n\nNo chat of this phone was deleted.';
    if (!stopped) return void toast(`Restore failed: ${e.message}${kept}`, 9000);
    // the page has the chats as they were before the merge, and a run that did not end in time left its chat marked as
    // not to be saved: writing on in this page would lose the one or the other
    await mergeMark.done().catch(() => {}); // said here
    alert(`Restore failed: ${e.message}${kept}\n\nThe app starts again now.`);
    location.reload();
  } finally {
    restoring = stopped; // (the start after it ends this; no automatic backup begins until then)
  }
}
$('#restore-merge').onclick = () => doRestore('merge');
$('#restore-replace').onclick = () => doRestore('replace');

$('#clear-all').onclick = async () => {
  const kept = (state.settings.workspaces || []).map((w) => w.id); // decision 559: workspaces you made and named are not a chat's
  if (!confirm(`Delete all chats and their files? This cannot be undone.${kept.length ? ` The ${kept.length === 1 ? 'workspace' : `${kept.length} workspaces`} you made by name stay${kept.length === 1 ? 's' : ''}, with ${kept.length === 1 ? 'its' : 'their'} files.` : ''}`)) return;
  const all = [...new Set([...state.convs, state.current].filter(Boolean))];
  const stored = await conversations.ids().catch(() => state.convs.map((c) => c.id));
  const dropPics = [];
  try {
    const remove = async () => {
      for (const c of all.filter((x) => x.locked)) dropPics.push(await hooks.lockedPics?.(c)); // found first: by their messages
      await conversations.clear();
    };
    // with the chats of replies still running (on screen or not): they would save them back when they end
    await removeOrKeep(remove, [...new Set([...all.map((c) => c.id), ...state.runs.keys()])]);
  } catch (e) {
    return toast(`The chats could not be deleted: ${e.message}`, 7000);
  }
  // they are gone; only now all that was their own
  state.convs = [];
  dropDeleted(); // what was attached there (decision 750)
  // their Claude Code sessions are closed as one deleted chat's is (not left open in Claude Code until it restarts)
  for (const c of all) if (c.acp?.sessionId) hooks.acpCloseSession?.(c.acp.agentId, c.acp.sessionId, c);
  // and the phone's Claude Code's folders for them (decision 516)
  hooks.forgetClaudeChats?.(stored);
  // decision 511: each chat's search index and git history go too, and the living lorebooks that were a chat's own (as
  // when one chat is deleted)
  for (const id of stored) {
    vectors.remove(id).catch(() => {});
    gitData.remove(id).catch(() => {});
  }
  for (const drop of dropPics) await drop?.(); // a locked chat's pictures too (decision 619)
  // and, as when one chat is deleted (decision 709): a notification with its words, a message not sent yet
  for (const { id } of all) {
    hooks.clearAskNotification?.(id);
    hooks.dropUnsent?.(id);
  }
  releaseChatShells();
  forgetKeptChats(); // what an on-device model kept of them (decision 562)
  state.settings.memories = state.settings.memories.filter((m) => !m.conv); // roleplay memories go with their chats
  state.settings.lorebooks = (state.settings.lorebooks || []).filter((b) => !b.chatId);
  saveSettings(state.settings);
  for (const id of await workspaces.ids().catch(() => [])) if (!kept.includes(id)) await deleteWorkspace(id); // with the shell's copy of each
  sandbox.kill();
  if (chatDeleted(state.current?.id)) newChat(); // (not over one begun meanwhile)
  openSheet('#settings-sheet', false);
};

/**
 * Decision 535: the models whose tool results go back as text (they refused the usual form once – decision 408), and
 * a way to try the usual form again. It was only in the error log, so it could not be told why a model behaved oddly.
 */
function renderFlatTools() {
  const box = $('#flat-tools');
  if (!box) return;
  const now = Date.now();
  const list = Object.entries(state.settings.flatToolTurns || {}).filter(([m]) => flatToolsFor(state.settings, m, now));
  box.hidden = !list.length;
  box.replaceChildren();
  if (!list.length) return;
  box.append(el('p', 'hint', 'These models refused tool results in the usual form, so the app sends them as text for a week. A model may read them less well that way (greeting you again, restating its plan).'));
  for (const [m, at] of list) {
    const row = el('div', 'row gap-sm flat-tools-row');
    const name = state.models.find((x) => x.id === m)?.name || m;
    row.append(el('span', 'flat-tools-name', `${name}`), el('span', 'dim small', `since ${new Date(at).toLocaleDateString()}`));
    const b = el('button', 'ghost-btn small flat-tools-reset', 'Use the usual form again');
    b.type = 'button';
    b.onclick = () => {
      const next = { ...(state.settings.flatToolTurns || {}) };
      delete next[m];
      state.settings.flatToolTurns = next;
      saveSettings(state.settings);
      toast(`${name}: tool results go the usual way again – if it refuses them, the app switches back by itself`, 5000);
      renderFlatTools();
    };
    row.append(b);
    box.append(row);
  }
}

export { fillSettingsForm, readSettingsForm, openSettings, openUsageHistory, setPage, showSettingsPage, showSpeed };

// ---------- storage: what's using space, and cleanup ----------
/**
 * About how many bytes a saved object takes, without turning it into text: its strings, numbers and binary data, walked
 * (decision 258 – the text of every chat at once froze the page for seconds with a lot saved).
 */
export function approxSize(o, seen = new Set()) {
  if (o == null) return 0;
  const t = typeof o;
  if (t === 'string') return o.length;
  if (t === 'number' || t === 'boolean') return 8;
  if (t !== 'object' || seen.has(o)) return 0;
  if (ArrayBuffer.isView(o) || o instanceof ArrayBuffer) return o.byteLength;
  seen.add(o);
  let n = 0;
  if (Array.isArray(o)) for (const v of o) n += approxSize(v, seen) + 1;
  else for (const k in o) n += k.length + 4 + approxSize(o[k], seen);
  return n;
}
// decision 514: the full Storage page (models, Linux, Claude Code sessions, caches… with the chats and pictures)
$('#storage-show').onclick = () => showSettingsPage('storage');

const syncPicEvery = () => ($('#rp-pic-every-row').hidden = $('#pref-rp-pics').value === 'off');
$('#pref-rp-pics').addEventListener('change', syncPicEvery);
$('#pref-proactive').addEventListener('change', (e) => ($('#proactive-opts').hidden = !e.target.checked));
$('#exact-allow').onclick = () => globalThis.__ocmSchedulerAskExact?.();
$('#osm-reset').onclick = () => {
  for (const k of ['tiles', 'overpass', 'photon']) $('#osm-' + k).value = '';
  $('#osm-tiles').dispatchEvent(new Event('change', { bubbles: true }));
};
$('#osm-clear-tiles').onclick = () =>
  Promise.resolve(hooks.clearMapTiles?.())
    .then(() => toast('Saved map tiles cleared'))
    .catch((e) => toast(String(e?.message || e)));
$('#battery-allow').onclick = () => hooks.device?.askBattery?.().then(() => toast('Choose Allow, then come back')).catch((e) => toast(String(e?.message || e)));

// limits learned from "too long for this model" errors (engine.js): seen here, and forgotten when one was wrong
function renderLearned() {
  const l = Object.entries(state.settings.learnedLimits || {});
  $('#learned-box').hidden = !l.length;
  $('#learned-sum').textContent = l.length ? `Context limits learned from the providers' errors: ${l.map(([m, n]) => `${state.models.find((x) => x.id === m)?.name || m.replace(/^pv[^:]*:/, '')} ${Math.round(n / 1000)}K`).join(', ')}` : '';
}
$('#learned-forget').onclick = () => {
  delete state.settings.learnedLimits;
  saveSettings(state.settings);
  renderLearned();
  toast('Forgotten – the model lists decide again');
};
