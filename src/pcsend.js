// A file from a phone folder straight to a computer (decision 735): Android reads it a piece at a time and sends each one
// from there (FileSender.java), pc-files.py adds them to a temporary file, and gives it its name only when size and
// SHA-256 are the same on both sides. Nothing of it passes through the page, and there is no second copy on the phone.
// Used by pc_write from_phone and by the copy of an automatic backup (pcbackup.js).
import { sendImpl } from './phonefolder.js';
import { pcCall, pcHealth } from './pcfiles.js';
import { wayOf } from './pccable.js';

export const SEND_VERSION = 13; // the first pc-files.py that has /put
const FIRST = 1 << 20; // the first piece; the next ones double while they go quickly
const MOST = 8 << 20; // FileSender.MOST
const LEAST = 128 << 10; // on a very slow line
const QUICK_MS = 3000;
const PIECE_MS = 120000;
const TAIL_MOST = 12 << 20; // the end of a backup with its list; one that is longer is not compared
const SKIM = 64 << 20; // so much is asked for in one question (RUN_MOST in pc-files.py)
const AWAY_MS = 60000; // so long the connection may be gone (another Wi-Fi, the cable pulled) before it is given up

export const canSendPhoneFile = () => typeof sendImpl()?.sendOpen === 'function';
/** Would sending now use mobile data, or a Wi-Fi marked as metered? The same rule as for downloads (DownloadNet.java). */
export const sendingIsMetered = async () => !!(await sendImpl()?.sendNet?.())?.metered;
export const oldCopy = (pc, version) => `pc-files.py on ${pc.name} is ${version ? `version ${version}` : 'an old version'}, and this needs version ${SEND_VERSION} – copy the new scripts/pc-files.py to the computer and start it again (its settings stay)`;

const stopped = () => Object.assign(new Error('Stopped'), { stopped: true });
/** Goes on as soon as signal ends it, whatever p does. */
const orStop = (p, signal) => {
  if (!signal) return p;
  if (signal.aborted) return Promise.reject(stopped());
  let off;
  return Promise.race([p, new Promise((_, no) => signal.addEventListener('abort', (off = () => no(stopped())), { once: true }))]).finally(() => signal.removeEventListener('abort', off));
};
const nap = (ms, signal) => orStop(new Promise((ok) => setTimeout(ok, ms)), signal);

/** Again while the computer does not answer, for AWAY_MS; what it answers, also a no, counts at once. Each step can be done twice. */
async function sure(signal, work, enough = () => false) {
  let end = 0;
  for (let wait = 500; ; wait = Math.min(wait * 2, 8000)) {
    try {
      return await orStop(work(), signal);
    } catch (e) {
      end ||= Date.now() + (globalThis.__ocmPcAwayMs ?? AWAY_MS);
      if (e.stopped || e.status || e.final || enough() || Date.now() >= end) throw e;
    }
    await nap(wait, signal);
  }
}

/** A piece, or a part of it, as a request body (pcCall): signed by its SHA-256, sent by Android. late(): it took too long. */
const pieceBody = (native, id, sha256, pc, free, part, late) => ({
  sha256,
  async post(url, { headers, timeoutMs, signal }) {
    const cut = new AbortController(); // too slow, or the cable was pulled
    let slow = false;
    const timer = setTimeout(() => ((slow = true), cut.abort()), timeoutMs);
    signal?.addEventListener('abort', () => cut.abort(), { once: true });
    if (signal?.aborted) cut.abort();
    const way = wayOf(pc);
    try {
      // the USB cable costs no mobile data, whatever else the phone is on
      const r = await orStop(native.sendPost({ id, url, headers, timeoutMs, free: free && !(way && url.startsWith(way.url + '/')), ...part }), cut.signal);
      return r.status === 401 && !r.body ? { ...r, body: '{"again":true}' } : r; // Android gives no body with a 401: its session may only be too old
    } catch (e) {
      if (e.code === 'METERED') throw Object.assign(e, { final: true, metered: true });
      if (slow || /timed? ?out/i.test(e.message)) late();
      if (!e.stopped) throw e;
      native.sendCancel({ id });
      throw new Error('Request timed out');
    } finally {
      clearTimeout(timer);
    }
  },
});

/** Is it only the line that is slow, or is the computer gone (asleep)? One that is gone is waited for as in sure(). */
const answers = (pc, signal) =>
  sure(signal, () => pcHealth(pc)).then(
    () => true,
    (e) => {
      if (e.stopped) throw e;
      return false;
    },
  );

/** The piece that was read last (p) goes to `at`; one that takes too long goes on in smaller parts. → how big a part got through */
async function sendPiece(native, pc, { id, src, p, at, free, signal }) {
  let part = p.length;
  for (let off = 0; off < p.length; ) {
    const n = Math.min(part, p.length - off);
    let slow = false;
    const all = n === p.length;
    const sha256 = all ? p.sha256 : (await orStop(native.sendPart({ id: src, from: off, length: n }), signal)).sha256;
    const body = pieceBody(native, src, sha256, pc, free, all ? {} : { from: off, length: n }, () => (slow = true));
    try {
      await sure(signal, () => pcCall(pc, `/put/piece?id=${id}&at=${at + off}`, body, { timeoutMs: globalThis.__ocmPcPieceMs || PIECE_MS }), () => slow && n > LEAST);
      off += n;
    } catch (e) {
      const have = e.status === 409 ? e.answer?.have - at : 0; // the bigger part had got there after all
      if (have > off && have <= p.length) off = have;
      else if (slow && !e.stopped && !e.status && !e.final && n > LEAST && (await answers(pc, signal))) part = Math.max(LEAST, Math.ceil(n / 4));
      else throw e;
    }
  }
  return part;
}

/**
 * Which long stretches of a new backup may be in the last one on that computer (decision 740): [[at, n]]. Only a guess, each is asked
 * for with its SHA-256; [] when either side cannot do it, or anything goes wrong: then all of it is sent, as before.
 */
async function planOf(native, pc, id, src, signal) {
  if (typeof native.sendTail !== 'function') return [];
  try {
    const { data } = await orStop(native.sendTail({ id: src.id, most: TAIL_MOST }), signal);
    if (!data) return [];
    const { runs } = await orStop(pcCall(pc, '/put/plan', { id, end: data }, { timeoutMs: 600000 }), signal);
    let end = 0;
    return (Array.isArray(runs) ? runs : []).filter(([at, n]) => Number.isSafeInteger(at) && Number.isSafeInteger(n) && at >= end && n > 0 && at + n <= src.size && ((end = at + n), true));
  } catch (e) {
    if (e.stopped) throw e;
    return [];
  }
}

/** What became of one whose last answer was lost: pc-files.py knows it for 10 minutes. → its answer to /put/done, or null */
export const whatBecame = (pc, id, ms = 8000) => Promise.race([pcCall(pc, '/put/drop', { id }, { timeoutMs: ms }).catch(() => null), new Promise((ok) => setTimeout(ok, ms, null))]);

/**
 * folder + path (on the phone) → `to` (on the computer).
 * had: what is at `to` now as /stat says ({ size, mtime } or null): if it is another file by the end, nothing is replaced.
 * agreed: the size the user was told; another one by now is not sent.
 * owner: it is an automatic backup of this phone (pcbackup.js): never over another file; partial: pictures are missing in it. free: not over mobile data.
 * onProgress({ sent, total, checking }) – total 0: not known; checking: the part the computer has compared, 0 to 1. onSum(sha256, size):
 * before the computer is asked to compare.
 * What the computer has already in its last backup of this phone is not sent (planOf); sent: how many bytes were.
 * → { size, sha256, sent, backup, backup_error, link_to, same: it was there already, unsized: the folder did not say how big it is }, or throws;
 * then nothing has changed on the computer – or, with .unknown (the id to ask with, whatBecame), nobody knows: it was comparing when
 * the connection ended.
 */
export async function sendPhoneFile(pc, { folder, path, to, had, agreed = 0, owner = '', partial = false, backup = true, free = false, signal, onProgress, onSum }) {
  const native = sendImpl();
  const opening = native.sendOpen({ uri: folder.uri, path });
  const src = await orStop(opening, signal).catch((e) => {
    if (e.stopped) opening.then((s) => native.sendClose({ id: s.id }), () => {}); // a cloud's folder can take long to open it
    throw e;
  });
  try {
    const total = src.size >= 0 ? src.size : 0;
    if (agreed > 0 && src.size >= 0 && src.size !== agreed) throw Object.assign(new Error(`${path} is another size on the phone now (${src.size} bytes) than when it was looked at (${agreed})`), { final: true });
    // (owner: the file of that name may have to be read there first)
    const putting = pcCall(pc, '/put', { path: to, size: src.size >= 0 ? src.size : null, mkdirs: true, backup, ...(owner ? { owner, partial } : had === undefined ? {} : { had }) }, owner ? { timeoutMs: 600000 } : {});
    const { id, plan } = await orStop(putting, signal).catch((e) => {
      if (e.stopped) putting.then((r) => whatBecame(pc, r.id), () => {});
      throw e;
    });
    let there = null; // its answer, should it come after Stop
    let lost = false; // a question to compare got no answer: it may have been the last one, and the file is in its place
    try {
      let at = 0;
      let sent = 0;
      let most = FIRST;
      let sum;
      const read = (p) => orStop(p, signal).catch((e) => Promise.reject(Object.assign(e, { final: true })));
      let runs = plan ? await planOf(native, pc, id, src, signal) : [];
      let misses = 0;
      const again = []; // [at, n] that was read already, and is not on the computer after all
      for (;;) {
        while (runs.length && runs[0][0] + runs[0][1] <= at) runs.shift();
        const run = runs[0];
        if (!again.length && run && run[0] <= at) {
          if (free && !wayOf(pc) && (await sendingIsMetered())) throw Object.assign(new Error('only mobile data is there'), { final: true, metered: true });
          const n = Math.min(SKIM, run[0] + run[1] - at);
          const { sha256 } = await read(native.sendSkim({ id: src.id, length: n }));
          if ((await sure(signal, () => pcCall(pc, '/put/have', { id, at, n, sha256 }, { timeoutMs: 600000 }))).same) {
            at += n;
            onProgress?.({ sent: at, total: Math.max(total, at) });
            continue;
          }
          again.push(at, n);
          if (++misses > 1) runs = []; // the old one there is not what it was: no more questions
        }
        const [from, left] = again;
        const p = await read(left ? native.sendAgain({ id: src.id, at: from, length: Math.min(most, left) }) : native.sendNext({ id: src.id, most: run && run[0] > at ? Math.min(most, run[0] - at) : most }));
        if (left) again.splice(0, 2, ...(left > p.length ? [from + p.length, left - p.length] : []));
        if (p.done) {
          sum = p;
          break;
        }
        const began = Date.now();
        const got = await sendPiece(native, pc, { id, src: src.id, p, at, free, signal });
        at += p.length;
        sent += p.length;
        if (got < p.length) most = got;
        else if (Date.now() - began < QUICK_MS) most = Math.min(MOST, most * 2);
        else most = Math.max(Math.min(most, FIRST), most / 2);
        onProgress?.({ sent: at, total: total && Math.max(total, at) });
      }
      onSum?.(sum.sha256, at);
      for (;;) {
        const r = await sure(signal, async () => {
          const was = lost;
          lost = true;
          try {
            const a = await pcCall(pc, '/put/done', { id, size: at, sha256: sum.sha256 }, { timeoutMs: 600000 });
            lost = false;
            if (a.done) there = a;
            return a;
          } catch (e) {
            if (e.status) lost = was && e.status !== 409 && e.status !== 507; // (410: it was started again meanwhile, and does not know)
            throw e;
          }
        });
        if (r.done) return { ...same(r, at, sum.sha256), sent, unsized: src.size < 0 };
        onProgress?.({ sent: at, total: at, checking: r.checked / Math.max(1, r.size) });
      }
    } catch (e) {
      // the half file goes now. And the computer may know better what was wrong: a full disk also ends the connection
      const r = (await whatBecame(pc, id)) || there;
      if (r?.done) return { ...same(r, r.size, r.sha256), unsized: src.size < 0 }; // stopped a moment too late, or only the answer was lost: it was compared and is there
      if (lost && !r) throw Object.assign(new Error(`it is not known whether it was saved: the connection ended while ${pc.name} compared it`), { unknown: id, stopped: e.stopped });
      if (r?.why && !e.stopped && !e.final) throw Object.assign(new Error(`${pc.name}: ${r.why}`), { status: e.status || 409 });
      throw e;
    }
  } finally {
    native.sendClose({ id: src.id });
  }
}
function same(r, size, sha256) {
  if (r.changed) throw Object.assign(new Error('it was saved, but the file there was changed or deleted since'), { final: true, since: true });
  if (r.size !== size || r.sha256 !== sha256) throw Object.assign(new Error('the computer has something else than the phone sent'), { final: true });
  return r;
}

/** How big the phone's folder says the file is; -1: it does not say. */
export async function phoneFileSize(folder, path) {
  if (!canSendPhoneFile()) return -1;
  const s = await sendImpl().sendOpen({ uri: folder.uri, path });
  sendImpl().sendClose({ id: s.id });
  return s.size;
}

/** Can this computer take one? → '' or why not, in words. */
export async function cannotSendTo(pc) {
  const h = await pcHealth(pc);
  if (h.version < SEND_VERSION) return oldCopy(pc, h.version);
  if (!h.write) return `${pc.name} shares its folders read-only. pc-files.py has to be started with --write to allow saving`;
  return '';
}
