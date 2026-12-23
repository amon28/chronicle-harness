// 🔔 Needs you (decision 609): one line above the chat list, only there while a chat waits for you. It counts both sides,
// Chats and Roleplay; the dots on the chats themselves stay as they are.
import { needsList } from '../needs.js';
import { openDrawer, convListChanged, loadMessages, messagesLoaded, selectConv } from './chatlist.js';
import { chooseOne } from './choose.js';
import { chatShut, chatTitle } from './lock-ui.js';
import { $, convIsRp, el, hooks, state, toast } from './core.js';

const waiting = () => (state.convs || []).filter((c) => c.id !== state.current?.id && (state.asking.has(c.id) || state.unseen.has(c.id)));

hooks.syncNeeds = () => {
  const list = waiting();
  const b = $('#needs-btn');
  b.hidden = !list.length;
  if (!list.length) return b.replaceChildren();
  b.replaceChildren(el('span', null, list.length === 1 ? '🔔 Needs you:' : `🔔 Needs you: ${list.length} chats`));
  if (list.length === 1) b.append(el('span', 'conv-name', chatTitle(list[0]))); // the name is yours: its emoji stay
};
const go = (c) => {
  selectConv(c.id);
  openDrawer(false);
};
$('#needs-btn').onclick = async () => {
  const list = waiting();
  if (list.length === 1) return go(list[0]);
  // what the last reply says, or how it failed: in the messages, which are not all read right after a start
  await Promise.all(list.filter((c) => !messagesLoaded(c)).map((c) => loadMessages(c).catch(() => {})));
  const rows = needsList(state.convs, { asking: state.asking, unseen: state.unseen, current: state.current?.id, question: (id) => hooks.askingText?.(id) || '' });
  if (!rows.length) return toast('Nothing waits for you any more');
  const seen = rows.some((r) => r.kind !== 'ask');
  const c = await chooseOne('Needs you', [
    ...rows.map((r) => ({ label: `${convIsRp(r.conv) ? '🎭 ' : ''}${chatTitle(r.conv)}`, sub: chatShut(r.conv) ? 'Locked' : r.sub, value: r.conv })),
    ...(seen ? [{ label: '✓ Mark all as seen', sub: rows.some((r) => r.kind === 'ask') ? 'Questions stay until you answer them' : '', value: 'seen' }] : []),
  ]);
  if (c === 'seen') {
    state.unseen.clear();
    convListChanged();
  } else if (c) go(c);
};
