// A character's messages as a conversation of Android's (decision 610): which chats are one, and where something you
// share to a character goes. The notification itself: Talk.java.

/** A roleplay with one character, answered here: not a group, not a locked or temporary chat, not a coding agent. */
export const isTalk = (c, isRp) => !!c && isRp(c) && !c.group && !c.acp && !c.locked && !c.temp;

/** The chat you last had with this character, or null (an archived or locked one is not picked for you). */
export function talkChat(convs, personaId, isRp) {
  const at = (c) => c.updatedAt || c.createdAt || 0;
  return (convs || []).filter((c) => c.personaId === personaId && !c.archived && isTalk(c, isRp)).reduce((a, c) => (!a || at(c) > at(a) ? c : a), null);
}

/** The characters Android may keep a conversation for: those with a chat it could open. */
export const talkers = (convs, isRp) => [...new Set((convs || []).filter((c) => !c.archived && isTalk(c, isRp)).map((c) => c.personaId))];

/** What was shared goes under what is already typed there. */
export const withShared = (draft, text) => [String(draft || '').trimEnd(), String(text || '').trim()].filter(Boolean).join('\n\n');
