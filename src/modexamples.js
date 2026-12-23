// Ready-made mods you can install from the Mods screen. Each is { group, manifest, code } (the header is added on install).
export const EXAMPLES = [
  {
    group: 'everyday',
    manifest: { id: 'word-count', name: 'Word count', version: '1.0.0', description: '/count <text> tells you how many words and characters a text has.', author: 'Chronicle', permissions: ['commands'] },
    code: `mod.command({
  name: 'count',
  description: 'Count words and characters',
  run: async (text) => {
    const words = text.trim().split(/\\s+/).filter(Boolean).length;
    return { toast: words + ' words, ' + text.length + ' characters' };
  },
});`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'dice', name: 'Dice roller', version: '1.1.0', description: 'Gives the assistant a roll_dice tool (e.g. 2d6+3) – handy in roleplay and games. Other mods can use its dice.', author: 'Chronicle', permissions: ['tools', 'share'], provides: ['dice'] },
    code: `function roll(dice) {
  const m = String(dice).trim().toLowerCase().match(/^(\\d*)d(\\d+)([+-]\\d+)?$/);
  if (!m) throw new Error('Use a form like 2d6+3');
  const n = Math.min(Number(m[1] || 1), 50), sides = Math.min(Number(m[2]), 1000), plus = Number(m[3] || 0);
  const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * sides));
  const total = rolls.reduce((a, b) => a + b, 0) + plus;
  return { rolls, total, text: rolls.join(' + ') + (plus ? ' ' + (plus > 0 ? '+ ' : '- ') + Math.abs(plus) : '') + ' = ' + total };
}
mod.tool({
  name: 'roll_dice',
  description: 'Roll dice in NdS+M notation, e.g. 2d6+3 or d20. Returns each roll and the total.',
  parameters: { type: 'object', properties: { dice: { type: 'string', description: 'e.g. 2d6+3' } }, required: ['dice'] },
  run: async ({ dice }) => roll(dice).text,
});
mod.provide('dice', { roll });`,
  },
  {
    group: 'everyday',
    manifest: { id: 'todays-date', name: "Today's date", version: '1.0.0', description: 'Tells the model today\'s date and time with every message (some models have no clock).', author: 'Chronicle', permissions: ['request'] },
    code: `mod.on('beforeRequest', () => ({
  append: [{ role: 'system', content: 'Right now it is ' + new Date().toLocaleString() + '.' }],
}));`,
  },
  {
    group: 'everyday',
    manifest: { id: 'reply-counter', name: 'Reply counter', version: '1.0.0', description: 'Counts the assistant replies you get and shows the total in a chip beside the message box.', author: 'Chronicle', permissions: ['chat', 'storage'] },
    code: `async function show() {
  const n = (await mod.storage.get('replies')) || 0;
  mod.status('💬 ' + n + ' replies');
}
mod.on('afterReply', async () => {
  const n = ((await mod.storage.get('replies')) || 0) + 1;
  await mod.storage.set('replies', n);
  await show();
});
await show();`,
  },
  {
    group: 'everyday',
    manifest: { id: 'wikipedia-search', name: 'Wikipedia search', version: '1.0.0', description: 'Adds Wikipedia as an extra source for the assistant’s web search.', author: 'Chronicle', permissions: ['search', 'net:en.wikipedia.org'] },
    code: `mod.searchSource({
  name: 'Wikipedia',
  description: 'English Wikipedia articles',
  run: async (query, { max }) => {
    const r = await mod.fetch('https://en.wikipedia.org/w/rest.php/v1/search/page?limit=' + (max || 5) + '&q=' + encodeURIComponent(query));
    return JSON.parse(r.body).pages.map((p) => ({ title: p.title, url: 'https://en.wikipedia.org/wiki/' + p.key, snippet: p.description || p.excerpt || '' }));
  },
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'tool-guard', name: 'Tool guard', version: '2.0.0', description: 'Refuses to delete files and to read pages on hosts you list, and has the assistant ask you before commands with words you choose. Holds in ⚡ Bypass and for helpers too.', author: 'Chronicle', permissions: ['toolhook'] },
    code: `mod.settings([
  { key: 'deletes', label: 'Refuse to delete files', type: 'switch', default: true },
  { key: 'hosts', label: 'Pages it may not read', type: 'text', default: 'example-bank.com', hint: 'Hosts, separated by commas' },
  { key: 'words', label: 'Ask me before commands with', type: 'text', default: 'git push, npm publish', hint: 'Words, separated by commas. Empty: none.' },
]);
const list = async (key) => String(await mod.setting(key)).toLowerCase().split(',').map((x) => x.trim()).filter(Boolean);
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (e) { return ''; } };
mod.guard(async ({ name, args }) => {
  if (['delete_file', 'phone_delete'].includes(name) && (await mod.setting('deletes'))) return { block: 'deleting files is switched off' };
  const urls = [].concat(args.urls || [], args.url || []).map(String);
  const hosts = urls.length ? await list('hosts') : [];
  const bad = urls.find((u) => hosts.some((h) => hostOf(u) === h || hostOf(u).endsWith('.' + h)));
  if (bad) return { block: 'reading ' + bad + ' is not allowed' };
  const text = String(args.command || args.code || '').toLowerCase();
  const word = text && (await list('words')).find((w) => text.includes(w));
  if (word) return { ask: 'It has “' + word + '” in it.', key: word };
});`,
  },
  {
    group: 'everyday',
    manifest: { id: 'notes-panel', name: 'Notes panel', version: '1.0.0', description: '/note <text> saves a note; the panel (chat menu › Mod panels) lists them.', author: 'Chronicle', permissions: ['panel', 'commands', 'storage'] },
    code: `mod.command({
  name: 'note',
  description: 'Save a note',
  run: async (text) => {
    const notes = (await mod.storage.get('notes')) || [];
    notes.push({ at: new Date().toLocaleString(), text });
    await mod.storage.set('notes', notes.slice(-50));
    return { toast: 'Note saved (' + notes.length + ')' };
  },
});
mod.panel({
  name: 'Notes',
  icon: '📝',
  description: 'Your saved notes',
  render: async () => {
    const notes = (await mod.storage.get('notes')) || [];
    return notes.length ? notes.map((n) => '- **' + n.at + '** – ' + n.text).join('\\n') : 'No notes yet. Type /note followed by some text.';
  },
});`,
  },
  {
    group: 'looks',
    manifest: { id: 'sepia-theme', name: 'Sepia theme', version: '1.0.0', description: 'Warm paper colours, light and dark.', author: 'Chronicle', permissions: ['theme'] },
    code: `mod.theme({
  light: { bg: '#f6efe0', 'bg-2': '#efe5d0', 'bg-3': '#e5d8bd', line: '#d5c5a4', text: '#33291a', 'text-2': '#5f5139', 'text-3': '#6b5c42', user: '#eadfc6', code: '#f0e7d3' },
  dark: { bg: '#1a150e', 'bg-2': '#221c13', 'bg-3': '#2c2418', line: '#3d3222', text: '#efe3cb', 'text-2': '#b9a988', 'text-3': '#a19172', user: '#2f2719', code: '#1f1910' },
});`,
  },
  {
    group: 'everyday',
    manifest: { id: 'explain-button', name: 'Explain button', version: '1.1.0', description: 'A 💡 under each reply: explains it in simple words, in a page of its own. Uses your allowance.', author: 'Chronicle', permissions: ['buttons', 'chat', 'model', 'panel'] },
    code: `mod.settings([{ key: 'level', label: 'Explain it to', type: 'choice', options: ['a child', 'a beginner', 'an expert in a hurry'], default: 'a beginner' }]);
let last = 'Tap 💡 under a reply first.';
mod.button({
  name: 'explain', label: 'Explain simply', icon: '💡', place: 'message', on: 'assistant',
  run: async ({ text }) => {
    last = await mod.ask(text, { system: 'Explain this text to ' + (await mod.setting('level')) + ', in at most 150 words and in the language of the text.' });
    return { open: 'Explained' };
  },
});
mod.panel({ name: 'Explained', icon: '💡', render: () => last });`,
  },
  {
    group: 'everyday',
    manifest: { id: 'checklist', name: 'Checklist', version: '1.0.0', description: 'A list you can tick off, in the chat menu › Mod panels.', author: 'Chronicle', permissions: ['panel', 'storage'] },
    code: `const load = async () => (await mod.storage.get('items')) || [];
mod.panel({
  name: 'Checklist', icon: '✅', description: 'Tap to tick',
  render: () => ({ html: \`<style>li{list-style:none;padding:10px 0;border-bottom:1px solid var(--line)}ul{padding:0;margin:0}input[type=text]{width:70%;padding:10px;font:inherit;background:var(--bg-3);color:inherit;border:1px solid var(--line);border-radius:10px}button{padding:10px;font:inherit}</style>
<form id="f"><input type="text" id="t" placeholder="New item"> <button type="button" id="add">Add</button></form><ul id="l"></ul>
<script>
async function show(what) {
  const items = await panel.call(what);
  l.replaceChildren(...items.map((x, i) => {
    const li = document.createElement('li');
    li.textContent = (x.done ? '☑ ' : '☐ ') + x.text;
    li.onclick = () => show({ tick: i });
    return li;
  }));
}
add.onclick = () => { if (t.value.trim()) show({ add: t.value.trim() }); t.value = ''; };
show({});
</script>\` }),
  onMessage: async (m) => {
    let items = await load();
    if (m.add) items.push({ text: String(m.add).slice(0, 200), done: false });
    if (m.tick !== undefined && items[m.tick]) items[m.tick].done = !items[m.tick].done;
    items = items.slice(-100);
    await mod.storage.set('items', items);
    return items;
  },
});`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'fate-die', name: 'Fate die', version: '1.1.0', description: 'A 🎲 beside the message box in roleplays: rolls a d20, and the next reply has to follow how it went. Needs the Dice roller.', author: 'Chronicle', permissions: ['buttons', 'roleplay', 'chat', 'share'], requires: ['dice'] },
    code: `// "requires" in the header: this mod starts when the Dice roller is there, and stops when it is switched off
const dice = mod.use('dice');
mod.button({
  name: 'fate', label: 'Fate', icon: '🎲',
  run: async () => {
    const { total } = await dice.roll('d20');
    const how = total === 20 ? 'a brilliant success' : total >= 13 ? 'it works' : total >= 7 ? 'it works, at a price' : total > 1 ? 'it goes wrong' : 'a disaster';
    await mod.roleplay.note('The user rolled ' + total + ' of 20 for what they try next: ' + how + '. Let the story go that way.');
    return { toast: '🎲 ' + total + ': ' + how };
  },
});
mod.on('afterReply', (r, about) => r.roleplay && mod.roleplay.note('', about)); // once told, it is over`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'hit-points', name: 'Hit points', version: '1.0.0', description: 'HP for you and the character, in a strip above the message box. The character says when someone is hurt or healed; Retry, a swipe and a fork keep the right numbers. /hp 12 20 sets them.', author: 'Chronicle', permissions: ['edit', 'roleplay', 'storage', 'panel', 'commands'] },
    code: `// mod.state keeps the numbers with the reply that changed them (about says which reply that is)
mod.settings([{ key: 'max', label: 'Most HP', type: 'number', default: 20 }]);
const get = async (about) => (await mod.state.get(about)) || { user: await mod.setting('max'), char: await mod.setting('max') };
async function set(hp, about) {
  const max = await mod.setting('max');
  const s = { user: Math.max(0, Math.min(max, hp.user)), char: Math.max(0, Math.min(max, hp.char)) };
  await mod.state.set(s, about);
  await tell(s, about);
  return s;
}
const tell = async (s, about) => mod.roleplay.note('HP now: {{user}} ' + s.user + ', {{char}} ' + s.char + ' (of ' + (await mod.setting('max')) + '; 0 is down and out). When someone is hurt or healed in your reply, end it with a line like <hp user="-3" char="0"/>. Never mention that line.', about);
mod.on('editReply', async ({ content, roleplay }, about) => {
  const m = roleplay && content.match(/<hp\\s+user="([+-]?\\d+)"\\s+char="([+-]?\\d+)"\\s*\\/?>/);
  if (!m) return;
  const s = await get(about);
  await set({ user: s.user + Number(m[1]), char: s.char + Number(m[2]) }, about);
  return content.replace(m[0], '').trim();
});
mod.command({
  name: 'hp', description: 'Set the HP: /hp 12 20 (yours, theirs)',
  run: async (text, about) => {
    if (!about.chat.roleplay) return { toast: 'Only in roleplays' };
    const [u, c] = text.split(/\\s+/).filter(Boolean).map(Number);
    const now = await get(about);
    const s = await set({ user: u >= 0 ? u : now.user, char: c >= 0 ? c : now.char }, about);
    return { toast: 'HP ' + s.user + ' / ' + s.char };
  },
});
mod.panel({
  name: 'HP', icon: '❤️', pin: true,
  render: async (about) => {
    if (!about.chat.roleplay) return 'Only in roleplays.';
    const [r, s] = [await mod.roleplay.get(about), await get(about)];
    if (!r.note) await tell(s, about);
    return '**' + r.user + '** ' + s.user + ' · **' + r.character + '** ' + s.char;
  },
});`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'scene-strip', name: 'Scene strip', version: '1.0.0', description: 'The scene sheet (time, place, mood…) always in view above the message box, in roleplays with the scene tracker on.', author: 'Chronicle', permissions: ['panel', 'roleplay'] },
    code: `mod.settings([{ key: 'fields', label: 'Fields to show', type: 'text', hint: 'Separated by commas. Empty: all of them.' }]);
mod.panel({
  name: 'Scene', icon: '🎬', pin: true,
  render: async () => {
    let r;
    try { r = await mod.roleplay.get(); } catch (e) { return 'Only in roleplays.'; }
    if (!r.sceneOn) return 'Switch on the scene tracker: ⋮ › Chat settings.';
    const want = String(await mod.setting('fields')).split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    const rows = Object.entries(r.scene).filter(([k]) => !want.length || want.includes(k.toLowerCase()));
    return rows.length ? rows.map(([k, v]) => '**' + k + '** ' + v).join(' · ') : 'Nothing yet: it fills in after the next reply.';
  },
});
for (const e of ['sceneChange', 'settingsChanged']) mod.on(e, () => mod.refresh('Scene'));`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'plot-twist', name: 'Plot twist', version: '1.1.0', description: '⋮ › Plot twist: the next reply brings something unexpected, from a list you can write yourself.', author: 'Chronicle', permissions: ['buttons', 'roleplay', 'chat'] },
    code: `mod.settings([{ key: 'twists', label: 'Your twists', type: 'text', default: 'someone unexpected arrives; a secret slips out; the weather turns against them; something valuable is gone; an old promise comes due', hint: 'Separated by semicolons' }]);
mod.button({
  name: 'twist', label: 'Plot twist', icon: '🌀', place: 'menu',
  run: async () => {
    const list = String(await mod.setting('twists')).split(';').map((x) => x.trim()).filter(Boolean);
    const pick = list[Math.floor(Math.random() * list.length)];
    if (!pick) return { toast: 'Write some twists in the mod’s settings first' };
    await mod.roleplay.note('In your next reply, work this in naturally: ' + pick + '.');
    return { toast: '🌀 Something is coming in the next reply' }; // not what: that would spoil it
  },
});
mod.on('afterReply', (r, about) => r.roleplay && mod.roleplay.note('', about));`,
  },
  {
    group: 'roleplay',
    manifest: { id: 'stat-bars', name: 'Stat bars', version: '1.0.0', description: 'Draws HP, mana, trust… as bars when a character writes a stats block, and tells the character how.', author: 'Chronicle', permissions: ['blocks'] },
    code: `mod.block({
  name: 'stats',
  hint: 'one line per value, e.g. "HP: 12/20" – drawn as bars. Use it when the numbers of a character change.',
  render: (text) => {
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
    const rows = text.split('\\n').map((l) => l.match(/^\\s*([^:]{1,30}):\\s*(-?\\d+)\\s*\\/\\s*(\\d+)/)).filter(Boolean);
    return { html: '<style>.r{display:grid;grid-template-columns:6em 1fr 4em;gap:8px;align-items:center;padding:3px 0;font-size:14px}.b{height:8px;border-radius:4px;background:var(--bg-3);overflow:hidden}.b i{display:block;height:100%;background:var(--accent)}</style>' +
      rows.map(([, k, a, b]) => '<div class="r"><span>' + esc(k) + '</span><span class="b"><i style="width:' + Math.max(0, Math.min(100, 100 * a / (b || 1))) + '%"></i></span><span>' + a + ' / ' + b + '</span></div>').join('') };
  },
});`,
  },
  {
    group: 'everyday',
    manifest: { id: 'quick-phrases', name: 'Quick phrases', version: '1.0.0', description: 'Your own buttons beside the message box: a tap writes the phrase. Write them in the mod’s settings.', author: 'Chronicle', permissions: ['buttons'] },
    code: `mod.settings([{ key: 'phrases', label: 'Phrases', type: 'text', default: 'Shorter=Say that again in three sentences.; Why=Why? Explain your reasoning step by step.', hint: 'Button=text, separated by semicolons' }]);
let undo = [];
async function build() {
  for (const f of undo) f(); // each button gave back a function that takes it away
  undo = String(await mod.setting('phrases')).split(';').map((x) => x.split('=')).filter((x) => x.length > 1 && x[0].trim()).slice(0, 8).map(([label, ...text], i) =>
    mod.button({ name: 'p' + i, label: label.trim(), run: () => ({ insert: text.join('=').trim() }) }));
}
mod.on('settingsChanged', build);
await build();`,
  },
  {
    group: 'everyday',
    manifest: { id: 'translate-button', name: 'Translate button', version: '1.1.0', description: 'A 🌐 under every message: its translation, in a page of its own. Uses your allowance.', author: 'Chronicle', permissions: ['buttons', 'chat', 'model', 'panel'] },
    code: `mod.settings([{ key: 'to', label: 'Translate into', type: 'text', default: 'English' }]);
let last = 'Tap 🌐 under a message first.';
mod.button({
  name: 'translate', label: 'Translate', icon: '🌐', place: 'message',
  run: async ({ text }) => {
    last = await mod.ask(text, { system: 'Translate the text into ' + (await mod.setting('to')) + '. Answer with the translation only, keeping its Markdown.' });
    return { open: 'Translation' };
  },
});
mod.panel({ name: 'Translation', icon: '🌐', render: () => last });`,
  },
  {
    group: 'everyday',
    manifest: { id: 'focus-timer', name: 'Focus timer', version: '1.0.0', description: 'A timer above the message box, e.g. 25 minutes, that tells you when it is over (while the app is open).', author: 'Chronicle', permissions: ['panel'] },
    code: `mod.settings([{ key: 'minutes', label: 'Minutes', type: 'number', default: 25 }]);
let end = 0;
mod.every(1, () => {
  if (end && Date.now() >= end) { end = 0; mod.toast('⏰ Time is up'); mod.refresh('Focus'); }
});
mod.panel({
  name: 'Focus', icon: '⏳', pin: true,
  render: () => ({ html: \`<style>body{display:flex;gap:12px;align-items:center}button{min-height:40px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--bg-3);color:inherit;font:inherit}</style>
<b id="t"></b><button id="b"></button><script>
let end = 0;
const show = () => { const s = Math.max(0, Math.round((end - Date.now()) / 1000)); t.textContent = end ? Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0') : 'Not running'; b.textContent = end ? 'Stop' : 'Start'; };
const ask = async (tap) => { end = await panel.call({ tap }); show(); };
b.onclick = () => ask(true); setInterval(show, 1000); ask(false);
</script>\` }),
  onMessage: async ({ tap }) => {
    if (tap) end = end ? 0 : Date.now() + 60000 * Math.max(0.1, await mod.setting('minutes'));
    return end;
  },
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'read-first', name: 'Read before edit', version: '1.0.0', description: 'The assistant can change part of a file only after it has read it in this chat (or written it itself). For files in the chat and on your PC; helpers too.', author: 'Chronicle', permissions: ['toolhook', 'storage'] },
    code: `// Which files were read is kept with the reply (mod.state), so Retry, a swipe and a fork know the right ones.
const EDITS = { edit_file: 'here', apply_patch: 'here', pc_edit: 'pc' };
const SEEN = { read_file: 'here', write_file: 'here', edit_file: 'here', apply_patch: 'here', pc_read: 'pc', pc_write: 'pc', pc_edit: 'pc' };
const clean = (p) => String(p || '').trim().replace(/\\\\/g, '/').replace(/^\\/workspace\\//, '').replace(/^(\\.\\/)+/, '');
// a patch names its files itself
const inPatch = (t, kinds) => [...String(t || '').matchAll(new RegExp('^\\\\*\\\\*\\\\* (?:' + kinds + '): (.+)$', 'gm'))].map((m) => m[1]);
const filesOf = (name, args, kinds) => (name === 'apply_patch' ? inPatch(args.patch, kinds) : [args.path]).map(clean).filter(Boolean);
// cat, head, tail, less and sed -n show a file too
const shown = (cmd) => [...String(cmd || '').matchAll(/(?:^|[;&|]\\s*)(?:cat|head|tail|less|sed -n)\\s+([^;&|<>]+)/g)].flatMap((m) => m[1].split(/\\s+/)).map((w) => clean(w.replace(/['"]/g, ''))).filter((w) => /\\w/.test(w) && w[0] !== '-');
// a helper knows only what it read itself
const keyOf = (where, about) => about.by + ' ' + where;
// several files are read side by side: noted one after the other, or one would overwrite the other
let line = Promise.resolve();
const inTurn = (f) => (line = line.then(f, f));

mod.guard(async ({ name, args }, about) => {
  if (!EDITS[name]) return;
  await line;
  const seen = ((await mod.state.get(about)) || {})[keyOf(EDITS[name], about)] || [];
  const not = filesOf(name, args, 'Update File').find((p) => !seen.includes(p));
  if (not) return { block: 'read ' + not + ' first (' + (EDITS[name] === 'pc' ? 'pc_read' : 'read_file') + '), then make the change' };
});
mod.on('afterTool', ({ name, args, ok }, about) => {
  if (!ok || !(SEEN[name] || name === 'shell')) return;
  const files = SEEN[name] ? filesOf(name, args, 'Update File|Add File|Move to') : shown(args.command);
  if (!files.length) return;
  return inTurn(async () => {
    const s = (await mod.state.get(about)) || {};
    const key = keyOf(SEEN[name] || 'here', about);
    const all = [...new Set([...(s[key] || []), ...files])];
    while (JSON.stringify(all).length > 6000) all.shift(); // the oldest go first
    await mod.state.set({ ...s, [key]: all }, about);
  });
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'checked-commit', name: 'Checked commits', version: '1.0.0', description: 'No git commit or push after changes until the project’s checks have passed. You choose which commands count, and whether it refuses or asks you.', author: 'Chronicle', permissions: ['toolhook', 'storage'] },
    code: `mod.settings([
  { key: 'checks', label: 'Commands that count as a check', type: 'text', default: 'npm test, npm run test, npm run lint, npx vitest, npx jest, npx eslint, npx tsc, node --test, pytest, python -m unittest, ruff, cargo test, cargo check, go test, make test, ./gradlew', hint: 'Separated by commas' },
  { key: 'when', label: 'When the checks did not pass', type: 'choice', options: ['Refuse', 'Ask me'], default: 'Refuse' },
  { key: 'push', label: 'Also before git push', type: 'switch', default: true },
]);
const WRITES = ['write_file', 'edit_file', 'apply_patch', 'move_file', 'delete_file'];
const NOTES = /\\.(md|markdown|txt|rst)$/i; // no check needed for these
const FAILED = /\\b[1-9]\\d* (?:tests? |checks? )?(?:failed|failing|failures?|errors?|problems?)\\b|^\\s*(?:FAIL|FAILED|not ok)\\b|npm ERR!|npm error/m;
const checksIn = async (cmd) => String(await mod.setting('checks')).split(',').map((x) => x.trim()).filter((x) => x && cmd.includes(x));
let line = Promise.resolve();
const inTurn = (f) => (line = line.then(f, f));
const get = async (about) => (await mod.state.get(about)) || { changed: false, last: '', ok: null };

mod.guard(async ({ name, args }, about) => {
  if (name !== 'shell') return;
  const cmd = String(args.command || '');
  const at = cmd.search((await mod.setting('push')) ? /\\bgit\\s[^;&|\\n]*\\b(commit|push)\\b/ : /\\bgit\\s[^;&|\\n]*\\bcommit\\b/);
  if (at < 0) return;
  // "npm test && git commit": the commit only runs when the check passed
  const before = cmd.slice(0, at);
  if (/&&\\s*(git add[^;&|\\n]*&&\\s*)?$/.test(before) && !/[;|\\n]/.test(before) && (await checksIn(before)).length) return;
  await line;
  const s = await get(about);
  const why = s.ok === false ? 'the last check failed (' + s.last + ')' : s.ok === null && s.last ? 'the check has not finished yet (' + s.last + ')' : s.changed ? 'files changed and no check ran since' : '';
  if (!why) return;
  if ((await mod.setting('when')) === 'Ask me') return { ask: why[0].toUpperCase() + why.slice(1) + '.' };
  return { block: why + '. Run the project\\'s checks until they pass, then commit' };
});
mod.on('afterTool', ({ name, args, result, ok }, about) => {
  if (WRITES.includes(name)) {
    const files = args.patch ? [...String(args.patch).matchAll(/^\\*\\*\\* (?:Add|Update|Delete) File: (.+)$/gm)].map((m) => m[1]) : [args.to || args.path || ''];
    if (!ok || files.every((f) => NOTES.test(f.trim()))) return;
    return inTurn(async () => mod.state.set({ changed: true, last: '', ok: null }, about));
  }
  if (name !== 'shell' && name !== 'shell_job') return;
  return inTurn(async () => {
    const s = await get(about);
    const [check] = name === 'shell' ? await checksIn(String(args.command || '')) : [s.ok === null && s.last];
    if (!check) return;
    // the line at the end of a result has the exit code; a command that still runs has none yet
    const exit = /exit=(-?\\d+)[^\\n]*$/.exec(String(result).trimEnd());
    if (!exit && name === 'shell_job') return;
    let passed = exit ? exit[1] === '0' : null;
    // "npm test | tail": that exit code is tail's, so the output has to say whether something failed
    if (passed && FAILED.test(result)) passed = false;
    await mod.state.set({ changed: s.changed && !passed, last: check, ok: passed }, about);
  });
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'short-results', name: 'Shorter results', version: '1.0.0', description: 'Shortens long results of commands, pages and MCP tools: repeated lines go, the start, the end and lines with errors stay. A chip shows about how much it saved.', author: 'Chronicle', permissions: ['toolhook'] },
    code: `mod.settings([
  { key: 'max', label: 'Keep at most (characters)', type: 'number', default: 4000 },
  { key: 'tools', label: 'Results of', type: 'text', default: 'shell, shell_job, run_python, fetch_url, web_search, browser, mcp_', hint: 'Tool names or how they start, separated by commas. Files that are read are better left out: the assistant needs them whole to edit them.' },
]);
const MARK = /error|fail|exception|traceback|warning|denied|not found|\\.out\\//i; // lines that matter
let saved = 0;
function shorten(text, max) {
  // the app's own last line ([surface=… ok=…]) stays as it is
  const tail = (text.match(/\\n?\\[surface=[^\\]]*\\]\\s*$/) || [''])[0];
  let body = tail ? text.slice(0, -tail.length) : text;
  // colours, progress bars that write over themselves, the same line again and again
  body = body.replace(/\\x1b\\[[0-9;?]*[A-Za-z]/g, '').replace(/[^\\n]*\\r(?!\\n)/g, '');
  const lines = [];
  let same = 0;
  for (const l of body.split('\\n')) {
    if (lines.length && l === lines[lines.length - 1]) { same++; continue; }
    if (same > 1) lines.push('(the line above ' + same + ' more times)');
    same = 0;
    lines.push(l);
  }
  if (same > 1) lines.push('(the line above ' + same + ' more times)');
  body = lines.join('\\n');
  if (body.length <= max) return body + tail;
  // the start, the end, and what looks like an error in between
  const head = body.slice(0, Math.floor(max * 0.45));
  const end = body.slice(-Math.floor(max * 0.35));
  const mid = body.slice(head.length, body.length - end.length);
  let room = Math.floor(max * 0.2);
  const kept = [];
  for (const l of mid.split('\\n')) {
    if (!MARK.test(l) || room < 20) continue;
    kept.push(l.slice(0, room));
    room -= l.length + 1;
  }
  const left = mid.length - kept.join('\\n').length;
  return head + '\\n… [' + left + ' characters left out by the mod “Shorter results”' + (kept.length ? '; lines from there that look important:' : '') + ']\\n' + (kept.length ? kept.join('\\n') + '\\n…\\n' : '') + end + '\\n[Need the rest? Ask for less at a time: grep, head, a line range.]' + tail;
}
mod.on('afterTool', async ({ name, result }) => {
  const max = Math.max(1000, Number(await mod.setting('max')) || 4000);
  if (result.length <= max) return;
  const tools = String(await mod.setting('tools')).split(',').map((x) => x.trim()).filter(Boolean);
  if (!tools.some((t) => name === t || (t.endsWith('_') && name.startsWith(t)))) return;
  const out = shorten(result, max);
  if (out.length >= result.length) return;
  saved += result.length - out.length;
  mod.status('✂ ~' + Math.max(0.1, Math.round(saved / 360) / 10) + 'K tokens');
  return { result: out };
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'tool-log', name: 'Tool log', version: '1.1.0', description: 'A page with the last 50 tool calls: what was called with what, how long it took, how much came back.', author: 'Chronicle', permissions: ['toolhook', 'panel'] },
    code: `const log = [];
const started = new Map();
mod.on('beforeTool', ({ name }, { callId, by }) => { started.set(callId || by + name, Date.now()); });
mod.on('afterTool', ({ name, args, result, ok }, { callId, by }) => {
  const ms = Date.now() - (started.get(callId || by + name) || Date.now());
  started.delete(callId || by + name);
  log.unshift((ok ? '' : '✗ ') + '**' + name + '**' + (by === 'main' ? '' : ' (' + by + ')') + ' · ' + ms + ' ms · ' + String(result).length + ' characters back\\n\\n\`\`\`json\\n' + JSON.stringify(args, null, 1).slice(0, 600) + '\\n\`\`\`');
  log.length = Math.min(log.length, 50);
  mod.refresh('Tool log');
});
mod.panel({ name: 'Tool log', icon: '🪵', description: 'The last 50 tool calls', render: () => log.join('\\n\\n') || 'No tool call yet.' });`,
  },
  {
    group: 'developer',
    manifest: { id: 'json-tree', name: 'JSON tree', version: '1.0.0', description: 'JSON code blocks in messages become a tree you can fold; </> Code shows the text again.', author: 'Chronicle', permissions: ['blocks'] },
    code: `const esc = (t) => String(t).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
const tree = (v, k, deep) => {
  const key = k === undefined ? '' : '<b>' + esc(k) + '</b>: ';
  if (v === null || typeof v !== 'object') return '<div>' + key + esc(JSON.stringify(v)) + '</div>';
  const kids = Object.entries(v);
  return '<details' + (deep < 2 ? ' open' : '') + '><summary>' + key + (Array.isArray(v) ? '[' + kids.length + ']' : '{' + kids.length + '}') + '</summary>' + kids.slice(0, 500).map(([a, b]) => tree(b, a, deep + 1)).join('') + '</details>';
};
mod.block({
  name: 'json',
  render: (text) => ({ html: '<style>body{font:13px/1.6 monospace;overflow-wrap:anywhere}details>*:not(summary){margin-left:14px}</style>' + tree(JSON.parse(text), undefined, 0) }),
});`,
  },
  {
    group: 'developer',
    manifest: { id: 'prompt-size', name: 'Prompt size', version: '1.0.0', description: 'A chip with how big the last request was, and which part of it is the system prompt.', author: 'Chronicle', permissions: ['request'] },
    code: `const k = (n) => (n / 4000).toFixed(1) + 'K'; // about 4 characters are a token
mod.on('beforeRequest', ({ system, messages }) => {
  const rest = messages.reduce((n, m) => n + m.content.length, 0);
  mod.status('≈' + k(system.length + rest) + ' (system ' + k(system.length) + ')');
});`,
  },
  {
    group: 'looks',
    manifest: { id: 'midnight-theme', name: 'Midnight blue', version: '1.0.0', description: 'Deep blue at night, cool white by day.', author: 'Chronicle', permissions: ['theme'] },
    code: `mod.theme({
  light: { bg: '#f7f9fd', 'bg-2': '#edf1f9', 'bg-3': '#e0e7f3', line: '#cbd5e6', text: '#131a29', 'text-2': '#42506a', 'text-3': '#56637c', accent: '#2450b2', 'accent-ink': '#ffffff', user: '#dde6f7', code: '#eef2fa' },
  dark: { bg: '#0b1020', 'bg-2': '#111831', 'bg-3': '#1a2342', line: '#2a3558', text: '#e4eaf8', 'text-2': '#a9b6d6', 'text-3': '#8f9dc0', accent: '#8fb0ff', 'accent-ink': '#0b1020', user: '#1c2850', code: '#0f1630' },
});`,
  },
  {
    group: 'looks',
    manifest: { id: 'dusk-gradient', name: 'Dusk gradient', version: '1.0.0', description: 'A soft gradient behind the chat: plum to blue at night, peach to sky by day.', author: 'Chronicle', permissions: ['theme'] },
    code: `// background: 2 to 4 colours and an angle (180: from top to bottom). bg stays a plain colour, for sheets and lists.
mod.theme({
  light: { bg: '#fbf7f6', 'bg-2': '#f4eeee', 'bg-3': '#e9e1e2', line: '#dccfd2', accent: '#8a2f5b', 'accent-ink': '#ffffff', user: '#f0dfe6', background: { colors: ['#ffe3d3', '#f6e4f2', '#d9e8fb'], angle: 170 } },
  dark: { bg: '#100c18', 'bg-2': '#191325', 'bg-3': '#241c34', line: '#382c4d', accent: '#e39ac4', 'accent-ink': '#1a0f1c', user: '#2c2140', background: { colors: ['#3a1236', '#1d1440', '#0c2140'], angle: 170 } },
});`,
  },
];

/** (a description with a comment's end in it must not end the header) */
export const headerFor = (m) => `/*! @mod ${JSON.stringify(m, null, 2).replace(/\*\//g, '*\\/')} */\n\n`;
