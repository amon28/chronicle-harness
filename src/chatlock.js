// Locked chats (decision 610): what a chat you locked may show, and to whom. Only the deciding part, no screen in it:
// app/lock-ui.js asks for the fingerprint, app/chatlist.js opens the chat.
//
// conv.locked: you locked it. conv.lockName: what the lists call it instead of its name. Both are saved with the chat,
// so it is still locked after a backup came back. The chat itself is stored like any other: this is a lock on the app's
// door, not encryption, and the app says so where you switch it on.

export const LOCK_NAME = 'Locked chat';
export const NOTICE_NAME = 'A locked chat';

/** What a locked chat is called while it is shut. */
export const lockNameOf = (c) => String(c?.lockName || '').trim() || LOCK_NAME;

/**
 * Is this chat shut now? Not while it is on the screen, nor for the moment after you passed the prompt for its menu.
 * can: this device has a prompt to open it with (a browser has none: a chat nobody could open again would be lost).
 */
export const isShut = (c, { can = true, current = '', open = null } = {}) => !!c?.locked && can && c.id !== current && !open?.has(c.id);

/** The chats an assistant's tools may read or name: never a locked one but the chat it works in – also not while it is open. */
export const toolChats = (convs, own = '') => (convs || []).filter((c) => !c.locked || c.id === own);

/** What a locked chat teaches stays in it: its notes and facts are not for the other chats. A roleplay's are its own anyway. */
export const keepsToItself = (conv, rp = false) => !!conv?.locked && !rp;

/** The notification for a chat's reply, question or result: of a locked chat only that there is something. */
export function lockedNotice(conv, n) {
  if (!conv?.locked) return n;
  const what = n.kind === 'ask' ? 'Has a question for you' : n.kind === 'ci' ? 'A GitHub Actions run ended' : n.failed ? 'The reply failed' : 'New reply';
  const out = { ...n, title: NOTICE_NAME, body: what };
  // nothing to type or tap that answers it unseen, and no picture or name of who wrote
  for (const k of ['actions', 'reply', 'replyLabel', 'person', 'chat']) delete out[k];
  return out;
}
