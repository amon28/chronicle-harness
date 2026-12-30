// Which chats an open folder shows (decision 749): the newest 5, and with them every chat that needs you, wherever it
// stands. The rest comes with "Show all (23)". Pure: no DOM, so it is tested on its own.

/** So many chats an open folder starts with. */
export const FIRST = 5;

/**
 * chats: the folder's, in the order of the list (newest first).
 * all: "Show all" was tapped. must(c): a chat that is always shown (open now, writing, waiting for you, a new reply);
 * it does not use up one of the 5, and it keeps its place in the order, so no row jumps when its reply ends.
 * → { rows, button }: button is 'all', 'less' or '' (never a button for one chat: that one is shown instead)
 */
export function folderRows(chats, { all = false, must = () => false, first = FIRST } = {}) {
  const some = chats.filter((c, i) => i < first || must(c));
  if (chats.length - some.length < 2) return { rows: chats, button: '' };
  return all ? { rows: chats, button: 'less' } : { rows: some, button: 'all' };
}

/** A long list in parts: a part is only built when it comes near the screen. A list of up to 150 rows stays one part. */
export function inParts(rows, size = 50, whole = 150) {
  if (rows.length <= whole) return [rows];
  const parts = [];
  for (let i = 0; i < rows.length; i += size) parts.push(rows.slice(i, i + size));
  return parts;
}
