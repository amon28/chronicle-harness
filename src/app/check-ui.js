// Settings › Data › “Check a backup…” (decision 741). It only reads: no settings, no notes about backups, nothing in a folder is written.
import { isFile, readMarks } from '../backupmarks.js';
import { CHECK_VERSION, checkFile, checkOnPc, checkOnPhone } from '../checkrun.js';
import { checkWords } from '../checkwords.js';
import { fmtBytes } from '../files.js';
import { defaultDir, readPcBackup } from '../pcbackup.js';
import { pcCall, pcHealth, pcList } from '../pcfiles.js';
import { canCheckZip, canPickToCheck, canUsePhoneFolder, listFolder, pickToCheck } from '../phonefolder.js';
import { $, el, hooks, state } from './core.js';

let choices = []; // what the list offers: { run(o) → report, name, pick }
let going = null; // AbortController
let round = 0;
const say = (t) => ($('#ck-status').textContent = t);
const when = (t) => new Date(t).toLocaleString();
/** chronicle-backup-2026-12-28-0800.zip → its date, else its name */
const nice = (name) => {
  const m = name.match(/^chronicle-backup-(\d{4})-(\d\d)-(\d\d)-(\d\d)(\d\d)(\d\d)?\.zip$/);
  return m ? `${new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5]).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${m[6] ? ` (${+m[6] + 1})` : ''}` : name;
};
const late = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(no, ms, new Error('no answer')))]);

function fill(lists) {
  const pick = $('#ck-which');
  const was = pick.value;
  choices = [];
  const add = (to, text, c) => {
    const o = new Option(text, c ? String(choices.push(c) - 1) : '');
    o.disabled = !c;
    to.append(o);
  };
  const rows = [];
  for (const { label, items, note } of lists) {
    const g = document.createElement('optgroup');
    g.label = label;
    for (const x of items || []) add(g, `${nice(x.name)} · ${fmtBytes(x.size)}`, x);
    if (note) add(g, note, null);
    rows.push(g);
  }
  const other = document.createElement('optgroup');
  other.label = 'Another one';
  add(other, 'Choose a file on this phone…', { pick: true });
  pick.replaceChildren(...rows, other);
  pick.value = [...pick.options].some((o) => o.value === was && !o.disabled) ? was : [...pick.options].find((o) => !o.disabled).value;
}
/** Which backups are there: in the phone's folder at once, on the computers when they answer. */
async function look() {
  const mine = ++round;
  const lists = [];
  const folder = state.settings.autoBackup?.folder;
  const newest = (l) => l.sort((a, b) => (a.name < b.name ? 1 : -1));
  if (folder && canUsePhoneFolder() && canCheckZip()) {
    const l = { label: `In “${folder.name}” on this phone`, note: 'Looking…' };
    lists.push(l);
    fill(lists);
    try {
      const busy = readMarks().writing;
      const all = (await late(listFolder(folder, '', false, 100000), 30000)).filter((e) => !e.isDir && /\.zip$/i.test(e.name) && !busy.some(isFile({ uri: folder.uri, name: e.name })));
      l.items = newest(all).map((e) => ({ name: e.name, size: e.size, run: (o) => checkOnPhone(folder, e.path || e.name, o) }));
      l.note = all.length ? '' : 'No backup there';
    } catch (e) {
      console.warn('check a backup: the folder', e);
      l.note = 'That folder cannot be read now';
    }
    if (mine !== round) return;
  }
  const s = readPcBackup();
  const pcs = pcList(state.settings).map((pc) => ({ pc, dir: ((pc.id === s.pc && s.dir) || defaultDir(pc)).replace(/\\/g, '/').replace(/\/+$/, ''), l: { label: `On ${pc.name}`, note: 'Looking…' } }));
  lists.push(...pcs.map((x) => x.l));
  fill(lists);
  await Promise.all(
    pcs.map(async ({ pc, dir, l }) => {
      try {
        const { version } = await pcHealth(pc);
        if (version < CHECK_VERSION) l.note = `Its pc-files.py is version ${version}; this needs ${CHECK_VERSION}`;
        else {
          const { entries } = await pcCall(pc, '/list', { path: dir }, { timeoutMs: 20000 });
          const all = entries.filter((e) => !e.dir && /\.zip$/i.test(e.path)).map((e) => ({ name: e.path.split('/').pop(), size: e.size, run: (o) => checkOnPc(pc, e.path, o) }));
          l.items = newest(all);
          l.note = all.length ? '' : `No backup in ${dir}`;
        }
      } catch (e) {
        l.note = e.status === 404 ? `No folder ${dir} there` : 'It does not answer';
      }
      if (mine === round) fill(lists);
    }),
  );
}
function open(on = true) {
  $('#ck-box').hidden = !on;
  $('#ck-open').setAttribute('aria-expanded', String(on));
  if (on) look();
  else round++;
}
$('#ck-open').onclick = () => open($('#ck-box').hidden);
$('#ab-check').onclick = () => {
  open();
  $('#ck-open').scrollIntoView({ block: 'start', behavior: 'smooth' });
};

function show(r, name) {
  const w = checkWords(r, { date: when, size: fmtBytes });
  $('#ck-out').hidden = false;
  $('#ck-out').dataset.ok = String(w.ok);
  $('#ck-head').textContent = `${w.ok ? '✓' : w.ok === null ? '⚠' : '✗'} ${w.head}${name ? ` – ${nice(name)}` : ''}`;
  $('#ck-lines').replaceChildren(...w.lines.map((t) => el('li', '', t)));
}
async function run(name, work) {
  if (going) return;
  const mine = (going = new AbortController());
  const busy = (on) => (($('#ck-go').hidden = on), ($('#ck-stop').hidden = !on), ($('#ck-which').disabled = on));
  busy(true);
  $('#ck-out').hidden = true;
  say('⏳ Reading the backup…');
  hooks.localWork?.('check', 1); // Android keeps the app going while it reads
  try {
    show(await work({ signal: mine.signal, onProgress: (p) => say(`⏳ Reading the backup… ${Math.floor(Math.min(1, p) * 100)} %`) }), name);
    say('');
  } catch (e) {
    say(e.stopped || mine.signal.aborted ? 'Stopped. Nothing was changed.' : `✗ It could not be checked: ${String(e.message || e).replace(/([^.?!])$/, '$1.')}`);
  } finally {
    hooks.localWork?.('check', 0);
    going = null;
    busy(false);
  }
}
$('#ck-go').onclick = async () => {
  const c = choices[$('#ck-which').value];
  if (!c) return;
  if (!c.pick) return run(c.name, c.run);
  if (!canPickToCheck() || !canCheckZip()) return $('#ck-file').click();
  try {
    const f = await pickToCheck();
    if (f) await run(f.name, (o) => checkOnPhone(f, '', o));
  } catch (e) {
    say(`✗ ${e.message}`);
  }
};
$('#ck-file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (f) run(f.name, (o) => checkFile(f, o));
};
for (const t of ['input', 'change']) $('#ck-box').addEventListener(t, (e) => e.stopPropagation()); // (a choice here is no setting: the page would save all of them)
$('#ck-stop').onclick = () => going?.abort();
