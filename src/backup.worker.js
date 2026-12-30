// The automatic backup, off the screen's thread (decision 410): it read every chat at once, turned each into JSON and
// compressed it all on the thread that draws the app – a 7.6 s freeze after pressing send, gone with auto backup off.
// Here it reads the database itself, a chat at a time, and hands the screen only finished pieces of the zip to write.
import { writeBackupZip } from './backupzip.js';
import { idbSource } from './backupsource.js';
import { DB_NAME } from './dbnames.js';
import { openOld } from './backupold.js';
import { b64FromBytes } from './bytes64.js';
import { askPage, farBlob } from './farblob.js';

const AHEAD = 2; // pieces on their way to the file while the next is made: the zip never piles up in memory
let away = 0;
let waits = null; // { most, go }
const written = (most) => (away <= most ? null : new Promise((go) => (waits = { most, go })));
const page = askPage((m) => self.postMessage(m)); // the last backup in the folder, read through the screen's thread: only its list and one small file
const open = () =>
  new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME);
    // no database yet: nothing is created here (the app makes it, with its stores)
    r.onupgradeneeded = () => r.transaction.abort();
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error || new Error('The app data could not be opened'));
  });

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'ack') {
    if (--away <= waits?.most) waits.go();
    return;
  }
  if (m.type === 'data') return page.answered(m);
  if (m.type !== 'start') return;
  let db = null;
  try {
    db = await open();
    db.onversionchange = () => db.close(); // the app is updating its database: let it
    const old = m.oldSize > 0 ? await openOld(farBlob(m.oldSize, page.read)) : null;
    const r = await writeBackupZip(
      idbSource(db),
      { head: m.head, temp: m.temp || [], onProgress: (t) => self.postMessage({ progress: t }), breathe: async () => {}, pieces: !!m.pieces && !!globalThis.crypto?.subtle, old },
      async (chunk) => {
        away++;
        // as Android gets it: turned into base64 here, not on the screen's thread
        if (chunk instanceof Uint8Array) {
          const b64 = b64FromBytes(chunk);
          self.postMessage({ chunk, b64 }, [chunk.buffer]);
        } else self.postMessage({ parts: chunk.map((p) => (p instanceof Uint8Array ? { b64: b64FromBytes(p), len: p.length } : p)) });
        await written(AHEAD - 1);
      },
    );
    await written(0);
    self.postMessage({ done: true, size: r.size, taken: r.taken, odd: m.oldSize > 0 && (!old || old.odd), stats: r.stats });
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  } finally {
    db?.close();
  }
};
