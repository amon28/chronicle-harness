// Settings › Tools & agent › 📚 Skills: list, edit, create, import and export skills; start a chat with the Skill Creator.
import { saveSettings } from '../store.js';
import { builtinFor } from '../personas.js';
import { looksText, bytesToText } from '../sandbox.js';
import { approxTokens } from '../files.js';
import { MAX_FILE, cutNote, newSkill, newerBuiltin, useNewerBuiltin, putSkillFile, removeSkillFile, skillFromFiles, skillLine, skillToMd, skillUse, slugName, SKILL_NAME } from '../skills.js';
import { uninstallPack } from '../packs.js';
import { importPluginZip, withoutBridges } from './packs-ui.js';
import { newChat, openSheet, setMode } from './chatlist.js';
import { chooseOne } from './choose.js';
import { $, appMode, el, state, toast } from './core.js';
import { shareBytes } from './extras.js';
import { setChatPersona } from './render.js';

const list = () => (state.settings.agentSkills ||= []);
const save = () => saveSettings(state.settings);

function render() {
  const box = $('#askill-list');
  // what you typed and have not saved, and what is open, stays (decision 650: another skill's switch threw it away)
  kept = new Map([...box.querySelectorAll('.skill-item')].map((d) => [d.skillId, d.typed?.() || {}]));
  box.innerHTML = '';
  const sk = list();
  // what they cost: their lines go along with every request of a chat with tools (decision 615)
  const live = sk.filter((k) => k.enabled !== false);
  const cost = live.reduce((n, k) => n + costOf(k), 0);
  $('#askill-count').textContent = sk.length ? `${sk.length} skill${sk.length === 1 ? '' : 's'}${live.length < sk.length ? `, ${sk.length - live.length} put away` : ''} · about ${cost.toLocaleString()} tokens in every request of a chat with tools · the assistant sees each name and description, and loads the full instructions when a task matches` : 'No skills yet. Make one with the Skill Creator, create one by hand, or import a SKILL.md / .zip.';
  // the skills of one pack or Claude plugin are one group (switched on/off and removed together), each still listed
  const groups = new Map();
  const away = [];
  for (const k of [...sk].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!k.pack && k.enabled === false) away.push(k);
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
let kept = new Map(); // skill id → { open, description, instructions } as they were on screen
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
  about.append(el('span', 'slash-cmd', k.name), el('span', 'persona-desc', k.description), el('span', 'persona-desc skill-use', `${k.enabled === false ? 'put away' : `~${costOf(k)} tokens each time`} · ${skillUse(k)}`));
  sum.append(on, about);
  d.append(sum);
  const desc = el('input', 'field');
  desc.value = k.description;
  desc.maxLength = 600;
  const ins = el('textarea', 'field');
  ins.rows = 12;
  ins.value = k.instructions;
  const files = fileBox(k);
  d.skillId = k.id;
  d.typed = () => ({ open: d.open, ...(desc.value !== k.description ? { description: desc.value } : {}), ...(ins.value !== k.instructions ? { instructions: ins.value } : {}) });
  const was = kept.get(k.id);
  if (was) {
    d.open = !!was.open;
    desc.value = was.description ?? desc.value;
    ins.value = was.instructions ?? ins.value;
  }
  const row = el('div', 'row gap-sm wrap');
  const sv = el('button', 'primary-btn small', 'Save');
  sv.onclick = () => {
    if (!desc.value.trim() || !ins.value.trim()) return toast('A skill needs a description and instructions');
    Object.assign(k, { description: desc.value.trim(), instructions: ins.value.trim(), updatedAt: Date.now() });
    save();
    d.typed = () => ({});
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
    if (!confirm(`Delete the skill “${k.name}”?`)) return;
    state.settings.agentSkills = list().filter((x) => x !== k);
    save();
    render();
  };
  const put = el('button', 'ghost-btn small skill-put', k.enabled === false ? 'Use again' : 'Put away');
  put.onclick = () => {
    offer(k.enabled === false);
    toast(k.enabled === false ? `Put away “${k.name}”: kept, not offered` : `“${k.name}” is offered again`);
  };
  row.append(sv, ex, put, del);
  if (newerBuiltin(k)) {
    // the app does not write over what you changed: it says so, and you choose (decision 638)
    about.append(el('span', 'persona-desc skill-newer', 'Your edited copy – the app has a newer text'));
    const now = el('button', 'ghost-btn small', "Use the app's new text");
    now.onclick = () => {
      if (!confirm(`Replace your edited “${k.name}” with the app's new text? Your changes to it are lost (Export keeps a copy).`)) return;
      useNewerBuiltin(k);
      d.typed = () => ({ open: d.open });
      save();
      render();
      toast('Updated');
    };
    row.append(now);
  }
  d.append(el('div', 'hint', `Its instructions are about ${approxTokens(k.instructions).toLocaleString()} tokens, only in a chat that loads them.`), el('div', 'label', 'Description'), desc, el('div', 'label', 'Instructions'), ins, files, row);
  return d;
}

/**
 * A skill's extra files (decision 491): each name opens it to read and edit; the name can be changed, the file
 * deleted, and a new one added. Saved on its own – the skill's other fields are left as they are on screen.
 */
function fileBox(k) {
  const box = el('div', 'skill-files');
  const names = el('div', 'row gap-sm wrap');
  let editor = null;
  const close = () => {
    editor?.remove();
    editor = null;
    show();
  };
  const show = () => {
    names.innerHTML = '';
    const list = Object.keys(k.files || {});
    names.append(el('span', 'hint', list.length ? 'Files:' : 'No extra files.'));
    for (const f of list) {
      const b = el('button', 'ghost-btn small skill-file' + (editor?.dataset.path === f ? ' active' : ''), '📄 ' + f);
      b.title = `Open ${f}`;
      b.onclick = () => open(f);
      names.append(b);
    }
    const add = el('button', 'ghost-btn small skill-file-new', '＋ New file');
    add.onclick = () => open('');
    names.append(add);
  };
  const open = (path) => {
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
    text.value = path ? k.files[path] : '';
    text.setAttribute('aria-label', path ? `Contents of ${path}` : 'Contents of the new file');
    const size = el('span', 'hint skill-file-size');
    const count = () => (size.textContent = `${text.value.length.toLocaleString()} characters${text.value.length > MAX_FILE ? ` – only the first ${MAX_FILE.toLocaleString()} are kept` : ''}`);
    text.addEventListener('input', count);
    count();
    const row = el('div', 'row gap-sm wrap');
    const sv = el('button', 'primary-btn small skill-file-save', path ? 'Save file' : 'Add file');
    sv.onclick = () => {
      const from = editor.dataset.path;
      try {
        const p = putSkillFile(k, { from, path: name.value, content: text.value });
        save();
        editor.dataset.path = p;
        name.value = p;
        sv.textContent = 'Save file';
        const long = text.value.length > MAX_FILE;
        if (long) text.value = k.files[p]; // what was kept is what you see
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
      save();
      toast(`Deleted ${p}`);
      close();
    };
    const cl = el('button', 'ghost-btn small skill-file-close', 'Close');
    cl.onclick = close;
    row.append(sv, cl, del);
    editor.append(name, text, size, row);
    box.append(editor);
    show();
    (path ? text : name).focus();
  };
  show();
  box.append(names);
  return box;
}

export function openSkillsManager() {
  // opened again: closed, except one with text you have not saved
  for (const d of $('#askill-list').querySelectorAll('.skill-item')) if (d.typed && !('description' in d.typed()) && !('instructions' in d.typed())) d.open = false;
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
  if (appMode === 'rp') setMode('chat');
  newChat();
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
        for (const [p, data] of Object.entries(all)) if (data.length && looksText(data) && !/(^|\/)(__MACOSX|\.)/.test(p)) entries[p] = bytesToText(data);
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
  toast(added ? `Imported ${added} skill${added === 1 ? '' : 's'}${problems.length ? ` (${problems.length} failed)` : ''}${cut.length ? `. ${cutNote(cut)}` : ''}` : `Could not import – ${problems[0] || 'nothing found'}`, 5000);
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
