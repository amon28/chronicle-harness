// Android 16's Live Update (decision 610): the ongoing notification's few words in the status bar, and its progress.
// Only what is really known: a download's bytes, a picture's steps, how much of a recording was read, and the tasks an
// assistant ticked off its own list. How far a reply is nobody knows, so a reply has words and no bar.

/** At most this many characters: Android always shows them whole. */
const CHIP = 7;

/** kind: 'download' | 'image' | 'transcribe'; at: { done, total }. → { short, progress?, max? } */
export function workProgress(kind, at) {
  const max = Math.round(Number(at?.total) || 0);
  const done = Math.min(max, Math.max(0, Math.round(Number(at?.done) || 0)));
  if (!(max > 0)) return { short: { download: 'Loading', image: 'Image', transcribe: 'Audio' }[kind] || 'Working' };
  const steps = `${done}/${max}`;
  // a picture has steps; the others are a share of something big. 99% until it is all there
  const short = kind === 'image' && steps.length <= CHIP ? steps : `${Math.min(done < max ? 99 : 100, Math.floor((done / max) * 100))}%`;
  return { short, progress: done, max };
}

/** Several downloads as one: only when every size is known, else the bar would jump back as each one starts. */
export function sumProgress(list) {
  const all = [...list];
  if (!all.length || all.some((x) => !(x?.total > 0))) return null;
  return all.reduce((t, x) => ({ done: t.done + (x.done || 0), total: t.total + x.total }), { done: 0, total: 0 });
}

/** The assistant's own list, while there is something left on it: "3/7" – a count of tasks, not how far it is. */
export function todoCount(todos) {
  const list = Array.isArray(todos) ? todos : [];
  const done = list.filter((t) => t?.status === 'done').length;
  return list.length > 1 && done < list.length ? { done, total: list.length } : null;
}

/** The words for running replies. chats: how many; agent: works with tools; todo: todoCount(). → { short, more } */
export function workWords({ chats = 1, agent = false, todo = null } = {}) {
  if (chats > 1) return { short: chats < 10 ? `${chats} chats` : 'Working', more: '' };
  if (todo) {
    const short = `${todo.done}/${todo.total}`;
    return { short: short.length <= CHIP ? short : 'Working', more: `${todo.done} of ${todo.total} on its list done` };
  }
  return { short: agent ? 'Working' : 'Writing', more: '' };
}
