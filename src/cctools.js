// Chronicle's tools for Claude Code (decision 166): which of the app's tools a Claude Code chat gets as the
// "chronicle" MCP server, how they look in MCP, how a result goes back, and the user's own MCP servers passed to
// Claude Code's session/new as they are. Pure.
import { parseHeaders, slug } from './mcp.js';
import { isFree, modelVia } from './models.js';
import { pricesAsOf } from './claudeprices.js';
import { isCcModelId } from './ccmodels.js';
import { ORIGIN_MODEL } from './cctask.js';
import { textHash } from './hash.js';

export const SERVER = 'chronicle';

/**
 * The phone and app tools Claude Code does not have itself. Not here: Chronicle's file, shell and Python tools
 * (Claude Code has Bash/Read/Edit/Write in the same Linux), fetch_url (it has WebFetch), delegate and ask_user (it has
 * its own subagents and questions), goals, scripts, plans. manage_mcp since decision 608: its server list is part of
 * its session, so a change counts from the next message (the session is copied with the new list, decision 556) – the
 * tool's answer says so; a session one of the app's models started does not get it (mcpToolList). The creator tools are here since decision 250: making
 * personas, characters and lorebooks, each save shown to the user for approval as for any model. schedule_task since
 * decision 390: a scheduled run of a Claude Code chat goes to Claude Code (decision 287), so it can set its own.
 */
export const CC_TOOLS = new Set([
  'web_search',
  'saved_keys', // the user's keys, used by name (decision 597)
  'api_request',
  'view_images',
  'show_image',
  'send_audio', // a sound file under its reply, with a player (decision 570)
  'make_image', // the phone's image model (decision 306): the picture shows under Claude Code's reply
  'phone_folder',
  'phone_list',
  'phone_read',
  'phone_import',
  'phone_write',
  'phone_delete',
  'pc_list',
  'pc_search',
  'pc_read',
  'pc_import',
  'pc_write',
  'pc_edit',
  'pc_shell',
  'pc_screen',
  'pc_job',
  'android_intent',
  'calendar',
  'contacts',
  'location',
  'places',
  'phone_status',
  'phone_control',
  'take_photo',
  'usb_storage',
  'notifications',
  'messages',
  'browser',
  'preview_page',
  'memory',
  'search_chats',
  'read_chat',
  'schedule_task', // decision 390: the run comes back to this chat, answered by Claude Code
  'start_chat', // decision 520: another chat with the same agent, its first answer back here
  // the creator tools (decision 250): personas, roleplay characters, lorebooks, snippets/recipes
  'list_personas',
  'roleplay_presets',
  'test_roleplay_reply',
  'read_persona',
  'picture_settings',
  'save_persona',
  'save_character',
  'edit_persona',
  'save_lorebook',
  'read_stage', // decision 576
  'save_stage',
  'edit_lorebook',
  'read_lorebook',
  'shortcuts',
  'manage_mcp', // decision 608: every change asks the user
  'app_settings', // decision 577
  'manage_chats',
  'save_mod', // decision 581: the install screen always comes first
  'list_mods',
  'read_mod',
  'manage_mod', // decision 582: removing asks the user
  // saving a skill into Chronicle (decision 339): Claude Code's own Skill tool only runs installed ones, and the
  // chat's skills already reach it as ~/.claude/skills (so no use_skill)
  'save_skill',
  'edit_skill',
]);

/**
 * What Claude Code is told after it saved or changed a skill (decision 339 review), from the copy to its folder:
 * copied ([first, second] results of the sync), the same already, a folder of the user's own by that name (left
 * alone), switched off (no folder), or the copy failed or is still going on.
 */
export function ccSkillNote(name, copied, enabled = true, home = '~/.claude/skills') {
  if (!name) return '';
  const dir = `${home}/${name}/SKILL.md`;
  if (!enabled) return `It is switched off, so it is not in ${home}.`;
  if (copied === 'slow') return `It is being copied to ${dir}; read it there in a moment.`;
  if (!Array.isArray(copied)) return `It could not be copied to ${home} (it is saved in Chronicle); it will be there after the next message.`;
  if (copied.some((r) => r?.user?.includes(name))) return `${dir} is a skill folder of the user's own, so Chronicle left it alone: what is there is NOT this skill. To change this skill, rewrite it whole with save_skill.`;
  return `Its current text is in ${dir}.`;
}

/** Where an agent in the phone's Linux finds Chronicle's skills (ccskills.js writes them there). */
export const skillsHome = (claude = true) => (claude ? '~/.claude/skills' : '~/.agents/skills');

/** The app's tool definitions (toolDefs for the chat's switches) → the MCP tools a Claude Code chat gets. */
export function mcpToolList(defs, { origin = '', claude = true } = {}) {
  const home = skillsHome(claude);
  const out = [];
  for (const d of defs || []) {
    const f = d?.function;
    if (!f || !CC_TOOLS.has(f.name) || out.some((t) => t.name === f.name)) continue;
    // a task another model handed over changes no servers (decision 608), and reads or answers nobody's messages (622)
    if (origin === ORIGIN_MODEL && ['manage_mcp', 'notifications', 'messages'].includes(f.name)) continue;
    const schema = f.parameters && typeof f.parameters === 'object' ? { ...f.parameters } : { type: 'object', properties: {} };
    if (schema.type !== 'object') schema.type = 'object';
    schema.properties ||= {};
    // Claude Code has no use_skill: it reads a skill as Chronicle copied it into its skills folder (decision 339)
    // Codex and Antigravity: the same in ~/.agents/skills (decision 643)
    const own = !claude && f.name === 'save_skill' ? ` The skill is kept in Chronicle and copied to ${home} for you: a SKILL.md you write yourself stays in this Linux only.` : '';
    const description = (String(f.description || f.name).slice(0, 2000 - own.length) + own)
      .replace('Call use_skill first to see the current text.', `Read ${home}/<name>/SKILL.md first to see the current text.`)
      // no /phone in an agent's own Linux (decision 734)
      .replace('goes into the shell instead, at /phone/<path>, streamed whatever its size – the result says where; use it there with shell (ffmpeg, unzip…). to_shell:true sends any file there.', 'is copied into this chat’s folder in your Linux instead, whatever its size, or not copied at all when your Linux sees the phone’s storage: the result names the path. Delete only such a copy when you are done with it, never the file in the phone’s storage. to_shell:true does that with any file.')
      .replace('each adds tools named mcp_<server>_<tool>.', 'each adds tools you see as mcp__<server>__<tool>. A change counts from the user’s next message, not in this turn.');
    if (f.name === 'phone_import' && schema.properties.to_shell) schema.properties = { ...schema.properties, to_shell: { ...schema.properties.to_shell, description: 'Bring the file(s) into this chat’s folder in your Linux without going through the workspace (any size)' } };
    out.push({ name: f.name, description: description.slice(0, 2000), inputSchema: schema });
  }
  return out;
}

/**
 * The chat's switches for Claude Code's sake: tools off → none; no shell/Python/delegate (Claude Code has its own). The
 * creator tools follow the chat's switch (decision 250); saving and editing skills follow the persona's Skills switch
 * (decision 339: skillsOn false when its toolset turns Skills off).
 */
export const ccEnabled = (enabled, toolsOn, skillsOn = true) => (toolsOn ? { ...enabled, noLan: true, shell: false, python: false, delegate: false, advisor: false, planMode: false, claudecode: false, antigravity: false, codex: false, skills: skillsOn ? enabled.skills || [] : false, vision: true } : null);

// ---------- Claude Code calls Chronicle's models (decision 167) ----------
/**
 * ask_model and list_models, in MCP form – when the chat has helper agents on (Settings › Tools & agent, the
 * persona's toolset) and the session was not itself started by one of Chronicle's models (no loops: a Claude Code
 * task a model started cannot start a model again).
 */
export function crossTools({ delegate = false, origin = '', agent = null } = {}) {
  if (!delegate || origin === ORIGIN_MODEL) return [];
  return [
    {
      name: 'ask_model',
      description:
        "Hand a self-contained job to one of the user's other AI models in Chronicle (a helper agent) and get its final answer – e.g. a second opinion, a cheaper model for bulk text work, a model that is good at something else. It cannot see your session: put everything it needs in task. tools: none (default, one answer), read (it may search the web and read the chat's files), full (it may also run code and write files in the chat's workspace). Leave model out for the user's helper model; list_models shows the others. It costs what that model costs the user. Every call is a job with an id (in its answer): for long work set background true – you get the id at once, ask_model_status shows its progress and its answer when done, ask_model_cancel stops it, and a message in the chat tells you when it is over. If a waiting call is cut off, the job goes on: ask_model_status lists it. With tools, its file changes (also from Python and the shell, which start in the chat's folder) reach your folder when each of its steps ends (a shell command's at once) – not during a long Python step. A shell command it started and left running is killed when the job ends (its answer says so), so nothing of a finished job keeps writing. When both you and the job add text to the end of the same file at the same time, both additions are kept. Any other edit made on both sides between two copies is a CONFLICT: the newer write is the file, and the other version is kept beside it as <name>.conflict-other.<ext>. Writes that alternate with a copy in between are not a conflict: each one is the file in turn, and the last one stays.",
      inputSchema: {
        type: 'object',
        properties: {
          task: { type: 'string', description: 'A complete, self-contained instruction, including the format you want back' },
          model: { type: 'string', description: "A model id or name from list_models (leave out for the user's helper model)" },
          persona: { type: 'string', description: "Optional – leave out (the default) for a plain helper. One of the user's Chronicle personas (list_models names them) to do the job in its character and way of working: its instructions become the helper's role, its own model is used unless you name one, and its tools are limited to its own (within tools). Its memories are not given." },
          tools: { type: 'string', enum: ['none', 'read', 'full'], description: 'What the helper may use (default none)' },
          max_steps: { type: 'integer', description: 'With tools: most tool steps it may take (default 8, at most 20)' },
          background: { type: 'boolean', description: 'Answer at once with the job id instead of waiting for the result (for long jobs)' },
          notify: { type: 'boolean', description: 'background: a message in this chat when the job is over (default true)' },
        },
        required: ['task'],
      },
    },
    {
      name: 'ask_model_status',
      description: "An ask_model job: running / done / failed / cancelled, how long it has run, when it last did something and what (a tool step, or writing), about how many tokens it wrote, its recent steps, the files it touched – and its full answer once done, also when the call that started it gave up. Without job_id: this chat's jobs.",
      inputSchema: { type: 'object', properties: { job_id: { type: 'string', description: 'The job id from ask_model (leave out to list the jobs)' } } },
    },
    { name: 'ask_model_cancel', description: 'Stop a running ask_model job. A step it is in the middle of (Python, a shell command, a shell job it started) is killed, not left to finish; the answer says what that step had already written (kept) and only returns once it has stopped – if it cannot be stopped within 15 s it says so, and ask_model_status shows "cancelling" until it has.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'] } },
    {
      name: 'list_models',
      description: `The user's AI models in Chronicle that ask_model can use, A–Z: id, name, context window, whether it sees images, price (or free), and where it runs and who pays (via: an Anthropic API key, another provider key of theirs, OpenCode, this phone – never ${agent ? `${agent.account}, which you run on` : "your own Claude subscription"}). The helper model is marked. Shows 80 at a time – use query to find one (part of its id or name, e.g. "sonnet") or offset for the next page.`,
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Only models whose id or name contains this (any case; several words must all match)' }, offset: { type: 'integer', description: 'Skip this many (the next page: 80, 160…)' } } },
    },
  ];
}

/** The models ask_model may use: the user's Chronicle models, never Claude Code's own (cc:…) – no loops. */
export const askableModels = (models) => (models || []).filter((m) => m && m.id && !isCcModelId(m.id) && m.source !== 'claudecode');

/** list_models' answer: one line per model, A–Z, 80 a page; query narrows it (decision 214). */
export function listModelsText(models, helperId = '', { query = '', offset = 0, personas = [], agent = null } = {}) {
  const all = askableModels(models);
  if (!all.length) return 'No models are set up in Chronicle.';
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hay = (m) => `${m.id} ${m.name || ''} ${m.provider || ''} ${m.providerName || ''} ${modelVia(m)}`.toLowerCase();
  // the helper model (the default) first, the rest A–Z
  const list = all.filter((m) => words.every((w) => hay(m).includes(w))).sort((a, b) => (b.id === helperId) - (a.id === helperId) || String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { sensitivity: 'base' }));
  if (!list.length) return `No model matches "${query}" (of ${all.length}). Try a shorter part of its name, or list_models without query.`;
  const from = Math.max(0, Math.min(Number(offset) | 0, list.length - 1));
  const page = list.slice(from, from + 80);
  const lines = page.map((m) => {
    const c = m.cost?.text;
    const price = isFree(m) || m.source === 'local' ? 'free' : c?.input?.price != null ? `$${c.input.price} in / $${c.output?.price ?? '?'} out per M tokens${m.cost.asOf ? ` (${pricesAsOf(m.cost.asOf)})` : ''}` : m.anthropic ? "Anthropic's API prices" : 'price unknown';
    const sees = m.capabilities?.image?.input?.supported || m.modalities?.input?.includes?.('image');
    const bits = [m.limit?.context ? `${Math.round(m.limit.context / 1000)}K context` : '', sees ? 'sees images' : 'text only', m.capabilities?.tools?.supported === false ? 'no tools' : '', price].filter(Boolean);
    return `- ${m.id}${m.name && m.name !== m.id ? ` (${m.name})` : ''}${m.id === helperId ? ' [helper model – the default]' : ''}: ${bits.join(', ')} · via ${modelVia(m)}`;
  });
  const end = from + page.length;
  const head = `${words.length ? `${list.length} of ${all.length} models match "${query}"` : `${list.length} model${list.length === 1 ? '' : 's'}`}${list.length > page.length ? `, showing ${from + 1}–${end}` : ''} (the helper model first, then A–Z; ids for ask_model's "model"):`;
  const more = end < list.length ? `\n… ${list.length - end} more: call list_models with offset ${end}${words.length ? ' (and the same query)' : ', or use query to find one by name'}.` : '';
  // who pays: you (Claude Code) run on the Claude subscription; none of these do (decision 215)
  const note = agent ? `\nNone of these uses ${agent.account}: you, ${agent.name}, run on that.` : '\nNone of these is your own Claude subscription: you, Claude Code, run on that. ask_model on a model "via Anthropic API key" uses the same Claude models billed per token to that key.';
  // decision 513: the personas ask_model's "persona" takes
  const who = personas.length ? `\nPersonas that can do a job (ask_model's "persona", optional): ${personas.slice(0, 40).map((p) => `${p.name}${p.id && p.id !== p.name ? ` (${p.id})` : ''}`).join('; ')}${personas.length > 40 ? ' …' : ''}.` : '';
  return `${head}\n${lines.join('\n')}${more}${who}${note}`;
}

const imageOf = (url) => {
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(String(url || ''));
  return m ? { type: 'image', data: m[2], mimeType: m[1].toLowerCase() } : null;
};

/** A tool result ({ ok, result, images }) → MCP's CallToolResult: the text, and images as image content. */
export function mcpResult(res) {
  const content = [{ type: 'text', text: typeof res?.result === 'string' && res.result ? res.result : res?.ok === false ? 'The tool failed.' : '(no output)' }];
  let left = 8;
  for (const im of res?.images || []) {
    const pics = Array.isArray(im?.pics) ? im.pics : [im]; // the browser's are per step
    for (const p of pics) {
      const c = left > 0 && imageOf(typeof p === 'string' ? p : p?.url);
      if (!c) continue;
      content.push(c);
      left--;
    }
  }
  return { content, ...(res?.ok === false ? { isError: true } : {}) };
}

// ---------- a tool that changed while a chat goes on (decision 743) ----------
/** What a session is known to have of each tool: { name: a short hash of its description and parameters }. Not of make_image's
 * list of models and LoRAs: it comes seconds after the app started, and is another one with every setting in the Image Studio. */
export const toolMarks = (tools) => Object.fromEntries((tools || []).map((t) => [t.name, textHash(JSON.stringify([t.name === 'make_image' ? t.description.split(' Image models on this phone')[0] : t.description, t.inputSchema]))]));
/** The app's tools that a step of Claude Code's loaded (its ToolSearch says which). */
export const loadedTools = (u) => (Array.isArray(u?.rawOutput) ? u.rawOutput : []).map((x) => (x?.type === 'tool_reference' && new RegExp(`^mcp__${SERVER}__(\\w+)$`).exec(x.tool_name)?.[1]) || '').filter(Boolean);
/**
 * Claude Code keeps a tool as it first loaded it in the session's own record, and Codex in the conversation: a new process,
 * a copy of the session, tools/list_changed or loading it again changes nothing, so an app update (or a second computer)
 * never reached a chat that was open before. The tools it used that are other ones now are told once, with the next message.
 * was: the marks of what it has; used: the names it loaded or called. A changed tool it has not loaded keeps its old mark: told
 * once it does. So does one that is not there now (its group is switched off): it can come back as another one. A tool's text is
 * in quotes, as JSON: a computer's name or the like cannot end the note and go on as your words.
 * Nothing changed: no note. → { note, marks, was: the marks of the ones told }
 */
export function toolNews(was, tools, used, max = 8000) {
  const marks = toolMarks(tools);
  if (!was) return { note: '', marks, was: {} }; // a session from before 743: what it has is not known, so it is taken as it is
  const news = [];
  const told = {};
  let size = 0;
  for (const n of used || []) if (was[n] && !marks[n]) marks[n] = was[n];
  for (const t of tools) {
    if (!was[t.name] || was[t.name] === marks[t.name]) continue;
    const text = used?.includes(t.name) ? `${t.name}: ${JSON.stringify({ description: t.description, parameters: t.inputSchema })}` : '';
    if (!text || (news.length && size + text.length > max)) marks[t.name] = was[t.name]; // later
    else {
      news.push(text);
      told[t.name] = was[t.name];
      size += text.length;
    }
  }
  return { note: news.length ? `[From the Chronicle app, not the user: ${news.length > 1 ? 'these' : 'this one'} of its "${SERVER}" tools changed since this session began. Where the description you have is another one, it is old, and this one counts:\n${news.join('\n\n')}]\n\n` : '', marks, was: told };
}
/**
 * The session was copied from an earlier point (Retry, an edit, another version of a reply): what was told in replies that are
 * not in it is not known there. told: [{ at: the reply's time, was }]; ats: the times of the messages it has. → { marks, told }
 */
export function toolsBefore({ toolMarks: marks, toolsTold: told = [] } = {}, ats) {
  const has = (t) => ats.has(t.at);
  return { marks: marks && Object.assign({ ...marks }, ...told.filter((t) => !has(t)).reverse().map((t) => t.was)), told: told.filter(has) };
}

/** Our own server for one chat: on the bridge's loopback port, with the bridge's MCP token (never the bridge secret). */
export const chronicleServer = (bridgeUrl, chat, token) => ({ type: 'http', name: SERVER, url: `${String(bridgeUrl).replace(/\/+$/, '')}/mcp/${chat}`, headers: [{ name: 'Authorization', value: `Bearer ${token}` }] });

/**
 * The user's MCP servers (Settings › Connections › MCP servers) as ACP mcpServers for Claude Code, and the tools switched off in
 * them as deny rules. HTTP ones with the headers and sign-in the user saved for them; stdio ones as the same command
 * (Claude Code runs it itself, in the same Linux). Nothing else of the app's goes with them.
 */
export function userServers(servers, { on = true } = {}) {
  const list = [];
  const deny = [];
  if (!on) return { list, deny };
  const used = new Set([SERVER]);
  for (const s of servers || []) {
    if (!s || s.enabled === false) continue;
    let name = slug(s.name).replace(/_+$/, '') || 'server';
    if (used.has(name)) {
      let i = 2;
      while (used.has(`${name}${i}`)) i++;
      name = `${name}${i}`;
    }
    if (s.transport === 'stdio') {
      if (!String(s.command || '').trim()) continue;
      list.push({ name, command: 'sh', args: ['-c', (s.cwd ? `cd '${String(s.cwd).replace(/'/g, "'\\''")}' && ` : '') + s.command], env: [] });
    } else if (/^https?:\/\//i.test(String(s.url || ''))) {
      const h = parseHeaders(s.headers);
      if (s.token) h.Authorization = /^bearer\s/i.test(s.token) ? s.token : `Bearer ${s.token}`;
      if (s.oauth?.access) h.Authorization = `Bearer ${s.oauth.access}`;
      list.push({ type: 'http', name, url: s.url, headers: Object.entries(h).map(([k, v]) => ({ name: k, value: String(v) })) });
    } else continue;
    used.add(name);
    for (const t of s.disabledTools || []) deny.push(`mcp__${name}__${t}`);
  }
  return { list, deny };
}

/** The name one of those servers has in an agent's session (its tools are mcp__<name>__…), '' when it is not in it. */
export const serverNameFor = (servers, sv) => (sv?.enabled === false ? '' : userServers((servers || []).slice(0, (servers || []).indexOf(sv) + 1)).list.at(-1)?.name || '');

/** The line in the persona text that says the tools are there. */
export const toolsLine = (names, cwd = '', claude = true) =>
  names.length
    ? `Chronicle's phone and app tools are available to you as the "${SERVER}" MCP tools (mcp__${SERVER}__…: ${names.slice(0, 12).join(', ')}${names.length > 12 ? ', …' : ''}); each call goes through the user's permissions in the app. ${claude ? `Claude Code may hold them back as deferred tools: load a tool's schema first (ToolSearch "select:mcp__${SERVER}__<name>") instead of guessing its parameters. ` : ''}${claude && names.includes('save_skill') ? `To make or change a skill when the user asks, use mcp__${SERVER}__save_skill${names.includes('edit_skill') ? ' / edit_skill' : ' (the same name again replaces it)'}: it is kept in Chronicle (Settings › Tools & agent › Skills, for every chat) and copied to ~/.claude/skills for you – a SKILL.md you write yourself stays in this Linux only. ` : ''}${cwd ? `Where they say /workspace they mean your working directory ${cwd} (the chat's files).` : "Where they say /workspace they mean the Chronicle chat's own files, not your working directory."}`
    : '';

// common near-misses for a parameter name: what was sent → what the tools call it
const ALIASES = { prompt: 'task', question: 'task', message: 'task', chat_id: 'id', chatid: 'id', conversation_id: 'id', q: 'query', search: 'query', text_query: 'query', url: 'urls', file: 'path', filename: 'path', file_path: 'path', filepath: 'path', cmd: 'command', memory_id: 'id' };
const norm = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
/**
 * A call's arguments checked against the tool's schema before it runs (the owner's harness report, G1): a parameter
 * name that is an obvious near-miss of an unset one is read as it ("chat_id" → "id"), and the call says so; any other
 * unknown name, or a required one still missing, is refused naming what the tool takes – instead of the tool failing
 * later with a message about the wrong thing ("No chat with id undefined").
 * → { args, note } or { error }
 */
/**
 * Decision 529: the fields inside an object or a list of objects that its schema does not have – a tool leaves them
 * out without a word (an agent sent a cast member's picture under six guessed names, all dropped, and could not tell).
 * An object whose schema says additionalProperties: true reads more than it lists. → ['look.cast[0].image', …]
 */
export function nestedUnknown(schema, value, path = '', out = []) {
  if (!schema || value == null || out.length >= 12) return out;
  const t = Array.isArray(schema.type) ? schema.type.find((x) => x !== 'null') : schema.type;
  if ((t === 'array' || Array.isArray(value)) && Array.isArray(value) && schema.items) value.forEach((v, i) => nestedUnknown(schema.items, v, `${path}[${i}]`, out));
  else if (schema.properties && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (schema.properties[k]) nestedUnknown(schema.properties[k], v, path ? `${path}.${k}` : k, out);
      else if (path && schema.additionalProperties !== true && out.length < 12) out.push(`${path}.${k}`);
    }
  }
  return out;
}
/** The note a call gets for them: what was left out, and what that place takes. */
export function nestedNote(schema, args) {
  const bad = nestedUnknown(schema, args);
  if (!bad.length) return '';
  const takes = (p) => {
    let s = schema;
    for (const part of p.replace(/\[\d+\]/g, '.[]').split('.').slice(0, -1)) s = part === '[]' ? s?.items : s?.properties?.[part] ?? (s?.items?.properties?.[part]);
    const keys = Object.keys((s?.items || s)?.properties || {});
    return keys.length ? ` (it takes ${keys.join(', ')})` : '';
  };
  return `not used – no such field: ${bad.map((p) => `"${p}"${takes(p)}`).join('; ')}`;
}

export function checkArgs(name, schema, args, { lenient = false } = {}) {
  const props = schema?.properties || {};
  const known = Object.keys(props);
  const given = args && typeof args === 'object' && !Array.isArray(args) ? { ...args } : {};
  if (!known.length) return { args: given, note: '' };
  // (several browser actions in one call name theirs in each step: decision 650, such a call was refused)
  const inSteps = Array.isArray(given.steps) && given.steps.length > 0 && !!props.steps;
  const required = (schema.required || []).filter((k) => props[k] && !(k === 'action' && inSteps));
  const notes = [];
  for (const k of Object.keys(given)) {
    if (props[k]) continue;
    const free = known.filter((p) => given[p] === undefined);
    const n = norm(k);
    const to = (ALIASES[k] && free.includes(ALIASES[k]) && ALIASES[k]) || free.find((p) => norm(p) === n) || free.find((p) => norm(p).length >= 2 && (n.endsWith(norm(p)) || n.startsWith(norm(p))) && required.includes(p));
    if (!to) continue;
    given[to] = to === 'urls' && !Array.isArray(given[k]) ? [given[k]] : given[k];
    delete given[k];
    notes.push(`"${k}" was read as "${to}"`);
  }
  const takes = known.map((p) => `${p}${required.includes(p) ? ' (required)' : ''}`).join(', ');
  const unknown = Object.keys(given).filter((k) => !props[k]);
  if (unknown.length && lenient) {
    // Chronicle's own tools: a parameter the tool does not take is left out and said, not refused (a weak model's
    // extra "reason" or "explanation" should not cost a step)
    // which computer is never ignored: with one PC left, the command for the other ran on it (decision 650)
    const left = unknown.filter((k) => !(k === 'pc' && name.startsWith('pc_')));
    for (const k of left) delete given[k];
    if (left.length) notes.push(`ignored ${left.map((k) => `"${k}"`).join(', ')} – ${name} takes: ${takes}`);
  } else if (unknown.length) return { error: `${name}: unknown parameter${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')}. It takes: ${takes}.` };
  // (an empty text is a value for Chronicle's own tools: write_file may make an empty file)
  const missing = required.filter((k) => given[k] === undefined || given[k] === null || (!lenient && given[k] === ''));
  if (missing.length) return { error: `${name}: missing ${missing.map((k) => `"${k}"`).join(', ')}. It takes: ${takes}.` };
  // decision 529: fields inside the arguments that their schema does not have – said, not refused (MCP and mod tools
  // may take more than they list: not checked)
  if (!/^(mcp_|mod_)/.test(name)) {
    const n = nestedNote(schema, given);
    if (n) notes.push(n);
  }
  return { args: given, note: notes.length ? `(${notes.join('; ')}.)` : '' };
}

/**
 * The "full output is saved in .out/…" hint, for Claude Code (harness report G4): Chronicle's own models page it with
 * read_file / grep_files, which Claude Code does not get: when the chat's files are its working directory it reads the
 * same file with its own Read and Grep, otherwise it asks the tool for less.
 */
export function ccSpillHint(text, mounted) {
  const how = mounted
    ? 'it is in your working directory (the chat\'s files) – read parts of it with your Read tool (offset / limit) or search it with Grep'
    : 'that file is in Chronicle, not where you can read it – call the tool again asking for less (a query, a limit / offset, a narrower range)';
  return String(text).replace(/read parts of it with read_file \(start_line \/ offset\) or search it with grep_files \(path "\.out"\)/, how);
}

/** Claude Code's own tool names, which a normal model that saw its turns in the chat may copy (decision 342). */
export const CC_OWN_TOOLS = new Set(['Bash', 'BashOutput', 'KillShell', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Agent', 'Skill', 'ExitPlanMode']);
/**
 * A normal model's call by Claude Code's name for a Chronicle tool (mcp__chronicle__location): the tool it means, when
 * this chat offers it (`has`) – it then goes through the same gates as the tool's own name. Anything else as it was.
 */
export function ccAliasName(name, has, hadAgent = false) {
  const m = /^mcp__chronicle__([A-Za-z0-9_]+)$/.exec(String(name || ''));
  // (in a chat that had Claude Code, a tool that is switched off here gets its own name too: "x is switched off" is
  // the right answer then, not "not one of your tools")
  return m && (has(m[1]) || hadAgent) ? m[1] : name;
}
/** Why a call by one of Claude Code's tool names did not run, for a normal model (decision 342) – or null. */
export function ccToolRefusal(name, hadClaudeCode, who = 'Claude Code') {
  // (Chronicle's own MCP tools are mcp_<server>_<tool>: a mcp__ name is Claude Code's form only in a chat that had it)
  if (!CC_OWN_TOOLS.has(name) && !(hadClaudeCode && /^mcp__/.test(String(name || '')))) return null;
  return `${name} is not one of your tools${hadClaudeCode ? ` – it is ${who}'s, which wrote earlier replies in this chat` : ''}. Nothing ran. Use only the tools you were given, by calling them (shell, read_file, write_file and the like when this chat has them); do not ask the user to turn ${name} on.`;
}
