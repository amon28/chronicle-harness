// Tools for writing mods (offered to the Mod Builder persona, or when you switch it on in Settings).
const fn = (name, description, properties, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } },
});

export const modAuthorDefs = () => [
  fn(
    'save_mod',
    'Install (or update) a Chronicle mod. The user ALWAYS sees an install screen listing the permissions and the code, and can refuse. Returns whether the mod started and where in the app its parts are (tell the user that), or the error – fix the code and call save_mod again. Read the chronicle-mods skill first for the API.',
    {
      id: { type: 'string', description: 'lowercase-with-hyphens' },
      name: { type: 'string' },
      version: { type: 'string', description: 'e.g. 1.0.0' },
      description: { type: 'string' },
      permissions: { type: 'array', items: { type: 'string' }, description: 'tools, commands, buttons, panel, blocks, theme, chat, send, roleplay, edit, request, toolhook, model, search, storage, share, net:<host> – only what the mod needs' },
      requires: { type: 'array', items: { type: 'string' }, description: 'Services of other mods it cannot work without (needs share); it waits for them' },
      provides: { type: 'array', items: { type: 'string' }, description: 'Services it offers other mods with mod.provide (needs share)' },
      code: { type: 'string', description: 'The mod code (JavaScript, no header needed – it is added for you)' },
    },
    ['id', 'name', 'description', 'permissions', 'code'],
  ),
  fn('list_mods', 'List the installed mods: id, name, version, on or off, permissions, and where in the app the user finds what each one added.', {}),
  fn('read_mod', 'Read the code of an installed mod, e.g. to improve it – or, with logs, what it logged and which errors it had, with the line of the code.', { id: { type: 'string' }, logs: { type: 'boolean', description: 'its log instead of its code' } }, ['id']),
];

export const modAuthorPrompt = () => '- You can write and install mods with save_mod (the user approves each install); read the chronicle-mods skill first. list_mods says what is installed and where in the app each part is, read_mod shows the code or (logs) its log, manage_mod tries out a part of it (test), switches it on or off or removes it. After an install, test each part before you say it works.';

export async function runModAuthorTool(name, args, ctx) {
  if (!ctx.mods) return null;
  if (name === 'save_mod') {
    ctx.onStatus?.('waiting for you to approve the install…');
    const r = await ctx.mods.save({ id: args.id, name: args.name, version: args.version, description: args.description, permissions: args.permissions, requires: args.requires, provides: args.provides }, String(args.code || ''));
    return { ok: r.ok, result: r.text, display: { path: String(args.name || args.id) } };
  }
  if (name === 'list_mods') {
    const l = ctx.mods.list();
    return { ok: true, result: l.length ? l.map((m) => `${m.id} · ${m.name} v${m.version} · ${m.enabled === false ? 'off' : m.running ? 'running' : m.error ? 'error: ' + m.error : 'stopped'} · permissions: ${m.permissions.join(', ') || 'none'}${m.where ? '\n' + m.where : ''}`).join('\n\n') : 'No mods installed.', display: { path: String(l.length) } };
  }
  if (name === 'read_mod') {
    const m = ctx.mods.read(String(args.id || ''));
    if (!m) throw new Error('No mod with that id');
    if (args.logs) {
      const l = ctx.mods.logs(String(args.id));
      return { ok: true, result: l.length ? l.join('\n') : 'Nothing logged since it started.', display: { path: `${args.id} log` } };
    }
    return { ok: true, result: m, display: { path: String(args.id) } };
  }
  return null;
}
