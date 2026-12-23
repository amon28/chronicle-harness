// The versions of a reply in a list (decision 609): tap the 2/3 under it (or hold the pager) – what each one says, which
// is shown, throw one away, or have three more written.
import { dropVersion, canWriteMore, versionRows } from '../versions.js';
import { isLocalModel } from '../localllm.js';
import { confirmSheet } from './choose.js';
import { openSheet, persist } from './chatlist.js';
import { $, el, fmtTokens, hooks, iconOnly, state, toast } from './core.js';
import { switchAlt, writeVersions } from './engine.js';
import { contextNow, messageNode, modelName, msgNode } from './render.js';

const N = 3;
let shown = null; // { conv, msg }

/** What three more cost, in words: each one sends the whole chat again. */
function costOf(conv) {
  if (isLocalModel(hooks.modelHere(conv)?.model || '')) return 'On this phone, one after another';
  return `${N} replies, each reads about ${fmtTokens(contextNow(conv).tokens)} tokens`;
}
/** For the ⋯ menu: is it offered for this reply? Fills in what it costs. */
hooks.offerVersions = (m) => {
  const ok = canWriteMore(state.current, m);
  if (ok) $('#mm-more-cost').textContent = costOf(state.current);
  return ok;
};
hooks.moreVersions = async (index) => {
  const conv = state.current;
  const made = await writeVersions(index, N);
  if (state.current !== conv) return;
  const total = conv.messages[index]?.alts?.length || 0;
  if (made) toast(`${made} new version${made === 1 ? '' : 's'} – tap ${(conv.messages[index]?.altIndex ?? 0) + 1}/${total} under the reply to compare`, 4000);
  else toast('No new version was written');
};

const preview = (t) => t.replace(/```[\s\S]*?```/g, ' [code] ').replace(/[*_#>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 280);
const when = (at) => (at ? new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

hooks.showVersions = (index) => {
  const conv = state.current;
  const msg = conv?.messages[index];
  if (!msg?.alts?.length) return;
  shown = { conv, msg };
  draw();
  openSheet('#versions-sheet', true);
};
function draw() {
  const { conv, msg } = shown;
  const rows = versionRows(msg);
  const busy = state.runs.has(conv.id);
  $('#versions-title').textContent = `${rows.length} version${rows.length === 1 ? '' : 's'}`;
  $('#versions-hint').textContent = busy ? 'A reply is being written – you can switch when it is done.' : 'Tap one to show it. The messages after a reply stay with the version they followed.';
  const more = canWriteMore(conv, msg) && !busy;
  $('#versions-more').hidden = !more;
  if (more) $('#versions-cost').textContent = costOf(conv);
  $('#versions-list').replaceChildren(
    ...rows.map((v) => {
      const row = el('div', 'version-row' + (v.now ? ' current' : ''));
      const b = el('button', 'search-hit-item');
      b.append(
        el('div', 'hint', [`${v.i + 1}${v.now ? ' · shown' : ''}`, v.star && '⭐', v.model && modelName(v.model), when(v.at), v.later && `+ ${v.later} later message${v.later === 1 ? '' : 's'}`].filter(Boolean).join(' · ')),
        el('div', 'mark-text', v.error ? `⚠ ${v.error.slice(0, 160)}` : preview(v.text) || '(empty)'),
      );
      if (v.now) b.setAttribute('aria-current', 'true');
      b.disabled = busy;
      b.onclick = () => {
        openSheet('#versions-sheet', false);
        const i = conv.messages.indexOf(msg);
        if (state.current === conv && i >= 0 && v.i !== msg.altIndex) switchAlt(i, v.i - msg.altIndex);
      };
      row.append(b);
      if (!msg.greeting && !busy) {
        const x = iconOnly('🗑', `Delete version ${v.i + 1}`, 'icon-btn small');
        x.onclick = () => remove(v);
        row.append(x);
      }
      return row;
    }),
  );
}
async function remove(v) {
  const { conv, msg } = shown;
  const n = msg.alts.length;
  const later = v.now ? conv.messages.length - 1 - conv.messages.indexOf(msg) : v.later;
  const ok = await confirmSheet(`Delete version ${v.i + 1}?`, later ? `The ${later} message${later === 1 ? '' : 's'} that followed it go${later === 1 ? 'es' : ''} with it. This cannot be undone.` : 'This cannot be undone.', 'Delete', 'Keep');
  const i = conv.messages.indexOf(msg);
  // the chat can have gone on, or away, while it asked
  if (!ok || state.current !== conv || i < 0 || state.runs.has(conv.id) || msg.alts?.length !== n) return;
  if (v.i === msg.altIndex) switchAlt(i, v.i ? -1 : 1); // the one on screen: its neighbour is shown first
  if (!dropVersion(msg, v.i)) return;
  msgNode(i)?.replaceWith(messageNode(msg, i));
  persist(conv);
  if (msg.alts) draw();
  else openSheet('#versions-sheet', false);
  toast('Version deleted');
}
$('#versions-more').onclick = () => {
  openSheet('#versions-sheet', false);
  const i = shown.conv === state.current ? shown.conv.messages.indexOf(shown.msg) : -1;
  if (i >= 0) hooks.moreVersions(i);
};
