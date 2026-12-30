import { wordsOf } from './notices.js';
// "Needs you" (decision 609): the chats that wait for you, in one list – a question or a permission first, then a reply
// that failed or was cut off, then work that is done and you have not seen. Pure; app/needsyou.js has the chip.

/** What a chat you have not looked at came to: 'failed', 'cut' (Stop, the length limit, the app closed) or 'done'. */
export function outcomeOf(messages) {
  const last = [...(messages || [])].reverse().find((m) => m.role === 'assistant');
  if (last?.error) return 'failed';
  return last?.cut ? 'cut' : 'done';
}

const plain = (t) => String(t || '').replace(/```[\s\S]*?```/g, ' [code] ').replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim();
const ORDER = ['ask', 'failed', 'cut', 'done'];
const WORDS = { ask: '❓ Waits for your answer', failed: '⚠ The reply failed', cut: '✂ The reply was cut off', done: '✓ Done' };

/**
 * convs: the chats (in the list's order); asking / unseen: Sets of ids; current: the id of the chat on screen, which is
 * never listed; question(id) → what is asked there.
 * → [{ conv, kind, sub }]: questions first, then what went wrong, then what is done
 */
export function needsList(convs, { asking, unseen, current, question = () => '' }) {
  const out = [];
  for (const conv of convs) {
    if (conv.id === current) continue;
    const kind = asking.has(conv.id) ? 'ask' : unseen.has(conv.id) ? outcomeOf(conv.messages) : '';
    if (!kind) continue;
    const last = [...(conv.messages || [])].reverse().find((m) => m.role === 'assistant');
    const more = plain(kind === 'ask' ? question(conv.id) : kind === 'failed' ? last.error : wordsOf(last)).slice(0, 110);
    out.push({ conv, kind, sub: more ? `${WORDS[kind]}: ${more}` : WORDS[kind] });
  }
  return out.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
}
