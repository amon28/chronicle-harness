# Chronicle mods

Mods are small JavaScript add-ons that extend Chronicle (the harness around your model). A mod can:

- give the assistant **new tools** it can call (`mod.tool`)
- add **slash commands** to the message box (`mod.command`)
- **change the prompt** just before it is sent (`beforeRequest`), **react to replies** (`afterReply`) or **reword what you send** (`userMessage`)
- show a **status chip** next to the message box (`mod.status`)
- add **buttons** beside the message box or under messages (`mod.button`)
- add a **page**, also one you can tap (`mod.panel`)
- change the app's **colours** (`mod.theme`)
- **rewrite replies** (`editReply`) and **ask a model** by itself (`mod.ask`)
- have its **own settings** in the Mods screen (`mod.settings`)
- keep a little **saved data** (`mod.storage`)
- reach **specific websites** if you allow it (`mod.fetch`)
- keep a **strip always on screen** above the message box (`mod.panel` with `pin: true`), or an item in the chat's ⋮ menu
- **draw its own code blocks** in messages (`mod.block`)
- take part in **roleplays**: read and change the scene sheet, give the character a note (`mod.roleplay`)
- **work together with other mods**: offer functions, use theirs, wait for them (`mod.provide`, `mod.inject`)

Manage mods in **Settings › Tools & agent › 🧩 Mods**. There you can pick a ready-made one (Everyday, Roleplay, Developer, Looks), install one from a file or a link, switch mods on and off, choose whether one works in every chat, only with assistants or only in roleplays, see where its parts are and what it is allowed to do, edit its source, share it, and remove it. The **🧩 Mod Builder** persona writes mods for you.

> Mods run **inside Chronicle on your phone**. They can add buttons, pages and colours to the app, but not change its own screens otherwise, and they only get the permissions you approve.

---

## 1. A mod file

A mod is one `.js` file that starts with a header comment, or a `.zip` containing `mod.json` and `main.js`.

```js
/*! @mod {
  "id": "word-count",
  "name": "Word count",
  "version": "1.0.0",
  "description": "/count <text> tells you how long a text is",
  "author": "you",
  "permissions": ["commands"]
} */

mod.command({
  name: 'count',
  description: 'Count the words in some text',
  run: async (text) => ({ toast: `${text.trim().split(/\s+/).filter(Boolean).length} words` }),
});
```

The header is JSON. Fields:

| field | meaning |
|---|---|
| `id` | lowercase words with hyphens; the mod's identity (installing the same id again updates it) |
| `name`, `version`, `description`, `author` | shown in the Mods screen |
| `permissions` | what the mod may use (see below). Anything not listed is refused |
| `requires` | optional, services of other mods it cannot work without, e.g. `["dice"]`: it starts when they are there and stops when one goes away (needs `share`) |
| `provides` | optional, the services it offers with `mod.provide`, so the app can say which mod to install (needs `share`) |

For a mod only one kind of chat needs, tell the user they can set “Works in” under it on the Mods screen.

The code after the header is plain JavaScript. A global `mod` object is available; top-level `await` works.

---

## 2. Permissions

You see this list when you install a mod, and can read it again any time in the Mods screen.

| permission | what it allows |
|---|---|
| `tools` | `mod.tool(...)` – new tools for the assistant |
| `commands` | `mod.command(...)` – slash commands |
| `chat` | the `afterReply` and `userMessage` hooks: the mod sees what you write and what the assistant replies |
| `request` | the `beforeRequest` hook: the mod sees the whole prompt (system prompt, memories, history) and may add to it |
| `storage` | `mod.storage` – up to 256 KB of the mod's own data |
| `search` | `mod.searchSource` – add your own source to the assistant's `web_search` |
| `panel` | `mod.panel` – a page in the chat menu (⋮ › More › Mod panels), or a strip above the message box |
| `buttons` | `mod.button` – buttons beside the message box; under messages too, together with `chat` |
| `theme` | `mod.theme` – the app's colours |
| `edit` | the `editReply` hook: what it returns replaces the reply (sensitive) |
| `model` | `mod.ask` – ask a model; uses the user's allowance, at most 30 times an hour (sensitive) |
| `blocks` | `mod.block` – draw code blocks of one language name in messages |
| `roleplay` | `mod.roleplay` and the `sceneChange` event: names, the scene sheet, notes to the character (sensitive) |
| `send` | `mod.chat.insert` / `mod.chat.send`: write in the box, send by itself; at most 30 sent an hour (sensitive) |
| `share` | services and events between mods (sensitive: what one mod may see can reach the other) |
| `toolhook` | `mod.on('beforeTool' / 'afterTool')` – see, change or block every tool call the assistant makes (sensitive) |
| `net:example.com` | `mod.fetch` to that one host (https only). Use one entry per host |
| `net:*` | `mod.fetch` to **any** website. A mod with this can send anything it can see anywhere – install only mods you trust |

`chat`, `request`, `toolhook`, `edit`, `model`, `roleplay`, `send`, `share` and `net:*` are marked as sensitive in the install screen.

---

## 3. The `mod` API

**Everything you add can be taken away again.** `mod.tool`, `command`, `button`, `panel`, `block`, `searchSource`, `theme`, `on`, `provide`, `inject`, `every` and `effect` each return a function that undoes them. Call them at any time, not only at the start: a mod can add buttons when a setting changes and remove the old ones.

```js
let undo = [];
async function build() {
  undo.forEach((f) => f());
  undo = (await mod.setting('names')).split(',').map((n, i) => mod.button({ name: 'b' + i, label: n.trim(), run: () => ({ insert: n }) }));
}
mod.on('settingsChanged', build);
await build();
```

### `mod.tool({ name, description, parameters, run })`
Adds a tool the assistant can call (only in chats with 🛠 Tools on). `name` is `lowercase_with_underscores`; `parameters` is a JSON Schema object; `run(args, ctx)` returns a string or any JSON value. The tool is shown to the model as `mod_<modid>__<name>`.

```js
mod.tool({
  name: 'roll',
  description: 'Roll dice, e.g. 2d6',
  parameters: { type: 'object', properties: { dice: { type: 'string' } }, required: ['dice'] },
  run: async ({ dice }) => {
    const [n, s] = dice.split('d').map(Number);
    const rolls = Array.from({ length: n || 1 }, () => 1 + Math.floor(Math.random() * (s || 6)));
    return `${rolls.join(' + ')} = ${rolls.reduce((a, b) => a + b, 0)}`;
  },
});
```

### `mod.command({ name, description, run })`
Adds `/name` to the message box (it also shows in the `/` menu). `run(args, ctx)` gets the text after the command and returns:

- a **string** → put into the message box
- `{ insert: "text" }` → put that text into the message box
- `{ insert: "text", send: true }` → put it in the box and send it
- `{ toast: "message" }` → show a short message
- nothing → the command is just done

### `mod.on(event, handler)`
A mod may have several handlers for an event; they run one after the other, each with what the one before made of it. Mods run in the order of the Mods screen (the user can move one up). A handler that takes longer than 2.5 seconds is skipped.

| event | needs | handler receives | may return |
|---|---|---|---|
| `userMessage` | `chat` | the text you are about to send | a new string to send instead |
| `beforeRequest` | `request` | `{ model, persona: {id, name}, system, messages: [{role, content}] }` – a text view of the prompt (pictures and tool results are summarized) | `{ system?, prepend?, append? }` – a new system prompt, messages to insert right after it, and messages to add at the end. Each message is `{ role: 'system'\|'user'\|'assistant', content }` |
| `editReply` | `edit` | `{ content, persona, conversation, roleplay }`, once the reply is finished | a new text for the reply; it is what the user sees and what is kept |
| `chatOpen` | `chat` | `{ conversation: {id, title} }` when the user opens a chat | nothing |
| `sceneChange` | `roleplay` | `{ scene: { field: value }, conversation }` when the scene sheet changed | nothing |
| `mod:<name>` | `share` | `{ from, data }`, sent by another mod with `mod.emit` | nothing |
| `settingsChanged` | – | `{ key, value }` of one of the mod's own settings | nothing |
| `afterReply` | `chat` | `{ content, model, persona, conversation: {id, title}, roleplay }` | nothing (runs in the background) |

```js
mod.on('beforeRequest', (req) => ({ append: [{ role: 'system', content: `Today is ${new Date().toDateString()}.` }] }));
```

### `mod.searchSource({ name, description, run })` (needs `search`)
Adds a source to the assistant's **web search**. Whenever the assistant calls `web_search`, every search source of every running mod is asked too, and its results are listed under their own heading (`Mod name · source name`) next to the normal engines. Use it for a site-specific search (a wiki, your own notes API, a forum), or any search service the built-in engines don't cover.

```js
mod.searchSource({
  name: 'wiki',
  description: 'Search Wikipedia',
  run: async (query, { max }) => {
    const r = await mod.fetch('https://en.wikipedia.org/w/rest.php/v1/search/page?q=' + encodeURIComponent(query) + '&limit=' + max);
    return JSON.parse(r.body).pages.map((p) => ({ title: p.title, url: 'https://en.wikipedia.org/wiki/' + p.key, snippet: p.description || '' }));
  },
});
```
`run(query, { max })` returns an array of `{ title, url, snippet }` (30 s limit). A source that fails or times out never breaks the search – the assistant just sees "(failed: …)" under its heading. A source that calls a website needs the matching `net:host` permission too.

### `mod.panel({ name, icon, description, render })` (needs `panel`)
Adds a page to the chat menu (⋮ › More › **Mod panels**). `render()` returns Markdown text; it is drawn when the user opens the panel and again on **Refresh**. Use it for a dashboard, notes, a status page or a log. 
For a page the user can tap, `render()` returns `{ html }` instead: body content with `<style>` and `<script>`, everything inline (no internet, no storage). It gets the colours `--bg`, `--bg-3`, `--text`, `--line`, `--accent`. In the page, `await panel.call(data)` sends data to the mod's `onMessage(data)` and gives back what it returns; `panel.refresh()` draws the page again. Keep the data in `mod.storage`: the page starts new each time.

```js
mod.panel({
  name: 'Counter',
  render: () => ({ html: '<button id="b">…</button><script>const go = async (add) => (b.textContent = await panel.call({ add })); b.onclick = () => go(1); go(0);</script>' }),
  onMessage: async ({ add }) => {
    const n = ((await mod.storage.get('n')) || 0) + add;
    await mod.storage.set('n', n);
    return n;
  },
});
```

**Always on screen:** with `pin: true` the panel is also a strip above the message box (at most a third of the screen; a tap on its title folds it). Call `mod.refresh('Counter')` when what it shows has changed.

### `mod.block({ name, hint, render })` (needs `blocks`)
Draws the code blocks of one language in messages: a reply with a ```` ```stats ```` block is given to the block named `stats`. `render(text)` returns Markdown or `{ html }` (as a panel's page; it cannot call the mod). `hint` (300 characters) is told to the model, so it knows when to write such a block; leave it out for a kind that exists already, like `json`. “</> Code” shows the text again.

```js
mod.block({
  name: 'stats',
  hint: 'one line per value, e.g. "HP: 12/20", when a number of a character changes',
  render: (text) => text.split('\n').map((l) => '- ' + l).join('\n'),
});
```

### `mod.chat` (needs `chat` to read, `send` to write)
About the chat on screen. `await mod.chat.info()` → `{ id, title, roleplay, model, persona: {id, name}, messages }`. `await mod.chat.messages(10)` → the last ones, `[{ role, content, at }]`, at most 50. `await mod.chat.insert(text)` adds text to the message box; `await mod.chat.send(text)` sends it as the user's message (after a running reply). Prefer a button that returns `{ insert }`: the user sees what is sent.

### `mod.roleplay` (needs `roleplay`)
For the roleplay on screen; elsewhere each throws.
- `await mod.roleplay.get()` → `{ character, user, scene: { Location: '…' }, sceneOn, note, conversation }`
- `await mod.roleplay.setScene({ Location: 'the harbour' })` changes fields of the scene sheet, or adds them. The scene tracker must be on in the chat.
- `await mod.roleplay.note('It starts to rain.')` – the character follows it in every reply until you change it or give `''`. One note per mod and chat, 1,500 characters. For one reply only, clear it in `afterReply`. Works in Claude Code roleplays too.

### Mods that work together (needs `share`)
A mod can offer functions as a **service**, and use those of others:

```js
// in the mod "dice"                      // in another mod
mod.provide('dice', {                     mod.inject(['dice'], ({ dice }, scope) => {
  roll: async (sides) =>                    scope.command({
    1 + Math.floor(Math.random() * sides),    name: 'd20', run: async () => ({ insert: String(await dice.roll(20)) }),
});                                         });
                                          });
```

- `mod.inject(names, fn)` runs `fn(services, scope)` once all the services are there, whichever mod starts first. `scope` is a `mod` of its own: what you add with it goes away when a service does, and comes back with it. Return a function for other cleaning up.
- `mod.use('dice')` gives the service now, or `null`. With `"requires": ["dice"]` in the header the whole mod waits, so `mod.use` never gives `null` when it starts.
- Every function of a service is asynchronous, takes and returns plain data, and may take 30 seconds. The first mod in the list offers a name when two do.
- `mod.emit('level-up', { to: 3 })` tells every other mod; they hear it with `mod.on('mod:level-up', ({ from, data }) => …)`.

### `mod.every(seconds, fn)` and `mod.effect(fn)`
`every` runs `fn` again and again while the app is open. `effect` runs `fn` once and keeps what it returns as the way to undo it.

### `mod.button({ name, label, icon, place, on, run })` (needs `buttons`)
Adds a button beside the message box, or with `place: 'message'` under every message (`on: 'assistant'` or `'user'` for one side only; needs `chat` too), or with `place: 'menu'` in the chat's ⋮ menu. `icon` is one emoji. `run(ctx)` gets `{ text, role, conversation }` for a message and `{ draft, conversation }` beside the box (nothing without `chat`), and returns the same as a slash command: a string or `{ insert, send, toast }`. It may take up to 90 seconds.

### `mod.theme({ light, dark })` (needs `theme`)
Sets colours of the app for its light and dark look; `null` takes them away. Each is an object of `#rrggbb` values: `bg`, `bg-2`, `bg-3` (page, sheets, fields), `line`, `text`, `text-2`, `text-3`, `accent`, `accent-ink` (text on the accent), `user` (the user's bubbles), `danger`, `code`, `rp-action`, `rp-quote`. Leave out what stays. Give both halves, and keep text readable on every background.

### `mod.settings([{ key, label, type, default, options, hint }])`
Declares settings of the mod, shown in the Mods screen under it. `type`: `text`, `switch`, `number` or `choice` (with `options`). Read one with `await mod.setting(key)`; `mod.on('settingsChanged', …)` tells when the user changed one. Saved as plain text and in backups: do not ask for passwords or keys.

### `mod.ask(prompt, { system })` (needs `model`)
Asks the user's helper model and gives back its answer as text. No tools, no chat history: put what it needs into the prompt (up to 40,000 characters). Call it from a button, a command, a tool or a panel; the 2.5-second hooks are too short for it.

### `mod.on('beforeTool' | 'afterTool', handler)` (needs `toolhook`)
Sees every tool call the assistant makes – built-in tools, MCP tools and other mods' tools.
- `beforeTool({ name, args })` runs before the tool. Return `{ block: 'reason' }` to stop it (the assistant is told why), or `{ args: {...} }` to change what it is called with.
- `afterTool({ name, args, result })` runs after. Return `{ result: 'text' }` to replace what the assistant sees (to redact, shorten or reformat).

Hooks have 2.5 s; a hook that fails or times out is skipped (the tool still runs). Because it sees your tool arguments and results, `toolhook` is marked as sensitive in the install screen. Typical uses: a guard that blocks dangerous calls, an audit log, redaction of secrets, or defaults for arguments.

### `mod.status(text)`
Shows a short text (40 characters) in a chip beside the message box. Pass `''` to remove it.

### `mod.toast(text)` · `mod.log(...)`
`toast` shows a message at the bottom of the screen. `log` writes to the mod's log (Mods screen › the mod › Source & logs, live). `console.log` and errors outside a call go there too.

### `mod.storage` (needs `storage`)
`await mod.storage.get(key)` → value or `null` · `await mod.storage.set(key, value)` · `await mod.storage.remove(key)`. Values must be JSON. 256 KB per mod.

### `mod.fetch(url, { method, headers, body })` (needs `net:host`)
Returns `{ status, ok, body }` where `body` is text (`text` is the same). `https://` only; addresses on your phone or home network are refused; no cookies are sent; responses over 2 MB are cut.

```js
const r = await mod.fetch('https://api.github.com/repos/torvalds/linux');
return JSON.parse(r.body).stargazers_count;
```

### `mod.id`, `mod.name`, `mod.version`
The values from the header.

---

## 4. What a mod cannot do

Each mod runs in its own sandboxed frame: no access to the app's pages, your chats, memories or API keys except through the hooks above; no storage of its own except `mod.storage`; and the browser blocks every network request – `fetch`, `XMLHttpRequest`, `WebSocket` and the like do not exist inside a mod. The only way to reach a website is `mod.fetch`, which only allows hosts the mod listed and you approved.

This is a strong barrier, not a guarantee against a determined attacker. **Only install mods from people you trust, and read the permissions.** A mod with `chat` or `request` can see your conversations; one that also has `net:…` can send what it sees to that site.

---

## 5. Installing and updating

- **Ready-made:** the Mods screen has a list you can install with one tap, by kind.
- **From a file:** Mods › **From a file or a link** › **+ From file** and pick a `.js` or `.zip`.
- **From a link:** the same place, paste an `https://` link to a `.js` file (for example a raw GitHub link).
- **Newer versions:** 🧩 Mods › **Check for newer versions** looks at the links your mods came from. A newer one opens the same install screen (permissions and code) before it replaces yours; nothing updates by itself.
- **Edit:** a mod › **Source & logs**: change the code there and tap **Install my changes**; **↻ Restart** starts it again, **Share as a file** gives it to someone else.
- **Update:** installing a mod with the same `id` replaces it. If the new version asks for more permissions, the install screen highlights them.
- **Turn off / remove:** the switch in the list disables a mod without deleting it; **Remove** deletes it and its saved data.

If a mod fails to start, the Mods screen shows the error and the mod stays off until you fix or reinstall it.

---

## 6. Writing one with the Mod Builder

Start a chat with the **🧩 Mod Builder** persona (Mods › **✨ Describe one, an assistant writes it**). Describe what you want. It reads this guide, writes the mod, and installs it with `save_mod` – you always get the install screen first, with the permissions listed. It then tells you whether the mod started and what it registered, and can fix problems.

Any other assistant can do it too, Claude Code included: ask it for a mod. It reads the **chronicle-mods** skill and calls `save_mod`, and you get the same install screen, in ⚡ Bypass as well. It needs the tool group “Create personas, characters…” (on by default). It can also switch mods on and off and remove them (removing always asks you first), and it is told where each part of a mod appears, so ask it “where is it?”. Helper agents and scheduled runs cannot install or remove mods.

---

## 7. Tips

- `mod.every` and `setInterval` work while the app is open. A mod does not run while the app is closed.
- `editReply`, `beforeRequest` and the tool hooks do not run in Claude Code chats and with PC agents: those write their replies outside the app. `afterReply` runs in Claude Code chats; buttons, commands, panels, blocks and `mod.roleplay` work there too.
- Keep handlers fast; do slow work with `mod.fetch` inside a tool instead of a hook.
- A `beforeRequest` hook that adds text on every message costs tokens every time – keep the additions short.
- Use `mod.storage` for counters, last-seen values, small caches. Not for secrets.
- To debug, call `mod.log(...)` and open the mod › **Source & logs**; errors thrown by a tool are returned to the assistant as the tool's result.
