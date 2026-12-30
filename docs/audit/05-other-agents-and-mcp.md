# 05. Codex, Antigravity, PC agents, MCP, keys for agents, packs
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed. Again on 28 December 2026 (decision 723): what changed since 650, and MCP servers that fail, move or change (rows 40 on, F11 on).

Files: src/codex.js, src/antigravity.js, src/phoneagents.js, src/app/phoneagent-ui.js, src/app/acp-ui.js (parts not about Claude Code), src/acp.js, scripts/acp-bridge.py, src/mcp.js, src/mcpauth.js, src/mcpask.js, src/mcpapp.js, src/mcpmanage.js, src/mcpregistry.js, src/mcpstdio.js, src/app/mcpapps-ui.js, src/app/settings.js (MCP, OpenCode on PC), src/agentkeys.js, src/app/keys-ui.js, src/packs.js, src/claudeplugin.js, src/app/packs-ui.js, src/hooks.js, src/app/rules-ui.js (hooks), src/app/github-ui.js, src/app/pcfiles-ui.js, src/app/automation.js

## What each thing does

### Settings › Connections
| Control | Where | What it does |
|---|---|---|
| `open-mcp` | Connections | opens the MCP servers sheet |
| `open-terminal` | Connections | opens the built-in Linux sheet (area 10) |
| `open-keys` | Connections | opens Keys for agents; its second line counts saved keys |
| `gh-box`, its summary | Connections | folds the GitHub card; the summary says who is connected |
| ⓘ (More about this) buttons | the cards and sheets below | show the long explanation in a bubble |
| `gh-code-copy` / `gh-code-open` / `gh-code-cancel` | GitHub, during sign-in | copy the device code / open GitHub / stop waiting |
| `gh-signin` | GitHub | device-flow sign-in; without a client ID it opens that field instead |
| `gh-test`, `gh-check-repo` | GitHub | checks the token, and access to the repo typed |
| `gh-signout` | GitHub | removes the token here and from the Linux shell |
| "Paste a token instead" summary, `gh-pat`, `gh-pat-save` | GitHub | takes a pasted token after asking GitHub who it is |
| `gh-name`, `gh-email` | GitHub | commit name and email |
| `pref-cifollow` | GitHub | follow Actions runs after a push |
| `gh-ssh-box`, its summary | GitHub | folds the SSH key part |
| `gh-ssh-make` / `gh-ssh-copy` / `gh-ssh-add` / `gh-ssh-delete` | SSH | make a key / copy the public half / open GitHub / delete it (asks) |
| `gh-ssh-repos`, `gh-ssh-for`, `gh-ssh-ask` | SSH | which repos, for how long, ask before every push |
| "Use a GitHub App" summary, `gh-client-id` | GitHub | the client ID the sign-in uses |
| `open-pc` | Connections | OpenCode on my PC sheet |
| `acp-box`, its summary | Connections | folds PC agents; the list is drawn on open |
| `acp-name`, `acp-url`, `acp-secret`, `acp-add` | PC agents | add an agent behind acp-bridge (http/https address and secret needed) |
| New chat / ✏ / 🗑 (JS) | each PC or phone agent row | new chat on it / rename / remove at once, no confirm |
| `pcf-box`, its summary | Connections | folds Files on my PC |
| `pcf-scan`, `pcf-pick`, `pcf-pick-input` | PC files | pair by camera QR, or by a QR in a picture |
| `pcf-name`, `pcf-url`, `pcf-secret`, `pcf-add` | PC files | connect after a health check; a pairing link works in the address field |
| 🩺 / ⏹▶ / ✏ / 🗑 (JS) | each PC | test / pause / rename / remove |
| `auto-box`, its summary, `auto-add` | Connections | apps that may run prompts; each gets its own token |
| Copy link / Revoke (JS) | each app | copy its `chronicle://run` link / remove it |

### MCP sheet (`#mcp-sheet`)
| Control | Where | What it does |
|---|---|---|
| Close | header | closes |
| `mcp-reg` (and summary), `mcp-reg-q`, `mcp-reg-go` | top | search the official registry (button or Enter) |
| Add (JS) | registry result | confirm, ask required or secret values, add, test |
| `mcp-url`, `mcp-name`, `mcp-token`, `mcp-headers` | Add a server | http(s) address = remote server; anything else = command run in Linux |
| `mcp-add` | Add a server | saves and runs Test |
| checkbox (JS) | each server | on/off; off stops a local server's bridge, and a reply under way calls it no more |
| Test (JS) | each server | reconnects, lists tools |
| Sign in / Sign out (JS) | each server | OAuth with PKCE |
| ✏ (JS), `mcp-edit-stop` | each server | the form below holds it; Save & test keeps its id and tool switches (another address: not its sign-in, trust and pages) / leave without saving |
| 🗑 (JS) | each server | asks, removes it and stops its bridge |
| `.mcp-trust` (JS) | after Test | trust its read-only labels |
| `.mcp-pages` (JS) | after Test | show the server's own pages in chats |
| one switch per tool (JS) | after Test | tool on/off |
| tool `manage_mcp` | assistant | list, search, add, test, enable, disable, set_tools, trust, remove; changes ask first |
| tool `mcp_resource`, `mcp_<server>_<tool>`, `reload_tools` | assistant | read a server's documents / call its tools / reconnect all |
| server questions, MCP Apps pages | chat | question form, or a framed page under a tool card (allowed once per server) |
| Chat's 🛠 MCP switch | tools menu | no MCP tools in this chat, also for agents |

### OpenCode on my PC (`#pc-sheet`)
| Control | Where | What it does |
|---|---|---|
| Close, ⓘ | sheet | close / explanation |
| `pc-link`, `pc-name`, `pc-connect` | sheet | saves the link's origin and opens it |
| Open / ✏ / 🗑 (JS) | each computer | open its web UI / rename / remove at once |

### Keys for agents (`#keys-sheet`, `#key-sheet`)
| Control | Where | What it does |
|---|---|---|
| Close | header | closes; closing the form tells a waiting agent "not saved" |
| `key-add` | list | empty form |
| key row, its switch (JS) | list | edit / agents may use it or not |
| `key-kind`, `key-name`, `key-host`, `key-how`, `key-header`, `key-user`, `key-value`, `key-show`, `key-note`, `key-ask`, `key-agents` (JS-filled form) | form | kind, name, only-for address, how it is sent, value (never filled back), show what you type, note, ask the first time in a chat, also for agents (Linux variables) |
| `key-save`, `key-delete` | form | checked save (https host, 6+ characters, unique name) / delete after a confirm |
| tools `saved_keys`, `api_request` | assistant | list or ask for a key / https request with the key added by the app |
| 🔓 grant row | chat | takes the chat's OK back |

### Packs (`#packs-sheet`)
| Control | Where | What it does |
|---|---|---|
| Close, ⓘ (two) | sheet | close / explanations |
| `pk-check` | list | reads each web source again, installs nothing |
| Look… / 🗑 (JS) | each pack | review the newer one / remove pack and its items (confirm) |
| `pk-url`, `pk-import` | list | pack JSON by https, or a GitHub Claude plugin or marketplace |
| `pk-file-btn`, `pk-file` | list | pack .json or plugin .zip |
| `pk-make` | list | exports own recipes, snippets, skills, MCP servers |
| `pk-keep`, `pk-install`, `pk-cancel` | review | keep my edits / install or update / back |
| Open (JS), `pk-mcancel` | marketplace | review one plugin / back |

### Codex and Antigravity (cards under Settings › Account & models, listed here because this area owns them)
| Control | Where | What it does |
|---|---|---|
| `codex-install` / `agy-install` | card | install or update, log in `codex-log` / `agy-log` |
| `…-terminal` | card | opens the terminal with the sign-in command typed, not run |
| `…-recheck`, `…-start`, `…-stop`, `…-chat` | card | read status / start or restart the bridge / stop it / new chat |
| `agy-compact`, `codex-compact`, `codex-memories` | cards | when it summarizes, Codex's own notes; the agent restarts unless it is replying |
| `pref-agy-persona`, `pref-agy-jobs`, `pref-codex-jobs`, `pref-agy-usage`, `pref-codex-usage` | cards | persona in the system prompt / background jobs / usage in the side menu |
| model rows, ↻, favourite star | model picker | pick a model for this chat; ask for the list again |
| Refresh | side menu usage | read its limits now |
| tools `codex`, `antigravity` | other models | hand it a task (off by default) |
| permission questions | chat | its options as buttons; typed words = no plus your next message |

### Hooks (also in area 08's sheet)
| Control | Where | What it does |
|---|---|---|
| `open-hooks`, `rules-add`, On, name, event, timeout, tool pattern, command, 🗑 | Tools & agent | shell commands before/after a tool, on stop, on prompt |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | api_request save_to | 🛡 Ask first, file already there | BROKE, fixed (F2) | tried here `agents650.spec.js` |
| 2 | Make a pack | key in `?api_key=` and `--api-key` | BROKE, fixed (F1) | tried here `agents650.spec.js` |
| 3 | manage_mcp, mcp_resource | two servers with the same slug (other script) | BROKE, fixed (F3) | tried here `agents650.test.js` |
| 4 | Hooks | pattern `*` | BROKE, fixed (F4) | tried here `agents650.spec.js` |
| 5 | MCP servers | change a header or token later | BROKE, fixed (F5) | tried here `agents650.spec.js` |
| 6 | MCP tool list | description that is an object | BROKE, fixed (F6) | tried here `agents650.test.js` |
| 7 | Query-string key | service echoes the address | BROKE, fixed (F7) | tried here `agents650.test.js` |
| 8 | Packs | remove while its local server runs | BROKE, fixed (F8) | tried here `agents650.spec.js` |
| 9 | OpenCode on PC | `localhost:4096` as link | BROKE, fixed (F9) | tried here `agents650.spec.js` |
| 10 | MCP Add | `https://` | BROKE, fixed (F10) | tried here `agents650.spec.js` |
| 11 | Two MCP servers, same long name | tool names collide | held | test `mcpcache.test.js:52` |
| 12 | MCP server down | retried on every message? | held | test `mcpcache.test.js:42` |
| 13 | MCP sign-in | needs sign-in, PKCE | held | test `mcpauth.spec.js:5` |
| 14 | MCP pictures | picture in a result | held | test `mcppics.spec.js:6` |
| 15 | Redirect of a key's request | other host, http, port | held | test `agentkeys.test.js:38` |
| 16 | Key hiding | plain, base64, URL, JSON, echoed, saved file | held (not F7's form) | test `agentkeys.test.js:57` |
| 17 | Key asked per chat | Bypass, helper, nobody there, wrong host | held | test `agentkeys.test.js:90` |
| 18 | Key in backups and settings | without keys | held | test `agentkeys.test.js:75` |
| 19 | Key asked by agent | close the form, delete, switch off | held | test `agentkeys597.spec.js:48` |
| 20 | Key hosts changed after "Allow in this chat" | the chat's OK stays for the new host | odd: no new question | read `src/agentkeys.js:306`, `src/app/keys-ui.js:123` |
| 21 | Restored backup with `Weather` while `weather` exists | name merge is case-sensitive, lookup is not; the empty one wins | fixed (709); was odd | read `src/backup.js:337` |
| 22 | Codex auto-approval | `cd` + `cat auth.json`, globs, `env`, `grep -r` in .config | held (they ask) | tried here (throwaway probe of `codexPick`) |
| 23 | Codex auto-approval | `printenv`, `cat /tmp/.ocm-keys-codex.sh` | odd: run without a question; prints ticked Linux keys, which decision 597 says agents can read | tried here |
| 24 | Codex permission questions | which need none | held | test `codex.spec.js:136` |
| 25 | Antigravity ⚡ Bypass | keys still asked | held | test `agy595.spec.js:155` |
| 26 | Stop with a question open | PC agent | held | test `acp.spec.js:31` |
| 27 | Retry | goes back in the session | held | test `codex.spec.js:112`, `agy595.spec.js:175` |
| 28 | Temporary chat on Codex | says Codex keeps it | held | test `agents644.spec.js:113` |
| 29 | Picture made, then Stop | kept | held | test `agy595.spec.js:230` |
| 30 | MCP server Codex cannot start | notice, not a reply | held | test `agents644.spec.js:133` |
| 31 | Switch agent off while it replies | connection closed, reply ends with an error, question dropped | held (not run) | read `src/acp.js:close`, `src/app/acp-ui.js` finally block |
| 32 | Restart on the card while replying | ends the reply without asking | fixed (709); was odd | read `src/app/phoneagent-ui.js` start() |
| 33 | Server redirect or different origin for old SSE | refused | held (not run) | read `src/mcp.js` openOld |
| 34 | Pack with names you already have | yours kept, listed | held (not run) | read `src/packs.js` installPack |
| 35 | Pack with hidden characters, commands | shown, servers added off | held | test `packs.spec.js:5` |
| 36 | `Https://…` typed in MCP address | treated as a command (check was case-sensitive) | fixed since; was odd | read `src/app/settings.js:841` |
| 37 | 🗑 on MCP server, PC agent, PC, automation app | gone at once with token or secret, no confirm or Undo | fixed (709); was odd | read `src/app/settings.js`, `acp-ui.js`, `automation.js` |
| 38 | GitHub Cancel, then Sign in at once | tap ignored until the old poll wakes; a token already in flight still signs in | fixed (709); was odd | read `src/github.js:119`, `src/app/github-ui.js` |
| 39 | Real Codex, Antigravity, PC agent, GitHub, camera, phone Linux | | not tried (needs a phone and accounts) | |
| 40 | MCP server sends requests on (307/308, also 301–303) | same host, other host, back to http, in a circle, to a sign-in page, to a page that is down | BROKE on Android, fixed (F11) | tried here `mcp723.test.js`, `GoStreamRedirectTest.java` (on the computer, not Android's own HTTP) |
| 41 | MCP server that hangs | Stop while “connecting to MCP servers…” | BROKE, fixed (F12) | tried here `agents723.spec.js` |
| 42 | “Allow for this chat” on an MCP tool | does it hold only for the server and the tool it was given for | BROKE, fixed (F13) | tried here `agents723.spec.js`, `mcp723.test.js` |
| 43 | Test while a reply connects, Test twice | the second threw the session of the first away | BROKE, fixed (F14) | tried here `mcp723.test.js` |
| 44 | New address that does not answer | the old one's tools were still offered | BROKE, fixed (F14) | tried here `mcp723.test.js` |
| 45 | Answers out of shape | content that is text or one part, a null part, a tool named 7, `result: null`, JSON over several `data:` lines, two messages on them | BROKE, fixed (F15) | tried here `mcp723.test.js` |
| 46 | Tools that change while a server runs | `list_changed`, also after the app was started again | BROKE, fixed (F16) | tried here `mcpask.test.js` (the real bridge), `mcp723.test.js` |
| 47 | Command of a local server edited after the app was opened again, or while it starts | the old program ran on | BROKE, fixed (F17) | tried here `mcpstdio.test.js` |
| 48 | `manage_mcp` while you add or remove a server in Settings | its question open meanwhile | BROKE, fixed (F18) | tried here `mcpmanage.test.js` |
| 49 | Switch off or delete a server while a reply uses it | next call in the same reply | BROKE, fixed (F19) | tried here `mcpgone723.test.js` |
| 50 | Own key header (`X-Api-Key`) changed while Claude Code's chat runs | the session kept the old key | BROKE, fixed (F20) | tried here `agents723.spec.js` |
| 51 | Install of Codex or Antigravity | one look at it unanswered | BROKE, fixed (F21) | tried here `agents723.spec.js` |
| 52 | Chat deleted with a background helper at work | the helper went on | BROKE, fixed (F22) | tried here `cccrossagent.spec.js` |
| 53 | Sign-in finished or renewed after the address was changed | the token went to the new address | BROKE, fixed (F23) | tried here `mcpauth.spec.js`, `mcp723.test.js` |
| 54 | Expired session (404), 401 renewed once, a timed-out call not repeated, questions after Stop | | held | read `src/mcp.js`; tests `mcpcalls.test.js`, `mcpask.test.js`, `mcp620.test.js` |
| 55 | MCP Apps: “Show its pages” after the server was switched off meanwhile | nothing happens on the tap | not tried | read `src/app/mcpapps-ui.js` |
| 56 | Codex, Antigravity: two chats | both send while the bridge is gone and Linux is slow | BROKE, fixed (F24) | tried here `agents731.spec.js` |
| 57 | Codex, Antigravity: model | another one picked in the middle of a chat | BROKE, fixed (F25): the reply did not say which | tried here `agents731.spec.js` |
| 58 | Antigravity | app closed in a reply, then Retry or Edit | BROKE, fixed (F26) | tried here `agents731.spec.js` |
| 59 | Codex, Antigravity: Stop | at each stage of a reply, then Send at once, then Retry | held | tried here, stand-ins |
| 60 | Codex, Antigravity: questions | two chats ask at once and one is stopped; words of your own as the answer; Stop on the card | held | tried here, stand-ins |
| 61 | Codex, Antigravity: steering, thinking | into a step and into an open question; level changed and put back | held | tried here, stand-ins |

Existing specs run here (`codex antigravity agy agents mcp packs hooks acp`): 54 passed. Unit files of the area: 26 files, 229 passed.

## Findings

### F1. "Make a pack" puts API keys into the file you share
**Fixed (decision 650).**

Severity: high (private keys leak).
Steps: have a server `https://…/mcp?api_key=SECRET` or a command `npx x --api-key SECRET`; Packs › Make a pack.
Expected: decision 127, "never includes tokens or headers". Actual: both keys are in the JSON.
Cause: `src/app/packs-ui.js` `pk-make`: the address goes as it is; only `UPPER=value` is stripped from commands (`key=value` in lower case stays too).
Fix: run address and command through `maskedForList` (mcpmanage.js), or leave such a server out and say so.
Repro: `agents650.spec.js` "the file holds no key…". Confirmed.

### F2. api_request with save_to writes over a file without asking, in 🛡 Ask first
**Fixed (decision 650).**

Severity: high (done without asking; the reply does offer Undo).
Steps: a key set to not ask; write `notes.txt`; switch to Ask first; `api_request` GET with `save_to: notes.txt`.
Expected: a question before a file changes. Actual: file replaced, "1 file changed", no question.
Cause: `src/planmode.js:14` judges `api_request` by HTTP method only, so GET + save_to is not a write. Plan mode uses the same test (read, not run).
Fix: `|| !!args?.save_to` in `writesFor`.
Repro: `agents650.spec.js` "api_request with save_to asks…". Confirmed (Ask first).

### F3. With two similar server names, manage_mcp and mcp_resource use the wrong server
**Fixed (decision 650).**

Severity: medium. Every non-Latin name cuts to the slug `server`; long names sharing 20 characters do too.
Steps: servers "Почта" and "Заметки"; ask to remove "Заметки", or read a resource from it. Actual: "Почта" is used (the remove question names it). Test, enable and set_tools pick it as well.
Cause: `src/mcpmanage.js` `find()` and `src/mcp.js` `runResourceTool` accept a slug match on the first server before an exact name further on.
Fix: look for exact name or id first; use the slug only when exactly one matches.
Repro: `agents650.test.js` "two servers whose names give the same slug". Confirmed.

### F4. A hook with an invalid tool pattern (such as `*`) never runs, and nothing says so
**Fixed (decision 650).**

Severity: medium (a "block this" rule does nothing).
Steps: Hooks › add "Before a tool runs", pattern `*`. Actual: no warning; the hook is skipped for every tool.
Cause: `src/hooks.js` `hooksFor` catches the RegExp error and returns false; `rules-ui.js` `hookCard` has no check (regex rules do).
Fix: warn in the card; treat `*` as every tool; for pre_tool consider blocking.
Repro: `agents650.spec.js` "a hook whose tool pattern…". Confirmed.

### F5. A saved MCP server cannot be changed
**Fixed (decision 650).**

Severity: medium. The plugin review says to "add [headers] in Settings › MCP servers before switching it on" and to put `KEY=…` in front of the command. There is no way to do either, or to replace an expired token, short of removing and re-adding.
Cause: `openMcp` in `src/app/settings.js` has switch, Test, Sign in, 🗑 only; texts in `src/claudeplugin.js` `pluginToPack`.
Fix: an Edit button that fills the add form (keeping id, sign-in, tool switches).
Repro: `agents650.spec.js` "can be changed…". Confirmed.

### F6. One server with a description that is not text stops every reply that offers its tools
**Fixed (decision 650).**

Severity: medium.
Actual: `TypeError: (t.description || t.title || t.name).slice is not a function` from `mcpToolDefs` (`src/mcp.js:770`), which `engine.js` awaits before the request without a catch. The list is remembered, so it stays broken until the server is switched off. The Test list has the same `.replace` (`settings.js`).
Fix: `String(...)` around it, and skip a tool that cannot be turned into a definition.
Repro: `agents650.test.js` "a description that is not text…". Confirmed (the pure call; the stuck reply itself is read only).

### F7. A key sent in the address is not hidden when the service echoes the address
**Fixed (decision 650).**

Severity: medium (the model can read the key; needs characters like ( ) ! ~ in it, and a service that repeats the URL).
Cause: `withKey` sends it form-encoded (`URLSearchParams`), `maskList` in `src/agentkeys.js` knows only the `encodeURIComponent` form. By the same list, `\/` as some JSON writers escape a slash would pass (read only).
Fix: add the `URLSearchParams` form (and `\/`) to the mask list.
Repro: `agents650.test.js` "a key sent in the address". Confirmed.

### F8. Removing a pack leaves its MCP server's program running
**Fixed (decision 650).**

Severity: medium (it keeps running with its access after you removed it).
Cause: `uninstallPack` callers in `src/app/packs-ui.js` (button and `hooks.shortcuts.uninstall`) never call `stopBridge`; an update that changes a command does not either (read only). The MCP sheet's 🗑 does (decision 505).
Fix: call `stopBridge` for every stdio server that goes.
Repro: `agents650.spec.js` "removing a pack stops…". Confirmed.

### F9. OpenCode on my PC saves a computer with the address "null"
**Fixed (decision 650).**

Severity: low.
Steps: paste `localhost:4096` (no http://) and Connect. Actual: a row "PC () null".
Cause: `pc-connect` in `src/app/settings.js` takes any parsable URL; its origin is "null".
Fix: require http or https. Repro: `agents650.spec.js` "OpenCode on my PC…". Confirmed.

### F10. Add & test does nothing with a broken address
**Fixed (decision 650).**

Severity: low. `https://` with no name throws in `mcp-add` (`new URL`), no message.
Fix: try/catch and a toast. Repro: `agents650.spec.js` "adding an MCP server with a broken address…". Confirmed.

### F11. A server that sends requests on to another address could not be used on Android
**Fixed (decision 723).** Severity: medium (many Python servers answer `/mcp` with a 307 to `/mcp/`). Android does not follow a POST; the app said "unexpected response".
Now followed on the same host (or from http to https there); to another host it is not, and the message names the new address. The keys stay where they belong. The new address is remembered only when the server answered there: a sign-in page or one that is down was asked until the app was started again.
On a phone set to Turkish the session of a server was lost (`Mcp-Session-Id` in small letters is another word there): fixed.

### F12. Stop did nothing while a reply waited for an MCP server
**Fixed (decision 723).** Severity: medium (up to 15 s a request, minutes for a local server that installs itself).

### F13. “Allow for this chat” holds only for the server and tool it was given for
**Fixed (decision 723).** Severity: high. The OK now also keeps whose tool it was: the server, its address with the path (not a key in it), or its command, and the tool's own name; an OK from before counts for the server that has the name now. This is looked at when the call is made, not when the tools were listed: an address changed while a reply runs is asked about, and a call allowed for the old address is not sent to the new one. "Send data to …" likewise.

### F14. Two connections at once, and the tools of an earlier address
**Fixed (decision 723).** Severity: low. Two are one now; a remembered list says which address it is from.

### F15. Answers out of shape stopped more than their own server
**Fixed (decision 723).** Severity: medium. A tool whose name is a number and that has no description made `mcpToolDefs` throw, so no server's tools came through. Two messages on `data:` lines with no empty line between them are read, too.

### F16. A local server's new tools were not seen for ten minutes
**Fixed (decision 723).** Severity: low. `mcp-bridge` dropped `notifications/tools/list_changed`; and the app dropped it, from any server, when its tool list was one kept from an earlier run.

### F17. An edited command went on running the old program
**Fixed (decision 723).** Severity: medium. The bridge from before the app was opened again still answered to the same secret, and was not stopped either when the server was removed.

### F18. `manage_mcp` wrote back an old list of servers
**Fixed (decision 723).** Severity: medium. A server you added while its question was open was lost, a removed one came back.

### F19. A server switched off or deleted was still called by the reply under way
**Fixed (decision 723).** Severity: medium. A local one was even started again.

### F20. A changed key header did not reach a running agent chat
**Fixed (decision 723).** Severity: low. Only `Authorization` was compared.

### F21. An install was said to have stopped while it ran on
**Fixed (decision 723).** Severity: low. Linux is busy during an install, and one unanswered look counted as the end. Claude Code's own card (`claudecode-ui.js`) reads it the same way: not changed here.

### F22. The helpers of a deleted chat worked on
**Fixed (decision 723).** Severity: medium (they cost money).

### F23. A sign-in could go to another address
**Fixed (decision 723).** Severity: medium, rare: the address edited while the sign-in page was open, or while the token was renewed.

### F24. Two Codex or Antigravity chats start the bridge twice
**Fixed (decision 731).** Severity: medium. The second start ended the first chat's reply. As area 04, F21.

### F25. A reply of Codex or Antigravity does not say which model wrote it
**Fixed (decision 731).** Severity: low. The label was only "Codex"; since decision 589.

### F26. After the app was closed in a reply, Retry or Edit in Antigravity keeps the old answer
**Fixed (decision 731).** Severity: medium. The session was copied whole, with the unfinished answer in it, and Antigravity was not told that it was taken out.

## Not covered
- Real Codex, Antigravity, PC agents, GitHub, registry, OAuth providers; camera QR; anything in a real Linux on a phone.
- MCP Apps pages, elicitation forms, the old SSE transport and protocol 2026-07-28: unit tests run, not attacked further.
- GitHub card and SSH key: read, and only lightly. Automation links were not run (read only).
- Agent chats with branch/fork, locked chats: not tried. Codex or Antigravity in a chat that was made a group afterwards: read only.
- The browser's typing of a saved password: area 09.
