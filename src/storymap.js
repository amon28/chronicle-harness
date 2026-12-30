import { wordsOf } from './notices.js';
// Story map: how a chat branched. Pure helpers; the screen is in app/storymap-ui.js.

/** The chat tree around `cur`: the root it came from, and everything forked from it, as nested nodes. */
export function forkTree(convs, cur) {
  const byId = new Map(convs.map((c) => [c.id, c]));
  if (!byId.has(cur.id)) byId.set(cur.id, cur);
  let root = byId.get(cur.id);
  const seen = new Set([root.id]);
  while (root.forkOf && byId.has(root.forkOf.id) && !seen.has(root.forkOf.id)) {
    root = byId.get(root.forkOf.id);
    seen.add(root.id);
  }
  const kids = new Map();
  for (const c of byId.values()) if (c.forkOf?.id && byId.has(c.forkOf.id)) kids.set(c.forkOf.id, [...(kids.get(c.forkOf.id) || []), c]);
  const build = (c, depth, guard) => ({
    id: c.id,
    title: c.title || 'Chat',
    at: c.forkOf?.at ?? null,
    messages: c.messages?.length || 0,
    current: c.id === cur.id,
    depth,
    children: depth > 12 ? [] : (kids.get(c.id) || []).filter((k) => !guard.has(k.id)).sort((a, b) => (a.forkOf.at ?? 0) - (b.forkOf.at ?? 0) || (a.createdAt || 0) - (b.createdAt || 0)).map((k) => build(k, depth + 1, new Set([...guard, k.id]))),
  });
  return build(root, 0, new Set([root.id]));
}

/** Flatten a tree into rows for display. */
export function flattenTree(node, out = []) {
  out.push(node);
  node.children.forEach((c) => flattenTree(c, out));
  return out;
}

const snip = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 90);
/** How many places with other versions hide inside the messages kept with a version (its "tail"). */
const hiddenForks = (tail) => (tail || []).reduce((n, m) => n + (m.versions?.length > 1 || m.alts?.length > 1 ? 1 : 0) + (m.versions || []).reduce((k, v) => k + hiddenForks(v.tail), 0) + (m.alts || []).reduce((k, a) => k + hiddenForks(a.tail), 0), 0);
/** The versions of these messages that are not shown and keep the messages that followed them, and how many those are (nested ones too). */
export function keptWith(messages) {
  let versions = 0;
  let count = 0;
  const look = (list) => {
    for (const m of list || []) {
      if (!m) continue;
      const shownVersion = m.vIndex ?? (m.versions?.length || 1) - 1;
      for (const v of [...(m.versions || []).filter((_, n) => n !== shownVersion), ...(m.alts || []).filter((_, n) => n !== (m.altIndex ?? 0))]) {
        if (!v?.tail?.length) continue;
        versions++;
        count += v.tail.length;
        look(v.tail);
      }
    }
  };
  look(messages);
  return { versions, count };
}
/** For a question before messages are deleted. '' when no other version keeps anything. */
export function keptWithNote(messages) {
  const { versions, count } = keptWith(messages);
  if (!count) return '';
  const whose = messages.length > 1 ? `${versions === 1 ? 'Another version' : 'Other versions'} of these messages` : versions === 1 ? 'Its other version' : 'Its other versions';
  return `${whose} ${versions === 1 ? 'keeps' : 'keep'} ${count} later message${count === 1 ? '' : 's'}. ${count === 1 ? 'It is' : 'They are'} deleted too.`;
}

/**
 * The places in this chat where the story forked inside the chat itself: a reply you retried (kind 'retry', its
 * swipes) or a message of yours you edited and sent again (kind 'edit'). Each lists its versions with what followed.
 * → [{ index, kind, role, count, shown, snippet, options: [{ n, current, snippet, after, forks }] }]
 */
export function alternates(conv) {
  const out = [];
  const msgs = conv.messages || [];
  msgs.forEach((m, index) => {
    const here = msgs.length - index - 1;
    const add = (kind, list, cur) => {
      if (!(list?.length > 1)) return;
      out.push({
        index,
        kind,
        role: m.role,
        count: list.length,
        shown: cur + 1,
        snippet: snip(wordsOf(m)),
        options: list.map((v, n) => ({ n, current: n === cur, snippet: snip(n === cur ? wordsOf(m) : typeof v === 'string' ? v : wordsOf(v)), after: n === cur ? here : v?.tail?.length || 0, forks: n === cur ? 0 : hiddenForks(v?.tail) })),
      });
    };
    add('edit', m.versions, m.vIndex ?? (m.versions?.length || 1) - 1);
    add('retry', m.alts, m.altIndex ?? 0);
  });
  return out;
}
