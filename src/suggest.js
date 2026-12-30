// A suggested next message (decision 609, off unless switched on): what the helper model is asked, and what is kept of
// its answer. Pure; app/suggest-ui.js shows it above the message box.
import { stripChoices } from './choices.js';
import { withoutThoughts } from './localllm.js';
import { splitQuotes } from './quotes.js';
import { wordsOf } from './notices.js';

export const SUGGEST_SYSTEM = `You guess the next message a user would send in a chat. You get the end of the conversation. Write that ONE message as the user would type it: in their language and their tone, in the first person, at most 25 words, something that moves things on (a natural follow-up, a decision, an answer to what was asked). Never answer for the assistant, never explain, no quotes around it. If the assistant asked for something only the user can know, or nothing sensible comes next, reply with NONE.`;
const RP = ' This is a roleplay: write what the user\'s own character says or does next, in the form the user writes in (*actions*, "speech"). Never act for the other characters.';

/** → { system, user } for the helper model. `name(m)`: who wrote a message. */
export function buildSuggest(messages, { rp = false, name = (m) => (m.role === 'user' ? 'USER' : 'ASSISTANT') } = {}) {
  const said = messages.filter((m) => !m.hidden && !m.error && wordsOf(m).trim()).slice(-6);
  const line = (m, i) => {
    const t = stripChoices(m.role === 'user' ? splitQuotes(m.content).own : wordsOf(m)).trim();
    const n = i === said.length - 1 ? 3000 : 700;
    return `${name(m)}: ${t.length > n ? '…' + t.slice(-n) : t}`; // the end is what is answered
  };
  return { system: SUGGEST_SYSTEM + (rp ? RP : ''), user: `${said.map(line).join('\n\n')}\n\nThe user's next message:` };
}

/** The suggestion in the model's answer, or '' when there is none worth showing. */
export function cleanSuggestion(out) {
  let t = withoutThoughts(String(out || '')).trim().split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:user|me|next message|suggestion)\s*:\s*/i, '');
  if (/^".*"$/.test(t) && !t.slice(1, -1).includes('"')) t = t.slice(1, -1).trim();
  if (!t || /^\W*none\W*$/i.test(t) || t.length > 300 || t.startsWith('/')) return '';
  return t;
}
