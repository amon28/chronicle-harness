// Settings › Storage (decision 514, owner: "can you create a settings called storage. It basically tell you what sizes
// occupies the app. Like models, sessions, images, etc. Then I can select and delete some. Right now chronicles is
// 40gb."). Everything the app keeps on the phone, measured: the on-device models, Linux and the agents' sessions in
// it, the chats' folders, the caches – from the app's own folders (ModelStore.usage) – and the chats, their files,
// character art and pictures from its database. What can go has a box; "Delete selected" takes the ticked ones.
import { registerPlugin, Capacitor } from '@capacitor/core';
import { $, el, hooks, state, toast, chatById } from './core.js';
import { chatShut, chatTitle as shownTitle } from './lock-ui.js';
import { art, gitData, pictures, saveSettings, workspaces } from '../store.js';
import { fmtBytes as small } from '../files.js';
import { deleteWorkspace, getWorkspaceById, workspaceSummaries } from '../sandbox.js';
import { canUseShell, uninstallLinux } from '../shell.js';
import { canUsePhoneFolder, openPhoneWriter, pickFolder } from '../phonefolder.js';
import { chatFile, chatsIn, deleteChat, loadConvs, namedWs, wsLabel } from './chatlist.js';
import { approxSize } from './settings.js';
import { portraitOf } from '../rpmoods.js';
import { isCardPicKey } from '../cardpics.js';
import { loraLabel } from '../loras.js';
import { forgetLora, lorasPicked } from './loras-ui.js';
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

const breath = () => new Promise((r) => setTimeout(r, 0));

function paintBar() {
  const n = picked.size;
  const bytes = [...picked.values()].reduce((s, x) => s + (x.bytes || 0), 0);
  $('#stg-bar').hidden = !n;
  $('#stg-sel').textContent = n ? `${n} selected · ${fmtBytes(bytes)}` : '';
  // decision 516: moving out needs a folder Android lets the app write to, and something picked that can be moved
  $('#stg-move').hidden = !canUsePhoneFolder() || ![...picked.values()].some((x) => x.move);
}

/** A row: a box (when it can go), its name, a note, its size, and buttons. */
// within: the row whose size holds this one's too (a session in Claude Code's folder); native: in the app's
// folders (the phone's free space grows by it), not in its web database
// move: how it is copied out to a folder (decision 516) – null for what can only be deleted (caches, half downloads)
function row({ key, label, note = '', bytes = 0, run = null, buttons = [], within = null, native = false, move = null }) {
  const r = el('label', 'storage-row');
  rows.set(key, { el: r, bytes, within, native });
  if (run) {
    const box = el('input');
    box.type = 'checkbox';
    box.checked = picked.has(key);
    box.onchange = () => {
      if (box.checked) picked.set(key, { key, bytes, label, run, move });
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
  list.forEach((x) => d.append(x));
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
  if (x.within) {
    const w = rows.get(x.within);
    if (w) {
      w.bytes = Math.max(0, w.bytes - x.bytes);
      w.el.querySelector('.storage-size').textContent = fmtBytes(w.bytes);
    }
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
      row({ key: `linux:${key}`, label: `${name}’s own folder (${folder})`, note: `its settings, sign-in and what it made${saved.length ? '; its saved chats are listed below' : ''}`, bytes: lx[key] }),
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
const MB = 1 << 20;
async function writeOut(folder, path, bytes) {
  const w = openPhoneWriter(folder, path);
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
async function writeChatFiles(folder, id, dirName) {
  // by its own id: the files that are deleted after this. A read that fails, or a file without its bytes, stops the move
  // (decision 559: both counted as copied)
  await workspaces.get(id);
  for (const [p, f] of Object.entries((await getWorkspaceById(id)).files)) {
    if (!f?.data) throw new Error(`${p} could not be read`);
    await writeOut(folder, `${OUT}/Chat files/${dirName}/${p.split('/').map(safeName).join('/')}`, f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data));
  }
  // its commits (decision 650: they were deleted without a copy): a zip with a .git folder, unzipped beside the files
  const git = (await gitData.get(id))?.git;
  if (git && Object.keys(git).length) {
    const { zipSync } = await import('fflate');
    await writeOut(folder, `${OUT}/Chat files/${dirName}/git-history.zip`, zipSync(Object.fromEntries(Object.entries(git).map(([p, b]) => [`.git/${p}`, b])), { level: 0 }));
  }
}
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

export async function openStoragePage() {
  const run = ++measuring;
  picked = new Map();
  rows = new Map();
  shown = null;
  paintBar();
  $('#stg-groups').innerHTML = '';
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
        note: x.info ? '' : 'not one of the app’s models',
        bytes: x.bytes,
        native: true,
        move: x.info?.kind === 'partial' ? null : { kind: 'native', area: x.area, name: x.name },
        run: async () => {
          if (x.area === 'models' && hooks.storageRemoveModel) {
            if ((await hooks.storageRemoveModel(x.name)) === false) throw new Error(`${x.info?.label || x.name} is in use`);
          } else await Store.removeUsage({ area: x.area, names: [x.name] });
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
          return row({
            key: `lora:${x.name}`,
            label: whole ? loraLabel(x.name) : x.name,
            note: whole ? (used ? 'picked for the next pictures in the Image Studio' : '') : 'a download left part of the way',
            bytes: x.bytes,
            native: true,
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
        row({ key: 'linux:claude', label: 'Claude Code’s own folder (~/.claude)', note: 'its sessions are listed below', bytes: lx.claude || 0 }),
        ...sessions.map((x) =>
          row({
            key: `claude:${x.name}`,
            label: x.label,
            note: x.note || (x.live ? 'its history – a chat that used it starts a new session, given the chat so far' : 'left from a deleted chat'),
            bytes: x.bytes,
            within: 'linux:claude',
            native: true,
            move: { kind: 'native', area: 'claude', name: x.name },
            run: () => Store.removeUsage({ area: 'claude', names: [x.name] }),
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
        const rm = el('button', 'ghost-btn small danger-text', '🗑 Remove Linux entirely…');
        rm.type = 'button';
        rm.onclick = async () => {
          if (!confirm(`Remove Linux and everything in it (${fmtBytes(linuxTotal)}): the installed programs, your files in it, and Claude Code, Antigravity and Codex with their sign-ins and sessions? It can be installed again from Settings › Tools & agent.`)) return;
          try {
            await uninstallLinux();
          } catch (e) {
            return toast(e.message || 'Linux could not be removed', 8000); // it can fail since decision 606
          }
          toast('Linux removed');
          // its group goes, without measuring the rest again
          for (const [k, x] of [...rows]) if (d.contains(x.el)) (rows.delete(k), picked.delete(k));
          d.remove();
          if (shown) {
            shown.total -= linuxTotal;
            if (shown.free) shown.free += linuxTotal;
            paintTotal();
          }
          paintBar();
        };
        d.append(rm);
      }
    }

    // ---- the chats' folders as Linux sees them, left from deleted chats
    const left = (a.chatFolders || []).filter((x) => x.bytes > 0 && !folderOwner(x.name) && !x.name.startsWith('copy-')); // copy-…: a helper's own copy, which goes by itself (decision 618)
    if (left.length)
      group(
        '📂 Chat folders left from deleted chats',
        sum(left),
        left.sort((p, q) => q.bytes - p.bytes).map((x) => row({ key: `chatdir:${x.side}:${x.name}`, label: `${x.side === 'work' ? 'Files' : 'Phone-folder copy'} of a deleted chat (${x.name})`, bytes: x.bytes, native: true, move: { kind: 'native', area: x.side === 'work' ? 'chatWork' : 'chatPhone', name: x.name }, run: () => Store.removeUsage({ area: x.side === 'work' ? 'chatWork' : 'chatPhone', names: [x.name] }) })),
        { open: true },
      );

    // ---- caches: made again when needed
    const cache = (a.cache || []).filter((x) => x.bytes > 0).sort((p, q) => q.bytes - p.bytes);
    group(
      '🧹 Caches and temporary files',
      sum(cache),
      cache.map((x) => row({ key: `cache:${x.name}`, label: x.name, bytes: x.bytes, native: true, run: () => Store.removeUsage({ area: 'cache', names: [x.name] }) })),
      { note: 'Made again when they are needed (a model may take longer to load the first time after).' },
    );
    // ---- the rest: shown, not offered (the app needs it)
    const other = [...(a.other || []), { name: 'Web database (chats, pictures, settings – below)', bytes: native.webview || 0 }, { name: 'Compiled code cache', bytes: native.codeCache || 0 }].filter((x) => x.bytes > 0).sort((p, q) => q.bytes - p.bytes);
    group('⚙ The app’s own data', sum(other), other.map((x) => row({ key: `other:${x.name}`, label: x.name, bytes: x.bytes })), { note: 'Kept – the app needs it. The chats and pictures in the web database are listed below, and can go.' });
  } else {
    $('#stg-total').textContent = native?.error ? `Could not measure the app’s folders (${native.error}) – the chats and pictures are below.` : 'The models, Linux and caches are measured in the Android app. The chats and pictures:';
  }

  // ---- the database: chats, their files, art, pictures
  group(
    (n) => `💬 Chats (${n})`,
    sum(chats),
    chats.map((x) => row({ key: `chat:${x.c.id}`, label: shownTitle(x.c, 'Untitled chat'), note: 'the chat, its files and its own memories', bytes: x.bytes, move: chatShut(x.c) ? null : { kind: 'chat', c: x.c }, run: () => deleteChat(x.c, { reload: false }) })),
  );
  const byId = new Map((state.convs || []).map((c) => [c.id, c]));
  // decision 546: a deleted chat's files that other chats still work in are named after them
  const files = wss.map((w) => ({ id: w.id, c: byId.get(w.id) || (chatsIn(w.id).length || namedWs(w.id) ? { title: wsLabel(w.id) } : null), count: w.n || 0, bytes: w.size || 0 })).filter((x) => x.count).sort((p, q) => q.bytes - p.bytes);
  group(
    (n) => `📁 Chat files (${n} chat${n === 1 ? '' : 's'})`,
    sum(files),
    files.map((x) => row({ key: `files:${x.id}`, label: `${x.c ? shownTitle(x.c, 'Untitled chat') : 'a deleted chat'} – ${x.count} file${x.count === 1 ? '' : 's'}`, note: 'the chat itself stays', bytes: x.bytes, move: chatShut(x.c) ? null : { kind: 'files', id: x.id, title: x.c?.title || 'a deleted chat' }, run: () => deleteWorkspace(x.id) })),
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
  group('⚙ Settings, personas, memories, lorebooks', approxSize(state.settings), [row({ key: 'settings', label: `${(state.settings.memories || []).length} memories, ${personas.length} personas, lorebooks and the rest`, bytes: approxSize(state.settings) })]);
}
hooks.openStoragePage = openStoragePage;

$('#stg-delete').onclick = async () => {
  const list = [...picked.values()];
  if (!list.length) return;
  const bytes = list.reduce((s, x) => s + (x.bytes || 0), 0);
  const names = list.slice(0, 8).map((x) => `• ${x.label}`).join('\n') + (list.length > 8 ? `\n…and ${list.length - 8} more` : '');
  if (!confirm(`Delete these (${fmtBytes(bytes)})? This cannot be undone.\n\n${names}`)) return;
  const b = $('#stg-delete');
  b.disabled = true;
  let failed = 0;
  let why = ''; // the last reason, said at the end too: that toast replaced it
  let freed = 0;
  try {
    for (const [i, x] of list.entries()) {
      $('#stg-sel').textContent = `Deleting ${i + 1} of ${list.length}…`;
      try {
        await x.run();
        freed += x.bytes || 0;
        dropRow(x.key);
        // a chat takes its files with it
        if (x.key.startsWith('chat:')) dropRow(`files:${x.key.slice(5)}`);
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
  toast(failed ? `Deleted ${list.length - failed} of ${list.length} – ${why}` : `Deleted – about ${fmtBytes(freed)} freed`, failed ? 7000 : 3500);
};
$('#stg-refresh').onclick = () => openStoragePage();

$('#stg-move').onclick = async () => {
  const list = [...picked.values()];
  const can = list.filter((x) => x.move);
  const cannot = list.filter((x) => !x.move);
  if (!can.length) return;
  const bytes = can.reduce((s, x) => s + (x.bytes || 0), 0);
  const names = can.slice(0, 8).map((x) => `• ${x.label}`).join('\n') + (can.length > 8 ? `\n…and ${can.length - 8} more` : '');
  const not = cannot.length ? `\n\nNot moved – caches and half downloads can only be deleted (they stay ticked): ${cannot.map((x) => x.label).join(', ')}` : '';
  if (!confirm(`Move these (${fmtBytes(bytes)}) to a folder you pick – on an SD card, say? Each is copied into a “${OUT}” folder there, checked, then deleted here.\n\n${names}${not}`)) return;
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
  let at = '';
  const h = await Store?.addListener?.('copyOutProgress', (e) => {
    if (e?.total) $('#stg-sel').textContent = `${at} ${Math.min(100, Math.floor((100 * e.done) / e.total))}%`;
  }).catch?.(() => null);
  try {
    for (const [i, x] of can.entries()) {
      at = `Moving ${i + 1} of ${can.length}…`;
      $('#stg-sel').textContent = at;
      try {
        await copyOut(x.move, folder);
        await x.run(true);
        moved += x.bytes || 0;
        dropRow(x.key);
        if (x.key.startsWith('chat:')) dropRow(`files:${x.key.slice(5)}`);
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
  toast(failed ? `Moved ${can.length - failed} of ${can.length} to “${folder.name}”` : `Moved to “${folder.name}/${OUT}” – about ${fmtBytes(moved)} freed`, 4000);
};
