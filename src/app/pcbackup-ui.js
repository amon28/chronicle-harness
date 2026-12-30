// Automatic backup › “Also copy it to a computer” (decision 737): the switch, which computer and folder, and the occasions on which a
// waiting backup is sent. No alarm and nothing in the background: after a backup, when the app is opened, when the network changes
// while you look at it, when the computer is on the cable.
import { fmtBytes } from '../files.js';
import { changePcBackup, copyRuns, copyWaiting, countBackup, defaultDir, missedNotice, pcBackupState, queueBackup, readPcBackup, stopPcCopy } from '../pcbackup.js';
import { canSendPhoneFile, cannotSendTo } from '../pcsend.js';
import { isFile, readMarks } from '../backupmarks.js';
import { $, hooks, state, toast } from './core.js';

const pcs = () => state.settings.pcFiles || [];
const chosen = (s = readPcBackup()) => pcs().find((p) => p.id === s.pc);
let step = '';

/** 3 backups in a row did not get there: said once, when you can see it. */
function tell() {
  if (document.hidden || copyRuns()) return;
  const t = missedNotice(chosen()?.name, (at) => new Date(at).toLocaleDateString());
  if (t) toast(t, 9000);
}
async function look(now = false) {
  const s = readPcBackup();
  if (!s.on || !s.waiting || copyRuns() || (document.hidden && !now) || hooks.restoreRuns?.() || hooks.mergeRuns?.() || hooks.moveRuns?.()) return false;
  hooks.localWork?.('pccopy', 1); // Android keeps the app going while it is sent
  try {
    return await copyWaiting({ pcs: pcs(), now, onStep: (t) => ((step = t), render()), onThere: (name) => now && toast(`The newest backup is on ${name} already.`) });
  } finally {
    step = '';
    hooks.localWork?.('pccopy', 0);
    render();
    tell();
  }
}
/** autobackup.js: a new one is there. Only one that is known to be whole is sent. */
hooks.pcCopy = (made) => {
  if (!readPcBackup().on || !readPcBackup().pc) return;
  countBackup();
  if (made.whole) queueBackup(made);
  else changePcBackup((s) => (s.why = 'the last backup could not be read again to check it, so it was not copied'));
  render();
  return look(true);
};
hooks.stopPcCopy = stopPcCopy;
hooks.pcBackupLook = () => look(); // cable-ui.js: a computer is on the cable

export function render() {
  const box = $('#ab-pc-box');
  if (!box) return;
  const s = readPcBackup();
  const list = pcs();
  box.hidden = !canSendPhoneFile() || (!list.length && !s.on);
  $('#ab-pc').checked = s.on;
  $('#ab-pc-more').hidden = !s.on;
  if (!s.on) return;
  const pick = $('#ab-pc-which');
  pick.replaceChildren(...list.map((p) => new Option(p.name, p.id)), ...(chosen(s) ? [] : [new Option('Choose a computer', '')]));
  pick.value = chosen(s)?.id || '';
  const dir = $('#ab-pc-dir');
  dir.hidden = !chosen(s);
  if (document.activeElement !== dir) dir.value = s.dir || defaultDir(chosen(s));
  $('#ab-pc-now').hidden = !chosen(s) || copyRuns() || !(s.waiting || newest()); // (also when it was copied: only the computer knows whether it still is there)
  $('#ab-pc-status').textContent = step ? `⏳ ${step}` : pcBackupState(s, { size: fmtBytes, date: (t) => new Date(t).toLocaleString() });
}
hooks.pcBackupRender = render;

/** After a choice: can it work at all? Said at once, not after the next backup. Nothing is sent: that takes a new backup, or your tap. */
async function ask() {
  const pc = chosen();
  if (!pc) return render();
  const no = await cannotSendTo(pc).catch(() => '');
  if (chosen()?.id !== pc.id || !readPcBackup().on) return;
  changePcBackup((s) => (s.why = no));
  render();
}
/** The newest backup, if it is known to be whole. */
function newest() {
  const f = state.settings.autoBackup?.lastFile;
  return f && readMarks().whole.some(isFile(f)) ? f : null;
}
const fresh = { why: '', tries: 0, at: 0, missed: 0, since: 0, told: false };
$('#ab-pc').onchange = (e) => {
  const on = e.target.checked;
  stopPcCopy();
  changePcBackup((s) => Object.assign(s, { on, waiting: null, ...fresh }));
  // with one computer there is nothing to choose; with more, none is guessed: all your chats would lie on the wrong one
  if (on && !chosen()) changePcBackup((s) => Object.assign(s, { pc: pcs().length === 1 ? pcs()[0].id : '', dir: '' }));
  render();
  if (on) ask();
};
$('#ab-pc-which').onchange = (e) => {
  stopPcCopy();
  changePcBackup((s) => Object.assign(s, { pc: e.target.value, dir: '', waiting: null, ...fresh }));
  render();
  ask();
};
$('#ab-pc-dir').onchange = (e) => {
  stopPcCopy(); // it does not go on to the folder of before
  const dir = e.target.value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  changePcBackup((s) => Object.assign(s, { dir: dir === defaultDir(chosen(s)) ? '' : dir, why: '', tries: 0, at: 0 }));
  render();
};
$('#ab-pc-now').onclick = () => {
  if (!readPcBackup().waiting && newest()) queueBackup(newest());
  look(true);
};

const soon = () => look().then(tell);
document.addEventListener('visibilitychange', () => !document.hidden && setTimeout(soon, 4000));
window.addEventListener('online', () => setTimeout(soon, 3000));
navigator.connection?.addEventListener?.('change', () => setTimeout(soon, 3000));
setTimeout(soon, 20000);
