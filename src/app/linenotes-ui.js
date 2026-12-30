// Tap a line of a diff to comment on it; the comments are sent together (decision 611, src/linenotes.js). In a chat's
// "files changed" cards they are kept with the chat until you send them; in the review of phone-folder changes they go
// out with your decision (review-ui.js).
import { el, hooks, state, toast } from './core.js';
import { openSheet, persist } from './chatlist.js';
import { askText, confirmSheet } from './choose.js';
import { lineSpots, noteAt, notesMessage, withNote } from '../linenotes.js';

const drawn = new Set(); // what shows comments now: redrawn when one is added
function refresh() {
  for (const d of [...drawn]) d.node.isConnected ? d.draw() : drawn.delete(d);
}
let sweep = 0;
/** Kept while it is on screen; what a redrawn chat left behind goes after 3 s (it is not on screen yet now), also while new cards keep coming. */
function keep(d) {
  d.at = Date.now();
  drawn.add(d);
  sweep ||= setTimeout(clean, 3000);
}
function clean() {
  sweep = 0;
  let young = false;
  for (const d of [...drawn]) {
    if (d.node.isConnected) continue;
    if (Date.now() - d.at < 2900) young = true;
    else drawn.delete(d);
  }
  if (young) sweep = setTimeout(clean, 3000);
}
/** The comments of the chat on screen, not sent yet. */
const chatNotes = () => {
  const conv = state.current;
  return {
    get: () => conv?.lineNotes || [],
    set: (l) => {
      if (l.length) conv.lineNotes = l;
      else delete conv.lineNotes;
      persist(conv);
    },
  };
};

/** Makes the lines of a drawn diff (one child of pre per op) take comments. store: { get, set }; left out: the chat's. */
export function noteLines(pre, path, ops, store = chatNotes()) {
  const spots = lineSpots(ops);
  const rows = [...pre.children];
  pre.classList.add('notable');
  const draw = () => {
    pre.querySelectorAll('.line-note').forEach((x) => x.remove());
    rows.forEach((r, i) => {
      const n = spots[i] && noteAt(store.get(), { path, ...spots[i] });
      r.classList.toggle('noted', !!n);
      if (n) r.after(el('span', 'line-note', `💬 ${n.note}`));
    });
  };
  pre.addEventListener('click', async (e) => {
    if (String(getSelection?.() || '')) return; // text is being selected
    let r = e.target.closest?.('.line-note') || e.target;
    if (r.classList?.contains('line-note')) r = r.previousElementSibling;
    while (r && r.parentElement !== pre) r = r.parentElement;
    const spot = spots[rows.indexOf(r)];
    if (!spot) return;
    const at = { path, ...spot };
    const was = noteAt(store.get(), at)?.note || '';
    const said = await askText(`${path.split('/').pop()}, line ${spot.line}`, was, { hint: spot.text.trim().slice(0, 200) || '(an empty line)', placeholder: 'Your comment', ok: was ? 'Save' : 'Add comment', max: 2000 });
    if (said == null) return;
    store.set(withNote(store.get(), at, said));
    refresh();
  });
  draw();
  keep({ node: pre, draw });
}
hooks.noteLines = noteLines;

/** Under a chat's diffs: how to comment, or what waits to be sent. */
hooks.notesBar = () => {
  const store = chatNotes();
  const conv = state.current;
  const box = el('div', 'notes-bar');
  const draw = () => {
    box.innerHTML = '';
    const n = store.get().length;
    if (!n) return box.append(el('span', 'hint', 'Tap a line to comment on it.'));
    const send = el('button', 'primary-btn small notes-send', `Send ${n} comment${n === 1 ? '' : 's'}`);
    send.onclick = () => {
      const text = notesMessage(store.get());
      store.set([]);
      refresh();
      openSheet('#files-sheet', false);
      if (state.runs.has(conv.id)) toast('Goes out when this reply is done');
      hooks.sendToChat?.(conv.id, text);
    };
    const drop = el('button', 'ghost-btn small', 'Remove them');
    drop.onclick = async () => {
      if (!(await confirmSheet(`Remove ${n === 1 ? 'your 1 comment' : `your ${n} comments`}?`, 'What you wrote is not sent, and is gone.', 'Remove'))) return;
      store.set([]);
      refresh();
    };
    box.append(send, drop);
  };
  draw();
  keep({ node: box, draw });
  return box;
};
