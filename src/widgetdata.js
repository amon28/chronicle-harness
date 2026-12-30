// What the home-screen widget with content is given (decision 616). Pure; app/widgets-ui.js hands it to Android.
import { isPrivateChat } from './privatechat.js';
import { speechText } from './speech.js';
import { wordsOf } from './notices.js';

const cut = (t, n) => {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
};
const titleOf = (c) => cut(c.title || 'New chat', 60);

/** The chat a character's last line comes from: the latest one of theirs that is neither temporary nor locked, nor a group. */
export const chatOf = (convs, id) => (convs || []).filter((c) => c.personaId === id && !c.group && !isPrivateChat(c)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;

/** Their last line in it, without markup; '' when they have said nothing yet. */
export function lastLine(conv) {
  const m = [...(conv?.messages || [])].reverse().find((x) => x.role === 'assistant' && !x.streaming && !x.error && wordsOf(x).trim());
  return m ? cut(speechText(wordsOf(m)), 220) : '';
}

/**
 * Only what a widget on the home screen shows is in it – shown: [{ kind, id }] – and never anything of a private chat.
 * → { tasks?, unread?, chars? }, see WidgetText.java
 */
export function widgetData(shown, { convs = [], unseen = new Set(), current = null, personas = [], now = Date.now() } = {}) {
  const open = convs.filter((c) => !isPrivateChat(c));
  const has = (kind) => shown.some((s) => s.kind === kind);
  const out = {};
  if (has('task'))
    out.tasks = open
      .flatMap((c) => (c.schedules || []).filter((t) => t.next > now).map((t) => ({ at: t.next, ...(t.wall ? { wall: t.wall.time } : {}), title: titleOf(c), what: cut(t.prompt, 160), conv: c.id })))
      .sort((a, b) => a.at - b.at)
      .slice(0, 6); // a few: the first ones pass while the app is closed
  if (has('unread')) out.unread = open.filter((c) => unseen.has(c.id) && c.id !== current).map((c) => ({ title: titleOf(c), conv: c.id })).slice(0, 30);
  if (has('char')) {
    out.chars = {};
    for (const { kind, id } of shown) {
      if (kind !== 'char') continue;
      const p = personas.find((x) => x.id === id);
      if (!p) {
        out.chars[id] = { line: 'This character was deleted', conv: '' }; // not "Open Chronicle once to fill this" (decision 709)
        continue;
      }
      const c = chatOf(convs, id);
      out.chars[id] = { name: cut(p.name, 40), line: lastLine(c), conv: c?.id || '' };
    }
  }
  return out;
}
