// Automatic backups into a phone folder you picked: a backup zip now and then, keeping only the newest few.
import { applyBackup, readBackup, readBackupFile, streamBackupOffThread } from '../backup.js';
import { isWhole } from '../backupcheck.js';
import { changeMarks, endOf, fateOf, isFile, knownWhole, readMarks, tooSoon } from '../backupmarks.js';
import { endsZip, oldBackups, unreadNote } from '../backupzip.js';
import { canCheckZip, canCopyParts, canCopyToCache, canUsePhoneFolder, checkPhoneZip, listFolder, openPhoneWriter, phoneFileToCache, pickFolder, readPhoneAt, readPhoneFile, removePhoneFile } from '../phonefolder.js';
import { ensurePersonas } from '../personas.js';
import { fmtBytes } from '../files.js';
import { mergeMark, saveRestoredSettings, saveSettings } from '../store.js';
import { $, hooks, state, toast } from './core.js';
import { freeSpace } from './extras.js';
import { fitsHere } from '../restoreroom.js';
import { stopForRestore } from './settings.js';
import { typingPause } from '../typing.js';

const EVERY = { daily: 24 * 3600e3, weekly: 7 * 24 * 3600e3 };
const NAME_RX = /^chronicle-backup-\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?\.zip$/;
const cfg = () => (state.settings.autoBackup ||= { every: 'off', keep: 5, folder: null, last: 0 });
let running = false;

const stamp = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

let ending = false; // the running one is to stop, and the looking after it
let job = Promise.resolve(); // the writing
let tidying = Promise.resolve(); // the looking and deleting after it, one at a time
let current = null; // the file being written
let restoring = false; // no new one while a backup is put back: the app starts again after it
let syncing = false; // the newest backup is being read or merged
hooks.mergeRuns = () => syncing || restoring;
const RESTORE_FIRST = 'A restore is running: wait until it is done.';
/**
 * Writes a new backup, saves that it is there, and only then looks at the files in the folder and deletes what is not
 * needed any more: reading one back takes long, or never ends, and no new backup may wait for that.
 */
export async function backupNow({ quiet = false, again = false } = {}) {
  const { folder } = cfg(); // you can choose another one meanwhile
  // just started: first it is looked whether a restore was cut off (a tap on "Back up now" did nothing, and said nothing)
  await hooks.restoreLooked;
  if (!folder || running || restoring || readMarks().half || hooks.restoreRuns?.()) return false; // (Settings › Restore: half of each state would be in it)
  const made = await (job = write(folder, quiet));
  const deleted = await (tidying = tidying.then(() => tidy(folder, made, quiet)).catch(() => 0));
  if (made && !made.bad && !made.unsure && !ending) hooks.pcCopy?.(made)?.catch?.(() => {}); // to a computer too, if that is switched on (decision 737)
  if (made) return !made.bad;
  // it failed, perhaps for lack of room, and there is more room now: once more
  if (deleted && !again && !ending) return backupNow({ quiet, again: true });
  tellFailure();
  return false;
}
const STOP_MS = 10e3;
/** Ends a running backup and takes its file away. */
hooks.stopBackup = async () => {
  ending = true;
  reading?.abort(); // (what was being checked stays marked, and is checked at another time)
  hooks.stopPcCopy?.();
  // (a folder that does not answer, a cloud's for example, may not hold up a restore: its cut file is known by the marks)
  if (running) await Promise.race([job, new Promise((r) => setTimeout(r, STOP_MS))]);
};

const CUT = 'The last backup was cut off before it was done';
const HALF = 'No automatic backup for now: a restore was cut off, and what is on the phone may be half of each. Restore the backup again';
/** A restore was cut off (true), or one got to its end (false). */
hooks.halfRestored = (half) => {
  if (readMarks().half !== half) changeMarks((m) => (m.half = half));
  render();
};
const MB = 1024 * 1024;
const LIST_MS = 60e3; // a folder that does not answer (a cloud's) may not hold back a restore for ever
const LOOK_MS = 10 * 60e3; // a read that has not answered by then says nothing
let looking = false;
let reading = null; // stops the reading
/**
 * Is this file whole? Android itself unpacks every file in it and compares its checksum (decision 740): true, false, or null when
 * the reading failed or took too long. Then nobody knows, and its size says nothing either. undefined: it was stopped (a restore
 * begins). FAR: it cannot be read where it is (a cloud folder): that was never asked there, and the size has to do, as before.
 */
const FAR = 'far';
async function readBack(file) {
  if (!canCheckZip()) return FAR;
  if (ending) return undefined;
  const stop = (reading = new AbortController());
  looking = true;
  render();
  let timer;
  const late = new Promise((ok) => (timer = setTimeout(() => (stop.abort(), ok(null)), LOOK_MS)));
  const r = await Promise.race([checkPhoneZip(file, file.name, { signal: stop.signal, near: true }).catch((e) => (e?.code === FAR.toUpperCase() ? FAR : null)), late]);
  clearTimeout(timer);
  if (reading === stop) reading = null;
  looking = false;
  render();
  if (stop.signal.aborted && ending) return undefined;
  return r === FAR ? r : typeof r?.whole === 'boolean' ? r.whole : null;
}
const NOT_READ = '⚠ It could not be read back to its end, so nobody knows whether it is whole: no older backup is deleted for it.';
/** The same answers. Where Android cannot read it in its place, it copies the zip into the app's cache first, so it needs room there, and only the zip's end is looked at. */
async function look(file, size) {
  const read = await readBack(file);
  if (read !== FAR) return read;
  const need = size > 0 ? size : 2 * (cfg().lastFile?.size || 512 * MB); // no size given: rather too much
  // (a copy left behind when the app was closed during a read is gone: the start clears it, FolderPlugin.load)
  const free = await freeSpace();
  if (free && free < need + 64 * MB) return null;
  looking = true;
  render();
  let timer;
  const answer = isWhole(file, file.name);
  try {
    return await Promise.race([answer, new Promise((r) => (timer = setTimeout(r, LOOK_MS, null)))]);
  } finally {
    clearTimeout(timer);
    looking = false;
    render();
  }
}
const has = (list, uri, name) => list.some(isFile({ uri, name }));
const listing = (folder) => listFolder(folder, '', false, 100000); // (1000 unless asked for more)
const oursIn = (entries) => entries.filter((e) => !e.isDir && NAME_RX.test(e.name)).sort((a, b) => (a.name < b.name ? -1 : 1));

/** What was begun earlier and not known to be finished: a file that was cut off is deleted – only the very one written here. → how many */
async function settle() {
  const c = cfg();
  let deleted = 0;
  for (const w of readMarks().writing) {
    if (current && isFile(w)(current)) continue;
    let fate;
    let size;
    try {
      const entries = await listing({ uri: w.uri });
      size = entries.find((e) => e.name === w.name)?.size;
      fate = fateOf(w, entries, c.lastFile);
      // all of it is there, but the app was closed before it was read back
      if (fate === 'whole') {
        const whole = await readBack(w);
        if (whole === undefined) return deleted;
        if (whole === false) fate = 'cut';
        if (whole === null) fate = 'unsure';
      }
      if (fate === 'cut') {
        if (Math.abs(Date.now() - (w.short || 0)) < 60e3) continue; // the folder may only be slow to tell
        const whole = has(readMarks().broken, w.uri, w.name) ? false : await look(w, size);
        if (whole === undefined) return deleted;
        if (whole) fate = 'whole';
        else if (w.end && whole === null) fate = 'unsure'; // all of it was sent: no reason to delete it unread
        else {
          changeMarks((m) => m.broken.push({ uri: w.uri, name: w.name })); // not read again if the folder refuses
          await removePhoneFile({ uri: w.uri }, w.name);
          deleted++;
        }
      }
    } catch {
      continue; // the folder is not there, or refuses: looked at again the next time
    }
    changeMarks((m) => {
      m.writing = m.writing.filter((x) => !isFile(w)(x));
      if (fate === 'whole') m.whole.push({ uri: w.uri, name: w.name, size });
      if (fate === 'unsure' && c.lastFile && isFile(w)(c.lastFile)) c.note = NOT_READ;
      if (fate !== 'cut') return;
      notMade(w);
      if (!isNews(m, w)) return;
      m.failedAt = w.at;
      c.error = CUT;
    });
    if (fate === 'cut' || fate === 'unsure') saveSettings(state.settings);
  }
  return deleted;
}
/** The last backup said to be made is not whole after all. */
function notMade(file) {
  const c = cfg();
  if (!c.lastFile || !isFile(file)(c.lastFile)) return;
  c.last = 0;
  c.lastFile = null;
}
/** Does it say something about the backups you have now: in the folder of today, and begun after the last good one? */
const isNews = (m, w) => w.uri === cfg().folder?.uri && w.at > Math.max(m.failedAt, cfg().last || 0);

/**
 * Backups this app knows nothing about – from before it kept marks, or before it was installed again – are read once, the
 * newest first, until there are enough to delete the oldest. Without this all of them stayed until "Keep" new ones were
 * made, and a phone with no room for both got no backup any more.
 */
async function lookAtOld(folder, made) {
  const mine = oursIn(await listing(folder)).reverse();
  const keep = cfg().keep || 5;
  if (mine.length <= keep) return; // nothing is to go
  let good = 0;
  for (const e of mine) {
    if (good >= keep || ending) return;
    const m = readMarks();
    if (knownWhole(m, folder.uri, e)) good++;
    else if (![made, current].some((f) => f?.name === e.name) && !has(m.broken, folder.uri, e.name) && !has(m.writing, folder.uri, e.name)) {
      const whole = await look({ uri: folder.uri, name: e.name }, e.size);
      if (whole == null) return; // no room, or the folder does not let it be read
      changeMarks((x) => x[whole ? 'whole' : 'broken'].push({ uri: folder.uri, name: e.name, size: e.size }));
      if (whole) good++;
    }
  }
}
/** One message for a row of failures, once you are there to see it. */
function tellFailure() {
  const c = cfg();
  const m = readMarks();
  if (m.told || document.hidden || running) return;
  const why = wasCut(m) || (m.failedAt && c.error === CUT) ? CUT : m.failedAt && c.error ? `The automatic backup failed: ${c.error}` : '';
  if (!why) return;
  changeMarks((x) => (x.told = true));
  toast(why, 5000);
}
const wasCut = (m) => m.writing.some((w) => isNews(m, w) && !endOf(w, cfg().lastFile));
function failed(why, quiet) {
  if (!ending) cfg().error = why;
  changeMarks((m) => {
    m.failedAt = Date.now();
    if (!quiet && !ending) m.told = true; // you see it now
  });
  saveSettings(state.settings);
  if (!quiet && !ending) toast('Backup failed: ' + why, 5000);
}
/**
 * The backup the next one takes what is unchanged from (decision 740): the newest known to be whole, else the newest there is.
 * Whether it really is there is proved for each thing that is taken; a file where one was not is not asked again.
 */
function lastOne(folder, entries) {
  if (!canCopyParts()) return null;
  const m = readMarks();
  const mine = oursIn(entries).filter((e) => e.size > 0 && !['writing', 'broken', 'odd'].some((l) => has(m[l], folder.uri, e.name)));
  return mine.filter((e) => knownWhole(m, folder.uri, e)).at(-1) || mine.at(-1) || null;
}
/** Why there are more than you asked for, or nothing. */
const moreNote = (mine, known, keep) => (known.length < keep && mine.length > keep ? `${mine.length} backups are in the folder: older ones go by themselves when ${keep} are known to be whole. You can delete some by hand.` : '');
const knownIn = (folder, mine) => {
  const m = readMarks();
  // (one that something could not be taken from does not count before it was read)
  return mine.filter((e) => knownWhole(m, folder.uri, e) && !m.odd.some((x) => isFile({ uri: folder.uri, name: e.name })(x) && !x.read));
};

/** Android need not keep the app going any more – unless the next backup is being written already. */
const letGo = () => running || hooks.localWork?.('backup', 0);
/** → { name, size, stats } once all of it is written and saved as the last backup, or null when it failed. */
async function write(folder, quiet) {
  const c = cfg();
  let made = null;
  running = true;
  ending = false;
  let hint = '';
  hooks.localWork?.('backup', 1); // Android keeps the app going, and awake, while it writes (engine.js)
  try {
    // a second one in the same minute gets two more digits: it wrote over the first, and took it away when it failed (decision 650)
    const before = await listing(folder);
    hint = moreNote(oursIn(before), knownIn(folder, oursIn(before)), c.keep || 5);
    // after the last of them, not in the place of one that was deleted meanwhile: the name says which is the newest
    const now = `chronicle-backup-${stamp()}`;
    const nth = Math.max(0, ...before.map((e) => (e.name.startsWith(now) ? 1 + (Number(e.name.slice(now.length).match(/^(\d\d)\.zip$/)?.[1]) || 0) : 0)));
    const name = `${now}${nth ? String(Math.min(nth, 99)).padStart(2, '0') : ''}.zip`;
    const file = (current = { uri: folder.uri, name });
    let size;
    let stats;
    let taken;
    let odd;
    let from; // the backup that what is unchanged was taken from
    let sent = 0;
    changeMarks((m) => {
      for (const l of ['writing', 'whole', 'broken', 'odd']) m[l] = m[l].filter((x) => !isFile(file)(x)); // what was known of an earlier file with this name
      m.writing.push({ ...file, at: Date.now() }); // before the first piece: a cut can come at any time
    });
    for (let last = lastOne(folder, before); ; last = null) {
      const build = (await hooks.appBuild?.()) || 0; // which version made it (decision 741)
      const writer = openPhoneWriter(folder, name);
      sent = 0;
      from = last?.name;
      let far = false; // a cloud folder: that it was not read says nothing about it
      const old = last && {
        size: last.size,
        read: (at, len) => readPhoneAt(folder, last.name, at, len, true).catch((e) => ((far ||= e?.code === 'FAR'), Promise.reject(e))),
        copy: async (parts) => {
          if (ending) throw new Error('Stopped');
          await writer.copy(last.name, parts);
          sent += parts.reduce((n, p) => n + p.len, 0);
        },
      };
      try {
        ({ size, stats, taken, odd } = await streamBackupOffThread(state.settings, { includeKeys: false, build, pause: typingPause, pieces: canCopyParts(), old, onProgress: (t) => !quiet && ($('#ab-status').textContent = '⏳ ' + t) }, async (chunk, b64) => {
          if (ending) throw new Error('Stopped');
          sent += chunk.length;
          // cut after its last piece it is whole, and stays
          if (endsZip(chunk)) changeMarks((m) => m.writing.filter(isFile(file)).forEach((w) => (w.end = sent)));
          await writer.write(chunk, b64);
        }));
        // its lists are damaged: it does not count as whole any more before it was read (tidy)
        if (odd && last && !far) changeMarks((m) => m.odd.push({ uri: folder.uri, name: last.name }));
        break;
      } catch (e) {
        await removePhoneFile(folder, name).catch(() => {}); // never leave a half-written zip behind, nor an empty one
        if (e.code === 'OLD' && last) changeMarks((m) => m.odd.push({ uri: folder.uri, name: last.name }));
        if (e.code !== 'OLD' || !last || ending) throw e;
        // something in the last backup is not what its list says: all of it anew, with nothing from there
      }
    }
    c.lastFile = { ...file, size, ...(stats.picturesUnread ? { picturesUnread: stats.picturesUnread } : {}) };
    c.last = Date.now();
    c.lastInfo = `${stats.chats} chats, ${fmtBytes(size)}${taken ? `, ${fmtBytes(size - taken)} of it new` : ''}`;
    c.note = unreadNote(stats).trim();
    c.error = '';
    changeMarks((m) => ((m.failedAt = 0), (m.told = false)));
    await saveSettings(state.settings);
    return (made = { ...file, size, stats, ...(taken ? { from } : {}) });
  } catch (e) {
    failed([e.message || String(e), hint].filter(Boolean).join('. '), quiet); // no room, perhaps: then the hint is what helps
    return null;
  } finally {
    running = false;
    current = null;
    if (!made) letGo(); // (else it is not over before it was read back: tidy. In the background Android might not let it begin again)
    render();
  }
}

/** After a backup (made: null when it failed): is all of it there, what was cut off, and which older ones go. → how many were deleted */
async function tidy(folder, made, quiet) {
  const c = cfg();
  const hadWhole = c.whole;
  let odd = '';
  let deleted = 0;
  if (made) {
    let whole = await readBack(made).finally(letGo);
    if (whole === undefined) return 0; // its mark stays: checked at another time (settle)
    // a folder that gives no size (0 or less), or another one, leaves it open whether all of it is there: the file is read
    const got = (await listing(folder).catch(() => [])).find((e) => e.name === made.name)?.size;
    if (whole === null) (made.unsure = true), (odd = NOT_READ);
    if (whole === FAR) whole = got === made.size || (await look(made, made.size));
    if (whole === false) {
      // the mark stays: read once more at the next backup, and only then deleted
      changeMarks((m) => {
        m.writing.filter(isFile(made)).forEach((w) => (w.short = Date.now()));
        if (made.from) m.odd.push({ uri: made.uri, name: made.from }); // the next one is made with nothing from there
      });
      made.bad = true;
      notMade(made);
      failed(got > 0 && got !== made.size ? `the file in the folder has ${got} bytes, not ${made.size}` : 'the file in the folder is not whole', quiet);
      render();
      return 0;
    }
    made.whole = whole;
    changeMarks((m) => {
      m.writing = m.writing.filter((w) => !isFile(made)(w));
      if (whole) m.whole.push({ uri: made.uri, name: made.name, size: got });
    });
    if (!whole && !odd && got > 0) odd = `The folder says it has ${got} bytes, not ${made.size}, and it could not be read again: it may not be whole.`;
    if (!quiet && !ending) toast(`Backed up to “${folder.name}” (${fmtBytes(made.size)})${unreadNote(made.stats)}${made.unsure ? ` ${odd}` : ''}`, made.stats.picturesUnread || made.unsure ? 6000 : 2600);
  }
  // keep only the newest few of OUR backups (named exactly like this); nothing else in the folder is touched
  const prune = async () => {
    const mine = oursIn(await listing(folder));
    if (ending) return;
    const known = knownIn(folder, mine);
    const keep = c.keep || 5; // as it is now: you can change it meanwhile
    if (made) {
      const older = (l) => l.filter((e) => e.name !== made.name).at(-1)?.name;
      if (made.stats.picturesUnread) c.whole = hadWhole || older(known) || older(mine) || '';
      else if (made.whole) c.whole = made.name;
      c.note = [unreadNote(made.stats).trim(), odd, moreNote(mine, known, keep)].filter(Boolean).join(' ');
      await saveSettings(state.settings);
      render();
    }
    for (const n of oldBackups(mine.map((e) => e.name), keep, c.whole, known.map((e) => e.name))) {
      if ([made, c.lastFile, current].some((f) => f?.name === n)) continue;
      await removePhoneFile(folder, n).then(() => deleted++, () => {});
    }
  };
  await prune(); // first what needs no reading: the app can be closed during each read
  deleted += await settle();
  await lookAtOld(folder, made);
  // one that something could not be taken from: is it damaged? Then it does not count as one of those you have
  for (const f of canCheckZip() ? readMarks().odd.filter((x) => x.uri === folder.uri && !has(readMarks().broken, x.uri, x.name)) : []) {
    if (f.read) continue;
    if (ending || !made) break;
    const is = await look(f, 0);
    changeMarks((m) => {
      if (is) m.odd.filter(isFile(f)).forEach((x) => (x.read = true));
      if (is === false) (m.whole = m.whole.filter((x) => !isFile(f)(x))), m.broken.push({ uri: f.uri, name: f.name });
    });
  }
  await prune();
  return deleted;
}

/** A backup of any size (decision 277): copied into the app's cache and read a piece at a time, like Restore – it was
 * read whole into memory and one over 500 MB was refused ("That file is too big (511 MB)"). */
async function openBackup(folder, name) {
  if (!canCopyToCache()) return { parsed: readBackup(await readPhoneFile(folder, name, 500 * 1024 * 1024)) };
  $('#ab-status').textContent = `⏳ Reading “${name}”…`;
  const copy = await phoneFileToCache(folder, name, (done, total) => ($('#ab-status').textContent = `⏳ Reading “${name}”: ${fmtBytes(done)}${total > 0 ? ` of ${fmtBytes(total)}` : ''}`), { fresh: state.convs?.length === 0 });
  if (!copy) throw new Error('the backup could not be read');
  try {
    return { parsed: await readBackupFile(copy), copy };
  } catch (e) {
    copy.drop();
    throw e;
  }
}
/** What a fresh start made by itself (the first characters, you, the snippets) gives way to the backup's of the same id. */
const freshGivesWay = (now, b) => {
  const s = { ...now };
  for (const k of ['personas', 'userPersonas', 'snippets', 'skills']) s[k] = (now[k] || []).filter((x) => !(b[k] || []).some((y) => y.id === x.id));
  return s;
};
/** Merge the newest backup in the folder into this phone (chats: newer copy wins; memories: newer edit wins; nothing is deleted).
 * lost: this phone's database was emptied (lostdata.js; every: how often automatic backups were made; kept: the settings here are the phone's own still). → true once it is merged */
async function syncNow({ lost = false, every = 'off', kept = false } = {}) {
  const c = cfg();
  if (!c.folder) return;
  if (hooks.moveRuns?.()) return toast(hooks.moveFirst, 6000);
  if (hooks.restoreRuns?.()) return toast(RESTORE_FIRST, 6000);
  const btn = $('#ab-sync');
  btn.disabled = true;
  syncing = true;
  try {
    let timer;
    const late = new Promise((_, no) => (timer = setTimeout(() => no(new Error('the folder does not answer')), LIST_MS)));
    const names = oursIn(await Promise.race([listing(c.folder), late]).finally(() => clearTimeout(timer))).map((e) => e.name).filter((n) => n !== current?.name).reverse();
    if (!names.length) return toast('No backup found in that folder yet');
    // the newest one that opens: a broken one is said, not the end of it
    let name;
    let got = null;
    const marks = readMarks();
    let bad = c.error === CUT || wasCut(marks) ? `${CUT}.` : '';
    let broken = 0;
    for (name of names) {
      try {
        const one = await openBackup(c.folder, name);
        // after a loss: one of the empty app may be the newest (automatic backups turned on again before anything was merged)
        if (lost && !one.parsed.data.conversations?.length) {
          one.copy?.drop();
          continue;
        }
        got = one;
        break;
      } catch (e) {
        if (e.code === 'NOROOM') return void alert(e.message); // (nothing is wrong with the backup, decision 751)
        if (bad && has(marks.writing, c.folder.uri, name)) continue; // the cut one: said already
        if (!broken) bad = `${bad} “${name}” does not open (${e.message}).`.trim();
        broken++;
      }
    }
    if (!got && lost && !broken) return toast('No backup with chats found in that folder', 6000);
    if (!got) throw new Error(broken > 1 ? `none of the ${broken} backups opens. ${bad}` : bad);
    const { parsed, copy } = got;
    render();
    if (!confirm(`${bad ? `${bad} This is the newest one that opens:\n\n` : ''}Merge “${name}” (${parsed.data.conversations?.length || 0} chats, ${parsed.data.settings?.memories?.length || 0} memories) into this phone?\n\nNewer copies win; nothing here is deleted.`) || !(await fitsHere(parsed, 'merge'))) return void copy?.drop();
    if (hooks.restoreRuns?.() || hooks.moveRuns?.()) { // begun while the backup was read
      copy?.drop();
      return void toast(hooks.restoreRuns?.() ? RESTORE_FIRST : hooks.moveFirst, 6000);
    }
    $('#ab-status').textContent = '⏳ Merging…';
    restoring = true;
    await hooks.stopBackup(); // the app starts again below: that would cut it off
    await stopForRestore(); // as Restore does (decision 650): a reply still running saved its chat over the merged one
    const { settings, stats } = await applyBackup(parsed, 'merge', lost && !kept ? freshGivesWay(state.settings, parsed.data.settings || {}) : state.settings, null, { filesToo: kept });
    if (kept) settings.autoBackup = { ...cfg(), every: cfg().every === 'off' ? every : cfg().every };
    else if (lost) {
      const b = parsed.data.settings || {};
      Object.assign(settings, { autoBackup: { ...cfg(), every: cfg().every === 'off' ? every : cfg().every }, prefs: { ...settings.prefs, ...b.prefs }, zenFreeMigrated: b.zenFreeMigrated, ...Object.fromEntries(['defaultPersonaId', 'defaultRpPersonaId', 'defaultUserPersonaId'].map((k) => [k, b[k] || settings[k]])) });
    }
    ensurePersonas(settings);
    // (not written: the chats are merged all the same, and this page still has the old ones: it must start again)
    const unsaved = await saveRestoredSettings(settings, 'merge').then(() => null, (e) => e);
    copy?.drop();
    await mergeMark.done().catch(() => {});
    if (!unsaved) hooks.halfRestored(false);
    if (unsaved) alert(`The chats were merged, but the settings, characters and memories could not be saved (${unsaved.message}). Is the phone full? Make some space and merge again.`);
    if (stats.lost > 0) alert(`Merged, but ${stats.lost} picture${stats.lost === 1 ? '' : 's'} or git histories of the backup could not be saved. Is the phone full? Make some space and merge again to get them.`);
    if (stats.damaged?.length) alert(`Merged, but ${stats.damaged.length} file${stats.damaged.length === 1 ? ' was' : 's were'} damaged in the backup and left out:\n\n${stats.damaged.slice(0, 8).join('\n')}${stats.damaged.length > 8 ? '\n…' : ''}`);
    toast(`Merged ${stats.chats} changed chat${stats.chats === 1 ? '' : 's'} – reloading…`);
    setTimeout(() => location.reload(), 700);
    return !unsaved;
  } catch (e) {
    if (e.early) restoring = false; // nothing of the backup was written, and this page has chats that are nowhere else (decision 755)
    if (restoring) {
      // some chats may be merged, and this page has them as they were: writing on in one would save the old one over it
      await mergeMark.done().catch(() => {}); // said here
      alert(`Merge failed: ${e.message}\n\nSome chats may be merged already. Nothing was deleted. Make some space if the phone is full, and merge again.\n\nThe app starts again now.`);
      return void location.reload();
    }
    render();
    toast('Merge failed: ' + e.message, 6000);
  } finally {
    btn.disabled = false;
    syncing = false;
    if (!restoring) {
      await (tidying = tidying.then(settle).catch(() => 0)); // a cut file goes
      render();
    }
  }
}
$('#ab-sync').onclick = () => syncNow();
hooks.mergeNewest = syncNow;

function due() {
  const c = cfg();
  // (abs: a last one in the future is from a wrong date on the phone)
  // (half: a restore was cut off. What is here now would push out the very backup to restore again)
  // (lost: the database was emptied and nothing is back yet: the same)
  return !!c.folder && !readMarks().half && !(hooks.dataLost?.() && !state.convs.some((x) => !x.temp)) && !!EVERY[c.every] && Math.abs(Date.now() - (c.last || 0)) >= EVERY[c.every] && !tooSoon(readMarks(), c.folder.uri, c.lastFile);
}
function check() {
  // a finished one whose mark outlived it (endOf): noted before a restore can take the settings that say so away
  if (!running && readMarks().writing.length) changeMarks((m) => m.writing.forEach((w) => (w.end = endOf(w, cfg().lastFile))));
  tellFailure();
  if (due() && !document.hidden) backupNow({ quiet: true });
}

function render() {
  const c = cfg();
  const box = $('#autobackup-box');
  if (!box) return;
  box.hidden = !canUsePhoneFolder();
  hooks.pcBackupRender?.();
  hooks.backupLine?.(); // the other "Last backup", under Export backup (739)
  $('#ab-folder').textContent = c.folder ? `📱 ${c.folder.name}` : 'No folder chosen';
  $('#ab-every').value = c.every || 'off';
  $('#ab-keep').value = String(c.keep || 5);
  $('#ab-now').hidden = !c.folder;
  $('#ab-sync').hidden = !c.folder;
  $('#ab-check').hidden = !c.folder;
  const error = readMarks().half ? HALF : !running && wasCut(readMarks()) ? CUT : c.error;
  $('#ab-status').textContent = error ? `✗ ${error}` : c.last ? `Last backup: ${new Date(c.last).toLocaleString()} (${c.lastInfo || ''})${c.note ? ` ${c.note}` : ''}${looking ? ' ⏳ Looking at the backups in the folder…' : ''}` : c.folder ? 'No backup made yet.' : '';
}
$('#ab-pick').onclick = async () => {
  try {
    const f = await pickFolder();
    if (!f) return;
    cfg().folder = f;
    changeMarks((m) => ((m.failedAt = 0), (m.told = false))); // what went wrong in the other one says nothing here
    if (cfg().every === 'off') cfg().every = 'weekly';
    saveSettings(state.settings);
    render();
    toast(`Backups will go to “${f.name}”`);
  } catch (e) {
    toast('Could not open the folder picker: ' + e.message);
  }
};
$('#ab-every').onchange = (e) => {
  cfg().every = e.target.value;
  saveSettings(state.settings);
};
$('#ab-keep').onchange = (e) => {
  cfg().keep = Number(e.target.value) || 5;
  saveSettings(state.settings);
};
$('#ab-now').onclick = () => {
  if (running) return toast('A backup is being made right now');
  if (readMarks().half) {
    if (!confirm('A restore was cut off: some chats may be the backup\'s and others this phone\'s. Back up the phone as it is, and make automatic backups again? The oldest backup in the folder may be deleted for it.')) return;
    hooks.halfRestored(false);
  }
  backupNow();
};
document.addEventListener('visibilitychange', () => !document.hidden && setTimeout(check, 3000));
setTimeout(check, 12000);
globalThis.__ocmAutoBackup = { backupNow, render }; // for tests and for the settings page
