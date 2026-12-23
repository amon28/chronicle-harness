// A chat folder's own instructions, and what a new chat in it starts with (decision 614) – folders like projects.
// state.settings.folders[]: { id, name, mode: 'chat'|'rp', prompt?, personaId?, model?, workspace? }. Only data, no DOM.

/** At most this many characters: they go with every message of every chat in the folder. */
export const FOLDER_PROMPT_MAX = 6000;

/** The folder a chat is in, or null. */
export const folderOf = (settings, conv) => (conv?.folderId && (settings?.folders || []).find((f) => f.id === conv.folderId)) || null;

/** The part of the system prompt with the folder's instructions ('' without any). It says nothing of the app's workings. */
export function folderBlock(settings, conv) {
  const f = folderOf(settings, conv);
  const text = String(f?.prompt || '').trim();
  return text ? `## Instructions for every chat in “${f.name}”\n${text}` : '';
}

/**
 * What a new chat in the folder starts with, of what is still there: a persona, model or workspace deleted since is
 * left out, so the chat starts as any other. → { personaId?, modelPin?, pinOwn?, workspace? }
 * pinOwn: the model counts in this chat although neither its persona nor a preset picks one – so the app's own
 * selected model, which other new chats use, is not changed by it.
 */
export function folderStart(f, { personas = [], models = [], workspaces = [], isRp = () => false } = {}) {
  const out = {};
  if (!f) return out;
  const rp = f.mode === 'rp';
  const p = f.personaId && personas.find((x) => x.id === f.personaId);
  if (p && !!isRp(p) === rp) out.personaId = p.id;
  if (f.model && models.some((m) => m.id === f.model)) Object.assign(out, { modelPin: f.model, pinOwn: true });
  if (!rp && f.workspace && workspaces.some((w) => w.id === f.workspace)) out.workspace = f.workspace;
  return out;
}

/** What was typed and picked, put on the folder: an empty choice leaves no field behind. → whether something changed */
export function setFolderUp(f, { prompt = '', personaId = '', model = '', workspace = '' }) {
  const next = { prompt: String(prompt).trim().slice(0, FOLDER_PROMPT_MAX), personaId, model, workspace };
  let changed = false;
  for (const [k, v] of Object.entries(next)) {
    if ((f[k] || '') === (v || '')) continue;
    changed = true;
    if (v) f[k] = v;
    else delete f[k];
  }
  return changed;
}

/** One line for the folder's menu: what is set up. */
export const folderSetUp = (f) => [f?.prompt && 'instructions', f?.personaId && (f.mode === 'rp' ? 'character' : 'persona'), f?.model && 'model', f?.workspace && 'shared files'].filter(Boolean).join(', ');
