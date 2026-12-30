// Settings › Tools & agent › 📚 Skills: list, edit, create, import and export skills; start a chat with the Skill Creator.
import { saveSettings } from '../store.js';
import { builtinFor } from '../personas.js';
import { looksText, bytesToText } from '../sandbox.js';
import { approxTokens } from '../files.js';
import { MAX_FILE, cutNote, newSkill, newerBuiltin, useNewerBuiltin, putSkillFile, removeSkillFile, skillFromFiles, skillLine, skillToMd, skillUse, slugName, SKILL_NAME } from '../skills.js';
import { draftsOf, FIELDS, keepDraft, keepSkills, sigOf } from '../skilldrafts.js';
import { uninstallPack } from '../packs.js';
import { importPluginZip, withoutBridges } from './packs-ui.js';
import { newChat, openSheet } from './chatlist.js';
import { chooseOne } from './choose.js';
import { $, el, state, toast } from './core.js';
import { shareBytes } from './extras.js';
import { setChatPersona } from './render.js';

const list = () => (state.settings.agentSkills ||= []);
const save = () => saveSettings(state.settings);
/** You save something of a skill: one the assistant deleted while you were writing in it is put back (decision 716). */
function stored(k) {
  if (list().includes(k)) return;
  const was = k.name;
  for (let n = 2; list().some((x) => x.name === k.name); n++) k.name = `${was.slice(0, 45).replace(/-+$/, '')}-${n}`;
  list().push(k);
}
/** Does a row (its typed()) hold text you have not saved? */
const unsaved = (t) => !!t && ('description' in t || 'instructions' in t || !!t.file?.changed);

// what is typed goes to the disk within half a second, and at once when the sheet or the app is left (decision 744)
const writing = new Set(); // the keepers of the boxes typed in since
let writeTimer = 0;
function typing(keep) {
  writing.add(keep);
  writeTimer ||= setTimeout(keepTyped, 400); // also while you go on typing
}
function keepTyped() {
  clearTimeout(writeTimer);
  writeTimer = 0;
  for (const keep of writing) keep();
  writing.clear();
}
document.addEventListener('visibilitychange', () => document.hidden && keepTyped());
addEventListener('pagehide', keepTyped);
$('#askills-sheet').addEventListener('sheet-close', keepTyped);

function render() {
  keepTyped();
  const box = $('#askill-list');
  // what you typed and have not saved, and what is open, stays (decision 650: another skill's switch threw it away)
  const rows = [...box.querySelectorAll('.skill-item')];
  kept = new Map(rows.map((d) => [d.skillId, d.typed?.() || {}]));
  box.innerHTML = '';
  const sk = list();
  // … also in one the assistant deleted meanwhile: Save puts it back (review of 716)
  const gone = rows.map((d) => d.skill).filter((k) => unsaved(kept.get(k.id)) && !sk.some((x) => x.id === k.id));
  // what they cost: their lines go along with every request of a chat with tools (decision 615)
  const live = sk.filter((k) => k.enabled !== false);
  const cost = live.reduce((n, k) => n + costOf(k), 0);
  $('#askill-count').textContent = sk.length ? `${sk.length} skill${sk.length === 1 ? '' : 's'}${live.length < sk.length ? `, ${sk.length - live.length} put away` : ''} · about ${cost.toLocaleString()} tokens in every request of a chat with tools · the assistant sees each name and description, and loads the full instructions when a task matches` : 'No skills yet. Make one with the Skill Creator, create one by hand, or import a SKILL.md / .zip.';
  // the skills of one pack or Claude plugin are one group (switched on/off and removed together), each still listed
  const groups = new Map();
  const away = [];
  for (const k of [...sk, ...gone].sort((a, b) => a.name.localeCompare(b.name))) {
    if (gone.includes(k)) box.append(item(k));
    else if (!k.pack && k.enabled === false) away.push(k);
    else if (!k.pack) box.append(item(k));
    else groups.set(k.pack, [...(groups.get(k.pack) || []), k]);
  }
  for (const [id, ks] of [...groups].sort((a, b) => packName(a[0]).localeCompare(packName(b[0])))) box.append(group(id, ks));
  if (away.length) {
    // put away: kept, not offered, out of the way
    const d = el('details', 'skill-group skill-away');
    d.open = awayOpen;
    d.addEventListener('toggle', () => (awayOpen = d.open));
    const sum = el('summary');
    sum.append(el('span', 'skill-group-title', `Put away – ${away.length}`), el('span', 'persona-desc', 'kept, not offered to the assistant'));
    d.append(sum, ...away.map(item));
    box.append(d);
  }
}
let awayOpen = false;
let kept = new Map(); // skill id → { open, description, instructions, base, file } as they were on screen
/** Tokens of its line in the prompt; its instructions cost only in a chat that loads them. */
const costOf = (k) => approxTokens(skillLine(k) + '\n');

const packOf = (id) => (state.settings.packs || []).find((p) => p.id === id);
const packName = (id) => packOf(id)?.name || id;
function group(id, ks) {
  const p = packOf(id);
  const name = packName(id);
  const d = el('details', 'skill-group');
  d.open = true;
  const sum = el('summary');
  const on = el('input');
  on.type = 'checkbox';
  const n = ks.filter((k) => k.enabled !== false).length;
  on.checked = n > 0;
  on.indeterminate = n > 0 && n < ks.length;
  on.setAttribute('aria-label', `Switch all of ${name} on or off`);
  on.onclick = (e) => e.stopPropagation();
  on.onchange = () => {
    for (const k of ks) k.enabled = on.checked;
    save();
    render();
  };
  sum.append(on, el('span', 'skill-group-title', `${name} – ${ks.length} skill${ks.length === 1 ? '' : 's'}`), el('span', 'persona-desc', [p?.kind === 'claude-plugin' ? '🧩 Claude plugin' : '📦 pack', p?.version, p?.author].filter(Boolean).join(' · ')));
  d.append(sum);
  for (const k of ks) d.append(item(k));
  const row = el('div', 'row gap-sm wrap');
  const rm = el('button', 'danger-btn small', `Remove ${name}`);
  rm.onclick = () => {
    if (!confirm(`Remove “${name}” and everything it installed (its skills, snippets, personas and MCP servers)?`)) return;
    const c = withoutBridges(() => uninstallPack(state.settings, id));
    for (const x of d.querySelectorAll('.skill-item')) x.typed = null;
    save();
    render();
    toast(`Removed ${name} (${c} item${c === 1 ? '' : 's'})`);
  };
  row.append(rm);
  d.append(row);
  return d;
}

function item(k) {
  const d = el('details', 'skill-item');
  const sum = el('summary');
  const on = el('input');
  on.type = 'checkbox';
  on.checked = k.enabled !== false;
  on.onclick = (e) => e.stopPropagation();
  on.setAttribute('aria-label', `Offer ${k.name} to the assistant`);
  const offer = (v) => {
    k.enabled = v;
    save();
    render();
  };
  on.onchange = () => offer(on.checked);
  const about = el('span', 'skill-about');
  const lost = Object.keys(draftsOf(k.id)).length ? [el('span', 'persona-desc skill-draft', 'You typed something here that is not saved yet')] : [];
  about.append(el('span', 'slash-cmd', k.name), el('span', 'persona-desc', k.description), el('span', 'persona-desc skill-use', `${!list().includes(k) ? 'deleted while you were writing: Save puts it back' : k.enabled === false ? 'put away' : `~${costOf(k)} tokens each time`} · ${skillUse(k)}`));
  about.append(...lost);
  sum.append(on, about);
  d.append(sum);
  const desc = el('input', 'field');
  desc.value = k.description;
  desc.maxLength = 600;
  const ins = el('textarea', 'field');
  ins.rows = 12;
  ins.value = k.instructions;
  const was = kept.get(k.id) || typedBefore(k);
  const { box: files, typed: typedFile } = fileBox(k, was?.file);
  d.skillId = k.id;
  d.skill = k;
  // what each field held when you began: the assistant can change the skill meanwhile (decision 716)
  const base = { description: k.description, instructions: k.instructions, ...was?.base };
  const fields = { description: desc, instructions: ins };
  const began = {};
  for (const [f, box] of Object.entries(fields)) {
    box.value = base[f];
    began[f] = box.value; // (as the field gives it back: line ends)
    box.value = was?.[f] ?? box.value;
  }
  const mine = () => Object.keys(fields).filter((f) => fields[f].value !== began[f]);
  const keep = () => {
    const now = mine();
    return keepDraft(k.id, FIELDS, now.length && d.typed ? { v: Object.fromEntries(now.map((f) => [f, fields[f].value])), was: Object.fromEntries(now.map((f) => [f, sigOf(base[f])])) } : null);
  };
  /** Saved, or thrown away: the last keys too, that wait to be written down. */
  const forget = () => (writing.delete(keep), keepDraft(k.id, FIELDS, null));
  const away = el('button', 'ghost-btn small skill-undo', 'Throw away what I typed');
  away.onclick = () => {
    for (const f of mine()) fields[f].value = k[f];
    d.typed = () => ({ open: true, ...fileKept() });
    forget();
    render();
  };
  for (const b of Object.values(fields)) b.addEventListener('input', () => ((away.hidden = !mine().length), typing(keep)));
  const fileKept = () => (typedFile() ? { file: typedFile() } : {});
  d.typed = () => ({ open: d.open, ...Object.fromEntries(mine().map((f) => [f, fields[f].value])), base: Object.fromEntries(mine().map((f) => [f, base[f]])), ...fileKept() });
  if (was) d.open = !!was.open;
  away.hidden = !mine().length;
  const row = el('div', 'row gap-sm wrap');
  const sv = el('button', 'primary-btn small', 'Save');
  sv.onclick = () => {
    if (!desc.value.trim() || !ins.value.trim()) return toast('A skill needs a description and instructions');
    // only what you changed: the rest can be newer than what this row shows
    const both = mine().filter((f) => k[f] !== base[f]);
    if (both.length && !confirm(`The ${both.join(' and the ')} of “${k.name}” changed while you were writing. Replace with yours?`)) return;
    Object.assign(k, Object.fromEntries(mine().map((f) => [f, fields[f].value.trim()])), { updatedAt: Date.now() });
    stored(k);
    save();
    forget();
    d.typed = () => (typedFile() ? { open: true, ...fileKept() } : {}); // a file's text is not saved with it
    toast('Saved');
    render();
  };
  const ex = el('button', 'ghost-btn small', '⤴ Export');
  ex.onclick = async () => {
    try {
      if (!Object.keys(k.files || {}).length) return await shareBytes(`${k.name}.SKILL.md`, new TextEncoder().encode(skillToMd(k)));
      const { zipSync } = await import('fflate');
      const enc = (s) => new TextEncoder().encode(s);
      const z = { [`${k.name}/SKILL.md`]: enc(skillToMd(k)) };
      for (const [p, c] of Object.entries(k.files)) z[`${k.name}/${p}`] = enc(c);
      await shareBytes(`${k.name}.zip`, zipSync(z));
    } catch (e) {
      if (!/cancel/i.test(e.message || '')) toast('Could not export: ' + e.message);
    }
  };
  const del = el('button', 'danger-btn small', 'Delete');
  del.onclick = () => {
    // one that came with the app is not brought back by it (decision 709)
    if (!confirm(`Delete the skill “${k.name}”?${k.source === 'builtin' ? ` It came with the app and cannot be got back.${k.enabled === false ? '' : ' “Put away” keeps it without offering it.'}` : ''}`)) return;
    state.settings.agentSkills = list().filter((x) => x !== k);
    d.typed = null;
    keepTyped(); // (what is typed in another skill stays)
    for (const f of Object.keys(draftsOf(k.id))) keepDraft(k.id, f, null);
    save();
    render();
  };
  const put = el('button', 'ghost-btn small skill-put', k.enabled === false ? 'Use again' : 'Put away');
  put.onclick = () => {
    offer(k.enabled === false);
    toast(k.enabled === false ? `Put away “${k.name}”: kept, not offered` : `“${k.name}” is offered again`);
  };
  row.append(sv, away, ex, put, del);
  if (newerBuiltin(k)) {
    // the app does not write over what you changed: it says so, and you choose (decision 638)
    about.append(el('span', 'persona-desc skill-newer', 'Your edited copy – the app has a newer text'));
    const now = el('button', 'ghost-btn small', "Use the app's new text");
    now.onclick = () => {
      if (!confirm(`Replace your edited “${k.name}” with the app's new text? Your changes to it are lost (Export keeps a copy).`)) return;
      useNewerBuiltin(k);
      d.typed = () => ({ open: d.open, ...fileKept() });
      forget();
      save();
      render();
      toast('Updated');
    };
    row.append(now);
  }
  d.append(el('div', 'hint', `Its instructions are about ${approxTokens(k.instructions).toLocaleString()} tokens, only in a chat that loads them.`), el('div', 'label', 'Description'), desc, el('div', 'label', 'Instructions'), ins, files, row);
  return d;
}

/** What you typed in a skill's two fields before the app was closed. A text that changed meanwhile: Save asks (its began is not known). */
function typedBefore(k) {
  const d = draftsOf(k.id)[FIELDS];
  return d && { ...d.v, base: Object.fromEntries(Object.keys(d.v).map((f) => [f, sigOf(k[f]) === d.was[f] ? k[f] : ''])) };
}

/**
 * A skill's extra files (decision 491): each name opens it to read and edit; the name can be changed, the file
 * deleted, and a new one added. Saved on its own – the skill's other fields are left as they are on screen.
 * was: the editor as it was before the list was drawn again. What you typed and did not save is kept, and there again when the
 * file is opened (decision 744). → { box, typed: () => its state, null when none is open }
 */
function fileBox(k, was) {
  const box = el('div', 'skill-files');
  const names = el('div', 'row gap-sm wrap');
  let editor = null;
  const close = () => {
    editor?.remove();
    editor = null;
    show();
  };
  /** What is typed in the open file, to the disk (or nothing any more). → false: only until the app closes */
  const keep = () => {
    if (!editor) return true;
    const n = editor.now();
    return keepDraft(k.id, n.key, n.changed ? { name: n.name, text: n.text, was: sigOf(n.began) } : null);
  };
  /** Closed, or another one is opened: what you typed stays, and it says so. */
  const leave = () => {
    const n = editor?.now();
    const ok = keep();
    writing.delete(keep);
    if (n?.changed) toast(`${n.path || n.name || 'The new file'} is not saved. What you typed is kept${ok ? '' : ' until the app closes'}: open it again to go on.`, 5000);
  };
  const go = (path, key = path) => (editor?.now().changed && editor.now().key === key) || (leave(), open(path, null, key));
  const show = () => {
    names.innerHTML = '';
    const list = Object.keys(k.files || {});
    const typed = draftsOf(k.id);
    const now = editor?.now();
    const tag = (key) => (typed[key] && now?.key !== key ? ' – not saved' : '');
    names.append(el('span', 'hint', list.length ? 'Files:' : 'No extra files.'));
    for (const f of list) {
      const b = el('button', 'ghost-btn small skill-file' + (editor?.dataset.path === f ? ' active' : ''), '📄 ' + f + tag(f));
      b.title = `Open ${f}`;
      b.onclick = () => go(f);
      names.append(b);
    }
    // the assistant deleted the file you were writing in: your text is there, as a new file
    for (const f of Object.keys(typed).filter((x) => x && x !== FIELDS && !list.includes(x) && now?.key !== x)) {
      const b = el('button', 'ghost-btn small skill-file', `📄 ${f} – deleted, your text is kept`);
      b.onclick = () => go('', f);
      names.append(b);
    }
    const add = el('button', 'ghost-btn small skill-file-new', '＋ New file' + tag(''));
    add.onclick = () => go('');
    names.append(add);
  };
  const open = (path, draft = null, key = path) => {
    const old = !draft && draftsOf(k.id)[key];
    if (old) draft = { ...old, began: !path ? '' : sigOf(k.files[path]) === old.was ? k.files[path] : null };
    editor?.remove();
    editor = el('div', 'skill-file-editor');
    editor.dataset.path = path;
    const name = el('input', 'field mono skill-file-name');
    name.value = path;
    name.placeholder = 'File name, e.g. notes.md or scripts/run.py';
    name.setAttribute('aria-label', 'File name');
    const text = el('textarea', 'field mono skill-file-text');
    text.rows = 16;
    text.spellcheck = false;
    let began = path ? k.files[path] : ''; // to see that the assistant changed it meanwhile
    text.value = began;
    let start = text.value;
    text.setAttribute('aria-label', path ? `Contents of ${path}` : 'Contents of the new file');
    const size = el('span', 'hint skill-file-size');
    const count = () => (size.textContent = `${text.value.length.toLocaleString()} characters${text.value.length > MAX_FILE ? ` – only the first ${MAX_FILE.toLocaleString()} are kept` : ''}`);
    text.addEventListener('input', () => (count(), typing(keep)));
    name.addEventListener('input', () => typing(keep));
    count();
    const row = el('div', 'row gap-sm wrap');
    const sv = el('button', 'primary-btn small skill-file-save', path ? 'Save file' : 'Add file');
    sv.onclick = () => {
      const from = editor.dataset.path;
      if (from && k.files?.[from] !== began && !confirm(`${from} changed while you were writing. Replace it with yours?`)) return;
      try {
        const p = putSkillFile(k, { from, path: name.value, content: text.value });
        stored(k);
        save();
        keepDraft(k.id, key, null);
        key = p;
        note?.remove();
        editor.dataset.path = p;
        name.value = p;
        sv.textContent = 'Save file';
        const long = text.value.length > MAX_FILE;
        if (long) text.value = k.files[p]; // what was kept is what you see
        began = k.files[p];
        start = text.value;
        count();
        toast(`${from ? (from === p ? `Saved ${p}` : `Saved as ${p}`) : `Added ${p}`}${long ? ` – cut to its first ${MAX_FILE.toLocaleString()} characters` : ''}`, long ? 5000 : undefined);
        show();
        del.hidden = false;
      } catch (e) {
        toast(e.message, 4000);
      }
    };
    const del = el('button', 'danger-btn small skill-file-del', 'Delete file');
    del.hidden = !path;
    del.onclick = () => {
      const p = editor.dataset.path;
      if (!p || !confirm(`Delete ${p} from the skill “${k.name}”?`)) return;
      removeSkillFile(k, p);
      keepDraft(k.id, key, null);
      writing.delete(keep);
      save();
      toast(`Deleted ${p}`);
      close();
    };
    const cl = el('button', 'ghost-btn small skill-file-close', 'Close');
    cl.onclick = () => (leave(), close());
    row.append(sv, cl, del);
    let note = null;
    if (draft) {
      note = el('div', 'hint skill-file-draft', `What you typed here before; it is not saved.${path && draft.began !== k.files[path] ? ` ${path} changed meanwhile: Save asks before it replaces that.` : ''} `);
      const no = el('button', 'ghost-btn small skill-file-undo', 'Throw it away');
      no.onclick = () => {
        writing.delete(keep);
        keepDraft(k.id, key, null);
        if (path || !key) open(path);
        else close();
      };
      note.append(no);
    }
    editor.append(...(note ? [note] : []), name, text, size, row);
    box.append(editor);
    editor.now = () => ({ key, path: editor.dataset.path, name: name.value, text: text.value, began, changed: text.value !== start || name.value !== editor.dataset.path });
    show();
    if (!draft) return (path ? text : name).focus();
    name.value = draft.name;
    text.value = draft.text;
    began = draft.began;
    count();
  };
  box.append(names);
  // what you typed in it stays (decision 716: another skill's switch, or this one's own Save, threw it away)
  const there = was && k.files?.[was.path] != null;
  if (was && (there || was.changed)) open(there ? was.path : '', was.changed ? was : null, was.key);
  else show();
  return { box, typed: () => editor?.now() || null };
}

export function openSkillsManager() {
  // opened again: closed, except one with text you have not saved
  const rows = [...$('#askill-list').querySelectorAll('.skill-item')];
  for (const d of rows) if (!unsaved(d.typed?.())) d.open = false;
  keepTyped();
  keepSkills(new Set([...list().map((k) => k.id), ...rows.filter((d) => unsaved(d.typed?.())).map((d) => d.skillId)]));
  render();
  openSheet('#askills-sheet', true);
}
$('#open-askills').onclick = openSkillsManager;

$('#askill-make').onclick = () => {
  if (!state.settings.personas.some((p) => p.id === 'skill-creator')) {
    const b = builtinFor('skill-creator');
    if (b) state.settings.personas.push({ ...b, avatar: { ...b.avatar }, builtin: true });
    save();
  }
  openSheet('#askills-sheet', false);
  newChat({ side: 'chat' });
  setChatPersona('skill-creator');
  $('#input').focus();
};

$('#askill-new').onclick = () => {
  const f = $('#askill-form');
  f.hidden = !f.hidden;
  if (!f.hidden) $('#askill-name').focus();
};
$('#askill-create').onclick = () => {
  const name = slugName($('#askill-name').value);
  const description = $('#askill-desc').value.trim();
  const instructions = $('#askill-ins').value.trim();
  if (!SKILL_NAME.test(name)) return toast('Name: lowercase words joined by hyphens, e.g. meeting-notes');
  if (!description || !instructions) return toast('Add a description and instructions');
  if (list().some((k) => k.name === name)) return toast('A skill with that name already exists');
  list().push(newSkill({ name, description, instructions, files: {} }));
  save();
  for (const id of ['askill-name', 'askill-desc', 'askill-ins']) $('#' + id).value = '';
  $('#askill-form').hidden = true;
  render();
  toast(`Created “${name}”`);
};

/** Files → skills: a lone SKILL.md, or a zip holding one or more skill folders. */
async function importFiles(files) {
  let added = 0;
  let handed = 0;
  let left = 0;
  const problems = [];
  const cut = [];
  const binary = []; // a skill's files are kept as text
  for (const f of files) {
    try {
      const entries = {};
      if (/\.zip$/i.test(f.name)) {
        const { unzipSync } = await import('fflate');
        const all = unzipSync(new Uint8Array(await f.arrayBuffer()));
        // a whole Claude plugin: reviewed and installed as one group in the Packs sheet
        if (Object.keys(all).some((p) => /(^|\/)\.claude-plugin\/(plugin|marketplace)\.json$/.test(p))) {
          openSheet('#askills-sheet', false);
          importPluginZip(f);
          handed++;
          continue;
        }
        for (const [p, data] of Object.entries(all)) {
          if (!data.length || /(^|\/)(__MACOSX|\.)/.test(p)) continue;
          if (looksText(data)) entries[p] = bytesToText(data);
          else binary.push(p.split('/').pop());
        }
      } else entries['SKILL.md'] = await f.text();
      const roots = Object.keys(entries).filter((p) => /(^|\/)skill\.md$/i.test(p));
      if (!roots.length) throw new Error('no SKILL.md inside');
      for (const md of roots) {
        const base = md.includes('/') ? md.slice(0, md.lastIndexOf('/') + 1) : '';
        const sub = Object.fromEntries(Object.entries(entries).filter(([p]) => p.startsWith(base)));
        const s = skillFromFiles(sub, f.name.replace(/\.(zip|md|txt)$/i, '').replace(/\.skill$/i, ''), cut);
        const existing = list().find((k) => k.name === s.name);
        if (existing) {
          // yours is not replaced without asking (decision 650)
          const how = await chooseOne(
            `You have a skill “${s.name}” already`,
            [
              { label: 'Keep both', sub: 'The new one gets another name', value: 'both' },
              { label: 'Replace mine', sub: 'Your text and its files are lost', value: 'replace', danger: true },
              { label: 'Leave it out', value: null },
            ],
            '',
          );
          if (!how) {
            left++;
            continue;
          }
          if (how === 'replace') Object.assign(existing, { ...s, updatedAt: Date.now() });
          else {
            let n = 2;
            while (list().some((k) => k.name === `${s.name.slice(0, 45)}-${n}`)) n++;
            list().push(newSkill({ ...s, name: `${s.name.slice(0, 45)}-${n}`, source: 'import' }));
          }
        } else list().push(newSkill({ ...s, source: 'import' }));
        added++;
      }
    } catch (e) {
      problems.push(`${f.name}: ${e.message}`);
    }
  }
  if (added) save();
  render();
  if (!added && (handed || left) && !problems.length) return;
  toast(added ? `Imported ${added} skill${added === 1 ? '' : 's'}${problems.length ? ` (${problems.length} failed)` : ''}${cut.length ? `. ${cutNote(cut)}` : ''}${binary.length ? `. Left out, not text: ${binary.slice(0, 5).join(', ')}${binary.length > 5 ? ` and ${binary.length - 5} more` : ''}` : ''}` : `Could not import – ${problems[0] || 'nothing found'}`, 5000);
}
$('#askill-import').onclick = () => $('#askill-file').click();
$('#askill-plugin').onclick = () => {
  openSheet('#askills-sheet', false);
  $('#settings-packs').click();
};
$('#askill-file').onchange = (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) importFiles(files);
};
