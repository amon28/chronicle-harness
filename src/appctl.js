// The assistant looks after two more parts of the app (decision 577): the settings that only change how the app looks
// and behaves, and the list of agent chats. Changes are shown to the user and wait for their OK. What decides what an
// agent may do or reach (tools, permissions, keys, connections, data) is never changed here: it can only show the user
// the page. Roleplays are left out, as in search_chats.
const fn = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: { type: 'object', properties, required } } });

/** Settings pages whose fields the assistant may change after a yes. */
export const SETTABLE_PAGES = new Set(['look', 'chat', 'rp', 'memory', 'voice', 'notify']);

export const appControlDefs = () => [
  fn(
    'app_settings',
    "The user's settings in this app. find: settings by words (\"text size\", \"theme\", \"read aloud\") → id, value now, choices. set: change one or several (the user is asked); looks, chat, roleplay, memory, voice and notifications only. open: show the user a setting or page, for what only they may change (tools, permissions, keys, connections, data).",
    {
      action: { type: 'string', enum: ['find', 'set', 'open'] },
      query: { type: 'string', description: 'find: words' },
      changes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, value: { description: 'true/false, a number, a text or a choice, as find shows' } }, required: ['id', 'value'] }, description: 'set' },
      id: { type: 'string', description: 'open: a setting id or a page name from find' },
    },
    ['action'],
  ),
  fn(
    'manage_chats',
    "The user's chat list (not roleplays). list: chats and folders (query filters by title). rename, pin, unpin, archive, unarchive, move (to a folder, made if new; \"\" = out of its folder). Changes ask the user once for the whole call: give all chats together. Nothing is deleted; to delete, archive or let the user do it.",
    {
      action: { type: 'string', enum: ['list', 'rename', 'pin', 'unpin', 'archive', 'unarchive', 'move'] },
      query: { type: 'string', description: 'list: words in the title' },
      chats: { type: 'array', items: { type: 'string' }, description: 'Chat ids from list; "this" = this chat' },
      titles: { type: 'array', items: { type: 'string' }, description: 'rename: the new names, in the order of chats' },
      folder: { type: 'string', description: 'move: the folder name' },
    },
    ['action'],
  ),
];

async function approve(ctx, summary, yes = 'Change it') {
  if (!ctx.ask) throw new Error('This needs the user\'s approval, which is not available here.');
  ctx.onStatus?.('waiting for your approval…');
  const a = await ctx.ask(summary, [yes, 'Not now'], ctx.signal);
  return a === yes ? null : { ok: false, result: `The user said no (${a}). Nothing was changed.`, display: { error: 'declined' } };
}
/** The new text in the question: what is not shown is said (decision 650). */
const whole = (s, n = 1500) => (String(s).length > n ? `${String(s).slice(0, n)}… (and ${String(s).length - n} more characters, not shown here)` : String(s));
const cut = (s, n = 160) => (String(s).length > n ? String(s).slice(0, n) + '…' : String(s));
const shown = (s, v) => (s.type === 'choice' ? s.options.find((o) => o.value === String(v))?.label ?? v : s.type === 'switch' ? (v ? 'on' : 'off') : v === '' ? '(empty)' : v);

/** A value from the model → the one the field takes, or an error saying what it takes. */
export function settingValue(s, raw) {
  if (s.type === 'switch') {
    if (raw === true || /^(true|on|yes|1)$/i.test(String(raw))) return true;
    if (raw === false || /^(false|off|no|0)$/i.test(String(raw))) return false;
    throw new Error(`"${s.id}" is a switch: true or false`);
  }
  if (s.type === 'choice') {
    const k = String(raw).trim().toLowerCase();
    const o = s.options.find((x) => x.value.toLowerCase() === k) || s.options.find((x) => x.label.toLowerCase() === k);
    if (!o) throw new Error(`"${s.id}" takes one of: ${s.options.map((x) => `${x.value || '""'} (${x.label})`).slice(0, 40).join(', ')}`);
    return o.value;
  }
  if (s.type === 'number') {
    const n = Number(raw);
    if (raw === '' || !Number.isFinite(n) || (s.min != null && n < s.min) || (s.max != null && n > s.max)) throw new Error(`"${s.id}" takes a number${s.min != null ? ` from ${s.min}` : ''}${s.max != null ? ` to ${s.max}` : ''}`);
    return n;
  }
  if (s.type === 'color' && !/^#[0-9a-f]{6}$/i.test(String(raw))) throw new Error(`"${s.id}" takes a colour like #3b82f6`);
  if (s.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw))) throw new Error(`"${s.id}" takes a time like 22:00`);
  return String(raw ?? '').slice(0, 20000);
}

async function runSettings(args, ctx) {
  const host = ctx.appControl;
  const action = String(args.action || '');
  if (action === 'find') {
    const l = host.findSettings(String(args.query || ''));
    if (!l.length) return { ok: true, result: `No setting found for "${args.query || ''}". Try other words. The pages: ${host.pages().join(', ')}.`, display: { path: 'none' } };
    return {
      ok: true,
      result: l.map((s) => (s.type ? `${s.id} – ${s.label} [${s.where}] = ${JSON.stringify(s.value).slice(0, 200)}${s.options ? `; one of: ${s.options.map((o) => `${o.value || '""'} (${o.label})`).slice(0, 30).join(', ')}` : ` (${s.type})`}` : s.kind === 'page' ? `${s.id} – ${s.label} – a page` : `${s.id} – ${s.label} [${s.where}] – only the user can change it; open shows it to them`)).join('\n'),
      display: { path: String(args.query || '') },
    };
  }
  if (action === 'open') {
    const r = host.openSetting(String(args.id || ''));
    return r.ok ? { ok: true, result: `Shown to the user: ${r.label}.`, display: { path: r.label } } : { ok: false, result: r.error, display: { error: 'not opened' } };
  }
  if (action !== 'set') throw new Error('action must be find, set or open');
  if (!Array.isArray(args.changes) || !args.changes.length) throw new Error('changes is required: [{ id, value }] with ids from find');
  const plan = args.changes.map((c) => {
    const s = host.setting(String(c?.id || ''));
    if (!s) throw new Error(`No setting "${c?.id}" – use find. Nothing was changed.`);
    if (!s.type) throw new Error(`"${s.label}" is for the user to change – show it to them with open. Nothing was changed.`);
    return { s, value: settingValue(s, c.value) };
  });
  const no = await approve(ctx, `Change ${plan.length === 1 ? 'this setting' : 'these settings'}?\n\n${plan.map(({ s, value }) => `${s.label}: ${cut(shown(s, s.value))} → ${whole(shown(s, value))}`).join('\n')}`);
  if (no) return no;
  host.setSettings(plan.map(({ s, value }) => ({ id: s.id, value })));
  const bad = plan.filter(({ s, value }) => String(host.setting(s.id)?.value) !== String(value));
  if (bad.length) return { ok: false, result: `Not kept: ${bad.map(({ s }) => `${s.id} is ${JSON.stringify(host.setting(s.id)?.value)}`).join(', ')}.${plan.length > bad.length ? ' The others were changed.' : ''}`, display: { error: 'not kept' } };
  return { ok: true, result: `Changed: ${plan.map(({ s, value }) => `${s.label} = ${cut(shown(s, value))}`).join('; ')}.`, display: { path: cut(plan.map(({ s }) => s.label).join(', '), 60) } };
}

async function runChats(args, ctx) {
  const host = ctx.appControl;
  const action = String(args.action || '');
  const all = host.chats();
  if (action === 'list') {
    const q = String(args.query || '').toLowerCase();
    const l = all.filter((c) => c.title.toLowerCase().includes(q));
    const line = (c) => `${c.id} – ${c.title}${c.here ? ' (this chat)' : ''}${c.folder ? ` [${c.folder}]` : ''}${c.pinned ? ' · pinned' : ''}${c.archived ? ' · archived' : ''} · ${c.when}`;
    return { ok: true, result: `Folders: ${host.folders().join(', ') || 'none'}\n${l.slice(0, 150).map(line).join('\n') || 'No chats.'}${l.length > 150 ? `\n…and ${l.length - 150} older: use query` : ''}`, display: { path: `${l.length} chats` } };
  }
  if (!['rename', 'pin', 'unpin', 'archive', 'unarchive', 'move'].includes(action)) throw new Error('Unknown action');
  const ids = [...new Set((Array.isArray(args.chats) ? args.chats : args.chats ? [args.chats] : []).map(String))];
  if (!ids.length) throw new Error('chats is required: ids from list');
  const picked = ids.map((id) => {
    const c = all.find((x) => (id === 'this' ? x.here : x.id === id));
    if (!c) throw new Error(`No chat "${id}" – use list. Nothing was changed.`);
    return c;
  });
  const names = picked.slice(0, 12).map((c) => `“${cut(c.title, 60)}”`).join(', ') + (picked.length > 12 ? ` and ${picked.length - 12} more` : '');
  const change = {};
  let ask;
  if (action === 'rename') {
    const t = (Array.isArray(args.titles) ? args.titles : [args.titles]).map((x) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, 80));
    if (t.length !== ids.length || t.some((x) => !x)) throw new Error('titles needs one name for each chat');
    change.titles = t;
    ask = `Rename ${picked.length === 1 ? 'this chat' : `these ${picked.length} chats`}?\n\n${picked.map((c, i) => `“${cut(c.title, 60)}” → “${t[i]}”`).join('\n')}`;
  } else if (action === 'move') {
    if (typeof args.folder !== 'string') throw new Error('folder is required ("" takes chats out of their folder)');
    change.folder = args.folder.replace(/\s+/g, ' ').trim().slice(0, 40);
    ask = `Move ${names} ${change.folder ? `to the folder “${change.folder}”${host.folders().some((f) => f.toLowerCase() === change.folder.toLowerCase()) ? '' : ' (new)'}` : 'out of the folder'}?`;
  } else {
    if (action === 'archive' && picked.some((c) => c.here)) throw new Error('This chat cannot archive itself. Leave it out.');
    if (action === 'archive' && picked.some((c) => c.busy)) throw new Error(`“${picked.find((c) => c.busy).title}” is still writing. Leave it out or wait.`);
    ask = `${{ pin: 'Pin', unpin: 'Unpin', archive: 'Archive', unarchive: 'Bring back from the archive' }[action]}: ${names}?`;
  }
  const no = await approve(ctx, ask, 'Do it');
  if (no) return no;
  const done = await host.changeChats(picked.map((c) => c.id), action, change);
  return { ok: done === picked.length, result: `${{ rename: 'Renamed', pin: 'Pinned', unpin: 'Unpinned', archive: 'Archived', unarchive: 'Brought back', move: 'Moved' }[action]} ${done} of ${picked.length} chat${picked.length === 1 ? '' : 's'}.`, display: { path: `${done} chat${done === 1 ? '' : 's'}` } };
}

/** → a tool result, or null when the call is not one of these. ctx.appControl: src/app/appctl-ui.js */
export async function runAppControlTool(name, args, ctx) {
  if (name !== 'app_settings' && name !== 'manage_chats') return null;
  if (!ctx.appControl) return { ok: false, result: 'Not available here.', display: { error: 'unavailable' } };
  return name === 'app_settings' ? runSettings(args, ctx) : runChats(args, ctx);
}
