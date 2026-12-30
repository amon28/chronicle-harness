// Settings › Storage (decision 514, owner: "can you create a settings called storage. It basically tell you what sizes
// occupies the app. Like models, sessions, images, etc. Then I can select and delete some. Right now chronicles is
// 40gb."). Everything the app keeps on the phone, measured: the on-device models, Linux and the agents' sessions in
// it, the chats' folders, the caches – from the app's own folders (ModelStore.usage) – and the chats, their files,
// character art and pictures from its database. What can go has a box; "Delete selected" takes the ticked ones.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { $, el, hooks, state, toast, chatById } from './core.js';
import { chatShut, chatTitle as shownTitle } from './lock-ui.js';
import { art, gitData, pictures, saveSettings, voiceLines, workspaces } from '../store.js';
import { fmtBytes as small } from '../files.js';
import { deleteWorkspace, getWorkspaceById, workspaceSummaries } from '../sandbox.js';
import { canUseShell, uninstallLinux } from '../shell.js';
import { LIMITS } from '../bridge.js';
import { canUsePhoneFolder, openPhoneWriter, pickFolder } from '../phonefolder.js';
import { wsKey } from '../shellfs.js';
import { bigCopies, dropCopy, ORIGINAL_SAYS } from '../chatcopy.js';
import { freeSpace, onLook, storageSize } from '../freeroom.js';
import { roomLine, roomState, roomText } from '../roomwarn.js';
import { copyGood, copySays } from '../secondcopy.js';
import { chatFile, chatsIn, deleteChat, loadConvs, namedWs, wsLabel } from './chatlist.js';
import { approxSize, openSettings } from './settings.js';
import { plainScript } from '../voicestudio.js';
import { portraitOf } from '../rpmoods.js';
import { isCardPicKey } from '../cardpics.js';
import { loraLabel } from '../loras.js';
import { forgetLora, loraKnown, lorasPicked } from './loras-ui.js';
import { isCastPicKey } from '../rppics.js';
import { AGY_ID, agyDeleteChats } from '../antigravity.js';
import { CODEX_ID, codexDeleteChats } from '../codex.js';

const Store = globalThis.__ocmModelStore || (Capacitor.isNativePlatform() ? registerPlugin('ModelStore') : null);

// sizes up to GB (the files one stops at MB: 40 GB read "40960.0 MB")
const GB = 1024 ** 3;
const fmtBytes = (n) => (n >= GB ? `${(n / GB).toFixed(n >= 10 * GB ? 0 : 1)} GB` : small(Math.round(n || 0)));

let picked = new Map(); // key → { bytes, label, run: async () => freed? }
let rows = new Map(); // key → { el, bytes, within, native } – what a delete takes off the page without measuring again
let shown = null; // { total, free } of the app's folders, as measured, less what was deleted since
let measuring = 0;
// decision 759: the phone gets too full – the same rows in one list, the biggest first, what can be fetched again apart from what is yours
let roomFirst = false;
let room = null; // roomwarn.js: how much is missing
export function openRoomPage() {
  roomFirst = 'next';
  openSettings('storage');
}
const PER = 20; // so many rows of a list at first
let late = 0; // bytes deleted from the database: its room comes back later, and not deleting more for want of it is up to what is said
let follow = 0; // so long after a delete the line goes along with what Android says
/** What the page says about the room; Android is asked again after each delete. */
async function paintRoom(known) {
  const run = measuring;
  const free = known || (await freeSpace());
  if (run !== measuring) return;
  room = roomState({ free, total: storageSize() });
  const box = $('#stg-room');
  box.hidden = !free || !(room.level || roomFirst);
  if (box.hidden) return;
  if (roomFirst && shown) shown.free = free; // (what a chat or a picture takes is given back a little later)
  const says = room.level
    ? `${roomLine(room, copyGood())}${late && Date.now() < follow ? ' Room from deleted chats and pictures can come back a little later.' : ''}`
    : `${roomText(free)} is free on this phone: that is enough.`;
  const line = box.querySelector('span');
  if (line.textContent !== says) line.textContent = says; // (read out only when it is something new)
  box.dataset.ok = String(!room.level);
  $('#stg-view').textContent = roomFirst ? 'Show everything' : 'What can go?';
  paintBar();
}
/** After a delete: again now, and for ten minutes each time Android is asked anyway. */
function roomGiven(later = 0) {
  if (Date.now() > follow) late = 0;
  late += later;
  follow = Date.now() + 600e3;
  paintRoom();
}
onLook((free) => free && room?.level && shown && Date.now() < follow && $('#settings-sheet.open .set-page[data-page="storage"]:not([hidden])') && paintRoom(free));
/** The groups as two lists. */
function roomLists() {
  const all = [...rows].filter(([, x]) => x.el.querySelector('input, button.stg-linux')).sort(([, a], [, b]) => b.bytes - a.bytes);
  $('#stg-groups').replaceChildren();
  for (const [title, again, note] of [
    ['🔁 Can be downloaded or made again', true, 'Deleted, these only cost the time to get them again.'],
    ['👤 Yours', false, 'Deleted is gone for good. 📤 moves what is ticked to a folder (only on an SD card does that make room); a backup is in Settings › Data.'],
  ]) {
    const list = all.filter(([, x]) => !!x.again === again);
    const inside = list.some(([k]) => k === 'linux:all') ? (x) => !!x.within : () => false; // (counted with Linux)
    const d = group(title, sum(list.map(([, x]) => x).filter((x) => !inside(x))), list.map(([, x]) => x.el), { note, open: true });
    for (const [, x] of list) x.el.querySelector('.storage-name').prepend(`${x.el._icon} `);
    const rest = list.slice(PER);
    if (!rest.length) continue;
    rest.forEach(([, x]) => (x.el.hidden = true));
    const more = el('button', 'ghost-btn small', `Show ${rest.length} smaller ones`);
    more.type = 'button';
    more.onclick = () => (rest.forEach(([, x]) => (x.el.hidden = false)), more.remove());
    d.append(more);
  }
}

const breath = () => new Promise((r) => setTimeout(r, 0));

function paintBar() {
  const n = picked.size;
  const bytes = [...picked.values()].reduce((s, x) => s + (x.bytes || 0), 0);
  $('#stg-bar').hidden = !n;
  $('#stg-sel').textContent = n ? `${n} selected · ${fmtBytes(bytes)}${roomFirst && room?.need && bytes >= room.need ? ' · enough' : ''}` : '';
  // decision 516: moving out needs a folder Android lets the app write to, and something picked that can be moved
  $('#stg-move').hidden = !canUsePhoneFolder() || ![...picked.values()].some((x) => x.move);
}

/** A row: a box (when it can go), its name, a note, its size, and buttons. */
// within: the row whose size holds this one's too (a session in Claude Code's folder); native: in the app's
// folders (the phone's free space grows by it), not in its web database
// move: how it is copied out to a folder (decision 516) – null for what can only be deleted (caches, half downloads)
// again: it can be downloaded or made again (decision 759)
function row({ key, label, note = '', bytes = 0, run = null, buttons = [], within = null, native = false, move = null, say = '', again = false }) {
  const r = el('label', 'storage-row');
  rows.set(key, { el: r, bytes, within, native, again });
  if (run) {
    const box = el('input');
    box.type = 'checkbox';
    box.checked = picked.has(key);
    box.onchange = () => {
      if (box.checked) picked.set(key, { key, bytes, label, run, move, say });
      else picked.delete(key);
      paintBar();
    };
    r.append(box);
  } else r.append(el('span', 'stg-nobox'));
  const name = el('span', 'storage-name', label);
  if (note) name.append(el('small', 'dim stg-note', note));
  r.append(name, el('span', 'storage-size', fmtBytes(bytes)), ...buttons);
  return r;
}

/** A group: its title (or a function of how many rows with a box it has) and total; open when it is big. */
function group(title, total, list, { note = '', open = false } = {}) {
  const d = el('details', 'storage-group');
  d.open = open;
  d._title = title;
  d._total = total;
  d.append(el('summary'));
  if (note) d.append(el('p', 'hint', note));
  if (!list.length) d.append(el('p', 'hint', 'Nothing here.'));
  list.forEach((x) => (d.append(x), (x._icon ??= (typeof title === 'function' ? title(0) : title).split(' ')[0])));
  paintGroup(d);
  $('#stg-groups').append(d);
  return d;
}
function paintGroup(d) {
  const t = typeof d._title === 'function' ? d._title(d.querySelectorAll('.storage-row input[type="checkbox"]').length) : d._title;
  d.querySelector('summary').textContent = `${t} · ${fmtBytes(Math.max(0, d._total))}`;
}
function paintTotal() {
  if (!shown) return;
  if (roomFirst) return void ($('#stg-total').textContent = `Chronicle keeps about ${fmtBytes(Math.max(0, shown.total))} on this phone.`); // (how much is free: #stg-room)
  const free = shown.free ? ` · ${fmtBytes(shown.free)} free on the phone` : '';
  $('#stg-total').textContent = `Chronicle keeps about ${fmtBytes(Math.max(0, shown.total))} on this phone${free}. Android's figure also counts the app itself.`;
}

/** Takes a deleted row off the page: out of its group's total, the row that holds it, and the app's total. */
function dropRow(key) {
  const x = rows.get(key);
  if (!x) return;
  rows.delete(key);
  picked.delete(key);
  const d = x.el.closest('details');
  x.el.remove();
  for (let w = rows.get(x.within); w; w = rows.get(w.within)) {
    w.bytes = Math.max(0, w.bytes - x.bytes);
    w.el.querySelector('.storage-size').textContent = fmtBytes(w.bytes);
  }
  if (d) {
    d._total -= x.bytes;
    if (!d.querySelector('.storage-row')) d.append(el('p', 'hint', 'Nothing here.'));
    paintGroup(d);
  }
  if (shown) {
    shown.total -= x.bytes;
    if (x.native && shown.free) shown.free += x.bytes;
  }
}
const sum = (l) => l.reduce((n, x) => n + (x.bytes || 0), 0);
const btn = (text, fn) => {
  const b = el('button', 'act', text);
  b.type = 'button';
  b.onclick = (e) => {
    e.preventDefault();
    fn();
  };
  return b;
};
const chatTitle = (id) => {
  const c = (state.convs || []).find((x) => x.id === id);
  return c ? shownTitle(c, 'Untitled chat') : null;
};

/** Decision 559: whose a chat folder is – a chat's, a workspace you made, or one chats still work in; null = left over. */
const folderOwner = (id) => chatTitle(id) || (namedWs(id) || chatsIn(id).length ? wsLabel(id) : null);

/** Claude Code's folder for a folder it ran in: the path with everything but letters and digits as "-" (as Claude Code names it). */
const projectOf = (path) => path.replace(/[^a-zA-Z0-9]/g, '-');
/** A Claude Code project folder ("-chats-<chat id>", "-root-proj") → the chat it is, or the folder it ran in. */
function claudeProject(name) {
  const c = (state.convs || []).find((x) => projectOf(`/chats/${x.id}`) === name);
  if (c) return { label: `Claude Code · “${shownTitle(c, 'Untitled chat')}”`, live: true };
  // a workspace you made, or a deleted chat's that others still work in (decision 559: listed as left over, and ticked)
  const shared = [...(state.settings.workspaces || []).map((w) => w.id), ...(state.convs || []).map((x) => x.workspace)].find((id) => id && projectOf(`/chats/${id}`) === name);
  if (shared) return { label: `Claude Code · workspace “${wsLabel(shared)}”`, live: true };
  // decision 553: one-off sessions' folders, emptied after each – what is here was left by a job that was cut off
  if (name === '-chats-cc-jobs' || name === '-chats-cc-usage') return { label: `Claude Code · ${name === '-chats-cc-jobs' ? 'background jobs' : 'usage checks'}`, live: false, note: 'left from a job that was cut off – never reopened' };
  if (name.startsWith('-chats-')) return { label: 'Claude Code · a deleted chat', live: false };
  if (name === '-root') return { label: 'Claude Code · /root', live: true, note: 'sessions run in /root: background jobs from before this update (never reopened), and your own in the Linux terminal' };
  return { label: `Claude Code · ${'/' + name.replace(/^-/, '').replace(/-/g, '/')}`, live: true };
}
/** Decision 516: a deleted chat's Claude Code folder goes with it (it was left behind: "Claude Code · a deleted chat"). */
hooks.forgetClaudeChats = (ids) => {
  const names = [...(ids || [])].filter(Boolean).map((id) => projectOf(`/chats/${id}`));
  if (names.length && Store?.removeUsage) return Store.removeUsage({ area: 'claude', names }).catch(() => {});
};

/**
 * Antigravity's and Codex's own folders, and the chats they saved (decision 625, owner: "in storage it list claude code
 * but not agy and codex"). A chat here is known by its session; the others – deleted chats', background jobs', older
 * sessions, your own in the terminal – are one row. They are deleted by the agent's own command.
 */
const OTHER_AGENTS = [
  { key: 'antigravity', id: AGY_ID, name: 'Antigravity', folder: '~/.gemini', remove: agyDeleteChats },
  { key: 'codex', id: CODEX_ID, name: 'Codex', folder: '~/.codex', remove: codexDeleteChats },
];
function agentRows(a, lx) {
  return OTHER_AGENTS.flatMap(({ key, id, name, folder, remove }) => {
    if (!lx[key]) return [];
    const saved = a[key] || [];
    const mine = (state.convs || []).filter((c) => c.acp?.agentId === id && c.acp.sessionId);
    const of = (x) => mine.find((c) => c.acp.sessionId === x.name);
    const known = saved.filter(of);
    const rest = saved.filter((x) => !of(x));
    // chats here have sessions, and none is among these: which is whose cannot be told
    const unsure = mine.length && !known.length;
    const del = (list, chats) => async () => {
      if ([...(state.runs?.keys?.() || [])].some((r) => chatById(r)?.acp?.agentId === id)) throw new Error(`${name} is writing a reply – try again when it is done`);
      if (!canUseShell()) throw new Error('that works in the Android app');
      for (const c of chats) hooks.acpCloseSession?.(id, c.acp.sessionId, c);
      await remove(list.map((x) => x.name));
      for (const c of chats) hooks.acpSessionGone?.(id, c.acp.sessionId);
    };
    const base = { within: `linux:${key}`, native: true };
    return [
      row({ key: `linux:${key}`, label: `${name}’s own folder (${folder})`, note: `its settings, sign-in and what it made${saved.length ? '; its saved chats are listed below' : ''}`, bytes: lx[key], within: 'linux:all' }),
      ...known
        .sort((p, q) => q.bytes - p.bytes)
        .map((x) => row({ ...base, key: `${key}:${x.name}`, label: `${name} · “${shownTitle(of(x), 'Untitled chat')}”`, note: 'its history – the chat stays here and starts a new session, given the chat so far', bytes: x.bytes, run: del([x], [of(x)]) })),
      ...(rest.length
        ? [
            row({
              ...base,
              key: `${key}:rest`,
              label: unsure ? `${name} · all ${rest.length} saved chats` : `${name} · ${rest.length} saved chat${rest.length === 1 ? '' : 's'} no chat here uses`,
              note: unsure ? 'which belong to your chats here cannot be told: those would start a new session, given the chat so far' : 'deleted chats’, background jobs’, older sessions – and your own from the Linux terminal',
              bytes: sum(rest),
              run: del(rest, unsure ? mine : []),
            }),
          ]
        : []),
    ];
  });
}

// ---- moving out (decision 516): copied to a folder the user picks (an SD card's), checked, then deleted here
const OUT = 'Chronicle';
const DEST = { models: `${OUT}/Models`, modelsInternal: `${OUT}/Models`, loras: `${OUT}/Models/LoRAs`, claude: `${OUT}/Claude Code sessions`, chatWork: `${OUT}/Chat folders`, chatPhone: `${OUT}/Chat folders (phone copies)` };
const safeName = (x) => String(x || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 80) || 'item';
const extOf = (mime) => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' })[String(mime).split(';')[0]] || 'bin';
/** Android names in `kept` what it could not delete: said, it read as deleted. */
const removeHere = async (area, name) => {
  if ((await Store.removeUsage({ area, names: [name] }))?.kept?.length) throw new Error('it could not be deleted – something may still be using it');
};
const MB = 1 << 20;
async function writeOut(folder, path, bytes) {
  const w = openPhoneWriter(folder, path, bytes.length);
  try {
    let i = 0;
    do {
      await w.write(bytes.subarray(i, i + MB));
      i += MB;
    } while (i < bytes.length);
  } catch (e) {
    await w.abort();
    throw e;
  }
}
const bytesOf = async (x) => new Uint8Array(await (x instanceof Blob ? x : await fetch(x).then((r) => r.blob())).arrayBuffer());
/** A name for each path in the folder: none twice (an SD card does not tell a from A), or one file wrote over the other and both were deleted here. */
function outNames(used) {
  return (p) => {
    const dirs = p.split('/').map(safeName);
    const ext = /[^./]\.([^./]{1,12})$/.exec(p.trim())?.[1].replace(/[\\:*?"<>|\x00-\x1f]+/g, '_') || '';
    const last = safeName(p.trim().split('/').pop().slice(0, ext ? -ext.length - 1 : undefined)).slice(0, 70);
    const make = (n) => [...dirs.slice(0, -1), `${last}${n > 1 ? ` (${n})` : ''}${ext && `.${ext}`}`].join('/');
    let n = 1;
    while (used.has(make(n).toLowerCase())) n++;
    used.add(make(n).toLowerCase());
    return make(n);
  };
}
async function writeChatFiles(folder, id, dirName) {
  // by its own id: the files that are deleted after this. A read that fails, or a file without its bytes, stops the move
  // (decision 559: both counted as copied)
  await workspaces.get(id);
  const git = (await gitData.get(id))?.git;
  const commits = git && Object.keys(git).length > 0;
  const nameOf = outNames(new Set(commits ? ['git-history.zip'] : []));
  for (const [p, f] of Object.entries((await getWorkspaceById(id)).files)) {
    if (!f?.data) throw new Error(`${p} could not be read`);
    await writeOut(folder, `${OUT}/Chat files/${dirName}/${nameOf(p)}`, f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data));
  }
  // its commits (decision 650: they were deleted without a copy): a zip with a .git folder, unzipped beside the files
  if (commits) {
    const { zipSync } = await import('fflate');
    await writeOut(folder, `${OUT}/Chat files/${dirName}/git-history.zip`, zipSync(Object.fromEntries(Object.entries(git).map(([p, b]) => [`.git/${p}`, b])), { level: 0 }));
  }
}
/** A chat that is being answered, or has messages waiting: its file would be without them, and then the chat goes (decision 726). */
const writes = (id) => state.runs.has(id) || state.queues.get(id)?.length > 0;
const moveBusy = (m) => (m.kind === 'chat' ? writes(m.c.id) : m.kind === 'files' && [m.id, ...chatsIn(m.id).map((c) => c.id)].some(writes));
async function copyOut(m, folder) {
  if (m.kind === 'native') {
    const r = await Store.copyOut({ area: m.area, names: [m.name], uri: folder.uri, into: DEST[m.area] });
    if (!(r?.copied || []).includes(m.name)) throw new Error(r?.failed?.[0]?.error || 'not copied');
  } else if (m.kind === 'chat') {
    const f = await chatFile(m.c);
    await writeOut(folder, `${OUT}/Chats/${f.name}`, f.bytes);
    await writeChatFiles(folder, m.c.id, f.name.replace(/\.chronicle\.json$/, ''));
  } else if (m.kind === 'files') await writeChatFiles(folder, m.id, `${safeName(m.title)}-${String(m.id).slice(0, 8)}`);
  else if (m.kind === 'art') {
    const url = await art.read(m.id);
    if (!url) return;
    const b = await bytesOf(url);
    await writeOut(folder, `${OUT}/Character art/${safeName(m.label)}-${safeName(m.id).slice(-8)}.${extOf(/^data:([^;,]+)/.exec(url)?.[1])}`, b);
  } else if (m.kind === 'pics') {
    for (const r of m.pics) {
      const blob = await pictures.file(r.id);
      if (blob) await writeOut(folder, `${OUT}/Pictures/${safeName(r.id)}.${extOf(blob.type)}`, await bytesOf(blob));
    }
    // their prompts and settings, beside them
    await writeOut(folder, `${OUT}/Pictures/pictures.json`, new TextEncoder().encode(JSON.stringify(m.pics, null, 1)));
  }
}

/** same: as it was (“Measure again”); else the usual page, or the lists of openRoomPage. */
export async function openStoragePage({ same = false } = {}) {
  const run = ++measuring;
  roomFirst = roomFirst === 'next' || (same && roomFirst);
  picked = new Map();
  rows = new Map();
  shown = null;
  paintBar();
  $('#stg-groups').innerHTML = '';
  $('#stg-groups').hidden = roomFirst; // (till the lists are made)
  $('#stg-room').hidden = true;
  paintRoom();
  $('#stg-total').textContent = 'Measuring… (the models and Linux can take a few seconds)';
  // decision 518: the assistant's screenshots past their time go first, so they are not counted
  await hooks.sweepAgentShots?.();
  // the app's own folders, from the native side (not in a browser)
  const native = Store?.usage ? await Store.usage().catch((e) => ({ error: e?.message || String(e) })) : null;
  // the database: chats, their files, art, pictures
  await hooks.loadAllMessages?.();
  const [wss, arts, pics] = await Promise.all([workspaceSummaries().catch(() => []), art.all().catch(() => ({})), pictures.list().catch(() => [])]);
  const chats = [];
  const convs = [...(state.convs || [])];
  for (let i = 0; i < convs.length; i++) {
    chats.push({ c: convs[i], bytes: approxSize(convs[i]) });
    if (i % 10 === 9) await breath();
  }
  if (run !== measuring) return;
  chats.sort((a, b) => b.bytes - a.bytes);
  $('#stg-groups').innerHTML = '';

  if (native && !native.error) {
    const a = native.areas || {};
    shown = { total: native.total || 0, free: native.free || 0 };
    paintTotal();
    // ---- models, by kind
    const models = [...(a.models || []).map((x) => ({ ...x, area: 'models' })), ...(a.modelsInternal || []).map((x) => ({ ...x, area: 'modelsInternal' }))].filter((x) => x.bytes > 0);
    const kinds = { text: [], image: [], speech: [], partial: [], other: [] };
    for (const x of models) {
      if (x.name === 'anima-loras') continue; // listed file by file below
      const info = hooks.storageModel?.(x.name) || null;
      (kinds[info?.kind] || kinds.other).push({ ...x, info });
    }
    const modelRow = (x) =>
      row({
        key: `model:${x.area}:${x.name}`,
        label: x.info?.label || x.name,
        note: x.info ? x.info.note || '' : 'not one of the app’s models',
        bytes: x.bytes,
        native: true,
        say: x.info?.loses || '',
        again: !!x.info && !x.info.own,
        move: x.info?.kind === 'partial' ? null : { kind: 'native', area: x.area, name: x.name },
        run: async () => {
          if (x.area === 'models' && hooks.storageRemoveModel) {
            if ((await hooks.storageRemoveModel(x.name)) === false) throw new Error(`${x.info?.label || x.name} is in use`);
          } else await removeHere(x.area, x.name);
          if (x.info?.npu && x.area === 'models') dropRow(`model:models:${x.info.npu}`); // its NPU build went with it
        },
      });
    const byBytes = (l) => l.sort((p, q) => q.bytes - p.bytes);
    group('🧠 Chat models on the phone', sum(kinds.text), byBytes(kinds.text).map(modelRow), { open: sum(kinds.text) > 1e9 });
    group('🖼 Image models', sum(kinds.image), byBytes(kinds.image).map(modelRow), { open: sum(kinds.image) > 1e9 });
    // each on its own (decision 614), as in the Image Studio's list; a download left part of the way can only be deleted
    const loras = (a.loras || []).filter((x) => x.bytes > 0);
    if (loras.length)
      group(
        `🎨 LoRAs (${loras.filter((x) => /\.safetensors$/i.test(x.name)).length})`,
        sum(loras),
        byBytes(loras).map((x) => {
          const whole = /\.safetensors$/i.test(x.name);
          const used = whole && lorasPicked().some((p) => p.file === x.name);
          const known = whole ? loraKnown(x.name, x.bytes) : {};
          return row({
            key: `lora:${x.name}`,
            label: whole ? loraLabel(x.name) : x.name,
            note: whole ? [known.civitai && 'found on Civitai', known.words && 'your own trigger words go with it', used && 'picked for the next pictures in the Image Studio'].filter(Boolean).join(' · ') : /\.part$/i.test(x.name) ? 'a download left part of the way' : /\.importing$/i.test(x.name) ? 'a copy that was cut off' : 'not a LoRA',
            bytes: x.bytes,
            native: true,
            again: whole ? known.civitai && !known.words : /\.(part|importing)$/i.test(x.name),
            move: whole ? { kind: 'native', area: 'loras', name: x.name } : null,
            run: async (moved) => {
              const r = await Store.removeUsage({ area: 'loras', names: [x.name] });
              if (r?.kept?.length) throw new Error('it is still being downloaded');
              if (whole) await forgetLora(x.name, { keepWords: moved === true });
            },
          });
        }),
        { note: 'Pictures made with a LoRA stay when it goes.' },
      );
    if (kinds.speech.length) group('🎙 Speech models', sum(kinds.speech), byBytes(kinds.speech).map(modelRow));
    if (kinds.partial.length || kinds.other.length) group('⬇ Downloads left part of the way, and other files', sum(kinds.partial) + sum(kinds.other), byBytes([...kinds.partial, ...kinds.other]).map(modelRow), { open: true });

    // ---- Linux, and Claude Code's sessions in it
    const lx = native.linux || {};
    const sessions = (a.claude || [])
      .map((x) => ({ ...x, ...claudeProject(x.name) }))
      .sort((p, q) => q.bytes - p.bytes);
    const linuxTotal = (lx.system || 0) + (lx.home || 0) + (lx.claude || 0) + (lx.antigravity || 0) + (lx.codex || 0) + (lx.other || 0);
    if (lx.installed || linuxTotal) {
      const lxRows = [
        row({ key: 'linux:system', label: 'The Linux system and what was installed in it', note: 'Debian, Node, Python, Claude Code, Codex…', bytes: (lx.system || 0) + (lx.other || 0) }),
        row({ key: 'linux:home', label: 'Your files in Linux’s home folder (/root)', note: lx.antigravity ? 'and Antigravity itself (~/.local)' : '', bytes: lx.home || 0 }),
        row({ key: 'linux:claude', label: 'Claude Code’s own folder (~/.claude)', note: 'its sessions are listed below', bytes: lx.claude || 0, within: 'linux:all' }),
        ...sessions.map((x) =>
          row({
            key: `claude:${x.name}`,
            label: x.label,
            note: x.note || (x.live ? 'its history – a chat that used it starts a new session, given the chat so far' : 'left from a deleted chat'),
            bytes: x.bytes,
            within: 'linux:claude',
            native: true,
            move: { kind: 'native', area: 'claude', name: x.name },
            run: () => removeHere('claude', x.name),
          }),
        ),
        ...agentRows(a, lx),
      ];
      const d = group(`🐧 Linux, ${['Claude Code', lx.antigravity && 'Antigravity', lx.codex && 'Codex'].filter(Boolean).join(', ')}`, linuxTotal, lxRows, { open: linuxTotal > 2e9 });
      // the sessions of chats deleted before decision 516, in one tap
      const left = sessions.filter((x) => !x.live);
      if (left.length) {
        const all = el('button', 'ghost-btn small', `☑ Tick the ${left.length} left from deleted chats`);
        all.type = 'button';
        all.onclick = () => {
          for (const x of left) {
            const box = rows.get(`claude:${x.name}`)?.el.querySelector('input');
            if (box && !box.checked) {
              box.checked = true;
              box.dispatchEvent(new Event('change'));
            }
          }
        };
        d.querySelector('summary').after(all);
      }
      if (canUseShell()) {
        const rm = el('button', 'ghost-btn small danger-text stg-linux', roomFirst ? 'Remove…' : '🗑 Remove Linux entirely…');
        rm.type = 'button';
        rm.onclick = async () => {
          if (!confirm(`Remove Linux and everything in it (${fmtBytes(linuxTotal)}): the installed programs, your files in it, and Claude Code, Antigravity and Codex with their sign-ins and sessions? It can be installed again from Settings › Tools & agent.`)) return;
          rm.disabled = true; // (a second tap meanwhile)
          try {
            await uninstallLinux();
          } catch (e) {
            rm.disabled = false;
            return toast(e.message || 'Linux could not be removed', 8000); // it can fail since decision 606
          }
          toast('Linux removed');
          if (!rm.isConnected) return openStoragePage({ same: true }); // the page was measured anew meanwhile, with Linux half there
          // its group goes, without measuring the rest again
          const at = rm.closest('details'); // (one of the two lists: decision 759)
          const bytes = roomFirst ? rows.get('linux:all').bytes : linuxTotal;
          for (const [k, x] of [...rows]) if (roomFirst ? /^(linux|claude|antigravity|codex):/.test(k) : d.contains(x.el)) (rows.delete(k), picked.delete(k), x.el.remove());
          if (roomFirst) (at._total -= bytes), paintGroup(at);
          else d.remove();
          if (shown) {
            shown.total -= bytes;
            if (shown.free) shown.free += bytes;
            paintTotal();
          }
          paintBar();
          roomGiven();
        };
        if (roomFirst) {
          const all = row({ key: 'linux:all', label: 'Linux and all that is in it', note: 'it can be installed again; your files in it, the sign-ins and the sessions cannot', bytes: linuxTotal, buttons: [rm] });
          all._icon = '🐧';
          all.onclick = (e) => !rm.contains(e.target) && e.preventDefault(); // (the row is a label: a tap on its words pressed the button)
          d.append(all);
        } else d.append(rm);
      }
    }

    // ---- the chats' folders as Linux sees them, left from deleted chats
    const left = (a.chatFolders || []).filter((x) => x.bytes > 0 && !folderOwner(x.name) && !x.name.startsWith('copy-')); // copy-…: a helper's own copy, which goes by itself (decision 618)
    if (left.length)
      group(
        '📂 Chat folders left from deleted chats',
        sum(left),
        left.sort((p, q) => q.bytes - p.bytes).map((x) => row({ key: `chatdir:${x.side}:${x.name}`, label: `${x.side === 'work' ? 'Files' : 'Phone-folder copy'} of a deleted chat (${x.name})`, bytes: x.bytes, native: true, move: { kind: 'native', area: x.side === 'work' ? 'chatWork' : 'chatPhone', name: x.name }, run: () => removeHere(x.side === 'work' ? 'chatWork' : 'chatPhone', x.name) })),
        { open: true },
      );

    // ---- big files of the phone folder that phone_import copied into Linux for a chat that is still there (decision 734)
    const copies = [];
    // (all at once: a phone folder that does not answer is waited for once, not once for each chat)
    await Promise.all(
      [...new Set((a.chatFolders || []).filter((x) => x.bytes > LIMITS.phoneFile && folderOwner(x.name)).map((x) => x.name))].map(async (id) => {
        const w = await getWorkspaceById(id).catch(() => null);
        for (const c of w ? await bigCopies(id, w).catch(() => []) : []) copies.push({ ...c, id, w });
      }),
    );
    if (run !== measuring) return;
    if (copies.length)
      group(
        '📥 Copies of phone files in Linux',
        sum(copies),
        copies.sort((p, q) => q.bytes - p.bytes).map((c) => row({ key: `copy:${c.side}:${c.id}:${c.path}`, label: c.half ? 'A copy that was cut off' : c.path.split('/').pop(), note: `${folderOwner(c.id)}${c.half ? ' · never finished' : c.side === 'phone' ? ' · Claude Code, Codex and Antigravity cannot open this one' : ''}${c.original ? ` · ${ORIGINAL_SAYS[c.original]}` : ''}`, bytes: c.bytes, native: true, again: !c.original, say: c.original ? ORIGINAL_SAYS[c.original] : '', run: () => dropCopy(c.id, c.w, c, { knowing: c.original }) })),
        { open: true, note: 'Made for a chat from its phone folder. Only the copy goes; the phone folder is not touched.' },
      );

    // ---- caches: made again when needed
    const cache = (a.cache || []).filter((x) => x.bytes > 0).sort((p, q) => q.bytes - p.bytes);
    group(
      '🧹 Caches and temporary files',
      sum(cache),
      cache.map((x) => row({ key: `cache:${x.name}`, label: x.name, bytes: x.bytes, native: true, again: true, run: () => removeHere('cache', x.name) })),
      { note: 'Made again when they are needed (a model may take longer to load the first time after).' },
    );
    // ---- the rest: shown, not offered (the app needs it)
    const other = [...(a.other || []), { name: 'Web database (chats, pictures, settings – below)', bytes: native.webview || 0 }, { name: 'Compiled code cache', bytes: native.codeCache || 0 }].filter((x) => x.bytes > 0).sort((p, q) => q.bytes - p.bytes);
    group('⚙ The app’s own data', sum(other), other.map((x) => row({ key: `other:${x.name}`, label: x.name === 'no_backup' ? 'Second copy of your chats and settings, and a reserve of 64 MB' : x.name, note: x.name === 'no_backup' ? copySays(fmtBytes) : '', bytes: x.bytes })), { note: 'Kept – the app needs it. The chats and pictures in the web database are listed below, and can go.' });
  } else {
    $('#stg-total').textContent = native?.error ? `Could not measure the app’s folders (${native.error}) – the chats and pictures are below.` : 'The models, Linux and caches are measured in the Android app. The chats and pictures:';
  }

  // ---- the database: chats, their files, art, pictures
  // decision 709: said before they go, as the chat's own menu says it
  const works = (n, all, one) => `${n} other chat${n === 1 ? ` ${one}` : `s ${all}`}`;
  // counted when asked: only the chats that are not ticked themselves
  const filesSay = (id, list) => {
    if (!chatsIn(id, id).length || list.some((x) => x.key === `files:${id}`)) return ''; // the ticked files have their own line
    const n = staying(id, list).length;
    return n ? `Its files stay: ${works(n, 'work', 'works')} in them.` : 'Its files go too: the other chats that work in them are ticked as well.';
  };
  const chatRow = ({ c, bytes }) => {
    const shared = chatsIn(c.id, c.id).length > 0;
    const own = !shared && wss.some((w) => w.id === c.id && w.n); // from before it worked elsewhere
    const files = wsKey(c.id) !== c.id ? `${own ? ', its own files' : ''} – the files it works in stay` : shared ? ' – its files stay while other chats work in them' : ', its files and their history';
    return row({
      key: `chat:${c.id}`,
      label: shownTitle(c, 'Untitled chat'),
      note: `the chat and its own memories and lorebook${files}`,
      bytes,
      say: (list) => [filesSay(c.id, list), c.locked ? 'Its pictures in the Image Studio’s history go too.' : ''].filter(Boolean).join(' '),
      move: chatShut(c) ? null : { kind: 'chat', c },
      run: () => deleteChat(c, { reload: false }),
    });
  };
  group(
    (n) => `💬 Chats (${n})`,
    sum(chats),
    chats.map(chatRow),
  );
  const byId = new Map((state.convs || []).map((c) => [c.id, c]));
  // decision 546: a deleted chat's files that other chats still work in are named after them
  const files = wss.map((w) => ({ id: w.id, c: byId.get(w.id) || (chatsIn(w.id).length || namedWs(w.id) ? { title: wsLabel(w.id) } : null), count: w.n || 0, bytes: w.size || 0 })).filter((x) => x.count).sort((p, q) => q.bytes - p.bytes);
  group(
    (n) => `📁 Chat files (${n} chat${n === 1 ? '' : 's'})`,
    sum(files),
    files.map((x) => {
      const others = chatsIn(x.id, byId.has(x.id) ? x.id : '').length;
      return row({
        key: `files:${x.id}`,
        label: `${x.c ? shownTitle(x.c, 'Untitled chat') : 'a deleted chat'} – ${x.count} file${x.count === 1 ? '' : 's'}`,
        note: others ? `${works(others, 'work', 'works')} in them` : 'the chat itself stays',
        bytes: x.bytes,
        say: (list) => {
          const n = staying(x.id, list).length;
          return n ? `${works(n, 'work in these files, and lose them', 'works in these files, and loses them')}.` : '';
        },
        move: chatShut(x.c) ? null : { kind: 'files', id: x.id, title: x.c?.title || 'a deleted chat' },
        run: () => deleteWorkspace(x.id),
      });
    }),
  );
  const personas = state.settings.personas || [];
  const artRows = Object.entries(arts)
    .filter(([, url]) => url)
    .map(([id, url]) => {
      const bytes = Math.round(url.length * 0.75);
      // a picture in a character's texts (decision 430): the first character whose texts show it
      if (isCardPicKey(id)) return { id, bytes, textPic: true, p: personas.find((p) => JSON.stringify([p.card, p.description]).includes('card-pic:' + id.slice(8))) };
      // a cast member's picture (decision 527): whose, and in which card's cast
      if (isCastPicKey(id)) {
        const p = personas.find((x) => (x.look?.cast || []).some((r) => r.pics?.includes(id)));
        return { id, bytes, cast: p ? p.look.cast.find((r) => r.pics.includes(id)) : null, p };
      }
      // an expression portrait (decision 414) belongs to its character
      const pt = portraitOf(id);
      return { id, bytes, mood: pt?.mood, p: personas.find((p) => p.id === (pt ? pt.personaId : id)) };
    })
    .sort((p, q) => q.bytes - p.bytes);
  group(
    (n) => `🖼 Character art (${n})`,
    sum(artRows),
    artRows.map((x) =>
      row({
        key: `art:${x.id}`,
        label: x.cast ? `${x.cast.name} – a picture (${x.p.name}'s cast)` : x.textPic ? (x.p ? `${x.p.name} – a picture in its texts` : 'a picture no character’s texts show now') : x.p ? `${x.p.name} – ${x.mood ? `${x.mood} portrait` : 'full-size art'}` : 'a picture no character uses now',
        note: x.cast ? 'it goes from their pictures' : x.textPic && x.p ? 'its place in the text shows a note' : x.p && !x.mood ? 'the small avatar stays' : '',
        bytes: x.bytes,
        move: { kind: 'art', id: x.id, label: x.p?.name || 'picture' },
        run: async () => {
          await art.remove(x.id);
          if (x.cast) {
            x.cast.pics = x.cast.pics.filter((k) => k !== x.id);
            if (!x.cast.pics.length) delete x.cast.pics;
            return saveSettings(state.settings);
          }
          if (x.textPic) return; // the texts keep its address, which shows a note now
          if (x.p && x.mood) {
            if (x.p.look?.portraits) x.p.look.portraits = x.p.look.portraits.filter((m) => m !== x.mood);
            saveSettings(state.settings);
          } else if (x.p) {
            delete x.p.hasArt;
            saveSettings(state.settings);
          }
        },
      }),
    ),
  );
  const picBytes = pics.reduce((n, r) => n + (r.bytes || 0) + 8192, 0);
  group(
    (n) => `🕘 Picture history (${n ? pics.length : 0})`,
    picBytes,
    pics.length
      ? [
          row({
            key: 'pics:all',
            label: `All ${pics.length} picture${pics.length === 1 ? '' : 's'} in the history`,
            note: 'pictures in chats stay',
            bytes: picBytes,
            move: { kind: 'pics', pics },
            run: async () => {
              await pictures.remove(pics.map((r) => r.id));
              hooks.paintPictureCount?.();
            },
            buttons: [btn('Open', () => hooks.openPictureHistory?.())],
          }),
        ]
      : [],
  );
  const said = await voiceLines.list(); // decision 664
  if (run !== measuring) return;
  group(
    (n) => `🔊 Voice Studio (${n} line${n === 1 ? '' : 's'})`,
    said.reduce((n, l) => n + (l.bytes || 0), 0),
    said.map((l) => row({ key: `voiceline:${l.id}`, label: plainScript(l.text).slice(0, 80), note: `said by ${l.label}`, bytes: l.bytes || 0, run: () => voiceLines.remove(l.id) })),
  );
  group('⚙ Settings, personas, memories, lorebooks', approxSize(state.settings), [row({ key: 'settings', label: `${(state.settings.memories || []).length} memories, ${personas.length} personas, lorebooks and the rest`, bytes: approxSize(state.settings) })]);
  if (roomFirst) roomLists();
  $('#stg-groups').hidden = false;
}
hooks.openStoragePage = openStoragePage;

/** The other chats that work in a chat's files and are not in the list themselves. */
const staying = (id, list) => chatsIn(id, id).filter((c) => !list.some((x) => x.key === `chat:${c.id}`));
/** The ticked rows, a chat that works in another's files before that one: its files go once nobody is left in them, in whatever order they were ticked. */
const inOrder = (list) => {
  const depth = (x) => {
    const seen = new Set();
    for (let id = x.key.startsWith('chat:') && x.key.slice(5); id && !seen.has(id); id = wsKey(id)) seen.add(id);
    return Math.max(1, seen.size);
  };
  return list.map((x) => [x, depth(x)]).sort((a, b) => b[1] - a[1]).map(([x]) => x);
};
/** What a question about the ticked rows says besides their names. */
const saidOf = (list) => {
  const l = list.map((x) => ({ label: x.label, say: typeof x.say === 'function' ? x.say(list) : x.say })).filter((x) => x.say);
  return l.length ? `\n\n${l.slice(0, 8).map((x) => `${x.label}: ${x.say}`).join('\n')}${l.length > 8 ? '\n…' : ''}` : '';
};
/** A chat took its files with it – unless other chats work in them. */
const dropFilesOf = (key) => key.startsWith('chat:') && !chatsIn(key.slice(5), key.slice(5)).length && dropRow(`files:${key.slice(5)}`);
$('#stg-delete').onclick = async () => {
  const list = [...picked.values()];
  if (!list.length) return;
  const bytes = list.reduce((s, x) => s + (x.bytes || 0), 0);
  const names = list.slice(0, 8).map((x) => `• ${x.label}`).join('\n') + (list.length > 8 ? `\n…and ${list.length - 8} more` : '');
  if (!confirm(`Delete these (${fmtBytes(bytes)})? This cannot be undone.\n\n${names}${saidOf(list)}`)) return;
  const b = $('#stg-delete');
  b.disabled = true;
  let failed = 0;
  let why = ''; // the last reason, said at the end too: that toast replaced it
  let freed = 0;
  let later = 0;
  try {
    for (const [i, x] of inOrder(list).entries()) {
      $('#stg-sel').textContent = `Deleting ${i + 1} of ${list.length}…`;
      try {
        const native = rows.get(x.key)?.native;
        await x.run();
        freed += x.bytes || 0;
        if (!native) later += x.bytes || 0;
        dropRow(x.key);
        dropFilesOf(x.key);
      } catch (e) {
        failed++;
        toast((why = `${x.label}: ${e?.message || e}`), 4000);
      }
    }
    await loadConvs().catch(() => {}); // the chat list without the chats that went
  } finally {
    b.disabled = false;
  }
  // the page is not measured again (that takes a while with big models and Linux): what went comes off it
  paintTotal();
  picked = new Map([...picked].filter(([k]) => rows.has(k)));
  paintBar();
  roomGiven(later);
  toast(failed ? `Deleted ${list.length - failed} of ${list.length} – ${why}` : `Deleted – about ${fmtBytes(freed)} freed`, failed ? 7000 : 3500);
};
$('#stg-refresh').onclick = () => openStoragePage({ same: true });
$('#stg-view').onclick = () => {
  if (!roomFirst) roomFirst = 'next';
  openStoragePage();
};

$('#stg-move').onclick = async () => {
  const list = [...picked.values()];
  const can = list.filter((x) => x.move);
  const cannot = list.filter((x) => !x.move);
  if (!can.length) return;
  const bytes = can.reduce((s, x) => s + (x.bytes || 0), 0);
  const names = can.slice(0, 8).map((x) => `• ${x.label}`).join('\n') + (can.length > 8 ? `\n…and ${can.length - 8} more` : '');
  const not = cannot.length ? `\n\nNot moved – caches and half downloads can only be deleted (they stay ticked): ${cannot.map((x) => x.label).join(', ')}` : '';
  // what the file of a chat does not hold (decision 516), said before the chat is deleted here (decision 709)
  const chat = can.some((x) => x.move.kind === 'chat') ? '\n\nA chat can be imported again from its file, but without its scheduled tasks, its pin, its folder in the list and the files copied beside it.' : '';
  if (!confirm(`Move these (${fmtBytes(bytes)}) to a folder you pick – on an SD card, say? Each is copied into a “${OUT}” folder there, checked, then deleted here.\n\n${names}${saidOf(can)}${chat}${not}`)) return;
  let folder;
  try {
    folder = await pickFolder();
  } catch (e) {
    return toast(`No folder: ${e?.message || e}`, 4000);
  }
  if (!folder) return; // cancelled
  const b = $('#stg-move');
  b.disabled = $('#stg-delete').disabled = true;
  let failed = 0;
  let moved = 0;
  let later = 0;
  let at = '';
  const h = await Store?.addListener?.('copyOutProgress', (e) => {
    if (e?.total) $('#stg-sel').textContent = `${at} ${Math.min(100, Math.floor((100 * e.done) / e.total))}%`;
  }).catch?.(() => null);
  try {
    for (const [i, x] of inOrder(can).entries()) {
      at = `Moving ${i + 1} of ${can.length}…`;
      $('#stg-sel').textContent = at;
      try {
        const at0 = x.move.c?.updatedAt;
        if (moveBusy(x.move)) throw new Error('a reply is being written');
        await copyOut(x.move, folder);
        // (a big one takes a while: a scheduled task, or an answer from a notification, can begin in it)
        if (moveBusy(x.move) || x.move.c?.updatedAt !== at0) throw new Error('it changed while it was copied');
        const native = rows.get(x.key)?.native;
        await x.run(true);
        moved += x.bytes || 0;
        if (!native) later += x.bytes || 0;
        dropRow(x.key);
        dropFilesOf(x.key);
      } catch (e) {
        failed++;
        toast(`${x.label}: ${e?.message || e} – kept here`, 5000);
      }
    }
    await loadConvs().catch(() => {});
  } finally {
    h?.remove?.();
    b.disabled = $('#stg-delete').disabled = false;
  }
  paintTotal();
  picked = new Map([...picked].filter(([k]) => rows.has(k)));
  paintBar();
  roomGiven(later);
  toast(failed ? `Moved ${can.length - failed} of ${can.length} to “${folder.name}”` : `Moved to “${folder.name}/${OUT}” – about ${fmtBytes(moved)} freed`, 4000);
};
