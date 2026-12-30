// The database is empty although chats were in it (decision 717): Chromium throws one it finds damaged away and begins a
// new one, and the app only said "No chats yet." A small mark outside the database (localStorage) knows better. It says so
// only when the settings are gone too: "Delete all chats" leaves them, and a new phone or "Clear data" has no mark.
import { hooks, state, toast } from './core.js';
import { canUsePhoneFolder } from '../phonefolder.js';
import { artAgain, cameBack, conversations, copyNote, onDbGone, saveSettings, secureStorageActive, settingsKept, settingsWait, settingsWere } from '../store.js';
import { bringRest, startCopy } from '../secondcopy.js';
import { tempIds } from '../tempchats.js';
import { saveAllAgain } from '../sandbox.js';
import { filesGone } from '../backup.js';
import { chatDeleted, loadConvs, messagesLoaded, unsavedChats } from './chatlist.js';

const KEY = 'ocm_hadChats'; // (not "ocm.…": those are moved with the export)
const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null');
  } catch {
    return null;
  }
};
const write = (m) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* full: then it is not noticed */
  }
};
/** How many chats there are, and where the automatic backups go: kept while the settings are known to be in the database. */
function note() {
  // (not before the chats were read: closed in its first moments, or with a database that did not answer, it noted 0)
  if (!document.body.dataset.ready || !['there', 'copy'].includes(settingsWere()) || settingsWait() || read()?.lost) return;
  const { every, keep, folder } = state.settings.autoBackup || {};
  write({ n: state.convs.filter((c) => !c.temp).length, every, keep, folder });
}

// Chromium can throw the database away while the app runs: a save met a phone without a byte left just as it tidied up (decision 756).
// Your settings, characters, lorebooks and memories, and the chats that were open are in this page still: they go into the new one.
onDbGone(async () => {
  const { every, keep, folder } = state.settings.autoBackup || {};
  const chats = [...new Set([state.current, ...state.convs])].filter((c) => c && !c.temp && !chatDeleted(c.id) && messagesLoaded(c) && c.messages.some((m) => !m.greeting));
  write({ n: state.convs.filter((c) => !c.temp).length, every, keep, folder, lost: true, kept: chats.length }); // the start below asks about the rest
  if (every) Object.assign(state.settings.autoBackup, { every: 'off', was: state.settings.autoBackup.was || every }); // one of what is left would push a good one out (was: the mark above may not reach the disk)
  await saveSettings(state.settings);
  await saveAllAgain().catch(() => {});
  for (const c of chats) await conversations.put(c).catch(() => {});
  await artAgain();
  // the chats that were not open come from the second copy (decision 758)
  const rest = await bringRest().catch((e) => (console.warn('second copy', e), null));
  if (rest?.chats) write({ ...read(), kept: chats.length + rest.chats });
  await startAgain(); // the list has chats that are gone
});
const startAgain = async (settingsToo = true) => {
  while (state.runs.size) await new Promise((r) => setTimeout(r, 1000));
  if ((!settingsToo || settingsKept()) && !unsavedChats().length) location.reload();
};

hooks.dataLost = () => !!read()?.lost;
const off = () => (state.settings.autoBackup?.every === 'off' ? ' Automatic backups are off until you turn them on in Settings › Data.' : '');
/** What came back from the second copy, and what did not (decision 758). */
export function cameSaid(n, kept, { bad = 0, waits = 0, settings = true }) {
  const chats = !n || (!kept && waits) ? '' : kept >= n ? (n === 1 ? 'your chat' : `all ${n} chats`) : kept ? `${kept} of the ${n} chats` : `none of the ${n} chats`;
  const back = [chats, settings ? 'your settings and your characters' : ''].filter(Boolean).join(', ') || 'nothing';
  return [
    'Android’s browser part threw the app’s database away: it does this when the phone is nearly full.',
    `Back from the app’s own second copy: ${back}.`,
    waits && `The phone is too full for ${waits === 1 ? '1 chat' : `${waits} chats`}: kept in the copy, back as soon as there is room.`,
    bad && `${bad === 1 ? '1 chat' : `${bad} chats`} could not be read.`,
    !settings && 'Your settings could not be read, and begin anew.',
    'Most pictures and files in the chats are not in that copy.',
  ].filter(Boolean).join(' ');
}
let told = false; // at this start
let copiedNow;
const copied = new Promise((r) => (copiedNow = r)); // the second copy was looked through
async function look() {
  while (!document.body.dataset.ready) await new Promise((r) => setTimeout(r, 300));
  if (settingsWait()) {
    await copied; // Android did not give the copy at the start: asked again first
    if (settingsWait()) return; // the app starts again with your settings, or the next start asks once more
  }
  const had = read();
  if (settingsWere() === 'none' && had?.n && !state.convs.length) write({ ...had, lost: true, kept: undefined }); // until you were told (kept: closed before what this phone still had was saved again)
  const copy = cameBack() || (!had?.lost && (await copyNote.get().catch(() => null)));
  if (copy && !cameBack()) {
    await copied; // closed halfway, or before you were told: first the rest comes
    if (told) return;
  }
  if (copy && (settingsWere() === 'copy' || !cameBack())) {
    // (n: as the mark outside has it; it reaches the disk late, so the copy may know of more)
    const all = state.convs.filter((c) => !c.temp).length;
    write({ ...had, n: Math.max(had?.n || 0, copy.of, all), lost: true, kept: all, every: state.settings.autoBackup?.was || state.settings.autoBackup?.every || had?.every, folder: state.settings.autoBackup?.folder || had?.folder, copy: { bad: copy.bad, waits: copy.waiting.filter((k) => k.startsWith('chat:')).length, settings: !!copy.settings } });
    // one of what came back has no pictures and files: it would push a good one out
    if (state.settings.autoBackup?.every && state.settings.autoBackup.folder) Object.assign(state.settings.autoBackup, { every: 'off', was: state.settings.autoBackup.was || state.settings.autoBackup.every });
    await saveSettings(state.settings);
  }
  if (!read()?.lost) return note();
  await tell();
}
async function tell() {
  told = true;
  await hooks.restoreLooked;
  if (document.hidden) await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
  const { n, every = 'off', keep, folder, kept: saved, copy: by } = read();
  const kept = saved == null ? saved : Math.min(saved, state.convs.filter((c) => !c.temp).length); // (closed halfway: not all of them)
  if (kept != null) filesGone(true);
  const back = folder && canUsePhoneFolder();
  // the folder is known again, but no automatic backup is made: one of the empty app would push a good one out
  if (back && !state.settings.autoBackup?.folder) {
    state.settings.autoBackup = { last: 0, ...state.settings.autoBackup, every: 'off', keep: keep || 5, folder };
    await saveSettings(state.settings);
    globalThis.__ocmAutoBackup?.render();
  }
  if (kept == null && state.convs.some((c) => !c.temp)) {
    // you went on, or brought them back yourself
    write(null);
    copyNote.remove().catch(() => {});
    if (back && every !== 'off' && off()) toast(off().trim(), 9000);
    return;
  }
  const what = by ? cameSaid(n, kept, by) : kept != null ? `The phone was full, and Android's browser part threw the app's database away. Your settings, your characters and ${kept >= n ? `all ${n}` : `${kept} of the ${n}`} chats could be saved again. Files and older pictures in the chats are gone.` : `The app's database on this phone is empty: ${n === 1 ? 'the 1 chat' : `the ${n} chats`} it had, and your settings, are gone. Android's browser part does this when it finds the database damaged.`;
  const keys = by && !by.settings ? '' : kept != null ? '' : 'Some API keys have to be entered again.';
  if (!back) alert(`${what}\n\nIf you have a backup file, bring ${kept != null ? 'the rest' : 'them'} back with Settings › Data › Restore. ${keys}`);
  else if (!confirm(`${what}\n\nBring back what is in the newest automatic backup in “${folder.name}”? ${keys}`)) toast(`Settings › Data › “Merge newest backup from folder” does it later.${off()}`, 9000);
  else if (!(await hooks.mergeNewest?.({ lost: true, every, kept: kept != null }))) {
    // why not was said; the mark stays
    return void setTimeout(() => toast(`Nothing was brought back yet: the app asks again at its next start.${off()}`, 9000), 6000);
  }
  write(null);
  copyNote.remove().catch(() => {});
  if (state.settings.autoBackup?.was) {
    delete state.settings.autoBackup.was;
    await saveSettings(state.settings);
  }
}
look();
/** The second copy is looked through once the start is over, and written while you are not (decision 758). */
async function copying() {
  while (!document.body.dataset.ready) await new Promise((r) => setTimeout(r, 300));
  const soon = (read()?.n || 0) > state.convs.length || (await copyNote.get().catch(() => null)); // closed while they were being brought back: not later than needed
  await new Promise((r) => setTimeout(r, globalThis.__ocmCopySoon ?? (soon ? 500 : 20000)));
  const newest = () => {
    const at = new Map(state.convs.map((c) => ['chat:' + c.id, c.updatedAt]));
    return (key) => at.get(key) || 0;
  };
  const go = () => startCopy({ busy: (key) => key.startsWith('chat:') && state.runs.has(key.slice(5)), newest, noKeys: () => !secureStorageActive(), temp: tempIds }, async ({ chats, bad, waiting, over, yours }, first) => {
    if (over || yours) return void startAgain(!yours); // this page has the older chat, or none of your settings
    const mine = first && !told;
    if (mine) told = true; // (look() waits for this, and says nothing then)
    if (chats) await loadConvs();
    if (mine) {
      // the app was closed while it saved again what it had (onDbGone): nobody was told yet
      const { every, was, keep, folder } = state.settings.autoBackup || {};
      const all = state.convs.filter((c) => !c.temp).length;
      const waits = waiting.filter((k) => k.startsWith('chat:')).length;
      write({ n: all + waits + bad, every: was || every, keep, folder, lost: true, kept: all, copy: { bad, waits, settings: true } });
      return void tell();
    }
    toast(chats ? `${chats === 1 ? '1 chat came' : `${chats} chats came`} back from the app's second copy.${bad ? ` ${bad} could not be read.` : ''}` : `${bad} of the chats in the app's second copy could not be read.`, 8000);
    note();
  });
  for (let i = 0; i < 5 && !(await go().then(() => true, (e) => console.warn('second copy', e))); i++) await new Promise((r) => setTimeout(r, 60000)); // (the database closed just now, or Android gave no answer)
  copiedNow();
}
copying();
document.addEventListener('visibilitychange', () => document.hidden && note());
