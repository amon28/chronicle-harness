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
    manifest: { id: 'tool-guard', name: 'Tool guard', version: '1.0.0', description: 'Blocks the assistant from deleting files (workspace or phone folder) and from reading pages on the hosts you list.', author: 'Chronicle', permissions: ['toolhook'] },
    code: `const BLOCKED_HOSTS = ['example-bank.com']; // edit this list
mod.on('beforeTool', ({ name, args }) => {
  if (name === 'delete_file' || name === 'phone_delete') return { block: 'deleting files is switched off' };
  if (name === 'fetch_url') {
    const urls = [].concat(args.urls || args.url || []);
    const bad = urls.find((u) => BLOCKED_HOSTS.some((h) => String(u).includes(h)));
    if (bad) return { block: 'reading ' + bad + ' is not allowed' };
  }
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
    manifest: { id: 'explain-button', name: 'Explain button', version: '1.0.0', description: 'A 💡 under each reply: explains it in simple words, in a page of its own. Uses your allowance.', author: 'Chronicle', permissions: ['buttons', 'chat', 'model', 'panel'] },
    code: `mod.settings([{ key: 'level', label: 'Explain it to', type: 'choice', options: ['a child', 'a beginner', 'an expert in a hurry'], default: 'a beginner' }]);
let last = 'Tap 💡 under a reply first.';
mod.button({
  name: 'explain', label: 'Explain simply', icon: '💡', place: 'message', on: 'assistant',
  run: async ({ text }) => {
    last = await mod.ask(text, { system: 'Explain this text to ' + (await mod.setting('level')) + ', in at most 150 words and in the language of the text.' });
    return { toast: 'Ready: ⋮ › More › Mod panels › Explained' };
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
    manifest: { id: 'fate-die', name: 'Fate die', version: '1.0.0', description: 'A 🎲 beside the message box in roleplays: rolls a d20, and the next reply has to follow how it went. Needs the Dice roller.', author: 'Chronicle', permissions: ['buttons', 'roleplay', 'chat', 'share'], requires: ['dice'] },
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
mod.on('afterReply', (r) => r.roleplay && mod.roleplay.note('')); // once told, it is over`,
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
    manifest: { id: 'plot-twist', name: 'Plot twist', version: '1.0.0', description: '⋮ › Plot twist: the next reply brings something unexpected, from a list you can write yourself.', author: 'Chronicle', permissions: ['buttons', 'roleplay', 'chat'] },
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
mod.on('afterReply', (r) => r.roleplay && mod.roleplay.note(''));`,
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
    manifest: { id: 'translate-button', name: 'Translate button', version: '1.0.0', description: 'A 🌐 under every message: its translation, in a page of its own. Uses your allowance.', author: 'Chronicle', permissions: ['buttons', 'chat', 'model', 'panel'] },
    code: `mod.settings([{ key: 'to', label: 'Translate into', type: 'text', default: 'English' }]);
let last = 'Tap 🌐 under a message first.';
mod.button({
  name: 'translate', label: 'Translate', icon: '🌐', place: 'message',
  run: async ({ text }) => {
    last = await mod.ask(text, { system: 'Translate the text into ' + (await mod.setting('to')) + '. Answer with the translation only, keeping its Markdown.' });
    mod.refresh('Translation');
    return { toast: 'Ready: ⋮ › More › Mod panels › Translation' };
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
    manifest: { id: 'tool-log', name: 'Tool log', version: '1.0.0', description: 'A page with the last 50 tool calls: what was called with what, how long it took, how much came back.', author: 'Chronicle', permissions: ['toolhook', 'panel'] },
    code: `const log = [];
const started = new Map();
mod.on('beforeTool', ({ name }) => { started.set(name, Date.now()); });
mod.on('afterTool', ({ name, args, result }) => {
  const ms = Date.now() - (started.get(name) || Date.now());
  log.unshift('**' + name + '** · ' + ms + ' ms · ' + String(result).length + ' characters back\\n\\n\`\`\`json\\n' + JSON.stringify(args, null, 1).slice(0, 600) + '\\n\`\`\`');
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
];

export const headerFor = (m) => `/*! @mod ${JSON.stringify(m, null, 2)} */\n\n`;
