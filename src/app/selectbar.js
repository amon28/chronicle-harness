// Words selected in a message (decision 609): a small bar above the message box – Quote, Ask, Remember, Add to lorebook,
// Read from here. It sits at the bottom, away from the words: Android's own menu (Copy, Share…) is drawn beside them.
import { newMemory } from '../memory.js';
import { guessKeys, quoteBlock, QUOTE_MAX, contentFrom } from '../quotes.js';
import { newEntry, newLorebook } from '../lore.js';
import { saveSettings } from '../store.js';
import { persist } from './chatlist.js';
import { askText, chooseOne } from './choose.js';
import { renderAttachments } from './composer.js';
import { $, chatPersona, convIsRp, el, groupMembers, hooks, isGroup, memoryOn, personaById, state, toast } from './core.js';
import { updateContextChip } from './render.js';
import { roundWords, wordsOf } from '../notices.js';

const bar = $('#select-bar');
let picked = null; // { conv, msg, text, before }

/** What is selected in a message of this chat, or null. */
function selectedHere() {
  const s = getSelection();
  if (!s?.rangeCount || s.isCollapsed) return null;
  const r = s.getRangeAt(0);
  const at = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
  const box = at?.closest('#messages > .msg[data-mi] .msg-col, #messages > .msg[data-mi] .bubble');
  if (!box || at.closest('.edit-box')) return null; // (a reply being edited: that is its own text field)
  const conv = state.current;
  const msg = conv?.messages[Number(box.closest('.msg').dataset.mi)];
  const text = s.toString().replace(/\u00a0/g, ' ').trim();
  if (!msg || !text) return null;
  const lead = document.createRange();
  lead.setStart(box, 0);
  lead.setEnd(r.startContainer, r.startOffset);
  return { conv, msg, text, before: lead.toString() };
}
const whose = (p) => (p.msg.role === 'user' ? 'my own message' : isGroup(p.conv) ? `${(personaById(p.msg.personaId)?.name || 'a character').replace(/[[\]]/g, '')}’s reply` : 'your reply');
const short = (t, n = 160) => (t.length > n ? t.slice(0, n) + '…' : t).replace(/\s+/g, ' ');

const ACTIONS = [
  {
    label: '💬 Quote',
    run: (p) => {
      // chips in the message box, like attachments: they stay with the chat, wait in the queue and go with the message
      state.pending.push({ kind: 'quote', text: p.text.slice(0, QUOTE_MAX), from: whose(p) });
      renderAttachments();
      if (p.text.length > QUOTE_MAX) toast(`Only the first ${QUOTE_MAX.toLocaleString()} characters are quoted`);
    },
  },
  {
    label: '❓ Ask about this',
    run: async (p) => {
      const q = await askText('Ask about this', '', { hint: `“${short(p.text)}”\nAnswered beside the chat. Neither the question nor the answer is added to it.`, placeholder: 'What does this mean?', ok: 'Ask' });
      if (q != null) hooks.sideQuestion?.(p.conv, q.trim() || 'What does this mean?', { quote: quoteBlock({ text: p.text, from: whose(p) }) });
    },
  },
  {
    label: '🧠 Remember',
    when: (p) => memoryOn(p.conv, personaOf(p)),
    run: async (p) => {
      const rp = convIsRp(p.conv);
      const who = personaOf(p);
      const t = await askText('Remember this', short(p.text, 299), { hint: rp ? `Kept for this roleplay only, by ${who.name}.` : 'Every assistant gets it. Change or delete it in 🧠 Memory.', max: 300, ok: 'Remember' });
      if (!t?.trim()) return;
      // a roleplay's memories are its own (memory.js): one without its chat would be sent to none, or to every other
      state.settings.memories.push(rp ? { ...newMemory(t, who.id), conv: p.conv.id } : newMemory(t));
      saveSettings(state.settings);
      toast('🧠 Remembered');
    },
  },
  { label: '📚 Add to lorebook', when: (p) => convIsRp(p.conv), run: addToLore },
  {
    label: '🔊 Read from here',
    when: (p) => p.msg.role === 'assistant' && !p.msg.streaming && !!hooks.speak,
    run: (p) => {
      const all = [...(p.msg.rounds || []).map((r, i) => roundWords(p.msg, i)), hooks.shownText?.(p.msg) ?? wordsOf(p.msg)].filter((x) => x?.trim()).join('\n\n');
      hooks.speak(p.msg, contentFrom(all, p.text, p.before) || p.text);
    },
  },
];
const personaOf = (p) => personaById(p.msg.personaId) || (isGroup(p.conv) ? groupMembers(p.conv)[0] : null) || chatPersona(p.conv);

async function addToLore(p) {
  const books = hooks.chatBooks(p.conv);
  const group = isGroup(p.conv);
  const name = group ? p.conv.title || 'This group' : chatPersona(p.conv).name;
  const book = books.length > 1 ? await chooseOne('Add to which lorebook?', books.map((b) => ({ label: `📚 ${b.name}`, sub: `${b.entries.length} entr${b.entries.length === 1 ? 'y' : 'ies'}`, value: b }))) : books[0];
  if (books.length > 1 && !book) return;
  const typed = await askText('Add to the lorebook', guessKeys(p.text).join(', '), { hint: `“${short(p.text)}”\nGoes into ${book ? `“${book.name}”` : `a new lorebook for ${group ? 'this group' : name}`}. It is told to the character whenever one of these words comes up:`, placeholder: 'Words, separated by commas', ok: 'Add' });
  if (typed == null) return;
  const keys = typed.split(',').map((k) => k.trim()).filter(Boolean);
  if (!keys.length) return toast('Give it at least one word to be found by');
  let to = book;
  if (!to) {
    to = newLorebook(`${name} – lore`);
    state.settings.lorebooks.push(to);
    if (group) {
      p.conv.lorebookIds = [...(p.conv.lorebookIds || []), to.id];
      persist(p.conv);
    } else chatPersona(p.conv).lorebookId = to.id;
  }
  to.entries.push({ ...newEntry(), name: keys[0], keys, content: p.text });
  saveSettings(state.settings);
  hooks.livingLoreChanged?.();
  updateContextChip();
  toast(`Added to “${to.name}” – edit it in 📚 Lorebooks`);
}

function paint() {
  bar.replaceChildren(
    ...ACTIONS.filter((a) => !a.when || a.when(picked)).map((a) => {
      const b = el('button', 'chip', a.label);
      b.type = 'button';
      b.onclick = () => {
        const p = picked;
        hide();
        getSelection()?.removeAllRanges();
        if (p && p.conv === state.current) a.run(p);
      };
      return b;
    }),
  );
  bar.hidden = false;
}
function hide() {
  bar.hidden = true;
  picked = null;
}
let timer = 0;
document.addEventListener('selectionchange', () => {
  clearTimeout(timer);
  // shown once the handles rest; and gone a moment late, as a tap on the bar can take the selection away before it counts
  timer = setTimeout(() => {
    const p = selectedHere();
    if (!p) return hide();
    const same = !bar.hidden && picked?.msg === p.msg;
    picked = p;
    if (!same) paint(); // (the same message: the buttons stay as they are under the finger)
  }, 300);
});
