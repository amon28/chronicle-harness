// “Check a backup” (decision 741): who reads what. On the phone Android unpacks every file and compares the checksums (ZipCheck.java), and
// a worker looks at what is in it (backupinspect.js); a computer does both itself with its own copy (pc-files.py). Each → a report (backupinspect.js).
import { joinChecked } from './backupinspect.js';
import { pcCall, pcHealth } from './pcfiles.js';
import { checkPhoneZip, readPhoneAt } from './phonefolder.js';

export const CHECK_VERSION = 14; // the first pc-files.py that can check one
const stopped = () => Object.assign(new Error('Stopped'), { stopped: true });

/** o: { file } or { size, read(at, len) → base64 }, and verify */
function inspect({ read, ...o }, { onProgress, signal } = {}) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(stopped());
    const w = new Worker(new URL('./backupcheck.worker.js', import.meta.url), { type: 'module' });
    const end = (f, v) => (w.terminate(), signal?.removeEventListener('abort', stop), f(v));
    const stop = () => end(no, stopped());
    signal?.addEventListener('abort', stop, { once: true });
    w.onmessage = ({ data: m }) => {
      if (m.progress) onProgress?.(m.progress.done / Math.max(1, m.progress.total));
      else if (m.read) read(m.read.at, m.read.len).then((data) => w.postMessage({ type: 'data', id: m.read.id, data }), (e) => w.postMessage({ type: 'data', id: m.read.id, error: String(e?.message || e) }));
      else if (m.error) end(no, new Error(m.error));
      else if (m.report) end(ok, m.report);
    };
    w.onerror = (e) => end(no, new Error(e?.message || 'the check stopped'));
    w.postMessage(o);
  });
}

/** A File of the browser's own picker. onProgress(0 to 1) */
export const checkFile = (file, o) => inspect({ file, verify: true }, o);

/** folder + path, or a picked file ({ file }, path ''). onProgress(0 to 1) */
export async function checkOnPhone(folder, path, { onProgress, signal } = {}) {
  let c;
  const left = new Promise((_, no) => signal?.addEventListener('abort', () => no(stopped()), { once: true })); // Stop is heard at once, also while Android still opens the file
  try {
    c = await Promise.race([checkPhoneZip(folder, path, { signal, onProgress: (done, total) => onProgress?.((done / Math.max(1, total)) * 0.9) }), left]);
  } catch (e) {
    if (signal?.aborted) throw stopped();
    if (/start only|read at a place/.test(e.message)) throw new Error('This file cannot be read where it is: its app (a cloud?) only gives it from its start on. Copy it to the phone’s own storage and check that copy');
    throw e;
  }
  onProgress?.(0.9);
  // (its last tenth: the chats are looked at)
  const r = await inspect({ size: c.size, read: (at, len) => readPhoneAt(folder, path, at, len) }, { signal, onProgress: () => onProgress?.(0.95) });
  return joinChecked(r, c);
}

/** One on a computer: it reads its own copy, nothing comes over the network but the report. */
export async function checkOnPc(pc, path, { onProgress, signal } = {}) {
  const ask = (b) => pcCall(pc, '/backups/check', b, { timeoutMs: 20000 });
  const { version } = await pcHealth(pc);
  if (version < CHECK_VERSION) throw new Error(oldForCheck(pc, version));
  const { id } = await ask({ path });
  let missed = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw stopped();
      let r;
      try {
        r = await ask({ id });
        missed = 0;
      } catch (e) {
        if (e.status || ++missed > 5) throw e; // (the Wi-Fi may be gone for a moment)
        await new Promise((ok) => setTimeout(ok, 1000));
        continue;
      }
      if (r.report) return r.report;
      if (r.error) throw new Error(`${pc.name}: ${r.error}`);
      onProgress?.(r.read / Math.max(1, r.size));
    }
  } catch (e) {
    ask({ id, stop: true }).catch(() => {});
    throw e;
  }
}
export const oldForCheck = (pc, version) => `pc-files.py on ${pc.name} is version ${version || 'unknown'}: checking a backup there needs version ${CHECK_VERSION}`;
