// Does a backup fit on the phone (decision 751)? Asked before a restore changes anything, and between two chats while it runs.
import { art, conversations, kvMove, pics, pictures } from './store.js';
import { workspaceSummaries } from './sandbox.js';
import { FLOOR, easier, firstWaits, freeSpace, saveWaiting, weight } from './freeroom.js';

const MB = 1 << 20;
const fmtBytes = (n) => (n >= 1000 * MB ? `${(n / MB / 1024).toFixed(1)} GB` : `${Math.ceil(n / MB)} MB`);
/**
 * What a restore leaves free. Less on a phone that is nearly full already, so that a small backup still goes in; more for Replace,
 * which may have to take back all it has written (measured with a small database: that takes up to 24 MB more for a moment). back: about how much that is.
 */
export const restOf = (free, back = 0) => Math.max(FLOOR + Math.max(0, Math.min(40 * MB, back, (free - FLOOR) / 2)), Math.min(64 * MB, free / 2));

/**
 * What a restore writes, in bytes: { least, most }. heads: the chats here (id, updatedAt); pics, made, art, kv: the ids of the pictures and git histories here;
 * ws: id → { n, size } of the files here.
 * most: half as much again for the texts (measured: 0.6 to 1.8 bytes a letter, the last with many small chats, while it tidies up). For Replace a chat's
 * files count once too, the new ones take the place of the old, which are put aside until the end; but not where
 * the backup has as many files of the same size together: only what differs is written, and this phone's own backup “may not fit” although it did.
 * least: only what is not here at all, as small as it is in the zip.
 */
export function restoreNeed({ data, sizes, art: arts = {} }, mode, { heads, pics: have, made, art: drawn = new Set(), kv = new Set(), ws = new Map() }) {
  const here = new Map(heads.map((c) => [c.id, c]));
  const list = data.conversations || [];
  const shrunk = Math.min(1, sizes.json.comp / Math.max(1, sizes.json.plain));
  const replace = mode === 'replace';
  let most = 1.5 * weight(data.settings);
  for (const [id, url] of Object.entries(arts)) if (replace || !drawn.has(id)) most += weight(url);
  for (const [k, n] of Object.entries(sizes.kv)) if (replace || !kv.has(decodeURIComponent(k))) most += n;
  let least = 0;
  const seen = new Set();
  const files = (id, old) => {
    const s = !seen.has(id) && sizes.ws[id];
    seen.add(id);
    const is = replace && ws.get(id);
    if (!s || (is && is.n === s.n && is.size === s.plain)) return;
    most += s.plain;
    if (!old) least += s.comp;
  };
  for (const c of list) {
    const cur = here.get(c.id);
    if (!replace && cur && (cur.updatedAt || 0) >= (c.updatedAt || 0)) continue;
    const text = weight(c);
    most += 1.5 * text;
    if (!cur) least += text * shrunk;
    files(c.id, cur);
    if (c.workspace) files(c.workspace, true); // (whether that one is here is not looked up)
  }
  for (const w of data.settings?.workspaces || []) if (w?.id) files(w.id, true);
  for (const [id, n] of Object.entries(sizes.pics)) if (!have.has(id)) (most += n), (least += n);
  for (const n of Object.entries(sizes.history).filter(([f]) => !made.has(f)).map((x) => x[1])) most += n;
  return { least, most };
}

/** → null: go on; { no } it surely does not fit; { ask } it may not. free 0: not known, never a reason. */
export function roomAnswer(free, { least, most }, mode) {
  if (!free) return null;
  const needed = (f) => most + Math.min(200 * MB, most / 10) + restOf(f, mode === 'replace' ? most : 0);
  let need = needed(free);
  if (free >= need) return null;
  for (let n = 0; n < 12; n++) need = needed(need); // with so much free it is enough: more is left free when there is more (you made the room it named, and it asked again)
  const tip = 'Settings › Storage shows what can go.';
  if (least > free - FLOOR) return { no: `This backup does not fit on the phone. Nothing was changed.\n\nFree: ${fmtBytes(free)}\nNeeded: about ${fmtBytes(need)}\n\nWhat to do: make ${fmtBytes(need - free)} more room, then restore again. ${tip}` };
  const stop = mode === 'replace' ? 'the restore stops before the phone is full, and this phone’s chats stay' : 'the merge stops before the phone is full. Some chats are merged then, and nothing is deleted';
  return { ask: `This backup may not fit on the phone.\n\nFree: ${fmtBytes(free)}\nNeeded: up to ${fmtBytes(need)}\n\nIf it does not fit, ${stop}. ${tip}\n\n${mode === 'replace' ? 'Restore' : 'Merge'} anyway?` };
}

/** Before anything of this phone is touched. → false: it does not fit, or you said no (and it was said) */
export async function fitsHere(parsed, mode) {
  if (firstWaits()) await saveWaiting(); // (there may be room by now)
  const free = await freeSpace();
  if (firstWaits()) return void alert(`The phone is almost full (${fmtBytes(free)} free), so nothing can be saved. Nothing was changed.\n\nWhat to do: make ${fmtBytes(Math.max(8 * MB, FLOOR + 8 * MB - free))} more room, then restore again. Settings › Storage shows what can go.`) || false;
  if (!free || !parsed.sizes) return true;
  let need;
  try {
    const [heads, p, h, a, kv, ws] = [await conversations.heads(), await pics.keys(), parsed.history ? await pictures.list() : [], await art.keys(), await kvMove.keys(), mode === 'replace' ? await workspaceSummaries() : []];
    const ids = new Set(h.flatMap((r) => [r.id, r.from]));
    need = restoreNeed(parsed, mode, { heads, pics: new Set(p), made: new Set((parsed.history?.pictures || []).filter((r) => ids.has(r.id)).map((r) => r.file)), art: new Set(a), kv: new Set(kv), ws: new Map(ws.map((x) => [x.id, x])) });
  } catch (e) {
    console.warn('restore: how big it is', e);
    return true; // not known: as before
  }
  parsed.rest = restOf(free, mode === 'replace' ? need.most : 0);
  const a = roomAnswer(free, need, mode);
  if (a?.no) alert(a.no);
  return !a || (!a.no && confirm(a.ask));
}

const ask = async (rest, bytes, times) => {
  let left = 0;
  // (Chromium takes up to 14 MB for a moment while it tidies up: a second later they are free again)
  for (let n = 1; ; n++) {
    left = await freeSpace();
    if (!left || left - bytes >= rest || n >= times) break;
    await new Promise((r) => setTimeout(r, 700));
  }
  return left;
};
/**
 * While a restore runs: → room(bytes about to be written), which throws when they would leave less than rest. Android is asked every
 * 8 MB or 2 seconds. Each save's own look (noRoom) is easier until the start that follows: what is left here is for the settings and the old chats.
 */
export async function roomWatch(rest = 0) {
  let left = await freeSpace();
  if (!left) return async () => {};
  rest ||= restOf(left);
  easier();
  let at = Date.now();
  let since = 0;
  let times = 4; // (waited for once: with a thousand pictures left it was 3 seconds for each)
  return async (bytes) => {
    if (since > 8 * MB || Date.now() - at > 2000 || (left && left - bytes < rest)) [left, at, since] = [await ask(rest, bytes, times), Date.now(), 0];
    times = left && left - bytes < rest ? 1 : 4;
    if (times === 1) throw new Error(`the phone is almost full (${fmtBytes(left)} free, and the next part has about ${fmtBytes(bytes)})`);
    since += bytes;
    if (left) left = Math.max(1, left - bytes);
  };
}
