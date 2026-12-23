// One grey suggestion above the message box after a finished reply (decision 609, Settings › Chats, off by default). A tap
// puts it in the box; nothing is ever sent by it. The helper model writes it, in an agent's chat that agent's own small
// jobs do – where you allowed those.
import { parseChoices } from '../choices.js';
import { isLocalModel } from '../localllm.js';
import { learnCandidates } from '../memory.js';
import { canCallModel } from '../models.js';
import { buildSuggest, cleanSuggestion } from '../suggest.js';
import { $, convIsRp, hooks, personaById, pref, state } from './core.js';
import { autoGrow, rewriteText } from './engine.js';

const suggested = new WeakMap(); // reply → the suggestion made for it ('' while asked, or none)

/** Who writes it; '' when nobody may. */
function writer(conv) {
  if (conv.acp || hooks.ccShown?.()) return hooks.ccJobModel?.(conv) || '';
  const own = hooks.modelHere?.(conv)?.model || state.settings.model;
  // a chat with a model on the phone stays on the phone, unless you chose a helper yourself
  if (isLocalModel(own) && ['auto', 'chat'].includes(pref('helperModel') || 'auto')) return '';
  const id = learnCandidates(state.models, pref('helperModel'), own)[0] || own;
  return canCallModel(state.settings, state.models, id) ? id : '';
}
/** Does a suggestion belong under this reply, in the chat as it is now? */
const fits = (conv, msg) =>
  pref('suggestNext') === true && !!conv && conv === state.current && !conv.temp && conv.messages.at(-1) === msg && msg.role === 'assistant' && !!msg.content?.trim() && !msg.error && !msg.cut && !msg.streaming && !msg.shellOut &&
  !state.runs.has(conv.id) && !state.stopped.has(conv.id) && !state.asking.has(conv.id) && !state.queues.get(conv.id)?.length && !hooks.autoTalk?.(conv) && !hooks.writingVersions?.(conv) && !hooks.voiceActive?.() && !parseChoices(msg.content).length;

async function ask(conv, msg) {
  if (!fits(conv, msg) || suggested.has(msg)) return;
  const model = writer(conv);
  if (!model) return;
  suggested.set(msg, '');
  const rp = convIsRp(conv);
  const { system, user } = buildSuggest(conv.messages, { rp, name: (m) => (m.role === 'user' ? 'USER' : (rp && personaById(m.personaId)?.name) || 'ASSISTANT') });
  try {
    suggested.set(msg, cleanSuggestion(await rewriteText(conv, { system, user, model, tag: 'suggest' })));
  } catch {
    /* an extra: no suggestion this time */
  }
  hooks.paintSuggestion();
}
let due = null; // finished while the app was off screen: asked for when you are back, as nobody would see it before
/** A reply is done (also one that Continue made longer). A moment later: a goal or a queued message may go on at once. */
hooks.suggestNext = (conv, msg) => {
  suggested.delete(msg);
  if (hooks.trOn?.(conv)) return; // it would come in the character's language (decision 613)
  if (document.hidden) due = { conv, msg };
  else setTimeout(() => ask(conv, msg), 900);
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !due) return;
  ask(due.conv, due.msg);
  due = null;
});
hooks.paintSuggestion = () => {
  const conv = state.current;
  const last = conv?.messages?.at(-1);
  const text = (last && suggested.get(last)) || '';
  const show = !!text && fits(conv, last) && !$('#input').value.trim() && !state.pending.length && $('#edit-bar').hidden;
  $('#suggest-bar').hidden = !show;
  if (show) $('#suggest-use').textContent = text;
};
$('#suggest-use').onclick = () => {
  const input = $('#input');
  input.value = $('#suggest-use').textContent;
  autoGrow();
  hooks.updateSend?.();
  input.focus();
};
$('#suggest-x').onclick = () => {
  const last = state.current?.messages.at(-1);
  if (last) suggested.set(last, '');
  hooks.paintSuggestion();
};
