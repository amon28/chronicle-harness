// Settings › Tools & agent › 🧩 Mods: install, list, enable/disable, inspect and remove mods; the mod guide;
// status chips next to the message box; the install approval that also guards mods written by the assistant.
import modsGuide from '../../docs/MODS.md?raw';
import { httpGet } from '../api.js';
import { bytesToText, looksText } from '../sandbox.js';
import { saveSettings } from '../store.js';
import { builtinFor } from '../personas.js';
import { EXAMPLES, headerFor } from '../modexamples.js';
import { collapseDiff, diffStats, lineDiff } from '../diff.js';
import { SENSITIVE, checkCode, describePerm, isNewer, parseModFiles, parseModSource, validateManifest, whereParts } from '../mods.js';
import { guardForm, newChat, openSheet } from './chatlist.js';
import { $, applyPrefs, convIsRp, el, hooks, iconOnly, pref, renderMarkdown, state, toast } from './core.js';
import { shareBytes } from './extras.js';
import { modHost } from './modhost.js';
import { setChatPersona } from './render.js';
import { wordsOf } from '../notices.js';

const records = () => (state.settings.mods ||= []);
const save = () => saveSettings(state.settings);
hooks.modsSave = save;
const isRp = () => convIsRp(state.current);

// ---------- status chips ----------
let boxDrawn = '[]';
/**
 * The buttons are drawn again only when they are others: a mod's status can change all the time, and with each one a
 * finger lost the button under it, and one that was at work could be pressed once more (decision 713).
 */
function renderChips() {
  const box = $('#mod-chips');
  const list = modHost.buttonList('box', isRp());
  const now = JSON.stringify(list);
  if (now !== boxDrawn) {
    boxDrawn = now;
    box.querySelectorAll('.mod-btn').forEach((x) => x.remove());
    box.prepend(...list.map((b) => {
      const x = el('button', 'meta-chip mod-btn', `${b.icon ? b.icon + ' ' : ''}${b.label}`);
      x.title = `${b.label} · ${b.mod}`;
      x.onclick = () => press(b, x, { draft: $('#input').value, conversation: { id: state.current?.id, title: state.current?.title || '' } });
      return x;
    }));
  }
  const had = [...box.querySelectorAll(':scope > :not(.mod-btn)')];
  const chips = modHost.chips(isRp());
  for (const [i, c] of chips.entries()) {
    const b = had[i] || box.appendChild(el('button', 'meta-chip'));
    if (b.textContent !== c.text) b.textContent = c.text;
    b.title = c.name;
    b.onclick = () => openMods(c.id);
  }
  had.slice(chips.length).forEach((x) => x.remove());
}
hooks.modChips = renderChips;
/** The items mods add to the open chat's ⋮ menu (place: 'menu'). compact: the chat list's own menu has none. */
hooks.modMenu = (c, compact) => {
  const box = $('#cm-mods');
  box.replaceChildren();
  if (compact || c !== state.current) return;
  for (const b of modHost.buttonList('menu', isRp())) {
    const x = el('button', 'menu-item cm-item');
    x.append(el('span', 'cm-ico cm-emoji', b.icon || '🧩'), el('span', 'cm-label', b.label));
    x.title = `${b.label} · ${b.mod}`;
    x.onclick = () => {
      openSheet('#chat-menu', false);
      press(b, x, { draft: $('#input').value, conversation: { id: c.id, title: c.title || '' } });
    };
    box.append(x);
  }
};
// ---------- buttons, colours and settings of mods (decision 578) ----------
/** What a mod's button (or a panel) gives back, done as for a slash command. */
function applyResult(r, id = '') {
  if (typeof r === 'string') r = { insert: r };
  if (!r || typeof r !== 'object') return;
  if (r.open && id) hooks.openModPanel(id, r.open);
  if (r.toast) toast(String(r.toast).slice(0, 300), 4000);
  if ('insert' in r) {
    const i = $('#input');
    i.value = String(r.insert ?? '').slice(0, 20000);
    i.dispatchEvent(new Event('input', { bubbles: true }));
    if (r.send && i.value.trim()) $('#send-btn').click();
  }
}
hooks.modResult = applyResult;
async function press(b, node, ctx, msg = null) {
  if (node.disabled) return;
  const here = state.current;
  node.disabled = true;
  try {
    const r = await modHost.pressButton(b.id, b.name, ctx, here ? hooks.modAbout(here, { msg }) : null);
    if (state.current === here) applyResult(r, b.id); // you went to another chat meanwhile: its box is left alone
    else if (r?.toast) toast(String(r.toast).slice(0, 300), 4000);
  } catch (e) {
    toast(`${b.mod}: ${String(e.message).slice(0, 200)}`, 4000);
  } finally {
    node.disabled = false;
  }
}
/** The buttons mods add under a message. */
hooks.modButtons = (actions, msg) => {
  for (const b of modHost.buttonList('message', isRp())) {
    if (b.on && b.on !== msg.role) continue;
    const x = el('button', 'act mod-act', b.icon || b.label);
    x.title = `${b.label} · ${b.mod}`;
    x.setAttribute('aria-label', b.label);
    x.onclick = () => press(b, x, { text: wordsOf(msg), role: msg.role, conversation: { id: state.current?.id, title: state.current?.title || '' } }, msg.role === 'assistant' ? msg : null);
    actions.append(x);
  }
};
hooks.modChatOpen = (c) => {
  const rp = convIsRp(c);
  if (modHost.hasHook('chatOpen', rp)) modHost.runHook('chatOpen', { conversation: { id: c.id, title: c.title || '' }, roleplay: rp }, rp, hooks.modAbout(c));
};
let drawnButtons = '[[],[],[]]'; // nothing from mods
let looksLater = 0;
function applyModLooks() {
  clearTimeout(looksLater);
  const css = modHost.themeCss();
  let s = $('#mod-theme');
  if (!s && css) document.head.append((s = Object.assign(el('style'), { id: 'mod-theme' })));
  if (s && s.textContent !== css) {
    s.textContent = css;
    applyPrefs(); // the status bar takes the background's colour
  }
  const now = JSON.stringify([modHost.buttonList('message'), [...modHost.blockNames()], records().map((r) => r.where || '')]);
  if (now === drawnButtons) return;
  // while a reply is written its chat is not drawn anew: afterwards (decision 713: the messages above it never were, also
  // when the assistant installed the mod in that reply)
  if (state.stream) return void (looksLater = setTimeout(applyModLooks, 1000));
  drawnButtons = now;
  hooks.redrawChat(); // (it went to the end of the chat, just after it had opened where you were reading)
}
let typing = null; // a setting being typed: { go, t }
let redraw = false;
$('#mods-sheet').addEventListener('sheet-close', () => {
  if (!typing) return;
  clearTimeout(typing.t);
  typing.go();
});
const inField = () => document.activeElement?.matches?.('#mod-list .mod-settings input:not([type=checkbox]), #mod-list .mod-settings select');
$('#mod-list').addEventListener('focusout', () => setTimeout(() => {
  if (!redraw || inField()) return;
  redraw = false;
  if ($('#mods-sheet').classList.contains('open')) renderList();
}, 300)); // (after the tap that left the field)
function settingsBox(rec) {
  const inst = modHost.instance(rec.id);
  if (!inst?.ready || !inst.options?.length) return null;
  const box = el('div', 'mod-settings');
  for (const s of inst.options) {
    const v = modHost.setting(rec.id, s);
    const l = el('label', s.type === 'switch' ? 'toggle' : 'label');
    const f = el(s.type === 'choice' ? 'select' : 'input', s.type === 'switch' ? '' : 'field');
    if (s.type === 'choice') f.append(...s.options.map((o) => Object.assign(el('option', null, o), { value: o })));
    else if (s.type !== 'text') f.type = s.type === 'switch' ? 'checkbox' : 'number';
    if (s.type === 'switch') f.checked = v;
    else f.value = v;
    f.dataset.key = s.key;
    // kept as you type (decision 650): a sheet closed with Back, or a list drawn again, lost it
    if (s.type !== 'switch' && s.type !== 'choice')
      f.oninput = () => {
        clearTimeout(typing?.t);
        const go = () => ((typing = null), modHost.setSetting(rec.id, s, f.value));
        typing = { go, t: setTimeout(go, 500) };
      };
    f.onchange = () => {
      clearTimeout(typing?.t);
      typing = null;
      modHost.setSetting(rec.id, s, s.type === 'switch' ? f.checked : f.value);
      if (s.type !== 'switch') f.value = modHost.setting(rec.id, s);
    };
    if (s.type === 'switch') l.append(f, el('span', null, s.label));
    else l.append(document.createTextNode(s.label), f);
    box.append(l);
    if (s.hint) box.append(el('p', 'hint', s.hint));
  }
  return box;
}

hooks.modsChanged = () => {
  renderChips();
  applyModLooks();
  hooks.modParts?.();
  if (!$('#mods-sheet').classList.contains('open')) return;
  if (inField()) redraw = true;
  else renderList();
};

// ---------- the list ----------
function permChips(perms) {
  const w = el('div', 'mod-perms');
  if (!perms.length) w.append(el('span', 'mod-perm', 'no permissions'));
  for (const p of perms) {
    const c = el('span', 'mod-perm' + (SENSITIVE.has(p) || p === 'net:*' ? ' hot' : ''), p);
    c.title = describePerm(p);
    w.append(c);
  }
  return w;
}
/** A service a mod waits for, with the ready-made or installed mod that offers it. */
function offeredBy(name) {
  const m = [...records(), ...EXAMPLES.map((e) => e.manifest)].find((x) => x.provides?.includes(name));
  return `“${name}”${m ? ` (${m.name} offers it${records().some((r) => r.id === m.id) ? ': switch it on' : ': install it below'})` : ''}`;
}
function stateText(rec) {
  if (rec.enabled === false) return 'off';
  const miss = modHost.waiting.get(rec.id);
  if (miss) return `waiting for ${miss.map(offeredBy).join(', ')}`;
  const inst = modHost.instance(rec.id);
  if (!inst) return 'starting…';
  if (inst.error) return '✗ ' + inst.error.split('\n')[0].slice(0, 120);
  if (!inst.ready) return 'starting…';
  const bits = [inst.tools.length && `${inst.tools.length} tool${inst.tools.length === 1 ? '' : 's'}`, inst.buttons?.length && `${inst.buttons.length} button${inst.buttons.length === 1 ? '' : 's'}`, inst.commands.length && `${inst.commands.length} command${inst.commands.length === 1 ? '' : 's'}`, inst.guard && 'checks tool calls', ...inst.hooks.map((h) => 'hook ' + h)].filter(Boolean);
  return '✓ running' + (bits.length ? ' · ' + bits.join(', ') : '');
}
/** What of a theme cannot be seen right now, and why: the look the app is in, your own picture, another mod's theme (639). */
function themeNow(id) {
  const inst = modHost.instance(id);
  if (!inst?.theme) return [];
  const t = pref('theme');
  const side = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t === 'light' ? 'light' : 'dark';
  const out = [`The app is in its ${side} look now${inst.themeSides.includes(side) ? '' : `, and this mod has no colours for it, so nothing of it shows until the look is changed (Settings › Appearance) or the mod sets ${side} too`}`];
  if (inst.theme.includes('--app-back')) {
    const own = [['chatBg', 'chats'], ['rpBg', 'roleplay']].filter(([k]) => ['card', 'avatar', 'scene', 'image'].includes(pref(k))).map((x) => x[1]);
    if (own.length) out.push(`Where a picture is shown behind the chat (set for ${own.join(' and ')} in Settings › Appearance), it covers the gradient`);
  }
  const other = [...modHost.running.values()].filter((i) => i !== inst && i.ready && i.theme).map((i) => i.manifest.name);
  if (other.length) out.push(`Also setting colours: ${other.join(', ')}. Where both set the same one, the mod that was started last wins`);
  return out;
}
/** For the assistant: where the user finds what this mod added. */
function whereText(id) {
  const l = [...whereParts(modHost.instance(id) || {}), ...themeNow(id)];
  return l.length ? `Where the user finds it (tell them, in these words):\n${l.map((x) => '- ' + x).join('\n')}` : 'It added nothing to the app yet: no tool, command, button, page or hook. If that is not meant, read its code (read_mod) and fix it.';
}
hooks.modWhere = whereText;
function whereList(rec) {
  const inst = modHost.instance(rec.id);
  const l = inst?.ready ? whereParts(inst) : [];
  if (!l.length) return null;
  const ul = el('ul', 'mod-where');
  ul.append(...l.map((x) => el('li', null, x)));
  return ul;
}
const kept = new Set(); // the mods whose row is open: a redraw leaves them open
function renderList() {
  const box = $('#mod-list');
  box.innerHTML = '';
  const list = records();
  $('#mod-check').hidden = !list.some(checkable);
  $('#mod-count').textContent = list.length ? `${list.length} mod${list.length === 1 ? '' : 's'} installed – tap one for its settings` : 'Nothing installed yet. Pick a ready-made one below, or say what you want and an assistant writes it.';
  for (const rec of list) {
    const d = el('details', 'skill-item');
    d.dataset.id = rec.id;
    d.open = kept.has(rec.id);
    d.ontoggle = () => (d.open ? kept.add(rec.id) : kept.delete(rec.id));
    const sum = el('summary');
    const on = el('input');
    on.type = 'checkbox';
    on.checked = rec.enabled !== false;
    on.setAttribute('aria-label', `${rec.name} on or off`);
    on.onclick = (e) => e.stopPropagation();
    on.onchange = async () => {
      rec.enabled = on.checked;
      save();
      if (on.checked) await modHost.startOne(rec);
      else modHost.stopOne(rec.id);
      renderList();
    };
    sum.append(on, el('span', 'slash-cmd', rec.name), el('span', 'persona-desc', `v${rec.version} · ${stateText(rec)}`));
    d.append(sum);
    d.append(el('p', 'hint', rec.description || ''));
    const own = settingsBox(rec);
    if (own) d.append(own);
    const where = whereList(rec);
    if (where) d.append(el('div', 'label', 'Where it is'), where);
    // where it works (decision 583): a dice mod need not be in your work chats
    const w = el('label', 'label', 'Works in');
    const pick = el('select', 'field mod-scope');
    pick.append(...[['', 'Every chat'], ['chat', 'Chats with assistants only'], ['rp', 'Roleplays only']].map(([v, t]) => Object.assign(el('option', null, t), { value: v })));
    pick.value = rec.where || '';
    pick.onchange = () => {
      if (pick.value) rec.where = pick.value;
      else delete rec.where;
      save();
      hooks.modsChanged();
    };
    w.append(pick);
    d.append(w, permChips(rec.permissions || []));
    const row = el('div', 'row gap-sm wrap');
    const btn = (label, fn) => Object.assign(el('button', 'ghost-btn small', label), { onclick: fn });
    const next = found.get(rec.id);
    if (next) {
      sum.append(el('span', 'mod-new', `v${next.manifest.version} is out`));
      if (rec.edited) d.append(el('p', 'mod-warn', 'You changed this mod’s code: updating replaces your changes.'));
      row.append(Object.assign(btn(`⬆ Update to v${next.manifest.version}…`, () => confirmInstall(next)), { className: 'primary-btn small' }));
    }
    const del = iconOnly('🗑', 'Remove', 'danger-btn small');
    del.onclick = () => {
      if (!confirm(`Remove the mod “${rec.name}” and its saved data?`)) return;
      modHost.stopOne(rec.id);
      state.settings.mods = records().filter((x) => x !== rec);
      delete (state.settings.modData || {})[rec.id];
      delete (state.settings.modPrefs || {})[rec.id];
      save();
      hooks.modsChanged();
      hooks.modStateGone?.(rec.id);
    };
    row.append(btn('</> Source & logs', () => showDetail(rec)));
    if (rec.enabled !== false) row.append(btn('↻ Restart', () => modHost.startOne(rec).then(() => renderList())));
    const i = list.indexOf(rec);
    if (i > 0) {
      const up = btn('↑ Before the others', () => {
        list.unshift(list.splice(list.indexOf(rec), 1)[0]);
        save();
        hooks.modsChanged();
      });
      up.title = 'Mods that change the same thing work one after the other, from the top';
      row.append(up);
    }
    row.append(del);
    d.append(row);
    box.append(d);
  }
  renderGallery();
}
let galleryTab = 'all';
function renderGallery() {
  const tabs = $('#mod-gallery-tabs');
  tabs.replaceChildren(
    ...[['all', 'All'], ['everyday', '🙂 Everyday'], ['roleplay', '🎭 Roleplay'], ['developer', '🛠 Developer'], ['looks', '🎨 Looks']].map(([k, t]) => {
      const b = el('button', 'chip' + (galleryTab === k ? ' active' : ''), t);
      b.setAttribute('aria-pressed', String(galleryTab === k));
      b.onclick = () => {
        galleryTab = k;
        renderGallery();
      };
      return b;
    }),
  );
  const ex = $('#mod-examples');
  ex.innerHTML = '';
  for (const e of EXAMPLES) {
    if (galleryTab !== 'all' && e.group !== galleryTab) continue;
    const have = records().find((r) => r.id === e.manifest.id);
    const b = el('button', 'menu-item mod-ex');
    b.append(el('span', null, `${have ? '✓ ' : '＋ '}${e.manifest.name}`), el('span', 'dim choose-sub', e.manifest.description));
    b.onclick = () => confirmInstall({ manifest: e.manifest, code: headerFor(e.manifest) + e.code, source: 'example' });
    ex.append(b);
  }
}
let detail = null;
function showLogs() {
  const inst = modHost.instance(detail.id);
  $('#mod-detail-logs').textContent = inst?.logs.length ? inst.logs.join('\n') : '(nothing logged)';
}
function showDetail(rec) {
  detail = rec;
  $('#mod-detail-title').textContent = rec.name;
  showLogs();
  $('#mod-detail-code').value = rec.code;
  $('#mod-detail-save').disabled = true;
  openSheet('#mod-detail-sheet', true);
  guardForm($('#mod-detail-edit'), { settle: false }); // your edits went without a word with a tap outside (decision 713)
}
hooks.modLogged = (id) => detail?.id === id && $('#mod-detail-sheet').classList.contains('open') && showLogs();
$('#mod-detail-code').addEventListener('input', () => ($('#mod-detail-save').disabled = $('#mod-detail-code').value === detail?.code));
$('#mod-detail-save').onclick = async () => {
  try {
    const next = parseModSource($('#mod-detail-code').value);
    if (next.manifest.id !== detail.id && !confirm(`The id is now “${next.manifest.id}”: this installs a second mod and leaves “${detail.name}” as it is.`)) return;
    const r = await confirmInstall({ ...next, source: 'edited' });
    if (r.ok) showDetail(records().find((x) => x.id === next.manifest.id));
    else if (stored().code === $('#mod-detail-code').value) guardForm($('#mod-detail-edit'), { settle: false }); // installed, but it did not start: kept
  } catch (e) {
    toast(e.message, 5000);
  }
};
// the mod as it is stored now (decision 605): after an edit that did not start, `detail` is still the version before it
const stored = () => records().find((x) => x.id === detail.id) || detail;
$('#mod-detail-restart').onclick = async () => {
  const rec = stored();
  if (rec.enabled === false) return toast(`${rec.name} is switched off – switch it on in the list first`, 4000);
  await modHost.startOne(rec);
  showLogs();
};
$('#mod-detail-share').onclick = () => {
  const rec = stored();
  shareBytes(`${rec.id}.js`, new TextEncoder().encode(/^\s*\/\*[!*]?\s*@mod/.test(rec.code) ? rec.code : headerFor(manifestOf(rec)) + rec.code)).catch((e) => toast(e.message, 4000));
};
const manifestOf = (r) => ({ id: r.id, name: r.name, version: r.version, description: r.description, author: r.author, permissions: r.permissions, ...(r.requires ? { requires: r.requires } : {}), ...(r.provides ? { provides: r.provides } : {}) });
/** id: that mod's row is opened. */
export function openMods(id) {
  if (typeof id === 'string') kept.add(id);
  renderList();
  openSheet('#mods-sheet', true);
}
$('#open-mods').onclick = () => openMods();

// ---------- newer versions (decision 588) ----------
// A mod installed from a link remembers it; the button reads each link again. Nothing is installed by looking: an update
// goes through the install screen like any other, with what it newly asks for marked.
const found = new Map(); // mod id → { manifest, code, source }
const linkOf = (r) => r.link || (/^https:\/\//i.test(r.source || '') ? r.source : '');
const checkable = (r) => !!linkOf(r) || r.source === 'example';
export async function checkModUpdates() {
  const failed = [];
  found.clear();
  await Promise.all(
    records().filter(checkable).map(async (rec) => {
      const url = linkOf(rec);
      try {
        let next;
        if (url) {
          const r = await httpGet(url, {}, 20000);
          if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
          next = { ...parseModSource(r.body), source: url };
        } else {
          const e = EXAMPLES.find((x) => x.manifest.id === rec.id);
          if (!e) return;
          next = { manifest: e.manifest, code: headerFor(e.manifest) + e.code, source: 'example' };
        }
        if (next.manifest.id !== rec.id) throw new Error('its link now holds another mod');
        if (isNewer(next.manifest.version, rec.version)) found.set(rec.id, next);
      } catch (e) {
        failed.push(`${rec.name} (${e.message})`);
      }
    }),
  );
  renderList();
  return { newer: [...found.keys()], failed };
}
$('#mod-check').onclick = async () => {
  const b = $('#mod-check');
  b.disabled = true;
  try {
    const { newer, failed } = await checkModUpdates();
    const said = newer.length ? `${newer.length} mod${newer.length === 1 ? ' has' : 's have'} a newer version` : 'No newer versions';
    toast(failed.length ? `${said}. Could not check: ${failed.join(', ')}` : said, failed.length ? 5000 : 2500);
  } finally {
    b.disabled = false;
  }
};

// ---------- installing ----------
let pendingInstall = null;
let installing = false;
const queued = [];
/** The next one that waits: a moment after, so a second tap does not land on it. */
const nextInstall = () => setTimeout(() => !pendingInstall && !installing && queued.shift()?.(), 700);
/** Show the approval screen. Resolves { ok, text } once the user decides and the mod has (not) started. */
export function confirmInstall({ manifest, code, source = 'file' }) {
  return new Promise((resolve) => {
    let m;
    try {
      m = validateManifest(manifest);
      checkCode(code);
    } catch (e) {
      toast(e.message, 4000);
      return resolve({ ok: false, text: `Not installed: ${e.message}` });
    }
    // one at a time: the screen you are reading does not turn into another mod's (decision 650)
    if (pendingInstall || installing) return void queued.push(() => confirmInstall({ manifest, code, source }).then(resolve));
    const old = records().find((r) => r.id === m.id);
    pendingInstall = { resolve, m, code, source, old };
    $('#mi-title').textContent = old ? `Update “${m.name}”` : `Install “${m.name}”`;
    $('#mi-meta').textContent = `${old ? `v${old.version} → ` : ''}v${m.version}${m.author ? ' · by ' + m.author : ''}${source === 'agent' ? ' · written by the assistant' : ''}`;
    $('#mi-desc').textContent = m.description;
    const ul = $('#mi-perms');
    ul.innerHTML = '';
    if (!m.permissions.length) ul.append(el('li', null, 'No permissions – it can only run its own code.'));
    for (const p of m.permissions) {
      const added = old && !(old.permissions || []).includes(p);
      ul.append(el('li', (SENSITIVE.has(p) || p === 'net:*' ? 'hot' : '') + (added ? ' new' : ''), `${p === 'net:*' || SENSITIVE.has(p) ? '⚠ ' : ''}${describePerm(p)}${added ? '  (new)' : ''}`));
    }
      for (const n of m.requires || []) if (!modHost.services()[n]) ul.append(el('li', 'new', `Needs another mod: ${offeredBy(n)}`));
    if (old?.guards) ul.append(el('li', 'new', 'The version you have checks tool calls before they run. This one may do that differently.'));
    $('#mi-code').textContent = code;
    showChanges(old, code);
    $('#mi-warn').hidden = !m.permissions.some((p) => SENSITIVE.has(p) || p === 'net:*');
    $('#mi-go').textContent = old ? 'Update' : 'Install';
    openSheet('#mod-install-sheet', true);
  });
}
/** An update: the lines that changed, before the whole code (decision 635). The header is listed above in words. */
function showChanges(old, code) {
  const box = $('#mi-changes');
  box.hidden = !old;
  box.replaceChildren();
  $('#mi-code-box').open = false;
  if (!old) return;
  const body = (t) => String(t).replace(/^\s*\/\*[!*]?\s*@mod\s*\{[\s\S]*?\}\s*\*\/\s*/, '');
  const ops = lineDiff(body(old.code), body(code));
  const { added, removed } = diffStats(ops);
  if (!added && !removed) return box.append(el('p', 'hint', 'The code is the same as the one you have.'));
  box.append(el('div', 'label', `What changes in the code: ${added} line${added === 1 ? '' : 's'} added, ${removed} removed`));
  const pre = el('pre', 'mod-code diff');
  const shown = collapseDiff(ops, 2);
  pre.append(...shown.slice(0, 600).map((o) => el('div', o.t === '+' ? 'd-add' : o.t === '-' ? 'd-del' : o.t === '…' ? 'd-skip' : '', o.t === '…' ? `… ${o.s}` : `${o.t} ${o.s}`)));
  if (shown.length > 600) pre.append(el('div', 'd-skip', `… ${shown.length - 600} more lines: see the whole code below`));
  box.append(pre);
}
$('#mi-go').onclick = async () => {
  const p = pendingInstall;
  if (!p) return;
  pendingInstall = null;
  installing = true;
  nextInstall();
  openSheet('#mod-install-sheet', false);
  // decision 512: an update keeps a mod you switched off switched off (it was turned on again, and started)
  const rec = { ...(p.old || {}), id: p.m.id, name: p.m.name, version: p.m.version, description: p.m.description, author: p.m.author, permissions: p.m.permissions, requires: p.m.requires, provides: p.m.provides, code: p.code, enabled: p.old ? p.old.enabled !== false : true, installedAt: p.old?.installedAt || Date.now(), updatedAt: Date.now(), source: p.source };
  // where newer versions come from: its link, also after you edited it here; not when it now came from somewhere else
  const link = /^https:\/\//i.test(p.source) ? p.source : p.source === 'edited' && p.old ? linkOf(p.old) : '';
  delete rec.link;
  if (link) rec.link = link;
  rec.edited = p.source === 'edited' || undefined;
  found.delete(rec.id);
  const list = records();
  const i = list.findIndex((r) => r.id === rec.id);
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  save();
  const r = rec.enabled ? await modHost.startOne(rec) : { ok: true, off: true };
  installing = false;
  nextInstall();
  renderList();
  renderChips();
  const text = r.waiting ? `Installed: ${rec.name} v${rec.version}. It is not running yet: it waits for ${r.waiting.map(offeredBy).join(', ')}. It starts by itself once that is there.` : r.off ? `Updated: ${rec.name} v${rec.version}. It stays switched off, as you had it – switch it on in Settings › Mods.` : r.ok ? `Installed and running: ${rec.name} v${rec.version}.\n${whereText(rec.id)}` : `Installed, but it failed to start: ${r.error}`;
  toast(r.waiting ? `🧩 ${rec.name} waits for another mod` : r.off ? `🧩 ${rec.name} updated – still off` : r.ok ? `🧩 ${rec.name} is running` : `🧩 ${rec.name} failed to start`, 4000);
  p.resolve({ ok: r.ok, text });
};
const cancelInstall = () => {
  const p = pendingInstall;
  pendingInstall = null;
  openSheet('#mod-install-sheet', false);
  p?.resolve({ ok: false, text: 'The user declined the install.' });
  nextInstall();
};
$('#mi-cancel').onclick = cancelInstall;
new MutationObserver(() => {
  if (pendingInstall && !$('#mod-install-sheet').classList.contains('open')) {
    const p = pendingInstall;
    pendingInstall = null;
    p.resolve({ ok: false, text: 'The user closed the install screen without installing.' });
    nextInstall();
  }
}).observe($('#mod-install-sheet'), { attributes: true, attributeFilter: ['class'] });

async function installFile(f) {
  try {
    let parsed;
    if (/\.zip$/i.test(f.name)) {
      const { unzipSync } = await import('fflate');
      const files = {};
      for (const [p, data] of Object.entries(unzipSync(new Uint8Array(await f.arrayBuffer())))) if (data.length && looksText(data)) files[p] = bytesToText(data);
      parsed = parseModFiles(files);
      parsed.code = headerFor(parsed.manifest) + parsed.code;
    } else parsed = parseModSource(await f.text());
    confirmInstall({ ...parsed, source: 'file' });
  } catch (e) {
    toast(e.message, 5000);
  }
}
$('#mod-file-btn').onclick = () => $('#mod-file').click();
$('#mod-file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) installFile(f);
};
$('#mod-link-go').onclick = async () => {
  const url = $('#mod-link').value.trim();
  if (!/^https:\/\//i.test(url)) return toast('Paste an https:// link to a .js file');
  try {
    const r = await httpGet(url, {}, 20000);
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    confirmInstall({ ...parseModSource(r.body), source: url });
    $('#mod-link').value = '';
  } catch (e) {
    toast('Could not install from that link: ' + e.message, 5000);
  }
};

// the Mod Builder
$('#mod-make').onclick = () => {
  if (!state.settings.personas.some((p) => p.id === 'mod-builder')) {
    const b = builtinFor('mod-builder');
    if (b) state.settings.personas.push({ ...b, avatar: { ...b.avatar }, builtin: true });
    save();
  }
  openSheet('#mods-sheet', false);
  newChat({ side: 'chat' });
  setChatPersona('mod-builder');
  $('#input').focus();
};

// the guide
$('#mod-guide-btn').onclick = () => {
  const body = $('#mod-guide-body');
  if (!body.dataset.done) {
    body.innerHTML = renderMarkdown(modsGuide);
    body.dataset.done = '1';
  }
  openSheet('#mod-guide-sheet', true);
};

// the assistant installs a mod (always through the approval screen)
hooks.saveMod = async (m, code) => {
  const header = { id: m.id, name: m.name, version: m.version || '1.0.0', description: m.description || '', author: 'written by the assistant', permissions: Array.isArray(m.permissions) ? m.permissions : [], requires: m.requires, provides: m.provides };
  let manifest;
  try {
    manifest = validateManifest(header);
  } catch (e) {
    return { ok: false, text: `Not installed: ${e.message}` };
  }
  return confirmInstall({ manifest, code: headerFor(manifest) + code, source: 'agent' });
};

setTimeout(() => modHost.startAll().then(() => hooks.modsChanged()), 300);
globalThis.__ocmMods = { modHost, confirmInstall };
