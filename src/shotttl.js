// Screenshots an agent takes to see what it is doing are temporary (decision 518, owner: "Screenshots taken by the
// agent while it worked should only be temporary and will be automatically deleted after some time. For example:
// browsing and controlling a browser it takes a screenshot to see what it do."). They are saved in the chat's files under
// output/screenshots/ (the browser tool, screenshot_page, preview_page), and the picture the model was sent is kept inside
// the message too. Both go once they are older than the time set in Settings › Data (a day by default; "keep" keeps
// them). A screenshot moved out of output/screenshots/ is a kept file like any other.

import { tailOf, versionsOf } from './versions.js';

export const SHOT_DIR = 'output/screenshots/';
const HOUR = 3600 * 1000;
/** The time a screenshot is kept, in ms (0: kept). hours: the setting. */
export const shotTtl = (hours) => (Number(hours) > 0 ? Number(hours) * HOUR : 0);
/** How the setting reads, for the agent's note: "1 day", "6 hours". */
export const ttlWords = (hours) => {
  const h = Number(hours) || 0;
  if (h <= 0) return '';
  if (h % 24 === 0) return `${h / 24} day${h === 24 ? '' : 's'}`;
  return `${h} hour${h === 1 ? '' : 's'}`;
};

/** The screenshots among these files that are past their time: [path]. files: { path: { mtime } } or [{ path, mtime }]. */
export function expiredShots(files, ttl, now = Date.now()) {
  if (!(ttl > 0)) return [];
  const list = Array.isArray(files) ? files : Object.entries(files || {}).map(([path, f]) => ({ path, mtime: f?.mtime || 0 }));
  return list.filter((f) => String(f.path).startsWith(SHOT_DIR) && (f.mtime || 0) + ttl <= now).map((f) => f.path);
}

/**
 * The pictures tool calls showed the model (browser screenshots, view_images), kept inside the messages, dropped once the
 * message is older than ttl – not while it is being written. The call keeps how many it had (imagesGone), so the prompt
 * can say they are not there any more. A reply's other versions go by their own time, and so do the messages kept with a
 * version: a message edited or retried a moment ago is young, what it put aside is not. → how many were dropped
 */
export function expireCallImages(messages, ttl, now = Date.now()) {
  if (!(ttl > 0)) return 0;
  let n = 0;
  const each = (rounds) => {
    for (const r of rounds || [])
      for (const c of r?.calls || []) {
        if (!c?.images?.length) continue;
        c.imagesGone = (c.imagesGone || 0) + c.images.length;
        n += c.images.length;
        delete c.images;
      }
  };
  const old = (at) => at > 0 && at + ttl <= now;
  const walk = (list) => {
    for (const m of list || []) {
      if (!m || typeof m !== 'object') continue;
      const due = !m.streaming && old(m.at);
      if (due) each(m.rounds);
      const shown = m.alts?.[m.altIndex ?? 0]; // the message's own place: it can share its steps with the reply being written
      for (const v of versionsOf(m)) {
        if (v === shown ? due : old(v.at || m.at)) each(v.rounds);
        walk(tailOf(v));
      }
    }
  };
  walk(messages);
  return n;
}
