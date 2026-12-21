// start_chat (decision 520, owner: "can the agent create new sessions? like I want the agent to do something else that
// is related to the one I am doing." … "sure"). The assistant starts a separate chat for a related piece of work: a
// brief (the task and what matters from this chat – not the whole conversation), the same persona and model unless it
// names others, some of this chat's files copied over. It starts at once, in the background, and shows in the chat
// list linked to where it came from; when its first reply is done, a note with its answer comes back to this chat.
// The app asks first ("Start a new chat …?") unless the chat is in ⚡ Auto or Bypass or the user set start_chat to
// Allow in Permissions; at most MAX_PER_TURN per message the user sent.

const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });

export const MAX_PER_TURN = 3;
export const MAX_FILES = 200;

export const startChatDefs = () => [
  fn(
    'start_chat',
    "Start a separate chat for a related piece of work the user wants done on its own (\"start another chat for the tests\", \"have a separate chat research X while we go on\"), or one you suggest and they agree to. It begins at once in the background with your brief as its first message, shows in the user's chat list linked to this chat, and the user can open it and talk to it any time. It does NOT see this conversation: write the brief so it stands alone (the task, what was decided here, constraints, what to hand back). By default its first answer comes back to this chat as a note. Not for a quick side question – delegate is for that.",
    {
      title: { type: 'string', description: "The new chat's name, a few words" },
      task: { type: 'string', description: 'Its first message: a complete brief that stands alone' },
      files: { type: 'array', items: { type: 'string' }, description: "Files or folders of this chat's workspace to copy into the new chat's files (it gets nothing else)" },
      persona: { type: 'string', description: "Optional: one of the user's personas (name or id) to answer there; default this chat's" },
      model: { type: 'string', description: "Optional: a model id from the user's list; default this chat's model" },
      report_back: { type: 'boolean', description: 'Default true: when its first reply is done, its answer comes back to this chat as a note. false: it just runs, and the user follows it there' },
    },
    ['title', 'task'],
  ),
];

export const startChatPrompt = () =>
  '- To have related work done in a chat of its own (the user asks for it, or agrees when you suggest it), call start_chat with a brief that stands alone: it runs in the background, the user can open it, and its first answer comes back here. Do not start chats the user did not ask for or agree to.';

/** The workspace paths a list of files and folders names (a folder: what is in it). → { paths, missing } */
export function pickFiles(files, names) {
  const all = Object.keys(files || {});
  const paths = new Set();
  const missing = [];
  for (const raw of names || []) {
    const n = String(raw || '')
      .replace(/^\/?workspace\//, '')
      .replace(/^\/+|\/+$/g, '');
    if (!n) continue;
    const hit = all.filter((p) => p === n || p.startsWith(n + '/'));
    if (!hit.length) missing.push(String(raw));
    hit.forEach((p) => paths.add(p));
  }
  return { paths: [...paths].slice(0, MAX_FILES), missing, more: paths.size > MAX_FILES };
}

/** The note that comes back to the chat that started one. */
export function reportText(child, answer, { error = '' } = {}) {
  const head = `[Message from the Chronicle app, not from the user] The chat “${child.title}” you started with start_chat`;
  if (error) return `${head} stopped: ${error}. The user can open it from the chat list.`;
  const a = String(answer || '').trim();
  const cut = a.length > 6000 ? a.slice(0, 6000) + '\n…(cut – the whole answer is in that chat)' : a;
  return `${head} finished its first reply${cut ? `:\n\n${cut}` : ' (it wrote no text).'}`;
}

export async function runStartChat(args, ctx) {
  if (!ctx.startChat) return { ok: false, result: 'Starting a chat is not possible here (a helper or a background run cannot).', display: { error: 'unavailable' } };
  const title = String(args.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const task = String(args.task || '').trim();
  if (!title || !task) return { ok: false, result: 'start_chat needs a title and a task (the brief).', display: { error: 'title and task' } };
  try {
    const r = await ctx.startChat({ title, task, files: Array.isArray(args.files) ? args.files : args.files ? [args.files] : [], persona: args.persona ? String(args.persona) : '', model: args.model ? String(args.model) : '', reportBack: args.report_back !== false });
    if (r.refused) return { ok: false, result: r.refused, display: { error: r.short || 'not started' } };
    const bits = [`Started the chat “${r.title}” (id ${r.id})${r.persona ? ` with ${r.persona}` : ''}${r.model ? ` on ${r.model}` : ''}. It is working on the brief in the background; the user can open it from the chat list.`];
    if (r.files) bits.push(`Copied ${r.files} file${r.files === 1 ? '' : 's'} into it.`);
    if (r.missing?.length) bits.push(`Not found here, so not copied: ${r.missing.join(', ')}.`);
    bits.push(r.reportBack ? 'Its first answer will come back to this chat as a note – you do not need to wait for it or check on it.' : 'It will not report back here.');
    return { ok: true, result: bits.join(' '), display: { path: r.title, chatId: r.id } };
  } catch (e) {
    return { ok: false, result: `Could not start the chat: ${e?.message || e}`, display: { error: String(e?.message || e).slice(0, 80) } };
  }
}
