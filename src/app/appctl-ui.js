// What app_settings and manage_chats (decision 577, src/appctl.js) reach in the app: the fields of the Settings sheet,
// read from the sheet itself as Settings › search does, and the list of agent chats.
import { SETTABLE_PAGES } from '../appctl.js';
import { searchSettings } from '../settingsearch.js';
import { conversations, saveSettings } from '../store.js';
import { $, ACCENTS, applyPrefs, convIsRp, hooks, pref, state } from './core.js';
import { toolChats } from '../chatlock.js';
import { messagesLoaded, newFolder, renderConvList } from './chatlist.js';
import { updateToolsChip } from './extras.js';
import { fillSettingsForm, openSettings, readSettingsForm } from './settings.js';
import { buildSettingsIndex, goToSetting } from './settings-search.js';
import { updateHeader } from './render.js';

const FIELDS = 'select[id^="pref-"], input[id^="pref-"], textarea[id^="pref-"]';
const open = () => $('#settings-sheet').classList.contains('open');
const ACCENT = { id: 'accent', label: 'Accent colour', where: 'Appearance', type: 'choice', page: 'look' };

/** The field a row of the settings index is about: in it, or right after its label. */
const fieldOf = (node) => {
  if (!node) return null;
  if (node.matches('.label')) {
    const next = node.nextElementSibling;
    return next?.matches(FIELDS) ? next : (next && !next.matches('.label, .toggle, h3') && next.querySelector(FIELDS)) || null;
  }
  return node.querySelector(FIELDS);
};
function describe(f, e) {
  const base = { id: f.id.slice(5), label: e.label, where: e.where, page: e.page, entry: e };
  if (!SETTABLE_PAGES.has(e.page) || f.disabled || f.type === 'password' || f.type === 'file') return base;
  if (f.type === 'checkbox') return { ...base, type: 'switch', value: f.checked };
  // "My photo…" needs the user's own pick
  if (f.tagName === 'SELECT') return { ...base, type: 'choice', value: f.value, options: [...f.options].filter((o) => o.value !== 'image').map((o) => ({ value: o.value, label: o.textContent.trim() })) };
  if (f.type === 'number' || f.type === 'range') return { ...base, type: 'number', value: Number(f.value), ...(f.min !== '' ? { min: Number(f.min) } : {}), ...(f.max !== '' ? { max: Number(f.max) } : {}) };
  return { ...base, type: f.type === 'color' ? 'color' : f.type === 'time' ? 'time' : 'text', value: f.value };
}
function all() {
  if (!open()) fillSettingsForm(); // the form is only current while Settings is open
  const out = [{ ...ACCENT, value: pref('accent') || '', options: ACCENTS.map((c) => ({ value: c, label: c || 'Default' })) }];
  for (const e of buildSettingsIndex()) {
    if (e.kind === 'page') {
      if (!e.page) continue; // a menu row that opens something else
      out.push({ id: e.page, label: e.label, where: 'page', page: e.page, entry: e });
      continue;
    }
    const f = e.sheet ? null : fieldOf(e.node);
    if (f && out.some((x) => x.id === f.id.slice(5) && x.where !== 'page')) continue;
    if (f) out.push(describe(f, e));
    else if (e.label !== ACCENT.label) out.push({ id: `open:${e.label.slice(0, 60)}`, label: e.label, where: e.where, page: e.page, entry: e });
  }
  return out.map((s, order) => ({ ...s, order, kind: s.where === 'page' ? 'page' : 'setting', hint: s.entry?.hint || '' }));
}

/** What the form stores beside the prefs (readSettingsForm). */
const FORM_KEYS = ['apiKey', 'proxyUrl', 'workspaceId', 'rpSamplers', 'rpPresets', 'ghToken', 'compactAtModel', 'exaKey', 'osm', 'microlinkKey', 'defaultPersonaId', 'defaultRpPersonaId'];
const pick = () => Object.fromEntries(FORM_KEYS.map((k) => [k, state.settings[k] === undefined ? undefined : structuredClone(state.settings[k])]));
function change(list) {
  for (const { id, value } of list) {
    const f = document.getElementById('pref-' + id);
    if (f.type === 'checkbox') f.checked = value;
    else f.value = String(value);
    f.dispatchEvent(new Event('input', { bubbles: true }));
    f.dispatchEvent(new Event('change', { bubbles: true }));
  }
  readSettingsForm();
  hooks.flushSettings(); // no second save from the form's own timer: it may be old by then
}

const chatOf = (id) => state.convs.find((c) => c.id === id);
const folderName = (c) => (state.settings.folders || []).find((f) => f.id === c.folderId)?.name || '';
const chatFolders = () => (state.settings.folders || []).filter((f) => (f.mode || 'chat') === 'chat');

/** For one chat's tools. */
hooks.appControl = (conv) => ({
  pages: () => all().filter((s) => s.kind === 'page').map((s) => s.label),
  findSettings: (q) => (q.trim() ? searchSettings(all(), q, 15) : []),
  setting: (id) => all().find((s) => s.id === id && s.kind !== 'page') || null,
  setSettings: (list) => {
    const own = list.filter((x) => x.id !== 'accent');
    if (own.length && open()) change(own);
    else if (own.length) {
      // The form saves all its fields, and shows a stored value it has no choice for as its default. So it is saved
      // once as it is and once changed: only what differs between the two is taken over.
      const stored = { ...state.settings.prefs };
      const others = pick();
      fillSettingsForm();
      readSettingsForm();
      const plain = { ...state.settings.prefs };
      const plainOthers = pick();
      change(own);
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const next = { ...stored };
      for (const [k, v] of Object.entries(state.settings.prefs)) if (!same(v, plain[k])) next[k] = v;
      state.settings.prefs = next;
      for (const k of FORM_KEYS)
        if (same(state.settings[k], plainOthers[k])) {
          if (others[k] === undefined) delete state.settings[k];
          else state.settings[k] = others[k];
        }
    }
    const accent = list.find((x) => x.id === 'accent');
    if (accent) state.settings.prefs = { ...state.settings.prefs, accent: accent.value };
    saveSettings(state.settings);
    applyPrefs();
    updateToolsChip();
    if (open()) fillSettingsForm({ refresh: true });
  },
  openSetting: (id) => {
    if (document.hidden || state.current?.id !== conv.id) return { ok: false, error: 'The user is not looking at this chat now, so nothing was opened. Tell them where to find it.' };
    const k = id.trim().toLowerCase();
    const list = all();
    const s = list.find((x) => x.id.toLowerCase() === k) || list.find((x) => x.label.toLowerCase() === k);
    if (!s) return { ok: false, error: `No setting or page "${id}" – use find.` };
    openSettings(s.page);
    if (s.entry && s.kind !== 'page') goToSetting(s.entry);
    return { ok: true, label: s.kind === 'page' ? s.label : `${s.label} (${s.where})` };
  },
  folders: () => chatFolders().map((f) => f.name),
  chats: () =>
    toolChats(state.convs, conv.id) // not the locked ones (decision 610)
      .filter((c) => !convIsRp(c))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((c) => ({ id: c.id, title: c.title || 'New chat', here: c.id === conv.id, folder: folderName(c), pinned: !!c.pinned, archived: !!c.archived, busy: state.runs.has(c.id), when: new Date(c.updatedAt || c.createdAt || 0).toISOString().slice(0, 10) })),
  changeChats: async (ids, action, { titles, folder } = {}) => {
    let folderId = '';
    if (action === 'move' && folder) folderId = (chatFolders().find((f) => f.name.toLowerCase() === folder.toLowerCase()) || (await newFolder(folder, 'chat'))).id;
    let done = 0;
    for (const [i, id] of ids.entries()) {
      if (chatOf(id)) await hooks.loadMessages?.(chatOf(id));
      const c = chatOf(id);
      if (!c || (c.locked && c.id !== conv.id) || !messagesLoaded(c)) continue; // deleted meanwhile, or not readable: writing it would lose its messages
      if (action === 'rename') Object.assign(c, { title: titles[i], titleSource: 'user' });
      else if (action === 'pin' || action === 'unpin') Object.assign(c, { pinned: action === 'pin' || undefined, pinnedAt: action === 'pin' ? Date.now() : undefined });
      else if (action === 'archive' || action === 'unarchive') c.archived = action === 'archive';
      else if (action === 'move') {
        if (folderId) c.folderId = folderId;
        else delete c.folderId;
      }
      await conversations.put(JSON.parse(JSON.stringify(c)));
      done++;
    }
    renderConvList();
    updateHeader();
    return done;
  },
});
