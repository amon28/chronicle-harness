// A scheduled task's message in the chat, read back for showing it (decision 521, owner: "can you improve this schedule
// check UI?" – a check every 7 minutes filled the screen with its whole prompt each time). The message keeps its text
// for the model; on screen it is a small card: what it is, how often, the prompt's first lines (tap for all of it).

import { WATCH_SAW } from './watches.js';

const HEAD = /^(⏰ Scheduled (task|check)|⏰ Watch|⚡ Trigger) \(([^,)]+)(?:, ([^)]*))?\): /;
// the line only the model needs (a quiet check's "answer NOTHING_NEW…")
const QUIET_NOTE = /\n*\[Quiet check: [^\]]*\]\s*$/;

/** A scheduled message's text → [{ kind: 'task' | 'check' | 'watch' | 'trigger', id, when, prompt, detail }], or null. */
export function schedParts(text) {
  const t = String(text || '');
  if (!HEAD.test(t)) return null;
  // several tasks due at once arrive as one message, each starting with its own head
  const starts = [];
  const re = new RegExp(HEAD.source.slice(1), 'gm');
  for (let m; (m = re.exec(t)); ) if (m.index === 0 || t[m.index - 1] === '\n') starts.push(m.index);
  return starts.map((s, i) => {
    const chunk = t.slice(s, starts[i + 1] ?? t.length).replace(QUIET_NOTE, '').trim();
    const m = HEAD.exec(chunk);
    const kind = m[1].startsWith('⚡') ? 'trigger' : m[2] || 'watch';
    let body = chunk.slice(m[0].length);
    let detail = '';
    // a trigger: its prompt, then what happened (the notification, the place)
    if (kind === 'trigger') {
      const cut = body.indexOf('\n');
      if (cut > 0) {
        detail = body.slice(cut + 1).trim();
        body = body.slice(0, cut);
      }
    }
    // a watch (decision 611): its prompt, then what changed
    if (kind === 'watch') {
      const cut = body.indexOf(WATCH_SAW);
      if (cut > 0) {
        detail = body.slice(cut + WATCH_SAW.length).trim();
        body = body.slice(0, cut);
      }
    }
    return { kind, id: m[3].trim(), when: (m[4] || '').trim(), prompt: body.trim(), detail };
  });
}

/** "every 7 min" → "every 7 min"; "every 90 min" → "every 1 h 30 min" (the head says minutes). */
export function whenWords(when) {
  const m = /^every (\d+) min$/.exec(String(when || ''));
  if (!m) return String(when || '');
  const n = Number(m[1]);
  if (n < 60) return `every ${n} min`;
  if (n % 1440 === 0) return n === 1440 ? 'every day' : `every ${n / 1440} days`;
  const h = Math.floor(n / 60);
  return `every ${h} h${n % 60 ? ` ${n % 60} min` : ''}`;
}
