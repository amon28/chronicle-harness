// The automatic backup, off the screen's thread (decision 410): it read every chat at once, turned each into JSON and
// compressed it all on the thread that draws the app – a 7.6 s freeze after pressing send, gone with auto backup off.
// Here it reads the database itself, a chat at a time, and hands the screen only finished pieces of the zip to write.
import { writeBackupZip } from './backupzip.js';
import { idbSource } from './backupsource.js';
import { DB_NAME } from './dbnames.js';

let ack = null;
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
  if (m.type === 'ack') return ack?.();
  if (m.type !== 'start') return;
  let db = null;
  try {
    db = await open();
    db.onversionchange = () => db.close(); // the app is updating its database: let it
    const r = await writeBackupZip(
      idbSource(db),
      { head: m.head, temp: m.temp || [], onProgress: (t) => self.postMessage({ progress: t }), breathe: async () => {} },
      // each piece waits until the screen has written it: the zip never piles up in memory
      (chunk) =>
        new Promise((res) => {
          ack = res;
          self.postMessage({ chunk }, [chunk.buffer]);
        }),
    );
    self.postMessage({ done: true, size: r.size, stats: r.stats });
  } catch (err) {
    self.postMessage({ error: String(err?.message || err) });
  } finally {
    db?.close();
  }
};
