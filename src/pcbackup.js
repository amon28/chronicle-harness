// The automatic backup, also on a computer (decision 737). Off until switched on. What was made and checked goes to the chosen
// computer when it answers; the newest 3 stay there. pc-files.py deletes only what it received itself from this phone and what is
// unchanged since (do_thin), and only what this phone names: `sent` below.
// Kept in localStorage and left out of backups and moves (movedata.js), the switch too: on a second phone it is off until
// somebody switches it on there, and that phone gets a word of its own, so that neither touches the other's.
import { httpRequest } from './api.js';
import { randomHex, usbNow, wayOf, wayTo } from './pccable.js';
import { pcCall } from './pcfiles.js';
import { canSendPhoneFile, cannotSendTo, sendingIsMetered, sendPhoneFile } from './pcsend.js';

const KEY = 'ocm.backupPc';
export const GAP_MS = 10 * 60e3; // so long it is not asked again whether the computer is there
const MOST_TRIES = 5; // of a copy that began and broke off; then it waits for the next backup, or for you
let unsaved = null; // when localStorage is full

const MISSED = 3; // so many backups in a row that did not get there are told
/**
 * { on, pc: its id ('' = none chosen: nothing is copied), dir, owner, waiting: { uri, name, size, missing: how many pictures, sum? } | null,
 * tries, at: when it was last tried, why, last: { at, pc, name, size, missing }, sent: [{ pc, path, size, sha256, maybe: it is not known whether it got there; never counted as a copy, only named to do_thin }],
 * missed: backups in a row that were not copied, since: when the first of them was made, told }
 */
export function readPcBackup() {
  let s = unsaved;
  try {
    s ||= JSON.parse(globalThis.localStorage.getItem(KEY));
  } catch {
    /* nothing kept, or damaged: off */
  }
  s = s && typeof s === 'object' ? s : {};
  return {
    on: !!s.on, pc: String(s.pc || ''), dir: String(s.dir || ''), owner: /^[0-9a-f]{32}$/.test(s.owner) ? s.owner : '',
    waiting: s.waiting?.uri && s.waiting.name ? s.waiting : null, tries: Number(s.tries) || 0, at: Number(s.at) || 0, why: String(s.why || ''),
    last: s.last?.at ? s.last : null, missed: Number(s.missed) || 0, since: Number(s.since) || 0, told: !!s.told, sent: (Array.isArray(s.sent) ? s.sent : []).filter((x) => x?.path && x.sha256),
  };
}
export function changePcBackup(fn) {
  const s = readPcBackup();
  fn(s);
  s.owner ||= randomHex();
  s.sent = s.sent.slice(-50);
  try {
    globalThis.localStorage.setItem(KEY, JSON.stringify(s));
    unsaved = null;
  } catch {
    unsaved = s;
  }
  return s;
}

const base = (path) => path.split('/').pop().replace(/-\d\.zip$/, '.zip'); // (-2: the name was taken there)
/** This backup's copy on the chosen computer, as far as this phone knows. */
export const copyOf = (s, file) => known(s, file).find((f) => !f.maybe);
const known = (s, file) => s.sent.filter((f) => f.pc === s.pc && f.size === file.size && base(f.path) === file.name);
/**
 * Only the newest waits: a computer that was away for a month gets one backup, not thirty. file.stats or file.picturesUnread: pictures
 * that could not be read are missing in it. One that was copied before keeps its SHA-256: if it is there, it is not sent again.
 */
export const queueBackup = (file) =>
  changePcBackup((s) => {
    if (!s.on || !s.pc) return;
    const sum = (copyOf(s, file) || known(s, file)[0])?.sha256;
    Object.assign(s, { waiting: { uri: file.uri, name: file.name, size: file.size, missing: file.stats?.picturesUnread || file.picturesUnread || 0, ...(sum ? { sum } : {}) }, tries: 0, at: 0, why: '' });
  });
/** A backup was made: it counts as missed until one is copied. */
export const countBackup = () => changePcBackup((s) => s.on && s.pc && Object.assign(s, { missed: s.missed + 1, since: s.missed ? s.since : Date.now() }));
/** What to say once when 3 in a row did not get there, or ''. Not again until one did. */
export function missedNotice(name, date) {
  const s = readPcBackup();
  if (!s.on || !s.pc || s.told || s.missed < MISSED) return '';
  changePcBackup((x) => (x.told = true));
  return `The copy of your backups to ${name || s.last?.pc || 'your computer'} has not worked since ${date(s.since)}. Settings › Data › Automatic backup says why.`;
}

/** The folder on the computer unless another is given: in the first one it shares. */
export const defaultDir = (pc) => (pc?.folders?.[0] ? `${pc.folders[0]}/Chronicle backups` : '');

let going = null; // { stop }
export const copyRuns = () => !!going;
let halted = false; // stopped: also while only the older ones are tidied, nothing new is begun
export const stopPcCopy = () => {
  halted = true;
  going?.stop.abort();
};

/** copyOne, and then what was made while it went: that one found the way taken. */
export async function copyWaiting(o = {}) {
  if (!going) halted = false;
  for (let { now } = o; ; now = true) {
    const was = readPcBackup().waiting?.name;
    const r = await copyOne({ ...o, now });
    const next = readPcBackup().waiting?.name;
    if (r === null || halted || !next || next === was) return !!r;
  }
}
/**
 * Sends what waits, if there is something and it is time for it. now: you asked for it, or a new backup was just made.
 * onStep(text) while it goes; onThere(name of the computer): nothing was sent, it was there already. → true: it is there; null: it is not to go on (stopped, or not begun).
 */
async function copyOne({ pcs = [], now = false, onStep, onThere } = {}) {
  let s = readPcBackup();
  const w = s.waiting;
  if (going || !s.on || !s.pc || !w) return null;
  if (!now && (s.tries >= MOST_TRIES || Math.abs(Date.now() - s.at) < GAP_MS)) return null;
  const pc = pcs.find((p) => p.id === s.pc);
  const mine = (going = { stop: new AbortController() });
  const same = (x) => x.waiting?.name === w.name && x.waiting.uri === w.uri;
  const not = (why) => (changePcBackup((x) => same(x) && (x.why = why)), false);
  let began = false;
  try {
    if (!pc) return not('that computer is not connected here any more. Choose another one');
    if (pc.enabled === false) return not(`${pc.name} is paused under Files on my PC`);
    if (!canSendPhoneFile()) return not('that needs the Android app');
    // first of all: nothing at all goes out over mobile data. The cable costs none
    if (await sendingIsMetered()) {
      const usb = usbNow();
      if (!wayOf(pc) && (usb.connected || usb.nets.length)) await wayTo(globalThis.__ocmPcHttp || httpRequest, pc, true).catch(() => null);
      if (!wayOf(pc)) return not('it waits for Wi-Fi that costs nothing, or for the cable');
    }
    changePcBackup((x) => (x.at = Date.now()));
    const no = await cannotSendTo(pc);
    if (no) return not(no);
    const dir = (s.dir || defaultDir(pc)).replace(/\\/g, '/').replace(/\/+$/, '');
    if (!dir) return not('no folder on the computer is given');
    const send = (path) => {
      const step = ({ sent, total, checking }) => onStep?.(checking === undefined ? `Copying to ${pc.name}: ${Math.floor((sent / Math.max(1, total)) * 100)} %` : `Comparing on ${pc.name}: ${Math.floor(checking * 100)} %`);
      onStep?.(`Copying to ${pc.name}…`);
      return sendPhoneFile(pc, {
        folder: { uri: w.uri }, path: w.name, to: path, owner: s.owner, partial: w.missing > 0, backup: false, free: true, signal: mine.stop.signal,
        onProgress: (p) => ((began = true), step(p)),
        onSum: (sum, size) => {
          if (w.size > 0 && size !== w.size) throw Object.assign(new Error(`the file in the phone's folder has ${size} bytes, not the ${w.size} that were written`), { final: true });
          // the answer to it can be lost: named to do_thin all the same, so that it goes when its turn comes
          changePcBackup((x) => {
            if (same(x)) x.waiting.sum = sum;
            x.sent = [...x.sent.filter((f) => f.pc !== pc.id || f.path !== path), { pc: pc.id, path, size, sha256: sum, maybe: true }];
          });
        },
      });
    };
    let got;
    let path;
    let was = false;
    for (let i = 1; !got; i++) {
      path = `${dir}/${i > 1 ? w.name.replace(/\.zip$/, `-${i}.zip`) : w.name}`;
      try {
        got = await send(path);
      } catch (e) {
        const there = e.answer?.same; // never over a file that is there. Only: is it this very backup, whose last answer did not get here?
        if (there && w.sum && there.sha256 === w.sum) (got = there), (was = true);
        else if (e.status !== 409 || !e.answer || !('same' in e.answer) || i >= 9) throw e;
      }
    }
    s = changePcBackup((x) => {
      x.sent = [...x.sent.filter((f) => f.pc !== pc.id || f.path !== path), { pc: pc.id, path, size: got.size, sha256: got.sha256 }];
      x.last = { at: Date.now(), pc: pc.name, name: path.split('/').pop(), size: got.size, missing: w.missing || 0, ...(got.sent < got.size ? { sent: got.sent } : {}) }; // sent: the rest was in the last one there
      Object.assign(x, { missed: 0, since: 0, told: false });
      if (same(x)) Object.assign(x, { waiting: null, tries: 0, why: '' });
    });
    if (was) onThere?.(pc.name);
    await thin(pc, s).catch(() => {}); // the next copy tries it again
    return true;
  } catch (e) {
    if (e.stopped) return not('it was stopped') || null;
    if (e.metered) return not('it waits for Wi-Fi that costs nothing, or for the cable');
    const refused = !e.away && e.status !== undefined;
    if (began || refused || e.final) changePcBackup((x) => same(x) && x.tries++); // (not there at all: that costs nothing, and is no try)
    return not(!began && e.away ? `${pc.name} was not reachable` : String(e.message || e).replace(/\.$/, ''));
  } finally {
    going = null;
  }
}

/** Only after a new copy is there and compared equal: the older ones than the newest 3 go. The computer decides, see do_thin. */
async function thin(pc, s) {
  const files = s.sent.filter((f) => f.pc === pc.id);
  const r = await pcCall(pc, '/backups/thin', { owner: s.owner, files: files.map(({ path, size, sha256 }) => ({ path, size, sha256 })) }, { timeoutMs: 600000 });
  // deleted, gone, or not ours any more (you changed it): never named again
  const over = new Set([...(r.deleted || []), ...(r.gone || []), ...(r.kept || []).filter((k) => !k.again).map((k) => k.path)]);
  changePcBackup((x) => (x.sent = x.sent.filter((f) => f.pc !== pc.id || !over.has(f.path))));
}

/** The words under the switch. date: how a time is written. */
export function pcBackupState(s, { size, date }) {
  if (!s.on) return '';
  const last = s.last ? `Last copy: ${date(s.last.at)} on ${s.last.pc} (${s.last.name}, ${size(s.last.size)}, compared${s.last.sent >= 0 ? `; ${size(s.last.sent)} of it had to be sent` : ''}).${s.last.missing ? ` ⚠ ${s.last.missing === 1 ? 'A picture' : `${s.last.missing} pictures`} could not be read on the phone and ${s.last.missing === 1 ? 'is' : 'are'} missing in it.` : ''}` : 'No copy made yet.';
  if (!s.pc) return 'Choose a computer: nothing is copied before that.';
  if (!s.waiting) return s.why ? `${last} ✗ ${s.why}.` : s.last ? last : `${last} The next backup is copied, or tap “Copy now”.`;
  const when = s.tries >= MOST_TRIES ? `It broke off ${s.tries} times: not tried again before the next backup, or “Copy now”.` : 'Tried again when you open the app, or when the computer is on the cable.';
  return `${last} ${s.why ? `✗ The newest backup is not copied: ${s.why}. ${when}` : 'The newest backup waits to be copied.'}`;
}
