// Chats in and out, several at once (decision 614): Export chats… with their files as a .zip, that zip back in, and the
// chats of a ChatGPT or Claude data export. One sheet picks chats for all three (#many-sheet).
import { conversations, splitSecrets, workspaces } from '../store.js';
import { SOURCE_NAME, conversationFiles, eachConversation, exportedFile, toChat } from '../chatimport.js';
import { changedCharacters, parseChatExport } from '../chatexport.js';
import { filesFromZip, keepOut, readChatsZip, secretValues, writeChatsZip } from '../chatzip.js';
import { getWorkspaceById, workspaceSummaries } from '../sandbox.js';
import { canPickToCache, pickFileToCache } from '../phonefolder.js';
import { fmtBytes } from '../files.js';
import { openZip } from '../zipread.js';
import { wsKey } from '../shellfs.js';
import { $, convIsRp, defaultChatPersona, el, hooks, state, toast, uid } from './core.js';
import { chatFile, importChronicleChat, loadConvs, newFolder, openDrawer, openSheet, renderConvList, selectConv } from './chatlist.js';
import { chooseOne } from './choose.js';
import { chatShut } from './lock-ui.js';
import { freeSpace, shareStream } from './extras.js';

const chats = (n) => `${n} chat${n === 1 ? '' : 's'}`;
const files = (n) => `${n} file${n === 1 ? '' : 's'}`;
const DRAWN = 300; // rows on the sheet; the others are found with the search

// ---------- the sheet: pick some of many ----------
let pick = null; // { items, on: Set of keys, done, changed }
/**
 * Pick chats from a list. items: [{ key, title, sub, on? }]; go(n): the button's text; option: { text, hint, on } or null;
 * changed(keys, option): called when either changes (and once at the start). → { keys, option } or null when closed.
 */
function pickMany({ title, hint, items, go, option = null, changed = null }) {
  pick?.done(null);
  $('#many-title').textContent = title;
  $('#many-hint').textContent = hint;
  $('#many-q').value = '';
  $('#many-q').hidden = items.length < 8;
  $('#many-all').hidden = items.length < 2;
  $('#many-opt-row').hidden = !option;
  $('#many-opt').checked = !!option?.on;
  $('#many-opt-text').textContent = option?.text || '';
  $('#many-opt-hint').textContent = option?.hint || '';
  $('#many-more').hidden = true;
  return new Promise((resolve) => {
    pick = {
      items,
      go,
      changed,
      on: new Set(items.filter((x) => x.on).map((x) => x.key)),
      done: (v) => {
        pick = null;
        openSheet('#many-sheet', false);
        resolve(v);
      },
    };
    paintMany();
    tellMany();
    openSheet('#many-sheet', true);
  });
}
const matching = () => {
  const q = $('#many-q').value.trim().toLowerCase();
  return pick.items.filter((x) => !q || `${x.title}\n${x.sub}`.toLowerCase().includes(q));
};
function paintMany() {
  const list = $('#many-list');
  const show = matching();
  list.replaceChildren(
    ...show.slice(0, DRAWN).map((x) => {
      const row = el('label', 'many-row');
      const box = el('input');
      box.type = 'checkbox';
      box.checked = pick.on.has(x.key);
      box.onchange = () => {
        if (box.checked) pick.on.add(x.key);
        else pick.on.delete(x.key);
        tellMany();
      };
      const t = el('span', 'many-txt');
      t.append(el('b', null, x.title), el('small', 'dim', x.sub));
      row.append(box, t);
      return row;
    }),
  );
  if (!show.length) list.append(el('p', 'hint', 'Nothing found.'));
  if (show.length > DRAWN) list.append(el('p', 'hint', `${show.length - DRAWN} more are not listed – search to see them. The button above ticks them too.`));
}
function tellMany() {
  const n = pick.on.size;
  const show = matching();
  $('#many-all').textContent = show.length && show.every((x) => pick.on.has(x.key)) ? 'Select none' : show.length < pick.items.length ? `Select these ${show.length}` : show.length > DRAWN ? `Select all ${show.length}` : 'Select all'; // decision 749: it says how many when some are not listed
  $('#many-go').textContent = pick.go(n);
  $('#many-go').disabled = !n;
  pick.changed?.(pick.on, $('#many-opt').checked);
}
$('#many-q').addEventListener('input', () => pick && (paintMany(), tellMany()));
$('#many-all').onclick = () => {
  if (!pick) return;
  const show = matching();
  const all = show.every((x) => pick.on.has(x.key));
  for (const x of show) all ? pick.on.delete(x.key) : pick.on.add(x.key);
  paintMany();
  tellMany();
};
$('#many-opt').addEventListener('change', () => pick && tellMany());
$('#many-go').onclick = () => pick?.on.size && pick.done({ keys: [...pick.on], option: $('#many-opt').checked });
$('#many-sheet').addEventListener('sheet-close', () => pick?.done(null));
/** A locked chat of the list was shut again: the list goes with its name. */
hooks.pickLocked = () => pick?.items.some((x) => chatShut((state.convs || []).find((c) => c.id === x.key))) && pick.done(null);

// ---------- out ----------
/** What of a workspace goes into the zip, and what stays out with the reason. Its bytes are read for that, one at a time. */
async function lookThrough(key, secrets) {
  const w = await getWorkspaceById(key);
  const r = { go: [], left: [], bytes: 0 };
  for (const [path, f] of Object.entries(w?.files || {})) {
    const why = keepOut(path, f.data, secrets);
    if (why) r.left.push({ path, why });
    else {
      r.go.push({ path, size: f.data?.byteLength || 0 });
      r.bytes += f.data?.byteLength || 0;
    }
  }
  return r;
}
/** Export chats… – from a chat's Export chat… (that chat ticked) and Settings › Data. */
export async function exportChats(only = null) {
  const sums = new Map((await workspaceSummaries().catch(() => [])).map((x) => [x.id, x]));
  const all = (state.convs || []).filter((c) => !c.temp);
  const list = all.filter((c) => !chatShut(c)); // a locked one goes out only after it was opened (decision 610)
  const shut = all.length - list.length;
  if (!list.length) return toast(shut ? 'Only locked chats here – open one first to export it' : 'No chats yet');
  const byId = new Map(list.map((c) => [c.id, c]));
  const secrets = secretValues(splitSecrets(state.settings).secrets);
  const seen = new Map(); // workspace → what goes in; kept while the sheet is open
  let turn = 0;
  let need = 0;
  const items = list
    .map((c) => {
      const s = sums.get(wsKey(c.id));
      return { key: c.id, title: c.title || 'New chat', sub: [convIsRp(c) ? 'Roleplay' : '', new Date(c.updatedAt).toLocaleDateString(), s ? `${files(s.n)}, ${fmtBytes(s.size)}` : ''].filter(Boolean).join(' · '), on: c.id === only?.id };
    })
    .sort((a, b) => b.on - a.on);
  const got = await pickMany({
    title: 'Export chats',
    hint: 'One .zip with these chats, their characters and lorebooks. Import chats… on another phone brings them back. API keys are never in it.' + (shut ? ' A locked chat is listed once you have opened it.' : ''),
    items,
    go: (n) => (n ? `⤴ Export ${chats(n)}` : 'Pick a chat'),
    option: { text: 'With their files', hint: 'The files in each chat’s folder. The list shows what goes in; files that hold keys stay out.', on: false },
    changed: async (on, withFiles) => {
      const mine = ++turn;
      const box = $('#many-more');
      need = 0;
      const keys = [...new Set([...on].map((id) => wsKey(id)))].filter((k) => sums.has(k));
      box.hidden = !withFiles || !on.size;
      if (box.hidden) return;
      const summary = $('#many-more-title');
      const body = $('#many-more-list');
      if (!keys.length) {
        summary.textContent = 'These chats have no files';
        body.replaceChildren();
        return;
      }
      $('#many-go').disabled = true; // what goes in is listed before anything goes out
      for (const [i, k] of keys.entries()) {
        if (seen.has(k)) continue;
        summary.textContent = `Looking through the files… ${i + 1} of ${keys.length}`;
        const r = await lookThrough(k, secrets).catch((e) => ({ go: [], left: [{ path: 'all files of a chat', why: `they could not be read (${e.message})` }], bytes: 0 }));
        if (mine !== turn || !pick) return;
        seen.set(k, r);
      }
      const go = keys.flatMap((k) => seen.get(k).go);
      const left = keys.flatMap((k) => seen.get(k).left);
      need = keys.reduce((n, k) => n + seen.get(k).bytes, 0);
      summary.textContent = `${files(go.length)}, ${fmtBytes(need)} go in${left.length ? ` · ${left.length} stay out` : ''}`;
      body.replaceChildren(...left.map((x) => el('div', 'many-left', `⚠ ${x.path} – stays out: ${x.why}`)), ...go.slice(0, 500).map((x) => el('div', null, `${x.path} · ${fmtBytes(x.size)}`)));
      if (go.length > 500) body.append(el('div', 'dim', `… and ${go.length - 500} more`));
      $('#many-go').disabled = false;
    },
  });
  turn++;
  if (!got) return;
  const day = new Date().toLocaleDateString('sv');
  try {
    const picked = got.keys.map((id) => byId.get(id)).filter(Boolean);
    const r = await shareStream(
      `chronicle-chats-${day}.zip`,
      (write) =>
        writeChatsZip(
          picked.map((c) => ({ title: c.title, space: wsKey(c.id), file: () => chatFile(c) })),
          // (a chat whose files could not be read was named on the sheet: the rest still goes out)
          { files: got.option ? async (key) => (seen.get(key)?.go.length ? (await getWorkspaceById(key)).files : null) : null, secrets, onProgress: (t) => toast('⏳ ' + t, 4000) },
          write,
        ),
      { need: got.option ? need : 0 },
    );
    toast(`Exported ${chats(r.chats)}${got.option ? ` with ${files(r.files)}` : ''}${r.left.length ? ` – ${r.left.length} stayed out` : ''}`, 4000);
  } catch (e) {
    if (!/cancel/i.test(e?.message || '')) toast('Export failed: ' + e.message, 6000);
  }
}
$('#cm-export-many').onclick = () => {
  const c = hooks.menuChat?.();
  openSheet('#chat-menu', false);
  exportChats(c);
};
$('#chats-export').onclick = () => exportChats();

// ---------- in ----------
/** A changed character of the file that is here too: asked once for each. choices: what was said, by the character's id. */
export async function askChanged(data, choices) {
  for (const c of changedCharacters(data, state.settings.personas)) {
    if (choices[c.id]) continue;
    choices[c.id] =
      (await chooseOne(
        `“${c.name}” is different in the file`,
        [
          { label: 'Keep both', value: 'both', sub: 'The imported chat uses its own copy' },
          { label: 'Use the one here', value: 'mine', sub: 'The imported chat goes on with your character' },
          { label: 'Replace the one here', value: 'file', danger: true, sub: 'All its chats use the file’s. The old text stays under its History' },
        ],
        'This character is on this phone too, and one of the two was changed.',
      )) || 'both';
  }
  return choices;
}
async function room(bytes) {
  const free = await freeSpace();
  if (free && free < bytes + 200 * 1024 * 1024) throw new Error(`not enough room on the phone: it needs about ${fmtBytes(bytes)}, and ${fmtBytes(free)} is free`);
}
/** After an import: the new chats in the list, the newest one open. */
async function landed(conv, say) {
  await loadConvs();
  document.querySelectorAll('.sheet.open').forEach((x) => openSheet('#' + x.id, false));
  openDrawer(false);
  if (conv) selectConv(conv.id);
  toast(say, 7000);
}

async function importChatsZip(z) {
  const { chats: list, meta } = await readChatsZip(z);
  const dirs = new Map(list.filter((c) => c.dir).map((c) => [c.dir, c]));
  const count = [...dirs.values()].reduce((n, c) => n + c.count, 0);
  const bytes = [...dirs.values()].reduce((n, c) => n + c.bytes, 0);
  let picked = list;
  let withFiles = false;
  if (list.length > 1 || count) {
    const got = await pickMany({
      title: 'Import chats',
      hint: 'Chats in this file. Nothing here is written over: each comes in as a new chat.',
      items: list.map((c, i) => ({ key: i, title: c.title || 'Chat', sub: c.count ? `${files(c.count)}, ${fmtBytes(c.bytes)}` : 'no files', on: true })),
      go: (n) => (n ? `⤵ Import ${chats(n)}` : 'Pick a chat'),
      option: count ? { text: `With their files (${count}, ${fmtBytes(bytes)})`, hint: 'They go into each chat’s own folder. Nothing in them is run.', on: true } : null,
    });
    if (!got) return;
    picked = got.keys.map((k) => list[k]);
    withFiles = !!count && got.option;
  }
  if (withFiles) await room(bytes);
  const choices = {};
  const owner = new Map(); // a folder of the zip → the chat that has it now (chats that shared one still do)
  const damaged = [];
  let last = null;
  let n = 0;
  for (const c of picked) {
    toast(`⏳ Importing… ${n + 1} of ${picked.length}`, 4000);
    try {
      const text = new TextDecoder().decode(await z.get(c.file));
      await askChanged(parseChatExport(text), choices);
      const { conv } = await importChronicleChat(text, { choices });
      last = conv;
      n++;
      if (!withFiles || !c.dir) continue;
      if (owner.has(c.dir)) {
        conv.workspace = owner.get(c.dir);
        await conversations.put(conv, 'new');
      } else {
        const got = await filesFromZip(z, c.dir, meta[c.dir] || {}, damaged);
        await workspaces.put({ id: conv.id, files: got });
        owner.set(c.dir, conv.id);
      }
    } catch (e) {
      damaged.push(`${c.title || c.file}: ${e.message}`);
    }
  }
  await landed(last, `Imported ${chats(n)}${damaged.length ? ` – ${damaged.length} problem${damaged.length === 1 ? '' : 's'}: ${damaged[0]}` : ''}`);
}

/** The chats of a ChatGPT or Claude export. sources: [() => its bytes in pieces]; z: the opened zip, for its other files. */
async function importFromApp(sources, z = null) {
  const list = [];
  let bad = 0;
  let from = '';
  let read = 0;
  for (const s of sources)
    for await (const c of eachConversation(s(), () => bad++)) {
      from ||= SOURCE_NAME[c.source];
      if (++read % 100 === 0) toast(`⏳ Reading the export… ${chats(read)}`, 4000);
      if (!c.messages.length) continue;
      list.push({ n: read, id: c.id, title: c.title, at: c.updatedAt || c.createdAt, count: c.messages.length });
    }
  if (!list.length) throw new Error('no conversations in it');
  const have = new Set((state.convs || []).map((c) => c.importedFrom?.id).filter(Boolean));
  list.sort((a, b) => b.at - a.at);
  const got = await pickMany({
    title: `Import from ${from}`,
    hint: `Pick the ones you want: every chat here takes a little room and start-up time. What you both wrote comes over, with its date; what ${from} did with tools does not, and nothing in the file is run.${bad ? ` ${bad} could not be read.` : ''}`,
    items: list.map((c) => ({ key: c.n, title: c.title, sub: [c.at ? new Date(c.at).toLocaleDateString() : '', `${c.count} message${c.count === 1 ? '' : 's'}`, have.has(c.id) ? 'imported before' : ''].filter(Boolean).join(' · ') })),
    go: (n) => (n ? `⤵ Import ${chats(n)}` : 'Pick a chat'),
    option: { text: `Put them in a folder “${from}”`, hint: 'So they do not mix with your own chats in the list.', on: true },
  });
  if (!got) return;
  const wanted = new Set(got.keys);
  const folderId = got.option ? ((state.settings.folders || []).find((f) => f.name === from && (f.mode || 'chat') === 'chat') || (await newFolder(from, 'chat'))).id : undefined;
  let n = 0;
  let k = 0;
  let missing = 0;
  let last = null;
  let stopped = '';
  const one = async (c) => {
    if (!wanted.has(++k)) return;
    const id = uid();
    const kept = Object.create(null);
    const conv = await toChat(c, {
      id,
      personaId: defaultChatPersona().id,
      folderId,
      put: async (f) => {
        const name = z ? exportedFile(z.names, f.id) : '';
        if (!name || z.size(name) > 32 * 1024 * 1024) {
          if (!f.text) missing++;
          return '';
        }
        const ext = /\.\w{1,5}$/.exec(name)?.[0] || '';
        const base = (/\.\w{1,5}$/.test(f.name) ? f.name : f.name + ext).replace(/[\\/\p{Cc}]/gu, '_').slice(-100);
        let path = `imported/${base}`;
        for (let i = 2; kept[path]; i++) path = `imported/${i}-${base}`;
        const data = await z.get(name).catch(() => null);
        if (!data) return '';
        kept[path] = { data, mtime: c.createdAt || Date.now() };
        return path;
      },
    });
    await conversations.put(conv, 'new');
    if (!last || conv.updatedAt > last.updatedAt) last = conv;
    n++;
    if (Object.keys(kept).length) await workspaces.put({ id, files: kept });
    if (n % 10 === 0) toast(`⏳ Importing… ${n} of ${wanted.size}`, 4000);
  };
  try {
    for (const s of sources) for await (const c of eachConversation(s())) await one(c);
  } catch (e) {
    if (!n) throw e;
    stopped = e.message; // the ones that came over are shown; the list said there were none (decision 650)
  }
  await landed(last, `Imported ${chats(n)} from ${from}${folderId ? ` into the folder “${from}”` : ''}${missing ? ` – ${files(missing)} named in them are not in the export` : ''}${stopped ? `. It stopped before the other ${wanted.size - n}: ${stopped}` : ''}`);
}

async function* pieces(blob) {
  for (let o = 0; o < blob.size; o += 1 << 20) yield new Uint8Array(await blob.slice(o, Math.min(o + (1 << 20), blob.size)).arrayBuffer());
}
/**
 * A picked file that is a zip, or a bare conversations.json: imported here → true. false: some other chat file (the
 * .json and .jsonl ones, chatlist.js).
 */
export async function importMoved(file) {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b) {
    if (!/^\s*\[/.test(new TextDecoder().decode(head).replace(/^\ufeff/, ''))) return false;
    await importFromApp([() => pieces(file)]);
    return true;
  }
  toast('⏳ Reading the file…', 4000);
  const z = await openZip(file);
  const lists = conversationFiles(z.names);
  if (z.has('chats.json')) await importChatsZip(z);
  else if (z.has('backup.json')) throw new Error('that is a whole backup: Settings › Data › Restore… brings it back');
  else if (lists.length) await importFromApp(lists.map((n) => () => z.stream(n)), z);
  else throw new Error('no chats in this zip (Chronicle’s Export chats, or the data export of ChatGPT or Claude)');
  return true;
}
hooks.importMoved = importMoved;

$('#st-import').onclick = async () => {
  hooks.importChatFor?.(null, true); // not a character's: what is picked next is an ordinary import
  const kind = await chooseOne('Import chats', [
    { label: '🗂 A .zip', value: 'zip', sub: 'From Export chats…, or your data export from ChatGPT or Claude' },
    { label: '📄 Chat files', value: 'files', sub: 'Chronicle .json or SillyTavern .jsonl, several at once' },
  ]);
  if (!kind) return;
  if (hooks.restoreRuns?.() || hooks.mergeRuns?.()) return void toast('A restore is running: wait until it is done.', 6000);
  // a big file is copied into the app's storage first and read from there in exact pieces (decision 220)
  if (kind === 'files' || !canPickToCache()) return $('#st-file').click();
  let f = null;
  try {
    f = await pickFileToCache((done, total) => toast(`Reading the file… ${fmtBytes(done)}${total > 0 ? ` of ${fmtBytes(total)}` : ''}`));
    if (f && !(await importMoved(f))) toast(`${f.name || 'That'} is not a .zip – pick “Chat files” for it`, 5000);
  } catch (e) {
    toast(`${f?.name || 'The file'}: ${e.message}`, 7000);
    renderConvList();
  } finally {
    f?.drop?.();
  }
};
