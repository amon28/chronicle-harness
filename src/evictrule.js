// When does Chromium delete the app's whole database by itself because the phone is nearly full? (decision 758)
// Its own rule, the same in its source from 124 to today (storage/browser/quota: quota_settings.cc, quota_temporary_storage_evictor.cc):
// it wants 2 GB free, or a tenth of the storage if that is less. Is less free, and is the data of its pages at least half of what is
// missing, everything goes. Less data than that "would not help" and stays. So with little data the danger is a band just BELOW the
// border: 100 MB of data go with 1.9 GB free and stay with 1 GB free (and are in danger again once you make some room there, but not enough).
const MB = 1 << 20;
const WANTS = 2048 * MB;
const TENTH = 0.1;
const HALF = 0.5;
const POOL = 0.8 * 0.7; // it also deletes when its pages hold more than 56% of the whole storage, however much is free

/** How much Chromium wants to stay free, in bytes. total: the size of the storage the app's data is on; 0: not known, then the most it can be. */
export const wantsFree = (total) => (total > 0 ? Math.min(WANTS, Math.floor(total * TENTH)) : WANTS);

/**
 * used: bytes in the app's database (all that navigator.storage.estimate() counts); not known: as if it were enough. free: free bytes of the
 * phone, 0 or not known: no danger is said (none at all is 1, as in freeroom.js). total: the size of the storage.
 * → danger: it would be deleted at Chromium's next look (a save that finds no room, 5 minutes after the start, every 30 minutes).
 *   short: bytes that must become free to be safe (0: not in danger). from: with fewer free bytes than this it becomes dangerous.
 *   to: …down to this many; with still fewer it is too little data to be worth deleting (0: there is no such end).
 */
export function evictRisk({ used, free, total } = {}) {
  const from = wantsFree(total);
  const known = Number.isFinite(used) && used >= 0;
  const to = known ? Math.max(0, Math.ceil(from - used / HALF)) : 0;
  if (!(free > 0)) return { danger: false, short: 0, from, to };
  const over = total > 0 && known ? Math.max(0, used - Math.floor(total * POOL)) : 0;
  const missing = Math.max(0, from - free);
  const room = missing > 0 && !(known && used < Math.floor(missing * HALF));
  return { danger: room || over > 0, short: Math.max(room ? missing : 0, over), from, to };
}
