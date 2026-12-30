// ⭐ Bookmarks (decision 588): messages you marked, in every chat, in one place. The mark is on the message itself
// (m.star = when), so it goes along in backups, forks and exports, and with the message when that is deleted.
import { avatarEl } from '../personas.js';
import { conversations } from '../store.js';
import { openDrawer, openSheet, persist, selectConv } from './chatlist.js';
import { $, chatPersona, convIsRp, el, hooks, iconOnly, saidBy, state, toast } from './core.js';
import { chatShut } from './lock-ui.js';
import { msgNode, reachMessage, setStick } from './render.js';
import { wordsOf } from '../notices.js';

let where = 'all';
/** Mark a message, or take the mark away. */
hooks.toggleStar = async (conv, m) => {
  if (m.star) delete m.star;
  else m.star = Date.now();
  if (state.convs.some((c) => c.id === conv.id)) await conversations.put(conv).catch(() => {});
  else if (conv === state.current) persist();
  const at = conv === state.current ? msgNode(conv.messages.indexOf(m)) : null;
  at?.classList.toggle('starred', !!m.star);
};
/** Every bookmark, the newest first: [{ c, m, i, alt? }] (alt: the version of the reply it is on) */
export function bookmarks(convs) {
  const out = [];
  for (const c of convs.filter((x) => !chatShut(x))) // not from a locked chat (decision 610)
    (c.messages || []).forEach((m, i) => {
      if (m.star) out.push({ c, m, i });
      // a version of the reply that is not the one shown keeps its own mark (decision 596)
      (m.alts || []).forEach((a, j) => a?.star && j !== m.altIndex && out.push({ c, m: a, i, alt: j }));
    });
  return out.sort((a, b) => b.m.star - a.m.star);
}
/** Open a chat at one of its messages. */
hooks.goToMessage = (c, i, alt) => goToMessage(c, i, alt);
async function goToMessage(c, i, alt) {
  openSheet('#marks-sheet', false);
  openDrawer(false);
  if (state.current?.id !== c.id) await selectConv(c.id);
  setTimeout(() => {
    if (alt != null) hooks.switchBranch?.(i, 'retry', alt);
    reachMessage(i); // further back than what is drawn at first (decision 596)
    const n = msgNode(i);
    if (!n) return toast('That message is no longer there');
    setStick(false);
    n.scrollIntoView({ block: 'start' });
    n.classList.add('flash');
    setTimeout(() => n.classList.remove('flash'), 1600);
  }, 120);
}
const plain = (t) => String(t || '').replace(/```[\s\S]*?```/g, ' [code] ').replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();
function draw() {
  const q = $('#marks-search').value.trim().toLowerCase();
  const all = bookmarks(state.current && !state.convs.includes(state.current) ? [state.current, ...state.convs] : state.convs);
  const list = all.filter(({ c, m }) => (where === 'all' || (where === 'here' ? c.id === state.current?.id : convIsRp(c) === (where === 'rp'))) && (!q || `${c.title} ${wordsOf(m)}`.toLowerCase().includes(q)));
  $('#marks-tabs').replaceChildren(
    ...[['all', 'All'], ['here', 'This chat'], ['chat', '💬 Chats'], ['rp', '🎭 Roleplay']].map(([k, t]) => {
      const b = el('button', 'chip' + (where === k ? ' active' : ''), t);
      b.setAttribute('aria-pressed', String(where === k));
      b.onclick = () => ((where = k), draw());
      return b;
    }),
  );
  $('#marks-search').hidden = all.length < 8;
  const box = $('#marks-list');
  box.replaceChildren();
  if (!list.length) return box.append(el('p', 'hint', all.length ? 'None here.' : 'Nothing yet. Tap ⋯ under a message and then ⭐ Bookmark. A bookmarked message is also kept word for word when its chat is summed up.'));
  for (const { c, m, i, alt } of list) {
    const row = el('div', 'mark-row');
    const b = el('button', 'search-hit-item');
    const head = el('div', 'search-hit-head');
    const who = c.messages[i].role === 'user' ? 'You' : saidBy(c, m);
    head.append(avatarEl(chatPersona(c).avatar, 20), el('b', null, c.title || 'New chat'), el('span', 'dim', `${who} · ${new Date(m.star).toLocaleDateString()}`));
    b.append(head, el('div', 'mark-text', plain(wordsOf(m)).slice(0, 280) || (m.images?.length ? '[picture]' : '[no text]')));
    b.onclick = () => goToMessage(c, i, alt);
    const off = iconOnly('✕', 'Remove the bookmark', 'icon-btn small');
    off.onclick = async () => {
      await hooks.toggleStar(c, m);
      draw();
    };
    row.append(b, off);
    box.append(row);
  }
}
$('#marks-search').oninput = draw;
$('#open-marks').onclick = async () => {
  where = 'all';
  $('#marks-search').value = '';
  openSheet('#marks-sheet', true);
  draw();
  await hooks.loadAllMessages(); // chats not opened since the start
  if ($('#marks-sheet').classList.contains('open')) draw();
};
hooks.bookmarksHere = () => {
  $('#open-marks').click();
  where = 'here';
  draw();
};
