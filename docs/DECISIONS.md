# Decisions

Short records of choices that shaped the app, newest areas last. Each: what, why, what it costs.

1. **Rename to Chronicle, keep OpenCode Go support.** The app is now chat + roleplay + agent, not just OpenCode. Only the name and icon (a fantasy book) changed.
2. **Secrets in the Android Keystore.** API/Exa/GitHub/Microlink keys are split out of IndexedDB. Auto-backup to Google is off (`allowBackup=false`) so chats and memories are not uploaded; the in-app backup is the way to move data.
3. **Files are replaced, never mutated** in workspaces, so checkpoints/undo are cheap shallow snapshots.
4. **Phone-folder access has three modes** (Review / Auto / Read-only), per chat. Review stages every write/delete and shows a diff sheet; Auto writes at once and logs what was there so a reply can be undone; Read-only refuses. Reason: let the user skip accept/reject without losing the safety net.
5. **Mods are sandboxed iframes with explicit permissions** (`tools`, `commands`, `chat`, `request`, `storage`, `net:<host>`, `search`). An install sheet is always required, even for mods the assistant writes. Cost: mods can't touch the app's screens.
6. **Web search is extendable by mods, not editable.** `mod.searchSource` adds sources; the built-in engines and the hidden browser tool are fixed code. Reason: a mod can add reach without being able to weaken the network safety rules.
7. **Native web reads refuse private networks at every redirect hop** (and the hidden browser blocks private hosts). Cleartext http stays allowed because the user runs `opencode serve` on their own PC.
8. **Tool output is data, not orders.** The tools prompt says so; memory learning drops memories whose distinctive words come from skills/files/pages rather than the user's own message.
9. **Memory: send fewer, relevant facts.** Per-chat memory limit with relevance + recency + pins; optional embedding (Smart memory, in a worker so the UI never freezes); past-chat notes are sent bullet by bullet. Tidy up proposes merges for review, with undo.
10. **Agent creation tools always ask.** `save_persona`, `save_character`, `save_lorebook` show an approval sheet. They update existing personas in place (built-ins included) instead of copying; lookups are by id, exact or unique partial name, and kind-aware (chat persona vs roleplay character can share a name).
11. **Replies run per chat.** Leaving a chat no longer stops its reply; the side menu shows a spinner while busy and a blue dot when it finished unseen. Only compact/impersonate/continue, which belong to the screen, stop on leaving.
12. **Custom dropdown sheet instead of Android's list.** It must never cancel `touchstart` (that also cancels the tap's click and nothing opens on a phone).
13. **Chub import is opt-in.** Only a tap on a Download/PNG control arms card capture; opening a character page imports nothing.
14. **Compact menus like Chub.** Chat ⋮ is a small popover with a "More" section; 📎 is a quick-actions popover; roleplay characters open their own page before a chat starts (assistants start immediately).
15. **Roleplay image generation is parked** by the owner as a later option.
16. **Test discipline.** Lint + unit + all e2e before every push; features are not "done" on desktop tests alone — each has a step list in `docs/DEVICE-TESTS-FULL.md`, and the short on-phone checklist `docs/DEVICE-TESTS.md` (37 steps) holds what only a phone can show.
17. **Questions belong to their chat.** The ask sheet opens only in the chat that asked (a ❓ mark in the side menu shows who is waiting), never answers on an outside tap (hide ≠ skip), and several questions are pages with back/next. Reason: background chats made questions pop up in the wrong place and a stray tap silently skipped them.
18. **The mod API is open by design, with permissions as the price.** Mods can add tools, commands, search sources (`search`), panels (`panel`) and see/block/rewrite tool calls (`toolhook`). Each new reach is its own permission shown at install, sensitive ones flagged. Mods still can't change app screens, the built-in engines, or the network safety rules.
19. **MCP over Streamable HTTP only** (external, LAN, or on-phone via Termux). stdio servers need a bridge (supergateway/mcp-proxy); the legacy SSE-only transport and OAuth sign-in are not supported. Per-tool switches keep the prompt small.
20. **Tool-turn retries.** A transient error (TLS read error, reset, 5xx) in a later step of an agent turn is retried when that step has produced nothing yet; earlier tool rounds don't block it.
21. **Backups are streamed.** Reading every chat's files into memory, zipping them and sending one giant base64 string through the bridge crashed the app on a phone with a lot of data. Now each file is read, zipped (images/zips stored uncompressed) and written in ~1 MB pieces (native append), and a failed backup removes its partial file. Restore is still whole-file.
22. **Queue vs steer.** Typing while a reply runs queues the message (sent after the reply; Stop pauses the queue). Steer injects it at the next agent step (stored on that round, so history stays correctly ordered), or interrupts a plain reply because it has no steps. Queued messages auto-send only while you are in that chat.
23. **Browser handoff.** The assistant can put its hidden WebView on screen with a native Done/Cancel bar so you can sign in or solve a captcha yourself; passwords never pass through the assistant. Cookies persist and are shared with the in-app site browsers (a known trade-off).
24. **Errors reach the agent.** A tool that throws now comes back to the model as a failed result (it was escaping the tool loop and silently ending the reply), and if the previous reply stopped with an error, the next request carries a short system note about it so "try again" / "what went wrong?" has context. Browser: the page is still closed after every reply, but the last page reopens automatically (cookies keep sign-ins; element numbers are new, so click/type are not blindly replayed). `read` takes `offset`/`max_chars` for long pages, `scroll` follows the page's inner scroll container, and `key` sends PageDown/PageUp/Home/End or other keys.
25. **Watching the browser is view-only.** A monitor button in the chat header (only while a page is open) puts the agent's WebView on screen with a Close bar; the agent keeps running. A handoff replaces the watch view. Cost: the page lays out at screen size while watched.
26. **The browser stays open between replies.** It was closed at the end of every reply, which broke any task longer than a few tool rounds (the agent's step limit ends a reply). Now it closes after 10 idle minutes (or on `close`); a reopen returns to the last page and scroll position. `read` has `full:true` to scroll through and merge virtualised documents (Notion), `scroll` takes `y`/`amount`, `open` retries once on a network error, and typing into an editable page block needs `force:true`. `eval` runs a script in the page (like Playwright's `page.evaluate`, async ok, result capped at 20k chars) so the agent can pull structured data from wikis/tables; the owner judged it safe because the app is sandboxed on Android. It runs only in the opened page's own origin, with the same private-network blocks.
27. **The message field itself becomes the code box.** While the caret is inside a ``` block the field turns monospace/dark with a small bar (language, Wrap, Done to step out). No separate preview above it.
28. *[Server-sent downloads work since 113.]* **Browser tool follows Playwright's page API as far as a phone WebView allows.** Locators (css, `text=`, `role=…[name]`, `label=`, `placeholder=`, `testid=`, `alt=`, `title=`, xpath, `nth`), click/dblclick/right_click/hover/focus/check/uncheck/type/select/press (modifiers)/keyboard_type/mouse/drag, wait_for, get, query_all, content, eval, console, network, dialog (auto-accepted, recorded), block (fetch/XHR), storage, cookies (script-visible only), reload/forward/back, viewport. The in-page half lives in `src/pagescript.js` and is tested in real Chromium (`tests/e2e/pagescript.spec.js`). **Added since:** `upload` (decision 76: workspace files into a file field or a drop zone – the page gets a File built from the workspace bytes, and it posts as normal multipart; there is no OS picker unless the user has the page on screen in a handoff) and `pdf`. **Not possible / not done:** several tabs (window.open and target=_blank stay in the one view), saving a file the page downloads through the server (it is reported with its address; a download the page makes itself IS saved to the workspace), tracing/video/codegen, HttpOnly cookie access, response mocking, other browser engines, trusted (isTrusted) input events — everything is synthesized in-page, so a few strict sites may ignore it.
29. **MCP tool lists are remembered.** The "connecting to MCP servers…" card only shows the first time a server is used. After that the saved tool list (kept across app restarts) is used at once and refreshed in the background when over 10 minutes old; a server that failed is not retried for 2 minutes; the tools/list timeout is 15 s (tool calls keep 45 s). Settings → refresh still forces a fresh connect.
30. **One browser per chat.** Each chat has its own WebView, page, idle timer and last-page memory (native sessions keyed by chat id; `main` is used by preview_page). Sign-in cookies are still shared by Android, so a login in one chat works in the others. The monitor button follows the chat you are looking at. Memory cost: each open page holds a WebView until its 10-minute idle close.
31. **Reading a whole virtualised document merges by block id, not by text.** `read full` scrolls screen by screen, waits for each screen to settle, takes each block's OWN text (nested blocks are not copied into their parents), and merges by Notion block id so repeated headings in the source stay while the overlap between screens goes; pages without block ids merge by exact text overlap. A jump with no overlap is retried and then reported: the header says "Whole document read" only if the end was reached with no gap, otherwise "PARTIAL read" with the scroll positions. Also: eval may run 45 s, `steps` runs up to 30 actions in one call, and max_chars below 500 is honoured.
32. **Built-in Linux via proot.** Android (targetSdk ≥ 29) will not run programs downloaded into app storage, so proot is shipped as native libraries (`libproot.so`, its loader, libtalloc, libandroid-shmem — fetched from the Termux package repo by `scripts/fetch-proot.sh` in CI and patched with patchelf so the linker finds them by file name; packaging uses `useLegacyPackaging` so they exist on disk). The Alpine mini root filesystem (~4 MB, SHA-256 checked against Alpine's index) is downloaded on demand into `files/linux/rootfs` and unpacked with the system `tar`. One persistent `sh` per chat (end-of-command marker protocol, no PTY: full-screen programs like vim/htop do not work). The `shell` tool is off by default (Settings), the terminal sheet is Settings → Linux terminal. arm64 only. Since decision 33 the shell sees the chat's workspace at `/workspace` and the linked phone folder at `/phone`; it cannot see anything else of the app's data, and it has network access. Known unknowns until tried on a phone: proot's ptrace/seccomp behaviour on the newest Android versions (`PROOT_NO_SECCOMP=1` is set), and speed (proot is slower than native).
33. **`/workspace` is a mount, and the copies around it are reconciled, not overwritten.** The shell gets a real bind (`-b <files>/shell/work/<chat>:/workspace`), one directory per chat; the app's in-memory workspace is reconciled against it by identity, so a file deleted on either side is deleted on the other. The first version copied "what was new" through the shell's stdin as base64: it had no shell→app direction at all (a file written in the shell was invisible to `read_file`), deletes propagated nowhere — which left AES keys and cookie jars a tool had deleted sitting root-owned in the shell — an 8 MiB per-file ceiling, a 1.6 MB/s pipe, and an oversized file was re-read on every later command. All five came from it being a copy; the mount and `src/mirror.js` remove four of them and make the fifth (a refusal) remembered instead of retried. The linked phone folder is `/phone`: a proot bind when Android exposes a plain path (`FolderPlugin.localPath`), otherwise a mirror reconciled the same way, with writes back following Review/Auto/Read-only. Deletes are only propagated *from* the shell for the workspace; a file removed in the shell is never deleted from the phone folder, because that is the direction where a mistake loses the user's data.
34. **Long commands get a handle, helpers get one home, every result carries evidence.** Three failures cost this app's owner more time than any feature: 15 of 35 shell calls were `sleep 40; cat log`; the visible copy of a helper script drifted from the real one; and a check reported "ok" without exercising the path. So: (a) a command that outlives 30 s returns `{job_id, partial_output}` and `shell_job` polls/waits/kills it; the native timeout no longer kills the shell (it drains the timed-out command's output up to its own marker instead), and inside the shell the same thing is spelled `job run`/`job out`; (b) `src/toolkit/` is the only copy of `job`, `doctor` and `toolkit-pull` — installed into `/usr/local/bin` and re-verified by hash on every shell start, a drifted copy is overwritten rather than trusted; (c) every tool result ends with `[surface=… ok=… bytes=… ms=… proof=…]`, and tools that claim success supply real evidence (exit code, hash of the file written, HTTP status, a read-back after writing to the phone folder). `doctor` exercises each surface before a task instead of reading a flag, and `reload_tools` re-reads the MCP registry so an enable button takes effect without a new chat. Cost: ~80 characters per tool result, a few extra milliseconds per shell call for the index, and a 30 s wait on the first long command before a handle appears.
35. **A failed transfer must never become an edit.** The first version synced a 64 MiB file by handing the whole thing to the bridge as base64; the heap ran out, Capacitor left a zero-byte file at the destination, and the pass that prefers the shell side wrote that emptiness over the good copy - silent data loss, reported as a successful sync. Now a write goes to `<path>.ocm-tmp` in 4 MiB chunks, the byte count is checked, and only then is it renamed over the real name (a stale temporary is dropped on the next listing); the reconciler treats an empty copy as a failed transfer and puts the content back, distrusts a file that changed between listing and reading, removes and throws on a write whose size does not match, and reports a conflict instead of guessing when neither side has an agreement. The crossing cap is 32 MiB per file / 128 MiB per command because that is what the wasm heap can carry - bigger is refused cleanly and stays in the shell. Measured on the phone afterwards: 16 MiB at 20.9 MB/s (the pipe managed 1.6 MB/s), and the over-cap case leaves the app's copy intact. Mode is still not carried across a crossing; the toolkit verifier now checks the exec bit so a hash-correct but unrunnable script cannot pass.
36. **The sync carries metadata, not just bytes.** Every failure that cost a session was metadata: a mode bit, a directory, an emptiness, an exit code. So the reconciler now carries the exec bit with the file (`FileModePlugin` = the one thing Capacitor's Filesystem cannot see; the disk side reports it on the way in, the memory side remembers it, and the disk side re-applies `755` on the way out, so a script the app rewrites still runs), and deleting a file prunes the directories it was the last file in, on both sides (`FS.rmdir` in the Pyodide worker, a non-empty check + `rmdir` in `shellfs`). App-created files still arrive `600` - a mode only travels from the shell, because the app has no mode to give. A duplicate line in the sync note is deduped: a log that repeats is a log nobody reads.

37. **The app checks its own native half - both halves.** `adb shell am start -n dev.chronicle.app/.MainActivity --es selftest 1` + `adb logcat -s ChronicleSelfTest` runs two suites in one launch. The native one (SelfTestPlugin) exercises proot: rootfs, toolkit, a file written from the app and read through `/workspace`, one written from the shell and read back, and the **inode** on both sides - the only proof that a bind is a bind. The web one (src/selftest.js, woken by a one-shot flag MainActivity leaves for the WebView) runs the real bridge: mount, app→shell, shell→app, delete in the app and see `No such file` in the shell, delete in the shell and watch it leave the workspace. That is the test set that found the one-way sync and the silent deletes, so it is the test set that has to keep passing. Why: the whole point of a self-test is that "it compiles" and "it works" look identical in a handoff otherwise — and this app's bugs (one-way sync, silent deletes, an 8 MiB ceiling) all shipped green. Cost: one plugin, ~90 lines, and a build check that it is still registered.
38. **A stuck tool must never freeze a reply or block Stop.** Every tool call is raced against the Stop signal; `preview_page` (2 min) and `browser` (5 min) also have a time limit, after which the work is cleaned up (browser closed / shell killed) and the assistant gets an error result. Page previews time out per native step (draw 30 s, errors 10 s, screenshot 30 s) and free their WebView afterwards.
39. **Concurrency hygiene (audit).** Browser actions in one chat run one at a time (a per-chat queue), so two helpers or a steer cannot interleave on one page. The native shell keeps its sessions in a thread-safe map and caps the output a running command can pile up (newest 2 M chars kept); the tool abort race removes its listener when the tool finishes. Known and accepted: every open browser page holds a WebView until its 10-minute idle close; the terminal sheet keeps one output listener for the life of the app.
40. **GitHub Actions minutes are limited (2,000/month, 90% used on 10 Nov).** Tests run once per push (the pull_request run; pushes to main also), docs-only changes run nothing, and the APK is built on main, by hand, or when a branch commit message contains `[apk]`. Batch pushes: each one costs about 6 minutes of tests plus 3 for an APK.
41. **No dynamic import() of our own modules in the tool path.** `preview_page` used `await import("./browsercontrol.js")` (already imported statically elsewhere) and on the phone that never resolved: the card sat at "starting" for 100 s. It is a plain static import now. The stage display added in decision 33/40 is what exposed it.
42. **Vision is a per-model override, not only the provider list.** `supportsImages` obeys `settings.visionOverride[modelId]` first; the model sheet has a 👁 tap on every row to correct the list when it is wrong or silent (e.g. a new DeepSeek release). With vision on, tools like preview_page and browser screenshots hand the images straight to the model instead of going through a helper vision model.
43. **Pages the assistant writes load as data: URLs, which have no host.** The WebView request filter treated "no host" as a private address and answered 403 (ERR_HTTP_RESPONSE_CODE_FAILURE), so every preview_page screenshot was a "Webpage not available" error page. data: and about: requests now pass; http(s) to private/LAN hosts is still blocked.
44. **Hooks run in the chat's Linux, with Claude Code's exit-code contract.** `pre_tool` / `post_tool` (filtered by a tool-name regex), `stop` and `prompt`. Exit 2 blocks (refuses the call, sends the agent back to work, or stops the message); any other non-zero exit is only reported. The command gets `TOOL_NAME`, `TOOL_ARGS`, `TOOL_RESULT`, `CHRONICLE_EVENT` and starts in `/workspace`. They go through the same `shell` runner as the agent (mounts, jobs), a slow one is waited for up to its own timeout, and the stop hook runs at most 3 times per reply. Hooks only apply when tools are on. No hooks run without the built-in Linux.
45. **apply_patch accepts the Codex format and unified diffs; hunks are matched by content, not line numbers.** Trailing whitespace may differ, and hunks out of order are searched from the top. It is all-or-nothing, and a failed hunk returns the lines it expected so the model can rebuild the hunk instead of guessing. `repo_map` is regex-based (no parser), so it is cheap and works for many languages, but it can miss unusual definitions.
46. **Read-only calls in one round run in parallel, in order-preserving batches.** Contiguous read-only calls run together. A write splits the round, so reads after it see its result. This is off while tool hooks exist, because they share the chat's shell. (The first version ran all read batches before the writes; an e2e test caught the reads seeing stale text.)
47. **Roleplay gains SillyTavern's timed lorebook effects, chat variables and regex scripts.**
    - Sticky, cooldown and delay are counted in messages and stored per chat. They advance only when a reply really finishes, never for a preview or the inspector.
    - `{{setvar}}`, `{{getvar}}`, `{{addvar}}`, `{{incvar}}` and `{{decvar}}` (plus global variants) live in `conv.vars` and `settings.globalVars`. Like in SillyTavern, a macro that changes a value runs every time its text is used in a prompt.
    - Regex scripts have three stages. "Saved" rewrites the stored message once. "Only shown" changes the rendering. "Only sent" changes the request.
48. **Scene tracker (like RPG Companion / zTracker, kept small).** It is a "Field: value" sheet that a fast model updates after each roleplay reply, using the newest messages only. It is sent with every message and also written into chat variables. It costs one small request per reply, so it is off by default (Settings › Roleplay) and can be set per chat in the chat sheet. Stat-heavy trackers were left out: users report they bloat context and worsen prose.
49. **Opening a long chat follows the end for a few frames.** Messages off screen are laid out with a guessed height (`content-visibility`), so the ones that came into view grew and left the view about 5,000 px above the end. Not done on the start screen.
50. **Tool permissions: allow / ask / never per tool (like OpenCode), plus a default for every MCP tool and every mod tool.** "Ask" reuses the per-chat question sheet: Allow once, Allow for this chat (kept in `conv.allowedTools`), Deny, or a typed answer that is handed to the agent as the reason. A Stop while it waits counts as Deny. Nothing is asked by default, so existing chats behave as before.
51. **`/guide <text>` steers the next reply without a chat message (Guided Generations).** It is the same guidance path as "retry with guidance" (prompt `retry_guidance`): after a reply it continues the story, and after an unanswered message of yours it answers it. Story memory and the scene tracker are hidden from the chat sheet of ordinary chats unless they are switched on there.
52. **Build numbers are a clock, not a counter.** `versionCode` is minutes since 2026-01-01 UTC, in CI and in `scripts/build-local.sh` alike, and gradle uses the same clock when nothing is passed. The CI run number (195) and the local "+1 on whatever is installed" (229) were two separate counters, so CI builds looked older than local ones and were never offered (Android would also refuse them as a downgrade). Now the newer build always has the higher number, wherever it was built. The release says `Build #<that number>`, which the update check compares.
53. **Back in the Chub / BotBooru / Character Archive browser goes back a page.** Since the app targets Android 16, the system uses predictive back and no longer calls `onBackPressed()`: Back just closed the screen. The activity now registers an `OnBackInvokedCallback` (API 33+), which goes back a page and only leaves on the first page; `onBackPressed()` stays for older Android.
54. **Many extra tools are deferred, like Claude Code's tool search.** Saved tools, MCP tools and mod tools are sent with every request. Above 12 tools or 8,000 characters of definitions, only their names and one line each go out, inside the description of `load_tools`. The agent loads the ones it needs by name or search word, and they stay loaded for that chat (`conv.loadedTools`). A tool it has just saved is loaded at once. Helper agents get only the loaded ones. Built-in tools are always sent in full.
55. **Auto-compact threshold, as a default and per model (like Claude Code's).** It is either a share of the model's context (50–90 %) or a fixed number of tokens (32K–400K), capped at 95 % of the model. A fixed number also works for models whose limit is unknown. `/compact <focus>` compacts now and tells the summary what it must keep. Chats with a sliding window and roleplays still never compact.
56. **`@path` attaches a snapshot.** When you send, the file's text is stored with your message (20K characters per file, 6 files at most), so a retry or a later look sees what you actually sent. The model is told it is a snapshot. Persona `@mentions` work as before. The `@` menu lists files after personas, and a query containing `/` or `.` shows only files.
57. **The project folder: `.chronicle/` or `.claude/` in the workspace.** It holds `commands/*.md` (with `$ARGUMENTS`, `$1`…), `agents/*.md` (front matter: name, description, tools = none/read/full or a list of tool names, model) and `styles/*.md`. They are read from the chat's workspace on every request, so writing one takes effect at once. A project command beats a snippet of the same name, and the `.chronicle/` copy beats `.claude/`. A named agent's model is used when it is in the model list, otherwise the helper model.
58. **`# ` remembers instead of sending.** With tools on, the line goes under "## Notes" in AGENTS.md, which is sent with every message. Without tools it becomes a global memory. Only "# " with a space counts: `##` headings and `#hashtags` are sent normally.
59. **One mode chip: Auto, Ask first and Plan.** "Ask first" turns every write-type tool (planmode's `WRITE_TOOLS`) into "ask" for that chat, on top of 🔐 Permissions; "never" stays never. Plan toggles plan mode, which made the separate plan chip redundant, so it is hidden. The phone-folder mode is in the same sheet when a folder is linked.
60. **Reply styles are prompts, not system-prompt replacements.** Default, Concise, Explanatory and Learning, plus the project's own styles, are added to the system prompt. They are not used in roleplays.
61. **Rewind undoes the later replies' file checkpoints, newest first, and/or drops the later messages.** Your message returns to the box. Phone-folder changes are not undone by rewind, and the result says so; each reply's own ↩ Undo still does that. A checkpoint that was already pruned is reported, not hidden.
62. **Each persona has its own toolset, like a DeepSeek preset that only carries the tools it needs.** Persona editor › 🛠 Tools sets whether its chats start with tools on or off, and which groups it gets. The groups are web, Python and saved tools, files, shell, browser, previews, helpers, creator, phone folder, skills, autonomy (goals, schedules, scripts, old-chat search), MCP and mods. Presets: All, Coding, Research, Roleplay (web only) and None. Only switched-off groups are stored, so a new group is on by default. A persona without MCP does not even connect to the servers. The planning tools (to-do, ask) and doctor are always there because they are small. `persona.tools: false` now really means off (before, a false fell back to the app default).
63. **The creator tools assign tools too.** `save_persona` and `save_character` take `tools` (on or off at start) and `toolset` (the groups it gets, from the same list as the editor), and the approval sheet shows them. Left out, the app default applies for a new persona and the current setting stays for an update. The creator prompt asks the model to give each persona only what it needs.
64. **Changing a persona, character or lorebook is an edit, not a rewrite.** `edit_persona` changes a chat persona or a character in place:
    - `edits` are exact text replacements inside one field, like `edit_file`.
    - `set` replaces whole fields.
    - `add_greetings` / `remove_greetings` change the extra greetings.
    - `tools` / `toolset` change its tools.

    `edit_lorebook` adds, updates and removes entries. An entry is found by its name or one of its keys, and its content can take exact edits. The approval sheet lists exactly what changes. Before this, the only route was `save_persona` or `save_character` with `replace`, which re-sent everything. That made the model rebuild the character from scratch and drop details. The full-save tools stay for real rewrites.
65. **The workspace tools can move and delete.** `move_file` renames, moves or copies files and folders (binary too); `delete_file` removes a file or a folder. `delete_file` had a handler but was never offered to the model, so deleting needed the shell or Python.
66. **Skills can be edited, not only saved.** `edit_skill` changes a saved skill in place: exact edits in its instructions or a reference file, adding, replacing or removing files, a new description or name, on or off, or delete. It is offered once at least one skill exists. `save_skill` still creates a skill, or rewrites one completely.
67. **The agent can look after what was saved, not only add to it.**
    - `memory` lists, adds, edits and forgets the user's memories: shared by everyone, or this persona only. It refuses duplicates.
    - `saved_tools` lists, reads, switches off and deletes Python tools made with `save_tool`.
    - `manage_mod` switches a mod on or off, or removes it after asking.
    - `read_lorebook` lists all lorebooks or reads one, including lorebooks not attached to a character.
    - `edit_persona` and `edit_lorebook` can delete, after asking. Built-in personas can't be deleted.
    - The approval button now says what happens ("Add it", "Change it", "Delete it") instead of always "Add it".
    - Plan mode treats only the changing actions as writes. Helper agents and scripts can't use the managing tools.
68. **You can answer from the notification.** A "reply ready" notification has a reply box; what you type is sent to that chat, or queued if the chat is busy or on screen. A question or tool permission asked while the app is in the background becomes a notification with up to three option buttons and an Answer box; answering it resolves the oldest open question in that chat, and answering in the app clears the notification. Answers given while the app was killed are queued natively and read at the next start.
69. *[The background scheduler came with 78.]* **A reply that failed on an OpenCode Go limit tries again by itself.** The usage endpoint gives each limited meter's reset time; the retry is planned for 30 s after the latest of them (every limit must clear), shown under the error with Cancel, and checked every 30 s and when the app comes back. It only fires while the last message is still that failed reply, and only while the app runs (a background scheduler comes later). On by default; Settings › Notifications.
70. **Rewrites are edits you approve.** "Correct it with an instruction" asks the reply's own model to change only what you say, shows a word diff, and Keep replaces the reply (as an edit of the same version). `/polish` tidies your draft with the helper model and puts it back in the box; `/unpolish` restores your words. The draft in the box is saved as you type and when the app goes to the background, and comes back at the next start (for a week).
71. **The quick-reply bar is snippets.** A snippet can be shown as a button above the box everywhere, in chats or in roleplay; tapping it fills the box (with what you typed as `{{text}}`) or sends at once if the snippet sends right away. "Continue" starts on the roleplay bar.
72. **Choice chips are part of the reply, hidden.** With "Offer choices" on, roleplay replies end in a `<choices>` block. The block is hidden while streaming and after, is never sent back to the model, is not read aloud, and its 2–4 options appear as buttons under the newest reply only.
73. **`{{if}}` is resolved before the other macros.** Innermost first, so they nest; the branch not taken is removed before anything in it runs, so a `{{setvar}}` there does nothing. Conditions: a macro having a value, `var::`/`globalvar::` compared with `== != < > <= >=` (numbers as numbers, text ignoring case), and `!`.
74. **Tokens are put down to where they went.** Every request is recorded under a source: a reply, a tool (the step after a tool's result is put down to that tool, the first one when a round had several), an MCP server, or a helper job (titles, memory, compaction, story memory, corrections…). The usage sheet shows the last 30 days by source.
75. **Old memories carry their age.** A memory not updated for a month is sent as "(noted 3 months ago)", and the memory header says such notes may be out of date. Pinned ones are sent without an age. One not confirmed for half a year shows "is this still true?" in the memory list; "Still true" refreshes it.
76. **Files go into a page by script, like Playwright's setInputFiles.** `browser` action `upload` builds the files from the workspace into the page's file field (or drops them on a drop zone); 15 MB at most. A page that opens its picker while the agent drives is told no, and the agent is told to use upload. While the user has the page on screen (handoff), the picker opens the phone's file picker.
77. **`android_intent` is a closed list of hand-offs.** Open a web page, dial (the dialer only), text and email drafts, map, calendar event, alarm, timer, share, a settings page, or launch an app. Each one opens the other app for the user to finish; nothing is sent or saved by itself. The user is asked before every one. The native side checks the action and the address again (VIEW only for http(s) and geo, INSERT only for calendar events), so a mod can't widen it.
78. **Android wakes the app for its own work.** The app hands Android a wake plan: every scheduled task, usage-limit retry and proactive message time, the next 40, sent again only when it changes and every time the app goes to the background. One AlarmManager alarm (allowed while idle; exact if the user allows "Alarms & reminders", otherwise it may come a few minutes late in Doze) fires for the earliest. A running app gets a `wake` event and does the work at once. If Android has closed the app, each due item becomes a notification that opens its chat, and the app does the work on opening; JavaScript can't run without the app. The plan is re-armed after a restart or an update. No WorkManager: AlarmManager is built in, and nothing here needs a network-constrained job.
79. **Proactive messages are opt-in twice and bounded.** Off unless Settings › Notifications › "Characters can message me first" is on and the chat allows it (chat sheet › Can write first: after 2 h … 3 days of quiet). Never in the quiet hours (default 22:00–08:00, moved to the morning), at most N a day across all chats (default 3), once per silence (only after a finished reply, and not again until you answer), never in group chats, and not after today's token budget is spent. The message is generated like `/guide` continuing the story, with an in-character "you write first" instruction, marked "💬 Wrote first", and announced by the usual notification with its reply box.
80. **Voice mode listens inside the app, so it needs the microphone.** Hold the mic button (or `/voice`) for a hands-free loop: listen with live text on screen, send, read the reply aloud sentence by sentence while it is still being written (code blocks are skipped; *actions* and dialogue-only follow the read-aloud settings and the persona's voice), then listen again. Tapping the circle interrupts the reply and listens; while listening it sends what was heard. Two silences pause it; "stop" ends it. RECORD_AUDIO was stripped before because dictation uses the system's own listening screen; it is back, asked for only when voice mode starts. Without it, voice mode still works, but each turn opens Android's listening screen.
81. **MCP servers can be signed in to (OAuth 2.1 + PKCE, per the MCP authorization spec).** A 401 marks the server as needing sign-in, and Settings › MCP servers shows Sign in. Discovery: WWW-Authenticate's resource_metadata, else `/.well-known/oauth-protected-resource`, then the authorization server's metadata (RFC 8414, path-aware, OpenID as a fallback). The app registers itself by dynamic client registration (or uses a client id you give) and reuses that registration. The page opens in Custom Tabs and returns to `dev.chronicle.app://oauth/callback`; the state is checked, S256 is required, and `resource` is the server URL. Tokens are stored with the server like a hand-entered token and sent as Bearer. They are refreshed a minute before they run out, or once on a 401. Sign out forgets them.
82. **stdio MCP servers run in the app's Linux behind a bridge.** A command in the MCP "URL" box (`npx -y …`, `uvx …`, `python3 server.py`) becomes a stdio server. The shell has no stdin channel, so `mcp-bridge`, a stdlib-only Python script shipped and hash-checked with the toolkit, starts the server and serves it as Streamable HTTP on `127.0.0.1:<port>`. The port is stable per server (39100–39899), and every request needs that server's random secret, because other apps can reach localhost too. The ordinary MCP client then talks to it, so tool lists, caching and calls are shared with remote servers. The bridge is started on first use, after installing Python and the command's runtime (Node for npx, uv for uvx). It is started again, and the server re-initialised, when a request finds it gone, e.g. after Android closed the app. Requests the server makes to the client (sampling, roots) are answered "not supported".
83. **One on-device index serves search by meaning and roleplay recall.** It is built only when 🧠 Smart memory is on, because that is what downloads EmbeddingGemma. Every message of at least 24 characters (not hidden, not a greeting, choices removed, first 1000 characters) gets an int8 vector, stored per chat in IndexedDB (`vec:<chat id>`). The key is the message's time plus a hash of its text, so an edited message is embedded again and a deleted one drops out. The index fills 16 messages at a time every 30 s while nothing is running and the app is on screen; deleting a chat deletes its index.
    - **The drawer search** keeps its word matches and adds "≈ About this, in other words": chats whose best message is close in meaning (cosine ≥ 0.3).
    - **`search_chats`** merges both: chats found both ways first, then by meaning, then by words. Meaning-only hits are labelled.
    - **Recall** (Settings › Roleplay › Recall earlier moments, on by default but needing smart memory) applies once older messages have left the prompt (sliding window or compaction). After each reply, the earlier messages that best fit the last three are worked out (cosine ≥ 0.35, at most 3), and the next request carries them, in story order, as "[Recalled from earlier in this story …]". Working it out after the reply means sending never waits for the model.
84. **Recipes are Markdown workflows that the chat runs step by step.**
    - **Format:** front matter gives `name`, `description`, `params` (`topic (required), days = 7`) and an optional `schedule` (`daily 08:00` or `every 90`, in minutes). Each `## heading` is a step. `## Use: other-recipe key=value` runs another recipe, at most 3 deep and with no loops. `{{param}}` is filled in; other `{{…}}` are left for the chat's macros.
    - **Running:** `/name` with parameters (named, or plain words in order) checks every required parameter first. Then each step is sent as a message, tagged "🧪 name 2/3 · title", once the reply before has finished. An error or Stop ends the recipe.
    - **Where recipes live:** your own are in Settings › Recipes. A project's are in `.chronicle/recipes/`, and a project recipe wins over one of yours with the same name.
    - **Scheduling:** "Schedule" puts the recipe on the chat's schedule using its own schedule line, through the same wake plan as scheduled tasks.
    - **Import from a link:** GitHub blob and gist links are turned into raw ones. The recipe always opens in the editor first, with every hidden character (zero-width, bidi controls, Unicode tags, variation selectors) shown as ⟦U+XXXX⟧ and a warning. Saving removes them.
85. **Git history without Linux (isomorphic-git).** A chat's workspace can have a real git repository; turn it on in Chat files › 🌿 Git history.
    - **Where its data lives:** beside the workspace (IndexedDB `git:<chat>`), not as `.git` files in it, so the tools, the file list and the Linux copy don't see it. The filesystem adapter gives files a hash as their inode, because a workspace edit can keep the size and time.
    - **Commits:** with history on, every reply whose checkpoint changed files becomes a commit, named after your request.
    - **Restore:** puts the files back as they were at an earlier commit and records that as a new commit, so nothing is lost.
    - **Clone:** fills an empty workspace (depth 50, one branch) and turns history on.
    - **Pull:** fast-forward only; when both sides have new commits it says so and does nothing.
    - **Push:** uses the GitHub token from Settings › Updates.
    - **Network:** on Android git goes through a new native binary request (`GoStream.fetchBytes`, buffered, 100 MB cap); the existing streaming client is text only. In the web build, git hosts' missing CORS headers block clone, pull and push.
    - **Tested:** clone through the adapter against a public GitHub repo. Push was not tested with a real token.
86. **A pack is one JSON file that installs and removes as a unit.** `chronicle_pack: 1`, an id, a name and a version, plus any of `snippets`, `recipes`, `skills`, `mcpServers` and `personas`.
    - **Before installing:** you see every item, the count of hidden characters (removed on install), and every command its MCP servers would run.
    - **Installing:** every item is tagged with the pack id. Something of yours with the same name is kept and the pack's copy skipped. MCP servers from a pack are added switched off. A newer version replaces the old one's items.
    - **Removing:** Remove takes away exactly what the pack installed.
    - **Making a pack:** "Make a pack" exports your own snippets, recipes, skills and MCP servers. It never includes tokens or headers, and strips `VAR=value` prefixes from commands.
    - **Skipped:** mods are not in packs. They have their own permission review, and mixing the two would blur what you approved.
87. **The MCP registry browser shows what it would run before adding.** MCP servers › Find a server searches registry.modelcontextprotocol.io and keeps the latest version of each entry.
    - **Choosing an option:** a remote (Streamable HTTP) option is preferred, because nothing runs on the phone. Otherwise an npm or PyPI package becomes an `npx -y name@version` or `uvx name@version` command for the built-in Linux. The old SSE transport, docker and other package types are not offered.
    - **Adding:** the confirmation names the publisher (the registry namespace) and the exact URL or command, and says the registry does not vet servers. Required environment variables and secret headers are asked for, then the new server is tested.
88. **Other apps can run Chronicle, with a token each.** `chronicle://run?token=…&prompt=…` (or `recipe=name&args=…`, plus `persona=` and `id=`) opens a new chat named after the caller, runs it, and broadcasts `dev.chronicle.app.RESULT` with `text`, `ok`, `error`, `request_id` and `chat_id`. Tokens are made per app in Settings › Agent › 🤖 Automation and can be revoked; a link without a valid token runs nothing and says so. The reply broadcast goes only to the caller's package when it is known (Tasker, MacroDroid) or given (`reply_package`). Otherwise any app listening for that action could read it, which the help text says. A link is used rather than an exported broadcast receiver, because JavaScript must run and only the activity can start it, and Tasker's Send Intent and Browse URL both open links.
89. *[`script` is not in busybox: it comes from util-linux-misc, installed on first open – 116.]* **The full terminal gets a real PTY from busybox `script`, not from native code.** A PTY normally needs JNI (openpty), and there is no NDK in this build. Instead the shell plugin starts proot with `script -q -c "<program>" /dev/null`: `script` opens the pseudo-terminal inside Alpine and the app talks to it over plain pipes. The terminal's tty is written to `/tmp/ocm-pty-<id>`, so a new window size is `stty -F` on it plus SIGWINCH to every process reading from it. The screen is xterm.js (TERM=xterm-256color). Above the keyboard is a row with Esc, Tab, Ctrl, Alt, the arrows and `- / | :`; Ctrl and Alt apply to the next key. Checked: the same pipe-to-PTY approach with util-linux `script` on Linux (size, TERM, echo). **Not checked: busybox `script` under proot on a phone.** That is the first device test.
90. **Not built: AppFunctions.** It needs the Jetpack `appfunctions` library (beta, Android 16+), which is not in this build's offline dependencies, and its Play policy starts in April 2027. Add it once the library is stable, as a provider of "ask a persona" and "start an agent task".
91. **PC agents over ACP, through a small bridge on the PC.** ACP is JSON-RPC over the agent's stdio, so `scripts/acp-bridge.py` (stdlib Python) starts the agent on the PC and serves it as POST /send plus long-polled GET /events?since=N, with a random secret on every request. It prints the address and secret to enter in Settings › Agent › 🖥 PC agents.
    - **The chat:** "New chat" makes a chat whose messages go to `session/prompt`. `agent_message_chunk` streams into the reply, `tool_call` and its updates show as lines with their status, a `plan` shows as the reply's note, and Stop sends `session/cancel`. `session/request_permission` uses the app's approval sheet, and also its notification when the app is in the background.
    - **What the agent gets:** Chronicle offers it no file system or terminal; it works on the PC's own files. After a restart the session is loaded again if the agent supports `loadSession`, otherwise a new one starts and the reply says so.
    - **Network:** use it on your own network or a VPN. Anyone with the address and the secret can make the agent act on that PC.
92. **Settings has 13 pages in 4 groups.** The groups are Models & chats, Roleplay, Agent and App. Chats had grown to hold voice, notifications and shortcuts, and Roleplay held both the story settings and the whole preset. The new pages are ⚡ Shortcuts & recipes (snippets, recipes, packs), 🎛 Roleplay prompts & preset (main and post-history prompts, samplers, prompt note, prefill, impersonation, names, regex), 🔌 Connections (MCP servers, Linux terminal, OpenCode on PC, PC agents, automation), 🔊 Voice and 🔔 Notifications & background. Every control kept its id, so nothing else changed. Long button labels are now a title with a wrapping subtitle, and buttons in settings wrap instead of overflowing. The PC agents and Automation boxes had ended up inside the Tools page's button row; they are now on Connections.
93. **A chat's background never waits for its resized copy.** Switching chats used to apply the new picture only after it had been decoded and resized for the screen. For a big card picture that can take seconds on a phone (or never finish), and the previous chat's background stayed up meanwhile. Now the chat's own picture goes up at once and the screen-sized copy replaces it when ready, decoding gives up after 4 s, and the background is applied first in `updateHeader`, so nothing before it can stop it. The roleplay background also has a separate **Character avatar** choice. **Character art** uses the full card picture when the character has one, which is not the avatar you picked if you changed it after importing the card.
94. **Characters can be re-imported from where they came from, and exported from their page.** A card imported from a chub.ai or BotBooru link, or from the in-app browsers, remembers its link. Characters imported earlier from Chub use the path stored in their card.
    - **Re-importing:** ⟳ Re-import on the character page downloads the newest card and updates the character in place (same id, so its chats, voice, model, samplers and tools stay). The new lorebook entries go into the same lorebook, keeping its settings. The picture is replaced only if you say so, because you may have set your own. The toast lists what changed. One step back is kept, so ↩ Undo re-import restores the text, the lorebook entries and the avatar.
    - **Exporting:** ⤴ Export, on the page and in the editor, asks PNG (the picture with the card inside) or JSON (chara_card_v2, lorebook included).
95. **The app's own questions use a plain pick-one menu, not the assistant's question sheet.** "Export as…" and "keep my picture?" had opened the ask sheet, with its "type your own answer" box and "Skip – you decide". That sheet is for the assistant's questions. `chooseOne()` shows just the choices, and closing it cancels.
96. **Re-import checks first and only asks what matters.** The character page downloads the source when it opens (cached 10 minutes) and shows either "✓ Same as on chub.ai" (disabled), or "⟳ Update from chub.ai" with what changed there. The picture is compared by a fingerprint of its pixel data (the PNG's IDAT chunks, because a card's text lives in the same file), saved at import and at each update. You are asked about the picture only when it really changed, or once for characters imported before fingerprints existed.
97. **`android_intent` can list the installed apps.** `list_apps` (with an optional query) returns app names and packages, so `open_app` can be given the right package. It asks once per chat before the assistant sees your app list. Uses the LAUNCHER query that was already declared.
98. **Re-import can be forced.** When the page says "✓ Same as on chub.ai", a "⟳ Re-import anyway" button downloads it fresh (skipping the 10-minute cache) and applies it. It always asks whether to take the source's picture too. Undo works the same as for an update.
99. **Forgotten roleplay marks are closed by the app.** After a roleplay reply finishes, each paragraph with an odd `*`, `**` or `"` gets the missing one: an action left open is closed before the speech that follows (or at the end), a closing mark with no opening gets one at the start, and curly quotes are balanced. Bullets, `2 * 3`, code blocks and the choices block are left alone. Settings › Roleplay › "Close forgotten *asterisks* and "quotes"", on by default. It runs when the reply is complete, not while it streams.
100. **The prompt is arranged for the provider's cache.** Three things changed the start of the prompt on every turn and so defeated prefix caching:
    - **The sliding window** moved with each message. It now moves in steps: when the chat no longer fits, it drops to 3/4 of the budget (90% the first time) and stays there until full again.
    - **The scene sheet and recalled moments** were in the system prompt. They are now sent as a system message after the history.
    - **The tool prompt** carried the workspace's file count. It now only says files exist.

    Not changed: lorebook entries (their position matters), story memory (changes every 16 messages), and `{{random}}` in cards, which re-rolls per request and can't be cached.
101. **`deep_research` runs the research loop in the app.** The helper model plans 3–8 searches; they run side by side; up to 14 pages are picked round-robin over the searches (at most 2 per site) and read; the helper takes ≤180-word notes per page; 0–2 follow-up rounds search for what is missing; the helper writes a report citing note numbers, and the app appends the sources. The main chat pays only for the question and the report. Saved to `research/<slug>.md`. Offered when web and helper are both on.
102. **The agent can see the model list.** `delegate` has a `model` parameter whose description lists each model's id, context size, tool and image support, and price. The default stays the user's helper model.
103. **Tool audit (25 findings from a read of every handler); fixed in three batches:** `cleanPath` ate file names starting with "workspace"; `doctor` restarted the chat's shell by calling it without its mounts; the repeat guard blocked calls whose results kept changing (now allowed up to 40); a browser `handoff` was cut off after 5 minutes (now 30, and the page is not closed); browser `steps` dropped screenshots; console/network kept the oldest entries; `wait_for`/`count`/`query_all` could not see frames; `read_file` line ranges were unbounded; `fetch_url` cut pages silently (now marks the cut and takes `offset`); searches matched the app's own `.out/` files; `shell_job` returned raw ANSI and listed other chats' jobs; `save_tool` could store a malformed schema; browser `eval` returned a silent null without `return`; the model had no clock for `schedule_task`. **Not done from the audit:** `apply_patch` anchors and uniqueness, plan mode allowing read-only browser actions, a `background` flag for `shell`, `read_chat` with tool arguments, higher helper step limits, lighter browser results, and the five bigger ideas (native key input, tabs, stdin for jobs, sharing files, accessibility-tree snapshots).
104. **Other fixes in this round:** a card PNG with two `chara` chunks (Chub's stub whose first message is "...") now uses the fuller one; notes under a reply ("story updated", "remembered") repaint only that reply, so the chat no longer jumps; deleting your own message offers to delete the replies after it; the story map lists retried replies and rewritten messages as forks with what followed each; Settings › Voice has a default engine and voice; the roleplay bar no longer has Continue (an empty send continues).
105. **Findings from the in-app tester (Lia), Nov 12.**
    - **F1, the "empty second screenshot" of a short page.** The height was right: a capture is never shorter than one screen (1268 × 2743 is the phone's viewport). The fault was after it: a frame taller than 1.7 × its width was cut into two tiles for the model, so one phone screen became two pictures, the second empty. Now one screen is one tile. Separately, a page whose content ends above 85% of the frame is cut 16 px below its last visible element, and the result says so and gives the screen's height.
    - **F2, docs.** Decision 28 and device test 4aj still said upload and PDF do not work. Corrected: `upload` and `pdf` exist; what does not is several tabs and saving server-sent downloads.
    - **F3, the uploaded File.** It is built from the workspace bytes, as the tester worked out. `lastModified` is now the workspace file's own time. `C:\fakepath\name` is not ours: it is what every browser reports as a file input's `value`, on Android too, so it stays; the tool description now says both.
    - **F4, lorebooks listed three times.** They are three lorebooks with one name (the same card imported again). The list now gives ids for same-named ones, marks copies with identical content, says which are attached to nobody, and a lorebook can be read by id.
    - **F5, memory ages.** Ages appear in the prompt only on notes older than a month, so a young memory set shows none; the prompt sentence now says that. `memory list` shows each note's date.
    - **F6, `repo_map`.** HTML is outlined from its markup only (not strings inside `<script>`/`<style>`), a docstring on the `def` line is cut off the signature, and the result ends with a line saying it matches lines and does not parse.
    - **Not reachable by the agent, on purpose:** hooks and tool permissions are the user's controls over the agent, so no tool changes them. The tester's note that `delegate` has no model parameter was true of the build tested; decision 102 added it afterwards.
106. **Watching the assistant's browser could go blank with a dead Close button.** While the page is on the user's screen it lives in the overlay (a LinearLayout). Opening another page, a viewport change or a full-page screenshot then gave it FrameLayout parameters, as if it were still in its hidden holder, which breaks that screen's layout. Now the page is only resized while it is in its hidden place (`sizeWeb`); a full-page capture taken while you watch covers what is on screen. `endShow` removes the screen step by step whatever state the page is in. The back button closes the screen first (`hideView`) instead of reaching "stop the reply". Also fixed on the way: the phone's file picker for a page's file button was offered in watch-only mode but not in a handoff; it now opens whenever the page is on screen.
107. **F7: `delegate` refuses a model id that is not on the list** (it used to run the default without saying so) and names the valid ids. Every helper result now starts its note with `helper model: <id>`, so the agent can check which model did the work. A project agent file naming an unknown model is refused the same way.
108. *[`script` comes from util-linux, see 116.]* **The Linux terminal opens as a terminal, like Termux.** Settings › Connections › Linux terminal goes straight to the full terminal when Linux is installed, with Termux's two rows of keys (ESC / – HOME ↑ END PGUP, TAB CTRL ALT ← ↓ → PGDN). "☰ Command box" on its top bar opens the old one-command-at-a-time box, which is also where Linux is installed and removed. If the terminal ends within 2.5 s of starting, it says the full terminal could not start on this phone and points at the command box. The PTY still rests on busybox `script` (decision 89), unverified on a phone.
109. **`!command` runs in the chat's shell without the model.** The command and its output are ordinary messages in the chat, so the assistant sees them on its next turn. It uses the same shell and mounts as the agent's `shell` tool, so `cd` and variables are shared. Stop kills that shell.
110. **Each chat keeps its own draft and reading position.** Leaving a chat that has messages stores what is in the box and the first message on screen (unless you were at the end), in localStorage for the 60 most recent chats; opening it brings both back. A chat with nothing in it yet keeps nothing, so what you typed there stays in the box. Sending clears the chat's draft. The app-wide draft that survives the app being killed is still there.
111. **Running shell jobs are chips above the message box,** each with its command, a running clock and its own ✕, which stops that job only. Helper agents are not chips: a helper runs inside one tool call and can only be stopped with the reply.
112. **"What this chat changed"** (Chat files) shows one diff per file: how it was before the oldest remembered change against how it is now. Files that are back to how they were are left out. It reaches as far back as the checkpoints do (the last replies' changes); with 🌿 Git history on, the history goes further. The per-reply diff was already there, as the "📝 files changed" card under a reply.
113. **`browser` action `download` fetches a file with the browser's sign-in.** Natively: the WebView's cookies for each address on the way (redirects followed by hand, so github.com → codeload/raw get their own), its user agent, up to 25 MB, saved in /workspace/downloads/; a text file's start comes back in the result. Why: an agent asked to read a private repo the user had signed in to in the browser spent many turns building per-file fetch bridges inside the page, because the shell and fetch_url have no credentials and the WebView does not save server-sent downloads. A server-sent download (Content-Disposition) is now fetched the same way instead of only being reported. Redirects to private addresses are refused.
114. *[The "never cropped" part was overturned by 117(a).]* **The short-page crop counts fixed elements, and `browser` screenshots crop too.** Skipping `position:fixed` made a page whose content IS a pinned stage (player, canvas, map) look empty and get cut to a sliver, with a note blaming the page. Now only hidden elements are skipped; a fixed bottom banner keeps the whole screen (extra background, never missing content). The crop is one helper (`cropToContent`) used by preview_page and by a one-screen `browser` screenshot; full-page (tall) captures are never cropped.
115. **A file that comes in from the shell keeps its date.** The mirror wrote workspace files with "now", so `touch -d`, unpacked archives and uploads (`lastModified`) all showed the sync time. The shell's mtime is now carried into the workspace. The other direction (app → shell disk) still stamps the write time. The phone-folder mirror remembers files by the phone's size and date (it compared against the copy's date before).
116. **The full terminal installs `script` the first time.** Alpine's busybox has no `script` applet (the terminal ended with "script: not found" on a phone). On first open it runs `apk add util-linux-misc` (about 1 MB, needs a connection) and says so; if that fails it prints why.
117. **Crop follow-ups.** (a) The `browser` screenshot crop is no longer gated on `shot.tall`: a full-page capture of a short page is one screen plus a pixel of rounding, so it was always "tall" and never cropped – the one case the crop is for. A screen capture measures from the scroll position, a full capture from the top. (b) Fixed elements count as content only when together they cover more than a quarter of the screen (a player, canvas, map); a cookie bar or pinned strip no longer stops a short page from being cut, and may itself be cut off the picture (it is still in the element list).
118. **Dates, all the way.** The shell → workspace direction already kept the shell's date after decision 115; a file only takes it when it next crosses (any `touch -d` with a new time does it – re-touching to the same time does not, since nothing changed). Python now sees each file's own date (`os.stat`), and a date Python sets (`os.utime`) comes back. Still not done: workspace → shell disk stamps the copy time (no utime on the Android filesystem API).
119. **A reply that finishes does not move what you are reading.** Replacing the streamed node removed the element the browser's scroll anchoring holds, the steps folded into one box, and the finished node became `content-visibility:auto` with a 240px guess – together the view jumped. When you are not at the end, paintMessage keeps the reply text you are looking at (or the message's bottom edge when it is above the screen) at the same place on screen, with `scrollBy` so a fling keeps going, and the new node starts at its streamed height.
120. **Line icons (Lucide) in place of interface emoji.** The interface was labelled with about 115 different emoji; they render differently per phone, clash with the six drawn message-action icons, and one emoji had to mean two things (🌿 for a fork and for git history). `src/icons.js` maps each interface emoji to a Lucide icon (ISC licence, bundled, only the ~100 icons used) and swaps them in as the page changes (a MutationObserver, batched per frame). Labels are still written with emoji in the source; the emoji stays in the label as hidden text, so code, tests and screen readers read the same words. Where an emoji meant two things the words after it decide (🌿 + "git/commit/history" → branch, otherwise fork; 🔁 + "regex" → replace, + "retry" → refresh; ↩ + "wrap" → wrap). Never touched: messages and anything the model or the user wrote, code, inputs, `<select>` options (they cannot hold an icon), persona avatars, the terminal. Search boxes draw a magnifier in the box instead of a 🔍 in the placeholder. An emoji with no entry stays an emoji.
121. **Icon packs: Line, Colourful, Emoji** (Settings › Appearance › Icons). Line (Lucide) stays the default. Colourful is Fluent Emoji Flat (Microsoft, MIT): flat colour drawings that look the same on every phone, generated into `src/icons-color.js` by `scripts/build-color-icons.mjs` from the same emoji table, loaded only when chosen (93 KB, 33 KB gzipped). Symbols without a colour drawing use their emoji cousin (✓ → ✅) or stay line icons (☰, ☐). Emoji shows the phone's own emoji, as before. Switching redraws what is on screen. In the colourful pack a fork is 🔀 and git history 🕰. The fork mark beside a chat's name was left as 🌿 because the whole title was treated as your text; now only the name itself is.
122. **Two more icon packs: Material and Duotone.** Material Symbols Rounded (Google, Apache 2.0) – filled, the look of Android itself; Phosphor Duotone (MIT) – line icons with a soft second tone, drawn in the accent colour you picked (a faint text colour without one). Both are picked by name from `src/icon-names.js` (emoji or emoji+variant → [Material, Phosphor]), generated with the colourful pack by `scripts/build-color-icons.mjs` and loaded only when chosen (49 KB and 59 KB before gzip). Every interface icon has a drawing in both, with fork / git history, regex / retry and wrap told apart as in the line pack (a test checks nothing falls back).
123. **The drawn icon packs get no stroke; Material is outlined.** The stylesheet's default for every `<svg>` is a 2px stroke in the text colour (right for the line icons). It also applied to the drawn packs: in dark themes the colourful icons got a white outline, and Material became thick enough to lose its details (Duotone too, less visibly). `.ic-color, .ic-material, .ic-duotone` now have no stroke. Material uses Google's outlined style (their default) where there is one, filled otherwise.
124. **Icons are swapped before the frame is painted.** The swap waited for the next animation frame; a streaming reply redraws its tool cards inside a frame callback, so each redraw painted one frame with the raw emoji (another width) before the icon – the icons flickered and the words beside them jumped while the agent thought or wrote a tool call. The MutationObserver now swaps in its own callback (a microtask, before paint). A test samples every painted frame of a streaming tool card for a raw emoji (72 before, 0 after).
125. **Watching the assistant's browser: the real cause of the blank screen and dead Close.** Every browser action first "wakes" the hidden page, and part of that laid the page out by hand at its hidden size whenever its size differed – which it always does while it is on the watch screen. That put the page at the top of the watch screen, over the Close bar: a moment of the page, then blank, and taps on Close went to the page. (Decision 106 guarded the resize on open/screenshot but not this.) The wake-up now leaves an on-screen page alone. Close/Cancel/Done also end their own screen even if the session moved on, and closing the page always takes its screen away.
126. *[Used again by 133 for the stretched-window fallback, together with the window freeze.]* **Full-page captures keep window-sized parts at their screen size** (`src/vhpin.js`). The capture makes the hidden window as tall as the page; a `100vh` hero then grew with it, the page outgrew the capture and its bottom was cut while the picture looked complete. Android's WebView cannot capture beyond its window, so elements whose height, min-height or max-height uses vh/dvh/svh/lvh/vmin/vmax (from the page's readable stylesheets and inline styles) are held at their measured height for the capture and put back afterwards; the result says how many. Cross-origin stylesheets cannot be read, so their vh rules are not caught.
127. **A write or edit that leaves a file that does not parse is a failed step.** It said "Wrote x" with ok and a warning, so an agent reading the status shipped broken files. The file is still saved (resending a whole file to fix one line wastes a turn; edit_file fixes it), but ok is false and the result starts "Wrote, but it does not parse".
128. **Desktop captures at 2 px per CSS px** instead of the phone's density (3.25: a 1280-wide page was 4160 px, 10 MP, and the copy the model sees was shrunk until small text blurred). Phone-width captures are unchanged.
129. **GitHub for the shell: Sign in with GitHub (device flow) or a pasted token** (Settings › Connections › GitHub, `src/github.js`). Being signed in to github.com in the assistant's browser does not help git: GitHub takes those cookies only on its website, git over https needs a token. The device flow shows a code, opens github.com/login/device in the assistant's browser (where the user is usually signed in already: the app's WebViews share cookies) and polls until approved; it needs a GitHub OAuth App with Device Flow on – its client ID is not secret and can be built in (`DEFAULT_CLIENT_ID`), until then it is a field in the section. A pasted fine-grained token works the same. The token is a secret like the API key (Android Keystore). The shell gets it once per change: a root-only file, a credential helper for https://github.com only (in a gitconfig that ~/.gitconfig includes, so the user's own settings stay), `gh` logged in, and the commit name and email from the account (the primary verified email, else GitHub's no-reply address). Output of shell commands shows `[GitHub token]` instead of the token. The system prompt says the shell is signed in, not to print the token, and to ask before pushing unless asked to. The chat's Git history uses the same token. Scopes asked: repo, read:user, user:email. A unit test runs the script in a temporary home and asks real git for credentials (a token with quotes, $( ) and backticks arrives intact; other hosts get nothing; sign-out removes it).
130. *[Superseded by 133: this WebView draws from the top of the document whatever the scroll position, so joined screens were copies of the top.]* **Full-page pictures are scrolled and joined; the window is never resized** (supersedes decision 126's vh pinning). Stretching the hidden window to the page's height made anything sized from the window grow behind the capture: pinning CSS vh fixed `height:100vh`, but a hero set from `innerHeight` in a resize handler (the commoner kind) still cut 31% of the page, and a block that is twice the window never settles. Android's WebView has no captureBeyondViewport, so the capture now scrolls one screen at a time at the normal window size, captures each, and joins them in a canvas (at most 4 screens, as before; content that loads on scroll is included). Fixed and sticky elements are hidden after the first screen so headers and cookie bars are not repeated; the scroll position is put back. A page of one screen gets a normal capture (and preview_page's crop to content), so short pages no longer come back as a whole empty window.
131. **The capture is tested against a stand-in that behaves like the Android browser** (`tests/e2e/capture.spec.js`): the page runs in an iframe of the phone's size, a "full" native capture stretches it first as BrowserPlugin does, and the pictures are real screenshots, checked by pixel. The tester's pages (vh hero, JS hero, JS-grown block, min-height:100vh, late content, short page, sticky header) are its cases; the old code fails the JS ones exactly as on the phone.
132. **Opening a file from a tool card works for "/workspace/…" paths.** Tools report saved files as `/workspace/output/x.jpg`; the workspace keys them `output/x.jpg`, so the chip said "That file no longer exists". The chip and the viewer clean the path first.
133. **Scroll-and-join was wrong on the phone; full-page pictures are drawn as one document, or taken with the window held** (supersedes 130). The device review proved this WebView draws from the top of the document whatever the scroll position (a page scrolled to 1500 was captured showing 0), so every joined "screen" was the top of the page – right heights, wrong pictures, and notes describing work that did not happen. Now: (1) natively, the whole document is first drawn at the normal window size into a tall picture (whole-document drawing is on, and the drawing starts at the top anyway); if the rows below the window were painted (a fresh bitmap stays transparent where nothing is drawn) that is the picture – no resize at all. A screenshot of a scrolled page is cut out of the same drawing. (2) Only if nothing was painted below the window is it stretched as before, and for that the page is held: CSS vh elements keep their height (126) and scripts see the normal window – innerHeight/innerWidth, outerHeight, the root's clientHeight/Width and visualViewport frozen, resize events kept from the page's handlers. The native result names the method (document, document-scrolled, resized, viewport, viewport-unscrolled) and the note says which one ran; a scrolled page that could only be drawn from the top says so. The stand-in in capture.spec.js now behaves like the phone (draws from the top, nothing below the window) and has the tester's ruler and self-scrolling pages: the joined version fails 7 of its 8 cases there, as on the device.
134. **A page whose text sits directly in a short body is cut to its content.** contentBottom measured only the elements inside body; the review's short.html has none (text and a `<br>` in a 200px body), so nothing was measured and the full window came back. The body's own box counts now.
135. **CSS px → picture px is the scale the WebView really draws at** (`getScale()`, sent back as `pxPerCss`, with the CSS width the window shows as `viewCssWidth`). The capture used picture width ÷ innerWidth; a page wider than the window reports a wider innerWidth but is drawn at the normal scale and cut at the right edge, so a full picture of m900 (900 px block, 1400 tall) was sized for 614 CSS px and lost the bottom 786, silently. Now the picture covers the real height, and a page wider than the window says "the page is 900 CSS px wide but the window shows 390: the picture covers the left 390 px only". The same scale is used for the crop of short pages (a page without a viewport meta came back 320 instead of ~216). Not done: scaling a wide page down to fit, or capturing its full width. The review's h200/h100/h400 pages are right as they are: their red marker is `position:absolute; bottom:0` in an unpositioned body, so it sits at the bottom of the window, and the picture keeps it (the stand-in checks both this and the positioned-body variant).
136. **Files can be kept on the phone, not only shared.** The file viewer and the workspace manager have ⬇ Download (into Download/Chronicle through MediaStore – no permission on Android 10+; Android adds " (1)" to a taken name and the toast says the real one) and 💾 Save as… (Android's own "save to" screen: any folder, Drive). Share only sent files to other apps or people.
137. **Pictures are cut exactly where the content ends, and drawn without scrollbars.** The crop added 16 CSS px below the content as breathing room; on a page whose window shows more than its content that read as the page going on (s200: 616 instead of 600) – removed. The WebView's own scrollbars are part of the view and pinned to the window's edges, so a full picture of a page wider than the window had a grey bar across it at the height of the window (its length matched the scrollbar thumb exactly). They are switched off for the drawing (`drawPage`) and back on after; a page's CSS scrollbars are hidden for a full capture too. The stand-in cannot show the native scrollbar (its headless browser uses invisible overlay scrollbars), so the sb1 test there guards only the CSS part – the native part needs the device.
138. **Ideas taken from Odysseus (AGPL – ideas only, no code), batch 1.**
  - *A request refused as too long is rebuilt and sent again* (`src/contexterror.js`). The provider's wording (OpenAI, Anthropic, Google, vLLM…) is recognised, the real limit read from it and remembered per model (`settings.learnedLimits`), the request rebuilt with the sliding window under 85% of it, and sent once more – the reply says so. A learned limit is a hard one: every chat on that model keeps under it from then on (custom endpoints often report no context size, and 32K was assumed).
  - *Older pictures are not sent again.* Only the newest two user turns with images carry them; older ones become "[Image the user attached earlier, not sent again: name]" (with view_images to look again in agent chats). Every reply had re-sent every picture of the chat.
  - *Each model's abilities from the provider* (`src/modelcaps.js`): OpenRouter's input_modalities / supported_parameters / top_provider limits, Mistral's capabilities, models.dev fields. The provider's switches decide only when the model says nothing; never guessed from the name.
  - *Source quality in deep_research.* The note-taker labels each page official / primary / reference / news / community / commercial (the address fills in only clear cases). With no official or primary source, or fewer than three useful ones, one more round looks for exactly those. The writer gets the coverage and must say when a claim rests only on community or commercial sources; the sources list shows each kind.
  - *Quiet scheduled checks and a Scheduled screen.* schedule_task quiet:true – the run answers NOTHING_NEW when there is nothing to report, and its message and reply are taken out of the chat with no notification. Every task keeps its last 10 runs. ⏰ Scheduled (the chat's ⏰ chip, or Settings › Notifications & background) lists every chat's tasks with next run, repeat, quiet, last results, Run now, Cancel, Open chat.
  Not taken: tool access decided by word lists, citations the model never made, behaviour picked by model name (their audits show each going wrong).
139. **Review round (five reviewers: tools, docs, races, recent code, Android) – what was fixed.**
  - *Your rules hold for every tool call.* Permissions (never / ask me / 🛡 ask first) and pre-tool hooks were checked only for the assistant's own calls: a run_script program, a helper agent or deep_research could run a tool set to Never. One check (`gateToolCall`) now covers all of them; a script also cannot call a tool switched off in the chat, and a helper only the tools it was given.
  - *Instructions match the tools.* screenshot_page says it is an online service (public pages only, no tokens in addresses); the three screenshot tools are told apart; apply_patch fails on a file that does not parse like write/edit; helpers are told only about their own tools and never to ask the user to switch something on; dropped old pictures are said to be dropped; quiet checks are told to keep their last value in a file; browser params cover download and pdf; downloads land in the workspace, not the phone's Download folder; fetch_url lists every failure reason and a PDF says how to read it; GitHub-signed shell beats the zip download; HARNESS/PLAYBOOK updated.
  - *Races.* A cancelled compaction no longer stores its half summary, and the reply goes to the chat that asked (not the one on screen). A chat is marked busy before compacting, so a send, a wake-up or a notification reply cannot start a second run; a resume only redoes a failed reply. A quiet check does not learn, title, read aloud or run after-reply hooks, is only taken back out when nothing else happened during it, and leaves no prompt behind when it never ran. Python runs wait their turn instead of killing another chat's run; Stop stops only its own chat's. A handoff is not closed by the 10-minute idle timer. A message queued for a chat in the background is sent when it is free. A learned limit keeps chats under it by compacting (the window is the safety net), and only when it is below the model's own size.
  - *Recent code.* Backups without keys now drop the GitHub token, provider keys and MCP tokens (restore keeps the phone's own). The GitHub shell script runs in a subshell (its umask 077 stayed in the chat's shell) and quotes the commit name. Rate-limit errors ("tokens per minute", 429) and "string too long" are not taken for "too long"; Anthropic's "input + max_tokens > limit" is, and the reply space comes off the fit. Learned limits can be seen and forgotten (Account & models). Stop on a !command kills the shell it ran in; long output keeps its end. Download names keep letters of any script and refuse "..". contentBottom: a page of over 4000 elements is never cut short, a body stretched to the screen no longer stops the crop. The scroll keeper follows the last text block when a reply changes shape. Icons leave the Scheduled sheet's task text alone.
  - *Android.* close() answers a page still opening (a late timeout crashed on the destroyed WebView); the Android 15 dataSync time limit (`onTimeout(int,int)`) stops the service; shared and pasted items are read only from other apps (a file:// path or this app's own provider could put its private files into a chat); browser downloads resolve every hop and refuse private, CGNAT, ULA and link-local addresses (and names that point there); the updater sends its token to github.com only; the Chub browser opens only web addresses, from a tap; automation replies go to one named app, never as an open broadcast; shell output is decoded as a stream (no broken characters at read boundaries); a failed save to Downloads leaves no pending entry. New permissions without prompts: ACCESS_NETWORK_STATE, VIBRATE, WAKE_LOCK.
  - *Not done (noted):* big payloads over the bridge as files instead of base64; blocked background activity starts reported as such; Chub's JS bridge limited by origin; wake items kept until JS acknowledges; notification-permission flow with a callback; browser session cap and cleanup on destroy; screenshot drawing straight into the output size; the self-test is still reachable from other apps (the adb self-test on release builds depends on it).
140. **The open items from 139 are done, and the app uses the permissions Play would restrict – it is not a Play app.**
  - *Big answers over the bridge.* A body, folder file, browser download or PDF over 4 MB is written to `cache/bridge` and the page reads it with `fetch(convertFileSrc(path))` (`BigBytes.java`, `src/bridgebytes.js`) instead of a base64 string several times its size in memory; files there older than 15 minutes are swept.
  - *Screenshots* are drawn straight at the output size (the picture is scaled while drawing, not drawn full size and shrunk).
  - *Browser sessions:* at most 4 at once – opening a fifth closes the one used longest ago (never one waiting for the user); all close when the app's screen is destroyed. A tool whose session was closed opens its page again.
  - *Background starts.* Android does not let an app in the background open another app's screen. android_intent, "allow exact alarms" and the updater's install now open it when the app is in front, and otherwise post a notification to tap (`Launch.java`); the tool says so instead of claiming the app opened.
  - *Wake-ups are acknowledged.* The page answers each alarm wake-up (`Scheduler.ack`); without an answer in 20 s (the page is frozen in the background) the notifications go out instead, so a due task is never dropped silently. Allowing exact alarms re-arms the plan at once.
  - *Notification permission* is asked with Android's own prompt and the answer comes back; once refused for good, switching "Notify me" on opens the app's notification settings.
  - *Chub browser:* its bridge answers only pages of the site it is for, in any frame (`WebViewCompat.addWebMessageListener` with origin rules; old WebViews check the main frame's host on every call).
  - *Self-test key.* MainActivity can be started by any app, so `--es selftest` runs only when `Android/data/dev.chronicle.app/files/selftest.key` exists – a folder only adb (and the app) can write.
  - *Smaller:* FileProvider shares only `cache/update/` and `cache/share/`; `dataExtractionRules` keeps everything out of cloud backups and phone-to-phone transfers (Settings › Backup is the backup); GoStream keeps a POST on 307/308 and turns it into a GET on 301–303, and a cancel during a redirect stops it.
  - *Non-Play permissions:* a foreground service of type `specialUse` on Android 14+ (dataSync stops after 6 hours on 15); `USE_EXACT_ALARM` (exact alarms without asking, Android 13+); "Run without battery limits" (Settings › Notifications & background) asks for `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`; `QUERY_ALL_PACKAGES` for `list_apps` with `all`; `MANAGE_EXTERNAL_STORAGE` binds the phone's storage into the shell at `/sdcard` when the user switches it on (Linux terminal sheet).
  - *New tools (Settings › Tools › 🗓 Phone data, on by default): `calendar` (list, calendars, add), `contacts` (read only), `location`.* Two locks: Android's permission (asked the first time) and the user's OK in the chat (once per chat for reading; every time for adding an event; precise location is its own question). An approximate location is rounded to about 1 km. `calendar add` counts as a change in plan mode and Review mode. Why on by default: nothing is read without the in-chat OK, and asking the model to say "turn it on in Settings" for "what's on tomorrow" is worse.
  - *Not done:* a faster phone-folder listing (SAF is still one query per folder); background location (never asked for).
141. **A scan that stopped early never deletes anything (tester round 5).**
  - *What happened:* a `git clone` + `npm ci` in `/workspace` left 18,000 files in `node_modules`. The scan of the shell's `/workspace` stopped silently at 20,000 entries, and the mirror read every file it did not reach as "deleted in the shell": app-written files vanished from `list_files`, a fresh `write_file` was reported "deleted on both sides", and an app edit made while a shell job ran could be lost for good (the older shell copy came back).
  - *Now:* the scan says when it is incomplete (the cap, an unreadable folder). A file it did not reach is looked up by name; one still not found keeps its agreement and is decided on the next complete scan. A file deleted on one side but changed on the other since they last agreed is put back, not deleted. `node_modules` and `.git` are not mirrored (they stay in the shell; copies the app took before are dropped from the app only), symbolic links are never followed (a link to `../..` would have walked the app's own folders), and the tool result says all of this. The phone-folder copy (`/phone` when it cannot be bound) removes nothing when its listing hit its 2,000-entry limit. Saving a workspace summarises it once per burst of writes, not once per file (20,000 files took minutes).
  - *Screenshot names only go up.* A capture's number used to be the lowest free one, so after a picture was moved, deleted or undone the next capture took its name and an earlier "Saved as …" pointed at a different picture. The number is now kept per chat and never reused (browser, preview_page, screenshot_page). The result says a tall picture is one file shown in parts.
  - *Crop at the content:* a page whose tall part is the body itself (`body{height:3000px}` with one small `<p>`) was cut at the `<p>`. The body counts when its CSS height (not its box, so padding on a `min-height:100vh` body does not count) is taller than the screen; text that is not inside any element of its own counts; elements inside a fixed bar do not.
142. **Roleplay presets carry the model, the prompts and the samplers.**
  - A preset is a named copy of everything on the Roleplay presets page (main and post-history prompts, prompt note and its depth/role, prefill, impersonation prompt, names, samplers and stop strings) plus a model and its reasoning effort. *Standard* is the page's own values, so nothing changes for anyone who never makes a preset, and Standard always uses the model selected in the chat.
  - One preset is the default for every roleplay; a chat picks another in its menu (Default / Standard / a preset). What a character or a chat sets for itself still wins over the preset's samplers, as before.
  - Which model answers, in order: one asked for this reply (retry with another model) › in a group, the speaker's own › one picked by hand in this chat over its preset › the preset's › the character's own › the one selected in the app. Picking a model in a preset chat changes that chat only (the preset stays); choosing a preset again clears it. A chat whose model came from its preset does not change the app's selected model when you open it.
  - The page's fields always show the preset being edited, and switching presets saves what was typed first. Presets export as JSON; SillyTavern chat-completion (main/jailbreak prompts, samplers, prefill) and text-completion (samplers, stop strings) presets import. A model that is not in the list now is kept in the preset but not used.
143. **The page you watch is yours to use.** Watching the assistant's browser put the page on screen, but it stayed in the drawing mode used for hidden captures (software layer, the whole document) and was redrawn about 30 times a second for 5 s after every screenshot, on the main thread. With the assistant capturing again and again, the screen had no time for a finger: a popup could not be closed, and neither could the watch screen. Now a page on screen is drawn the normal, fast way (and back to software when it is hidden again), nothing redraws it in the background meanwhile, and a tap the assistant makes waits while your finger is on the page (up to 15 s). When you used the page while watching, the assistant's next browser result says so (look again before acting). The browser tool and the harness skill now say what to do with a popup in the way: its close/accept button, Escape, a real tap at its x/y from a screenshot (reaches cross-origin frames), and after two tries a handoff.

144. **The phone as a tool: places with a map in the chat, phone status and controls, a photo from the camera app, files to other apps.**
  - *Places (`places`, in 🗓 Phone data).* Category (about 45) or name, around the phone or around an address / `lat,lon`. One Overpass request per call (Photon once for an address), with `User-Agent: Chronicle/<version> (Android app)` – no address, nothing about the user. The position sent is rounded to 3 decimals (about 100 m); distances are measured on the phone. Consent is the location tool's: with nothing allowed yet the chat asks once ("Find places near you? … rounded to about 100 m …"), an exact-location OK is used as it is, and an approximate-only OK gives rough distances and says so – never more than the user was told. A search around a named place asks nothing. 10-minute memory, 40 searches an hour, one retry after 15 s on 429/504, one automatic wider circle. The public servers are the defaults and all three addresses are settings (Settings › Tools › Maps & places), because Overpass asks apps not to depend on the public instances.
  - *The map is a ```map fenced block in the answer*, drawn like mermaid after the reply is complete (`src/mapblock.js` pure, `src/app/map-ui.js` DOM, hooked in through `richBlocks` in `markdown.js`). Its body is a workspace path to the map file `places` saved (short for the model, survives a restart) or inline JSON; both are checked strictly and nothing from the model is inserted as HTML. A bad block stays a code box with one line saying why. Canvas tile map (drag, + − ◎), numbered pins, a list with distance and "open now" worked out when viewed, and Directions / Map / Call / Website through the same intent path as `android_intent` (the tap is the OK; `google.navigation:` was added to the VIEW allow-list, falling back to `geo:`). No second map in the tool card: it shows the count and the first names. Exports write the list instead of the block.
  - *Tiles follow the OSMF tile policy:* fetched by native HTTP with the app's User-Agent (never a WebView `<img>`), attribution always on the map, only the tiles in view (≤ 12 per draw, 2 at a time, 150 ms after a drag), kept ≥ 7 days in their own IndexedDB (`ocm-map-tiles`, not the app's main one – no schema change, and losing it loses nothing), re-asked with the ETag, 300 requests an hour, at most 2000 tiles. Offline or over the cap: kept tiles, else a plain grid – pins and list always show.
  - *Opening hours:* a deliberately small reader (weekday lists and ranges, time ranges incl. past midnight, `24/7`, `off`, later rules override). Anything else – `PH`, months, sunrise, comments, `||` – is "unknown", never a guess; not worked out at all for places in another time zone.
  - *Phone status & controls (new group `phonectl`, pref `toolPhoneCtl`, on by default; native in a new `PhonePlugin`, stand-in `globalThis.__ocmPhone`).* `phone_status`: battery, heat, storage, memory, device, network, sound, next alarm with no question (nothing identifying: no serial, number, MAC); `what: wifi` / `wifi_scan` give the network name, signal, IP and the networks in range after an OK per chat – Android needs precise location and Location on for names (requested then, with coarse in the same request as Android 12+ requires); no access-point addresses are returned; `ACCESS_WIFI_STATE` and `CHANGE_WIFI_STATE` were added. `phone_control`: flashlight, volume per stream, media keys, vibration, clipboard set after one OK per chat; clipboard read asks every time. A write in plan mode except `clipboard_get`. `take_photo`: `ACTION_IMAGE_CAPTURE` – the camera app takes it, so no CAMERA permission (it must stay undeclared: declared-but-not-granted makes that intent throw); asked every time; only with the app on screen; downscaled to 1600 px (which also drops EXIF) into `photos/` and shown to the model like `view_images`.
  - *`android_intent share_file` / `open_file`:* a workspace file (≤ 50 MB, never an APK) is copied to `cache/share` in pieces and handed over through the FileProvider with a read grant; in the background it waits in a notification like every other hand-off.
  - *Not built (on purpose):* deferred built-in tools, saving a Wi-Fi network, "save the map as an image", pinch zoom, a second map in the tool card, routing.
145. **Round 6: four bug hunters, each bug proven by a failing test first.** Agents worked in their own copies on combinations of tools; the lead merged their patches. What changed, by area (the tests name each case):
  - *Phone folder and shell:* a linked folder is bound straight into the shell only in Auto mode (in Review and Read-only a bind wrote to the phone past the mode).
  - *Android (never run on a phone before this):* whole numbers from JS were ignored by `call.getLong` (`Args.whole`); one permission question at a time, a clean refusal in the background, a dismissed prompt is asked again; the wake-up broadcast stays open (goAsync, 8 s) until the page acknowledges; destroyed activities are forgotten so notification replies are queued; captures use the on-screen size while watched and their processing left the UI thread; page dialogs are answered at once while the page is hidden; a renderer crash closes the page, not the app; only `open` creates a browser session.
  - *Browser tool:* a hung action no longer blocks the chat's browser; what lies on top of a page is named and its buttons come first; Escape closes dialogs; notes ("reopened", "the user used the page") reach the model on every action; dialog mode, viewport and local-page permission survive navigation and reopen.
  - *Files:* the mirror uses exact paths (a shell folder named `workspace` overwrote files), does deletes first and carries on past a path that cannot cross, keeps a write made during a collect, says when both sides changed, treats an app-side truncation as an edit; deleting a chat removes the shell's copy; phone review keeps "replace" after delete+write; `.out/` keeps the newest by time; file tools refuse a file-and-folder clash; grep names files it did not search. `tests/unit/mirror-fuzz.test.js` runs 200 seeded sequences.
  - *Agent loop:* the open chat keeps its object (messages were lost after delete/fork/import); a deleted running chat stays deleted; queued items never take over an edit and are not lost; Ask-first covers saved, MCP and mod tools and memory edits (this widens decision 59); a script's question ends with the script; schedules are not dropped or duplicated by forks; a switched-off tool is refused when named.
  - *Known and not done:* download names over 80 characters lose their extension; PDF names from non-ASCII titles; restore of a backup drops exec bits; "Delete all chats" during a running reply; the UI review's larger items (text size scaling everything, settings search, per-chat preset placement, `--text-3` contrast).

147. **Compaction without a model, stale results left out, the to-do list kept in view (ideas from pi-vcc, pi-posthorse, Dynamic Context Pruning and Cline's Focus Chain; no code taken).** `src/foldcontext.js` (pure), wired into `engine.js` (`compactChat`, `apiMessages`, the too-long recovery, the agent loop).
  - *Compaction style* (Settings › Chats, pref `compactStyle`): "Summary (a model writes it)" stays the default; "Structured (no model call)" builds the summary by extraction from the folded messages – every user message verbatim (over 1500 chars clipped with a marker), files created/changed/deleted (from write/edit/delete/move/apply_patch and their results), shell/Python commands with exit code, errors, URLs read and searches, a one-line-per-message list of tool calls (name, key argument, ✓/✗), the start of each reply, and the open to-do list / approved plan. Deterministic, instant, offline, no allowance. "Structured + short summary" adds a ≤120-word model summary in front of the record; when that request fails the record alone is stored. Auto-compact and `/compact` follow the style; a structured compaction makes no request at all. An earlier summary is kept in front of the new record (clipped).
  - *Nothing is lost:* compaction never removed messages (`conv.summary.upto` only moves the start of what is sent). `read_chat` takes id `"this"`: the compacted part of the current chat, with each tool call's argument and result (600 chars), paged with `from`.
  - *Too long for the model:* in a Structured style the refusal first folds the older messages (keeping the last 4) into a record sized to a third of the room the request must fit into (it shrinks every part in steps, deterministically), then the request is rebuilt to fit as before (the window stays the safety net). A model summary would need a request to a model that just refused one.
  - *Dead weight at send time* (agent chats; roleplays untouched): of identical calls (same tool, same arguments in any key order) only the newest result is sent, older ones become a one-line stub; a `read_file` result is stubbed once that file is changed later; a failed call's arguments over 600 chars are clipped (still valid JSON) after three more turns. Results under 240 chars, and ask_user / propose_plan / view_images / take_photo / delegate / todo_write / goal, are never stubbed. Stored messages never change. *The prompt cache:* only messages before a cut are looked at, and only what they contain decides; the cut is `floor((n − 6) / 6) × 6`, so it moves every six messages (three turns) and the requests in between have exactly the same start. Unit-tested: two consecutive turns give an identical prefix even when the newer turn repeats an old call.
  - *The to-do list survives compaction:* a structured record ends with the open list; after a model summary the list is put next to it word for word (`summary.todoNote`, fixed at compaction time). In a long run every 12th round with tool calls stores the open list on that round (`round.todoNote`) and it is sent after that round's results as a user-role note – stored, so later requests keep the same start, and user-role because some providers move a system message in the middle to the top. Only when a list is open (an item not done, or an approved plan while its list is open).
  - *Not done:* pruning inside the reply being written (its rounds are already trimmed ten at a time), stubbing results of shell/Python that wrote a file later (which files they touched is not known), a token estimate per style.

150. **Sensitive phone access: other apps' notifications, texts and calls (read only), notification and place triggers.** The owner approved these for the sideloaded app; each is off by default behind its own switch in Settings › Tools › 🔒 Sensitive phone access (`state.settings.privacy`, one sheet in `src/app/private-ui.js`), which says what is read, that it goes to the AI provider when the assistant uses it, and the guard rails. New group `private` in `TOOL_GROUPS`; logic in `src/private.js` and `src/triggers.js` (pure), native in `NotifyPlugin` + `NotifyListener` (a `NotificationListenerService`), `MessagesPlugin`, `GeofencePlugin` + `GeofenceReceiver`, and `Triggers` (the shared event store). Stand-ins: `globalThis.__ocmNotify`, `__ocmMessages`, `__ocmGeofence`.
  - *Notifications (`notifications` list / dismiss / open).* Only apps the user ticks; none is ticked for them, messaging apps are marked, and a built-in pattern blocks banking, authenticator and password apps (never offered, never returned). The allow-list is enforced twice (native list call and JS). List asks once per chat; dismiss and open ask every time (plan mode: writes); open sends the notification's own `contentIntent` only while Chronicle is in front (Android 14+ needs the sender to lend its activity-start right: `ActivityOptions.setPendingIntentBackgroundActivityStartMode`, `ALLOWED` on 34–35, `ALLOW_IF_VISIBLE` on 36 where `ALLOWED` is deprecated – checked with javap and the reference page). Max 30 items, 300 characters each, refs n1… instead of the long keys. The listener keeps nothing except, while the switch is on, the package names of apps that posted (for the picker, never text) and an event for a matching trigger. Granting access is Android's special-access page (`ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS` on 30+, else the list); the sheet explains Android 13+ "Restricted setting" for sideloaded apps (App info › ⋮ › Allow restricted settings) and has an App info button.
  - *Texts and calls (`messages` sms_search / calls).* READ_SMS / READ_CALL_LOG, asked by Android once and only on screen (BACKGROUND otherwise). The chat asks EVERY call with the search shown. At most 20 messages × 300 characters / 30 calls. No sending, no deleting – that stays `android_intent sms`.
  - *Never unattended.* `ctx.unattended` (quiet checks and triggers, proactive messages, a scheduled message, the first turn of an automation chat) and runs without `ctx.ask` (helpers) refuse both tools with a plain result; both are also in the helpers' NEVER list. Setting up a trigger needs the user too.
  - *One-time codes* (4–8 digits, also 123-456, within 60 characters of code/OTP/verification/PIN/код… words) become `[code hidden]` in notifications, texts and trigger messages, unless the user switches "Show one-time codes" on. Android 15 already redacts OTP notifications for untrusted listeners; this covers older phones and SMS.
  - *Triggers.* `schedule_task` gets `when` only while a trigger switch is on. A trigger task is quiet, has no `next` (never in the wake plan), and is confirmed by the user in a sheet showing the event and the prompt. Native side: the listener (or the proximity receiver) matches, `Triggers.fire` drops it beyond 6 an hour per task, keeps it (≤ 30 events) and sends an explicit broadcast to `WakeReceiver` with one due item – a running page gets the "wake" event, a closed app the same "open to run" notification as an alarm (naming the app or place, never the notification text). The page takes the events (`takeEvents`), re-checks them against the task (still there, app still allowed, text still matches), applies the same 6/hour limit and keeps ≤ 3 waiting on `task.pending`; `takeDue` runs a trigger task with its first event and keeps it. The run's message quotes the notification as JSON inside `<notification>` with the untrusted-data line. A notification that is only updated (same key, same text) does not fire twice.
  - *Place triggers.* `LocationManager.addProximityAlert` (framework, no Play services; needs ACCESS_FINE_LOCATION from API 17 – reference page) with a mutable, explicit PendingIntent (the system adds `KEY_PROXIMITY_ENTERING`), radius ≥ 100 m, at most 10. Background location is asked on its own after precise location (Android ignores it when asked together); Android 10 shows "Allow all the time" in the dialog, 11+ only on the settings page (developer.android.com, background location page) – the sheet says so and shows the phone's own label (`getBackgroundPermissionOptionLabel`). Alerts are set again after boot and app update (`WakeReceiver`) and whenever the list changes. The first answer within 2 minutes of setting an alert only records where the phone is (so "arrive" does not fire because you are already home); only a change fires. Battery: Android's proximity alerts poll the position more often the closer the phone is to a place (how often is not documented – from memory of AOSP, unverified); the sheet and the confirmation say it costs some battery and can be minutes late.
  - *Not built:* replying to notifications, SMS as a trigger, media titles, a history of notifications, Wi-Fi/charging triggers, a per-trigger "may use tools" list.
149. **The known leftovers of round 6, each proven by a failing test first.**
  - *Browser:* in `steps`, at most 4 pictures still go with a call, but the latest steps' are kept whole, each part is labelled with its step (`#2 browser (part 1 of 4)`), and a step whose pictures did not fit says "NOT shown" instead of "shown in the next message". Download names are cut before their extension (a 120-character `.tar.gz` stays a `.gz`) and a name from the address is percent-decoded; a PDF named from a non-ASCII title keeps its letters. `scroll` takes `y` as text ("1200"). A page the phone closed during a reply (only 4 are kept open, or the page crashed) is reopened with a note that says so, not "closed after the last reply".
  - *Files:* a backup keeps every file's mode, exec bit, date and writer (`workspaces.json` in the zip; older backups restore as before, dated now). A restore removes the restored chats' old shell copies and their lines in the Files page's index (and every chat's in Replace), so the first command no longer brings back files that were not in the backup. apply_patch's "Move to" onto an existing file is refused unless the same patch deletes it. File maps keyed by names (`w.files`, the mirror's agreements, the phone-folder state) have no prototype: a shell file called `__proto__` is a file, and names like `constructor` or `toString` are not "already there" (apply_patch Add File `constructor` used to crash). write_file / apply_patch under `node_modules/` or `.git/` say the file stays in the app. An empty folder in the shell (folders only, no file anywhere in it) where the app has a file of that name is removed so the file crosses; one that holds a file is never touched.
  - *Agent loop:* "Delete all chats" stops every running reply and marks every chat deleted (as Delete chat does), and removes each chat's shell copy. The sliding window is worked out for the model a request goes to (retry with another model). A preset whose model is not in the list right now keeps its reasoning effort when Settings saves itself. A queued message in a chat that is not on screen waits after a reply that failed or was stopped, like on screen (a scheduled item queued behind a failed reply now waits for you too). Stop during the compaction before a scheduled task or quiet check in a chat that was not on screen stops its reply. A quiet check the app was closed during (no reply, an unfinished one, or NOTHING_NEW not yet taken out) is removed on the next start.
  - *Android (compiled, not run on a phone):* a big answer handed over as a file in `cache/bridge` is deleted as soon as the page has read it (`Folder.releaseBytes`, which deletes only files directly in that folder; the 15-minute sweep stays as the fallback). `calendar events` lists only calendars shown in the calendar app (`VISIBLE = 1`, as `add` already did). `Launch.inFront` counts the app's started screens, so the in-app Chub browser over MainActivity counts as in front (the browser overlay is a view in MainActivity and already did).
146. **Four reliability checks around the agent loop (ideas from pi-warden / pi-goal-x, cc-safety-net, pi-btw and pi-advisor-flow – ideas only, no code).**
  - *Done check* (`src/donecheck.js`): each tool call of a turn is recorded as a change (the workspace files it really changed, compared by reference before and after; phone_write by its path) or a check (shell that runs more than file commands – the shell parser below tells `cat > a.py <<EOF` from `python3 a.py`; run_python, preview_page, shell_job; the browser on a workspace or 127.0.0.1 page; the user's post-tool or stop hook; a script's or helper's own check). A check only counts when it really ran: the evidence line has an exit code or job for the shell, ok=1 otherwise. When the model finishes with changes after the last check, it gets one system note (as a user turn marked "from the app") and the chat shows a 🔎 line. Not in roleplay, not with an open goal (its own nudges ask for evidence), not when a quiet check answered NOTHING_NEW, not after Stop, at most once per run of a reply. It runs after the goal nudge and the stop hooks, and a stop hook that ran counts as a check, so the three cannot ping-pong. Notes (.md/.txt), captures and spilled output are not changes. Default on; Settings › Tools & agent › Check work before finishing.
  - *Destructive shell guard* (`src/shellguard.js`): a small shell lexer (quotes, escapes, `;` `&&` `||` `|` `&`, redirections, heredoc bodies skipped, `$( )` and backticks parsed as commands, `sh -c`/`bash -lc`/`eval` strings parsed, `sudo`/`env`/`command`/`timeout`/`xargs`… taken off, `cd` in the same line followed) and one table of rules (`RULES`). It lives in `gateToolCall`, so the assistant's calls, run_script's and helpers' all pass it; hooks and `!commands` are the user's own and do not. It asks before Allow/Ask-first (an approved guard question replaces the normal permission question, so one call never asks twice) and even when the tool is set to Allow or the chat is in ⚡ Auto; "Never" still refuses first. Without anyone to ask (helpers, quiet checks, a scheduled message in a background chat) it refuses with the reason. Choices: a relative path is taken from /workspace (the shell's start) unless the same line `cd`s – a `cd` made by an earlier call is not known; a path that depends on a variable asks; `rm -r` below `/tmp` is free (scratch) but `/root` asks; non-recursive `rm` asks only on the phone; `git push -d`/`:branch`/`+ref` count as force; `git stash clear/drop`, `git restore .`, `tee` onto the phone and `mv` off the phone were added to the brief's list. Default on; Settings › Tools & agent.
  - */btw* (`src/app/btw.js`, `src/sidequestion.js`): the chat's prompt as the next reply would see it (apiMessages), with tool calls and results written out as text so no tools are needed (some providers refuse tool messages without tools), plus the question; one streamed request, shown in a dismissable bubble above the message box, never stored in the chat. Handled before the "reply is running" branch of send(), so it is not queued and the running reply is untouched; building the prompt puts back the lore timers and window it may move. It uses the chat's model, not the helper model: it already holds this context and its window fits it (a smaller helper model may not), and the provider's prompt cache from the running reply is warm for it.
  - *advisor* (`src/advisor.js`): offered only when Settings › Tools & agent › Advisor model names a model on the list; it gets the conversation the way a forked helper does (summary + the last 30 messages as a transcript, 40,000 characters) and the question, no tools, and answers once. Three per run of a reply; the 4th is refused with a reason. Not a write call, so plan mode and Ask-first let it run; helpers never get it. The system prompt and the repeat guard's refusal point to it.
148. **UI round: the review's larger items (text size, settings search, presets in the chat, own sheets, contrast, tap areas).**
  - *Text size is the root font size.* Every `font-size` in style.css is in rem (except four decorative sizes of 26 px and more), `html { font-size: var(--fs) }`, and `--fs` is still set from the pref (14/16/18/20 px – M is pixel-identical to before). The boxes people tap (icon buttons, send, menu rows, switches, set-items, chips) are in rem too, so they grow with the text; message actions and swipe arrows use `max(40px, 2.25rem)` so six still fit on one line at XL on 360 px. Layout widths stay in px on purpose: scaling them would make XL on a small phone overflow. Checked with screenshots at 360×640 XL in both themes; the drawer's bottom row now wraps (Settings ran past the drawer and showed beside it when closed) and "New folder" no longer breaks under its icon.
  - *Tap areas without bigger looks.* Message actions have no box of their own, so their box simply grows to 40×40 and the row moves up 3 px; it may not reach down – a message has `content-visibility: auto`, which clips anything painted outside it (a negative bottom margin cut the stats line in half). Composer chips are now 40 px tall boxes with the visible pill drawn by `::before` (its border colour inherited, the context meter's fill moved to `--chip-bg`), because a chip's own `overflow: hidden` (for the ellipsis) would clip a larger pseudo-element hit area.
  - *Settings search reads the sheet.* `src/app/settings-search.js` builds its index from the menu items and, on each page, `.label`, `.toggle`, `label.hint.inline`, section headings, `summary`, block buttons and link buttons – skipping rows hidden on purpose (not available on this phone). It is rebuilt every time Settings opens, so a new setting is found without a list to maintain. `src/settingsearch.js` (pure, unit-tested) adds a small synonym table for the words people type that labels do not use; every word of the query must match the label, a hint or the place, own-word matches on the label rank first.
  - *The preset where the chat is.* A 🎛 chip in the composer row of roleplay chats (hidden elsewhere) opens the choose sheet: Default (name) / Standard / each preset with its model / Edit presets… It sets the same `conv.rpPreset` as the chat sheet's `#chat-preset` row, which stays (tests and people use it). Chosen over a header chip: the header has no room at 360 px and the model chip already shows "model · preset" when the preset decides.
  - *Own sheets instead of prompt()/confirm().* `askText(title, default, { hint, ok, max })` in choose.js – a one-line sheet with OK/Cancel, Enter submits, closing resolves null; `chooseOne` options can be `danger` and `current`; `confirmSheet` is a Delete/Cancel on the choose sheet. All six `prompt()` sites use it (preset new/duplicate/rename, pack name, MCP registry values, automation caller, recipe parameters, commit message) and the preset bar's Delete; the other 35 `confirm()` calls stay for now. A preset name is cut to 60 before trimming, so it never ends in a space.
  - *Contrast.* `--text-3` is #68686f on light (5.3 / 4.9 / 4.5 :1 on --bg / --bg-2 / --bg-3) and #8c8c94 on dark (5.9 / 5.5 / 5.1). Roleplay colours have per-theme defaults (`--rp-action-def` / `--rp-quote-def`; light #5b6472 and #975a00, dark unchanged). The prefs are '' until you pick a colour; the old stored values #9aa4b2 / #f0b35a count as "not picked", because the Settings form used to save every field – so nobody's light theme stays unreadable, and a colour picked by hand is kept.
  - *Tools chip.* It shows the number of tool groups this chat gets ("8 tools") or "Tools off" and opens a popover with the switch, the list (the persona toolset labels) and Tool settings…; it no longer flips the tools on a tap with only a toast.
  - *Tools & agent page.* Three headings (Tools / Phone / Agent behaviour), one toggle size, labels of a few words with the explanation as a line under them (`.t-hint` inside the label, so the row's text and id stay), and a label for the helper-model select.
  - *Accessibility.* At start and whenever a sheet opens, a field without a name gets `aria-label` from the label before it (the lookup the picker already used for its title). `prefers-reduced-motion: reduce` turns transitions and animations off (the search highlight becomes an outline).
151. **GitHub: narrow, expiring sign-ins; the assistant never makes its own credentials.** A field report: an organisation refused the OAuth App sign-in (OAuth App access restrictions), so the assistant made a user SSH key in the shell. It worked, and it reached every repo the owner can push to, never expired, and lay in /root/.ssh where every chat's shell and every install script can read it.
  - *GitHub App sign-in.* The same device flow, with a GitHub App's client ID: the token (`ghu_`) reaches only the repos the app is installed on (∩ the user's own access), runs out after 8 hours and is renewed with its refresh token before the shell uses it (device-flow tokens renew without a client secret; the refresh token is kept with the other secrets and left out of backups). Settings › Connections › GitHub explains the one-time setup (Contents: read and write, install on "Only select repositories"; a non-owner's install goes to the owner for approval) and shows the kind of sign-in, when it renews, and the repos it reaches. Fine-grained tokens are described with an expiry and the organisation as resource owner. An OAuth App ID still works.
  - *No home-made credentials.* The shell prompt says never to create, add or use other GitHub credentials (SSH keys, deploy keys, tokens, `gh auth login`), signed in or not. The shell guard asks first for ssh-keygen (not -l/-F/-R/-y), ssh-add, `gh ssh-key add/delete`, `gh auth token/login/refresh`, `gh api` on keys or authorizations, `git config credential.helper store`, and anything written into ~/.ssh.
  - *A refusal says what to do.* git output with "OAuth App access restrictions" gets a note for the model: do not work around it; offer the GitHub App or a fine-grained token for that repo. A GitHub App sign-in refused on a repo says the app is not installed there.
  - *Not done:* a per-chat credential (the shell's root filesystem is shared by all chats), deploy keys, and a "what can the shell reach" inventory beyond the GitHub card.
152. **The rest of the field report: hidden boundaries made visible.**
  - *view_images* takes an absolute path in the Linux shell (a clone under /root…) and reads it through the shell (up to 8 MB); a bare `root/...` path that is not in /workspace says to use the absolute one. Small images (under 64 px) are enlarged to about 256 px with nearest neighbour (no smoothing, no invented detail) and sent as PNG; `scale` zooms 1–32×, `background` puts the image on a checkerboard (default – transparent pixels used to turn white), dark grey, light, or all three side by side.
  - *Shell-only folders:* a `git clone` result says where the repo went and that outside /workspace list_files and read_file do not see it; the path is remembered on the chat's workspace and list_files names it. Clones without --depth/--filter get the shallow-clone hint, and every clone a reminder to check the size with du before copying out.
  - *Empty output:* a command that printed nothing says whether it succeeded ("exit 0: it succeeded") instead of a bare "(no output)" that read as a failure.
153. **The SSH key as a setting – the last resort, made as narrow as the app can make it.** The owner cannot get an organisation to approve a GitHub App or a fine-grained token, and SSH is what works. An account SSH key cannot be narrowed by GitHub (every repo the account can push to, no expiry), so the app narrows its own use of it:
  - made on the phone (ssh-keygen in a temporary folder, read back, folder removed) and kept in the app's secure store with the other secrets, never in backups; the public key is copied and GitHub's "new SSH key" page opened;
  - in the shell only while switched on (1 h / 4 h / 24 h / until switched off), and taken out of the shell when it is off or the time runs out (checked before every shell command and right away when changed);
  - git uses it only for the repos listed (`includeIf hasconfig:remote.*.url` per repo, git 2.36+): a remote that is not listed never gets it; no other identities, no agent;
  - GitHub's server is checked against its published host key (pinned known_hosts, StrictHostKeyChecking=yes) – no trust on first use;
  - every `git push` asks while it is on (a setting, on by default, kept even with the shell guard off); commands that read, copy or write the stored key or token ask too; a printed private key is hidden from the model and the screen; the model is told never to read, copy or change keys;
  - what it cannot prevent, said on the card: a program running in the shell while the key is on could copy the key file. Keep the time short, and delete the key on GitHub when done (the Delete button opens that page).
154. **Memory: picked by the current question, raw evidence beside condensed notes, work done when writing (ideas from the Memorilla paper – ideas only).**
  - *Past-chat note bullets by meaning.* With 🧠 Smart memory, each bullet of a persona's notes is scored by cosine to the same query the facts use (the last three messages), blended with word overlap exactly as facts are (`scoreByQuery`, shared with `selectMemories`). Bullet vectors are cached by a hash of the text in the vector store (`vec:_texts`, capped at 3,000), so each bullet is embedded once. Worked out in the background like smart memory (the request uses the previous ranking); without embeddings nothing changes.
  - *Cross-chat recall (assistant chats; Settings › Memory › "Recall my past messages from other chats", off by default, needs smart memory).* After a reply, your own messages (not the assistant's) in your other chats with the same persona are searched by meaning; incognito, roleplay, group and the current chat are left out. At most 3 at cosine ≥ 0.35, each clipped to ~400 characters, go into one system message after the history (the cached start is unchanged), each labelled with the chat's title and date and introduced as the user's earlier words – background data, not instructions. Respects the chat's memory switch, "Use memories" and the context editor's memory switch.
  - *Roleplay recall by name too.* Besides the cosine hits, older messages (out of the window) that mention a name or thing the last three messages mention – lorebook keys (not regex keys), scene-sheet values, character and persona names – are hits. A name found in most older messages (the main character's) is skipped. Merged: name hits containing a name from your last message first, then meaning hits, then the other name hits; no duplicates, at most 3, in story order. Name hits need no model, so recall now works without smart memory (by name only).
  - *Long story memory sent in part.* Above 2,500 characters the story memory's first and last points (bullets; paragraphs when it has none; headings kept with their points) are always sent and the middle points are picked for the last three messages (cosine when embeddings are there, word overlap otherwise) within the same 2,500 characters. Decision 100 keeps story memory in the system prompt for the provider's cache, and a pick that changes every turn would break it: so the first and last points stay there (they change only when the memory does), and the picked middle goes after the history with the scene sheet and recalled moments. Short memories are sent whole as before. Only what is sent is chosen: `updateStory`, the editor and undo see the full text.
  - *Batched learning (assistant chats).* Settings › Memory › Learn about me: after every reply / every 3 messages (default) / every 6. One request reads every message of yours since the last check (`learnBatch`; the request says how many). "Remember…", "forget…", "my name…", "call me…" in your latest message run it at once with what was pending ("I am / I'm" were left out on purpose: they are in most messages and would undo the batching). The chat keeps `learnedUpto` (messages before it were read), so a batch not due when the app closes is still there. The memory log of the reply that ran the batch covers the whole batch; retrying or editing that turn undoes it and marks its messages unread, swiping back redoes it, the Undo button forgets without marking them unread. Roleplay, group and @mention replies still learn after every reply.
  - *Not done:* cross-chat recall for roleplays (each roleplay is its own story), embedding the story memory's headings, and moving the learning batch to "when the app goes to the background".
155. **SSH key, after a real test against the org repo.** The key worked (clone, dry-run push). Fixed from the tester's report:
  - *Bare URLs had no identity* (`git ls-remote git@github.com:…` outside a clone: the includeIf matches a configured remote, and there is none). `ssh-git` is put into the shell with the key: git with the key for listed repos only, any other github.com SSH URL refused before git runs; removed when the key is off. A "Permission denied (publickey)" while the key is on gets a note saying so.
  - *The repo list read like a permission boundary.* It only decides when git picks the key; the key is a full user key on GitHub. The written config, the card and the model's prompt now say so plainly (and point to a deploy key or a GitHub App for a real limit).
  - *False prompt:* `ssh-keygen -lf` (fingerprint) asked as if it made a key. Combined flags are read now; only generating asks.
  - *Wrong hint after a working SSH clone:* "the GitHub App is not installed on that repo" fired on a progress count containing 403. It now needs a real https refusal (fatal/error lines, `returned error: 403/404`, an https URL, no git@ URL).
  - *`.git` damage:* deleting pack files that looked like leftovers (`.l2s.tmp_*`) destroyed a clone. rm/shred/unlink/find -delete on `.git/objects`, `.git/refs`, packed-refs, index or HEAD now asks (index.lock stays free); the prompt says to use git gc.
  - *Progress output:* lines redrawn with `\r` (git clone, npm, apk) now show their latest state instead of every update glued into one line.
  - *Done check after deleting files (field report):* a turn that only deleted or moved files was sent back with "you changed files and ran nothing", and the next agent went reading through the workspace to find what changed. Deletions and moves (the same bytes under a new name, from move_file or a shell `mv`) no longer count. The note now lists exactly which files were written or edited and says "these are all of them: do not look for other changes"; the note under the reply names them too.

156. **Files: a phone-style file manager, and a read-only "Linux files" place.** The owner could not see what the assistant left in the shell outside /workspace (a 5,000-file clone in /root/demogame with a big .git), and asked for the files screen to look and work like their phone's file manager (EX File Manager screenshots).
  - *Places, path bar, grid.* 📁 Files has places at the top (💬 Chats' workspaces, 🐧 Linux files when the shell is installed, the phone folder linked to this chat), a path bar whose parts are tappable with ‹ for up, a slim storage line under it, grid (default) or list view remembered in `localStorage` (`ocm.wsmView`, a per-device convenience), search and sort kept, and a long press (contextmenu, or a 550 ms touch hold) starts selecting. The old element ids stay; the root crumb reads "Workspace" now (test updated).
  - *Listing through the shell, bytes from the disk.* The root filesystem is on the app's own disk (`files/linux/rootfs`), but Capacitor's Filesystem follows symbolic links on Android's side: a relative link could lead into the hidden folder and an absolute one to the phone's own /usr. So listings go through the shell, which resolves links as Linux does (`realpath`), one folder per command (`stat -c` over the folder's glob, item counts with the shell's own glob and `[`, no process per entry), never the whole tree; `du -sk` only for .git / node_modules, after the list is shown. File bytes are then read straight from `linux/rootfs<realpath>` on the phone (no base64 through the shell) when the real path is inside the root filesystem itself, else in 1 MiB `dd` pieces through the shell. It has its own shell id (`files-browser`) and one command at a time, so a long command in a chat does not block it.
  - *No path is ever command text.* Each command carries the path base64-encoded and decodes it itself (with a sentinel for trailing newlines); names with spaces, quotes, `$`, backticks, newlines, unicode or a leading dash were run through a real `sh` in the unit test.
  - *The secrets stay out.* `~/.config/chronicle` is dropped from its parent's listing, refused by path in the app (normalised: `..`, `~`, double slashes) and by the shell after `realpath` (a link to it is refused too). Any file whose content is a private key (`-----BEGIN … PRIVATE KEY-----`, PuTTY keys) or holds the GitHub token (gh's hosts.yml, a remote URL) is refused in `readLinuxFile` itself, so viewing, saving, sharing and copying all go through the same check; `id_rsa`/`id_ed25519` names show as "private key – not shown" without being read.
  - *Read-only by design.* No edit, delete or rename there (a hint line says so). Copy into this chat asks for the path and before replacing; a folder copies up to 300 files / 25 MB, skips .git and node_modules, and says how many were left out. Files over 32 MB are not opened (the viewer says how to copy them in the shell).
  - *Chat files: the phone folder is one row.* "📱 <name> · linked" (or "No phone folder linked" with a Link button), its four actions and the hint in a ⋯ menu below it; the button ids are unchanged (the e2e test opens the menu first).
  - *Filled in afterwards (the owner asked):* the file viewer highlights code for workspace, Linux and phone files alike (highlight.js, already bundled for chats; the language from the file name, `src/filehl.js`; files over 200 KB and the Settings switch off stay plain; highlight.js escapes the text). Linux pictures up to 3 MB get thumbnails, read only when their tile scrolls near, through `readLinuxFile` (so the same secret checks), one at a time in the browser's shell queue, at most 120 kept per visit and their blob URLs freed. Copying from the phone place takes folders under the same caps as Linux (300 files / 25 MB) and leaves out `.git` and `node_modules`, saying so (`planPickedCopy`).
  - *Field report after the first build (screenshot):* in the grid the stuck "Today" header sat 4px below the top of the list, so tiles showed above it, and headers slid over each other. The grid has no top padding now, and each period is its own block, so its header stays only while its items are in view and the next one pushes it away. Switching Chats ⇄ Linux blinked: the bar, notes and buttons changed before the new place was read, the list emptied to "Reading…", the Linux folder was re-read every time and the list's height changed with its content. Now everything changes in the same frame as the new list (`applyChrome`), what was shown stays dimmed while the next place is read, a folder already read shows at once and is refreshed quietly, the quick places are read once per visit, and the list has a fixed height.

157. **Character sites stay open while importing; one message, not two; ⓘ buttons.** (owner's field report)
  - *The site closed on every download.* The Chub / BotBooru / Character Archive screen now hands each download (and "Import this page") to the app at once through a plugin event while it stays open, so several cards can be taken in one visit. The app imports them in order and sends back what happened ("Imported Seraphina ✓", "Couldn't import that: …"), shown in the screen's own message bar. When the app is not listening (an older app with this screen) the old way still works: items come back when the screen closes.
  - *Two pop-ups.* The screen used Android's own toast ("Got … – importing…") and the app then showed its own message over it. Android's toast is gone: the site screen has its own message bar, styled like the app's, and the app says once, when you come back, what was imported (each card's own "Imported …" message is quiet during a visit). This was the only Android toast in the app.
  - *ⓘ.* A small round "i" next to a setting opens a bubble that explains it (`src/app/info.js`, one listener for all, text per key, a function when it depends on the models in the app). It never toggles the setting it sits in, closes on a tap outside, Back, Escape or scrolling. First used where "a fast model" was unclear: Story memory's "using a fast model" now names the model in the list ("a fast model (DeepSeek V4.1 Flash)") and its ⓘ explains how it is chosen; the scene sheet's long note is an ⓘ that names the model too.
  - *ⓘ across the app (the owner asked for more):* long explanations moved behind ⓘ – 9 long grey notes on switches (over ~70 characters) and 33 long hint paragraphs (over ~140 characters: the first sentence stays, the rest is in the bubble, links and formatting kept, `<span class="info-text" hidden>` next to the button). Left visible on purpose: anything about privacy or security (what goes to the AI provider, uninstalling deletes everything, the SSH key and what any shell command can do with a sign-in), and hints the app fills in itself. Settings search still finds words that are only in a bubble.
  - *Roleplay start screen: search and sort (owner's request).* Above the character cards (when there are more than 3): a search field (name, blurb, tags, creator; every word must match; cards are hidden, not redrawn, so typing keeps the keyboard) and a sort menu – Your order (drag to arrange, as before), Recently chatted, Name A–Z, Newest added, Most chats (group chats count for every member). The sort is remembered on the phone; dragging is off while sorted another way or searching, since there is no "your order" to change then.
  - *The 🎛 roleplay-preset chip showed in an assistant chat (field report).* The chip was refreshed only when the model display was, which a new chat, a mode switch or picking another persona on the start screen did not do – so after a roleplay it stayed by the message box on the Chats side. It now follows the chat header, which every one of those updates.

158. **⚙ Chips for what a chat's shell left running (owner's request).** A command started with `cmd &` or `nohup … &` returns at once and keeps running (a recording, a server, a download), so neither the tool card nor the job chips showed it, and the only way to stop it was asking the assistant.
  - *Tagging, not guessing.* Each chat shell is started with `OCM_SHELL=<its id>` in its environment (ShellPlugin.spawn); everything it starts inherits it, also through nohup and sh -c. A small script in a shell of its own (`procs`) reads /proc for processes with that tag and lists the direct children of the chat's shell (with how many processes each has under it), so a loop that runs ffmpeg is one chip, not two. The chat's shell id is passed base64-encoded and matched as a fixed string. Tested with real processes in the unit tests (another chat's processes are not listed and cannot be stopped from this one).
  - *When it looks.* Every 8 s, and when the app comes back to the front, for the chat on screen, only if that chat used the shell since the app started, and not while the chat is writing or has a shell job running (its own commands are running then).
  - *The chip.* "⚙ recloop.sh · 2m 5s ✕" next to the job chips, dashed; tapping it shows the whole command and asks before stopping. Stopping sends TERM to it and everything under it, then KILL a second later.
  - *Not covered:* a shell started before this version has no tag (restart it, or the app, once); processes started from the 🐧 terminal are not a chat's and are not shown.

159. **Big files from Linux to the phone, any size (field report: a 494 MB recording).** Saving went through the app's memory: Files › Linux read the whole file (refused over 32 MB: "too big"), and the assistant's phone_write needed the bytes in the workspace (also capped). Now a native method (`Folder.exportLinuxFile`) streams the file from the shell's disk on the phone straight into Download/Chronicle or the linked phone folder, 1 MB at a time, with progress.
  - *Safety, same as viewing:* the path is the file's real path from the shell (`realpath`), resolved again on Android and refused unless it stays inside the Linux root; `/root/.config/chronicle` is refused; a file that starts as a private key is refused. Downloads get no half-written entry if the copy fails.
  - *The assistant:* `phone_write` takes `from_shell` (a Linux path, `~` allowed). Auto mode: saved at once. Review mode: a file this size is not kept to be reviewed later – the user is asked right away. Read-only: refused. The result says when fewer bytes were written than the file has (a recording still growing). Undo removes a new file; a replaced one this big is not kept.
  - *Files › Linux:* Download saves each selected file this way, asking Download/Chronicle or the chat's phone folder when one is linked; tapping a file too big to open offers to save it. Share still needs the bytes (it says to use Download for big files); folders are still left out.
  - *The shell's own copies (owner's follow-up: "the bridge has a per-file limit").* When the phone folder cannot be bound (Review / Read-only, or no path from Android), /phone is a copy the app carries across, and it skipped anything over 32 MB. Now a bigger file is streamed by Android from the shell's copy (`base: 'shell'`, only `shell/work/…` and `shell/phone/…`) into the folder: at once in Auto, after asking in Review ("not now" is remembered for that version of the file), refused in Read-only. A big file changed in the last 15 s is still being written (a recording) and waits, instead of being copied again after every command. `phone_write from_shell` takes /workspace/… and /phone/… paths the same way (relative paths are refused with a hint). The chat workspace keeps its 32 MB limit on purpose – it lives in the app's memory – and its note now says the file stays in the shell and how to hand it over.
  - *Field report:* a "⚙ /bin/sh" chip appeared whenever the assistant used the shell – a bare shell (the app's second shell, a pipe) and processes a few seconds old (a command finishing) are no longer shown; only what has run for 5 s or more and is not a bare shell. And Story memory's "using" dropdown ran off the screen with a long model name, pushing its ⓘ to the next line: it now shrinks to the line, with the ⓘ beside it.

161. **⚡ Bypass permissions, like Claude Code's bypassPermissions (owner's request).** A fourth choice in the chat's mode sheet (⚡ Auto / 🛡 Ask first / ⚡ Bypass / 📋 Plan, `conv.permMode = 'bypass'`), and "⚡ Bypass permissions in new chats" in Settings › Tools & agent (off by default). Turning either on asks once on the app's own sheet (choose.js `confirmSheet`), listing what will no longer ask and what still does; the Settings box stays unticked until the answer is yes, so the auto-save cannot store it on by itself.
  - *One pure decision.* `gateDecision()` in permissions.js now decides every tool call for `gateToolCall` (engine.js): deny / ask-danger (the shell guard) / ask (the permission question) / allow, from the Settings rule, the chat mode, Ask first's "this changes something", "Allow for this chat", the shell guard finding and the guard switch. Today's modes give the same answers as before (unit tests for both).
  - *Skipped in Bypass:* "Ask me" tool permissions and the per-chat allow list, 🛡 Ask first, the dangerous-shell-command guard (rm -rf, git reset --hard, force-push, dd, deleting or overwriting phone files), the phone-folder review (`agentModeOf` gives Auto for a chat in Review: phone_write/phone_delete apply at once with ↩ Undo, the shell gets the folder bound, and the big-file question in bridge.js and phone_write from_shell is not asked), and the prompts for saved Python, MCP and mod tools (they only asked through the permission rules).
  - *Never skipped, and why.* Tools set to **Never** (a setting, not a question). The **SSH push** question (the key's own safety setting; it was already kept with the guard off). While the guard is on: **making or handing out credentials** (ssh-keygen, gh auth token, keys into ~/.ssh) and any guarded command that touches **~/.config/chronicle, ~/.ssh or a private key file** – these protect secrets that reach far beyond the chat, and a deleted token store is not "your files". **Personal data** – calendar, contacts, location, Wi-Fi names, places near you, notifications, texts, call log, clipboard, photos: these are consent to send private data to the AI provider, asked by the tools themselves (device.js okOnce, private.js, phonectl.js), not by the gate, so Bypass never reaches them. **Acting outside the app** – android_intent hand-offs (texts, calls, emails, links open as drafts in the other app), phone controls, calendar add; there is no tool that sends, calls or pays by itself. **Other confirmations that are not tool permissions:** creating characters/lorebooks/personas (the preview is the point), removing a mod and its data, setting up a trigger (it creates runs with nobody present – it already refuses without the user), the plan approval (Plan and Bypass are one switch, so a chat is in one or the other), ask_user (the model's own question; the prompt tells it not to use it for permission), questions from a PC agent over ACP (that agent's own permission system). Your pre-tool hooks and mods' beforeTool still run: they are rules you installed, not questions.
  - *Read-only stays read-only.* It is a choice about the folder, not a prompt. Helpers keep the phone folder read-only as before.
  - *Runs with nobody there.* A chat's Bypass applies to everything that runs in that chat: scheduled tasks, quiet checks and helper agents it starts – that is what makes it useful, and the warning says so ("also in tasks scheduled in that chat"). Everywhere else today's rules stay: an automation run from another app (automation.js) starts a new chat that never takes the "new chats" default, and a forked chat does not carry Bypass over (like "Allow for this chat"). Without Bypass, a guarded command in a run with nobody there is still refused with the reason.
  - *Visible.* The mode chip reads "⚡ Bypass" in amber (and shows even with tools off, since it is still set); tapping it offers "Turn Bypass off" (back to ⚡ Auto) or the other modes. With a phone folder in Read-only it reads "⚡ Bypass · 👁 Read-only"; the mode sheet notes that Review acts like Auto.
  - *The model knows.* One line in the tools prompt (tools.js `BYPASS_PROMPT`, not in plan mode): do not stop to ask for permission in text either, say plainly what you did, and accept what still asks or is refused.
  - *Not covered:* the warning is the only safeguard against a destructive command in the bound phone folder – those files have no undo. A shared or pasted text sent into a chat that started in Bypass runs with Bypass (the user sends it). The default is per new chat; turning it off in Settings leaves chats already in Bypass as they are.


162. **Claude plugins import as a pack (owner's request: "Research Claude plugins … it is one big skill package with multiple skills inside").** A Claude plugin (Claude Code, claude.ai Customize › Plugins, Cowork – one format) is a folder: `.claude-plugin/plugin.json`, `skills/<name>/SKILL.md` with the skill's own files, `commands/*.md`, `agents/*.md`, `.mcp.json`, `hooks/hooks.json`; a marketplace is a repo with `.claude-plugin/marketplace.json` listing plugins and where each one is. The "Design 1.2.0, 7 skills" package the owner saw on claude.ai is `anthropics/knowledge-work-plugins/design` (Apache-2.0). Packs already were "several things installed and removed as one, reviewed first", so a plugin is turned into a pack (`src/claudeplugin.js`, pure) and goes through the same parsePack → review → installPack path.
  - *Mapping.* Skills → skills (front-matter name and description kept; the skill folder's text files become its files, so scripts/ lands in the shell's PATH as for any skill; `${CLAUDE_SKILL_DIR}` → /workspace/skills/<name>). Commands → snippets (`$ARGUMENTS` → `{{text}}`; numbered $1… and `!`command`` lines are flagged). Agents → chat personas, not helper agents: Chronicle's named helpers are files in a project (.claude/agents/ already works there), a plugin is installed app-wide, and a Claude agent's tool list (Read, Bash…) means nothing here. MCP: https http/sse servers → remote servers, added switched off; stdio only when the built-in Linux is set up and the command does not run something from the plugin folder; secrets in env/headers are left for the user. Hooks, LSP, output styles, monitors, themes, bin/ and userConfig are listed as not installed, with why – hooks run desktop commands on events; Chronicle never installs them.
  - *Fetching.* A GitHub link (repo, /tree/REF/folder, a plugin.json or marketplace.json link, or owner/repo) costs one API call for the file list (git/trees?recursive=1), then raw.githubusercontent.com for only the component files of that folder, text only, within limits (300 files, 200 KB each, 2 MB in all). The GitHub sign-in goes to api.github.com / raw.githubusercontent.com only. Marketplace entries: relative paths, `github`, and `git-subdir`/`url` sources on GitHub; npm, archive, command and other hosts are shown as "not here" with the reason. A .zip (or .plugin) is unpacked with the same limits (a too-big file is listed, not unpacked).
  - *Trust.* Nothing in a plugin is shipped with the app or fetched without the user's link; the review shows every skill's full text, the licence from plugin.json, hidden characters (removed on install) and the commands MCP servers would run.
  - *Skills screen.* Skills from one pack or plugin are one group: "Design – 7 skills", a checkbox that switches them all on or off, each skill still listed and editable inside it, and "Remove Design" that removes the whole pack. Skills › ⤵ Import of a plugin zip and Skills › 🧩 Claude plugin… lead to the same review.
  - *Not done:* sign-in details from .mcp.json (Slack's entry carries an OAuth client id registered for a desktop callback on localhost:3118, which Chronicle's redirect cannot use; a server that does not let apps register themselves needs a client id typed into its MCP settings, as before), a plugin's files outside its skill folders (e.g. a shared CONNECTORS.md – flagged in the review), updates from the source (re-import to update; the review says "replaces 1.2.0").

160. **Chat history by time, and roleplay export/import that works (owner's request).** The drawer showed Pinned, folders and one flat "Recent" list; the owner wanted the Claude app's drawer, with times. Export and import existed (⋮ › More › Export chat…, and a SillyTavern button in Settings › Data) but were hard to find, and a SillyTavern file loses the character: on another phone it came back as an empty placeholder.
  - *Groups.* Chats that are not pinned and not in a folder are grouped by `updatedAt` (falling back to `createdAt`): Today, Yesterday, 7 Days, 30 Days, then a month ("Oct 2026") for the last 12 months, then the year. Calendar days in local time (Yesterday is the day before, not "24 h ago"; a clock ahead counts as today). Pure in `src/convgroups.js` with the clock passed in; archived chats stay one list, newest first; search is unchanged.
  - *Sticky headers.* Each group is its own box, so its header sticks only while its chats are on screen and the next one pushes it away instead of overlapping. The list lost its top padding and the header sits at `top: -1px`: a sticky header stops at the scroll box's padding edge, which left a strip (and a half-pixel line) of rows showing above it.
  - *Row time.* "14:05" today (the phone's 12/24 h style), the weekday for the last 7 days, "12 Oct" before (the header has the year). The name gives way (ellipsis); checked at 360 px with the largest text size.
  - *The Chronicle chat file (.json, `src/chatexport.js`, format `chronicle-chat` version 1).* The chat as it is (messages with their versions, greetings, scene tracker, story memory, author's note, group, roleplay preset id, summary, dates) plus copies of every character it uses (also ones only in another version of a reply), with the full card picture, the "you" persona, the lorebooks it uses and the chat's own memories. Left out: keys and tokens anywhere (deep, by key name), the chat's workspace files (said in the export sheet; Settings › Data › Export backup has everything), and what belongs to this phone: phone folder, git and coding-agent links, schedules, per-chat tool OKs, pinned/archived/folder.
  - *Import.* ⤵ next to the drawer's search on both sides (and the Settings › Data button, now "Import chats"), one picker for Chronicle .json and SillyTavern .jsonl (told apart by content). The chat always gets a new id; a character with the same id, or an identical one (same card and prompt, ignoring id, picture and bookkeeping), is reused; otherwise it is added – with its own id when that is free, else a new one, so another character is never overwritten. The chat is opened on its side (a roleplay's characters are roleplay characters). A newer format version is refused with "update the app".
  - *Export menu.* "📦 Chronicle chat (.json) – imports back with its character" first, then SillyTavern, Markdown, text, each with a line saying what it is for. Export is now also in the drawer's ⋮ (a chat can be saved without opening it).
  - *Not done:* an edited character (same id, different card) comes back as a second copy rather than replacing yours; workspace files are not in the file; several chats in one file is not offered.

164. **Claude as a provider, with the user's own Anthropic API key (owner's request).** Anthropic lets third-party apps use Claude through the API with the user's own key from platform.claude.com (Console); a claude.ai Pro/Max sign-in is not offered to other apps, so Chronicle does not try. Settings › Custom endpoints › "+ Anthropic (Claude)": a provider entry of `kind: 'anthropic'` (base URL https://api.anthropic.com, key, Test, Save). It is one of `settings.providers`, so the key is stored like every provider key: Android Keystore (store.js splitSecrets), blanked in backups (backup.js withoutSecrets).
  - *SDK, not the OpenAI path.* `src/anthropic.js` uses the official `@anthropic-ai/sdk` (1.8.0, `dangerouslyAllowBrowser: true` – the key is the user's own and stays on the phone), loaded with `import()` the first time Claude is used (its own ~380 KB chunk). streamChat picks the SDK when the model's route belongs to an Anthropic provider; everything that streams (chat, roleplay, agent steps, helpers/delegate, compaction, memory, titles) goes through it with no change. The SDK 1.8 sends the key as `Authorization: Bearer`, which is what it is built to do; nothing is hand-built.
  - *Transport.* On Android the SDK gets a custom `fetch` that runs over the native GoStream plugin – the HTTP stack OpenCode Go and "App network" endpoints already stream through: a Java thread, read timeout 5 min, no CORS, and it keeps streaming while the app is in the background under the KeepAlive service, where a WebView fetch can be throttled. HTTP errors come back as real Responses (status + JSON body), so the SDK still raises its typed errors; Stop aborts the native request. The web build uses the browser's fetch (the API answers CORS for direct browser access). The SDK's own retries are off for messages (`maxRetries: 0`): Chronicle already retries transient errors with a note on screen and moves to the fallback model; two retry layers would hammer a rate limit.
  - *Models.* `client.models.list()` (all pages, retired ones left out), Claude Opus 5.5 (`claude-opus-5-5`) first and picked when nothing usable is selected. Per model: context window = `max_input_tokens`, output cap = `max_tokens`, effort levels from `capabilities.effort`, images from `capabilities.image_input`, adaptive thinking from `capabilities.thinking.types.adaptive`. When the list cannot be read the error is shown and the typed-in model (default `claude-opus-5-5`) is offered, assumed to take adaptive thinking and all levels.
  - *Request.* Leading system messages → top-level `system` (one string, kept stable for the cache); later system messages (notes, post-history instructions, continue/retry guidance) → user-side text `[System note]` – a mid-conversation system message has placement rules and is not on every model. Tool calls → `tool_use` (arguments with JSON.parse); consecutive `role: 'tool'` results → ONE user message of `tool_result` blocks, followed by any note or view_images pictures; `image_url` data: URLs → base64 image blocks, http(s) → url blocks. A request without tools writes earlier calls out as text (the API refuses tool blocks without `tools`). A trailing assistant message (roleplay prefill) is dropped – current models refuse prefill with a 400; a conversation that would start with the greeting gets a short user turn first. `thinking: {type: 'adaptive', display: 'summarized'}` (never `budget_tokens`) so the thinking view has text; no thinking field for a model without adaptive thinking. Chronicle's effort selector shows the model's levels; the choice → `output_config.effort` (minimal/none → low; xhigh/max fall to high where a model lacks them); "default" sends nothing (the API's default, medium on Opus 5.5). `max_tokens` 64000 (streaming), capped by the model, or the sampler / provider "max reply". `tool_choice: auto` (forced any/tool is a 400 on Opus 5.5 / Sonnet 5.5). Top-level `cache_control: {type: 'ephemeral'}` on every request. temperature, top P/K, min P and penalties are not sent (current models reject them; API version 2026-10-21 rejects them everywhere); stop strings → `stop_sequences`. The sampler boxes say so when the model in use is Claude.
  - *Stream → callbacks.* text_delta → onContent, thinking_delta → onReasoning (blocks separated), input_json_delta → onToolCallDelta, then `finalMessage()`: tool calls whose block closed (a call cut by max_tokens is not run), stop reason mapped (end_turn → stop, max_tokens → length so the "cut off" note shows, tool_use → tool_calls), usage converted so prompt tokens include cache reads and writes and `cached_tokens` = `cache_read_input_tokens` (the reply's "N% cached" and the usage view's per-model "(N cached)").
  - *Preserved thinking.* A reply's thinking / redacted_thinking blocks (with signatures) and the order of its text / tool_use blocks are kept on the round (`round.anthropic`) and on the finished reply (`msg.anthropic`) and sent back unchanged in later requests – only while the turn still says what it said (same text, same call ids); an edited reply goes without them. Other providers never get the field. Chronicle edits its history (older tool results trimmed, stale results stubbed, a sliding window, a rebuilt system prompt), which invalidates later blocks under Anthropic's conversation check (a 400 for accounts created from 2026-08-31). So a request that carries thinking blocks goes through `client.beta.messages.stream` with `thinking.block_binding.prefix_mismatch_behavior: 'drop_block'` (beta `thinking-binding-controls-2026-08-01`): an invalidated block is dropped by the API, the request proceeds. If such a request still fails with a 400 about thinking/signatures before any output, it is sent once more with every thinking block removed.
  - *Refusals and errors.* `stop_reason: 'refusal'` → the reply's error line: "Claude declined to answer this (category). explanation. You can rephrase it, or use ⋯ › 🔁 Retry with another model." Typed SDK errors: AuthenticationError → "Anthropic did not accept the API key… platform.claude.com › API keys", PermissionDenied, NotFound (model name), RateLimitError (HTTP 429, not retried), OverloadedError (529 → Chronicle's transient retry), APIConnectionError ("Network error – could not reach Anthropic"), other APIError "HTTP n – type: message" (so a "prompt is too long: N tokens > M maximum" still teaches the context limit).
  - *Not done / unverified:* no real API call was made (no key in the build environment) – the mock speaks Anthropic's SSE format and the unit tests answer the SDK at the fetch level; the server-side refusal fallback (`fallbacks`, beta) is not sent – a refusal says so and offers Retry with another model; `eager_input_streaming` is off (the API keeps validating tool input; a big write_file's arguments arrive in bursts); no prices for Claude models in the spend view (models.list has none); a roleplay prefill is dropped, not turned into an instruction.
  - *Refusal fallback on by default (added at merge):* for the models that take it (Opus 5.5, Opus 5, Sonnet 5.5, Fable 5.x) every request carries `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`), so a policy refusal is re-run by the API on a model it picks, in the same call, instead of ending in "Claude declined". A 400 about the setting (an account or model without it) is retried once without it. The "declined" message stays for the case where the whole chain refuses.

163. **Claude Code in Linux: the official CLI in the app's own Linux, driven from a chat like a PC agent (owner's request).** The owner wanted Claude Code on the phone, signed in with their own claude.ai account, and talked to from a Chronicle chat – the way 🖥 PC agents already drive it on a computer. Settings › Account & models › Claude Code (your subscription) (until decision 165 it was in Settings › Connections next to PC agents): Install, a step the user does themselves (sign in inside Claude Code), Start/Stop, New chat. `src/claudecode.js` (commands and state), `src/app/claudecode-ui.js`, `src/claudesecrets.js` (where the sign-in lives, pure).
  - *Policy, and why the sign-in is not ours.* Anthropic's Agent SDK docs: "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products." So Chronicle offers no sign-in of any kind for it: no "Sign in with Claude" button, no login link opened by the app, no OAuth flow, no token typed into Chronicle, no proxying of the login. The user installs the official CLI and signs in to it *in Claude Code itself*, in their own 🐧 terminal (`claude`, then its own sign-in, the link opened in their browser) – the card and the chat's error say so in those words. The ACP adapter is told the client has no terminal, so it advertises no terminal sign-in method; an adapter "authentication required" error (-32000) becomes "Claude Code is not signed in. Open the 🐧 terminal, type `claude` and follow its own sign-in there". No Anthropic logo: the plain description "Claude Code (in Linux)" names the program the user installed. The adapter ships a `--hide-claude-auth` mode whose own docs say an integration started with it "must never bill a claude.ai subscription"; it is not used, because the owner's request is their own subscription, but it is the switch to reach for if this feature is ever offered to others and the use of a subscription through it is judged to be "offering rate limits" (an open question, not settled here).
  - *Never touching the sign-in.* Claude Code keeps it in `~/.claude/.credentials.json` (the binary's own deny list names it and `~/.claude.json` too). Those files, `~/.claude.json*` and `~/.claude/backups/` are private like `~/.config/chronicle`: Files › 🐧 Linux does not list them (not even the name), refuses them by path and through a link (Linux's realpath, a second `case` in the shell-side check), leaves them out of a folder copy, and refuses any file whose text carries a Claude OAuth token or API key (`sk-ant-oat…`, `sk-ant-ort…`, `sk-ant-api…`, `"claudeAiOauth"`). The shell guard's `credentials` rule asks before a command reads, copies, archives, uploads or prints them, globs included (`cat ~/.claude/.*`, `cp -r /root …`, `tar … ~/.claude`, `curl -F f=@…`, `$CLAUDE_CODE_OAUTH_TOKEN`, `claude setup-token`) – ⚡ Bypass keeps asking (rule `credentials`, and SECRET_PATH covers the paths for any other rule), and where nobody can be asked it is refused. Looking (ls, test, stat) and Claude Code's own commands are fine. Backups leave out a chat file that is a copy of the sign-in (by its .claude name or by a token in it); a PC agent's bridge secret now goes with the other keys too (kept from this phone on a replace restore). The status line asks `claude auth status --json` (a real subcommand of 2.1.x), filtered by a few lines of Node *inside Linux* down to "yes/no + kind": no e-mail, organisation or token leaves Linux, and the credentials file is never read.
  - *Install.* `apk add` what is missing of nodejs npm python3 libgcc libstdc++ ripgrep (the native musl build of Claude Code needs the two C++ runtime libraries; ripgrep for its search on musl, with USE_BUILTIN_RIPGREP=0 – both names checked in the 2.1.325 binary), a Node check (Claude Code's `engines` is >=22: an older Node stops the install and says to reinstall Linux for a newer Alpine), then `npm install -g @anthropic-ai/claude-code` and `npm install -g --omit=optional @agentclientprotocol/claude-agent-acp`. The adapter moved: `@zed-industries/claude-agent-acp` (and the older `@zed-industries/claude-code-acp`) are deprecated "renamed to @agentclientprotocol/claude-agent-acp"; the command is still `claude-agent-acp`. Its optional dependencies are a second ~350 MB copy of the Claude CLI; it runs the user's own CLI instead (`CLAUDE_CODE_EXECUTABLE`, read by the adapter first) – the one they signed in to. The install runs detached in Linux (one command may only take 10 minutes) with its log and exit code in `/root/.cache/chronicle-claude/`; the card polls the log every 1.5 s, so it is live and survives closing the sheet. The 🐧 button opens the user's full terminal with `claude` typed at the prompt but not run: the user presses Enter and does the sign-in.
  - *The bridge.* `scripts/acp-bridge.py` itself, written into Linux at each Start (a heredoc, as the toolkit does), run with `--host 127.0.0.1 --port 0 --port-file … --secret-stdin` in the folder the user picks (default /root, passed base64, never as command text), detached with setsid in its own shell id `claude-code`. New bridge options, also usable on a PC: `--port 0` (a free port, the real one printed and written to the file), `--secret-stdin`, a given secret is never printed, the shown address is the bound host, `ACP_BRIDGE_SECRET` is not passed to the agent, constant-time secret comparison. The secret is 24 random bytes made at each Start and kept in a module variable: it reaches Linux on the bridge's stdin (the shell's own printf, so in no command line, `/proc/*/environ`, file or log), and the settings entry "Claude Code (phone)" has the address, the folder and `phone: true` but no secret – so nothing about it is saved or backed up. After an app restart the secret is gone: the next message starts the bridge again (stop the old one by its pid file and session, start fresh); the ACP session is loaded again when the adapter can. Stop kills every process in the bridge's session (the adapter and Claude Code under it), checked by its command line so a reused pid is left alone.
  - *The chat.* Exactly a PC agent (acp-ui.js): `Claude Code (phone)`, replies, tool calls, plans and permission questions ("Claude Code (in Linux) wants to: …"); session/new gets the chosen folder. Only the loopback address this module starts is accepted for it. HTTP: `httpRequest` goes through GoStream without the `guard` flag, which only public-web reads set, so 127.0.0.1 was already reachable (mcp-bridge relies on it); nothing was widened. 127.0.0.1 on Android is shared by every app on the phone, which is what the secret is for.
  - *Not solved:* an assistant in another chat with the shell can run `claude` itself in the same Linux (and use the subscription) or read the bridge secret out of the bridge's memory – the guard keeps the credential files from being read or copied, not Claude Code from being used. Claude Code's own sandbox (bubblewrap on Linux) is not expected to work inside proot (unverified); its permission prompts still come to the chat. Memory and speed on a phone (proot's ptrace on every syscall, Node 22 and a ~350 MB native binary) are untested. A Linux reinstall loses the install and the sign-in (they live in the root filesystem).
  - *Field report: the ⚙ chip's clock went back to 0 s after switching apps.* The age came from /proc/uptime, which a phone may not let the app read (the age then came out 0, and every look – one runs when the app comes back – restarted the count). Now the age falls back to the process's own /proc folder date, and the app remembers when it first saw each process (on the phone, two days at most), so the clock never goes back; the "a few seconds old" filter counts from that too.


165. **Claude Code in the normal model picker, with the subscription's usage (owner's request).** Starting a Claude Code chat from a Settings card was a connection flow; the owner wanted it like any other model: + New chat, pick a model, chat – and to see how much of the plan is used. `src/ccmodels.js` (pure), `src/app/ccmodels-ui.js`, small changes in acp.js, acp-ui.js, composer.js, engine.js `send`, chatlist.js.
  - *What the adapter offers (read in @agentclientprotocol/claude-agent-acp 0.107.0, dist/).* `session/new`, `session/load` and `session/set_config_option` answer with `configOptions`: `mode`, a `model` select (category `model`; values like `default`, `sonnet`, `haiku`, names like "Default (recommended)"), an `effort` select (category `thought_level`, `default` + the levels the *current* model has – none for a model without effort), and Fast mode / ultracode / agent when they apply. The v1 handlers have `session/set_config_option { sessionId, configId, value }` and no `session/set_model`; a `config_option_update` session update carries the whole new list. `session/close` and `session/delete` exist (advertised under `sessionCapabilities`). "/usage" exactly is a local command (no model turn): the adapter asks the SDK's experimental usage call and sends its `formatUsageResponse` markdown back as ordinary `agent_message_chunk` text – "**5-hour limit** — **32%** · Resets Nov 14, 3:00 PM UTC", "**Weekly · all models** — …", Opus/Sonnet or model-scoped weeks; no structured `_meta`. If that call fails it forwards Claude Code's own text, which has no such lines, and Chronicle shows nothing.
  - *The models.* Picker entries are `cc:<value>` model objects kept apart from `state.models`, so helpers, fallbacks, titles and summaries never pick Claude Code. The list is cached (`cache('ccModels')`) from every configOptions the adapter sends, with the effort levels each model had; before any session there is one entry, "Claude Code – default model". The section shows only when the card's last status (cached as yes/no, `cache('ccReady')`) says installed; the picker asks Linux once per app run if nothing is cached. Not in roleplay or group chats: Claude Code gets the message text, not a character's prompt.
  - *A chat.* Picking a Claude Code model sets `settings.ccPick` (new chats follow it, like the last model) and, in a chat that already has messages, makes it `conv.acp = { agentId: 'acp_claude_phone', cc: true, model }`; an empty chat becomes one at its first send (`hooks.ccRoute`). From there it is exactly the phone agent of decision 163: the bridge starts lazily (`claudeCodeEnsure`), the ACP session is created or loaded, then `set_config_option model` if the session runs another model and `effort` from the 🧠 chip (`settings.effort['cc:<model>']`; "default" = Claude Code's own setting, a level the model lacks goes to the nearest), then the prompt; replies, tool calls, permission questions and plans render as before. The first prompt of a new session in a chat with earlier messages carries them as context (the newest 12 000 characters). The card's "Claude Code (phone)" chats are unchanged; they show its default model in the header and can pick another.
  - *Back to a normal model.* Picking a normal model in such a chat clears `conv.acp` and closes its ACP session (Claude Code keeps the transcript in its own history; nothing is deleted). The chat is a normal chat again with all its messages; picking Claude Code again starts a new session that gets the chat so far.
  - *Usage.* "/usage" in a session of the app's own (`hooks.ccClient`, updates routed to a watcher, in no chat) that is closed right after; parsed to windows with % and reset times (the zone names Intl "en" prints, GMT±h:mm, the year nearest to now); the plan line, e-mail and organisation are never read. Shown as "5 h: 32% · week: 61%" in the section header, a sheet with a bar per window and local reset times (refreshed on open, starting Claude Code if needed), "Claude: 5 h 32% · week 61%" under the drawer's Go usage card, and a summary in the Settings card. A background refresh only happens when Claude Code already runs and the last answer is over 4 minutes old; failures show nothing.
  - *Where and how it is named.* The setup card moved from Settings › Connections to Settings › Account & models as its own section "Claude Code (your subscription)" (same element ids; settings search reads the DOM). No 🤖 or any Claude-like mark anywhere for it – plain text "Claude Code", the generic 💻 icon in the card – and the wording says it is the user's own Claude Code on their own plan, not Chronicle offering Claude. Decision 163's protections are untouched: no sign-in, no credentials read, the loopback bridge with an in-memory secret.
  - *Not verified on a phone:* the real adapter's model values and names, how long a hidden session for /usage takes to start under proot (each refresh starts one Claude Code process for a few seconds), that `session/close` frees it, and the reset-time text when Linux has a named zone the table does not know (shown without a reset time). The hidden sessions may show up in Claude Code's own `claude --resume` list. Regenerating (Retry) and "continue" in an ACP chat still go to the normal model path, as for PC agents before.
  - *Field report: "the models only show once you message it" (bad design).* Opening the picker now starts the user's Claude Code in the background when its model list is not known yet (or is over 12 h old) and asks it – the same hidden session that reads the usage, in no chat – so the plan's models are listed right away ("Loading the models of your plan…" meanwhile); the first open of an app run does it as soon as Linux says Claude Code is there. A "Claude" filter chip next to Free/New/Vision/Reasoning shows only them, and the "your Claude Code" badge is gone. The list is what the user's Claude Code offers for their plan (its model option) – nothing is guessed.
  - *Field report: no usage in the picker; "why does it say default model?"; a switch for the usage.* The picker shows models only (the usage stays in the side menu, the Settings card and its sheet). "Default" is Claude Code's own "Default (recommended)": the model it picks for the plan, which the adapter names – shown as "Default – Opus 4.8" with "Claude Code's choice for your plan – change it in Claude Code with /model"; the placeholder before the list loads just says "Claude Code". Settings › Data › "Show Claude subscription usage" (on by default) hides the side-menu line and the card's usage, and when off Claude Code is not asked for /usage at all (the model list still loads).
  - *Field report: "Claude doesn't follow the persona – I asked Lia if it is still Lia, it said it was Claude".* A Claude Code chat sent only the message text. Now the chat's persona goes with the session as `systemPrompt: { mode: 'append' }` on session/new (claude-agent-acp advertises `sessionCapabilities.systemPrompt`; it becomes the Claude Code preset + the appended text, so its tools and rules stay): "In this chat you are Lia – …. When asked who you are, you are Lia…", the persona's prompt (or the chat's own system prompt), the user's name. A persona or prompt changed since the session began → the next message starts a new session with the chat so far as context. An agent that does not advertise system prompts gets the same text at the top of the session's first message. PC agents are unchanged.
  - *Field report: Claude Code's tool steps looked broken.* An agent's tool calls were written into the reply as Markdown (`> 🔧 **title** · status`), so a shell command was rendered as Markdown: `\( … \)` in a `find` became a KaTeX formula (italic serif), `*` became emphasis, everything bold. Now an ACP reply is turned into the app's own message shape (`acpRounds` in src/acp.js): the text before a run of calls, and each call as one of the app's tool cards – the kind picks icon and label (execute → 💻 Shell, read → 📄, edit → ✏️, search → 🔎, fetch → 🌐, other → 🛠 Tool), the command or path is plain text, the status is the card's (running… / ✓ / ✗), the output the agent sends (tool_call_update content) is in the card when opened, and three or more calls in a row fold into "N steps" like the app's own. Also for PC agents.

166. **Claude Code gets Chronicle's skills, phone tools and MCP servers, and works in the chat's files (owner's report: "Claude Code says it has no skills and cannot use Chronicle's tools").** A Claude Code chat sent only the message text and the persona. Now a Claude Code session also gets: the user's enabled skills as Claude Code skills, Chronicle's phone/app tools as an MCP server called "chronicle", the user's own MCP servers, and (picker chats) the chat's workspace as its working directory. `src/ccskills.js`, `src/cctools.js` (both pure), the MCP endpoint in `scripts/acp-bridge.py`, small changes in acp.js, claudecode.js, acp-ui.js, claudecode-ui.js, engine.js (`hooks.ccTools`, `hooks.ccRunTool`, `hooks.ccSyncWorkspace`).
  - *What the adapter takes (read in @agentclientprotocol/claude-agent-acp 0.107.0, dist/).* `initialize` advertises `mcpCapabilities: { http: true, sse: true }`; `dist/mcp-servers.js` `sdkMcpServers` turns ACP `mcpServers` into the SDK's: `{ type: 'http' | 'sse', name, url, headers: [{ name, value }] }` keep url and headers, an entry without `type` is stdio `{ name, command, args, env: [{ name, value }] }`, anything else is dropped. session/new and session/load both read them (`params.mcpServers`). The SDK runs with `settingSources: ['user', 'project', 'local']`, so `~/.claude/skills` is read. `params._meta.claudeCode.options` is spread into the SDK options (`userProvidedOptions`), and its `disallowedTools` are merged with the adapter's own. Claude Code's docs (code.claude.com/docs, skills and permissions pages, read as data): a personal skill is `~/.claude/skills/<name>/SKILL.md` with YAML frontmatter on the first line (`name`, `description`; description + when_to_use are cut at 1,536 characters in the listing), supporting files next to it; Claude Code watches the folder and picks up added, changed and removed skills in a running session, except a top-level skills folder that did not exist when the session started; the allow rule `mcp__<server>__*` covers every tool of a server; the default MCP tool timeout is about 28 hours (`MCP_TOOL_TIMEOUT`).
  - *Skills.* Every enabled skill of Settings › Skills (packs and imported Claude plugins are skills there, decision 162) is written to `~/.claude/skills/<name>/`: SKILL.md (`name:`, `description:` as a JSON string – valid YAML for any text –, a one-line note that Chronicle's tool names are the mcp__chronicle__* tools, then the instructions), and the skill's files (`scripts/*` executable; absolute, `..` and our own names are left out). Two steps in the Claude Code shell: a plan (names + hashes only) removes the folders of Chronicle skills that are off or gone, says per skill SAME / NEED / USER, and writes the list of names Chronicle owns to `/root/.cache/chronicle-claude/skills.manifest` (outside ~/.claude); then only the NEED skills are written, each into a temp folder and moved in place (base64 per file, at most ~400 KB of text per command), with a `.chronicle-skill` marker holding its hash. A folder is changed or removed only when it is in the manifest *and* has the marker: a skill folder the user made, even with the same name, is never touched (that Chronicle skill is skipped). It runs before each Claude Code message, but only when the signature of all enabled skills changed since the last sync in this app run – an unchanged set costs one hash, no command; a running session picks changes up by itself (Claude Code's watcher), and the plan's `mkdir -p` makes sure the folder exists before the first session.
  - *Tools over MCP.* acp-bridge serves `POST /mcp/<chat>` on its 127.0.0.1 port: Streamable HTTP with JSON answers (no SSE; GET answers 405 as the spec allows, notifications 202). Its own token (made up by the bridge at start, or `--mcp-token`) is the Bearer; the bridge secret does not open /mcp, the MCP token opens nothing else. `initialize` and `ping` are answered by the bridge (protocol version echoed when it is one of 2024-11-05 … 2025-11-25); `tools/list` and `tools/call` are put into the same event queue the app long-polls, as `{ method: 'bridge/mcp', params: { rid, chat, message } }`, and the HTTP request is held until the app answers on `POST /mcp-reply` (bridge secret) – 60 s for a list, 30 minutes for a call, then a JSON-RPC error "Chronicle did not answer". The app first claims the request (`{ rid, claim: true }`, 409 for a second claim, 404 when it is done or timed out), so a request runs once even when two clients read the events or the events are read again after a reconnect; the answer always carries the caller's own JSON-RPC id. The app learns the token from `/health` (authenticated with the bridge secret) and keeps it in memory like the secret. Each chat's session gets `{ type: 'http', name: 'chronicle', url: http://127.0.0.1:<port>/mcp/<handle>, headers: [Authorization: Bearer <token>] }`; the handle is random, made once per chat and app run, and maps only to that chat.
  - *Which tools.* `cctools.js CC_TOOLS`: web_search, view_images, phone_folder/list/read/import/write/delete, android_intent, calendar, contacts, location, places, phone_status, phone_control, take_photo, notifications, messages, browser, preview_page, memory, search_chats, read_chat – from `toolDefs` with the chat's own switches (tools on/off for the chat, the groups in Settings › Tools & agent, the persona's toolset, what the phone can do), so a group that is off is not offered. Not offered: Chronicle's file, shell and Python tools (Claude Code has Bash/Read/Edit/Write in the same Linux), fetch_url (WebFetch), delegate and ask_user (its own subagents and questions), schedule_task (a scheduled run of a Claude Code chat would go to the chat's normal model, not to Claude Code), goals, scripts, plans, mods and personas. A call to anything else is refused ("not available in this chat").
  - *How a call runs.* `hooks.ccRunTool` builds a tool context like the assistant's own (the chat's workspace, device, phone folder with its mode, private data, chats, the user's questions, memory saving; vision on – images go back as MCP image content, text otherwise) and runs `runTool` after the same `gateToolCall`: Settings › Permissions never/ask me ("Allow memory (Claude Code)…?"), 🛡 Ask first for changes, "Allow for this chat", ⚡ Bypass. The tools' own consent questions (calendar/contacts/location once per chat, a photo, a text) are asked as always; in Review mode the phone-folder changes are shown for review right after the call and the answer goes back with the result. The shell guard has nothing to guard (no shell tool), and the user's pre/post-tool hooks do not run for these calls (they need the chat's shell). Because Chronicle asks itself, the session's `_meta.claudeCode.options.allowedTools` is `['mcp__chronicle__*']`, so Claude Code does not ask a second time. Stop in the chat also aborts a Chronicle tool Claude Code is running.
  - *The user's MCP servers.* Enabled servers of Settings › MCP servers go to Claude Code directly (when the chat has tools and the MCP group on): HTTP ones with the headers, token or sign-in token the user saved for that server and nothing else of the app's (an expired sign-in is not renewed by Claude Code); stdio ones as the same command (`sh -c`, with its folder), started by Claude Code itself in the same Linux. Tools switched off in a server's list become `disallowedTools` (`mcp__<name>__<tool>`). Names are the server slug, never "chronicle". Claude Code asks its own permission for them (the question comes to the chat).
  - *The chat's files.* A Claude Code shell is one proot process for all chats, so a chat's `/workspace` cannot be bound per chat. Instead the folder that holds every chat's workspace (`shell/work` in the app's storage, the same directories the chats' shells bind as /workspace) is bound at `/chats` in the Claude Code shell – every command in that shell passes the same bind, since a different one would restart proot and lose the bridge – and a chat picked in the model picker starts its session with `cwd = /chats/<chat>`. Before each message the app's copy of the workspace is synced out (files the user attached), after it back in (`syncWork`, the same reconcile as the chats' shells), so what Claude Code writes is in the chat's 📁; a Chronicle tool call syncs in before and out after (preview_page sees a page Claude Code just wrote, a photo lands where Claude Code can read it). The card's "Claude Code (phone)" chats keep the folder chosen on the card. A change of folder, tools or servers starts a new session with the chat so far as context (Claude Code reads them when a session starts). Without a host path (the web build) nothing is bound and the card's folder is used.
  - *The persona text* gets one line: Chronicle's phone and app tools are the "chronicle" MCP tools (with their names), each call goes through the user's permissions in the app, and what "/workspace" means for this chat.
  - *Security.* The MCP endpoint is on 127.0.0.1 only, like the bridge, with its own random token; any app on the phone can reach 127.0.0.1, so the token is what keeps them out, and it is in no command line, file, setting or backup on Chronicle's side. Claude Code holds it (it is in the session's MCP config inside the adapter and Claude Code's process memory, and may be in Claude Code's own session files on disk – unverified); a program in Linux that reads it can call the chat's Chronicle tools – but every call still goes through the app's permissions and consent questions, only while the app is open, and only for chats that have a handle in this app run. Binding all chats' workspaces at /chats means Claude Code (and anything it runs) can read every chat's files, not only its own; the chats' own shells still see only theirs. The user's MCP servers' tokens go to Claude Code only for servers the user configured with them; the GitHub token and the app's keys never do.
  - *Not verified on a phone:* that Claude Code's MCP client takes the JSON answers and the 405 on GET without trouble (the SDK's Streamable HTTP client does; the native binary's is believed to be the same), that it shows MCP image content to the model, that the skill watcher works under proot, that the `/chats` bind works with the app's real storage path, the speed of syncing a big workspace each turn, and how Claude Code names a server's tools when a user server's name has unusual characters.
  - *Owner's requests (picker, import):* the model list is A–Z by name (Claude Code's "Default" first in its section, then A–Z); Claude Code's models carry a clay-coloured "claude" chip (a colour, no logo), "reasoning", "vision" and the context window by family/version (1M for Claude 4.6 and later, 200K before – Claude Code does not report it) and count under the Reasoning and Vision filters. Pictures may now be attached in a Claude Code chat from the picker: they are saved in the chat's folder as before and the message names them for Claude Code to open with its Read tool (other agent chats still send text only). The drawer's ⤵ import button is gone: "⤵ Import chat" is on a character's page (a SillyTavern chat becomes that character's, no placeholder; a Chronicle chat file is set to that character unless it is a group) and the general import stays in Settings › Data.

167. **Claude Code and Chronicle's models call each other (owner's request: "both ways").** Any Chronicle model (OpenCode Go, custom providers, the Anthropic API provider) can hand a task to the user's Claude Code in Linux, and Claude Code can ask Chronicle's other models. `src/cctask.js` (pure: when the tool is offered, its definition, the hidden-session runner, the result), `crossTools` / `listModelsText` in `src/cctools.js`, `hooks.ccTask` in acp-ui.js, `hooks.ccTaskInfo` in ccmodels-ui.js, small changes in engine.js (`toolCtx.claudeCode`, `hooks.ccTools`/`ccRunTool` with an origin, `askModelFor`), tools.js, core.js, toolset.js, permissions.js, planmode.js, runscript.js, subagent.js, render.js, index.html/settings.
  - *claude_code, for Chronicle's models.* A tool `claude_code { task, model?, effort? }`: `model` is an enum of the cached Claude Code model list (`cache('ccModels')`, decision 165), `effort` the levels those models had; a model Claude Code does not offer is refused, not swapped for its default. It is offered only when Settings › Tools & agent › "💻 Let models hand tasks to Claude Code" is on (pref `toolClaudeCode`, **off by default**: it spends the user's Claude plan – the 5-hour and weekly limits – and a model would otherwise reach for it unasked), Claude Code is installed **and signed in** by the cached status (`cache('ccReady')`, `auth === 'yes'`; Linux is never asked just to decide this – the card or the picker refreshes it), the chat is not roleplay or a group, the chat's tools are on, and the new tool group `claudecode` ("💻 Claude Code tasks (your Claude plan)") is not off in the persona's toolset (it is in the "coding" preset). It has its own row in Settings › Permissions (Ask me / Never as for any tool), counts as a change (blocked while a plan waits, asks in 🛡 Ask first), and is refused in a scheduled or background reply (nobody is there to answer Claude Code's questions). The description says it uses the user's Claude subscription and is for substantial coding/agentic work.
  - *How a task runs.* `hooks.ccTask`: the bridge is started if needed (`claudeCodeEnsure`), a new ACP session of the user's Claude Code – in no chat's messages (the updates go to a watcher, like the usage session) – with `cwd = /chats/<chat>` (the calling chat's own folder, `chatFolder(conv, true)`: the same bind and the same `ccSyncWorkspace` before ('a') and after ('b') as a picker chat, so the chat's files are there and what Claude Code writes shows in 📁; without a host path, the card's folder), the chat's skills (`ccSyncSkills`), the chronicle MCP server on a handle of its own (marked origin `model`), the user's MCP servers, `allowedTools: mcp__chronicle__*`, and an appended system prompt saying it works for another assistant and should reply with only the result. Then `set_config_option` model and effort, then `session/prompt` with the task. Its `agent_message_chunk`s become the result text; its tool calls become the card's steps (`{ name: kind, label: title, status }`, shown like a helper's: "✓ edit · Edit main.py"); the live status line says "Claude Code · step 3: shell npm test", "Claude Code is waiting for your OK: …", "…writing its answer…". Its `session/request_permission` goes to the chat's ask sheet as "Claude Code (in Linux, working for the assistant) wants to: …" with Claude Code's own options. Stop aborts the tool (abortable), sends `session/cancel`, ends the question and stops a Chronicle tool it is running; the session is always closed afterwards (`session/close`). The tool result is the final text plus a note (model, steps, stopped). An auth error becomes the usual "sign in inside Claude Code" hint.
  - *ask_model / list_models, for Claude Code.* The chronicle MCP server gets two tools of its own (not from toolDefs) when the chat has 🤝 helper agents on: `list_models` (the user's Chronicle models – id, name, context, sees images or text only, free or the price per M tokens, the helper model marked; never Claude Code's own `cc:` entries, which are not in `state.models` anyway) and `ask_model { task, model?, tools?: none|read|full, max_steps? }`, which runs the delegate machinery (`delegateTo`): the user's helper model unless Claude Code names one of their models by id or name, tools by mode from the chat's own switches (minus `helperMayUse`'s never-list), every call of the helper through `gateToolCall` (canAsk false like any helper), and the answer with "[model: …; it took N tool steps…]". ask_model is gated as `delegate` (Settings › Permissions › 🤝 Helper agents: Never refuses it, Ask me asks "Allow delegate (Claude Code): <task>?"); it costs what that model costs, as for delegate.
  - *No loops, one hop each way.* A session's MCP handle carries its origin. A hidden task a model started (origin `model`) gets the chat's tools *without* ask_model/list_models, and a call to them is refused ("this Claude Code task was started by one of Chronicle's models, and it cannot start a model again"). A helper never gets `claude_code` (added to subagent.js NEVER – also for helpers of a normal delegate: only the main assistant starts Claude Code, whose questions and plan cost are the user's) nor `delegate`, and its tool context has no `claudeCode`; a script cannot call it (SCRIPT_BLOCKED); Claude Code never sees `claude_code` (not in CC_TOOLS, and `ccEnabled` sets the group off). So: model → Claude Code → (Chronicle phone tools only); Claude Code → model → (its own read/full tools only). Total nesting is one hop each way.
  - *Not verified on a phone:* how long a hidden session takes to start under proot for each task (one Claude Code process per call; nothing is kept warm), that `session/cancel` really stops a running Bash step in the real adapter, that the hidden sessions do not show up as clutter in Claude Code's own `--resume` list (as for /usage), and two tasks from two chats at once (they share one bridge; untested). Claude Code's permission prompts in a hidden task follow Claude Code's own settings – a chat's ⚡ Bypass does not change them.
  - *Gap from the regression review:* the picker's "Claude Code installed / signed in" status, once cached, never expired – after Linux or Claude Code was removed the section stayed until a send failed. It is now checked again once per app run (in the background, when the picker opens); gone → no section until it is set up again.
  - *Design review (owner: "inconsistencies with the design"):* a screenshot walk of every recent surface at 412×915 and 360×640, dark/light, text M/XL, fixed: sheet titles wrap instead of pushing ✕ off screen (long paths in the viewer); `.danger-btn.small` existed nowhere (Files' Delete, skills' Remove were bigger than their neighbours); the character page's button row wraps (Group chat was off the sheet at XL); the "claude" chip meets 4.5:1 contrast on light; the picker's Claude Code header uses the app's section-header style; the usage sheet keeps each window on one line with its reset time under it; 🍺 and ℹ (not in the icon pack) replaced; the stale "import next to the search" hint; the roleplay search uses the standard search field; one name, "Claude Code", everywhere (was "(phone)" / "(in Linux)"); Anthropic provider wording. Not fixed, layout decisions: the Files header takes ~60% of a 360×640 screen; the Claude Code card's inline buttons; two navigation-row styles on Settings › Account.
168. **Roleplay and chats keep their own model; ⚡ Bypass is for agent chats; the two usage meters are one card (owner's report).**
  - *A model for each side.* The selected model was one setting for the whole app, so picking Soji in Roleplay and then DeepSeek in Chats left Roleplay on DeepSeek. Switching the Chats/Roleplay tab now keeps the outgoing side's pick (`settings.modelByMode[mode] = { model, cc }`, Claude Code's picker choice included) and brings back the incoming side's (`swapModelFor` in chatlist.js). Opening an existing chat still selects that chat's own last model, and a roleplay preset or a pin still decides inside a roleplay (decision 120) – this only changes what a new chat on each side starts with.
  - *Bypass.* "⚡ Bypass for new chats" set Bypass on new roleplays too, and the chip was forced visible even with tools off, so it showed in every roleplay. A new roleplay no longer starts in Bypass, and in a roleplay the chip shows only while its tools are on (an old roleplay that has Bypass set keeps it, shown again if tools are turned on there).
  - *Usage.* The Claude line was a strip glued under the Go card, with the Go card's own bottom border cutting through it. It is now a card of the same build as the Go one – a "Claude Code usage" title with Details (the full sheet), and 5-hour / Weekly meters with "N% · resets 2h 10m" – and when both show they join into one card with a dashed hairline between the two subscriptions (`:has()`; an older WebView shows two cards).
  - *The 🪟 chip in a Claude Code chat.* It showed Chronicle's numbers: the window of the model selected for other chats, cut to the context cap from Settings or the persona (60K in the owner's case), with Chronicle's estimate of a prompt it never sends. Claude Code keeps its own context and compacts it itself, and after each turn sends ACP `usage_update { used, size }`; `readUpdate` reads it, the chat keeps it (`conv.acp.ctx`), and the chip shows exactly that (`32K / 1M`), else "– / <window by the model's name>" before the first reply. Tapping it says what it is instead of opening Chronicle's breakdown, and auto-compaction no longer runs on a chat with an agent.
169. **Background jobs can run on the user's Claude Code subscription (owner's choice, asked: "Use my subscription").** The Claude models already in Settings' lists came from an Anthropic API connection (paid per token), not the plan. Now Settings' learning, helper and advisor lists have a group "Claude Code (your subscription)" with the plan's models (the picker's list, `hooks.ccJobModels`).
  - *How.* The model id is `claude-code:<value>`. `streamChat` (api.js) hands such a model to a runner the app registers (`setCcTextRunner`, in acp-ui.js), so every job that already goes through `streamChat` – memory learning, episodes, /polish, lore, card help, the advisor, the helper's one-answer jobs – works unchanged. The runner opens a hidden Claude Code session (`runClaudeCodeTask`) with `_meta.claudeCode.options.tools: []` (Claude Code writes text only; nothing to allow), the request flattened into one turn (`flattenForCc`: system messages → the appended system prompt, the rest → the prompt, images left out), and closes it. Jobs run one at a time.
  - *Fallbacks.* Learning tries Claude Code first and the automatic choice after it when Claude Code cannot answer (not running, signed out). A helper with tools (read/full) runs on a normal model: Chronicle's tool loop cannot drive a Claude Code session (claude_code is the way to give it agentic work). The fallback model list does not offer Claude Code (it answers a chat with its tools). A choice that is not offered right now stays, marked "not available now".
  - *Costs.* Each job is a Claude Code process under proot (seconds to start) and uses the plan's limits – the group's label says so.
  - *Not verified on a phone:* how long a job takes to start, and how learning every few messages feels on the plan's 5-hour limit.
170. **Fixes from the owner's tool stress test ("Harness Gripes", run by Claude Code in Chronicle).**
  - *G1, parameter names.* A Claude Code call is checked against the tool's schema before it runs (`checkArgs` in cctools.js, used by `hooks.ccRunTool`): an obvious near-miss of an unset parameter is read as it (`chat_id` → `id`, `prompt` → `task`, a fixed alias list plus same-name-after-normalising and prefix/suffix of a required one) and the result starts with what was read as what; any other unknown name, or a required one still missing, is refused naming every parameter the tool takes. read_chat without an id says what id means instead of "No chat with id undefined". The added instructions already tell Claude Code to load a deferred tool's schema first (28c607d).
  - *G2, search.* Page text read by web_search loses short sign-up / member / cookie / newsletter lines first (`dropBoilerplate`), a cut says how much is missing (`[… cut here: N more characters – fetch_url …]`), a result sharing none of the searched words is marked `[weak match]`, and when every result is one, the output says there are probably no real matches (`weakMatch`). The search date and the snippets-can-be-old note were added in 28c607d. Per-result published dates are not available from the engines' result pages.
  - *G3, location.* An approximate request answers at once from a fix any source had in the last 10 minutes (it is rounded to 1 km anyway) and only waits for a fresh one otherwise; the place-name lookup (Geocoder, network) gets at most 4 s; the tool shows "Asking Android for the location…" while it waits.
  - *G4, big output.* For Claude Code the "full output is saved in .out/…" hint names what it can actually use: its own Read / Grep when the chat's files are its working directory, otherwise "ask the tool for less" (Chronicle's read_file is not one of its tools). memory list pages (limit, default 50, offset) and says how many more there are.
  - *G5, memory privacy.* memory list shows the shared memories and this persona's own by default – another persona's memories only with scope all (it says how many were left out). add refuses a near-duplicate (most words shared) and names the one to edit instead. The description asks not to save momentary state (network, where the phone is).
  - *G6, phone folder.* Claude Code's instructions say at the start whether a folder is linked to the chat, and the link confirmation says it stays linked in this chat, also after a restart, and that other chats link their own.
  - *G7* (model switches in one chat) follows the user's /model commands – nothing to change.
  - *Claude Code vanished ("claude: not found", reported after the stress test).* The likely cause, not confirmed on the phone: Claude Code's background auto-updater reinstalls the npm package, and an update interrupted under proot (Android pausing the app, low space) leaves no `claude` at all. The install now writes `DISABLE_AUTOUPDATER=1` to /etc/profile.d and the bridge starts Claude Code with it; updates come from the card's Update button (the same install, latest version). The sign-in in ~/.claude is not touched by either. A second report showed the real shape: after Install the log's `claude` version line was blank and the terminal said "claude: not found". The npm package's `claude` is now a native program (~350 MB) that its postinstall copies over `bin/claude.exe` from a per-platform package (musl for Alpine); when that copy did not happen, or the glibc build is there, busybox sh reports a file it cannot start as "not found". The install now checks that `claude --version` runs; if not, it logs what is wrong (stub still in place / glibc build / package missing, free space), puts the musl build in place (installing `@anthropic-ai/claude-code-linux-<arch>-musl` of the same version when it is missing), and fails with `@@FAIL claude still does not run` instead of finishing with a blank version. The owner's terminal then showed the actual cause: `bin/claude.exe -> …/claude-code-linux-arm64-musl/.l2s.claude0001`, the target gone. The postinstall hard-links the program into place; proot cannot make hard links on Android and fakes them (link2symlink: the file moves to a hidden `.l2s.` name and both names become symlinks to it), and the next npm update replaced the platform package together with that hidden file. Every install and update now replaces such a symlinked claude.exe with a real copy (~350 MB more, once), and a dangling one is named in the log and repaired. The first version of that repair installed the musl package globally on its own (`npm install -g --force …-musl`); Claude Code's postinstall then found two copies on the next Update and refused it ("Two copies of the native package"). The repair now downloads the musl build into a temporary folder (`npm pack`, `tar xzf … package/claude`) and copies the program out, and every install first removes a stray global copy left by that build.
171. **The owner's second stress-test report (24 items; Chronicle's own: browser, phone tools, search, memory).** Items in the Simular box, the Claude Docs connector and the Claude Code host (BUG-09/10/11/12/22/23/24) are not Chronicle code and are left to those services.
  - *Browser.* A click (or submit, press, mouse click) that starts a navigation waits up to 8 s for the new page before reading it, or says it is still the old page; `wait_for {load:true}` waits for a load in flight (the page script marks a navigation it started, `window.__ocmNav`, and a load that never arrives is seen from the WebView's progress). A failed `steps` run shows the page once (earlier steps get one line). The dialog listing says these are dialogs from BEFORE the call, with the answer each got then. `download` of a relative URL works for the open page's own origin when that page is the chat's workspace site (fetched by the page itself) or a server on the phone it was opened from; every other local or private address is still refused, with an error that says why.
  - *Phone tools.* phone_delete removes an EMPTY folder (FolderPlugin refuses a non-empty one too – DocumentFile.delete() would take the contents); phone_write / phone_delete refuse ".." instead of silently changing the path; phone_import's `to` is a folder unless it names the file (same extension or name); places retries once on 5xx / timeouts within 30 s; volume outside 0–100 is refused and "(step L of MAX)" labelled; list_apps says Chronicle itself is never listed; take_photo applies the EXIF orientation itself before scaling; clipboard get wraps the exact text in tags and says when it starts or ends with line breaks; "Waiting for Android…" while a native call runs (not shown in Claude Code chats: its MCP calls have no status line). The vibrate 26.8 s most likely included the user's once-per-chat OK for phone controls – nothing in the code waits.
  - *Search and memory.* A weak match needs fewer than a third of the searched words (one shared word of six is chance – the gibberish query was flagged on one run only); a sign-up block goes with its short perk lines; a snippet dated more than ~6 months ago is marked "[dated … – may be out of date]". memory add catches reworded duplicates (stemmed words, looser overlap) and takes force: true for two that really differ.
  - *Not verified on a phone:* the WebView's progress for a navigation that never commits, the Navigation API in the phone's WebView (a beforeunload fallback otherwise), the photo orientation with the original camera JPEG.
172. **Background running, said honestly (phase 2 of the owner's harness-comparison spec; phase 1 – alarm wake plan, boot/update re-arm, notification fallback – already existed: SchedulerPlugin, WakeReceiver, wakeplan.js).**
  - *Refused start.* GenerationService records why its last protection ended (`finished`, `time limit`, `refused: …`); a refused `startForeground` no longer leaves `running = true` behind and no longer keeps the page's JS "awake" for nothing. `KeepAlive.start` answers `{ started, reason }` (a start Android refuses at once), and the engine checks `KeepAlive.status()` 1.5 s after a start (a service refused just after): either way the user is told once per run – "Background protection is not running (…): keep Chronicle open until the reply finishes" (`backgroundNotice` in src/bgstate.js).
  - *Time limit.* `onTimeout` posts "Reply paused by Android – tap to continue" before stopping, and when the app is opened again after such a stop it says so once (`pausedSince`), in case the notification was missed or not allowed.
  - *doctor* has a Background row: running / idle / refused / paused, the last stop and when, and whether notifications are off or battery optimisation is on (`backgroundRow`).
  - *Not done, on purpose:* a foreground service kept up while scheduled tasks are pending (the spec's optional item 4) – the alarm wake plan already brings due tasks back, and a standing service costs battery and a permanent notification; a PalmClaw-style recovery planner (item 5) is only worth it if these are not enough. Phase 3 (a service-owned WebView for headless runs) stays out: large, and Android blocks the rest anyway (force-stop).
  - *Killed mid-reply.* Checking what the user sees showed a worse gap: a reply was saved only when it finished, so a kill lost it entirely – text and tool steps – leaving the user's message without an answer. The chats that are writing are now saved every 8 s and at once when the app goes to the background (`saveRunning`, engine.js), and on the next start a half-written reply carries the cut-off note "The app was closed (or Android stopped it) before this reply was finished" with ↻ Continue (an empty one still says "Tap Retry"). Nothing resumes it by itself: a killed app cannot run anything until it is opened.
  - *Not verified on a phone:* which exception Android throws for a refused start on the owner's phone, and when onTimeout comes for the special-use type (none on Android 14+, per the docs).
173. **Claude Code chats: the context sheet, and Claude Code's own slash commands in the "/" menu (owner's request).**
  - *Context.* The 🪟 chip of a Claude Code chat opens the same Context sheet as any chat (it showed a toast), filled with what Claude Code reported (usage_update): its model and window, tokens used and the bar, when it reported, a row saying what it keeps and one that Chronicle's cap, sliding window and auto-compact do not apply. Compact sends Claude Code's own /compact; the prompt inspector is hidden (Claude Code builds its own prompt). A PC agent's chat gets the same sheet without Compact.
  - *Commands.* Claude Code announces its slash commands per session (ACP `available_commands_update`: name, description, input hint); `readUpdate` reads them and the app remembers the latest list (`cache('ccCommands')`, also from the picker's hidden session). In a Claude Code chat the "/" menu lists them, tagged "Claude Code"; where Chronicle has a command or snippet of the same name (/compact, /review, /init…) both are listed together and Chronicle's is tagged "Chronicle". Picking Claude Code's puts `/name ` in the box and marks it, and send() then passes it to Claude Code past all of Chronicle's own command handling; typing a shared name by hand keeps Chronicle's (as before). Claude Code itself drops commands that need its own terminal (login, clear…).
174. **The end-to-end suite runs in parallel: 13 min → 5 min, nothing removed (owner: "lessen" the test run).** The suite ran on one worker because every test shared one mock server and its request log. Now playwright.config.js starts one mock server per worker (8788, 8789, 8790 – `E2E_WORKERS`, default 3) and helpers.js points each worker's tests at its own (`MOCK` = 8788 + `TEST_PARALLEL_INDEX`; `globalThis.__MOCK` for code in the page, set by an init script). The tests of one file still run in order in one worker. Two more things shared across files had to be split: fixed ports for the fake Claude Code bridges (two files used the same ones) and the range the app hashes stdio-MCP bridge ports into (39100–39899 – the fake bridges moved to 41xxx). Two full runs in a row: 389 passed, 5.0 and 5.1 min. Merging or dropping tests was not needed for the time and would have cost coverage.
175. **Seldom-used built-in tools load on demand (owner: "worried about the growing tool context" – ~28K tokens of tool instructions and definitions per request).** Of the ~19K tokens of built-in definitions, the ones a chat seldom needs – the character / persona / lorebook makers, calendar, contacts, location, places, phone status and controls, take_photo, android_intent, schedule_task, goal, ralph_loop, deep_research, run_script, doctor, screenshot_page, claude_code, save_tool / save_skill, saved_tools, manage_mod, reload_tools (`ON_DEMAND` in deferred.js) – go out as a name and one line in load_tools until the model loads one, the way MCP / saved / mod tools already did: about 9K tokens off every request. Everyday tools (files, shell, web, browser, Python, phone folder, memory, ask_user, delegate…) stay. A held-back tool the model calls directly (its name is in the list) runs and stays loaded for the chat; load_tools works as before. Settings › Tools & agent › "Load seldom-used tools only when needed" (on) sends them all again. Claude Code's MCP tool list is not affected (Claude Code defers on its own). The mock server treats a name in load_tools' list as offered, as a model may.
176. **Favourite models (owner's request).** Every model in the picker – Claude Code's too – has a ☆ at the end of its name row; tapping it stars the model (★, gold) without picking it. A "★ Favorites" chip, always shown right after All, lists only the starred ones (Claude Code's included, under its own heading), with "No favorites yet – tap ☆ on a model to keep it here" when there are none. Kept in settings (`favModels`: model ids, a Claude Code model as `claude-code:<value>`), so they survive restarts and backups. The name row now keeps the ✓ beside the name and the ☆ at the right edge.
177. **The app's own error log (owner: "useful to detect errors that don't show up in the UI").** Before, errors lived where they happened – a failed reply in the chat, a tool error on its card, a toast for 3 s – and a crash in the app's own code went nowhere. `src/errorlog.js` keeps the newest 500 on the phone (localStorage, written shortly after each entry and when the app goes to the background), each with its kind (App, Replies, Tools, Messages, Claude Code, Android), time, the error text and, where there is one, the tool, model, chat and code location; the same error again within a minute is counted (×n) instead of repeated. Sources: window `error` / `unhandledrejection` (crashes – a resource that failed to load is not one), failed replies (normal models and Claude Code / PC agents), tool calls that failed – not ones the user's rules refused – in chats and from Claude Code, toasts that read like errors (`isErrorText`), Claude Code install and start failures, background protection refused or paused. Only error text: never the message written or a tool's arguments, and key- or token-shaped strings are replaced by [secret]. Settings › Data › 🧾 Error log: filters per kind, an entry opens its chat, Copy / Export (a .txt to share) / Clear. `doctor` reports how many in the last day and the newest 8, so the assistant can see what went wrong too.
178. **Claude Code: long Chronicle tool calls no longer "time out", and it starts before the first message (owner: ask_model to DeepSeek "keeps timing out, the log doesn't say anything"; replies slow after an update).**
  - *Timeouts.* Neither side's limit was it: the bridge waits 30 min for the app, and Claude Code's own MCP tool timeout defaults to 1e8 ms (read from the 2.1.325 binary: `MCP_TOOL_TIMEOUT` ?? 1e8). The bridge answered a tools/call only when the app was done, sending nothing meanwhile, and Claude Code's HTTP client drops a connection that is idle for about 5 minutes – a DeepSeek helper doing real work takes longer. (Not reproduced on the phone; the 5-minute idle drop is the documented default of the HTTP client and matches "times out after a while, the work goes on".) A tools/call whose client accepts text/event-stream is now answered as a stream (`mcp_stream` in acp-bridge.py): every 15 s a `notifications/progress` ("Chronicle is still working on <tool> (N s)") when the call carried a progressToken, else an SSE comment, then the answer. A client that only takes JSON still gets JSON.
  - *Silent.* When the app's answer finds nobody waiting any more (the bridge answers 404), `AcpClient.onMcpLate` puts it in the error log: "Claude Code had stopped waiting for ask_model – Chronicle finished it after N s, but the answer could not be delivered". Before, it vanished.
  - *Slow first reply.* An app update (or restart) stops everything in its Linux, so the first message started the bridge, the adapter and the 350 MB claude under proot. Opening a Claude Code chat, or picking one of its models, now starts it in the background (`hooks.ccWarm`), quietly – a real send still reports a failure. The session itself (a claude process per chat) still starts with the first message.
179. **ask_model jobs: an id, status, the answer later, cancel, a ping (Claude Code's own wishlist, relayed by the owner).** Every ask_model call is a job (`src/modeljobs.js`, in memory for this app run – a job runs in the app and cannot outlive it): `job_xxxxxx`, its model, task, tools, state (running / done / failed / cancelled), start and end, the time and kind of its last activity (a tool step "edit_file painter_gen.js", or writing), a tail of its last 12 steps, the files its write tools touched, about how many tokens it wrote (characters / 4), and its full answer or error.
  - `ask_model` with `background: true` answers at once with the id; otherwise it waits as before and its answer names the job – a call cut off on Claude Code's side leaves the job running and findable. A waiting job stops when Claude Code cancels the call; a background one only with `ask_model_cancel`.
  - `ask_model_status` (job_id → everything above, the answer once done; none → the chat's jobs, newest first) and `ask_model_cancel` (aborts the helper's signal – its model request and its tool loop; what it already wrote stays) are new MCP tools beside ask_model, with no permission question (they only look at or stop the chat's own jobs), not offered to a session a model started (no loops).
  - *The ping:* a background job that ends (unless `notify: false`) sends "[Chronicle: your ask_model job job_x is done. Call ask_model_status …]" into its chat, queued when Claude Code is busy – the next turn wakes it, like a notification reply.
  - The helper's text and steps reach the job through `onText` (helperChat) and `onStep` (runSubagent) – no change to how helpers run.
180. **Browser and preview errors say what broke and on which side; a missed tap is understood and retried; the "user had this page on screen" note only when they did (Claude Code's feedback, relayed by the owner).**
  - *Errors.* `explainFailure` names the side – bad input, network, the site, your server, permissions, not found, blocked, timeout, the phone's WebView, no answer from the page, the page itself – and translates net::ERR_* codes (keeping the code); `pageSoFar` adds what got through (URL, title, page and console errors). Browser errors start "<action> failed (<side>): <why>"; preview_page names the failed step and its cause on its first line (also the card's), keeps collecting after the page opened instead of blaming "the workspace could not be served", names both errors when the inline fallback also fails, and calls bad input bad input (a path outside /workspace, a web address, an unknown view – that was silently "both"). Java never rejects with a null message. In a Claude Code chat a tool card with no text content now shows the call's rawOutput (an MCP result's text, an error's message) – a failed call there showed only "failed".
  - *Missed taps.* The target was measured mid-scroll on smooth-scrolling pages. Now: an instant scroll, wait until the box holds still, tap; on a miss find out why (covered – by what: tag#id.class "text" –, zero-size, hidden, off screen, still moving), scroll and settle again, tap once more, and only then click from script, saying so – with the warning that a copy-to-clipboard button may not work from a script click.
  - *The note.* It was kept and handed to the next action whatever it was, so a later open of another page said the user had used it; open now drops it and resets the touch flag, and a touch counts only when its gesture started while the page was on screen and ended with a lift (not the back swipe that closes the view, which Android sends as down-then-cancel – not confirmed on a phone).
181. **ask_model jobs, round 2 (Claude Code's test of decision 179, and the owner: "it responds as me").**
  - *Files, every step.* A job only noticed write_file / edit_file; Python and shell writes and deletes were missed, and in a chat whose files are Claude Code's folder they reached it only when the whole call ended (in a batch, with the copy time as their date). Now the helper's step runner has before / after hooks (`delegateTo` → `beforeTool` / `afterTool`): the chat's files are compared around every step (`snapshotFiles` / `noteFileChanges`: created, changed, deleted, whatever wrote them) and copied to Claude Code's folder right after the step (`syncWork`: the shell's disk in first, Python's and the file tools' writes out at once). File dates are now within a step of the write, not of the job's end; the copy itself does not keep the original time.
  - *Conflicts.* A file another running job changed while this one ran, or one that changed after this job started without it (Claude Code, the user), is reported in the status and the final answer.
  - *Scope.* `tools: full` gave a helper the phone and personal tools (phone controls and status, apps and intents, camera, location, places, contacts, calendar, the phone folder): those are now never a helper's – full means files, code, the shell, the web and the browser.
  - *Kept.* Jobs are saved on the phone; after an app restart an id and its answer are still there, and a job that was running is "interrupted" with its steps so far.
  - *The ping.* It was a plain user message, and Claude Code took it for the owner speaking. It now says "[Message from the Chronicle app, not from the user]", shows in the chat as a small notice ("🔔 Chronicle → Claude Code: …", `fromApp`), waits until the chat is idle, and is skipped when ask_model_status already showed the finished answer.
182. **ask_model jobs, round 3 (Claude Code's test of decision 181).**
  - *The helper's shell started in /usr/local/bin.* It runs in the chat's long-lived shell, which keeps the folder an earlier command cd'd into, so "echo x > harness_test/f.txt" landed outside the chat's files (and outside the files list). A helper's shell and shell_job commands now start with `cd /workspace` (`ctx.shellCwd`), like its Python; the chat's own shell keeps its folder as before.
  - *An edit lost in a conflict, said as "changed".* A file changed on both sides between two syncs (the job's Python append in the app, Claude Code's append on disk) kept one side and only noted it. Now the losing version is kept beside the file as `<name>.conflict-<shell|app>.<ext>` (renamed `.conflict-other` in 183; `conflictName` in mirror.js; it crosses to the other side with the next sync), the sync note starts "CONFLICT:" and names the copy, and every job that changed the file in the last 10 minutes (`onOverwrite` → `noteOverwrites`) shows it as "changed – CONFLICT …, the other version is kept as …" in its status and answer – "changed" alone only for writes that landed.
  - *Dates.* A file copied into the shell keeps the time it was written in the app (FileModePlugin.touch → `setLastModified`), not the copy's time.
  - ask_model's description says a helper's file changes reach Claude Code's folder when each step ends, not during a long step.
183. **ask_model jobs, round 4: a cancel stops the step that is running.**
  - *A cancelled job kept writing.* ask_model_cancel aborted the helper's loop, but the step it was in went on: a Python run that sleeps 90 s finished, and its files were copied back a minute after "Cancelled. Whatever it already wrote stays." – which was not even true at that moment. Now each step of a job is tracked (`beginStep`). A cancel kills it: the job's signal reaches `sandbox.run` (the Python worker is ended) and the helper's shell (`ctx.killOnAbort`: the command, or the shell job it became, is killed), and shell jobs a step left running are killed too. While that happens the job is "cancelling"; ask_model_cancel waits for the step to end (up to 15 s) and then says what it was and which files it had changed by then ("killed mid-way; 1 file change … is in place"), or that it could not be stopped yet ("Cancel pending … cancelling until it has ended").
  - *What a stopped Python had written.* Python's files lived only in the worker, and ending the worker lost them. The worker now sends each file as Python closes it (and renames and deletes) while the run goes (`FS.close`/`rename`/`unlink` wrapped in py-worker.js; a file rewritten often is sent at most once a second after its first ten times, 48 MB per run at most); a stopped or timed-out run keeps them, and its error lists them. The same holds for Stop in a normal chat.
  - *The conflict copy's name.* `.conflict-shell` named the side, which says nothing about who wrote it (Claude Code, the user in the terminal and a helper's shell all write on disk). It is `<name>.conflict-other.<ext>` now, `-2`, `-3` … for a second conflict on the same file.
  - *Both only appended.* When both sides only added text to the end of the version they last agreed on (checked against its hash; text files up to 4 MB), the sync keeps both additions in one file, the older first, and says "MERGED:" – no conflict copy. The jobs that changed it show "changed (merged)". Any other edit on both sides is still a CONFLICT.
184. **A Claude Code crash is not "not signed in".** Twice on the phone a chat said "Claude Code is not signed in" while `claude` worked in the terminal; the bridge log showed the real cause: "Claude Agent process died: Claude Code process terminated by signal SIGBUS" (a crash in Claude Code's own runtime, both times while a large `npm install` and test run were filling the phone's storage). Chronicle replaced every error that looked like a sign-in problem with its sign-in hint, and its test was loose: the code -32000 or any text with "authentication required", "not logged in" or "/login" – so a crash, another program's sign-in (an MCP server, gh) or a git error read as a sign-out, and the real words were lost. Now (`ccErrorText` in claudecode.js) a Claude Code error always shows Claude Code's own words, also in the error log; the sign-in hint is put in front only for the adapter's authRequired (-32000) or Claude Code's own "run /login", never for a process that died or was killed by a signal.
185. **Code mode for the whole harness (owner, after Claude Code's experimental "Code Mode").** Chronicle has had the same idea since run_script: the model writes a short JavaScript program that calls its tools and gets back only what it prints. It was hardly used: since decision 175 it was held back as a name in load_tools, helpers could not have it, and its card showed only the code and the output. Now:
  - *Always offered* (out of `ON_DEMAND`; ~150 tokens a request), with a stronger instruction: three or more similar calls, or a result much bigger than what is needed, go through one script; independent calls together with `Promise.all`; one or two calls stay direct. Not forced – weaker models write buggier scripts, and a failed script costs a round trip.
  - *Helpers with tools (delegate, ask_model jobs) may use it.* Their script calls only the helper's own tools (`gate` in `delegateTo`: anything else is "not one of your tools", also the phone and personal tools a helper never has) and never asks the user. A job counts the script as one step; its shell writes are brought in and its app-side writes copied out after it, as for the shell and Python, and a cancel stops what the script is running.
  - *The card lists the script's calls*: each tool, what it was about (path, pattern, command, address, query) and ✓ / ✗, up to 60, before what it printed.
  - Claude Code is not offered run_script: it has its own tools, and its own Code Mode would cover Chronicle's tools if it treats them like its own.
186. **Two helper jobs at once each get a shell; a command waits its turn and never runs after it was given up on (agent requests 3–4).** Two ask_model jobs in one chat shared the chat's shell, and Chronicle took a second shell only while a long shell *job* held the first – an ordinary command in flight was not seen, so Android refused the other job's command ("The previous command in this shell is still running": FAILED after 0 s), and its setup steps failed with it. Now:
  - *A shell of its own per ask_model job* (`ctx.shellKey` → `chat:<chat>:<job>`): two jobs neither wait for each other nor, on a cancel or a timeout, kill each other's command. It starts in /workspace like the chat's own (decision 182). When the job is over, its shell is let go (`releaseShell`: input closed, it ends once a nohup / setsid server it started on purpose ends).
  - *One command at a time per shell, in the app* (`inLane` in shell.js): every exec of a shell – the command, the toolkit and sign-in steps before it, a shell job – waits its turn instead of being refused; a wait over 1.5 s is said in the result. A command whose caller gave up while it waited (Stop, a cancelled job) is answered at once ("Not run: … it will not run later") and skipped when its turn comes, so nothing given up on runs afterwards.
  - Item 4 (a command reported as failed that seemed to run 38 s later) could not be traced to a queue in the app or in Android – a refused exec is dropped there. With one shell per job and the turn-taking above, no command of a job can reach a shell another job is using.
187. **Agent requests, 14:33 round.**
  - *Two jobs starting at once: the second one's toolkit check read an empty file* (`e3b0c442…`, the hash of nothing): both shells checked and installed the toolkit into the one root filesystem they share, and one hashed a script the other was still writing. The check is now one for all shells (`toolkitFor` shares the one in progress): the second waits for it and gets its result.
  - *A helper's "N files back from /workspace" counted other jobs' files*: the copy brings in every change in the chat's folder. In a helper job's shell result the count now says so ("every change in the chat's folder since the last copy, also other jobs'"); the job's own files are in its status, as before.
  - *ask_model's description on conflicts* now matches decision 186's sync: an edit on both sides between two copies is a CONFLICT, the newer write is the file and the other is kept as `.conflict-other`; writes that alternate with a copy in between are not a conflict – each is the file in turn and the last stays (what the 13:57 test saw).
  - *A refused command that ran later* (request 1) is covered by decision 186: commands no longer get refused – they wait their turn in their own job's shell, and one given up on while waiting is never run.
188. **Python and files changed elsewhere while it ran (agent requests, 15:09 round).**
  - *A conflict lost an edit silently.* Python works on its own copy of the chat's files. A file Claude Code changed during a 25 s Python step (brought into the chat's files by a sync) was then simply replaced by Python's version when the step ended: no conflict copy, no warning. Now the files Python wrote are compared with what the chat's files were when it began (`applyPython`): a file changed meanwhile (other bytes than at the start, other than Python's) is a CONFLICT as in a sync – the newer write is the file, the other is kept as `<name>.conflict-other.<ext>`; a file Python deleted that was changed meanwhile is kept. The run_python result says so ("CONFLICT: … is kept as …"), and an ask_model job shows it as "changed – CONFLICT" with the kept copy (`noteOverwrites`).
  - *`[files written]` listed other jobs' files.* While a run goes on, the app may put files into Python's copy (another job's file, an edit brought in by a sync); the worker counted them as written by the run. It now notes what the app put in or took out during the run and leaves those out unless the run changed them again – also from what it sends out as it goes (decision 183). Checked with a real Pyodide (0.29, Node): a file put in mid-run is not listed, the run's own two are.
189. **A call waiting its turn is visible, and a cancel names what it dropped (agent request, 15:36).** The 15:33 test passed – nothing ran after the cancel – but could not show that a second call had been waiting: a helper runs the calls of one turn one after another, so its second `printf` was planned, not sent to any shell, and nothing said so. Now `runSubagent` lists every call of a turn at once, the later ones as "waiting" (⏳ on the card); an ask_model job's status shows them under "waiting its turn (planned, not started)"; a cancel drops them – its answer ends "Not run (they were waiting their turn and will not run later): …" and the status keeps them under "not run – dropped by the cancel". A dropped call is never started: the loop stops before it (unit test and an on-screen test with the fake shell, which never receives it).
190. **Debian instead of Alpine for the built-in Linux (owner's choice).** Alpine (decision 32: a 4 MB image) runs on musl, and most ready-made Linux software assumes glibc: Claude Code needed its separate musl build (and the repairs of decisions 168ff.), Python wheels had to be built from source, prebuilt programs did not start, busybox lacked `script`. New installs are Debian 13 (trixie):
  - *The image* is `debian:trixie-slim` from Docker Hub – Debian's own build (debuerreotype), one gzip layer of ~30 MB (~80 MB unpacked), whose address is its SHA-256. `debianImage()` gets an anonymous registry token, the arm64 entry of the image list and its layer; the download (`ShellPlugin.install`, with the token on the first request only – the registry redirects to a download server that must not get it) is checked against that digest. Docker Hub limits anonymous downloads per network address: hit, the install says so. The LXC images were the other source (images.linuxcontainers.org): 90 MB xz, 465 MB unpacked with systemd – too big, and xz needs a decoder the app does not have.
  - *Unpacked in Java* (`RootfsTar`): Android's tar cannot make the hard links Debian has (an app may not create hard links in its storage), so a hard link becomes a copy; symlinks, modes, dates, GNU long names and pax headers are kept, and nothing is written outside the folder. Checked on a computer with the full Debian image (15,690 entries, Perl's hard link) and crafted archives (long names, pax, `..` escapes). Every file stays writable by the app (proot only pretends to be root).
  - *Set up for proot*: resolv.conf and hosts written (a container image leaves them to the runtime – the LXC image's resolv.conf is a link to a missing file, replaced and never written through), apt told not to switch to its `_apt` user (`APT::Sandbox::User "root"`), no recommended packages, `DEBIAN_FRONTEND=noninteractive`. After unpacking, the first tools come in with apt: ca-certificates, curl, procps (ps), xz-utils, less – without a connection Linux still works. Checked on a computer: apt update and installs under proot as an ordinary user.
  - *The home folder /root stays* across a reinstall (renamed aside and back, never read or copied): the user's files, clones and sign-ins – Claude Code's too – are where they were. Programs installed in Linux (Claude Code, Node) have to be installed again.
  - *Claude Code on Debian*: apt-get for python3, ripgrep, git, curl, xz-utils, procps; Debian's Node is 20 and Claude Code needs 22+, so Node comes from nodejs.org (the current LTS, latest-v24.x), checked against its SHA256SUMS, into /usr/local. The repair now picks the build for the Linux it is in (`-musl` only where apk is). Checked on a computer (Debian 13 amd64, chroot): the whole install ran – Node 24.22.3, Claude Code 2.1.326, the adapter 0.107.3, `claude --version` works.
  - *Alpine installs keep working* until the user switches: Settings › Linux terminal shows "Switch to Debian" for an Alpine install. Every package install (Claude Code, SSH, git, MCP servers, the terminal's `script`) picks apt-get or apk (`pkg.js`), and what the assistant is told ("apt-get install -y" vs "apk add", sh is dash) follows the installed Linux (`status().distro`). The evidence line's surface is `linux-shell` (was `alpine-shell`).
  - *Not checked on a phone*: proot (the app's Termux build, with link2symlink) running Debian's apt/dpkg on Android, Node's official arm64 build under proot, and the size and time of the install on mobile data.
  - *First phone try: "a download shows up, then back to Install".* The install's error was written over by the screen's refresh right after it, so nothing said why; it is now shown after the refresh, stays, and goes to the error log ("Install failed: …"). The likely cause, not confirmed: Docker Hub's per-address limit for anonymous downloads – a phone shares its carrier's address with many others. The image now comes first from GitHub, where Debian's image builder publishes the same image (`debuerreotype/docker-debian-artifacts`, branch `dist-arm64v8`, `trixie/slim/oci`: the index carries the manifest, the layer is `oci/blobs/rootfs.tar.gz`, checked against its digest – the same file Docker Hub serves, 30.2 MB, checked on a computer), with no token and no such limit; Docker Hub only when GitHub does not answer. The terminal's button row wraps instead of running off the screen.
  - *The home folder could be lost (owner: "why did the root get removed?").* A switch that failed while unpacking left /root in its holding place (files/linux/home-kept) – it was only moved back when the new image had no /root yet, and an unpack that got far enough had made one – and the next install began by deleting that holding place. Now nothing deletes it: an install finds a kept home and puts it back once Debian is in (a /root that is there at that moment is set aside as `home-kept-<time>`, also never deleted); a failed install says so ("your /root folder is kept and comes back with the next install") and at which step it failed (downloading, unpacking, setting it up). Only "Remove Linux" deletes it, as its question says.
  - *Second phone try: "Install failed: …/files/linux/rootfs/bin".* Removing the old Alpine had left part of its /bin folder: `deleteTree` could not list a folder whose mode did not let the app in, so its files and the folder stayed. Debian's `bin` (a link to usr/bin) could not replace a folder that was not empty – java.nio's error for that is only the path. Now folders are opened up before they are emptied (removal and install), the unpacker clears whatever is at a name before it writes there (a whole folder too), and the image is unpacked into a new empty folder that only then takes the old one's place (the old one is renamed aside – a rename always works – and deleted as far as it goes). An error says its kind ("DirectoryNotEmptyException: …") and its step. Reproduced on a computer with a locked leftover /bin: the old code failed the same way, the new one unpacks.
  - *Checked on the phone:* Debian 13.7 installed, and /root came through (the owner's folders were there).
191. **The full terminal scrolls with a swipe anywhere, also on the text (owner: "I keep pressing on the text, I have to aim for the background").** xterm.js only scrolls when the finger lands on its bare background; on the text a touch starts a selection. A vertical swipe on the terminal now scrolls its history (lines by the cell height, with a short momentum after a flick); in a full-screen program (the alternate screen of less, vim, htop, which has no history) it sends ↑ / ↓ as Termux does. A sideways move or a tap is left to xterm (a tap still brings the keyboard).
192. **Files: the selection bar under the list, and sizes for folders (owner, with a screenshot).** The Files sheet was taller than the screen (a list of a fixed 52vh under its header, place chips and search), so it scrolled as a whole and its "sticky" selection bar floated over the list, with the list going on under it. The sheet now keeps its height and does not scroll; the list takes the height that is left and scrolls on its own, and the bar sits under it (an on-screen test checks the bar is below the list and on screen – it failed by 43 px before). Linux files: every folder shows its size next to its item count ("25 items · 3.4 MB" – one `du -sk` for all of them, after the listing is on screen, "size…" until then), and the line at the top the folder's total (its files plus its folders). Files already showed their size.
193. **OpenCode's models vanished after a start, and Linux folders opened slowly (owner, with a screenshot).**
  - *"DeepSeek V4.1 Flash is no longer available – switched to soji", every start.* When OpenCode's model list did not come (the first request after a start, before the connection is up) but a custom provider's did, that provider's models were taken for the whole list: every OpenCode model was gone until a restart, and the chosen one was replaced. `listModels` now says when OpenCode's part failed (`goFailed`); the models of the last good list stay, nobody is switched, and the list is asked again after 10 s, 30 s and 90 s. An on-screen test (OpenCode's list failing at a start, a custom provider answering) switched to the other provider before and keeps DeepSeek and every OpenCode model now.
  - *Folders opened slowly since decision 192.* The folder sizes (`du` over every folder) ran in the Files browser's own shell, and since decision 186 a shell takes one command at a time: opening the next folder waited for the previous folder's count. Sizes are counted in a shell of their own (`files-sizes`), and a newer count stops the one before it.
  - *A custom provider that does not answer* (owner: Claude and the new "Official Deepseek" not in the list) is kept the same way: `listModels` names the providers whose list failed this time (`failedProviders`), their models from the last good list stay, and the chosen one is not switched. Tested on screen with a provider down at a start.
  - *Claude Code's models* show in the picker only while Claude Code is installed in Linux: after the switch to Debian they came back with its Install (Claude Code 2.1.326 ran on the phone, signed in).
  - *"/tmp is world-writable without the sticky bit"* (Claude Code on the phone): java.nio cannot set the sticky bit, so the unpacked /tmp was 0777. The unpacker now sets the special bits with Android's `Os.chmod` (sticky, setuid/setgid), the setup makes /tmp and /var/tmp 1777, and Claude Code's install and start (and the first-tools step) run `chmod 1777 /tmp /var/tmp` – which also repairs a Linux installed before.
194. **Claude Code ran in the terminal but was not in the model picker (owner).** The picker asked Linux once per app run whether Claude Code is set up; asked before Claude Code was installed again (after the switch to Debian), the answer "no" stood until a restart. While it is not set up, every open of the picker asks again (at most every 15 s). And a `claude` that runs but without the adapter Chronicle talks to it through (`claude-agent-acp` – installed by hand in the terminal, or an install that stopped half way) is said in the picker: "Claude Code … is in Linux, but the part that connects it to Chronicle (claude-agent-acp) is not – Settings › … › Claude Code › Install adds it (your sign-in stays)". An on-screen test goes from not installed, to claude alone, to both, without a restart; before, the section never came.
195. **DeepSeek's balance in Settings (owner).** Settings › Custom endpoints shows, under an endpoint at api.deepseek.com, what is left on it ("Balance: $12.35 left ($2.00 of it granted)", "– not enough to use it" when DeepSeek says so), read with the endpoint's own key from DeepSeek's `GET /user/balance` each time the list opens. DeepSeek's API has no usage history (per day or per model) – that stays on platform.deepseek.com. Other endpoints show nothing: they have no such call (`hasBalance` names the ones that do).
196. **The model picker is one A–Z list; Account & models is folded cards (owner).** Claude Code's models were a block on top of the picker. They are now in the same A–Z as every other model ("Default – Opus 5.5" under D), told apart by their "claude" badge; only the Claude chip shows them alone, under their own heading ("Default" first). Its notes (not signed in, the adapter missing) stay at the top. Settings › Account & models: OpenCode Go (key, test, workspace ID, Zen's free models) and the on-device model are folded cards like Claude Code's, each with a line saying what is set; the OpenCode Go card opens by itself while there is no key, and Settings search opens a card to the field it finds. Custom endpoints is a two-line button; the fallback model and the learned context limits are for all models, under "All models".
197. **The assistant can add snippets, recipes and packs (owner).** One tool, `shortcuts` (with the creator tools: Settings › Tools & agent › Create…, and a persona's "creator" group): list and read them; save_snippet, save_recipe (the whole recipe file, checked like the editor does), save_pack (installs or updates a pack it put together) and delete. Each change is shown to the user first (the snippet's text, the recipe's steps, the pack's review lines and warnings) and waits for a yes; hidden characters are removed; a pack's MCP servers are added switched off, as when the user installs one. One with the same command/name is changed in place, not copied. Not given to helpers or scripts, and counts as a change in plan mode and 🛡 Ask first. It waits in load_tools until needed, so it costs nothing in a chat that does not use it.
198. **Single tools for a persona, on top of its groups (owner).** A persona still picks tool groups; now each group in its editor folds out to its tools, and single ones can be given (a "none" persona that keeps `memory`, a writer that reads the `calendar`) or taken away (web on, but no `screenshot_page`) – also the tools every chat has ("In every chat": memory, plans…). Stored as `toolPicks: { on, off }`, only what differs from the groups. A tool the user has off in Settings is not given by a persona. The chat's tool list is the gate: a tool taken away cannot be called, by the model or a script. The assistant sets them too: save_persona, edit_persona and save_character take `add_tools` / `remove_tools` (a list given replaces the one before; read_persona shows them).
199. **Harness round from the research report (owner: "all of them").** A research pass over the agent loop (report: owner's copy) found that most requests paid for the whole history again, and nine smaller gaps. All ten changes:
  - *Memories after the history (R1).* The memory block was in the system prompt and is picked anew for the last messages (and learned every few messages): every turn changed the start of the prompt, and the provider's cache missed. It now goes with the other per-turn context after the history (like the scene sheet, decision 100).
  - *Where the cache broke (R2).* The prompt inspector says, for the last request, whether it starts like the one before, or where it changed (tools, system prompt, message #k) – so a change like the one above shows up (`cachediag.js`).
  - *load_tools keeps the start of the request (R3).* A loaded tool goes at the end of the tool list (not in its usual place), load_tools keeps naming every held-back tool (loaded or not), and the guidance of held-back tools (character makers, calendar/places, phone controls, schedules, deep research, other apps, Claude Code, ralph) is not in the system prompt – it comes in load_tools' result. About 4K characters off every request; a load changes only the end.
  - *A wrap-up at the step limit (R4).* One last request without tools (the tool turns written out as text) says what is done, what is left and the next step, above "Stopped after N tool steps". Settings › Tools & agent › "Sum up at the step limit".
  - *Arguments checked for every tool (R5).* As Claude Code's calls were (decision 170): near-miss names are moved, "5"/"true"/a single string are read as the integer, boolean or list the schema asks for, a missing required parameter is refused with what the tool takes, a parameter Chronicle's own tool does not take is left out – each said in the result. MCP and mod tools keep unlisted parameters (`argcheck.js`).
  - *Structured + short summary by default (R6)* for agent chats (roleplays keep the model summary). Moved once for a setting still on the old default "Summary". JetBrains' study found observation masking as good as summaries at half the cost.
  - *Older tool results are trimmed three turns at a time (R7)*, not at every turn (each trim changed the prompt from there on). Claude with an API key: an explicit cache point at the end of the system prompt too, and Settings › Tools & agent › "Keep Claude's prompt cache for an hour" (dearer to write; off by default).
  - *Resume (R8).* A failed agent reply (an error, the app killed, the connection gone) shows ▶ Resume: it goes on from the tool steps it finished – they are not run again – in the same reply; one Undo still covers all of it. The usage-limit auto-retry resumes too. Retry still starts over.
  - *No network is waited out (R9).* When the phone has no network, a reply waits for it (up to 10 minutes, "No network – waiting for it to come back…") instead of spending its retries and switching to the fallback model.
  - *Shell jobs say when they end (R10).* A command that became a job and outlives the reply sends the chat "[Message from the Chronicle app, not from the user] Your shell job … finished with exit code N…" with its last lines, once the chat is idle – instead of the assistant polling it with waits. Not when its end was already seen (poll/wait/kill), not a helper's job, not in quiet or scheduled runs, at most 6 an hour per chat. The job's first answer says so, so the model can end its reply.
  Not done from the report (later, or not at all): loop detection for call cycles and repeated text, MCP read-only hints (needs a per-server trust switch), a lean tool set for weak models, whitespace-tolerant edit_file, charger/Wi-Fi conditions for schedules; and per the report not to do: a model-based loop checker, the 1-hour cache by default.
200. **Dialogue with emphasis inside it stayed white (owner, roleplay).** `"Boss, I already told you — *nobody* sent me."` – the dialogue colour was found one text piece at a time, and the *italic* (or **bold**) word split the quote into pieces, so none of it was coloured. Quotes are now found across the whole paragraph and every piece is wrapped; the emphasised word keeps its italics in the dialogue colour, the actions keep theirs.
201. **The rest of the research report (owner: "do those too", without the charging/Wi-Fi conditions).**
  - *Going round in circles.* Besides the same call again (the existing guard), the same 2–5 tools repeated three times with the same results each time – even with slightly different arguments (an edit that fails the same way, the file read again in between) – are stopped with a note to change the approach. A reply that writes the same words over and over (the last 50 characters ten times or more, not in code, tables or lists) is stopped, one copy kept, and says so (🔁). Cheap checks only – no extra model call.
  - *MCP labels and pictures.* A tool's `readOnlyHint` counts only for a server you trust (Settings › MCP servers › Test › "Trust its read-only labels"): its read-only tools then work in plan mode, run side by side with other reads and are not asked about under 🛡 Ask first; "Never" still wins. A `destructiveHint` is always shown in the permission question. The tool list shows "read-only" / "⚠ can delete". Pictures in MCP results (up to 4) are shown to a model that can see them, like view_images.
  - *A lighter tool set for small models.* Settings › Tools & agent › "Lighter tool set": Auto (on-device, 14B or less, mini/nano/lite in the name), Always, Never. The browser, page previews, scripts and helper agents then wait in load_tools with their guidance ("Less is More": fewer tools, better calls on small models).
  - *edit_file with only the spacing different.* When old_text matches whole lines of the file in exactly one place once spacing and indentation are ignored, it is applied there with the file's own indentation, and the result says so. Zero or several such places still refuse. Code only: persona and skill edits stay exact.
  - *Example calls* in the browser and apply_patch descriptions (a unit test applies apply_patch's example).
202. **Editing a reply jumped away from it (owner, roleplay).** Save (and Cancel) after editing a reply redrew the whole chat, which scrolls to the end – in a long roleplay, far from the message just edited. Only that message is drawn again now, at the same place on screen.
203. **Two prices became a formula; cancelling an edit stopped the reply (owner).**
  - "…to 200$. Now I want to compare … limit is 100$." was drawn as maths (everything between the two $ in italics). A $ right after a letter or digit no longer opens a formula, and words in a row with nothing mathematical in them (no \, ^, _, =, +, braces) between two $ are left as text. $x$, $\pi r^2$ still render; "$5 and $10" stays text as before.
  - Tapping Edit on your message stopped the reply that was running – so Cancel could not bring it back. The reply now goes on while you edit; Cancel leaves it alone. Sending the edited message while it runs stops that reply and answers the edit at once (it replaces the conversation from there, the old version kept).
204. **🧠 off for OpenCode Go models that can stop thinking (owner).** OpenCode Go's model list says which levels each model takes; some list "none" (Hy3/Hy4, GPT Luna – already offered), others only an on/off switch (`reasoning.toggle`). For a toggle model on the Anthropic-style API (Qwen 3.7/3.8/4, MiniMax M3, Claude Haiku 5.5) the 🧠 chip now offers "off", sent as `thinking: {type: "disabled"}` – what OpenCode's own client (MIT) sends those models (packages/core/src/variant.ts, anthropicMessages → toggle). LongCat (OpenAI-style) gets no "off": OpenCode itself offers none for it. Not tried against the real gateway (no key here): if it refuses the field, the error says to set 🧠 back to default. DeepSeek, GLM and Kimi K3 list no off at all.
205. **The usage cards fold with a tap (owner).** In the side menu the OpenCode Go and Claude Code usage cards took most of the chat list's room. Tapping a card's title folds both to one line each ("OpenCode Go 5h 12% · wk 55% · mo 30%", "Claude Code 5h 6% · wk 61%"); tapping again shows the meters. Remembered on the phone (no trip to Settings); Settings still hides them altogether.
206. **Canvas and WebGL were missing from screenshots (harness report).** The hidden browser draws in software and is captured with `WebView.draw`, which cannot see what the GPU draws: every `<canvas>` (2D and WebGL) came out empty while text and `<img>` showed – the agent measured it (readPixels had the horse, the capture did not; only an `<img>` of `toDataURL` survived). Now, before each `browser` screenshot and `preview_page` capture, every visible canvas is copied into an `<img>` laid exactly over it, in the next animation frame (right after the page draws, while a WebGL frame is still there), and removed after the capture; the result says how many were copied, and which could not be read (another site's pictures). Pages served from the workspace also get `preserveDrawingBuffer: true` for WebGL. Tested with a stand-in browser that, like the phone, cannot see canvases: a 2D canvas and a WebGL scene redrawn every frame both reach the picture. Not tried on the phone yet. The chronicle-harness skill says so too.
207. **Google sign-in in a handed-off page ended on a white page (owner: songbook.example.net).** The browser's WebView did not support windows a page opens: Firebase's "Sign in with Google" opens a popup and hands the result back to the page that opened it (window.opener). Without multiple windows Android loaded the popup in place of the page, so after the account was picked there was no page left to receive it – a white page. Now (BrowserPlugin): multiple windows on, third-party cookies allowed for the page; while the page is on the user's screen (handoff, watching) a window it opens is a real window over it, linked to it, that closes itself when the sign-in is done (onCloseWindow) and the page shows again; ending the screen closes a popup left open. While the assistant browses hidden, a new window still opens in the page's own view as before (target=_blank links keep working for its tools). Compiled; not tried on a phone (no emulator here).
208. **Claude API spend in Settings, with an Admin key (owner).** An ordinary Anthropic API key cannot read spending, and no key can read the credit balance (only platform.claude.com › Billing shows that). The Claude endpoint now takes an optional Admin API key (sk-ant-admin…); with it, its row in Settings › Custom endpoints shows "Spent: today · 7 days · <month>" and the top models this month, from Anthropic's Usage and Cost Analytics API (GET /v1/organizations/analytics/cost, beta analytics-usage-cost-2026-08-24, daily buckets by model from the start of the month, UTC). Anthropic's figures run 4–24 h behind and are before credits; the row says when they run up to. The Admin key is kept like the other keys (secure storage, left out of backups, kept on a restore) and sent only to the endpoint's Anthropic host; the editor warns that it is a powerful key. Tested against a stand-in for api.anthropic.com; not against the real API (no Admin key here).
209. **Claude replies were only ~40 % cached (owner).** Since decision 199 the per-turn notes (memories, the scene sheet, recalled moments) go after the chat history; for Claude they are a "[System note]" block at the end of the last user message. The automatic cache point sits on the last block – that note – and the note is different next turn, so the cache entry written there never matched again: only the fixed point at the end of the system prompt hit (tools + system, about 40 % of a request). Now a third point marks the end of the chat history itself, just before those notes (on the last user text or tool result, never on a thinking block): the next turn and every tool step read the whole history from the cache. Three points in all (system, history, automatic) – within Anthropic's four. Unit-tested on the request shape; not measured against the real API here – the per-reply "% cached" will show it.
210. **A hand-off returned before a sign-in had finished (agent report).** After the user tapped Done, the page was often still on an auth handler (`/__/auth/handler`, `?code=…`) that forwards back to the site a moment later; the assistant read that blank page and decided the sign-in had failed. Now the handoff waits until the address has stayed the same and the page is fully loaded for 1.5 s, and the address is not an auth step – at most 10 s; if it is still moving then, the result says so and suggests wait_for. The idle close does not count that wait. Tested with a stand-in browser; not on the phone.
211. **The browser tool against Playwright (agent reports: harness-vs-playwright, popup findings).** The page script replaced `window.open` with a same-tab navigation and stripped `target=_blank`, so a sign-in popup never had a `window.opener` even after decision 207. Both shims are gone, and every window the page opens is now a real tab – hidden as well as on screen: a WebView of its own with all of the page's protections (no private-network requests, the workspace origin, dialogs, file picker), linked to its opener, and the one the tools act on next. A popup that calls `window.close()` puts its opener back in use. The result says when the page opened or closed a tab; action `tabs` lists, switches and closes them (at most 6; after that a window opens in place, as before). Also: `press` sends a real Android key event (Tab, arrows, Backspace, Enter… – the page sees a trusted key) and checks that it arrived; when the hidden page does not take it, the script key is sent and the key's effect is done by hand (focus order, caret and selection, dropdowns, radio groups, editable blocks, Space/Enter on buttons and links). Selectors chain and filter like Playwright (`>>`, `nth=`, `visible=`, `has-text=`, `:has-text()`, `:text-is()`, `text=/re/`, role options level/checked/pressed/expanded/selected/disabled, exact names, the accessible name with `aria-labelledby`; `has_text` on any action). Cross-origin frames are listed with where they are. `route` answers requests in the phone's browser (shouldInterceptRequest – every request, the page itself included), `offline` fails them all (and `navigator.onLine` is false), `headers` adds headers to fetch/XHR and opened pages; `wait_for response_url` waits for a response after the previous action. `state` saves and loads a site's cookies (HttpOnly too, from Android's cookie jar), local/sessionStorage and IndexedDB in `/workspace/browser-state/`. `dispatch_event`. Not done: media emulation (dark mode – this WebView follows the app's theme), geolocation and permission overrides, video/trace. The native half was compiled but not run on a phone; the page half and the tool are tested in Chromium and with a stand-in browser.
212. **HTTP sign-in boxes (401).** The browser refused every HTTP sign-in, so a site behind Basic/Digest auth could not be used at all. Hidden, the result now says the site asked and points to handoff; on the user's screen (handoff, watching) Android shows a user name / password box and the user types it. `http_auth` sets a login for the page's host only, sent once per host and realm – for a login the user gave for that, or a test server the assistant set up; the tool still says never to type the user's passwords yourself.
213. **The assistant manages MCP servers (owner).** A tool `manage_mcp` (with the creator tools, loaded on demand) lists the user's servers, searches the official MCP registry, adds one (a remote one by its address, a command or registry package run in the built-in Linux), connects to test it, switches servers and single tools on or off, trusts a server's read-only labels, and removes one. Every change shows what it connects to or runs and waits for the user's OK, and takes effect in the same reply (the MCP tools are read again). Secrets never pass through the assistant: it cannot set a token, a header or a secret value – a registry server that needs one is left for the user to add in Settings › MCP servers, a server that needs a sign-in sends them there – and what it lists hides values in commands and addresses (environment values, key/token parameters, user:password@). Named manage_mcp, not mcp_…: tool names starting with mcp_ are taken as tools of an MCP server (routing, permissions, the evidence line). Plan mode allows list, search and test only.
214. **Claude Code could not see all the models (owner).** list_models (the chronicle MCP tool Claude Code uses for ask_model) printed the first 80 of 91 and ended "… and 11 more" with no way to see them – a Claude model on the user's key was among the hidden ones. Now it lists the helper model first and the rest A–Z, 80 a page, says how to get the next page (offset), and takes a query (part of the id or name, several words all matching) to find one directly. Chronicle's own delegate tool had the same kind of limit: its model choice was the first 40 models only; with more than 40 it now takes any of the user's model ids (the first 40 are described, and it says the others work), and an unknown id is answered with the ids that look like it.
215. **Telling an API-key Claude from the subscription (owner).** The owner wants Claude Code (their subscription) to steer and the Claude models on their API key to do the coding through ask_model. list_models showed those as "pvc5b520:claude-…, price unknown", so Claude Code could not tell what they were. Every model line now ends with where it runs and who pays – "via Anthropic API key "<name>" – billed per token to that key, not the Claude subscription", "via the user's own key at <provider>", "via OpenCode (Zen / Go)", "via on this phone – free" – and the list ends by saying none of them is the subscription Claude Code itself runs on. An Anthropic-key model's price reads "Anthropic's API prices" instead of "unknown". query matches the label too ("api key"). Chronicle's own delegate list carries the same label.
216. **"The bridge does not answer any more" said nothing about why (owner).** Twice in a coding session on the phone, Claude Code's bridge in Linux went silent mid-command and the app gave up after 20 s with a bare message – nothing recorded whether the bridge had died or was only busy. The likeliest cause is Android ending the app's Linux processes (memory pressure or too many processes, during a heavy git/build step), but it was not provable from what the app kept. Now, before giving up, the app asks Linux (at most every 10 s): is the bridge's process still there, are Claude Code's, how much memory is free, and the last lines of the bridge's log – and the error says it ("the bridge process is gone – stopped from outside… Linux has N MB free… its log: …", or "Linux itself did not answer either"). A bridge that is still running but not answering gets up to 2 more minutes (Linux busy) instead of being dropped. The bridge also hands out at most about 1 MB of events per poll, so a burst of output (a long command's text) can no longer make one answer too big to arrive. Tested with the real bridge script and the diagnose script in a real shell; not on the phone.
217. **Ready for a public repo (owner).** The app was first called OpenCode Mobile; its full name is gone from the code. The Android app id is now `dev.chronicle.app` (Java package `dev.chronicle.app`), the link scheme `chronicle://` (automation, shortcuts, widget, notifications), the MCP sign-in redirect `dev.chronicle.app://oauth/callback`, the IndexedDB `chronicle`, the client name sent to OpenCode, MCP servers and the proxy `chronicle`, the APK `chronicle.apk`, and the in-app updater and links point at amon28/chronicle-harness. A new app id is a new app to Android: data moves with Backup (made in the old app) → Restore (in the new one) – a backup from before the rename (`"app": "opencode-mobile"`) is still accepted. The short internal prefix `ocm` (storage keys, `__ocm` test hooks, `OCM_` build variables, OcmWebView) stays: renaming it would only risk data. The signing key alias is read from `OCM_KEY_ALIAS` (default `chronicle`). Personal details were taken out of tests, docs and placeholders (a name, private repositories, a personal site); OpenCode as a provider (Go, Zen, OpenCode on a PC) is a feature and keeps its name.
218. **Export everything, to move (owner).** A new app id is a new, empty app, and the ordinary backup leaves things out (keys unless ticked, each chat's git history and search index, the app's own lists such as usage history, and all of Linux). Settings › Data › Move to another app or phone: **Export everything** asks first (the files hold every key and sign-in), then shares one zip – the backup with keys, `extra/kv/` (git histories and search indexes, bytes and Maps kept) and `extra/local.json` (the app's lists in localStorage, not caches, logs or the settings copy) – and, when Linux is set up, packs /root in the background (a home can take longer than one command may run) and saves it to Download/Chronicle as chronicle-linux-home-<date>.tar.gz. Never in it: Claude Code's sign-in and account (`~/.claude/.credentials.json`, `~/.claude.json*`, `~/.claude/backups` – only Claude Code may use them, decision 167), the app's own sign-in folder (`~/.config/chronicle`, written again from the keys) and caches. On the new app: Restore the zip with Replace (the restore sheet says so), set up Linux, then **Import Linux home**: Android's file picker streams the archive into Linux (a new native method, only into /var/tmp/chronicle-move/) and it is unpacked into /root in the background. The database was called "opencode-mobile" before decision 217; an install updated in place has its data copied into "chronicle" once, before anything reads it (the old one is left as it is) – so a one-off build of this code under the old app id (`-PappId=dev.opencodemobile.app`) installs over the old app with everything there, and can export it. Linux's installed programs are not moved: set up Linux and Claude Code again (Claude Code: sign in again).
219. **Export everything stopped on a few unreadable files (owner).** The phone's Linux (proot) emulates hard links with hidden `.l2s.*` files; an interrupted git write had left temporary objects (`.l2s.tmp_obj_…`) that point at themselves and cannot be opened, and tar gave up on the whole home folder ("Too many levels of symbolic links … Exiting with failure status"). Those temporary objects are now left out (git never uses them), and any other file that cannot be read is skipped instead of failing the export (`--ignore-failed-read`, GNU tar only – busybox tar has no such option); the result names how many were left out and which. When the Linux part fails, the message says the app-data zip was already saved.
220. **Restore said "not a valid backup file" for a big Export everything (owner).** Restore read the whole zip into memory and then unpacked every entry at once; with hundreds of MB of chat files a phone runs out of memory, and any failure while unpacking was reported as "not a valid backup file" (the same words as for a wrong file). Now the zip is read straight from the file, one entry at a time (`zipread.js`: the central directory first, zip64 too; an entry is read and inflated when it is needed): backup.json, the file list, pictures and the small extras when the file is picked, each chat's files when that chat is restored, a git history when it is put back. The message says the real reason – the Linux home archive picked by mistake ("bring it back with Import Linux home"), a file cut short while saving, or not a zip – and stays on screen longer. Automatic-backup merges still read the whole (smaller, keyless) zip.
221. **"Restore failed: invalid distance" (owner).** The backup's summary read fine, then a file inside could not be inflated – damaged bytes. The export code was ruled out here (a 100 MB backup of many random and half-random files reads back identically, entry for entry, with both readers); the damage happened on the phone, most likely in reading a big picked file through the WebView in slices (a picked file is a content:// stream, where a slice far into it can land on the wrong bytes – the start, backup.json, read fine). Now, in the app, Restore has Android copy the picked file whole into the app's own cache (checking the byte count) and reads exact ranges from that copy natively (`pickToCache` / `readCached`, at most 8 MB a call, the copy deleted after the restore). Every file is checked against the checksum stored in the zip, and one that is still damaged is left out and named after the restore ("N files were damaged in the backup and left out: …") instead of failing the whole restore. The reader also copes with what fflate writes for very big exports (no zip64): a file count past 65535 that wrapped, and offsets past 4 GB, taken from where the directory really is.
222. **A provider that did not answer at a start renamed its models to bare ids (CI, public repo).** The e2e test for decision 193 failed on GitHub every run but passed here. An Anthropic provider that does not answer gives stand-ins for its typed-in model ids (named by the id, abilities guessed); the merge kept the last good list only for ids the new list did not have, so the stand-in won: "Claude Opus 5.5" became "claude-opus-5-5" in the list and the header. Here the test only passed because the SDK was still retrying the 503 when it looked. Now, for a provider that failed, the last good entry for an id wins over its stand-in; the test answers with a 400 (not retried) and waits until the failed answer has come.
223. **Files on my PC (owner: "let the agent connect to my PC, to access files").** The PC agents (ACP) and OpenCode on my PC run an agent *on* the computer; this lets Chronicle's own assistant reach the computer's files. `scripts/pc-files.py` (Python 3.8+, standard library only) shares only the folders named on its command line, behind a secret it prints (or `--secret-stdin`): list, stat, read in pieces, search by name and text, and – only when started with `--write` – save (to a temporary file, then swapped in; folders made as needed). It never deletes. Every path is resolved and must stay inside a shared folder, so `..` and links pointing out of it are refused; names starting with a dot (.git, .env, .ssh) are hidden and refused unless `--dotfiles`. A wrong secret waits half a second. In the app, Settings › Connections › **Files on my PC** checks the computer (`/health`) before keeping it and shows what it shares and whether it allows saving; each computer can be paused or removed. While one is connected and not paused the assistant gets `pc_list`, `pc_search`, `pc_read`, `pc_import` (into /workspace, up to 300 files / 80 MB) and `pc_write` (from text or a workspace file, read back and compared). `pc_write` follows the chat's mode like the phone folder: Review asks the user before each save (there is no staging: the file is on another machine), Auto saves, Read-only refuses; helpers never get it, plan mode counts it (and `pc_import`) as a change, and Settings › Permissions has a rule for it. Claude Code chats get the same tools through Chronicle's MCP server. The secret is kept in the Android Keystore with the other keys, left out of ordinary backups (a keyless restore keeps the one on the phone) and carried by Export everything. Requests go through the native HTTP client, so a plain `http://` address on the local network works from the app.
224. **"Go to the files folder and check the video with ffmpeg" took 25 steps and failed (owner, screenshots).** Two causes. (1) In Auto/Bypass the linked folder is bound into Linux by its real path when `File.list()` is not null – but with scoped storage a shared folder can list as empty, or list files the app may not open (the assistant found the video "0770, owned by another uid"), so /phone looked mounted and held nothing. The path is now bound only when every name Android's picker sees is in the path's listing and the first file opens; otherwise the folder is mirrored as in Review mode. (2) The mirror skipped files over 32 MB without a word, and phone_import stopped at 80 MB, so a 143 MB video had no way into the shell at all. Now each command's notes name the big files that are not in /phone, and phone_import sends a file too big for the workspace (or any file with `to_shell:true`) into the shell's /phone copy, streamed by Android (`copyIntoShell`, written under a temporary name and renamed; never through the app's memory), remembered as in sync both ways so it is neither copied again nor offered back to the phone. A newer version of such a file on the phone takes the old copy out of /phone. The shell and phone-folder guidance say so, and say not to look for phone files under /storage, /sdcard or /proc.
225. **"Send me the image" – the assistant could not (owner).** Nothing let a reply carry a picture: view_images is for the model to look at, and a file path in the text was all the user got. `show_image` (with the workspace tools) takes up to 8 paths – a /workspace file, `/phone/<path>` in the linked phone folder, or an absolute path in the Linux shell – shrinks each to at most 1600 px (PNG and GIF stay PNG for transparency, others JPEG 0.85) and puts them under the reply, tap to enlarge and save, with an optional caption. They are kept in the tool call's display, so they stay with the chat; the model is only told what was shown (no image goes to it, no tokens). The system prompt says to use it when the user wants to see a picture, and never to claim it cannot. Claude Code chats get it too (Chronicle runs the tool and puts the pictures under that reply); helper agents do not, since only the main reply is on screen.
226. **A Claude Code chat "just stuck" – dots for minutes after an edited message, while Claude Code in Linux worked (owner, screenshot).** An edit or retry in a Claude Code chat means a new session: the app closes the old one, syncs the chat's folder into Linux, opens a session and sends the whole chat so far as context. None of those steps said anything on screen or had a time limit, so any one of them stalling looked like endless dots, and nobody could tell which. Now each step says what it is doing under the dots (starting Claude Code, connecting, syncing this chat's files, picking up / starting a session – "the chat changed … with the chat so far"), and each has a time limit (60–180 s) after which the reply ends with the step's name, instead of spinning. Once the message is sent there is no limit (long silent work is real), but after two minutes without a word from Claude Code the reply says so and points at ⏹ Stop; the note goes away as soon as something arrives. The exact step that stalled in the owner's chat is not known yet: the next time, the note will say.
227. **Out of Anthropic credits (owner: "what happens if I am using the API and it runs out?").** Anthropic refuses every request with HTTP 400 "Your credit balance is too low…" until the account is topped up; nothing is billed past zero unless auto-reload is on in the Console. The app showed that raw. Now the reply says "💳 Your Anthropic credits ran out." with Anthropic's own words after it, and two buttons under it: Open Billing (platform.claude.com › Billing in the phone's browser – the app holds no Console sign-in, see 226's discussion with the owner) and Another model (the message menu's "retry with another model", on a model that is not this one). Steps an agent finished before the refusal stay, and ▶ Resume goes on from them after a top-up. No credit balance is read anywhere: no API or Claude Code output reports it (checked: Admin API, Usage and Cost API, Claude Code /usage, statusline and JSON output).
228. **The 📎 menu stuck in the middle of the screen (owner, screenshots).** With the keyboard open, tapping 📎 closes the keyboard; the menu had been placed once, above where the button was at that moment (halfway up), and stayed there when the message box dropped to the bottom. The 📎 and tools menus are now placed again whenever the screen size changes while they are open (window and visualViewport resize, and once more after the keyboard has settled), always just above their button.
229. **Take a photo or record a video from the 📎 menu (owner).** Both open the phone's own camera app, as take_photo does, so the app still declares no CAMERA permission. A photo comes back as a JPEG, is shrunk to at most 1600 px (a phone photo is often over the 10 MB attachment limit) and is attached like a picked picture. A video cannot be an attachment (too big, and binary files are refused), so Android moves the recorded file straight into the chat's folder (shell storage work/<chat>/videos/, the shell's /workspace/videos/ – never through the app's memory), and the message carries a short note instead: the file's name, size and path, and to use ffprobe/ffmpeg in the shell; without Linux set up it says that is needed. Some camera apps ignore the place given for a video and return their own: it is copied from there. The items show only where the camera call exists (the Android app).
230. **PC connection: a QR code, full control and auto start (owner).** pc-files.py (still standard library only) now:
- prints a QR code of `chronicle://pc?u=<address>&s=<secret>&n=<computer name>` in the terminal. The encoder is written into the script: byte mode, error correction L, versions 1–6, up to 134 characters, mask chosen by the usual penalty rules. A test decodes its output with jsQR. `--qr-invert` is for light terminals, `--no-qr` turns it off.
- has `--full`: full control as the user. It reaches every file by absolute path (/home/you/x, C:/Users/you/x), hidden ones included, with reading and saving, and `/exec` runs a command in the user's shell (cwd, timeout of at most 600 s, output capped at 200 KB, and each command is printed in the PC's log). With `--full` and no folders it shares the home folder by name.
- has `--autostart`: the settings, including the secret, are saved in ~/.config/chronicle-pc/config.json (%APPDATA%\chronicle-pc on Windows; 0600). The script copies itself there, so moving the download does not break it. It starts at log-in through the Windows Startup folder (pythonw, no window), a macOS LaunchAgent, or a systemd user service (falling back to the desktop's autostart), and it starts in the background now. Running it again keeps the same secret, so the phone stays paired. `--show-qr` shows the pairing again, `--stop` stops the background copy, `--no-autostart` undoes it all.

In the app, Settings › Connections › Files on my PC has 📷 Scan the QR. That is a photo from the camera app (no CAMERA permission), read by the WebView's BarcodeDetector when it has one, else jsQR. A pasted chronicle://pc link works in the address box too, and so does the link opened from outside the app (the phone's camera app), but that one is asked about first, since any app or page could send one. The same computer again (same address, new secret) is updated, not added twice. A computer with full control is labelled ⚠ FULL CONTROL, and its own tool `pc_shell` runs commands: Review asks before each command (showing it and its folder), Auto/Bypass run it, Read-only refuses. Plan mode counts it as a change, helpers never get it, Settings › Permissions has a rule for it, and Claude Code chats get it through Chronicle's MCP server. pc_* paths may be absolute on such a computer.
231. **No console windows from pc-files.py on Windows (owner).** Started by hand it lives in its cmd window (closing it stops sharing); with --autostart it has none. Two places still flashed one: the Startup entry was a .cmd (a console window at every log-in) – now a .vbs that starts pythonw hidden (an earlier .cmd is removed) – and each pc_shell command started from the windowless background copy opened its own console – now CREATE_NO_WINDOW.
232. **The background copy opened a console window on the owner's PC, and closing it stopped sharing (screenshot).** It was started with Popen(python, DETACHED_PROCESS | CREATE_NO_WINDOW); with their Python (from AppData, under Windows 11's Terminal) a console appeared anyway. Now it is started exactly as at log-in: wscript.exe runs the Startup .vbs, which starts Python with window style 0 (hidden) – hidden whichever python.exe or pythonw.exe it is. pythonw is also looked for next to the base install (a venv) and on PATH.
233. **The agent's own report on the PC tools (owner shared it: "Simular's tool design vs my Windows harness").** The findings that were Chronicle's, fixed:
- F11, a long command reported as a dead link. pc_shell waits about 20 s; a command still running then goes on as a job, and the agent gets its id and the output so far. The new pc_job waits (up to 25 s a call), reads or kills it. Output goes to files on the PC, a timeout (default 10 min, at most 6 h) kills the whole process tree, and jobs are kept for an hour after they end. A request that times out on a command says it may still be running, not that the computer is gone.
- F8, listing capped with no depth. pc_list takes `depth` and `max` (up to 20 000).
- pc_read numbers its lines and reads from `start_line` (`max_lines`).
- pc_write can `append`.
- "What am I about to touch" (the Notepad kill). A kill (taskkill, Stop-Process, kill, pkill, killall), a delete (rm, del, rd, Remove-Item…), shutdown or format is first previewed on the PC (/preview: the matching processes with pid and window title, or the matching files with sizes and how much is inside folders). If it would hit more than one thing it is not run; the agent gets the list and must narrow it (a pid, one file) or call again with confirm: true. Such a command is also asked about in Auto, with the list (Review asks before every command anyway); Bypass asks nothing, but the confirm step stays.

Not done yet: the GUI layer the agent built for itself (pctl.ps1: screenshots, windows, UI Automation tree, OCR, clicking with evidence, validated plans). That is a separate, larger addition.
234. **A Claude Code chat "said something changed" and sent the whole chat again after ~10 idle minutes (owner).** Nothing in the chat had changed. The app's note named "the chat changed" for every reason a new session starts, and the likely real one was a restart. After a while in the background Android stops the app's Linux, and Claude Code with it; the next message starts it again. The new connection did not know the session and tried only session/load (which claude-agent-acp may not offer), so it fell back to a new session with everything. Also, the "is Claude Code still running" check was a single 4 s try, so a phone slow to wake could have Claude Code restarted needlessly, which ends every open session. Now:
- the check is asked up to 4 times (about 9 s) before a restart, and a restart is logged;
- a session not known to the connection is reopened by session/load, else by ACP session/resume (sessionCapabilities.resume), so the chat goes on with only the new message;
- when a new session does start, the reply says which reason it was in one line, and the error log keeps it: Claude Code restarted and could not reopen the session (with the agent's error, or that this Claude Code cannot reopen sessions), the persona or prompt changed, the folder, tools or MCP servers changed, or the chat itself changed (an edit, a retry, a swipe, a deleted message).

The fake agent keeps sessions in a file when the test asks (FAKE_ACP_STORE), as Claude Code keeps them on disk.
235. **The real reason, once 234 named it: "this chat's folder, tools or MCP servers changed" after every restart (owner, screenshots).** The session's setup fingerprint included the address of Chronicle's own MCP server, and that address carries the bridge's port (a free port, new at every start) and a handle made new in every app run. So every restart of Claude Code or the app looked like a changed MCP server and threw a good session away. Now Chronicle's server counts by its name only; a reopened session is handed its new address in session/load or resume. The tools are sorted, so a different order is no change. The fingerprint keeps the folder, tools and servers apart, so the reason names which one changed. A fingerprint saved in the old one-piece form is accepted once when the persona is the same, so updating the app costs no new session. A test with Chronicle's tools on (so its server is in the session) fails on the old code and passes now.
236. **235's one-time acceptance of old records did not work (owner: "still says this", naming all three).** The old one-piece fingerprint is "length:first 64 chars…last 64 chars" of "folder|tools|servers", so it contains "|" itself, and 235 told the two forms apart by "|". Every chat saved before 235 was read as the new form, compared piece by piece against unrelated text, and restarted once with "folder and tools and MCP servers changed". The new form is now marked "v2:", and anything without the mark is accepted once when the persona is the same. A test seeds such a record: it fails on 235's code and passes now.
237. **"Claude models don't show up in roleplay – both sub and API" (owner).** The API ones were in a roleplay's list under All, but the Claude chip listed only Claude Code, which is off in roleplay and group chats, so in a roleplay the chip vanished and Claude seemed missing. The chip now lists every Claude: Claude Code (where it is allowed) under its heading, then Claude models from the providers (any model whose id is claude-… or …/claude-…, e.g. an Anthropic key or OpenRouter) under "Claude from your providers". So in a roleplay it is there with the API models. Claude Code itself stays off in roleplay: a roleplay reply is built fresh for each message (card, matching lorebook and world-info entries, author's note, examples, group rules), while Claude Code keeps one long coding-agent session that gets the character only when it starts. Allowing it in one-on-one roleplay (with the lorebook hits and author's note sent along each turn) is offered to the owner as a separate change.
238. **Claude Code in one-on-one roleplays (owner: "yeah sure", after 237).** Claude Code keeps one long session, so the roleplay prompt is split the way this app's own prompt already is.
- **When the session starts** it gets the parts that stay the same: the main prompt (the preset's, or the card's system prompt), the card's description, personality and scenario, your persona, and the example dialogue, built by the same code as for any model. Framing comes first: it plays the character, writes only the character's reply, never mentions tools or instructions, and uses tools only when asked for something outside the story. What changes as the story goes is left out: world info, story memory, memories, recall and the scene sheet. Otherwise each change would start a new session and send the whole chat again.
- **Each message carries a "[Roleplay context for this reply]" block** with the world-info entries the last messages trigger, the card's depth prompt, the author's note, the preset's note and the post-history instructions, then what the user wrote.

The model picker lists Claude Code in one-on-one roleplays (group chats still not: one session plays one character). A roleplay is on Claude Code only when it was picked in that chat: it does not follow other chats' last Claude Code pick, and picking it there does not change the default for new chats. The claude_code task tool stays off in roleplay. Not done for Claude Code: the reply clean-up options (no emoji, trim, fix marks), prefill, impersonate and continue. A retry or swipe is a changed chat, so it starts a new session with the chat so far. A test checks the session prompt and the message the fake Claude Code receives.

239. **Speed: typing and taps while a reply streams (owner: "I am noticing slowdowns… let fable do a code review", then "okay go ahead").** A code review found work running on every frame or keystroke that didn't need to. Each fix has an e2e test (tests/e2e/perf.spec.js) that fails on the old code.
- **Streaming redraws.** A reply that is arriving is redrawn at most about 10 times a second (it was every frame). A redraw also waits 150 ms after a key or tap, so it doesn't land on a keystroke. Two exceptions:
  - someone typing non-stop still sees the reply update once a second;
  - a reply that isn't on screen yet appears at once.
- **Tool cards.** The cards on screen have their emoji turned into icons, so their HTML never matched a freshly built card. Every card was replaced, and its icons redrawn, on every frame. Cards are now compared as they were built, so an unchanged card stays the same element. A call's arguments are also parsed once per change instead of twice per frame.
- **Code boxes.** The box still being written isn't syntax-coloured until its closing ``` arrives. Finished boxes are coloured as before.
- **Composer code check.** It runs once per keystroke (it was 4–5 times), skips the scan when there is no ```, and changes the keyboard settings (autocapitalize, spellcheck) only on entering or leaving a code box. Typing "hello there" touched them 72 times before and 0 times now.
- **Saving a chat.**
  - IndexedDB copies what it stores by itself, so the extra JSON copy is gone. That copy is kept only as the fallback for a value IndexedDB can't copy. The same applies to settings.
  - The chat list is rebuilt only when it is visible (drawer open, or a wide screen), a chat moved or arrived, or a title changed. Otherwise it is marked stale and rebuilt when the drawer opens. The busy spinner and the blue dot work the same way.
  - The save every 8 seconds while a reply runs waits for an idle moment (at most 2 s). Going to the background still saves at once.
- **Icon watcher.** A change record inside reply text or code is dropped in one check instead of node by node.
- **Settings saves are not delayed further.** Typing in Settings is already batched (350 ms). An extra delay could lose a change when the app is closed quickly.

240. **A card with two embedded cards: the first one counts (owner: screenshots of Shishiro Botan and Yozora Mel both showing Ookami Mio's description).** Those Chub PNGs each carry two "chara" cards.
- **First:** the right one ("Mel", Mel's description).
- **Second:** the Mio card the creator forked from, renamed to the fork's title. It is longer.

The app used to keep the longer card, a rule made for Chub's short stub card ("..."), so the forks showed Mio. It now takes the first card, as SillyTavern does, and passes over a stub (no description, first message empty or "..."). Characters already imported this way are fixed with Re-import anyway.

241. **The prompt inspector shows what goes to Claude Code (owner: "I am testing claude on a roleplay. So I am checking if a claude model is really being used", over an inspector that said "soji").** A chat on Claude Code sends through Claude Code's own session. The inspector ignored that. It showed the request the chat would send without Claude Code, built for the roleplay preset's model (Soji), and "Last sent" never recorded a Claude Code turn.
- **Last sent:** what the app actually handed Claude Code. A new session shows its starting prompt (for a roleplay, the character's) plus the message with its roleplay context. A running session shows the message only, with a note that the session keeps its starting prompt. The label is the Claude Code model, e.g. "Claude Code · Default – Opus 4.8".
- **Next reply:** the prompt a session starts with, and the context that goes with your next message.
- **Fixed along the way (from 239):** a reply that has just finished no longer waits behind a slowed-down redraw already queued. It is drawn at once, so a finished reply never shows its "starting…" line for a moment after it ended.

242. **🩺 Timings also measures typing (owner: a screenshot of letters showing up about a second after they were typed, in a long Claude Code chat).** On a long chat (90 messages, ~45K tokens) in a browser slowed 4× to roughly phone speed, each keystroke costs about 30 ms. That is a few ms of the app's code and a few ms of layout and drawing, so the lag could not be reproduced here. With Settings › Data › "🩺 Show timings after each send and while typing" on, the first keys after a pause now start a 6-second trace. Its report lists:
- **Slow keys and taps:** each one that took longer than a frame, with how long it waited before the app got to it and when it reached the screen.
- **Slow frames:** each frame over 100 ms (Long Animation Frames), with the code that ran in it: what started it (a timer, an event, a message from a worker), its function, its place in the file, and its time, forced layout included.
Older WebViews without that API still get the freeze and long-task lists.

243. **Looking for what else makes the app slow (owner: "Check if there are others that can make the app slow").** Measured in a browser slowed 4× to about phone speed.
- **Doing nothing for 60 s** in a long Claude Code chat, with 40 other chats: 0.04 s of script, no Linux commands, two long-polls to the bridge (each waits up to 25 s, so no busy loop).
  - The jobs bar set `hidden` every 1.5 s even when unchanged, a change to the page each time (40 a minute). It now changes only when there is something to change.
- **Common actions:** opening a 200-message chat 39 ms, the side menu with 60 chats 45 ms, Settings 116 ms, the model picker 87 ms, app start 1.3 s.
- **Not reproduced: the typing lag on the phone.** One cause this test cannot show: Claude Code runs on the phone itself, in Linux under proot, which stops at every system call, so it can take the CPU the keyboard and the screen need.
  - The typing report (242) now ends with a verdict: either mostly the app's own code, or the app's code ran fast and the time went elsewhere.
  - When Linux is already running, it also lists the busiest Linux programs over one second, from /proc, two looks 1 s apart. It starts nothing new.
- **Typing traces now start on the first key after a 2-second pause,** never while one is running.

244. **Typing froze after Claude Code replies: the chat's folder was saved whole, even when nothing in it had changed (owner's 🩺 typing report: a key waited 1.8 s; a 1851 ms frame from a setTimeout and a 337 ms one after a database read).** After every Claude Code reply, and after every Chronicle tool it used, the chat's 📁 folder is compared with its folder in Linux (syncWork). The comparison then always saved the folder: 300 ms later, a summary walked every file and every file's bytes were copied into the database, on the thread that draws the screen and takes the keyboard. With a few MB of files that was the freeze.
- **Saved only when the comparison changed something:** a file copied or deleted on either side, a changed record of what each side holds, the list of folders left in Linux, or app copies of node_modules/.git that were dropped. The result says whether it was saved (`saved`).
- **A save that is needed waits while you type:** until 1.5 s after the last key, at most 15 s.
- **Still to do if a big folder that really changes is still slow:** store each file on its own, so that a save writes only what changed.

245. **🩺 Timing history instead of a box over the chat (owner: "The show timings cover most of the screen so I couldn't test it well. Add a timing history").**
- **Every report is kept** on the phone (localStorage, the newest 30), with a one-line summary: how long the worst key or tap waited, the longest freeze, and whether the time was the app's own code. A send with nothing slow says when the message was on screen.
- **Nothing covers the chat.** A report that found something slow says so in a short toast ("🩺 Saved: … – Settings › Data › Timing history"). Otherwise nothing is shown.
- **Settings › Data › 🩺 Timing history** lists them newest first, the newest open. Tap one for the full report. Copy one, Copy all, or Clear.

246. **🩺 Switching chats is its own entry (owner: "It says while typing for all. Most of these are switching sessions").** The owner's history also showed the typing fix (244) working: in every trace, keys reached the screen in 24–32 ms, where one had waited 1.8 s.
- **Opening a chat starts a trace** ("Opening “<title>”", 4 s) that replaces a typing trace still running. It marks each step: header and buttons, messages drawn (with their number), chat list drawn, chat opened, …and on screen. The busiest Linux programs are listed too. The summary line says when the chat was on screen.
- **Only your own key presses start a typing trace.** An `input` event the app makes itself (a snippet, a restored draft) does not.
- **The Linux "load:" line is left out when Android does not allow reading it.** It was printed empty.

247. **🩺 Slow frames say where their timer or database read was started (owner: typing lag again – a 1403 ms frame named only "TimerHandler:setTimeout", after a 194 ms database read).** The browser names no code for a timer when the code waited on it first (`await` a sleep) and did its work after. The folder save from 244 waits while you type, so it is probably not that.
- **While 🩺 is on, each timer and each database request notes the code that started it:** the function's name, and a few frames of the stack where `setTimeout` / `setInterval` was called, or where the database request was made, with the store and the mode.
- **A slow frame is matched to that note** by when its callback began, and the report prints "started from: …". The positions are in the build's minified files, which are kept for each build.
- **Off, nothing is noted.** The timers are wrapped once and pass straight through. The trace's own timers (its heartbeat) are never noted.

248. **Claude Code update notice (owner: "our claude code has no auto updater?", then "update notice would be nice").** Claude Code's own auto-updater stays off: an update cut short under proot left no `claude` at all. The app now says when a newer version is out. Updating stays the card's button: the same install, latest version, checked that `claude --version` runs.
- **When Claude Code's status is read** (a Claude Code chat starting it, the model picker, the card), the app asks the npm registry for `@anthropic-ai/claude-code` latest. It asks at most about once a day (20 h), with the app's own HTTP; nothing runs in Linux. Offline or with no answer, it keeps the last answer and asks again next time.
- **A newer version than the installed one:**
  - The card says "⬆ Update available: X (you have Y)" and its button reads "Update to X".
  - A toast says it once per new version: "Claude Code X is out (you have Y) – Settings › Account & models › Claude Code in Linux › Update".
- **Tests never ask the real registry:** the shared fixture answers 404 unless a test sets its own.

249. **📎 › Video or big file (owner: "the 10 MB. Is this a hard limit?", then "I am showing an AI a video I recorded … The video file is 150mb").** The 10 MB limit of 📎 Attach is a choice, not a wall. An attachment is read whole into the WebView, a PDF is turned into text there, and the file is kept in the chat's folder in the app's database, where every save copies it (244). It stays for attachments. A recorded video (229) already went straight into the chat's Linux folder; a picked one could not.
- **The 📎 menu has "Video or big file (any size)".** Android's file picker, then the file is streamed in 1 MB pieces into the chat's folder in the app's shell storage (`work/<chat>/uploads/`, `FolderPlugin.pickIntoChat`), never through the app's memory. A name already there gets " (2)", " (3)"… Progress is shown as a toast.
- **The message carries a note, not the file:** where it is (uploads/<name>, /workspace/uploads/<name> in the shell, Claude Code's working folder). For a video it also says how to look at it: ffprobe, ffmpeg frames or audio, installing ffmpeg if it is missing.
- **A file this big stays in Linux only:** over the 32 MB mirror limit, it is never copied into the app's database.
- **A file over 10 MB picked with the usual Attach** is refused with where to put it instead.

250. **Claude Code gets the creator tools (owner: a Claude Code chat said "save_persona, save_character, save_lorebook don't exist in this session … If you turn them on for this chat in Chronicle, I can add it straight to the app"; "Is this true?" – "yes").** It was true, except that no switch could turn them on. The Chronicle MCP server offers Claude Code a fixed list (CC_TOOLS), and `ccEnabled` set `creator: false`. Personas were left off when the server was made (166), as a cautious first cut, not for a technical reason.
- **Added to the list:** list_personas, read_persona, save_persona, save_character, edit_persona, save_lorebook, edit_lorebook, read_lorebook, shortcuts. They follow the chat's creator switch (Settings › Tools & agent › Create…, the persona's toolset).
- **Each save asks the user first, as for any model.** The approval sheet shows what is added, and Claude Code waits for the answer; Settings › Permissions applies too.
- **`image` takes a picture the user sent in the chat,** as for other models. The files Claude Code wrote are synced into the chat's folder before every tool call.
- **Not added: manage_mcp.** Claude Code's server list is part of its session, so changing it from inside would start a new session.
- **Found while testing this (a fix to 239):** a streaming reply that had just been drawn whole (not patched) did not record its parts as built, so the next update replaced every tool card once. The parts are now recorded before the icons change them. The redraw test had failed now and then under load because of it.

251. **🩺 A Claude Code reply, step by step (owner: two Claude Code chats messaged right after opening the app – one started a new session for the new tools, the roleplay "waiting on Claude Code" – about two minutes until both answered; "using claude code directly in linux it is fast").** Before Claude Code sees a message, the app:
  1. starts the bridge and Claude Code if they are not running (after an app restart its Linux starts empty);
  2. finds the chat's folder;
  3. connects;
  4. copies the skills (once per app run);
  5. syncs the chat's files;
  6. reopens the chat's session, or starts a new one with the chat so far;
  7. sets the model and effort;
  8. sends.

  Several of these run in Linux under proot, and both chats did them at once on one phone. Claude Code in the terminal is one process that is already running, with none of this before it. Which step took the time cannot be told from here.
- **With 🩺 Timings on, every Claude Code reply adds an entry to the Timing history:** each step with its time since the start and its own duration, when Claude Code's first words came (and how long after sending), the end, and how many other Claude Code replies ran at the same time.
- **The summary line** gives the first words' time and the slowest step, counting Claude Code's own wait for its first words as a step.
- **One cause of this is known:** the new tools (250) changed Claude Code's tool list, which is part of what a session is started with, so that chat started a new session with the whole chat as context. It happens once.

252. **Claude Code chats started over too often, and then with too little of the chat (owner: screenshots – Persona Maker "A new Claude Code session: this chat's persona or its prompt changed" then 4 minutes of quiet; the roleplay Blair "the chat changed since Claude Code last saw it… starting a new session with the chat so far"; "the response on the rp side is bad. It was previously good"; "unusable due to how slow it is when continuing a chat").**
- **A reply stopped before it reached Claude Code no longer counts as the chat changing.** You tap Stop, or a step such as starting Claude Code times out. Its placeholder reply and the message it answered are marked unsent and left out of the fingerprint the session is checked against. That message goes with your next one ("[Earlier message of mine that did not reach you …]"), once, and in a new session it is part of the chat so far. Before, every such stop threw away the session at the next message.
- **A new session gets much more of the chat:** up to ~250,000 characters, the newest kept, where it was 12,000. A long roleplay had been continued from a few pages of its story in one block. Roleplays name the speakers (the user's persona, the character) instead of User/Assistant.
- **"Persona or prompt changed" in Persona Maker was the new creator tools (250):** their names are part of the prompt Claude Code starts with. It happens once per chat.
- **🩺 Timing entries for Claude Code replies (251) are written when the reply ends,** including when it is stopped or fails. A reply still running has none yet.

253. **Retry (and editing your last message) forks the Claude Code session instead of starting over (owner: "I was the one who regenerate the rp chat because the reply was so bad").** A retry counted as "the chat changed", so the session was thrown away. The new one got a copy of the chat as one block of text, cut to 12,000 characters before 252. Each regenerate gave Claude Code less of the story.
- **The ACP way, as claude-agent-acp 0.112 offers it.** The app says it supports session cursors (`clientCapabilities.session.cursors`), and Claude Code then announces a cursor before each prompt it stores (`cursor_update` with the fork capability). The app keeps it on the user message, with the fingerprint of the chat before that message.
- **When only that last message's turn changed** (its reply asked again or swiped, the message edited): the chat before it is as it was, and the message has a cursor. The app calls `session/fork` at that cursor, closes the old session, and sends the message into the copy. The story goes on as real turns.
- **Otherwise, as before:** a new session with the chat so far. That covers an older message changed, the first message (it has no cursor), an adapter without fork or cursors, and a fork that fails.
- **Not used: `_session/rewind`.** The adapter offers it only to Anthropic's own client, and the app does not pass itself off as that.
- **Tests:** the fake agent announces cursors to a client that declares them and answers session/fork with the history before the cursor.

254. **Review of a blind test (another model's ten commits) and a blind code review by a second model; Claude Code reliability and speed (owner: "Check out the new push", "try doing a blind check … where it doesn't read the decision file", "Start with what you recommend").** The ten commits are kept, with the parts below fixed. Their good changes:
  - a permission question no longer holds up every chat's stream;
  - a question only goes to the chat that owns its session;
  - a deleted chat's handle goes with it;
  - the reply is rebuilt once per burst of chunks;
  - localPath runs off the plugin thread;
  - a busy Linux no longer reads as not installed;
  - a chat's dead session is picked up when it is shown;
  - "Not installed yet." no longer shows for an installed Claude Code (a slip of 248).
- **The bridge read Claude Code's output one byte per system call.** The pipe is unbuffered (bufsize=0, for stdin), and a raw readline reads byte by byte: 506 reads for a 401-byte line, each one trapped by proot on the phone. It now reads through a 64 KB buffer.
- **A new connection to a bridge that had dropped old events was told "reset", closed, and the next one again.** That lasted until the bridge was restarted.
  - `/health` gives the bridge's current end and its run id. A new client starts reading there, so it is never handed earlier clients' events (old answers, old permission questions).
  - A reader really behind, or ahead (another run), is told to reset. Every answer names the run, and a client that sees another run fails with "the bridge was restarted".
  - An older bridge says nothing, and the client starts from 0 as before.
- **A turn stopped before it reached Claude Code costs no new session again (252).** The ten commits had made the fingerprint count the unsent message, so the next one found the chat "changed". The fingerprint leaves out every message that never reached the session.
- **A message is "sent" once the bridge has taken it.** Before, it was when Claude Code's turn ended, so an error mid-turn marked a message Claude Code had seen as unsent, and it was sent twice. The chat-before fingerprint used for a fork is taken then too. The POST timeout is 45 s; it was 15.
- **Before Claude Code is restarted for not answering (2 tries), Linux is asked whether the bridge is alive.** Alive: up to 12 s more. Still silent with other Claude Code replies running: only this send fails ("too busy … try again when the other chat's reply is done"), and they go on. A restart ends every session.
- **A send waits for a pick-up of its session already started when the chat was shown,** instead of a second session/load beside it.
- **The end of a Claude Code reply no longer waits on bringing its files into the chat.** That sync runs after the reply is done, with a 3-minute limit; a stuck one is logged. Before, the reply stayed "writing" and Stop did nothing.
- **The answer to a permission question is retried (4 tries).** One that never arrives is said, in the error log and a toast, instead of the agent waiting for good.
- **A non-JSON answer from /events (a captive portal's page) is waited on like a bridge that does not answer,** not polled back to back.
- **A queued message that drains gives the box back as soon as it is in the chat.** Before, what you typed and attached during its (Claude Code) reply was put back to the old draft when the reply ended, and the drain flag stayed set the whole time.

255. **A second Retry went back to a new session (owner: "The first regeneration it worked, it gone back to the last message. The second regenerate, new session now").** claude-agent-acp anchors a live prompt's cursor after the last thing it has shown the client. A forked session, or one resumed without a replay, has shown nothing, so its first prompt gets no cursor. The re-sent message's cursor had been cleared when it was sent, so the next Retry had nothing to fork from.
- **The cursor is kept with the session it belongs to (`acpCursorSid`)** until a turn announces a new one. A Retry after a fork forks the original session again at the same point. That session is closed, but the adapter forks from its stored history.
- **The fake agent now announces no cursor for the first prompt of a forked session,** as the adapter, and the e2e test retries twice.

256. **Blind code review, build 2 (owner: "go ahead"): saves that fail, a double tap, a stuck Claude Code job, another chat's usage, file writes that lose a file, keys outside the keystore, and the streaming redraw.** Each one below has a test that fails without the fix.
- **A save that the browser aborts (the phone out of storage) is said, not lost in silence.** IndexedDB ends a full transaction with `abort`, not `error`, and the save's promise never settled. It now fails with "is the phone out of storage?", and a chat or workspace save that fails shows "⚠️ Could not save your changes: …". A chat's save no longer throws on to the caller.
- **A double tap on Send sends once.** With an attachment, the second tap got in while the first was still reading the file, and both sent. A send under way now holds the button, and a send whose chat was switched away before it was put in says "Not sent: you switched chats" rather than landing in the other chat.
- **A Claude Code job (ask_model in a chat with Claude Code) that never answers ends after 5 minutes** with a timeout error; before, it kept the job "running" for good.
- **Tool calls that touch no files no longer bring the workspace in and out of Linux** (two syncs per call, before and after).
- **Token usage goes to the chat that ran the reply.** With two replies running, the one in the background wrote its usage and context chip into the chat on screen.
- **Writing a file in Linux no longer deletes it first.** The new file is renamed over the old one; only when that fails (a folder in the way) is the old one removed. Before, a failure between the two steps lost the file.
- **A PC agent's secret, an MCP server's sign-in (access and refresh token) and a phone-run MCP server's bridge secret are kept in the Android Keystore** with the other keys, not in the plain settings. Older settings that still hold them are moved on the next start.
- **While a reply streams, its earlier rounds' text and finished tool cards are built once and copied after that.** Before, every update (about ten a second) ran the markdown and code colouring again for the whole reply. They are kept per message by place and checked against what they were built from: a Claude Code reply's rounds are new objects on every update. A finished reply is built fresh.

257. **Going back further than the last reply in a Claude Code chat (owner: "it can regenerate one new reply. Can it be applied to past replies? the ai reply and my reply?").** Each of your messages keeps the point in the session just before it (253, 255), so this needs no new mechanism.
- **Retry on an older reply** already forked there: the later messages go to the old version (swipe ‹), so the message that reply answered is the last one again, with its point. It now has a test.
- **Editing a message of yours (an older one, or the last) started a new session.** The edit makes a new message, and the point was not carried over to it. It is now: the chat before the message is the same, so the edited message forks the session there, with the turns before it. The later turns stay with the old version.
- **Not covered: editing the text of Claude Code's own reply.** The session cannot be told it said something else, so the next message still starts a new session with the chat as text.

258. **A blind performance review at scale, round A (owner: "Make a blind review for this… many files in a workspace of multiple chats, linux has many files, lots of agent chats 100+, agent chats with many context, some folders with chats inside… switch between pages, typing, concurrent sessions"; then "Do your recommendations… do all rounds").**
- **The review.** Three reviewers who did not read this file. One drove the built app with its CPU slowed four times: 164 chats (68 MB), long agent and Claude Code chats, folders, 3,200 workspace files, a Linux of 3,000 files, and four replies streaming at once. Two read the code for files and for the interface at that scale.
- **What held up:** typing when idle stays at 24–29 ms in any chat; background replies keep the screen 5% busy; nothing grows over 100+ chat switches.
- **A long Claude Code turn froze the screen for 3–5 s per update.** After each update every tool output box had its scroll position read and set back, also inside folded cards, and each one made the browser lay out the hidden output. Now only boxes on view that you scrolled are kept, matched by their card.
- **The streaming cache (256) compared too much.** A card's output is no longer turned into text, and a "N steps" box is no longer read back as HTML on every update: it is told apart by its cards' build numbers.
- **Opening a chat took 0.55–0.97 s on a long one:**
  - The list was drawn two or three times; it is drawn once now, at the end.
  - A date formatter was made per row and per message time; there is one per kind now.
  - A folder opens and shuts by adding or removing its own rows.
- **Building a prompt went over every old tool result again on every request and every chat opened.** Each trimmed result is kept, keyed by its text. A call's signature and file changes are worked out once per call.
- **The request was hashed whole for the cache comparison (199).** A long message's text is now hashed once. The timing tool's label, which turned the whole prompt into text, is only made while a timing runs. The prompt inspector keeps the newest 24 chats' prompts, not one per chat used.
- **A reply being written is no longer saved with its whole chat every 8 s.** The chat is saved whole once per run, then only the reply, as a record of its own. On the next start a reply the app did not live to save with its chat is put back into it, marked cut off as before (172), and the record goes once the chat is saved after its run.
- **Settings › Data › Storage froze for about 3 s.** It now sizes chats by walking them (no text made, a few at a time), and files from the workspace index, instead of reading every chat and every file.
- **Searches:**
  - The drawer search keeps each message's lower-case text instead of making it again for every message on each key.
  - A file search in a chat shows the first 200 matches.
  - A thumbnail's picture is made when it comes near the screen.
- **Pictures shown in the app kept a full copy of their file for the whole session.** The newest 150 addresses are kept; older ones are let go.
- **Smart memory's background pass went over every message of every chat every 30 s**, and read every chat's index, with nothing to do. A chat whose index is complete is passed over until it changes, and each message's indexed text and key are worked out once.
- **Left for the next rounds:** a workspace saved as one record, two folder walks per tool call, phone-folder listing, build folders copied out of Linux (round B); all chats loaded at start (round C).

259. **The blind review at scale, round B: chat files, Linux and phone folders.**
- **A chat's workspace was one database record holding every file's bytes, written whole after each change.** That was the whole chat's files (and up to 60 MB of undo copies) once per write burst, per running chat, on the screen's thread.
  - Now each file is its own record, keyed by chat and path, and the undo copies (checkpoints) are one more record.
  - A save writes the files that changed since the last save (a file is replaced, never edited in place, so it is told apart by the object), the removed ones, the small record, and the checkpoints only when they changed.
  - A workspace saved the old way is read as it is and saved apart from its first save on; a backup, a fork and a restore write it whole as before.
- **Every workspace opened stayed in memory for the whole session, twice.** The newest six used are kept. One on screen, running, saving or in the Python sandbox is never let go; a workspace let go is read again when it is needed.
- **Each sync with Linux walked the chat's folder twice:** once natively for the modes, then from JavaScript one call per folder. The native walk now gives each file's size and time too, the folders left out and whether it stopped early, so a listing is one call. An older native build is walked as before.
- **Caches a tool makes in the chat's folder now stay in Linux,** like `node_modules` and `.git`: `.venv`, `venv`, `__pycache__`, `.next`, `.cache`, `.gradle`, `.tox`, `.mypy_cache`, `.pytest_cache`, `target`. `dist` and `build` are still brought in: people open what they build.
- **Listing a linked phone folder asked Android five or six times per file, and found each path by listing and naming every sibling on the way.**
  - It ran on the one thread every plugin call shares, so a big folder held up every chat's file and shell calls.
  - It now runs on its own thread, with one query per folder that gives every child's name, type, size and time.
  - A provider that does not answer that query is listed the old way.
- **Tests:**
  - IndexedDB is at version 4 (the file records), so tests open it without a version.
  - The test bridges a killed run leaves behind now go before a run: a test whose port was still taken sat on "starting Claude Code…" until it timed out, which is what made ccretry look flaky.
- **Not tested on a phone:** the folder query (no Android device here; it compiles, and the old way is the fallback), and the native walk's sizes and times (unit-tested against a stand-in).

260. **The blind review at scale, round C: chats read at start without their messages.** At start every chat was read whole, every message and tool output of every chat, in one go: 2.2 s to start at 164 chats (68 MB), one task of about a second, and 3.8–6 s at twice that (measured with the CPU slowed four times).
- **A chat's messages are now a record of their own,** keyed by the chat's id. Its record keeps the rest: title, times, settings, schedules.
- **At start only the records are read,** so the list shows at once. A chat's messages are read when it is opened (or its menu is), and the others a chat at a time while the app is idle, newest first.
- **A chat whose messages are not read yet** reads as an empty list that cannot be changed, so code that tries fails at once instead of losing anything. Saving it writes only its record (a pin, a rename, a schedule), and its stored messages stay as they were.
- **What needs other chats' messages waits for them:**
  - the search across chats (it searches what it has, and again when all are read), the agent's chat search and chat reading, and the Storage page;
  - scheduled messages, resumed replies, writing first, and smart memory's index all start once every chat is read;
  - a quiet task, a recipe and a notification reply read their chat first.
- **Older chats, and what a closed reply leaves behind:**
  - A chat saved by an earlier version (messages in its record) is read whole as before, and saved apart in the background.
  - A reply saved on its own while it ran (258) and the "cut off" marking (172) are applied when the chat's messages are read.
- **Memory:** every chat's messages are still in memory once read, but no longer all at once at start. Only the start-up freeze is fixed; keeping chats out of memory would need the code that reads other chats' messages to wait for them everywhere, which is too much to change safely in one go.
- **Tests:** a helper gives a chat as saved, with its messages, for the tests that read the database.

261. **An AI tool for roleplay presets (owner: "ai tool to see roleplay presets, edit them, create new ones, remove").** `roleplay_presets` is a creator tool: in the creator group, for Claude Code too (250). Its actions:
- **list:** the presets, with Standard and which one is the default.
- **read:** a preset's fields, and which it leaves to Standard. "Standard" reads the Roleplay page's own settings.
- **create:** a new one as a copy of Standard (the default), another preset or one of the starters, with fields set or edited, and optionally made the default.
- **edit:**
  - set whole fields (name, model, effort, samplers, the prompts, the author's note and its depth and role, prefill, impersonate, names in front);
  - make exact text edits inside a prompt, as edit_persona does (a field the preset does not set yet is edited from Standard's text);
  - clear a field with "", so it follows Standard again;
  - make it the default, or stop it being the default.
- **delete:** chats that used it go back to the default.
- **Checks:** create, edit and delete are asked first, and are blocked in plan mode like other writes. Values are checked:
  - a sampler must be within its range;
  - an unknown field says which fields there are;
  - text that is not found, or found more than once, says so;
  - a name two presets share asks for the id.
- **Standard is read but not changed here:** it is the Roleplay page's own settings.
- The logic is plain functions over the settings (planPresetChange), unit-tested; the app asks you, then saves the list and refreshes the presets page and the chat's preset chip.

262. **The 📎 menu: one item for any file, no prompt tools, and back after the camera (owner: "Remove here the prompt test and inspect prompt. You should combine video or big file to attach a file. When pressing take a photo or record a video the back button exits the app").**
- **Prompt test and Inspect the prompt are no longer in the 📎 menu.** They stay in the chat's ⋮ menu.
- **"Video or big file (any size)" is part of "Attach a file or image".** On the phone that item opens Android's own picker, and several files can be picked at once:
  - A file up to the 10 MB attachment limit comes back to the app and is attached as before; a picture stays a picture.
  - A bigger one (a video, a big archive) is copied by Android into the chat's folder in Linux, a megabyte at a time and never through the app's memory, with its progress (249). The message says where it is.
  - In a browser it is the browser's picker as before, and a big file is refused, saying the phone takes any size.
- **Back after the camera:**
  - Many camera apps (and some pickers) close as the back key goes down, and the key's release then reached Chronicle as its own back press. With nothing open to close, that put the app away, so "back" from the camera seemed to leave the app.
  - A back press within 0.7 s of Chronicle coming back to the front is now ignored.
- **Not tested on a phone:** the new picker (it compiles; the tests use a stand-in for it) and the back-button timing (it needs a real camera app).

263. **Back from the camera still left the app (owner: "camera and video still doesn't work with back button. The camera has a small X button so that works to go back but video has no X button").** 262 guessed wrong. A back press that closed the camera cannot reach Chronicle: Android only treats back as back in the window where the key went down.
- **What happens:** the X closes the camera (finish) and Chronicle shows again, but back does not. That fits a camera app that answers back by sending its task to the background, to stay quick to open. It ran in Chronicle's task, so Chronicle went with it, to the home screen.
- **The camera now runs in a task of its own** (new task, new document). Back sends only the camera away, and Android shows Chronicle again.
- **No result comes back from a camera started that way:**
  - When Chronicle is back in front, the photo or video is taken from the file the camera was given; an empty file is "nothing was recorded", as before.
  - A camera app that keeps a video in its own gallery instead: the newest video since it opened is taken from the gallery. That needs "All files" access; without it, nothing is attached.
- **The 0.7 s guard from 262 stays;** it does no harm.
- **Not tested on a phone:** no Android device here. It compiles, and the app's camera tests use a stand-in for the camera.

264. **The video camera opened as the photo camera, and no toast after a recording (owner: "remove this toast… pressing back on camera and then selecting video. It will show the camera instead of the video recorder").**
- **Why the photo camera came back:** a camera sent to the background by its back button (263) stays alive, and a camera app that keeps one screen brought that screen back for the next request, video or not.
- **The fix:** the camera's task is now cleared whenever Chronicle opens it, so it starts afresh with what is asked.
- **No more toast after a recording:** "Recorded … – it is in this chat's folder" is gone. The chip in the message box already shows the video.
- **Not tested on a phone:** the clearing of the camera's task (it compiles; the camera tests use a stand-in for it).

265. **A stronger persona tool (owner: "make persona tool stronger… the AI said it can only change its description and not its greetings or alternate greetings").**
- **The cause:** a roleplay persona that is not a full card keeps its greeting (and extra greetings) in a small card of its own. edit_persona treated it as a chat persona, which had only name, description, prompt and emoji, and read_persona did not show its greetings, so the assistant could not see or change them.
- **Now, for every persona:**
  - read_persona shows its greeting, its extra greetings and whether it is for roleplay;
  - edit_persona can set or edit the greeting (exact text edits, like the other fields), set the extra greetings whole, or add and remove some by number;
  - a number that is not there says how many there are.
- **For a character (a full card):** the character's note (depth prompt) can be set or edited as text; its depth and role stay as they were, or are the usual ones (depth 4, system) for a new one.
- **The picture:** edit_persona takes `image` like save_character, so a picture the user sent becomes the persona's or character's picture.
- **The question asked before a change** shows the new greeting in full, since it is what the chats will open with.
- **The tool's description** says all this, so the assistant knows it can.

266. **The assistant can see a persona's picture (owner: "also add that it can see persona image card").** read_persona takes `picture: true`:
- **What it returns:** the persona's full card art, or its avatar picture when there is no card art, shrunk the way view_images shrinks pictures.
- **Who sees it:**
  - A model that can see pictures gets the picture itself after the result. Claude Code gets it as an image in the MCP answer.
  - For one that cannot, a vision model describes it (appearance, clothing, colours, pose, mood, style), as view_images does.
  - A persona with only an emoji avatar says so.
- **Uses:** describing the character, writing a greeting or description that fits the picture, or comparing it with a new picture before edit_persona's `image` replaces it.

267. **"Use Claude Opus" (owner: "when I ask a model to use a claude model it will say it doesn't have that model. I need to say to use delegate on that model and only then will delegate say that model doesn't exist but it can use this model, same name but it has some id value").**
- **Two causes:**
  - Nothing told the chat's model that a model the user names is reached through delegate, so it answered that it did not have it.
  - delegate took only an exact id or exact name. The model passed what it knew ("Claude Opus 5.5", or the bare API id "claude-opus-5-5"), and the user's id for it is provider-prefixed ("anthropic:claude-opus-5-5"). It was refused with a list that held that very model. With 40 models or fewer, the tool's parameter was also a fixed list of ids, which some providers enforce before the app sees the call.
- **Now (findModel), a model is found by any of:**
  - its exact id, or its name in any case;
  - its id without the provider in front;
  - the id or name with spaces, dots and dashes ignored;
  - words that fit that one model only ("haiku", "opus 5.5").
- **When it is not found:** words that fit several give them as "name → id" to pick from; a model that is not there is refused as before, listing the near ones as "name → id".
- **Where it applies:** delegate and Claude Code's ask_model. The model parameter has no fixed list any more; the list of the user's models stays in its description.
- **The chat's model is told:** when the user asks for another model by name, call delegate with it, never say it does not have it before trying, and say which model answered.

268. **The browser says what it refused to load from the local network (blind review, round 1).** Before, a local address was blocked without a word: a link to one did nothing, a frame from one was an empty box, and the element list told the model to take a screenshot and click inside it. The block was also checked only on the typed address, so a name that points to a local address (router.lan, a vendor's name for its router) got through. Now:
- **Names are looked up too.** The phone's browser resolves a name off the screen's thread and refuses it when it points to a local address. Each answer is kept for a minute.
- **Each refusal is noted:** a page, a frame or file, or a link, plus the address it went to. The next status reports these notes, once.
- **The model is told after the action:** "[Not loaded – the app blocks local-network addresses, so nothing was sent to them: …]".
- **The element list marks a local frame** as "NOT LOADED: the app blocks local-network addresses … nothing inside to read or click", instead of "another site … click inside it".

269. **Tool results that sent the model the wrong way (blind review, round 1).**
- **PC jobs:**
  - A job's timeout now ends it on the PC even when nobody asks about it again. Before, it was checked only on a look.
  - The phone names the job (a random id), so a request sent again after its answer was lost runs nothing twice.
  - A timed-out answer names the job and says not to run the command again to find out.
  - A running job says when its timeout will stop it. A stopped one says it ran past its timeout and suggests a bigger timeout_s.
  - `pc_job` action `list` shows every job kept on the PC; this needs pc-files.py version 4, and an older one is told to update.
  - pc_job no longer counts as a repeat in the loop guard.
- **shell_job:** an id from the job script (`job run`) gets "follow it there: job out <id>" instead of only "No job". The shell tool no longer says that a command started with & can be followed with shell_job.
- **pc_read past 4 MB:**
  - Lines are read in 4 MB parts, up to 32 MB in.
  - `tail_lines` shows the end of a big log.
  - `offset` (bytes) reads a part from the middle, and its "more after byte N" note gives the next offset.
  - A line that is not there says how many lines there are. A line past the reach says to use tail_lines or offset. Before, it said "has no line N" whenever the line was not in the first 4 MB.
- **load_tools list:**
  - The app's own tools come first, then the rest with their one-line description while they fit.
  - After that come names only, and finally "… and N more – use a query".
  - Before, the list was cut at 9,000 characters, so calendar or claude_code could be lost behind a hundred MCP tools.
- **delegate and Claude Code models:** a model that only the user's Claude Code has is answered with "give the task to the claude_code tool instead, with model …". For a Claude-like name that matches no model, Claude Code's choices are listed.
- **browser console:** the result says it holds what the app's catcher saw in this page. Messages logged before it started, or inside a frame from another site, are missing, so an empty list is not proof of a clean page.
- **Repeated calls left out of the prompt:** an older result is no longer left out for the newer one when the call reads state that changes: shell, shell_job, pc_shell, pc_job, Python, scripts, the browser, page previews, phone status, Claude Code, fetch_url or web search. A git status before and after a commit was stubbed as "its newer result is further down".
- **Shortened arguments of a failed call:** these now say "[shortened here to save room: N more characters were sent in this call]". Before, they said "… left out – this call failed", which read as the reason it failed.
- **doctor:**
  - The Linux script says which network failure it was: name not found, could not connect, timed out, TLS, or the connection broke off.
  - A site that answers with an error page counts as reached.
  - Before, every failure was "BLOCKED".
  - The app's network row says it covers the app's own requests only, and that local-network addresses are refused by those tools.

270. **Gaps a normal user would hit (blind review, round 2).**
- **Attachments:**
  - A big attached PDF also gets its text as `<name>.pdf.txt` in the workspace, and the prompt points there. Before, "read it with tools" pointed at the PDF's raw bytes.
  - The note says when only the first pages' text fits.
  - Word, Excel, PowerPoint and OpenDocument files are read instead of refused as "binary": paragraphs, slides in order, and each sheet as CSV. Their text also goes to the workspace beside the file.
- **fetch_url reads PDFs:** the PDF is fetched as bytes and its text is taken out on the phone with pdf.js. A scan (a PDF with no text in it) is said to be one.
- **Texts from a contact:** `from: "Mom"` also searches the numbers of contacts with that name. Before, the sender of a text is a number, so a name found only senders that are names (DHL). The result says which contacts it matched, each line has the sender's name, and a name that matched nobody says to try the number.
- **"Switched off right now"** names every group with its own Settings path: the Phone ones, sensitive phone access, and Files on my PC. It says not to claim having no such ability at all.
- **pc_shell asks before a kill or delete only when it is the command:**
  - That means at the start, after ; & | ( or after sudo / xargs.
  - git log --format, Format-Table, "echo kill" and "grep shutdown" no longer stop to ask.
- **search_chats:**
  - Words match where a word starts ("cat" no longer finds "locate").
  - `since` / `before` take a date or 7d / 3w / 2m.
  - Each hit has the date of its best match.
  - It says that roleplay chats are not searched.
- **Alarms:**
  - The question and the result say the day: today, or tomorrow when the time has passed.
  - `days` repeats on weekdays (Android's day numbers, passed as a list).
- **Pictures from an MCP tool**, for a model that cannot see them, are described by a vision model, as screenshots are.
- **Personas:**
  - A name that fits several lists them, and a name that fits none lists what exists.
  - A long read is cut with a "[cut: …]" marker, not in the middle of a field.
  - A change says when it shows: greetings in new chats only, the rest from the next reply.
- **Roleplay presets:** the question names the fields in words ("author's note", not rpNote). The result says where a preset reaches a chat.
- **Calendar, contacts and location OKs** are kept with the chat, so an app restart does not ask again. They are not copied to a branch.
- **Approvals name tools in words:** "Allow ✏️ Write files", as the Permissions list says it; a saved tool by its own name. Not the raw tool name.
- **Calendar and contacts say when results were cut:**
  - A span over a year is cut to a year, and the result says so and says where to ask again.
  - A full page of events or contacts says more may exist.
- **load_tools lines** are cut at a word with "…". A too-short first sentence takes the next one.
- **pc-files.py on Windows:** a command's output that is not UTF-8 is read in the console's code page (cp850…), so "Größe" no longer comes out garbled.

271. **A chat may reach exact addresses on the user's own network, only with their OK (consent-gated LAN scope).** By default nothing changes: fetch_url and the browser still never reach the local network.
- **Asking:**
  - The new tool `local_network` (loaded on demand) asks with `action: "request"`, `addresses` and a reason.
  - The question names the addresses and the network.
  - It says it holds only on that network until the user takes it back, that helpers and scheduled runs never get it, and that the Linux shell is not limited by it at all.
- **What can be allowed:**
  - Literal private IPv4 addresses only (10.x, 172.16–31.x, 192.168.x).
  - Never a name: it could be pointed anywhere after the OK.
  - Never the phone itself, link-local (cloud metadata) or carrier-grade NAT.
  - At most 16 per chat.
- **Tied to the network it was given on:**
  - The BSSID when Android shows it (precise location). Otherwise the gateway, the subnet and the DNS servers.
  - These come from a new permission-free `Phone.lanNet`.
  - On another network the addresses are blocked again, and `status` says so.
- **Where it is enforced:**
  - fetch_url reads an allowed address directly and never through the outside renderer or Exa, which must not be told it.
  - GoStreamPlugin's guarded reads (text, and the PDF bytes of decision 270) accept an allowed literal only for a request that starts there. A public page that redirects to the user's network is still refused at every hop.
  - The browser opens an allowed address with its list, and goes from there to another allowed one.
  - The browser never follows a redirect into the list from elsewhere.
  - The browser loads a local address only while the page shown is itself on an allowed one, so a public page reached from there cannot embed or fetch it.
- **Who never gets it:** helpers (delegate), Claude Code's cross tools, and scheduled or proactive runs. They get no grant at all.
- **Seen and taken back:**
  - A 🏠 chip above the message box shows the grant. Its sheet ("Allowed in this chat") lists it together with the calendar / contacts / location OKs of decision 270 and the tools allowed "for this chat".
  - Each can be taken back on its own, or all at once.
  - A branch of the chat starts with none of them.
- **Not covered:** downloads from a local address are still refused.

272. **What a phone-native developer meets in the Linux shell (field review: Android / IoT developer).**
- **DNS:** the shell's DNS is the phone's network's own, written at each shell start (then 1.1.1.1 / 8.8.8.8, and the network's search domain). Before, it was 1.1.1.1 / 8.8.8.8 once at install, so `nas.lan` or a router's names never resolved, and a network that blocks public DNS left the shell with none. A resolv.conf the user replaced themselves is left alone.
- **Skill docs:** the chronicle-harness and chronicle-playbook skills said "Alpine, apk add". The shell has been Debian since decision 190.
- **More caches stay in the shell:** .pio, .dart_tool, .expo, .kotlin, .cxx, .pnpm-store, .turbo, .parcel-cache and .svelte-kit are no longer mirrored into the app (JS and Java lists).
- **doctor** also checks java, adb and gcc.
- **Finding the network:**
  - `local_network status` now gives the subnet, gateway, the phone's own address and the DNS servers.
  - The refusal hint no longer suggests `ip route` and `arp`, which an Android app cannot use. It points to that status, `getent hosts`, and `nmap -sT`.

275. **What a student or a data analyst meets (field reviews; built by a helper, merged as one commit).**
- **Offline model:** the system prompt is always kept. Trimming from the newest turns dropped it after a few long turns, and the kept history no longer starts on an assistant turn.
- **Read aloud:**
  - Only real HTML tags are taken out, so `i < n`, `vector<int>` and `snake_case` are read.
  - Simple math is spoken ($O(n \log n)$ → "O of n log n"); a complex formula is read as "(formula)".
- **Markdown:**
  - A non-HTML `<tag>` outside code (`std::vector<int>`, `HashMap<String, List<Integer>>`, `#include <iostream>`) is shown, not eaten as HTML.
  - A short compiler or traceback paste is fenced as code.
  - `|` inside $…$ in a table cell no longer splits the cell.
  - A bare `\begin{align}` block is display math.
- **Prices:**
  - OpenRouter-style `pricing` and models.dev `cost` become the model's price.
  - The usage view says "price unknown" instead of $0 for a model with no price.
  - `…:free` ids get the FREE badge.
- **Tools on a model that cannot use them:** the 🛠 chip says "not with this model".
- **Settings at start** opens only when there is no usable model at all (no key, no other provider, no offline model, no Claude Code model).
- **Attachments:**
  - A small binary file (parquet, SQLite, xls, npy, pkl, gz) goes into the workspace with a note on how to open it, instead of "looks like a binary file". It is refused only in a chat without tools.
  - UTF-16 text (an Excel CSV export) is read as text.
  - The note for a big file put in the chat folder says what can reach it, depending on whether Linux is installed and the chat has the shell.
  - Excel date cells are shown as dates, with a note about stored values and pandas.read_excel.
  - A PDF's note says figures and formula layout are not included.
- **Tools sent on demand:** roleplay_presets (2.8 K characters) waits in load_tools.
- **Snippets:** new study snippets /quiz, /flashcards and /explain-error.

276. **Field reviews: engine, prompts and intents.**
- **Unattended runs never wait on a question:** a scheduled, quiet or proactive run gets no `ask`. A tool set to "ask first" is not run there and says so. Before, a question opened and waited forever, and while it was open every later check of that chat was skipped.
- **Approvals show how much is cut:** "[N more characters not shown]". A dangerous shell command shows the part that triggered the guard first. Before, the text was cut silently at 300–400 characters.
- **A running shell job keeps the app alive** after the reply ends. Before, the background service stopped 1.2 s after the reply, so Android could freeze the app and the Linux mid-job. Checked every 15 s.
- **Every non-roleplay chat** is told that ```mermaid blocks, $…$ math, tables and code render.
- **The shell prompt says:** Debian on ARM64 under proot; x86_64 toolchains do not run; npm is a separate package; pip needs apt or a venv; no USB, serial, Bluetooth or raw sockets; `job run` for anything over 10 minutes. The timed-out result says the same, plus `dpkg --configure -a`.
- **File tools refuse paths outside /workspace:** read_file, write_file, edit_file and the others refuse an absolute path outside /workspace (/root/app/x.js) with where to go. Before, cleanPath dropped the slash and `write_file /root/app/x.js` wrote `/workspace/root/app/x.js`. The shell's guidance now says a project edited with the file tools belongs in /workspace/<name>.
- **Intents:**
  - New `deep_link` kind opens an app's own scheme (myapp://, homeassistant://, market://), optionally in one package, after asking. file, content, intent and javascript links are refused, in JS and in IntentsPlugin.
  - New settings pages: developer, nfc, vpn.
  - An APK is still never installed or handed over; the refusal says how the user installs it themselves.
- **LAN grant:** another access point of the same Wi-Fi (same name, gateway and subnet) counts as the same network. A scheduled run's refusal says the shell reaches the network, or to run it in the chat.
- **GitHub:** a push refused for changing .github/workflows is explained. The sign-in leaves the workflow permission out on purpose; the user pushes it themselves or gives a fine-grained token.
- **Scheduled checks Android could not run:**
  - The notification says "Did not run – Android had closed Chronicle", with how to let it run in the background. It replaces itself quietly.
  - A repeating task is set again natively, so it does not stop after one missed run.

273. **The harness against injected content (field review: security engineer; built by a helper).**
- **run_python can no longer reach the app's data:**
  - Pyodide gets a short `jsglobals` list and a fetch that only downloads packages, by GET or HEAD with no credentials, from its own index or PyPI.
  - Once loaded, the worker loses IndexedDB, caches, XHR, WebSocket, EventSource, workers, importScripts and storage. If that cannot be done, Python does not start.
  - A short jsglobals alone was not enough: the Function constructor reaches the worker's global anyway.
  - Still possible: such code can `import()` a remote script, but there is no storage left to carry away.
- **Mods and run_script frames talk over a MessagePort**, handed to the frame's own page before its code runs.
  - A page the frame navigates to can neither send nor receive. A sandboxed frame keeps origin "null" after navigating, so an origin check would not have helped.
  - Navigation is cancelled where the Navigation API exists. A frame that leaves anyway says so on pagehide, and the mod stops.
- **A mod's `net:` permission holds on every hop:**
  - Redirects are followed by hand. Each hop must be https, inside the permission, and public by text and by resolved address (new `GoStream.checkPublic`).
  - Credentials are dropped when the origin changes.
- **browser `state save`** (cookies, sign-ins) asks every time and names the site. It is refused when nobody can be asked.
- **Browser LAN grant:** it is cleared once the main frame goes to a host outside it. A public page reached from a granted device can no longer post back to it (decision 271 covered HTTP 3xx only).
- **Console messages are caught natively** (onConsoleMessage) from the first line of loading. They are merged with the page script's log, so a startup error is no longer missing.
- **Credentials on redirects:** a guarded redirect to another origin sends only neutral headers (no Authorization, Cookie or API-key header).
- **Reads with your own headers never fall back:** with caller headers, or format raw / html, fetch_url never falls back to the outside renderer or Exa. It returns the origin's own status and body.
- **MCP secrets:** an MCP server's `headers` go to the secure store like its token. Backups leave out `headers` and `bridgeSecret`; a test checks that a backup zip holds no configured secret string.

274. **PC tools and the shell guard (field reviews: sysadmin, web developer, security; built by a helper).**
- **pc_shell asks before destructive admin commands:**
  - The line is split with the shell guard's lexer, unwrapping sudo, env, time, nohup and `sh -c`. It also reads what `ssh host "…"`, `powershell -Command`, `cmd /c` and `wsl` would run.
  - reboot and poweroff, service stops, docker / kubectl / zfs deletes, dd and mkfs, `crontab -r`, `find -delete` and truncate now ask in Auto. `-EncodedCommand` always asks.
  - The old no-ask list (git log --format, Format-Table…) still does not ask.
  - The PC's preview of what a delete hits sees `sudo rm` and an rm after `&&`.
- **pc_write:**
  - It keeps the file's mode and owner (a 750 script came back 644, a 600 .env too).
  - It keeps one `<file>.bak` unless `backup: false`.
  - It writes a symlink's target and says so.
- **New `pc_edit`:**
  - Exact-text replacements like edit_file.
  - `expect_sha256` from pc_read refuses a stale edit; a whole-file pc_read now ends with its sha256.
  - The approval and the result show a short diff.
- **pc_search:**
  - It skips node_modules, .git, dist, build and similar folders unless `all: true`. It walks without the 2000-entry list cap.
  - Files are read line by line up to 200 MB; files over 4 MB used to be skipped silently.
  - It says what was cut or skipped, and "Nothing found in N files".
  - New options: `regex` and `count_only`.
- **pc_import of a repo** leaves out the same folders and names them.
- **pc_job:** `lines` (80 by default).
- **What the model is told about the PC:**
  - The prompt no longer says a full-control PC reaches only the shared folders, and says hidden files need `--dotfiles`.
  - pc_shell's description says stdin is closed (`sudo -n`) and that a Windows PC wants `powershell -NoProfile -Command`.
  - A sudo password error gets a hint.
- **pc-files.py version 5:** an older one is named, with "update it", where its answer lacks the new fields.
- **The phone shell's guard asks before reading credentials and keys:**
  - The GitHub token, gh's hosts.yml, ~/.git-credentials and private SSH keys, including via cd, globs and recursive tools on folders that hold them.
  - `git credential` and `gh auth --show-token`.
  - `ssh host …` and `ansible -a` payloads go through the same rules.
- **Rebuildable folders:** `rm -rf` of node_modules, dist, build, .next, .cache, coverage, target and `__pycache__` no longer asks.
- **Killed processes (exit 137):** the result explains Android's process limit and low memory, with fewer workers or the developer-options fix.

277. **"Merge newest backup" works for a backup of any size (owner's screenshot: "Sync failed: That file is too big (511 MB)").**
- **Why it failed:** the merge read the whole zip from the backups folder into the app's memory and refused anything over 500 MB. A raised cap would not have helped: half a gigabyte in the WebView's memory would likely crash it.
- **Now:** the newest backup is copied into the app's cache by Android (new `FolderPlugin.copyToCache`, with progress and a free-space check). It is then read a piece at a time, as Restore already did (decision 220).
  - Each chat's files are read when that chat is merged.
  - The copy is deleted afterwards, also when the user cancels.
  - Files damaged in the zip are named.
  - The button's error now says "Merge failed".
- **The status line no longer says "No backup yet":** it said so right under the automatic backup's "Last backup: …", because it only knew backups saved by hand. It now shows the newest of the two and which kind it was.

278. **A picture opens in a viewer that zooms (owner: "let me zoom in and out of it… the image centered and the buttons at the bottom… the background is black transparent").**
- **The viewer:** whenever the preview sheet shows a picture (a chat file, a picture you sent, the files screen), it becomes a full-screen viewer. The background is see-through black, the picture is centred and fitted, and the buttons (Download, Save as…, Share, Delete) are below it. Text previews keep the plain sheet.
- **Zoom:** 1× to 8×, by pinching, double-tapping (2.5× at that point, again to go back), the mouse wheel, or − / + under the picture. A zoomed picture is dragged to pan, up to its edges, and Fit puts it back. A tap on the dark area around an unzoomed picture closes the viewer.
- **How:** `src/app/imgzoom.js` watches the preview's image, so every place that opens a picture gets the viewer without its own code.

279. **The app's own notes never go into your message queue (owner's screenshot: five "[Message from the Chronicle app…]" rows in the queue under a long run).**
- **Why it happened:** a shell job or ask_model job that ended while the chat was still writing was queued like a message you had typed, one row per job. Each pinger also gave up waiting after 30 minutes and queued its note anyway, mid-run.
- **Held while the chat writes:** they wait out of sight and go in once the reply is over. A message you queued goes first. Several notes go in together as one note ("N things you started in the background ended…").
- **Dropped if already seen:** a job the model already polled itself (shell_job poll / wait, ask_model_status) is left out.
- **Not after a stop or an error:** after a reply you stopped, or one that failed, nothing starts by itself; the notes wait for the next reply's end.

280. **A to-do list left open at the end is brought in line (owner: "the todo list sometimes is not being followed or skipped. Most of the time when all is done it forgets to close it").**
- **Why it happened:** a model finishes with "done, here are the numbers" while its list still shows "▶ Fill missing credits", or steps it never did as pending. The list was only shown to the model again every few rounds, never at the end.
- **Sent back once:** when an agent reply ends with open items on a list the model wrote in this reply or one of the last three, it is sent back once (like the "check work" step, decision 230s). It is told to:
  - mark done what is done;
  - do a skipped step now, or drop it with one line saying why;
  - keep an item open only if it is really still going or waits for the user;
  - not repeat its answer.
- **In the chat:** "📋 N to-do items were still open – sent back once to update the list".
- **When it does not run:** not in roleplay, quiet scheduled runs, or with an open goal (which has its own checks). An old list from days ago does not trigger it.
- **Claude Code chats:** their plan is Claude Code's own and is shown in the reply, so this does not touch them.

281. **Claude Code is given the roleplay's opening (owner's screenshots: the reply to the first message wrote a new opening, "Lumina Square is loud… She looks up when the next person steps forward", after the greeting had already done that).**
- **Why it happened:** the greeting was never part of what Claude Code received. The session's prompt is the card up to "[Start of the roleplay]". The chat handed to a new session left out messages marked as a greeting. So for the first reply Claude Code had the card and the user's "A-Astra?! … I brought a poster", and wrote an opening of its own.
- **Not a recent change:** this has been so since Claude Code became a model choice (the greeting filter in `withEarlierTurns`). It shows whenever a session is new at the first reply, as here, where an alternate greeting had been picked.
- **Now:** the greeting goes first in the chat a new session gets: "Astra (the story's opening – already written, continue from it): …". It is the one shown, after a swipe among the alternates.
- **A greeting picked later counts as a change:** the fingerprint of what the session has seen now includes the greeting, so a different greeting picked after the session started gives a new session with the right opening. A fingerprint saved before this still matches its chat, so updating the app costs no session.
- **Test fix:** the e2e for this clicked the chat row's container, which does not open the chat, so it had been sending in an empty new chat. It now opens the chat and checks the opening and the earlier turns.

282. **Helpers working for the chat are shown (owner: "claude code. When it calls helper there is no tell if it did something. It looks like the reply just ended. No chip, no display or anything").**
- **Why it happened:** a helper that Claude Code (or a model) starts with ask_model in the background keeps working after the reply ends. Only the model could look at it (ask_model_status), so the chat looked finished.
- **The chip:** a 🤖 chip above the message box counts this chat's helpers.
  - "🤖 2 helpers working", with a spinner, while any works.
  - "🤖 N helpers done" for 20 minutes after the last one ends.
- **The sheet:** tapping the chip opens it, one card per helper. Each shows:
  - the model, the state, how long it has run, and its id;
  - the task;
  - what it is doing now;
  - the files it changed;
  - its recent steps;
  - its answer when done, or its error;
  - Cancel while it runs.
- **How:** the chip and the open sheet follow the jobs as they change (`modeljobs.onJobsChange`) and the chat on screen. The chat is still told when each one ends (decision 279).

283. **The ongoing notification names what runs, with Open and Stop (owner: "The app always has a notification like this. Can we just put what session is runnning and 2 buttons, open and stop").**
- **Before:** the notification said "Claude Code is connected · Keeps going if you switch apps", or "<name> is writing…". It did not say which chat, a tap opened the app's start screen, and it had no buttons.
- **What it says now:**
  - One chat running: its title, and "<persona> is writing…" or "Claude Code is working…".
  - Several: "N chats are running", with their titles.
  - A Claude Code chat open with no reply running: the chat's title, and "Claude Code is connected".
  - Only a shell job: "A shell job is running".
- **Open:** a tap on the notification, or its Open button, opens that chat (the one on screen when several run).
- **Stop:** stops every reply, as the Stop button does, drops the hold a Claude Code chat keeps, and ends the service and its notification.
  - Replies still winding down do not start it again.
  - The next message you send is protected again.
  - Opening a Claude Code chat holds it again.
  - Shell jobs are not killed by it; they are only no longer protected.
  - With the app not running, Stop just ends the service. It is not queued for the next start, where it would stop new replies.
- **How:** `KeepAlive.start` takes `uri` and `stop`. A new `KeepAlive.update` reposts the notification when what runs changes, instead of starting the service again (Android refuses starts from the background). The Stop button sends kind "work" to NotifActionReceiver, which skips the "You chose" notification. The indeterminate progress bar is gone.

284. **Claude Code's background work is shown, and the turn it takes when that work ends lands in the chat (owner: "This one said it is running something in the background but no tell").**
- **Why it happened:** Claude Code can leave a command running after its reply (Bash run_in_background, or a command moved to the background at its time limit). The app only listened to a session during a turn it had sent. So:
  - the command showed only as a finished "Shell" step;
  - when it ended, Claude Code went on by itself with no message from you, and the app threw that turn's text and steps away.
- **What the app is told:**
  - Chronicle now declares claude-agent-acp's `asyncTasks` capability (its AIR extension, `_meta.jetbrains.air`). A recent adapter then reports each background task: started, its progress, and how it ended (`async_task_*` updates).
  - It also reports the turns Claude Code takes by itself, as tasks of type "turn".
  - An older adapter says nothing of this. There the command's own result ("Command running in background with ID: …") is read instead.
- **The chip:** the 🤖 chip above the message box (decision 282) also counts these: "⏳ 1 background task running", then "done" for 20 minutes. Its sheet, now "Working for this chat", has a card for each task with:
  - the command, its state and how long it has run;
  - its id and its output file;
  - Stop, when the adapter reported the task (`_session/async_task/stop`).
  - With an older adapter the card says it cannot tell when the task ends, and that updating Claude Code fixes that. Such a task leaves the list after 3 hours.
- **The turn Claude Code takes by itself** is a new reply in that chat:
  - It starts with "_(Claude Code went on by itself – <what ended>)_".
  - It writes like any reply: spinner, Stop, the ongoing notification, and the "reply ready" notification when the app is away.
  - It ends when the adapter says so, else on Claude Code's after-turn usage report, else after a quiet minute (five while a step runs).
  - The session is marked as knowing it, so the next message does not count as "the chat changed" and start a new session.
  - Sending a message ends it.
  - It is not taken from what a session replays while it is loaded, nor from a chunk that arrives within 2.5 s of a turn's end.
- **Kept alive:** while such a task runs, the background protection is held, as for a shell job. Before, leaving the chat could let Android freeze the Linux under it mid-command. The ongoing notification then says "A background task is running", and its Stop (decision 283) stops the tasks that can be stopped.

285. **"~~~[OOC: …]~~~" is a dimmed note, not an empty code box (owner, with a screenshot: "In roleplay this turns into an empty code box: ~~~[OOC: instructional texts here]~~~").**
- **Why it happened:** in Markdown a line that starts with three tildes opens a code block, and the rest of the line is that block's language. The whole note became the "language" of a block with nothing in it.
- **Now:** before the Markdown is read, the note is shown as a dimmed, italic note with a line at its left (`.ooc-note`). That covers:
  - a tilde run with text after it that closes on the same line;
  - an opening whose "language" starts with `[` or `(`, closed by `~~~` at the end of a later line.
- **Code stays code:** `~~~python`, `~~~` alone, and anything inside a real code block are left as they are.
- **Safe:** the note's text is escaped, so markup in it shows as text.

286. **A sampler setting the model refuses is left out, and the reply goes out again (owner, with a screenshot of "HTTP 400 – … [unsupported_parameter] Unrecognized request argument supplied: min_p": "the preset I am using has this parameter. If a model doesn't support it can it ignore that?").**
- **Why it happened:** a roleplay preset sends its samplers (min P, top K, repetition penalty…) to whatever model the chat uses. A provider that does not know one of them refuses the whole request.
- **Now:** when the provider's refusal names a parameter the request sent (temperature, max length, top P, min P, top K, the penalties, stop strings), the reply is sent again at once without it.
  - It only names a parameter when the error says it is unsupported, unrecognized, unknown, not permitted or extra. A bad value ("min_p must be between 0 and 1") still fails as before.
  - The parameter is left out for that model from then on. This is kept on the phone, so the next reply does not fail first.
  - A toast says it once: "<model> does not take min_p – sent without it, and left out for this model from now on. Your preset keeps it for models that take it." The error log notes it too.
  - Nothing is retried once the reply has started streaming; at most four parameters are dropped for one reply.
- **The wrong note under the error:** "Upstream request failed" read as "The provider is busy right now – this is not your OpenCode Go limit". It was also retried as if the provider were busy.
  - Now a 4xx refusal (other than 429) is neither: it fails the same way each time.
  - A 429 or 5xx "upstream request failed" is still "busy".

287. **Send with nothing typed in a Claude Code chat carries on in Claude Code (owner, with a screenshot of a reply labelled "soji" in a chat on Claude Code · Opus 5.5: "I pressed the send button without writing anything. This is the continue. Why did it use a different model?").**
- **Why it happened:** a "carry on" (send with nothing typed, the ▶▶ button) and `/guide` always ran the normal reply path. In a chat that runs on Claude Code, that path uses the model of the chat's roleplay preset (here soji), not Claude Code.
- **Now:** in a chat on Claude Code or a PC agent, the "carry on" instruction (the `rp_go_on` prompt, with its macros filled in) is sent into the chat's own session.
  - No message of yours is added.
  - The session is not counted as changed, so no new session starts.
  - `/guide <what should happen>` sends its note with it. After a message of yours with no reply yet, the note goes with that message.
  - An empty or failed last reply is still asked again, and a message with no reply still gets one, through Claude Code as before.
- **Owner, after: "route it to the model that is currently being used".** In a Claude Code chat, the other paths that still went to the preset's model now use the chat's own model:
  - **Write for me** (impersonate) uses the Claude Code model picked for the chat, in a session of its own. The chat's session must not take your line as said. A PC-agent chat says Write for me is not available there.
  - **A failed reply retried in the background** goes to Claude Code.
  - **A recipe's steps** go to Claude Code.
  - **A scheduled check** goes to Claude Code. A quiet check with nothing new is taken out of the chat without the session counting as changed (`hooks.acpResync`).

288. **Git history in a Claude Code chat (owner: "This git history. How does this work? do I have to put it manually? Does the AI can't do it? how does claude code app handle it in the PC?", then "okay" to both fixes offered).**
- **Commits after Claude Code turns.** "Commit after every reply that changes files" now covers Claude Code replies too.
  - **Why it didn't before:** the commit was made from a reply's checkpoint, the record of the files a model's tools changed. A Claude Code reply has none: its changes reach the chat when the files are copied back from Linux after the turn.
  - **Now:** once that copy-back is done, the chat's files are committed. If nothing changed, nothing is committed.
  - This covers a turn you sent and a turn Claude Code took by itself (decision 284).
- **The chat's Linux git, shown in the panel.** Claude Code on a PC never commits by itself: it runs git in your project folder when you ask. Here it does the same in the chat's Linux folder, and that `.git` stays in Linux; it is not copied into the chat's files.
  - The panel has a "🐧 Git in this chat's Linux folder" button. It reads that history through the shell (it starts Linux, so only on request): branch, how many files changed since the last commit, and the last 15 commits.
  - With no repository there, it says to ask Claude Code to start one.
  - The app's own history (above it) and this one are separate; the panel says so.
- **Not tested:** the commit after a Claude Code turn needs the copy-back from the real Linux folder, which the web test build does not have. It is checked by reading only. The Linux view is tested with a stand-in shell.

289. **Claude Code knows the time of day (owner, with a screenshot of "Done everything you needed to tonight?" at 9:19 AM: "is claude code aware of the time? it said tonight meanwhile it is morning").**
- **Why it happened:** Claude Code puts only today's date in its own instructions, not the time. The app sent nothing about when a message was written. Claude Code's Linux (proot) runs on UTC, so even `date` there gave the wrong hour, and near midnight the wrong day.
- **Now:**
  - Each message to Claude Code starts with a line saying when it was sent, in the user's time: "[Sent Wed, Dec 3, 2026, 9:19 AM – the user's local time (Asia/Manila)]". A "carry on" and a /guide turn get it too.
  - The line is not part of the chat: what you see and the session's history check are unchanged.
  - Claude Code's Linux is started with the phone's time zone (`TZ`, when Linux has that zone's file), so `date` and Claude Code's own "today" follow the phone.
  - The zone name is checked before it goes into the command.
- **Takes effect:** the time line with the next message. The time zone with the next start of Claude Code (after an app restart, or Settings › Claude Code › Restart).

290. **A living lorebook for roleplay (owner: "is a dynamic lorebook for rp possible? when a character gets introduced or an information gets updated the lorebook will get updated too"; chose "apply, undoable" and "this chat only").**
- **Before:** the ✨ Suggest entries button proposed new entries from the chat, by hand, into the character's shared lorebook. It never updated one.
- **Now:** with 📖 Living lorebook on, every second roleplay reply a helper model (the one story memory uses) reads the messages since its last run and returns at most four changes:
  - **add:** a person, place, group, item or rule the story introduced that will matter again;
  - **update:** one of the story's own entries whose facts changed (moved, hurt, a new job, a secret out). It writes the whole new text.
- **Not added again:** the chat's main characters (their cards cover them) and anything already in the character's or the chat's other lorebooks. An "add" of an entry the story already has counts as an update; one with nothing new is dropped.
- **Where:** a lorebook of the chat's own ("<chat> – living lore", tagged with the chat's id), added to the chat's lorebooks. It is read like any other, by keywords, and goes with each Claude Code roleplay message too. The character's shared lorebook is never changed, so one story's events stay out of your other chats with that character. Deleting the chat deletes its lorebook.
- **Shown:** under the reply that caused them, "📖 Lorebook: added Daniel · updated Emily", with Undo. Undo removes the added entries and gives updated ones their words back.
- **Chat sheet:** "📖 Living lorebook" has the switch for this chat, the entries it holds, and ↻ Update now.
- **Settings:** Settings › Roleplay › "📖 Living lorebook in new roleplays" (off by default: one small request every second reply).
- **Runs after:** a normal reply, a Claude Code roleplay turn, and a turn Claude Code took by itself. Entries can be edited or deleted in 📚 Lorebooks like any other.

291. **A queued message can steer after all (owner, with a screenshot of a queued message with only ✕: "Add another button for the queued message if I want to use that message to steer").**
- Each queued message now has ↪ beside its ✕ while the chat's reply is running. It does what the composer's ↪ does, for a message already in the queue:
  - **In an agent turn (tools):** the message goes into the work at the next step and leaves the queue.
  - **In a plain reply or a Claude Code turn:** the reply is stopped and the message is answered at once (it moves to the front, marked ↪).
  - **If the reply has just ended,** it simply goes next.
- A message with attachments, or one that is an edit, takes the "stop and answer" path; only plain text can join an agent turn mid-work.
- ✕ still takes the message out of the queue. The test that clicked "the first button" in a queue row now names ✕.

292. **On-device models: a Models screen, text on LiteRT-LM, images with local-dream (owner: "Let's add this. Local Models … like OFF GRID AI … Research how to do this and how to make it efficient for mobile devices"; then "we can use their engine … we are not using this app for commercial or monetary gains").**
- **Research:** in `docs/LOCAL_MODELS.md`. Credits and licences are in `docs/THIRD_PARTY.md` and in the app.
- **📴 On-device models** (side menu, and Settings › Offline): Text and Image tabs.
  - **This phone:** RAM, chip and free space (`ModelStore.device`).
  - **"For this phone":** Fast / Balanced / Best picks by RAM. Each model has a minimum; one above the phone's RAM is never suggested, and its row says why.
  - **Every model:** size, parameters, licence, Download / Pause / Delete / Use this model.
  - Credits.
- **Downloads** (`ModelStorePlugin`):
  - Only from huggingface.co, pinned to a commit, with the size and SHA-256 from the catalogue (`src/ondevice.js`).
  - Resumable: a `.part` file and an HTTP Range request. Pause keeps what came; the hash covers the resumed part too.
  - Free space is checked first. Image models are unzipped into a folder, with no entry allowed outside it.
  - Files go in the app's external files folder: no permission needed, gone with the app.
  - Downloads hold the background protection, and the ongoing notification says so.
- **Text** (`LocalLlmPlugin`, LiteRT-LM 0.19.1):
  - Catalogue, all Apache 2.0: Qwen 3.5 0.8B, Qwen 3 1.7B, Gemma 4 E2B, Qwen 3.5 4B (the GPU build made for 0.19), Gemma 4 E4B, Gemma 4 12B.
  - A downloaded model appears in the model list as "<name> (on this phone)", with no tools.
  - **GPU first, CPU as fallback:** the GPU is tried, the CPU (big-core threads) when it refuses. The GPU kernels are cached in the app's cache folder for faster loads.
  - **No re-reading the whole chat:** the conversation stays loaded per chat; a request that only adds a message sends only that message. Any other change (an edit, a retry, another chat, other settings) starts it again from the history, cut to the newest turns that fit.
  - **Memory:** the model is let go when Android trims memory in the background.
  - **Why 0.19.1:** 0.20.0 is compiled for Java 25, which this build's JDK 21 cannot read.
- **Images** (`LocalDreamPlugin`):
  - **Engine:** local-dream's Stable Diffusion server (CC BY-NC 4.0, non-commercial use with credit), as built by Off Grid AI. `scripts/fetch-sd.sh` fetches it pinned and checked, as `libstable_diffusion_core.so`, run like proot.
  - **Running it:** MNN on the CPU, plus the GPU through OpenCL where the phone has it. The engine serves 127.0.0.1:18081 for the model it was started with.
  - **Catalogue:** Absolute Reality, Anything V5, QteaMix (SD 1.5, about 1.2 GB each, from xororz/sd-mnn).
  - **Making one:** prompt, what to leave out, steps (12/20/30), size (256–512). Then "Add to this chat" puts the image under a reply. `/imagine <prompt>` opens it with the prompt.
  - **Not included yet:** the Qualcomm NPU build, which needs about 146 MB of Qualcomm libraries.
- **APK size:** grows from the text engine (about 23 MB uncompressed) and the image engine (12 MB).
- **Tested:**
  - Unit: catalogue integrity, picks per RAM, reasons, request shaping, model list.
  - E2E with stand-in phone, text engine and image engine: picks, the exact pinned download, a chat answered by the phone model, an image added to the chat, `/imagine`.
  - Native: compiled and packaged, but **not run on a phone**: GPU loading, speed, memory and the image engine still need trying there.

293. **The image engine on the Snapdragon NPU, and leaner on memory and heat (owner: "it says we can remix and build upon it. If you find any optimization you can do to the engine you can do it").**
- **Why the NPU and not a rebuild:**
  - The biggest gain is not in the engine's code. local-dream's binary already has a Qualcomm NPU path (QNN), 3–5× faster than MNN on the CPU/GPU: about 5–7 s against about 15 s for 20 steps at 512×512 on an 8 Gen 3, by Off Grid's figures.
  - Decision 292 did not use it, because it needs Qualcomm's runtime (about 138 MB) and an NPU build of each model.
  - Rebuilding the engine from source (NDK + MNN + QNN SDK) could not be tested without a phone, so it was left; the licence allows adapting it, and that remains possible later.
- **NPU builds:**
  - **Which chips:** on a Snapdragon (`Build.SOC_MODEL` SM…), each image model offers "⚡ NPU build". The build follows local-dream's chip table: 8gen2 for SM8550/8650/8735/8750/8845/8850, 8gen1 for SM8450/8475, "min" for other Snapdragons. Pinned and checked from xororz/sd-qnn, about 1 GB.
  - **Qualcomm's runtime:** the first NPU build also downloads the runtime: 20 files from Off Grid AI's repository at the pinned commit, each SHA-256 checked. They go into *internal* storage (`files/models/qnnlibs`), because Android does not load native libraries from external storage. The downloader allows that one commit path besides huggingface.co.
  - **Making an image:** it starts on the NPU (`--backend libQnnHtp.so`, `--system_library libQnnSystem.so`, `ADSP_LIBRARY_PATH`, the text encoder on the CPU) at 512×512, which is what the build is made for.
  - **Fallback:** if the NPU refuses, the same image is made on MNN, and the status line says why. It says "Made on the NPU / GPU / CPU in N s".
  - Deleting a model deletes its NPU build; the runtime stays for the others.
- **One big model in memory at a time:**
  - The text model is unloaded before an image is made.
  - The image engine (about 2 GB) is stopped before a phone text model runs, and after 3 minutes without an image.
- **Heat:** Android's thermal status is read before each image. A hot phone (severe) makes it in at most 12 steps and a critical one in 8, and says so, instead of throttling halfway.
- **Tested:**
  - Unit: chip → build, pinned URLs and checksums for every model and variant, the 20 runtime files, steps by heat.
  - E2E: with a stand-in phone, the runtime and build downloads, and an image made on the NPU.
  - **Not tested:** the NPU on a real phone.

294. **Speculative decoding for Gemma 4 on the phone (owner: "Some model benefit from having a draft model. Like gemma 4 and qwen which has an inbuilt draft model. would they work?").**
- **Gemma 4: yes.**
  - Google's `.litertlm` files carry a draft head; files from 5 May 2026 on, and the pinned ones are from November.
  - LiteRT-LM 0.19.1 has `SpeculativeDecodingConfig`: the draft guesses a few tokens and the model checks them in one pass.
  - Google's figures for Gemma 4 E2B on a Galaxy S26 Ultra, in tokens/s:

    | Backend | Draft head off | Draft head on |
    |---|---|---|
    | GPU | 51.5 | 66–92 |
    | CPU | 40.7 | 36–47 (code got slower) |

  - So it is asked for on the GPU only (`SpeculativeDecodingMode.ON`), for the Gemma 4 models (`draft: true` in the catalogue).
  - If the GPU refuses it, the model loads without it, and then the CPU fallback is as before.
  - The reply's backend reads "gpu+draft" when it is in use. The model rows show a "draft head" badge.
- **Qwen 3.5: not here.** Its checkpoints have multi-token-prediction heads, but litert-community's Qwen 3.5 builds dropped them (their model card: "vision tower and MTP heads dropped"), so LiteRT-LM has nothing to use. A llama.cpp engine (phase 2) could use them.
- **Not tested:** the speed-up on a real phone.

295. **On-device models: review fixes (owner: "run fable to check for more optimization and possible bugs"). Two read-only reviews, one of the native plugins and one of the JavaScript; every finding below was checked and fixed.**
- **The chat is not re-read every turn.** The loaded conversation was reused only in short plain chats. Now:
  - **Instructions vs. per-turn context:** `nativeTurns` keeps only the system messages before the chat as instructions. What `apiMessages` puts after the history goes with the new message as `context`, and only when it changed: the scene sheet, recalled moments, a note about a failed reply, continue/go-on instructions. Before, all of it went into the instructions, so the scene tracker forced a full re-read every turn.
  - **The model's own words:** a reply that was cleaned up after the model wrote it is kept with its raw text (`msg.nativeRaw`). The clean-ups are roleplay trimming, regex scripts, a name prefix, choices. Its next request gives the raw text back. An edit of the reply drops the raw text, as it should.
  - **Stepped cut:** a long chat's kept history is cut in steps of half the room, so its first turn stays the same for several turns instead of moving every turn.
  - **Room:** the room for the history counts the instructions, the new message, the context and room for the answer. A huge card is capped.
  - **Matching:** native compares replies with trailing whitespace ignored.
  - **One-off requests:** a title, a memory note or a side question runs in a conversation of its own and leaves the chat's loaded. If the engine will not hold two, the chat's is read again next turn, as before.
- **The chat itself:**
  - **Opener:** the character's opening message is kept (in the instructions). It was dropped.
  - **Begun reply:** a reply already started (prefill, continue) answers the user's message, with what was written so far as context. Before, it sent "Go on.".
- **Native text engine:**
  - **Stop:** a Stop while the model loads is kept and honoured as soon as it would start. Cancelling and closing never overlap (a lock): a freed native handle would crash.
  - **After a stop:** a stopped or failed turn starts the conversation over next time (its state is unknown). A stop reads as "cancelled", and the model's own limit as a cut reply.
  - **Engine reuse:** the engine is reused only with the same context length and draft setting.
  - **GPU guard:** a GPU load that once killed the app is not tried again for that model.
  - **Memory:** a memory trim during a reply unloads after it.
  - **Sampling:** a random seed per turn, so Retry gives a new answer. Values are clamped to what LiteRT-LM accepts. Output defaults to at most 2048 tokens.
  - **Thinking:** off, so the reply is not blank while a model thinks.
  - **Draft head:** ADAPTIVE (backs off when its guesses are rejected).
  - **Speed figures:** each reply reports decode/prefill tokens per second and time to first token (LiteRT-LM's benchmark).
- **Native image engine:**
  - **Refused NPU:** remembered for the session, instead of being tried on every image (each try stopped the working CPU/GPU engine and reloaded 1.2 GB).
  - **GPU crash:** if the engine dies with the GPU (OpenCL) on, the image is made again on the CPU, and the CPU is used from then on. Off Grid never asks this engine for the GPU, so that path is the less tried one.
  - **Shutdown:** stopping is off the main thread.
- **Downloader:**
  - **Bytes:** `Accept-Encoding: identity`, so the bytes line up with the resumed file.
  - **Pause:** disconnects at once, and is checked while re-hashing and unzipping.
  - **Already there:** a file that is already complete (finished while the app was closed) is not fetched again. A 416 on resume means the file is whole, and it is checked.
  - **OpenCL:** found on Pixel and Mali phones too.
- **Models screen:**
  - **Installed state:** what is installed follows the files on the phone: checked at start and when the sheet opens. A finished download is found, and a model whose files are gone is not offered.
  - **Deleting:** deleting a text model takes it out of the list and out of use at once, even offline. An image model's half-done NPU download is cancelled with it.
  - **Image making:** taken at once, so a second tap or `/imagine` does nothing.
  - **One big model in memory:** a text reply on the phone waits its turn ("an image is being made…") instead of loading beside the image engine.
  - **Notification Stop** (decision 283) pauses downloads and stops an image being made.
  - **Persona model:** "Use this model" says so when the chat's persona keeps a model of its own.
  - **Warnings:** no "0.0 GB" warning before the phone has been read.
- **Tested:**
  - Unit: context apart from the instructions, the opener kept, begun replies, the stepped cut, the cap on huge cards, one-shot requests, cut vs cancelled, the image/text exclusion.
  - Native: compiled. Behaviour on a phone is still untested.

## 296. GGUF models on llama.cpp: any Hugging Face model, prompt reuse, MTP measured on the phone
You asked for llama.cpp next to LiteRT-LM: any GGUF from Hugging Face, Qwen 3.5's MTP head where it helps, and K2 Horizon and Spark.
- **Engine:** llama.cpp release b12942, built from source with the NDK (pinned, `scripts/fetch-llama.sh`).
  - Its CPU backend is built in every ARM variant (dotprod, i8mm, SVE…), and the phone's best one is loaded at start. KleidiAI kernels and OpenMP are on.
  - About 20 MB of libraries before compression.
- **Our engine** (`llama_engine.cpp`) is plain C++ behind a thin JNI layer (`chronicle_llama.cpp`, `LlamaPlugin.java`), so the same code is built and checked on a computer.
- **Prompt:** the app sends the chat as messages, and the model's own template (Jinja, from the GGUF) makes the prompt. Templates without a system role and "continue" are handled by llama.cpp's chat layer (a reply already begun is continued inside that message).
- **Reuse:** each turn keeps the longest start the model's memory already holds and reads only the rest – a new message reads only itself, an edit reads from the change.
  - Models whose memory cannot be cut anywhere (Qwen 3.5's recurrent layers) keep checkpoints of it: at the end of the last user message, and after a long system prompt (a card), so a retry or an early edit does not read the whole chat again.
  - Sliding-window models get a full-size window cache, so they can be cut anywhere.
- **Side requests** (titles, memory notes, lorebook updates): the chat's memory is set aside and put back after, so the next turn does not read the chat again.
  - Not for sliding-window models: llama.cpp leaves the cells outside the window out of a saved state, so a long chat would come back incomplete (found by the host test; such models just read the chat again).
- **MTP:** a GGUF with MTP layers (unsloth's Qwen 3.5 -MTP builds) loads its head, and each request says whether to draft.
  - Measured on a 4-core x86 computer with Qwen 3.5 2B Q4_0, MTP was slower at every draft length (16 tok/s plain, 9–13 with it) though most guesses were taken: the large vocabulary makes each guess costly there.
  - Phones may differ, so it is off until the Models sheet's speed test measures plain vs MTP on that phone and keeps the faster.
- **Stop:** works while the chat is read too (llama.cpp's abort callback), and the memory stays in line with what was read.
- **Chats too long:** a chat too long for the model is sent again with less of its history (cut in steps, so the start – and the memory – stays the same for a while).
- **List:** LFM3 1.7B, Qwen 3.5 2B and 9B (MTP), K2 Horizon 3.7B, Spark X2.6 4B. Each is pinned to a Hugging Face commit with its size and SHA-256 (the Spark and LFM3 files as in Off Grid AI's catalogue). The architectures (`lfm3`, `qwen35`, `k2-horizon`, `spark2_5`) are checked against this llama.cpp.
- **Hugging Face search** (Models › Text › More models): searches GGUF repos, lists a repo's single-file GGUFs pinned to its current commit with sizes and checksums, and suggests the best quant for a phone CPU that fits its RAM (Q4_0 first).
  - Split files, vision projectors and gated repos are not offered.
  - An added model is kept in settings, downloaded and checked like the list's, and deleted with its file.
- **One engine at a time:** switching between a LiteRT-LM and a llama.cpp model unloads the other, and the image engine still goes first.
- **Tested:**
  - On this computer, with real models, by `scripts/test-llama-host.sh` (SmolLM2 135M, Gemma 3 270M sliding window, Qwen 3.5 0.8B and 2B hybrid + MTP). A warm engine answers exactly as a cold one (greedy) after new turns, retries, edits, a swap back, a side request, a Stop, and a too-long chat. MTP never changes a greedy answer. A continued reply goes on from where it stopped. Emoji come out whole. CI runs it with SmolLM2 and Qwen 3.5 0.8B MTP.
  - Unit: messages and samplers to the plugin, side requests, continue, the retry with less history, cut vs cancelled, the MTP choice and speed test, the catalogue, the Hugging Face listing and the chat shaping.
  - e2e: the GGUF list, a search, a repo's files, an added model's pinned download, a chat with it, after a reload, the speed test, and delete.
  - Native Android: compiled. Not run on a phone yet: speed, memory, the CPU variant picked, and whether MTP helps there are untested.

## 297. GGUF on llama.cpp: review fixes

A read-only review of decision 296 (one reviewer for the native engine, one for the app side) found these. Each was checked against the code before it was fixed.

**Native engine and plugin**
- **Stop vs free:** a Stop could reach an engine at the moment it was freed (a reply ending while memory was low, or a new model loading). The handle is now stopped and freed only under one lock.
- **No C++ exception reaches Java:** every JNI entry point catches them and returns an error. A failure mid-reply clears the memory and starts clean.
- **Side requests have a memory cap:** the copy of the chat's memory set aside for a side request is skipped above 192 MB; the chat is then read again after it.
- **Stop on Qwen 3.5 keeps the memory:**
  - llama.cpp cannot cut a recurrent layer back after a stopped batch, so a Stop used to make the engine forget the whole chat.
  - It now goes back to the newest checkpoint instead. This is the same step an edit uses.
- **Stop texts:** a template's stop text written as several pieces could show its first part. Text that could be the start of a stop text is now held back until that is clear.
- **A Stop just before a reply starts is not lost:**
  - The plugin clears the stop flag (`arm`) when it takes a request up, before its last check for a Stop.
  - The engine clears the flag only when a request ends.
  - Cancel ids count only for requests still waiting or running, so an old id reused after a page reload is not stopped.
- **The MTP head loads only when drafting is on:** the head costs a second pass over every token even when it guesses nothing. The model is loaded again when that choice changes. The speed test runs each way twice and counts the second run, so loading is not measured.
- **Smaller fixes:**
  - The MTP head goes on from the last guess actually kept.
  - The batch is never bigger than the context.
  - Closing the app stops a running reply.

**App side**
- **One engine at a time, by request:**
  - Each request takes its engine (LiteRT-LM or llama.cpp) for as long as it runs. A request for the other engine waits until those are done, then unloads the first model.
  - Before this fix, a title on LiteRT-LM could unload a GGUF in the middle of its reply, or both models could be loaded at once.
- **A model added from Hugging Face is known at once:**
  - Settings are read before every on-device reply, not only when the model list loads. A chat sent right after launch, offline, used to fall back to the small offline model.
  - An unknown phone model is now an error, not a quiet switch.
- **Chat shaping (`llamaMessages`):**
  - The instructions leave the chat at least 40% of the room after the answer.
  - The notes that come with a turn (scene sheet, recalled moments) take at most 30% of it and are kept apart from the turn's own words.
  - A long note can no longer push out the newest message, and the prompt can no longer pass the context by its own estimate.
- **Stop reasons:**
  - Only `length` reads as a cut reply, which the app continues.
  - Running out of room or a failed MTP head is shown as an error, not continued into the same failure.
  - Stop during a too-long retry ends as cancelled, and a retry the plugin rejects is an error, not a reply that never ends.
- **Entries from settings are checked:** an imported or synced custom entry gets its file name from its id and a bounded context. Its repo, commit and path must be plain (no `..`).
- **Hugging Face:**
  - Gated repos say so and offer nothing to add.
  - A second tap on Add does nothing while the download runs.
  - A slower, older search does not overwrite a newer one.
  - "suggested" only marks a file that fits.
  - "MTP" is read from a name part, not any "mtp" in a name ("smtp").
  - A model trained on less than 4K gets that context.
- **Speed test:** it waits until no reply is being written, and its model cannot be deleted while it runs.

**Not changed**
- **Continue** on a GGUF sends "continue" as a note in a new user turn, rather than continuing inside the cut message: the app's prompt does not say which mode it is in.
- **KleidiAI:** llama.cpp fetches its KleidiAI kernels from GitHub when CMake configures, so the first Android build needs network access (CI has it).

**Tested**
- On this computer, with real models, `scripts/test-llama-host.sh` adds two checks: after a Stop the memory is kept (reused > 0, on Qwen 3.5 too), and a Stop just before a request stops it while the next request runs normally.
- Unit tests now cover:
  - the engine queue (a title on LiteRT-LM waits for the GGUF reply);
  - the order of the unload and the chat;
  - Stop before sending and during a retry;
  - a failed retry;
  - the non-length stop reasons;
  - an unknown phone model;
  - the budget for a huge card, long notes and one huge message;
  - checks on custom entries.

## 298. On-device models: one place in the model picker, each model's settings, and pictures from any chat model

**Asked:** Remove the side-menu on-device button and the old in-browser model. Add a "Local" chip to the model picker. Let other models use the image model. Show where a local model's settings are. Think of more quality-of-life.

**What changed**
- **One way in.** The side-menu **📴 On-device models** button is gone. The sheet opens from:
  - the model picker: **📴 Local** chip › **Manage on-device models** (the first row of that view);
  - Settings › Account & models: a row that says what is on the phone ("On this phone: 2 text models, 1 image model").
  The chip shows on any phone that can run them, with a count, and each model has a **LOCAL** badge and its engine.
- **The old in-browser model is removed.** That was Qwen2.5 0.5B on transformers.js: `local.worker.js`, the *On-device model* tick box and its tests. A chat set to it, or the old preference, is cleared once at start.
- **Each text model's settings (⚙ under the model):**
  - *Chat length*: up to the model's own for LiteRT-LM, up to 32K (or what it was trained on) for GGUF;
  - *Longest reply*;
  - LiteRT-LM: *Runs on* (auto/GPU/CPU) and *Draft head*;
  - GGUF: *CPU threads* (fast cores, or 1–8) and *MTP head* (as the speed test says, on, off);
  - Temperature, Top-K, Top-P, Min-P and repeat penalty, with a **Reset**.
  A line under the name says what it runs with. The chat's own sampler settings (a preset, a character) still win; then the model's; then the defaults.
- **Any chat model can draw.** With an image model on the phone, chat models get a `make_image` tool (prompt, negative, size 256/384/512, quality fast/good/best). The phone draws the picture and shows it under the reply; the model is told it is shown, not sent to it.
  - Settings › Tools (*Make pictures with the phone's image model*) and the image tab (*Chat models can make pictures with it*) switch it, on by default.
  - Helper agents do not get it.
- **🎨 Picture this** in a reply's ⋯ menu: the chat's model writes a picture prompt for that reply, and the phone draws it under the reply.
- **Memory:** the top of the sheet says which model is in memory, with **Let it go**, and *Keep a model loaded after its reply* (until the phone needs the memory, or 1/5/15/60 minutes).
- The image tab's size, steps and model choice are kept as the defaults for `make_image` and Picture this.

**Not changed:** Continue on a GGUF still adds a note in a new turn (decision 297).

**Tested**
- Unit: the settings (`tuned`, `ctxChoices`, MTP setting over the speed test), sampler precedence, `make_image` offered only with an image model, run, and the error without one.
- e2e:
  - the Local chip and badge, and the way to the sheet;
  - ⚙ settings reaching the engine (4K chat, CPU, top-K 20);
  - In memory / Let it go;
  - Picture this;
  - a cloud model calling `make_image` (offered, drawn at 384 with 12 steps, shown);
  - the Settings row.
- **Not tested on a phone:** threads and the GPU/CPU choice on real hardware, the keep-loaded timer, and the image tool with a real model.

## 299. Phone models use tools; the tool list checked for bloat

**Asked:** "Local model can't use tool? Check whether our tool definitions are bloated or just right."

**What was wrong**
- Phone models were marked as having no tools, so a chat with tools on sent them none.
- The tools panel said "another model gets these". That was not true: nothing else picked them up.

**The tool list, measured** (definitions plus the tool guide in the system prompt, about 3.6 characters to a token, with the rarely used tools held behind `load_tools` as they are by default):

| Tools on | Tools sent | Tokens |
|---|---|---|
| Web only | 6 | ~2.9K |
| Web + files + memory | 18 | ~5.6K |
| + shell + Python | 21 | ~7.7K |

That is about right for cloud models: decision 175 already holds the rarely used tools back, and these models have 128K+ of context. The largest single descriptions (`apply_patch`, `screenshot_page`, `memory`, `fetch_url`) carry rules the models need, so they stay.

For a 2–4B phone model with a 4–8K chat it is far too much: half the chat or more, before a word is said.

**What changed**
- **Phone models get tools.**
  - **The set:** at most 8 tools, and only the ones on in the chat: web search, read a page, list/read/write/edit files, memory, make a picture.
  - **Short definitions:** each is one line, its description cut to the first sentence (`web_search(query, num_results?: integer) – Search the web for current information…`).
  - **Short guide:** about 150 tokens of how to call a tool, in place of the 1–2K-token cloud guide. The whole block is about 400 tokens with every phone tool on.
- **Calls in the prompt.** LiteRT-LM and llama.cpp take chat turns, not tool definitions, so the app does what a server's template would:
  - It puts the tool list first in the instructions. A long character card is cut from its end, never the tools.
  - It reads `<tool_call>{"name": …, "arguments": …}</tool_call>` out of the reply (Qwen's own format; Gemma follows it from the instructions).
  - It also accepts a small model's slips: no closing tag, a trailing comma, Gemma-style `<|tool_call>`, a code fence, or a reply that is only the JSON.
  - Only known tool names count, so JSON in an answer is not taken for a call.
  - The call is never shown as words while the reply streams.
- **Results.** A tool result goes back as a `<tool_response>` turn, cut to a third of the chat length.
- **Not for side requests.** Titles, memory notes and other side requests never get tools.
- **The context chip** counts the phone set for a phone model.
- **The tools panel** now says "its replies are sent without them" for a model that has no tools.

**Tested**
- Unit:
  - the size of the phone set: under 700 tokens, and less than an eighth of the cloud set;
  - parsing of each form and slip, with unknown tools and JSON answers ignored;
  - the streaming filter (a tag split across pieces, a "<" that is not a tag);
  - the turns both engines get;
  - `streamLocal` turning a reply with a call into `onToolCalls`, and a side request getting no tools.
- e2e: Gemma (stand-in engine) with tools on calls `list_files`, gets a `<tool_response>`, and answers; the tag is never shown.

**Not tested on a phone:** how reliably real Gemma 4 E2B, Qwen 3.5 and the other GGUFs follow the format. Small models will sometimes answer without the tool, or call one badly; a bad call comes back as the tool's error, and the model can try again.

**Review fixes (Fable read-only reviews of 298 and 299)**
- **Tool results named.** Results come back named by their call; the engine's tool messages carry only the call's id.
- **Shared room for results.** The results of one step share half of what the chat has left after the instructions and the answer. Before, two big results could push the question and the call itself out of a 4K chat.
- **Code streams.** A reply that starts with a code fence or `{` streams at once. Only a reply that starts like `{"name": …` is held back as a possible call. What was held back is shown if the reply fails.
- **Calls cut off.** A call cut off by the length limit goes to the tool as it is, so the tool answers that its arguments were cut off. It is never shown as raw markup, and never "repaired" into a different call.
- **Parser.** A tagged call to a tool the chat lacks gets "not available", as from a server. `</tool_call>` inside the arguments, and a second call after one without its closing tag, both parse; the parser matches braces instead of using a regular expression.
- **Tool steps without tools.** A request without tools (the continuation after a cut, a title) still gets the chat's tool steps as text, never as the user's own words.
- **Written back as written.** The model's calls go back as it wrote them: its text, then the call, with the spacing the models write (`{"name": "x", "arguments": {…}}`). LiteRT-LM then keeps its conversation instead of reading the whole chat again each step.
- **Format first.** The tool block puts the call format before the list, so a cut of long instructions never takes it.
- **No MCP, no done check.** A phone model does not wait for MCP servers, and gets no "check your work" round (it has no tool to check with).
- **Inspector.** The inspector and the window divider look at the real model.
- **Make a picture (298).**
  - Stop while it is getting ready means nothing is drawn.
  - The speed test runs with the model's own chat length and threads.
  - A new *Keep a model loaded* choice counts from then; "until the phone needs it" stops a running timer.
- **Memory line (298).**
  - It follows loads and unloads, and checks with the phone (a failed load, or Android taking the memory back).
  - *Let it go* says "after this reply" while one is running.
- **Settings and switches (298).**
  - Changing the chat length, Runs on, threads or MTP of the model in memory lets it go, so the next reply uses the new setting.
  - The image tab's switch and the one in Settings › Tools stay in step.
- **Old model list (298).** The old in-browser model is also removed from the model list kept from last time.
- **Tool sets (298).** Characters' tool sets have a 🎨 Pictures group, on in the roleplay set.
- **Smaller fixes (298):**
  - threads are compared as asked, so a core count read differently never reloads mid-chat;
  - Top-K is a whole number;
  - a GGUF trained on less than 4K is not offered more;
  - Picture this uses the chat's model.

## 300. Thinking for phone models, from the 🧠 chip

**Asked:** "Is the local model thinking, or is thinking off? We already have a chip for reasoning/thinking for chats. Add it there."

**Before:** thinking was off on both engines (LiteRT-LM `ThinkingConfig(false)`; llama.cpp `enable_thinking = false`). Phone models said they could not think, so the 🧠 chip did nothing for them.

**What changed**
- **The chip.** Phone models now offer one level, **on**. The chip reads **🧠 off** by default and **🧠 on** after a tap, per model, as for cloud models. Off stays the default: a 2B model at 10–20 tokens a second can think for a minute before it answers, and the thought uses up the chat.
- **LiteRT-LM (Gemma).**
  - The conversation is made with `ThinkingConfig(on)`.
  - The thought arrives in the message's channels and goes to the reasoning panel.
  - Switching thinking starts the conversation again.
- **llama.cpp (GGUF).**
  - The chat template is rendered with thinking on.
  - A template that opens the thought itself (Qwen 3.5 ends the prompt with `<think>\n`) leaves the reply without its opening tag, so the engine says `<think>` first.
  - The app sends `<think>…</think>` to the reasoning panel, and the rest is the answer.
  - A reply with thinking on gets more room by default: half the chat, at most 3,072 tokens.
- **Side requests.** Titles, notes and other side requests never think.

**Tested**
- On this computer, with real models (`scripts/test-llama-host.sh`):
  - Qwen 3.5 0.8B with thinking on starts its reply with `<think>` ("Thinking Process: …");
  - SmolLM2, which has no thinking template, answers plainly;
  - a reply without thinking never has a `<think>`.
- Unit:
  - the splitter (tags split anywhere, no tags, a thought cut off);
  - the flag and the room reaching llama.cpp;
  - LiteRT-LM's thought channel;
  - titles never thinking.
- e2e: the chip shows off, then on, for Gemma, and both steps of a tool reply ask for thinking.

**Not tested on a phone:** whether Gemma 4's thought really arrives in LiteRT-LM's channels (the API has them; the channel name was not checked), and how long thinking takes on real phones.

## 301. Saving roleplay presets from the AI tool no longer wipes the settings

**Found by:** the UI study (docs/UI.md).

**The bug.** The `roleplay_presets` tool's save called `hooks.flushSettings`, which read the whole Settings form back into the settings. The form is filled only when Settings opens. In a run where Settings had not been opened, approving the tool therefore:
- cleared the API key;
- reset the prefs to the form's HTML defaults.

When Settings had been opened earlier, it put back stale values for prefs changed since in other sheets (memory, mode).

**The fix.** `flushSettings` reads the form only while the Settings sheet is open. That is the case it was written for: keeping what was typed on the preset page before another preset shows.

**Test.** The e2e for the preset tool now checks that the key and prefs survive. It fails without the fix (the key came back empty).

## 302. A UI study: docs/UI.md, and the two CSS bugs it found

**Why.** Older UI was being forgotten. New features grew second copies of controls that already existed (four
sampler editors, four thinking controls), and a reusable control (the 🧠 chip) was nearly left out for phone models.
Three read-only studies covered the chat screen, Settings and its sheets, and the design system.

**docs/UI.md** holds:
- where every control and sheet is, and every place it opens from;
- the helpers and classes to reuse;
- the bugs, duplicates and forgotten UI found;
- rules for new UI;
- a proposed clean-up (A–N), left for the owner to choose.

HANDOFF.md now says to read it before any UI work.

**Fixed now (clear bugs, small):**
- **Dark-theme code colours.** The light theme's highlight rules carried the `:root…` prefix on the first selector of
  each list only, so built-ins, regexes, attributes and parameters took the light colours (dark navy, brown) in the
  dark theme too. Every selector is now scoped.
- **Two tokens that no theme defines.** `--muted` now uses `--text-3`, and `--border` uses `--line`. Five dim texts
  (resume link, stale-memory note, word-diff deletions, voice status, recipe tags) weren't dim, and two borders
  (context toggles, prompt-test variants) were missing.

**Test.** An e2e reads the computed code colours in both themes. It fails without the fix.

**Found but not changed (awaiting a decision; docs/UI.md §3 and §5):**
- the header and the 🧠 chip ignore a persona's own model;
- the persona editor drops a model it can't list;
- prefs edited in two places;
- group chats can't open This chat;
- about 45 native dialogs;
- duplicated sampler, model-select, meter and toggle code;
- four icon mechanisms;
- the hard-coded design values.

## 303. UI clean-up, phase 1: one answer to "which model", thinking as a list, sheets over Settings, old paths

**Why.** The owner asked for the clean-up docs/UI.md recommends. This phase covers A, B, E, G and I, plus the three
small bugs found with them.

**A. One answer to "which model does this chat use".**
- `hooks.modelHere(conv)` says which model a chat's replies use and why: a pin, the preset, the character, or the
  app. `hooks.chatModel(conv)` gives the model itself.
- The header, the 🧠 chip, the start screen, the context chip and sheet, the image check, the attachment warning,
  Correct, /btw, the sampler note and the fast-model text all use it now.
- **The bug it fixes.** In a chat whose character had its own model:
  - the header named the app's model;
  - the 🧠 chip saved the effort under the app's model, so the tap did nothing;
  - picking a model in the picker changed the app's model, which the chat didn't use.
- **Picking a model now works the way it already did for a preset.** In a chat whose character or preset picks the
  model, the pick is kept for that chat (`conv.modelPin`). It now beats the character's own model too. Picking the
  character's model again removes the pin. "Use in chat" in the on-device models sheet does the same.
- **Opening a chat no longer sets the app's model to the chat's** when the chat picks its own.

**B. Thinking as a list.**
- The 🧠 chip opens a list of the model's levels, each with one line on what it does, and marks the current one. It
  saves the level for the model the chat uses. Phone models get Off / On.
- When a roleplay preset sets the effort, the chip says so and offers to edit the preset. Before, it gave a toast
  with an old path.
- The chip moved from the end of the row to right after Tools.

**E and G. Sheets over Settings.**
- The thirteen sub-sheets that used to close Settings now open over it: snippets, memory, mods, packs, recipes, rules,
  skills, saved tools, MCP, providers, usage, personas and your personas. Closing one returns to Settings.
- When a sheet over Settings closes, Settings refills its form (`hooks.sheetClosed`), so a later change there can't put
  back an old value. This covers memory on/off and learning, the agent mode, the default persona and the image tool.
  Small question sheets are left out: a pick there is not saved yet.
- Opening a chat (or a new one) closes Settings, so a persona's "Chat" from the manager over Settings lands in the
  chat.
- Android Back in providers, your personas, lorebooks, snippets and recipes returns to the list first (`data-back`).

**I. Old paths and dead UI.**
- About 57 "Settings › …" paths in the UI copy and tool results named pages that moved. Examples: "Settings › Linux
  terminal" is now under Connections, "Settings › MCP servers" too, and "Settings › Tools" is now "Tools & agent".
- Removed the always-hidden Plan chip and its handler, which used a native confirm().
- Removed CSS rules that matched nothing, and fixed misleading HTML comments.

**Small bugs.**
- The persona editor keeps a model that isn't in the list right now, shown as "(not available now)". Before, saving
  the persona dropped it.
- The inspector's "next reply" preview shows the thinking effort.
- `dailyBudgetM` and the agent-mode default are written through a new prefs object instead of being mutated in place.

**Tests.** The e2e `chatmodel.spec.js` covers:
- a character's own model in the header, the chip and the request;
- a pick kept for one chat only;
- the levels list;
- the memory sheet over Settings, staying in step;
- an unlisted model kept by the editor.

The chip tests in thinkoff, ccmodels and ondevice pick from the list.

**Not tested:** Android Back (needs the device; the handler clicks the visible `data-back` button).

**Review fixes (Fable).**
- **Closing a sheet over Settings reset the Roleplay presets page to the default preset.** Typing then went into the
  wrong preset. The refill now keeps the preset being edited and leaves the OpenCode Go card as the user opened it.
- **Settings stayed over the chat** after running a recipe, or adding an on-device picture, from a sheet over
  Settings.
- **Continue sent to the character's own model even when another was picked for the chat.** It now uses the model
  that wrote the message, then the chat's. A group speaker's own model still comes first.
- **The 🧠 list wrote an effort that replies ignored.** This happened when a roleplay preset sets the effort but no
  model. The chip now defers to the preset whenever its effort applies (`effortFor`), and a pin to a model that's gone
  no longer counts as a pin there either. "Edit the preset…" opens the chat's preset, not the default one.
- **Picking a normal model in a Claude Code chat whose character has its own model** set the app's model instead of
  the chat's. The chat now leaves Claude Code first, then the pick follows the usual rule.
- **A pin outlived a persona change.** Switching the chat's persona now drops a model picked over the old persona's.
- Three tool messages still said "Settings → Linux terminal" / "Settings → MCP servers"; they now give the right paths.

## 304. UI clean-up, phase 2: This chat for groups, sheets stack, findability, one sampler look

The second phase of the docs/UI.md §5 clean-up (D, H, C, and the rest of E).

**This chat for group chats (D).** A group chat had no way to its own settings: the name button opens the group
editor, and so did the chat menu's ⚙ item. The engine already applies a group's context limit, samplers, author's note,
lorebooks, story memory, tracker, output style and "me" persona; only the page was missing.
- The chat menu's settings item and the group editor's new "⚙ This chat's settings" button open This chat for a group.
- The persona box (a group has members, not one persona), the prompt box (a group's prompt is per member) and the
  "manage" row are hidden there; "👥 Group chat" reads "👥 Members" and opens the group editor.
- The name button still opens the group editor.

**Sheets stack (E).** A sheet opened while another is open now sits on top of it, whatever their order in index.html.
`openSheet` gives a newly opened sheet a higher layer than the ones open; sheets with their own layer (the pickers,
dialogs) keep it. Before, a sheet earlier in the file opened under one later in it, so several openers closed the sheet
they came from to be seen – losing what was typed there. `openSheet` also fires a `sheet-close` event on the sheet.

**Findability (H).**
- Settings search also finds the settings inside the sheets Settings opens: Memory, Usage, On-device models and MCP
  servers. A result names the path ("Tools & agent › 📊 Usage") and opens that sheet over Settings.
- 📚 Lorebooks has a button on Settings › Roleplay and a "📚 Lorebooks…" link beside the persona editor's lorebook
  choice. Lorebooks opens over the sheet it came from (the persona list, the editor, This chat) instead of closing
  them, so an unsaved persona is kept; a lorebook made there shows in the editor's and the "me" sheet's choices, and in
  This chat's world-info list, when Lorebooks closes. The two lorebook `<select>` fillers are one function.
- Two prefs that had no setting got one: how often each persona's notes are updated (`episodeEvery`, Settings › Memory)
  and how long Python may run (`pyTimeout`, Settings › Tools & agent). A saved value between the choices shows as the
  nearest one. The global `outputStyle` keeps no setting of its own: it is only the fallback ('default') for a chat
  that picks none, and This chat sets it per chat.

**One sampler look (C, in part).** The phone model's ⚙ samplers use the same fields as a chat's and a character's
(`.sampler-grid`/`.sampler-f`), and This chat's sampler box on a phone model shows the phone model's values (its ⚙, or
the engine's defaults) greyed as what an empty field gives (`localSamplerHints`). Not done: the ⚙ panel still saves
per model through its own code, and a persona's temperature is still its own choice beside its sampler box – folding
them in changes saved data and was left for later.

**Tests.** `uiphase2.spec.js`: a group's This chat from both ways in, with its author's note in the request; Settings
search into Usage and Memory, and the stacking order; Lorebooks over an unsaved persona and the new book in its list;
the Roleplay link and the two new prefs saved. `ondevice.spec.js` checks the greyed phone values.

**Not tested on a phone:** the stacking with Android Back (Back closes the top sheet as before).

**Review fixes (Fable).**
- **Back closed the sheet under the top one.** Back took the open sheet latest in the page as the top one, which is no
  longer true: with 📚 Lorebooks over the persona editor, Back closed the editor and its unsaved edits. Back now takes
  the open sheet with the highest layer (then the latest in the page).
- **The layer only grew while a sheet stayed open.** After about 20 sub-sheets opened over Settings, new sheets
  covered the toasts (layer 60), and at the cap the old order came back. A sheet now opens one above the highest open
  sheet, so the layers stay as low as the stack is deep (at most 59).
- **"Change persona" in a group's 📎 menu** led to This chat, which has no persona there; it opens the members again.
- **This chat in a group** no longer offers "Can write first" (groups never write first), and its context-limit
  default no longer names the first member's limit. "⚙ This chat's settings" opens over the group editor instead of
  closing it, so members or a scenario changed there are not lost; "👥 Members" goes back to it as it was.
- **Tapping the persona editor's "Lorebook" label opened Lorebooks** (the button was inside the label); the link sits
  under the choice now.
- **Settings search into a sheet that draws its rows again** found the row again by its words after the sheet opens,
  and the index is read again after such a sheet closes.
- **A saved value between the choices** (a backup's `pyTimeout` of 900) shows as its own choice and is kept on save,
  instead of being rounded to a neighbour.

## 305. Claude Code roleplay: the reply instructions after the message, and the preset's length as words

**Report.** The owner's roleplay preset asked for "1–4 short paragraphs under 300 words"; on Claude Code the replies
were much longer.

**Why.** Two things worked against the preset on Claude Code (decision 238 split a roleplay prompt into a session part
and a per-message part):
- Everything sent per message – the world info, the author's note, *and* the post-history instructions and the
  preset's note – went in one "[Roleplay context …]" block **above** what the user wrote. For every other model the
  post-history instructions come after the chat, the last thing read before the reply; that is where presets (and
  SillyTavern) put "how long, how to write". Above the user's message, under a heading that says "context", they are
  easy to read past – most of all in a long session whose earlier replies were long.
- The preset's **max new tokens** did nothing: Claude Code takes no token limit, so a length set there never reached it.

**Change.**
- `hooks.rpTurnContext` returns `{ before, after }`. Before the message: world info, the card's depth prompt, the
  author's note, and the preset's note when its depth is above 0. After it, under "[How to write your reply – follow
  it, never mention it]": the post-history instructions (the card's, with `{{original}}`), the preset's note at depth 0,
  and "Length: at most about N words" from the effective max new tokens (chat › character › preset; N ≈ 0.75 × tokens,
  rounded to 10).
- `withTurn(turn, body)` in acp-ui.js builds the message for a send and for the inspector's "Next reply" alike.
- The main prompt (pre-history) is unchanged: it goes with the session when it starts, and a changed one starts a new
  session.

**Note for users.** A card's own system prompt or post-history instructions replace the preset's (as in SillyTavern;
`{{original}}` inside the card inserts them). The inspector (chat ⋮ › More › Inspect) shows exactly what went to
Claude Code.

**Tests.** `ccroleplay.spec.js` adds a preset: its main prompt is in the session; its instructions, depth-0 note and
"about 300 words" (400 tokens) come after the user's text and not before it.

**Not tested on a phone:** how closely real Claude Code keeps to the length – the order and the words are what the app
controls.

## 306. Claude Code can draw with the phone's image model (make_image over MCP)

**Report.** In a Claude Code chat, "surprise me, use the make image tool" found no such tool: Claude Code went looking
in another MCP server it had ("glint"), which failed to start.

**Why.** Chronicle gives a Claude Code chat its phone tools over its own MCP server ("chronicle"), but only those in
`CC_TOOLS` (src/cctools.js). `make_image` (decision 298) was added for the app's own models and phone models and never
put on that list, and the runner for Claude Code's tool calls had no `makeImage` in its context.

**Change.**
- `make_image` is in `CC_TOOLS`, under the same switches as for any model: tools on in the chat, Settings › Tools &
  agent › "Make pictures with the phone's image model", and an image model on the phone.
- The Claude Code tool runner passes `makeImage: hooks.makeImage`. The picture goes under Claude Code's reply the way
  `show_image` does (decision 225); Claude Code gets the text result. The bridge waits up to 30 minutes for a tool, so a
  slow picture is not cut off.
- A chat's tool list is part of what a Claude Code session starts with, so the first message after updating starts a
  new session (with the chat so far as context), as for any change of tools.

**Tests.** `ondevice.spec.js`: a Claude Code chat on a phone with an image model – `make_image` is in the tools it
lists, its call makes the picture on the phone (prompt and quality reach the image engine) and the picture shows under
the reply.

**Not tested on a phone:** a real Claude Code calling it, and a real image model.

## 307. More image settings, and longer chats for LiteRT-LM models

**Asks.** "The image model Anything V5 – the settings for it are limited, like steps and resolution?" then "yes add
those" (shape, seed reuse, CFG, more steps, the same for `make_image`). Then, on Gemma 4 E2B's Chat length of 2K/4K/8K:
"why limit the parameters on the local model?"

**Image settings (Models › Image tab).**
- **Shape**: square, portrait or landscape. Size is now the long side (Large 512 / Medium 384 / Small 256); the short
  side is ¾ of it in multiples of 64 (512 → 384 × 512). The engine takes 128–512 in steps of 64, and these models were
  trained at 512, so larger is not offered. The size line under it says the pixels.
- **Steps**: 40 and 50 added (the engine's limit is 50).
- **CFG** (how closely the picture keeps to the prompt): a 3–12 slider, 7.5 by default; the engine and `make_image`
  accept 1–15.
- **Seed**: empty is a new one each time. Each picture has "🔁 Same seed (N)": it fills the seed, so a changed prompt
  gives a variation with the same layout; 🎲 empties it. The seed is not remembered between visits; shape, steps, size
  and CFG are.
- **NPU**: the ⚡ NPU builds make only 512 × 512 (the native side forces it). Another shape or size now runs on the GPU
  or CPU instead of coming back square, and the size line says so.
- **`make_image`** takes `shape`, `cfg`, `seed` and the quality `finest` (50 steps). Its result says the size, steps,
  CFG and seed, and how to make a variation; the caption has the size and seed.

**Chat length for LiteRT-LM models.** The 2K–8K list was this app's choice, not a known limit: a `.litertlm` file does
not say the longest chat it was converted for, so the list stopped at the catalogue's length. The engine takes the
length when it loads; a file converted for less, or a phone without the memory, fails to load. Now:
- A LiteRT-LM model offers up to 32K, as a GGUF does, with "Past 8K the file may not load on this phone – then the app
  goes back to 8K by itself".
- When a longer length than the model's own fails before any word of the reply, the same reply is asked again at the
  model's own length, the setting goes back to the default, a toast says so, and that length (and above) is not offered
  for that model again (`ctxRefused` in its settings). An error after the reply began is shown as before. A Stop is not
  retried.
- A longer chat uses more memory and reads a new chat more slowly; the hint says that, as before.

**Review fixes (Fable).**
- Only "the model did not load" goes back to the default length. The native side now marks a load failure (`load` on
  its error event); a missing file, the image engine being busy or a failed turn are shown as before, and the setting
  is kept.
- Asked for more than the model's own length, a GPU that refuses is an error, not a quiet move to the CPU at 32K (very
  slow): the app goes back to the model's own length, where the GPU is tried again. A phone whose GPU never works can
  pick "CPU only" for a long chat. The model's own length goes to the native side as `ownTokens`.
- A refused length can be offered again: the model's ⚙ says "32K would not load on this phone" with "Offer 32K and
  longer again" (Reset to defaults also clears it). An open ⚙ shows the change at once.
- The refusal saves both settings in one go and does not let the model go under the retry.
- A seed below 0 (-1 is often meant as "random") is a new seed; a CFG that is not a number uses the Image tab's.
- The status line says "Starting…" when a picture starts, so it never shows the last picture's line for this one.
- An app whose phone is killed for memory while loading (a native out-of-memory) cannot be caught: the next start
  loads at the setting again. Not handled.
- Switching between square (NPU) and other shapes on an NPU phone restarts the image engine each time: correct but slow.

**Tests.** Unit: `imageDims`, `clampSteps`, `clampCfg`, `cleanSeed`, `npuCanMake`; `make_image` with a portrait,
`finest`, CFG and seed; LiteRT chat lengths up to 32K and after a refusal. E2E (`ondevice.spec.js`): a landscape at 50
steps and CFG 9 reaches the engine at 512 × 384; Same seed fills the seed and the next picture uses it; the settings are
kept; a portrait with an NPU build runs without it and the note says why; Gemma set to 32K on a phone that refuses it
gets its reply at 8K, the setting goes back, 32K is not offered again and can be offered again. Unit
(`locallength.test.js`): a load failure is retried at the model's own length with `ownTokens`; another error is not.

**Not tested on a phone:** real pictures in portrait/landscape, CFG and a kept seed with Anything V5; the NPU fallback
to GPU/CPU; whether Gemma 4 E2B or the other LiteRT files load at 16K or 32K on a real phone, and how a refusal looks
from the real engine (any error before the first word is treated as one).

## 308. Pictures made on the phone are kept in the chat's workspace

**Ask.** "Where do the generated images go? Where is it stored?" – then "you can make it save into the workspace".

**Before.** A picture was only in memory: on screen in the Image tab, and inside a chat's message when added to it (or
made by `make_image` / 🎨 Picture this). Nothing was written as a file unless the viewer's Download or Save as was used.

**Change.** Every picture made for a chat is also a file in that chat's workspace, `images/image-<seed>.png` (the same
seed again: `image-<seed>-2.png`, …, so a variation never writes over the first):
- the Image tab: the chat on screen; the status line says where it was saved;
- `make_image` from any chat model or Claude Code: the chat that called it; its result tells the model the path, so it
  can use the file (attach it, edit it with Python, show it again);
- 🎨 Picture this: the chat of that message.
The picture under the reply keeps showing as before; its tooltip is the workspace path. From the workspace the usual
Save / Share / Save to the phone folder work, and the files go with the workspace into backups and exports. A save that
fails does not fail the picture.

**Review fixes (Fable).**
- A chat with nothing in it yet (a new chat) is not saved, so an Image-tab picture made there is not filed; it goes into
  the workspace when it is added to the chat. Otherwise a workspace with no chat would be left behind.
- "💬 Add to this chat" on a picture made while another chat was on screen writes the file into the chat it is added
  to, so the path under the picture is in that chat's workspace.
- `make_image` saves into the workspace object its tool run is using (the one synced to Claude Code's folder after the
  call), not a second copy of it.
- A picture with no seed from the engine is named by the time.
- Every Image-tab picture in a chat is kept (that is the ask); old ones are deleted in the chat's files like any file.

**Tests.** E2E (`ondevice.spec.js`): a picture in an empty chat is not filed until it is added, then it is
`images/image-42.png`; the same seed again in that chat is `images/image-42-2.png`, said on the status line, and both
are listed in the chat's files. Unit: `make_image` says the path.

**Not tested on a phone:** the saved files with a real image model.

## 309. GGUF models can run on the phone's GPU (llama.cpp's OpenCL backend for Adreno)

**Ask.** "The gguf models only work on the CPU? No GPU?" (a RedMagic 11 Air: Snapdragon 8 Elite, Adreno 830, 12–16 GB),
then "do what you recommend".

**Why it was CPU-only.** llama.cpp was built with only its CPU backend (decision 296), which runs on every phone. The
same llama.cpp release carries an OpenCL backend made by Qualcomm for Adreno GPUs (verified upstream on Snapdragon 8
Gen 3 and 8 Elite; Adreno 7xx/8xx; most phone Adreno 6xx drivers are too old), handling Q4_0 (fastest), Q4_1, Q5_0/1,
Q8_0, Q4_K, Q5_K, Q6_K, MXFP4 and IQ4_NL.

**Change.**
- **Build.** llama.cpp's OpenCL backend is built with the app, against Khronos' OpenCL headers and loader (Apache-2.0,
  pinned in `scripts/fetch-llama.sh`). The loader is only linked against and is left out of the APK: on the phone the
  backend uses the phone's own `libOpenCL.so` (already allowed in the manifest for the image engine). Qualcomm's
  prebuilt binary kernels are not fetched; the backend's own Adreno kernels are used. The vendored llama.cpp is
  unchanged.
- **Loaded only when asked for.** The backend is a library of its own name (`libchronicle_gpu_opencl.so`), so the
  start, which loads the CPU backend in the variant the chip runs best, does not touch OpenCL. It is loaded the first
  time a GGUF model is set to the GPU: a phone whose driver misbehaves is untouched otherwise.
- **Per model:** the ⚙ of a GGUF has **Runs on: CPU (default) / GPU (Snapdragon Adreno), else the CPU**. On the GPU
  every layer is offloaded; on the CPU nothing is (no device is given to llama.cpp, so not even a large batch's work
  goes to the GPU). Changing it loads the model again.
- **Fallback.** No GPU llama.cpp can use, or the GPU cannot load the model (memory, an unsupported type): the model
  loads on the CPU, and a toast says so once, with why. The Models sheet's "In memory" line says where the model runs
  ("· on the GPU (QUALCOMM Adreno(TM) 830)" or "· on the CPU").
- The default stays the CPU: the GPU is not yet measured on a real phone, and on phones other than recent Snapdragons
  it does not run.

**Tests.** Unit: a GGUF's backend is the CPU unless set to the GPU. E2E (`gguf.spec.js`): set to the GPU, the request
asks for it, the summary and "In memory" say GPU (with the device); on a phone without one the reply comes from the CPU
and a toast says why; set back, the CPU is asked for. The engine's own CPU path is still checked by
`scripts/test-llama-host.sh`.

**Not tested on a phone:** everything on the GPU itself – that the backend loads with the phone's driver, the speed
against the CPU (reading the chat and writing the reply), memory use, which quantizations are fastest, and the
fallback when the GPU refuses a model.

**Review fixes (decision 309).** A read of llama.cpp's OpenCL backend showed that failure there is often an abort,
not an error:
- **Too big for the GPU.** Running out of GPU memory part way through a load ends the app (`CL_CHECK` asserts). Before
  trying the GPU, the engine compares the file (+15 %, +512 MB) with the smaller of what the GPU reports and what the
  phone has free (`MemAvailable`). A model that does not fit loads on the CPU: "too big for the GPU: it needs about
  9.1 GB and the GPU has about 6.2 GB free".
- **A GPU load that ends the app anyway** (a kernel the driver refuses calls `exit`). The model's name is written to
  a marker file before it loads on the GPU and removed after its first reply or a normal unload. Found at the next
  start, that model runs on the CPU, saying why, until the user chooses the GPU for it again (`retryGpu`).
- **Kernel cache.** `GGML_OPENCL_KERNEL_CACHE_DIR` is set to the app's cache folder. Without it, llama.cpp looks in
  `/data/local/tmp`, which an app cannot write, and compiles every kernel again on each load.
- **Memory type.** On Adrenos before the 8xx, the chat's memory stays F16. Their OpenCL attention does not take Q8,
  so attention would run on the CPU every token. 8xx (the 8 Elite's 830) keeps Q8.
- **No symbol versions** against `libOpenCL.so`: the Khronos loader's version script is dropped. Without this, the
  backend needed `OPENCL_1.0…3.0`, which a vendor's library may not define. NEEDED stays the unversioned
  `libOpenCL.so`; checked in the APK with readelf.
- **Clearer reasons.** "The GPU part of the engine did not load on this phone" is now told apart from "no GPU
  llama.cpp can use". A build without the OpenCL sources warns at configure time.
- **JS.**
  - Where the model ran is compared without " (llama.cpp)", so the sheet is not redrawn on every reply.
  - The speed test records where it ran.
  - The MTP choice measured on the CPU is not used on the GPU, and the other way round.
  - The fallback toast comes again after the model is let go of.

Tests:
- Unit: the MTP choice applies only where it was measured.
- E2E: choosing the GPU asks the engine to retry it; the "too big" reason is shown.
- Host engine: a GPU load with no GPU falls back to the CPU, says why, and answers.

Still not tested on a phone: whether the fit estimate is right on Adreno, and the crash marker after a real abort.

## 310. More from the image engine: Euler a, start from a picture, paint what to change, 4× upscaling, two more models

The image engine we ship (local-dream as Off Grid builds it) could already do more than Chronicle asked of it. Its
strings and command line match upstream local-dream v2.3–v2.4, which was read for each request format:
- the `euler_a` sampler;
- `image` + `denoise_strength` (img2img);
- `mask` (inpaint);
- a `/upscale` endpoint for local-dream's NPU upscalers.

What changed:
- **Two more models:** ChilloutMix (photo-like people) and CuteYukiMix (soft anime), from xororz/sd-mnn at the pinned
  commit, each with its NPU builds from xororz/sd-qnn (8gen1, 8gen2, min).
- **Sampler** in the Image tab: DPM++ 2M (the default, sharp) or Euler a (softer, more varied). It is kept with the
  other image choices and is what chat models get unless they ask.
- **Start from a picture** (🖼 in the Image tab, or ✏️ *Change this* on a result).
  - The picture is cut to cover the size asked and sent as a PNG. Its shape is set to the picture's own; the saved
    choice is not changed.
  - **How much to change** goes from 0.1 (a touch) to 0.95 (only the layout stays); the default is 0.6.
- **Paint what to change.** 🖌 paints translucent red over the picture, with a thin, normal or wide brush. The paint
  becomes the mask: white where painted, black elsewhere, at the size asked. Only that part changes.
- **The NPU and a start picture.** A start picture needs the model's picture encoder. An NPU build without
  `vae_encoder.bin` leaves that picture to the GPU/CPU, and a CPU download without `vae_encoder.mnn` says so instead
  of failing in the engine.
- **4× sharper** (🔍 on a result).
  - local-dream's upscalers are built for Qualcomm's NPU only (xororz/upscaler, pinned): Real-ESRGAN x4plus anime 6B
    for drawings, and 4x-UltraSharp V2 Lite for photos. The one that suits the model's style is used, in the build for
    the phone's chip (~8–24 MB), with the NPU runtime once.
  - They run in a small engine of their own (`--upscaler_mode`, port 18082), so the image model in memory is not let
    go. Pictures up to 1024 a side are taken; 512 → 2048.
  - The result is a JPEG kept next to the original as `images/image-<seed>-4x.jpg`. The upscalers have their own rows
    in the Image tab (download, delete), shown on Snapdragon phones only.
- **Chat models:** make_image takes `sampler`, `start_from` (a workspace picture), `change` and `upscale`.
  - The result says what was done and how to change the picture again.
  - `upscale` is used only when an upscaler is on the phone; otherwise the result says it was not done. A chat model
    never starts a download.

Licences:
- Real-ESRGAN is BSD-3-Clause.
- 4x-UltraSharp V2 Lite (Kim2091) is CC BY-NC-SA 4.0, non-commercial like the engine.
- Both are credited in the Models sheet and THIRD_PARTY.md.

Tests:
- Unit: the new models' NPU builds; the upscaler for each chip and style; sampler, strength and shape helpers;
  make_image passing the new arguments and saying the result.
- E2E (`ondevice.spec.js`, image extras):
  - Euler a is sent and kept.
  - *Change this* starts from the picture at 0.4.
  - Painting sends a mask that is white where painted and black elsewhere.
  - Clearing sends no picture.
  - 🔍 downloads the runtime and this chip's drawings upscaler, upscales, and the 4× JPEG is added to the chat and its
    workspace.

**Not tested on a phone:** all of it against the real engine – Euler a's look, img2img and inpaint results, whether
the NPU builds carry a picture encoder, and whether the upscaler engine starts with Off Grid's QNN runtime (2.28).

### 310 review fixes (Fable)

- **A Stop left over** from an earlier picture no longer turns an upscale failure into "cancelled". The flag is reset
  when the upscale starts, and a Stop during the upscaler's start-up now ends the wait.
- **The NPU image model and the upscaler together.** local-dream never runs its upscaler beside an image model on the
  NPU. When the first try fails while the image engine is up, that engine is let go and the upscale is tried once more.
- **A start picture's shape** is kept with the picture. It survives the sheet being drawn again, a change to another
  setting does not save it as the default, and Generate uses it.
- **One job at a time.** The upscale checks again after its download, so a picture started meanwhile is not raced.
  A chat model's upscale stops with the chat's Stop.
- **A start picture on the GPU/CPU because the NPU build has no picture encoder** now says so ("not on the NPU: …"),
  instead of "(the NPU refused: )" with no reason.
- **Smaller fixes:**
  - `start_from` paths are cleaned the way the workspace cleans them (`./images/x.png`).
  - The upscalers are found on the phone, and found missing, like the models.
  - The chat keeps a copy of a 4× picture at most 1600 pixels a side; the full one is the workspace file.
  - A transparent start picture is put on white, not black.
  - Clearing the picture mid-stroke no longer throws.

E2E: the start picture's shape stays through a redraw, is sent (384 × 512), and goes back to the saved one when the
picture is cleared.

## 311 – The persona tools take a picture the assistant made

Asked: "it can't save an image to the persona using its own created image like when it crops an image it can't use it.
I need to save it and resend it to the chat."

save_persona, save_character and edit_persona took only `image` (the n-th picture the user sent). Now they also take
`image_path`, a picture file the assistant has:
- a workspace path (a crop it saved, a make_image result in `images/`);
- `/phone/<path>`;
- an absolute path in the Linux shell.

It is read the way show_image reads files; the reading is now one shared helper. It is kept at most 1600 pixels a side,
PNG kept as PNG.
- When both are given, `image_path` wins.
- A file that cannot be read stops the tool with its path and the reason, and nothing is saved.
- The approval and the result name the file ("with the picture avatar.png").
- The creator prompt and the Persona Maker say to use `image_path` instead of showing the picture and asking for it
  back.

Unit (`creator.test.js`):
- a persona saved with a workspace file;
- `image_path` preferred over `image` for a character;
- a missing file names itself and saves nothing;
- without a file reader it says to use `image`;
- all three tools offer the argument.

**Not tested on a phone:** a shell or `/phone/` path through a real persona save (the same reader as show_image).

## 312 – local-dream v3: SDXL, Z-Image Turbo and FLUX.2 Klein 4B on the 8 Elite's NPU

Step 3 of the image plan. Asked choices:
- NPU runtime: "your chip only";
- new models: Z-Image Turbo and FLUX.2 Klein 4B;
- SDXL: yes.

**The engine.** The engine is now local-dream v3.0.0-alpha.8, taken from xororz's own signed release APK and pinned by
SHA-256. Each file taken from it is checked against its own SHA-256 (`scripts/fetch-sd.sh`; `LD_APK=` takes a local
copy where GitHub's release files cannot be reached).
- It replaces the 2.x build that Off Grid AI shipped.
- It adds `libdit_engine.so`, a stable-diffusion.cpp/ggml engine for the DiT models.
- v3's command line is new (`--type sd15cpu|sd15npu|sdxl|zimage|klein …`), and the old flags make it exit. The plugin
  speaks only the new one.

**Qualcomm's NPU runtime ships in the app.**
- It is QNN 2.51, the version v3 is built against. It has no public download, and Off Grid AI's copy is 2.28.
- Only the Snapdragon 8 Elite's part (Hexagon V79) is kept, plus the DiT engine's V79 NPU library. That adds about
  37 MB to the APK; all chips would add about 200 MB.
- Qualcomm's licence and notice ship next to it.
- On first use it is copied to private storage, stamped with its version and the app's update time, and copied again
  after an update. The old downloaded `qnnlibs` folder is deleted.
- Other Snapdragons lose the NPU and make pictures on the GPU/CPU. Their NPU builds downloaded before this stay on the
  phone until removed.

**SD 1.5.**
- The models and NPU builds are unchanged: the `8gen2` builds suit the 8 Elite.
- On the NPU they now also make 768 and 1024, and 512 × 768 / 768 × 512 / 768 × 1024 / 1024 × 768: the size patches the
  builds carry, picked by the plugin.
- Any other size runs on the GPU/CPU at most 512, and the size note says so.

**SDXL** (xororz/sdxl-qnn, NPU only, 1024): Illustrious XL v16 and CyberRealistic XL v10, each also as a "fast" DMD2
build.
- The fast builds' defaults are LCM, 8 steps, CFG 1.
- A non-square picture is asked for with the engine's `aspect_ratio` (3:4 or 4:3). The size note says "made at
  1024 × 1024 and cut to this shape".
- On a phone with less than 15 GB of RAM it runs with `--lowram`.

**DiT** (NPU, 1024 / 768 / 512, needs about 11 GB of RAM):
- Z-Image Turbo: 8 steps.
- FLUX.2 Klein 4B: 4 steps.
- Each is four files (model, text encoder, VAE, tokenizer) from their makers' pinned Hugging Face commits, each checked
  by SHA-256. They download one after another into one folder, under the names the engine expects, and show as one
  download (one Pause).
- They have their own sampler and CFG 1 built in: the Image tab turns those settings off and says "its own sampler".
  They take no start picture or mask.

**Settings per model.**
- Steps, CFG, sampler and size are now kept per image model. A model with defaults (the fast SDXL builds, the DiT models)
  starts from them, not from the last model's.
- The size list is the model's own.
- The CFG slider now goes down to 1.
- The samplers are v3's: DPM++ 2M (Karras), DPM++ SDE, Euler (a) and LCM.

**Smaller changes.**
- The engine is asked for PNG, which is smaller over the socket than raw pixels.
- The upscalers run through the same runtime.
- Credits: the in-app credits and THIRD_PARTY now name local-dream v3, stable-diffusion.cpp/ggml, Qualcomm's runtime and
  terms, and each new model's licence (DMD2 is CC BY-NC 4.0).

APK: +37 MB of runtime and +56 MB of DiT engine.

Tests:
- Unit: the 8 Elite only gets the NPU; the SDXL/DiT catalogue, with pinned files and the engine's names; the sizes per
  model; the patch sizes; the new samplers.
- E2E:
  - the SD 1.5 NPU build without a runtime download, making 512 × 768 on the NPU and a 384 × 512 off it;
  - Z-Image Turbo downloaded as four files and made at 1024 with its own settings;
  - SDXL fast with LCM/CFG 1 as a portrait;
  - each model's choices coming back.

**Not tested on a phone:** all of the v3 engine. In particular:
- the runtime copy and its stamp;
- SD 1.5 at the patch sizes;
- SDXL and `--lowram`;
- whether Z-Image Turbo and FLUX.2 Klein fit in 12 GB;
- the DiT environment (library paths);
- PNG output;
- the upscalers on the new runtime.

Not done: the hi-res fix and FLUX.2 Klein's reference pictures.

### 312 review fixes

The engine's arguments, environment and request fields were checked against upstream and match. The fixes:
- **SDXL start picture in portrait or landscape.** SDXL makes such a picture at 1024 × 1024 and cuts the middle out, so
  a start picture cut to 768 × 1024 came back zoomed in. It now goes in the middle of a 1024 square, on a blurred copy
  of itself, with the paint in the same place.
- **Painting on Z-Image / FLUX.2 Klein.** Their mask was dropped, so the whole picture changed. It is now sent: upstream's
  DiT engine paints too.
- **Stop while the engine starts** (up to 4 minutes for SDXL) now stops it at once. A Stop is no longer taken for the
  NPU refusing, which would have marked the NPU build as failed and started the CPU one. A Stop given while the picture
  waited for the worker is no longer forgotten: the old Stop is cleared when the picture is asked, not when it starts.
- **The old downloaded runtime** (138 MB) is deleted on every phone, not only on the 8 Elite.
- **Old NPU builds** a phone can no longer run (any chip but the 8 Elite) are named in the Image tab with their size,
  and can be deleted in one tap.
- **A download left half-way** (a DiT model can leave 6 GB) shows "Resume · N to go" and "Delete the N downloaded".
  Pausing between two of a DiT model's files now stops it instead of going on to the next.
- **The upscaler** no longer starts beside SDXL or a DiT model on the NPU: the image engine is let go first.
- **A failed runtime copy** (a full disk) falls back to the CPU build like an NPU refusal.
- **`--lowram`** is used under 14 GiB (a 12 GB phone). A 16 GB phone reports about 15 GiB.
- **DiT sizes.** The sizes are 1024 and 768 (local-dream makes no side under 512), and 1024 is the default.
- **The Image tab** no longer resets the CFG slider while a download ticks. The added step choices (4, 8) do not pile
  up.
- **Licences:**
  - CyberRealistic XL is OpenRAIL++-M.
  - happyyzy's stable-diffusion.cpp fork is credited.
  - zhiyuanasad's files are marked "other" with no licence text, and this is now said.
  - Where Qualcomm's licence files are in the APK is now said.

E2E: on a phone with an 8 Gen 2:
- a Z-Image download left after its first file shows what is left and can be deleted;
- an old NPU build is named and deleted.

**Not tested on a phone:** all of the above that runs natively (Stop during a start, the SDXL square framing, DiT
painting, the upscaler after SDXL).

## 313 – Less cramped menus on a phone

Asked, with a screenshot of the ⋮ chat menu at a large text size: "Improve cramp UIs like this. If you can visually see
how they look while you improve them that would be good."

In the screenshot, every row of the menu was a box of its own. With More open, the menu ran under the navigation bar,
and the title and first rows were scrolled off the top. Each change below was checked in a screenshot of a 412 × 915
phone in dark mode at text sizes L and XL, before and after.
- **The boxes were a bug.** The chat memory list uses the same class names (`.cm-item`, `.cm-head`), and its bordered
  row style applied to the menu too. The memory list's rules are now kept inside `.chat-mem-list`.
- **The ⋮ menu:**
  - Search, Fork, Pin and Rename are one row of four tiles. The full name is the button's title.
  - Rows are a little shorter (2.5 rem).
  - A long label wraps instead of being cut ("Compact older messages", "Make a chat persona from …").
  - The menu is a little wider (296 px).
  - The More list is in groups:
    - what the AI does;
    - the prompt tools;
    - export and archive;
    - delete, on its own.
  - With More open, the whole menu fits on screen at L and XL, title included. The side menu's shorter version gets the
    same tiles (Fork, Pin, Rename).
- **A reply's menu:** the hints ("The later messages are kept", "Changes only what you say", "A new chat with the
  conversation up to here") are a second line under the action, not run-on text. The icons sit in one column.
- **The Tools popover:** a tool group that wraps continues under its text, not under its icon.
- **Checkboxes** sit at the first line of a label of several lines (Smart memory) instead of half-way down.
- **Personas:** "+ New" takes only the room it needs, so "Import card" and "Lorebooks" are no longer cut.

The screenshots come from a local Playwright script (not committed), which opens the menus and sheets in turn.

**Not tested on a phone:** the real WebView's font scaling on top of the app's text size. If Android's own font size
is also large, the menu may still need to scroll.

313 review:
- The Tools popover's switch row, the one toggle in a taller row, stays centred.
- The icon column of the reply menu and the Tools list is only as wide as an icon, so a label without one keeps the
  full width.
- What scoping the memory list's styles also did:
  - memory rows are back to their own look, with buttons at the top of a long memory;
  - the menus' small titles are no longer in capitals, a style that had leaked in from the memory list.

## 314 – The picture while it is made; the Image tab remembers what was typed

Asked: "when generating an image in chat no preview or which steps it is currently on. Show a preview with a slow
loading bar steps. Show a preview too in the on device model screen. In the on device model screen save my prompts and
settings so I can continue it next time. Negative prompt make it multiline. Positive and negative prompt by default make
the box bigger."

**The picture so far.** local-dream v3 can send a look at the picture while it is made (`show_diffusion_process`). The
app asks for one about every quarter of the steps (`show_diffusion_stride` = steps ÷ 4, rounded up), as a JPEG, so the
picture that is kept is still the PNG. Each look is one more decode of the picture, which is why it is not sent every step.
- **One block, in two places** (`src/app/imagelive.js`): the picture so far, a bar, and "Step n of N".
  - It is shown under the reply in a chat, for make_image from a chat model, for Claude Code, and for 🎨 Picture this.
  - It is shown in the Image tab, where the last picture was until the new one is made.
  - The block is made once and then updated, so a redraw of the reply does not reload the picture or reset the bar.
- **The bar moves on slowly.** It goes to the step reached, then creeps towards the next one over about the time a step
  has taken so far, never past 90% of that step. The time is measured from step 1 (step 0 is the engine starting, much
  longer than a step), so the creeping starts at step 2. Before step 1, a stripe slides along the bar and the text says the engine is starting.
- **Looks can be turned off:** Image tab › "Show the picture while it is made". Off, the engine is not asked for them,
  and the bar and step still show.
- **No look**, only the bar and the step:
  - the CPU and GPU engine (MNN), which has no previews;
  - SDXL on a phone under 14 GiB (low-memory mode).

**Kept for next time.** The prompt, what to leave out, the seed and how much to change are kept in the settings
(`ondevice.image.draft`). They are saved a moment after typing stops, and again on Generate and /imagine, then filled
in when the Image tab is next shown. A start picture is not kept (it can be large). The model, steps, size, shape, CFG
and sampler were already kept per model (decision 312).
- A chat model's picture never takes the draft. Its seed and prompt are its own, so a seed left in the box does not
  make every chat picture the same.

**The boxes.** The prompt box is 5 lines high and the box of what to leave out is 3. What to leave out is now a text box
of several lines, not one line. Both can be made taller.

Checked in screenshots of a 412 × 915 phone (dark, text size L) from a local script.

**Not tested on a phone:**
- How much the looks slow a picture down, on the NPU and for SDXL and the DiT models at 1024.
- Whether the DiT models (Z-Image Turbo, FLUX.2 Klein) send looks at the same stride.
- The step count the engine reports for them: it includes the pre-sample and decode steps.

314 review:
- **Claude Code:** the block belongs to the reply that was last when the picture started. Before, a message added while
  the picture was being made (Stop, then a new message) could leave a frozen block on the old reply.
- **A block used again** for a second picture on the same reply drops the first picture's look and pace.
- **/imagine** before any image model is on the phone no longer wipes the kept prompt, seed and strength.
- **Portrait looks** are shown whole (contained), not cut at the top and bottom by the height limit.
- **What counts as a look:** a progress event's picture is taken when it says it is a JPEG. When it says no format, it
  is taken if its base64 starts like a JPEG's. Which fields local-dream v3 really sends is checked only on a phone.

## 315 – Image phase A: editing with pictures, a size of your own, several pictures at once, how often the picture shows

Asked, after a comparison with the local-dream app (the same engine, v3.0.0-alpha.8, still its newest release): "all
of them sounds good. no need for filters." So the engine's NSFW filter is left out. The rest comes in phases:
- A: this decision;
- B: the newer models;
- C: UltraFix;
- D: your own models, LoRA, CLIP skip and embeddings;
- E: tag autocomplete, history, a remote engine and the smaller tools.

What each feature needs was read from the engine's own source (`RequestParser.hpp`, `PipelineDit.hpp`, `main.cpp`).

**Editing with pictures (FLUX.2 Klein).** The engine's DiT pipeline has a native edit mode for Klein and Qwen Image.
- The start picture is reference 1. `reference_images` adds more, each kept at its own shape.
- A change below 1, or a painted part, also starts from the start picture. A change of 1 keeps it only as a guide, and
  the prompt says what changes ("the woman from picture 1 holding the dog from picture 2").
- With Klein picked, the Image tab says "🖼 Edit a picture" and offers "Pictures to take from" (up to 3, numbered 2–4,
  each with ✕). The change goes up to 1, labelled "1 – edit". Other models stay at 0.95 and send no references.
- The pictures are numbered as the engine counts them: from 2 with a start picture (it is picture 1), else from 1.
- References are cut to about a megapixel and sent as JPEGs. Each one lengthens what the model reads, and memory is
  what limits them. They are not saved: they can be large.

**A size of your own.** The shape list has "✎ Your own size", with Width and Height boxes. Each size is fitted to what
its engine makes and kept per model:
- DiT: each side 512–2048, in steps of 64.
- SDXL: made at 1024 × 1024 and cut to the shape asked. The longer side is 1024, the other in proportion, in steps of 8.
  The engine's `aspect_ratio` now takes any shape (`W:H`), not only 3:4 and 4:3.
- SD 1.5: each side 128–512, in steps of 64, on the GPU or CPU. Its NPU builds make only their own sizes.

A chat model's picture uses this size too when "Your own size" is the Image tab's choice.

**Several pictures at once.** Next to Generate: 1–10 pictures.
- With a seed, they take that seed and the next ones; without one, a new seed each.
- Each shows as it is made, and stays in view, with the ones before it small underneath, while the next is made.
  Tapping one shows it with its buttons and line.
- Stop stops the picture being made and the rest. The count is kept.

**How often the picture shows** replaces decision 314's switch. The choices are about every quarter of the way (as
before), every step, every 2, every 5, or off. A saved "off" from before stays off.

Checked in screenshots of a 412 × 915 phone from a local script.

**Not tested on a phone:**
- Klein's edit mode on the 8 Elite: speed and memory with 1–3 references at 1024.
- Sizes above 1024 on the DiT models. The engine decodes up to 1536 × 1536 whole and tiles above that.
- SDXL shapes other than 3:4 and 4:3.

315 review:
- **A batch:**
  - the pictures made stay in view while the next one is made (before, each was hidden again as soon as the next
    started);
  - every picture takes what was set when Generate was pressed;
  - a seed past the largest goes round to 0;
  - the strip shows small copies, and each picture is kept once, as its URL, not twice;
  - a picture made 4× sharper keeps its new line in the strip.
- **"Your own size":**
  - kept, it opens with its Width and Height boxes;
  - a start picture fits itself to it instead of switching the shape away;
  - the boxes show the size that will be made.
- **Pictures to take from** are numbered from 1 when there is no start picture.
- **With a painted part,** a change of 1 says "the painted part is made anew".
- **The size note** is right for an SDXL square and for an SD 1.5 size its NPU build makes.
- **Java** knows the DiT types qwen21 and krea2turbo (phase B), and lets Qwen Image edit with pictures.

## 316. The rest of local-dream v3's DiT models (image phase B)

Five more models, from the same list and files local-dream's own app downloads (its Model.kt), each pinned to a commit,
size and SHA-256:

| Model | Steps | Edits with pictures | Download | Licence |
|---|---|---|---|---|
| FLUX.2 Klein 9B | 4 | yes | 10.0 GiB | FLUX Non-Commercial License |
| FLUX.3 Image Klein | 16 | yes | 8.4 GiB | FLUX Kommunity License |
| Qwen Image 2.1 | 20 | yes | 12.8 GiB | Qwen Research License |
| Qwen Image 2.1 Turbo | 8 | yes | 12.8 GiB | Qwen Research License |
| Krea 2 Turbo | 8 | no | 9.6 GiB | Krea 2 Community License |

- Each is one download of four or five files into its folder, under the names the engine expects:
  - the DiT is `dit.safetensors` or `dit.gguf`;
  - Qwen Image and Krea also take the vision part of their prompt reader (`llm_vision.gguf`), and the phone checks
    for it before starting.
- The engine already shipped knows all five (`qwen21`, `krea2turbo` and `klein`), so nothing native was added beyond
  that check.
- local-dream's INT4 "ConvRot" variants (`--dit_convrot`) are not offered: its app uses the files above by default.
- Like Z-Image and Klein 4B, they are listed for phones with about 11 GB of RAM or more. That figure is a guess:
  local-dream does not gate them.
- The licences are not open-source ones. Each shows on the model's row before it downloads; the credits and
  THIRD_PARTY.md name them and where each file comes from.
- Anima (local-dream's QNN anime model) is not in its download list: it comes as a zip you import, so it waits for
  phase D's import.

**Not tested on a phone:** whether these run at all on the 8 Elite with its RAM, how fast, and how hot. The 8B prompt
readers (Klein 9B, Qwen Image) are the largest things this app has loaded.

316 review:
- **The 4× upscaler** now lets go of Qwen Image and Krea before it starts, as it already did for SDXL, Z-Image and
  Klein. Before, it would have started beside the largest models the app loads.
- **A hot phone** no longer cuts a DiT model below its own step count. Qwen Image (20 steps) and FLUX.3 Klein (16) would
  have been cut to 12 or 8, which leaves a half-made picture. They keep their steps; the note says to let the phone cool.
- Comments in the Android plugin now name the new models.

## 317. UltraFix (image phase C)

local-dream's UltraFix: after a picture is made 4× sharper, the model redraws it tile by tile at its full size. Every
step runs over overlapping tiles of the model's own size, and the tiles are blended back. The picture gets real detail
instead of the upscaler's smoothing.

- **Where:** "✨ UltraFix" shows under a picture made 4× sharper in the Image tab, on the fast SDXL models (the DMD2
  builds), in tiles of 1024 at CFG 1 – where local-dream offers it (see the review below).
- **Its own settings**, kept per model, with local-dream's defaults:
  - steps 1–20 (default 10);
  - "steps that change it" 1–10, never more than the steps (default 4). A note warns when more than half change it;
  - "use quality words instead of the prompt" (on by default): `masterpiece, best quality, 4k resolution`, so the
    tiles do not each redraw the subject.
- The prompt, negative, sampler and seed are the picture's own; CFG is 1. The engine runs exactly the steps asked, because
  the strength aims at the middle of that step, as local-dream's app does.
- **The engine's rules** are checked before it starts, with a reason: sides in multiples of 8, the shorter side at
  least the tile (and at least 512, or 1024 on SDXL), the longer side at most 8192.
- It runs on the NPU only: when the NPU does not start, it says so rather than falling back.
- No preview along the way: each would decode the whole 4× picture. The status line counts the steps instead.
- The result comes back as a JPEG, as in local-dream's app (a 4× PNG is tens of MB). In a chat's workspace it is saved
  as `image-<seed>-4x-fix.jpg`.
- The button turns into Stop while it runs.

**Not tested on a phone:**
- how long it takes. Upstream warns it is slow and warms the phone;
- whether a 4096-pixel SDXL picture fits in memory beside the engine;
- whether the engine reads the JPEG it is sent. Upstream sends a JPEG too.

317 review:
- **Only the fast SDXL models**, at CFG 1, as local-dream offers it. Its recipe is tuned for few steps at CFG 1; above
  that every tile runs twice, and local-dream found SD 1.5 "not worth it". The engine would take SD 1.5's NPU build,
  but the app no longer offers it.
- **Stop** works from the moment it is pressed, also while the engine is still starting. Before, a Stop pressed then
  was forgotten when the request went in. The Image tab's Stop shows while it runs too, so it stays reachable when
  another picture in the strip is opened. When it finishes, it no longer takes the screen back from that picture.
- **The 4× upscaler** is let go before SDXL or a DiT model loads, so the two do not sit on the NPU together for the
  whole UltraFix.
- **An engine refusal** now says why (its message), not only "answered 400". An SDXL download without the picture
  encoder is told so before it starts.
- **"Steps that change it"** starts at 1: the engine always runs at least one. The note about more than half shows as
  soon as the box opens.
- **The negative prompt** is the picture's own, not what is in the box now.
- **A very hot phone** with an 8-step model no longer hears "this model needs its steps".

## 318. Your own image models and embeddings (image phase D)

local-dream lets you bring your own models. The Image tab now has a **Your own models** section (shown where the
image engine is in the app) with three ways in:

- **Convert an SD 1.5 file.**
  - You pick a `.safetensors` checkpoint, a CLIP skip (1, or 2 for many anime models) and up to 8 LoRAs, each with
    a weight from −2 to 2.
  - The engine's own converter (`--convert`) bakes the LoRAs in and writes an MNN model for the GPU/CPU (about
    1.2 GB, up to 512 × 512).
  - It starts from local-dream's base files, shipped in `assets/cvtbase/` and credited in THIRD_PARTY.md and in the
    app. As upstream does, `clip_skip_N.mnn` becomes `clip_v2.mnn` and LoRAs are named `lora.N.safetensors` with
    `lora.N.weight` files.
  - The image engine (and the text model) is let go first, because converting takes a few GB.
  - Success is known from the `finished` file. The checkpoint and LoRAs are deleted after.
  - Progress lines show, and Cancel kills the converter and deletes the folder.
- **Add a converted model (.zip).**
  - The zip is unpacked flat into its own folder. What it is comes from its files, by local-dream's markers:
    - `unet.bin` → an SD 1.5 NPU build, making 512 and its square patch sizes;
    - `unet.mnn` → SD 1.5 on the GPU/CPU;
    - `SDXL` with `unet.bin` → SDXL on the NPU; with `unet.mnn` → SDXL on MNN;
    - `ANIMA` or `unet_part1.bin` → Anima, with its Low RAM and one-DiT-half switches;
    - `ZIMAGE`, `KLEIN`, `QWEN_IMAGE_2_1` or `KREA_2_TURBO` → that DiT model (with `llm_vision.gguf` where needed).
  - A `V_PRED` marker adds `--use_v_pred`.
  - A zip that is none of these is refused with the reason, and its folder is deleted.
  - An NPU-only model never falls back to an MNN build it does not have. It says why instead.
- **Embeddings.**
  - Kept beside the models (`…/embeddings`) and linked into each model folder when the engine starts; the engine
    reads them then.
  - Add takes a `.safetensors` up to 64 MB, named from its file. Its name is the word a prompt uses. The engine
    restarts to take a new one.
  - Delete with a confirm.

A model you add:
- is listed with the others (name, what it is, how it was made, GPU/CPU or NPU, its size);
- is picked in the Image tab at once and runs as its family does;
- is deleted with its folder.

One model is added at a time; a second form waits. A folder left half made, because the app closed while copying or
converting, is found the next time and offered for deletion with the old NPU builds.

The SD 1.5 picker sets nothing about licence: a model, LoRA or embedding you add keeps its own.

**Not tested on a phone:**
- converting a real checkpoint: how long it takes and how much memory, and whether the converter runs from the app's
  native folder with these environment variables;
- unpacking a multi-GB zip (time, storage);
- whether an unpacked NPU zip made for another chip runs on the 8 Elite. Upstream builds are per chip;
- embeddings actually changing a picture.

318 review:
- **A failed conversion keeps its LoRAs.**
  - Every LoRA is checked before anything is touched.
  - The ones renamed for the converter get their names back when it does not finish, so Convert can be tried again
    as the form shows it.
  - The form stays open with its files, and they are not offered as a leftover.
- **No picture while a model converts.**
  - The image engine is busy for minutes, and a picture would only wait behind it.
  - Image tab, chat pictures, 4× and UltraFix say why instead.
  - Stop on a picture never ends a conversion: the engine's cancel takes `convert: true` for that, with its own flag
    set when Convert is pressed, so a Cancel while it sets up counts.
- **Cancel during a copy or an unzip stops it.**
  - The copy checks between blocks and the engine deletes the folder (`cancelImport`).
  - Whatever answers after Cancel is not kept.
- **What came in is not left half there.**
  - A zip that fails (disk full, a broken zip) has its folder deleted, so the next pick starts clean.
  - A file that fails is deleted, and its pick is needed again.
  - Convert is off while any file is still coming in.
- **Zips are checked for the parts the engine needs** (from its own list in main.cpp: tokenizer, text-encoder files,
  embeddings tables, VAE, and llm/vae for the DiT models). One short of a part is refused at once, naming what is
  missing. A `V_PRED` marker is kept with the model.
- **Embeddings:**
  - saved through a temporary file, so a copy that fails or is too big never leaves a broken one the engine would
    read, nor replaces a good one;
  - the engine restarts after a picture being made, never under it. Before, killing it mid-picture looked like a GPU
    crash, and the GPU or NPU was turned off for the session;
  - add and delete wait while the engine is busy.
- **A model of your own whose folder is gone** (deleted outside the app) leaves the list instead of becoming a dead row
  offering a download.
- **An SD 1.5 model is the only one retried on the CPU** when the engine dies with the GPU on. An imported SDXL on MNN
  dying is memory, not the GPU.
- **Smaller fixes:**
  - a zip's progress no longer compares unpacked bytes with the zip's size;
  - missing converter files are said plainly.

## 319. Anima in the download list

local-dream's author publishes NPU builds of CircleStone Labs' **Anima** and eight fine-tunes of it
(`xororz/anima-qnn`). They are now in the Image tab's list like the SDXL models: one tap, no browser or zip import.

- **The models:** Anima (base, Turbo), WAI Anima v1, NovaAnime v3 and v2.5, AnimaYume v1, Miaomiao v1.4, Rin Flanime v1,
  Sam Anima Realistic v2.3 and CyberRealistic Anima v3, all as Turbo builds.
- **Pinning:** each is pinned to the repository's commit, with its size and SHA-256 from Hugging Face.
- **The chip:** each is built for 8 Gen 3 and newer, so it runs on the 8 Elite's NPU.
- **Checked from their file lists:** every zip has the parts the engine needs, in a folder inside the zip. The engine
  looks up to three folders down, as it does for SDXL. Each unpacks to 5.73 GB; the free-space check before a download
  now counts what a zip unpacks to (`unpacked`), not only its size.
- **Settings:** each zip's own `config.json` says Euler, 10 steps, CFG 1, matching CircleStone's advice for Turbo
  (CFG 1, 8–12 steps). The pictures are 1024 × 1024, with other shapes cut from it.
- **Memory switches:** Low RAM (on by default) and "one DiT half at a time" were kept only on your own models; they
  are now kept per model for the listed ones too.
- **Licence:** the CircleStone Labs Non-Commercial License, shown on each row and credited in the app and in
  THIRD_PARTY.md with the attribution notice it asks for.
- **minRam 10** is a guess: the parts load one at a time with Low RAM. Upstream says that fits a 12 GB phone.

**Not tested on a phone:** whether it loads and how fast and hot it runs on the 8 Elite; the time to unpack a 4.3 GB
zip.

319 review:
- **Samplers:** Anima's engine knows two, Euler and Euler a; anything else it runs as Euler a. Only those two are offered
  for Anima, and a saved choice of another becomes Euler a, so the picture's caption names what ran.
- **Low RAM is always on under 14 GiB of RAM** (a 16 GB phone reports about 15), as SDXL is: all 5.7 GB at once would
  not fit. The engine gets `--lowram` there whatever is set; the switch shows on and greyed, with why.
- **The space warning** counts what a zip unpacks to (`spaceNeeded`), as the phone's own check now does. Before, a phone
  with 9–10 GB free saw no warning and was then refused.
- **A model left half unpacked** (`<id>.unzip`, after the app closed or the disk filled) is deleted before the space
  check, when unpacking fails, and with Delete.
- **Sizes under 2 GB reach the phone's checks.** A JSON number that small arrives as an Integer, and `getLong` answered
  0 for it, so every SD 1.5 zip, upscaler and small text model skipped its size and free-space checks (the SHA-256
  check still ran). It is now read with `Args.whole`, as the calendar ids already were.

## 320. Picture history, settings as text, tag suggestions (image phase E1)

Three local-dream features, done our way.

- **History.** Every picture made on the phone is kept, with what it was made with. That covers the Image tab and a
  chat model's make_image, plus their 4× and UltraFix copies (marked 4× and Fix).
  - **Storage:** the app's own IndexedDB. The picture is a Blob under `pic:<id>`; its record (settings, a 192 px copy
    for the grid, time, seconds, where it ran) is under `picm:<id>`. The grid reads only the small records. The ids
    sort by time. Nothing is sent anywhere.
  - **Keep:** the newest 200 by default; the choices are off, 50, 200, 500, 1000 and 5000. Off keeps nothing new and
    leaves what is there. Lowering it asks before the oldest go.
  - **The sheet:** search the prompts, filter by model, open a picture, then Use these settings, Copy settings, Share
    or Delete. Delete all (or the filtered ones) asks first.
  - **Export and import:** export makes a .zip of the pictures shown, with `history.json`. Each PNG carries its
    settings as a `parameters` text chunk, as Stable Diffusion web UIs write them, so a web UI's PNG Info reads them.
    Import takes such a zip, any zip of PNG/JPEG files, or PNG/JPEG files, recognised by content rather than name. A
    PNG without a record has its settings read from its own `parameters` chunk. Every field is checked and clipped (it
    is untrusted), and a picture the phone cannot show is skipped. When the pictures would not fit under Keep, it asks
    to raise it.
  - **The main backup leaves the history out:** it would add hundreds of MB to every backup. Export is the history's
    own backup.
- **Settings as text.** The web UIs' format: the prompt, a `Negative prompt:` line, then `Steps: 20, Sampler: DPM++ 2M,
  CFG scale: 7.5, Seed: 1, Size: 512x768, Model: …, Model id: …`.
  - **Writing:** "📋 Settings" under a picture and Copy settings in the history write it.
  - **Reading:** "📋 Paste settings" in the Image tab reads it from the clipboard. If Android will not let the page
    read the clipboard, a box asks for it.
    - It reads web UIs' own lines too: quoted values and settings we do not have are skipped.
    - Sampler names map to ours.
    - The model is matched by id, then by name. A model not on the phone is said, and the rest goes to the model
      picked.
    - A size becomes the shape and size that make it, else "Your own size", saying when the model's nearest differs.
    - Steps, CFG and sampler are kept as that model's choices, as if set by hand. A DiT model takes neither CFG nor
      sampler. With a start picture, the shape stays the picture's.
- **Tag suggestions.** These come from a tag list the user imports; nothing is downloaded for it.
  - **The list:** the tag-complete extension's `danbooru.csv` (`tag,category,count,"aliases"`), a `tag,count` list, or
    one tag a line. Up to 400,000 tags and 40 MB. It is kept in IndexedDB as compact rows and loaded the first time a
    prompt box is used.
  - **While typing:** the word at the caret (after the last comma, a bracket or a line break) shows up to 8 tags that
    start with it, or whose alias does, most used first, with their counts. Colour shows the category. A weight being
    typed (`smile:1.`) is not completed.
  - **A tap** puts the tag in with spaces for underscores and brackets escaped. Short emoticon tags (`^_^`) stay as
    they are. Then comes ", ". Inside a group with a weight, `(lon|:1.2)` becomes `(long hair:1.2)`, with no comma.
    The keyboard stays up.
  - **Where:** both the prompt and the "leave out" box.
- `art.all()` now reads only `art:` keys, because the history's Blobs share the store.

**Not tested on a phone:**
- reading the clipboard in Android's WebView (the fallback box covers a refusal);
- the share sheet with a large export;
- how a 100,000-tag list feels while typing;
- IndexedDB Blobs of a few hundred 1024² pictures in the WebView.

320 review:
- **Import no longer deletes your pictures quietly.** Over Keep, it offers to raise Keep. If you decline, it says how
  many of the oldest will go and lets you cancel. Pictures already in the history (by their id from the zip) are
  skipped and not counted.
- **Imported pictures get new ids** from their checked time, which is never in the future. The zip's id is kept apart
  (`from`), only to skip a picture already here. Before, a zip with ids sorting "after" every new one would have
  outlived each newly made picture once Keep was full.
- **Paste settings opens a sheet:** the text (from the clipboard when Android allows), what it will replace and set,
  and a button. Nothing in the Image tab changes before the button. This replaces `prompt()`, which may also have
  flattened the lines.
- **A seed over 2147483647** (web UIs go to 2^32) is said, and a new one is used, rather than being silently clamped
  to another picture.
- **A 4× or UltraFix record keeps the size the picture was made at.** Use these settings makes it again rather than
  asking for 2048² in one go. The detail line shows the 4× size.
- **PNGs from elsewhere:**
  - Compressed text is unpacked only for `parameters`, 1 KB at a time, and given up past 64 KB; a small chunk could
    unpack to a gigabyte.
  - A picture's size is read from its header first, and over 6400 × 6400 it is skipped, not decoded.
  - Writing the settings replaces a `parameters` chunk the picture already had, rather than adding a second.
- **The settings line is split by hand.** The regex took time growing with the square of a long line. A line over
  4000 characters is not read as settings.
- **Small copies are stored apart** (`pict:<id>`) and read for the cells shown. The list holds records only, and is
  let go when the sheet closes.
- **Trims run one after another,** each with its own limit.
- **Exports over 3.5 GB are refused,** with a suggestion to export fewer: zips without zip64 stop at 4 GB. The share
  copy left in the cache is for E2's temp cleaner.
- **A tag list missing from the database** (settings restored from another phone) turns the suggestions off. Before,
  the database was read again on every key.
- **Tags:**
  - With the caret inside a tag of two words, the whole tag is replaced.
  - The suggestions update after a short pause for a big list.
  - The bar is a labelled live region the prompt box points to.
  - Targets are at least 34 px high.
- **The Storage view lists the picture history,** with Open and Delete all, and counts it in the total.
- **Before this:** changing a model's steps, CFG or size rebuilt the Image tab's settings from that model's choices
  alone. It dropped the saved prompt draft, the number of pictures and the preview setting. They now stay.

## 321. Downloads and upkeep: a mirror, the temp cleaner, the engine's caches, logs (image phase E2)

The Models sheet gets a closed "Downloads and upkeep" section, before the credits. Ideas from local-dream's mirror
setting, `TempCleaner`, `LogCapture` and per-model cache clearing; no code taken.

- **Download from: Hugging Face or hf-mirror.com.**
  - The setting is `ondevice.source`, Hugging Face by default.
  - Only links to huggingface.co are rewritten, and only for a file with a pinned SHA-256: the checksum from Hugging
    Face itself still decides whether a file is kept. A model added from a search has no checksum and always comes
    from Hugging Face.
  - The Java downloader accepts hf-mirror.com only when the call carries a 64-hex checksum. It checks this itself
    rather than trusting the app.
- **Clean temporary files.** `ModelStore.temp()` lists, and `temp({clean:true})` deletes:
  - `.part` files of downloads that are not running, at the top of the models folders or in a model's folder (a DiT
    model's pieces); they start again from nothing, and the confirm says so;
  - `.unzip` folders left by an unpack that stopped;
  - a half-copied embedding (`.name.part` in the embeddings folder) over an hour old;
  - files in the cache's `share` folder over an hour old (an app may still be reading one shared just now; a camera
    photo being taken is written there too).
  It is refused while a picture is being made or a model is being added; this is checked again after the confirm.
  Models, upscalers and pictures are never listed.
- **The image engine's caches.** The engine keeps a `cache` folder next to a model's files (prompt encodings, GPU
  programs, a black picture's latent). `LocalDream.caches()` lists them with their size, by model name where the folder is known;
  `clearCache({name})` clears one, and `''` clears all.
  - It is refused while the engine is busy, and runs on the engine's own thread.
  - If the engine's server has that model loaded, the server is stopped first.
- **Logs.** The engine's output (launch, upscaler and convert lines, 128 KB at most, with a marker at each start) and
  this app's own lines from Android's log (`logcat --pid`, the last 1500) open in the text viewer. From there they can
  be copied, saved or shared. The page says to read them first: they may name models, files or errors. Nothing is
  sent anywhere by this.

321 review:

- **The cleaner runs on its own thread.** It ran on the two download threads, so with two downloads running it waited
  behind them, and a clean could run long after its confirm.
- **Each item is checked and deleted under one lock,** the same lock a download holds to mark itself running. A
  download resumed between the listing and the deletion is no longer cut short; the deletion could leave a hole in a
  file with no checksum to catch it.
- **Names and types both decide.** A `.part` must be a file and an `.unzip` a folder.
- **It finds what it claims.** A DiT model's pieces are `name.part` inside its folder, not hidden files. The only
  hidden `.part` writer is the embeddings copy, in its own folder.
- **The share folder keeps anything under an hour old.**
- **Only a real engine cache is cleared.** A `cache` folder counts when it holds files only and sits beside `.mnn` or
  `.bin` files, two folders deep at most. Folders still unpacking are skipped by "clear all" too.
- **The logs' notice says the engine's lines may hold prompts.**
- **The cache sizes are measured again** when the sheet is opened with the section open. A Clear button is disabled
  while it runs.

## 322. Another phone's image engine over the Wi-Fi (image phase E3)

One phone lends its image engine; another phone on the same Wi-Fi makes pictures with it. Useful when one phone has
the NPU or the models and the other does not. Off by default on both sides; each side is the user's own explicit act.

- **Lending** (Models › 📡 Lend this phone's image engine; `LanEnginePlugin.serve`):
  - Off until "Start lending…", after a confirm that names the Wi-Fi and says plainly what is shared, that the Wi-Fi
    carries it without encryption, and when it stops. Never kept on over a restart; a new code each time.
  - The server listens on this phone's own private Wi-Fi address only (checked against the phone's interfaces), not
    on every interface: never on mobile data. Port 47830, else any free port.
  - A 10-character pairing code (about 50 bits, from SecureRandom, no 0/O or 1/I) is shown to read off the screen. It
    is compared in constant time. A wrong code waits half a second, and the tenth wrong code turns lending off.
  - Three endpoints only: `GET /v1/info` (the image models offered: id and name), `POST /v1/generate`, `POST
    /v1/cancel`. Requests are capped at 64 KB with 8 KB of headers, 15-second reads, and 4 connections at once. No
    CORS headers.
  - One picture at a time. The answer is a line per step, then the picture. Pictures are made by the app's own
    `makeImage`, with its checks; the request is checked first (`cleanLanRequest`): a model it offers, a prompt of at
    most 4000 characters, steps/CFG/seed/size in range. Words only: no start or reference pictures, nothing written
    to a chat. A picture made for another phone is not kept in this phone's history (its prompt is that person's).
  - It stops when the user presses Stop, when the app leaves the screen (its pictures are made by the app's screen,
    which Android freezes in the background), when the phone leaves that Wi-Fi (checked every 30 s), after two hours
    with no picture asked for, or after 10 wrong codes. The screen says why.
- **Using** (Image › 📡 Another phone; `LanEnginePlugin.info/generate/cancel`):
  - The user types the address and the code the lending phone shows. Only a literal private IPv4 address is taken,
    never a name; the Java side checks this again, sends no proxy, and follows no redirect.
  - The pairing is kept with the Wi-Fi it was made on (`netKey`, as decision 271's grants). On another network
    nothing is sent, and the Image tab says why.
  - "Made on" in the Image tab switches between this phone and the other one. The models listed are the ones the
    other phone offers that this app knows. Stop stops the picture there too.
  - Pictures made there come back as PNG and go into this phone's history like its own.
  - A chat model's pictures (make_image) are always made on this phone: a chat never reaches the local network
    without its own grant.
- **Not encrypted.** Plain HTTP on the Wi-Fi: anyone on it can read prompts and pictures, and see the code in
  passing. Both screens say so. TLS with a pinned key read off the screen would fix it, at the cost of a longer
  pairing; left for later.
- **Not tested between two phones.** The plugin was compiled, and the app's side was tested with stand-ins for the
  network.

322 review:

- **Wi-Fi only, really.**
  - A private address on mobile data or a VPN no longer counts: the network must be Wi-Fi or wired.
  - The Java side takes only an address on a `wlan`/`eth`/hotspot interface.
- **Nothing a request sends can bring the app down.**
  - JSON nested deeper than 16 is refused before it is parsed; the parser would recurse until the stack ran out.
  - Every connection thread catches everything, out-of-memory included.
  - The using phone takes lines of 24 MB at most.
- **Slow senders.**
  - The request head must arrive within 10 seconds in all, not 15 seconds per byte, and the body soon after.
  - The two-hour idle stop is checked on every turn of the loop, not only when nothing connects.
- **The wrong-code count is exact,** using an atomic counter.
- **Cancel is scoped.** The answer's first line carries the picture's id, and `/v1/cancel` stops only that picture.
- **Leaving the Wi-Fi** is caught when the new network gives the same address, by comparing the whole network.
- **The server stops when the app goes to the background,** and on a reload of the screen. Before, it could answer
  with a screen that showed it off.
- **A stop from the native side,** after 10 wrong codes or two idle hours, stops the picture being made.
- **The lender's text model is respected.** A request is refused while that model is answering, rather than
  unloading it.
- **Stop on the using phone reads as stopped,** not as "Socket closed", also when pressed before the picture started.
- **The answer is checked.**
  - The picture must be base64.
  - Seed, size, steps, CFG and sampler are read as numbers or known names.
  - They are the values the lending phone used (the heat may cut steps), not the ones asked.
  - The lender's errors go without its file paths.
  - At most 50 models are listed.
- **Pairing with no model of one's own.** The Image tab stays in reach after a pairing, even with no model on this
  phone and "this phone" chosen, so it can be switched back. `/imagine` works with the other phone's models.
- **Backups leave out the pairing.**

## 323. A picture being made in a chat: its steps no longer redraw the reply

Reported on the phone: scrolling a chat while a picture was being made stuttered, and the view kept going back to
the bottom.

- **The cause.** Every step of a picture redrew the whole reply, sometimes twice: the step's text on the tool card,
  then the progress.
  - A tall reply with pictures was rebuilt about once a second.
  - Pictures already in it were decoded again.
  - The node under the finger was replaced in the middle of a fling.
- **The fix.** A step now updates the picture's block (the picture so far, the bar, "Step n of m") where it is. The
  reply is drawn only when the block appears and when it goes. On the tool card, the step text is replaced by
  "Making the picture…" once; the steps show in the block.
- **Following the end is unchanged.** At the end of the chat, it still follows as the block grows. Scrolled up, the
  view no longer moves.
- **Touch.** An earlier finger's release, 700 ms after it lifts, no longer ends a touch that started since. "Touching"
  ends only when no finger is down.
- **The test.** `ondevice.spec.js` checks that the reply's element is the same one across the steps, and that the
  scroll position holds. With the old code, the reply was replaced on every step and the test fails. Desktop
  Chromium did not show the jump itself: headless touch flings do not scroll this list. So the cause above is read
  from the code, not seen on a phone.

323 review: four fixes. (1) The chat counts as touched only by fingers that went down in it, by id: a second finger on the composer or keyboard no longer keeps it "touched" for good, which had stopped the chat following the end at all. (2) A finger whose message is drawn again under it (the picture block appearing or going) still ends its touch: the end goes to the detached node, so a one-shot listener on that node ends it. After the release the chat catches up with what was added at the end meanwhile, when it was at the end. (3) A picture step measures the chat's height only when it will follow the end: reading it lays the chat out, on every step, exactly when scrolled up. (4) A reply that is no longer the last message (a message added under a Claude Code reply) is drawn where it is after a step it could not update in place; it used to redraw only the last message, so the block never showed and every step redrew. Test: synthetic touches (a redraw under the finger; a second finger on the composer) then more at the end, checked to fail on the old code.

## 324. Anima Turbo v1.1 on the app's own NPU engine

sebekblessing publishes CircleStone's Anima Turbo v1.1 compiled for the Snapdragon 8 Elite's NPU
(`sebekblessing/anima-qnn-8elite`). The model card claims about 7 s for a 512 picture in 8 steps. It is a different
build from local-dream's Anima (decision 319): QNN context binaries in four parts, a text model, and two word tables.
local-dream's engine cannot run it, so the app now has an engine of its own for it.

- **The models.** "Anima Turbo v1.1" (4.31 GB) and "· Low memory" (3.66 GB; a 4-bit text model and drawing layers).
  - Both are pinned to one commit, with every file checked by SHA-256.
  - The guide picture and LoRA parts of the repository are not taken.
  - Both run on the 8 Elite NPU only.
- **What it makes.** It makes six sizes, the graphs part0 carries:
  - the 512 class: 512 × 512, 384 × 672 and 672 × 384;
  - the 768 class: 768 × 768, 576 × 1024 and 1024 × 576.
  - Size and shape pick one of these; a size of one's own snaps to the nearest.
- **Settings.** 8 steps, Euler (or Euler a); CFG is fixed at 1, since this is a Turbo build. There is no start picture
  or reference picture: the files have no picture encoder, so the button is hidden and a request with one is refused.
- **The engine.** `libanima_engine.so` is a program the app starts, as with local-dream: a crash on the NPU ends that
  process, not the app, and stopping it gives all its memory back. It speaks JSON lines (`engine_main.cpp`).
  - The prompt is tokenized for Qwen and T5, with tokenizers of our own (Qwen's BPE with NFC and its split pattern;
    T5's Unigram with the precompiled normaliser).
  - The tokens go through the word tables (Qwen int8 with per-row scales, T5 fp16) into text.bin, which gives the
    context.
  - Each step runs part0 → part3 on 2 × 2 patches of the latent, at noise levels from ComfyUI's "simple" schedule
    with shift 3. The decoder gives the picture.
  - Only the asked size's graphs are loaded.
  - On a phone with more than 15 GB the text model stays loaded between pictures.
  - The look while it draws is decoded every 2 steps by default.
- **One NPU engine at a time.** Starting Turbo stops local-dream's engine and the upscaler; starting local-dream stops
  Turbo. Stop, Clear cache and the 4× upscaler treat it like local-dream's big models.
- **Qualcomm's headers** are "Confidential and Proprietary", so they are not in git. `scripts/fetch-qnn.sh` reads
  them from Qualcomm's public SDK zip with range requests and checks a pinned hash. The engine is built only when they
  are present.
- **Licences.** Anima is under CircleStone Labs' Non-Commercial License; the build is sebekblessing's. Both are
  credited in THIRD_PARTY.md. The engine is ours; anima-android (no licence) and local-dream were read for ideas
  only.

**Tested.**
- **On this computer** (`scripts/test-anima-host.sh`): both tokenizers give Hugging Face's ids for 46 prompts
  (`host-test/fixture.json`: CJK, accents, emoji, tags, weights, long spaces). Also checked: the noise levels, the
  patch layout both ways, Euler reaching the picture with the true velocity, the last Euler a step, the seeded noise,
  and the prompt rows.
- **The real text model** ran in Qualcomm's x86 simulator with these tokenizers and tables: the values were finite,
  and the rows past the prompt were zero.
- **The app:** unit tests and an e2e test with a fake engine check the sizes, samplers, CFG, the hidden start picture,
  and the request.
- **Not tested on a phone.** The four drawing parts and the decoder hold several sizes each, and Qualcomm's simulator
  cannot run such files, so the first real picture will come from a phone. The speed is the model card's figure, not
  measured. The shared spill-fill memory the card mentions is not used yet, so the engine may take more memory than
  the card says.

324 review: nine fixes.
1. **A build without the engine no longer offers the models.** The engine is built only when Qualcomm's headers are
   present, and CI did not fetch them, so a CI build would have offered 4.3 GB that could never draw. Now CI runs
   `scripts/fetch-qnn.sh`, `ModelStore.device()` says whether `libanima_engine.so` is in the build, and the row says
   "this build of the app has no Anima Turbo engine" when it is not.
2. **Every tensor's size is checked against its buffer.** `Graph::run` takes vectors and refuses any whose size is not
   the tensor's, so a file of another version is an error, not a write past a buffer. The decoder's layout is checked
   when it opens: `lat` (1, 16, h/8, w/8) in and `rgb` (1, 3, h, w) out. That is what the files hold; it was read
   from all six of dec.bin's graphs. A fixed-point encoding other than scale/offset is refused instead of being read
   with scale 1.
3. **Stop always ends a picture.**
   - If the engine has not ended the picture 10 s after a Stop, it is ended itself.
   - If it says nothing for 6 minutes, it is taken as stuck and ended, so it can no longer hold the image worker for
     good.
   - Stop is also checked between the five model files while they open.
4. **Memory.**
   - The same prompt again (a new seed, another size) reuses its context and skips the text model, so on a phone
     under 16 GB the drawing model is reloaded only for a new prompt.
   - On a 16 GB phone, if the text model and the drawing model do not fit together, the text model goes, and the
     engine lets it go after each use from then on.
   - The catalogue's "about 7 s" is now said to be its maker's figure.
5. **A Stop can no longer be lost.** It names the picture, and the engine reads it under the same lock as the job it
   starts. A Stop that arrives before the picture starts drops it. A picture finished just as Stop was pressed is not
   shown.
6. **Events and the runtime's log no longer mix.** Events go to stdout and the log to stderr, read apart. Each log
   line is one write. An event is found even if something else was written on its line first.
7. **Stop never waits on the engine's shutdown.** `stop()` takes the process under the lock and waits outside it;
   stdin has a lock of its own.
8. **An old engine cannot affect a new one.** Each run of the engine has its own event queue, so an old engine's
   last words cannot reach the new one.
9. **Smaller fixes.**
   - A request's file names are read inside the error handling.
   - A damaged tokenizer file is an error message, not a crash.
   - The NPU power setting is released when the engine ends.

Simulation: the text model ran again through the size-checked `run()`, with finite values and the rows past the prompt at zero.


## 325. A chat model can inpaint: make_image takes a mask

Reported on the phone: asked in a chat to edit an anime picture, the model changed the whole picture and said a
masked inpainting tool was not available. The Image tab has one (paint over the start picture: only that part is
made anew), but `make_image` had no way to pass a mask, so the model was right about the tool it had.

- **`mask_areas`:** the parts to make anew, as fractions of the start picture (x, y from the top left; w, h), each a
  box or an oval; up to 8. A model that sees the picture can name a face or the sky this way without any file. Areas
  are clamped inside the picture; any it cannot read are an error that says what is needed.
- **`mask`:** a black-and-white picture in the workspace (one made with the shell, say), white where it is made anew.
  It is stretched to the start picture and cut at mid-grey, so a JPEG's grey noise does not count as paint.
- Both need `start_from`. They build the same mask the Image tab's brush makes and go to the engine the same way.
  `change` then applies to the masked part only, and the result says "changed n% of the masked part (the rest kept
  as it was)".
- A mask that covers nothing is refused.
- The tools prompt says how to change only part of a picture.

Tested: unit tests (the areas are cleaned, the mask goes through, and the result text and errors are right) and an e2e
test in which a chat model inpaints with an oval and the mask the engine gets is checked pixel by pixel. Not tested
on a phone: how well each engine follows a mask is its own (the Image tab's brush uses the same path).

325 review: three fixes.
1. **`mask_areas` it cannot read is an error, never a whole redraw.** One area sent as a bare object, or the list
   sent as JSON text, is now taken; this matters for Claude Code, whose arguments are not coerced. Anything else that
   gives no areas is an error, where before it was dropped silently and the whole picture was redrawn.
2. **A mask keeps the start picture's own shape.** Another shape cut off part of the picture, and perhaps all of the
   masked part. As a second guard, a mask with no paint left after the cut is refused, never sent as an "inpaint" of
   nothing.
3. **A masked part is made anew by default.** Change defaults to 0.85 with a mask, against 0.6 without one, since 0.6
   kept too much of the part asked to change.

The e2e test now also checks the default and the mask-file path with its mid-grey cut.

## 326. "Starting the image engine" only when it starts; it stays loaded longer, as chosen

Reported on the phone: every picture said "Starting the image engine", as if the engine unloaded after each one.

- **What was true.** The message was shown before every picture, whether the engine was loaded or not. The engine
  itself stayed loaded for 3 minutes after a picture. It was also let go whenever a text model on the phone ran,
  since the two are never in memory together (decision 295).
- **Now the status says what happens.** Before a picture the app asks the engine what it holds; its key names the
  model (`npu:<name>…`, `sdxl:<name>`, `animaturbo:<name>`).
  - When it already holds this model, the status is "Making the picture…" and the picture block says "Getting
    ready…".
  - When it has to start, the status says why: the first time; "it was let go after n minutes unused"; "a text model
    on the phone needed its memory"; or "it had stopped" for anything else (a model deleted, the upscaler).
- **How long it stays is a choice** in the Image tab: 3, 10 (the default, up from 3) or 30 minutes, or until the
  app closes. A text model on the phone still takes the memory back when it runs, whichever is chosen.

Tested: an e2e test in which the fake engine holds the first start, so the message can be read. It checks the first
start, the next picture with the engine loaded, a start after the engine was let go, and that the choice is kept.
Not tested on a phone. The engine's own start time is unchanged: an SDXL or Anima start still takes tens of seconds.

326 review: the guess is replaced by what the phone does, plus three smaller fixes.
1. **The phone itself says when it starts an engine.** The first version asked `status()` whether the running engine
   held the model, and read the model's name in its key. That was a guess. The native side compares the whole key: an
   NPU size patch, a CPU build where the NPU one is wanted next, Anima's low-memory and one-half-at-a-time options,
   and an engine that is alive but not answering. So the app could say "Making the picture…" while one was being
   started. Now LocalDreamPlugin sends an `engineStart` event, with the key, exactly when it starts local-dream's
   engine or Anima Turbo's. The status says "Getting ready…" until then, and "Starting the image engine (why)…" only
   on that event. This also removes the race with an idle stop still queued on the worker.
2. **The reasons are kept only when an engine was running.**
   - The idle stop, and a phone text model taking the memory, record why only if `status()` says an engine ran.
   - Changing how long it stays restarts the count only when an engine is loaded.
   - The idle stop also waits while a model is being converted.
   - A new reason, "another model or size needs it", covers a start while another engine ran.
3. **UltraFix says the same:** "getting ready", then "starting the image engine (why)" only when it starts.

The e2e fake now removes listeners when asked, as Capacitor does, and starts an engine only when its key changes. The
test checks the first start, a picture with the engine loaded ("Getting ready…" and no start), a size that needs
another engine, and a start after a stop.


## 327. A list of what the app is built from, and what is newer upstream

Owner: "can you setup a list to the stuff we are using. Incase they updated."

`docs/UPSTREAM.md` is that list, and `npm run upstream` (`node scripts/upstream.mjs --write`) refreshes it. It covers:

- the engines and native code: local-dream, llama.cpp, the Khronos OpenCL code, LiteRT-LM, the QNN headers and
  Termux's proot;
- the Android and npm libraries;
- what the phone installs at run time: Claude Code, its ACP adapter and Node;
- every Hugging Face repository the model catalogue downloads from, including the 8 Elite NPU builds and the
  upscalers.

How it works:

1. **Each pin is read from the file that sets it:**
   - the fetch scripts, the Gradle files, package-lock.json, `src/embed.worker.js` and `src/claudecode.js`;
   - for the models, the catalogue itself (`src/ondevice.js` imported, every entry with a repo, commit and path).

   A model added later is in the list with no change to the script.
2. **Hugging Face is asked about files, not just commits.** A newer commit on a repo often only touches a README.
   For each repo the script compares, between the pinned commit and main:
   - the git ids of the pinned files ("files changed", or "gone from main");
   - the model files that are new (a new quant, a new NPU build).

   Pictures, READMEs and configs are not news. A repo that is gone or private is flagged, because its downloads
   would fail.
3. **Release checks:**
   - GitHub with `git ls-remote` (the API is not reachable from the sandbox and is rate-limited);
   - npm, Google Maven, Maven Central and Node with their public indexes.

   Pre-releases count only when the pin is one: local-dream is on v3 alphas.
4. **Nothing is updated by itself.** Each update needs its new hash, the gate and a phone test. Things with no pin
   (Claude Code, the ACP adapter, proot, the embedding model) are listed with the version a build or the phone takes
   now. The Qualcomm runtime has no public version list, so it is "check by hand".

Behind a proxy (`HTTPS_PROXY`), the script restarts itself with `NODE_USE_ENV_PROXY=1`, as Node's fetch needs.
Tests: `tests/unit/upstream.test.js` covers:
- version order (semver, pre-releases, llama.cpp's bNNNN);
- the Gradle and shell parsers, and that the real files still have the pins the check reads;
- the catalogue walk, with a shared file counted for every model that uses it;
- the Hugging Face verdicts;
- the rendering.

### 327 review

1. **Pins that were missing:**
   - Pyodide (`src/sandbox.js`);
   - the androidx, activity, core, fragment and Cordova versions in `android/variables.gradle` that only
     Capacitor's own modules use (they go into the APK);
   - the NDK and CMake (the Android SDK's stable channel), the Gradle wrapper;
   - the Debian image the Linux shell downloads (compared with Debian's current stable).

   From Capacitor's build files, only the versions our variables.gradle sets are taken: its own publishing plugin
   is not part of the build.
2. **Labels that misled:**
   - Hugging Face answers 401, not 404, for a repo that is gone. Both now say the downloads will fail.
   - A repo that becomes gated, private or disabled with no new commit was "up to date". It is now flagged, because
     the phone's downloads have no sign-in.
   - A file missing even at the pinned commit is an error, not "only other files changed".
   - A file list cut short (over 50 pages) no longer invents new files.
   - A pin the parser cannot read is an error, never "newer". Build metadata (`+…`) is ignored when comparing.
3. **npm** counts versions up to the one tagged `latest`, which is what `npm install` takes, and skips deprecated
   ones. The unpinned rows show that tagged version.
4. **`--write` refuses to overwrite the list when over a quarter of the rows could not be checked** (offline), and
   exits 1.
5. **Requests are retried** on 429 and 5xx, with a pause.
6. **Google Maven** is used only for androidx and Android groups and Google's Android, AI, GMS, Firebase and ML Kit
   groups. Other `com.google.*` groups go to Maven Central.

A pinned alpha is still compared with later alphas: local-dream is followed on its v3 pre-releases.

## 328. Updates, pass 1: the minor versions

Owner: "let's update" (after the list in decision 327). In two passes: this one takes what needs no migration, the
second the major versions.

**Taken:**
- npm, within package.json's ranges: @anthropic-ai/sdk 1.17, isomorphic-git 1.45, dompurify 3.5.1, marked 18.4,
  mermaid 12.4.1, vite 8.4.1, Capacitor 8.6.3 and its plugins' patch releases; lucide 1.87.0 and the Material
  Symbols icons 1.2.101 (pinned exactly, as before).
- Pyodide 314.0.8.
- llama.cpp b12973: `scripts/test-llama-host.sh` passes every check on SmolLM2 135M and Qwen 3.5 0.8B with MTP.
- androidx: appcompat 1.8.0, activity 1.13.0, core 1.18.0, fragment 1.9.1, webkit 1.18.0, documentfile 1.1.0;
  google-services 4.6.0.

**Left for pass 2, with the toolchain they need:**
- androidx.core 1.19.1 needs compileSdk 37 and Android Gradle plugin 9.1.
- LiteRT-LM 0.20.1 is compiled for Java 25 (class file 69), which javac 21 cannot read.

**Kept:**
- @playwright/test stays at 1.63.0, pinned exactly. The test machine's browser belongs to that version, so a newer
  one would stop the e2e tests running here.

### 328 review

- **@anthropic-ai/sdk 1.17 changed its network error.** It now wraps the network's own error in `APIConnectionError`
  with a fixed message, "Connection error.". A connection dropped mid-reply used to say why (an SSL reset, the
  connection aborted); it now said only "could not reach Anthropic (Connection error.)". The reason is now read
  from the error's `cause`, and the wording is "Network error talking to Anthropic", which is also right when part
  of the reply had arrived. The retry is unchanged: it never read the text.
- **isomorphic-git 1.45 refuses some tree names when it commits:** `.git` in another case, `git~1`, and a name made
  only of dots or spaces. One such file in a workspace stopped every auto-commit after it, with only a console
  warning. These files are now left out of the commit, and the rest is committed. Unit test in `git.test.js`.
- **Not checked here:** activity 1.13 rebuilds the Back dispatcher, and Capacitor 8.6.3 builds against 1.11. The
  bytecode shows no break, but the Back button and keyboard insets need checking on the phone.

## 329. Updates, pass 2: the major versions

Owner: "let's update". The second pass takes what needed a migration or a new toolchain.

**Web and tooling:**
- eslint 10 and globals 17, vitest 5: no config change; lint and every unit test pass.
- xterm 6 and its fit addon 0.11: the shell's terminal e2e tests pass unchanged.
- transformers.js 4.3.2 for smart memory's embeddings (from 3.7.5). EmbeddingGemma's vectors from 4.3.2 were
  compared with 3.7.5's, each run in its own process (the two versions' onnxruntime builds clash in one).
- The phone's Linux takes Node from the 26 line (`latest-v26.x`, still checked against SHA256SUMS) on a fresh
  install. A phone that already has Node 22 or newer keeps it: the repair reinstalls only an older one. CI and local
  builds run on Node 26: the Capacitor 9 CLI needs Node 24 or newer.

**Android:**
- Capacitor 9 with its plugins (In-App Browser 5).
  - Its System Bars plugin now defaults to `'native'` insets. The layout reads the `--safe-area-inset-*`
    variables that `'css'` provides, so `capacitor.config.json` sets `insetsHandling: 'css'`, which keeps what
    the app does now.
  - The Cordova layer is gone: Capacitor 9 only adds it when a Cordova plugin is installed, and none is.
- Android Gradle plugin 9.5.3, Gradle 9.9.3, compileSdk 37 (the SDK platform is `android-37.0`), androidx.core
  1.19.1.
  - Gradle 9 no longer looks names up in the root project: `app/build.gradle` reads its versions with `def`.
    `rootProject.buildDir` became `layout.buildDirectory`.
  - AGP 9 rejects `proguard-android.txt` (now the `-optimize` file; minify stays off, so nothing changes in the
    APK). `aaptOptions` became `androidResources`, its current name.
  - Properties are assigned with `=`; our build files raise no Gradle 10 deprecation. The ones left come from
    Capacitor's own modules.
- **targetSdk stays at 36.** AGP 9 would take compileSdk's 37. Targeting Android 17 changes how the app behaves
  there (the local-network permission among others), so it gets its own step and a phone test.
- NDK 30 and CMake 4.1.2 for llama.cpp and the native engines. All 26 native libraries are in the APK.
- LiteRT-LM 0.20.1. It is compiled for Java 25, so **the build needs JDK 25** (CI, `docs/DEV.md`, README).

- One test changed for Node 26: it names its stand-in process by symlinking Node under another name, and Node 26 calls
  its main thread `node-MainThread`, so the process list no longer showed the link's name. The stand-in now sets
  `process.title`, which names it on every Node. The app's own kill check was right throughout.

**Kept:** @playwright/test 1.63.0 (decision 328).

**Not checked here, only on a phone:** Capacitor 9 as a whole (system bars, keyboard insets, Back), LiteRT-LM 0.20.1
running a model, Node 26 installing in the phone's Linux, and transformers.js 4 in the app's worker (its vectors were
compared in Node, not through the CDN bundle in a WebView).

A note for builds in this sandbox: Maven Central rate-limits it (429). A local Gradle init script, not in the repo,
asks Google's public mirror of Maven Central first.

### 329 review

- **Edge-to-edge.** Capacitor 9 expects the window to draw under the system bars: its migration adds
  `EdgeToEdge.enable(this)` to `MainActivity`, and ours had none. Its System Bars plugin hands the page the bars'
  real heights as `--safe-area-inset-*`. Android 15 and later draw edge-to-edge by themselves at targetSdk 36, but on
  Android 8–14 the page would have been padded twice. `MainActivity` now enables it right after `super.onCreate`. The
  icon colours still follow the app's theme (`SystemBars.setStyle`). Unit test: `tests/unit/systembars.test.js`.
- **Docs:** HANDOFF said Capacitor 8; DEV.md's note on `cap sync` named a Cordova file that no longer exists; the
  upstream list no longer reads the removed Cordova module. Decision 329's wording on `aaptOptions`, on which phones
  get Node 26, and on what was checked for transformers.js 4 is corrected above.
- **The Gradle wrapper is pinned:** `distributionSha256Sum` is set to Gradle's published hash for 9.9.3, checked
  against the downloaded zip. The wrapper's jar and scripts were regenerated by 9.9.3.
- **Left as before, not new here:** transformers.js's CDN bundle loads onnxruntime-common without a version (3.7.5
  did the same).

## 330. Big model files over four connections; the CPU kept awake while a download runs

Owner: Anima Turbo was downloading at about 1 MB/s ("I think huggingface caps connections"). The hf command line on a
computer is fast because it fetches many pieces of a file at once.

What was found:
- A token does not speed up a public download: Hugging Face's limits without one count requests, not bytes per
  second. This sandbox, without a token, got 34 MB/s on one connection and 75 MB/s on four, from Hugging Face's
  download network (CloudFront). One connection is held to a rate; several together go faster.
- Downloads already held the ongoing notification (decision 292), so Android does not stop the app. Nothing held the
  CPU awake, though, so with the screen off the phone could sleep between packets.

What changed:
- **A file of 64 MB or more comes in over four connections** (`SplitDownload.java`). It is cut into four ranges
  (none under 16 MB), each fetched with an HTTP Range request and written at its own place in the one `.part` file.
  - How far each range got is kept beside it, in `name.part.ranges` (written every 2 s, through a temporary file).
    A pause, a lost connection or a killed app resumes each range where it stopped.
  - A `.part` from a one-connection download before this update counts as a finished first piece: only the rest is
    split.
  - A dropped connection is tried again up to five times, from where it stopped. A reply for another range than the
    one asked for is never written, and is not tried again. A server that answers a range with the whole file (no
    ranges) gets the one-connection download, from the start.
  - The size and SHA-256 are checked as before, on the whole file, read through once at the end.
- **A split `.part` is counted at what has come in, not its length.** Its length is the whole file's from early on.
  A model made of several files (Anima Turbo) is installed when its folder holds all its bytes, so a part-downloaded
  one must not look complete. The "Resume · X to go" button and the temporary-files cleaner (Models › Downloads and
  upkeep) count the same way. The ranges file is a download's own file to the cleaner, kept while the download runs.
- **A partial wake lock is held while a download runs** (six hours at most). A Wi-Fi lock would do nothing: Android
  14 made the high-performance lock a no-op, and the low-latency one only works with the app on screen.

Tests: `SplitDownloadTest` (JVM, against a local server): the four ranges and a whole file; small files not cut
fine; a dropped connection; a pause that keeps each range's progress and resumes; a server with no ranges; a reply
for the wrong range; progress files that do not line up. CI runs it (`testDebugUnitTest`). The same class was run
against Hugging Face itself: a 156 MB Anima Turbo file came in over four connections with the right SHA-256.

On the phone: the owner reports downloads are faster with it (before: about 1 MB/s on Anima Turbo). Four
connections help when one connection is the limit, not when the phone's own network is.

### 330 review

- **A failed progress save stopped only the watcher.** If saving the progress failed (a full disk), the file closed
  while the range threads went on trying for a quarter of an hour behind the app's back. Now the four stop and are
  waited for, whatever ends the watch.
- **A split `.part` must never be left without its progress**, or it would be read as a whole first piece with the
  gaps never fetched. The progress file is replaced in one step (no delete first). The temporary-files cleaner treats
  a `.part` and its progress as one item, and removes the progress only once the `.part` is gone; so does Delete.
  This also fixes the cleaner's "Freed" figure and its count of downloads.
- **The data is on disk before the progress that names it** (`force` before each save), so after a power cut the
  progress is never ahead of what was written.
- **A pause during a retry's wait stops at once**, and a pause always ends as "paused", not as an error. An answer
  that a retry would not change (403, 404) stops the download at once instead of after five tries.

Tests: a 404 is not tried again; a pause in a retry's wait.

## 331. The Anima Turbo engine carries its own C++ runtime

Owner, with a screenshot: "Could not make it: the Anima Turbo engine stopped while starting: CANNOT LINK EXECUTABLE
…/lib/arm64/libanima_engine.so: library "libc++_shared.so" not found".

The engine is a program of its own (decision 324), started with the NPU runtime's folder and the phone's system
folders on its library path. The app's own library folder, where `libc++_shared.so` is, is not on it, so the engine
could not start. Its build settings did not change in the updates (329), and the earlier NDK linked it the same way,
so it most likely never started on a phone. The other engine programs (the DiT engine, local-dream's) need only
system libraries.

- **The C++ runtime is built into the engine** (`-static-libstdc++`): it no longer depends on any library path. It
  now needs only libc, libm and libdl.
- **`scripts/check-engines.sh`** reads each engine program in a built APK and fails if one needs a library a phone
  does not have on the engine's path. CI runs it after the build. It caught this build before the fix and passes
  after it.

Not checked here: the engine running on the phone (an x86 computer cannot start an Android arm64 program).

### 331 review (with the 330 fixes)

- **`check-engines.sh` passed when an engine was missing.** A release without the Anima Turbo engine (no QNN headers
  fetched, which CMake only warns about) now fails it. So do no APK at the path and no NDK, each with its message.
  The libraries counted as "every phone has" are now only the NDK's stable system ones (not OpenCL or the DSP's RPC
  library, which are vendor libraries).
- **A stop that came while a range was connecting** walked the list of connections before that one was in it; it is
  now checked again once the connection is listed, instead of waiting out the timeouts.
- **The failure that ended a split download is the one reported**, not a second one from flushing the file.
- **The progress file is synced before it replaces the old one**, so a power cut never leaves an empty one (which
  would have meant starting that file again). Delete also removes a left-over temporary progress file.

## 332. Anima Turbo says how far a picture got after its last step

Owner, with a screenshot: with the engine starting (331), Anima Turbo v1.1 ran all 8 steps, with previews, and then
stayed at "Step 8 of 8" without a picture. Illustrious XL works.

The previews at steps 2, 4 and 6 went through the same decoder as the final picture, so the decoder works. After the
last step come the final decode, the NPU going back to normal power, saving the picture, the "done" message, and the
app making a PNG. Reading the code does not show which of them stops, and the engine wrote nothing of its own to its
log. Each of these stages now writes a line with its time to the engine's log (Models › Downloads and upkeep › Logs),
so the next attempt shows where it stops.

Not a fix yet: a diagnostic build.

## 333. Anima Turbo's finished picture reaches the app

The owner's log from the diagnostic build (332) showed the engine finishing everything: 8 steps in 14.9 s, decoded
in 54 ms, the picture saved, and its "done" message sent – which then appeared in the log as a plain line,
`{"cut":false,"ev":"done",…}`.

The app picked out the engine's messages by looking for `{"ev"`. The engine's JSON library writes the fields in
alphabetical order. Every other message begins with "ev", but "done" begins with "cut", so the one message that
carries the picture was read as a log line, and the app waited until its 6-minute limit. Anima Turbo could never
finish a picture.

- A line is an event when it holds a JSON object with an "ev" field, wherever on the line it starts and whatever
  order its fields are in (`AnimaTurbo.eventOf`).
- Tests (`AnimaTurboTest`, JVM, with the real org.json for tests): the exact line from the owner's log; every event
  the engine sends; an event after other text; log lines and JSON without "ev" are not events.
- The stage lines of 332 stay: they cost nothing and show where a picture stops.

## 334. Anima's Low RAM may be switched off on any phone

Owner: "let's make the low ram can be disabled too even for my phone. Best it can do is crash the app. If it crashes
then I will turn it back on." Since the 319 review, Low RAM for the older Anima models (NovaAnime, WAI and the other
local-dream zips) was forced on under 14 GiB of RAM, in the app and in the engine's start, and its switch was greyed.

- The switch works on every phone. It stays on by default. Under 14 GiB its hint says that off is faster but all of
  it at once may not fit, so Android may close the image engine or the app, and to turn it back on if it does.
- `LocalDreamPlugin.startAnima` gives `--lowram` exactly as the app asks; the engine's key still names the choice, so
  switching restarts the engine.
- A picture that fails with Low RAM off says so: "… – Low RAM is off for this model; turn it back on if this happens
  again". Not after a Stop, and not with Low RAM on.
- Unchanged: SDXL's `--lowram` under 14 GiB, which has no switch, and Anima Turbo (its own engine, no Low RAM).
- Test: the 12 GB e2e test now switches it off, checks that off is sent, that a failure carries the hint, and that it
  does not once Low RAM is back on.

Not tried on the phone. On a 12 GB phone the whole model (about 5.7 GB unpacked, plus the NPU's working memory) may
not fit; most likely Android's memory killer stops the engine process (the hint shows), less likely the app itself.

## 335. Downloaded image models first in the list

Owner: "can you make the downloaded image model appear first on the list?" The Image tab's list of models now shows
the ones on this phone first (downloaded, or their NPU build downloaded), then the rest; each group keeps the list's
own order, so nothing else moves. The list is drawn again after a download or a delete, so a model moves up when it
arrives and back when it goes. "Your own models" and the text models are unchanged.

Test: the 12 GB Anima e2e test checks that its downloaded model, eleventh in the list's order, is drawn first.

## 334 review

A read-only review of 334 found no blocking bug, and four small ones, fixed:

- The Image tab's Stop cancels without a signal, so a cancelled picture could get the Low RAM hint (seen when the
  picture was a chat's). The hint now skips "cancelled", as well as a model that is not complete, a build with no NPU
  runtime, and the engine refusing a request (it answered 4xx): those are not memory.
- Not added for a picture made for another phone: its owner cannot change this phone's setting.
- "One DiT half at a time" was saved as used, which is off while Low RAM is off, so switching Low RAM off and on
  again lost it for a model from the list. It is now kept as set.
- The engine is not started a second time after it dies with Low RAM off: that retry is for SD 1.5 on the GPU only.

- A second review: the reasons are looked for only in the message's first 60 characters, so a word in the engine's
  log appended after it cannot hide the hint; "not part of this build" is skipped too.

Test: the 12 GB test also turns the one-half switch on before Low RAM goes off and finds it on again after, and checks
that a refusal gets no hint.

## 336. Anima Turbo makes the seed it is asked for

Owner, with a screenshot of the in-app assistant's report: "Anima Turbo ignores the seed. I passed the same seed to
all three images and each came back with a random one."

It did. The app sends the seed as a JSON number; one that fits in 32 bits (every seed the app sends: they are capped
at 2147483647) arrives in Java as an Integer, and Capacitor's `PluginCall.getLong` answers only for a Long – so the
seed read as missing and the engine was given a random one, and the picture's info showed that one. The engine itself
uses the seed it gets. The other image engines read the seed with `getInt` and were not affected.

`Args.whole` (from an earlier fix of the same mistake, line 248 and the "sizes under 2 GB" entry) already read such
numbers right; four `getLong` calls were left:

- `LocalDreamPlugin`: Anima Turbo's seed – the bug seen.
- `ShellPlugin.install`: the Linux image's size, used for the progress when the server gives no length.
- `FolderPlugin`: the size under which a picked file is read inline (the app sends the same as the default).
- `FileModePlugin`: a file's mtime (in milliseconds always a Long, so it worked).

All four now use `Args.whole`. Tests: `ArgsTest` (JVM, with Capacitor's own PluginCall: its getLong drops 12345,
Args.whole does not; the Anima Turbo request carries the seed asked), and a source check that no plugin calls
`call.getLong` again.

The assistant's other remark – "start from the image for small fixes" – does not apply to Anima Turbo, which has no
start picture; a fixed seed with a changed prompt is now the way to make variations.

Review: the seed path holds end to end (the chat's make_image, a seed of 0, a phone lending its engine). Two small
changes from it: the chat tool's seed now says its range (0 to 2147483647: a larger one is cut to the top, so two
large seeds made the same picture), and the source check catches `getLong("…")` on a PluginCall of any name.

## 337. A GGUF's badge says CPU or GPU as set

Owner: "when I check more text models they are listed as cpu and no gpu?" GGUF models have been able to run on the GPU
since 309 (llama.cpp's OpenCL backend for Adreno), chosen per model in ⚙ › Runs on, with the CPU as the default. The
badge beside each GGUF's name was a fixed "CPU", even for one set to the GPU, so the list read as CPU only.

- The badge follows the setting: "GPU" when the model is set to the GPU, else "CPU". Its tooltip says where to change
  it (⚙ › Runs on), and that the GPU is a Snapdragon Adreno's. It changes as soon as the setting does.
- The default stays the CPU. The GPU has still not been measured on a phone; once the owner has, it may become the
  default on an Adreno 7xx/8xx.
- Whether a model really ran there is still said by the "In memory" line and by the toast when it falls back to the CPU.

Test: the GGUF GPU e2e test checks the badge as CPU, as GPU once chosen (with its tooltip), and as CPU again.

Owner, on 334: with NovaAnime's Low RAM off the phone lagged and the app closed, as expected on 12 GB; it stays on.
Owner, on 336: the seed works.

## 338. Each image model says which chip it was made for

Owner: "In the list can you display which model is tuned for my phone." (Earlier: "Is it because novaanime is not
tuned for my phone?")

An NPU model is compiled ahead of time for one Qualcomm chip; a build for another chip of the same line may run, but
not as well as one made for it. On a phone whose NPU the app runs (today the Snapdragon 8 Elite), each image model in
the list now has a badge, with a tooltip that explains it:

- **Made for your 8 Elite** (highlighted): Anima Turbo v1.1 and its low-memory version – sebekblessing's build for the
  8 Elite's NPU (Hexagon V79). The only ones.
- **8 Gen 3 build**: the SDXL models and the older Anima models (NovaAnime, WAI, …) – local-dream's `…_8gen3.zip`
  builds. They run on the 8 Elite but were not made for it. That may be part of why NovaAnime is slower than Anima
  Turbo, but it is not measured: the two also differ in engine, size (1024 against 768/512) and Low RAM.
- **8 Gen 2+ build**: the SD 1.5 models' NPU builds – the "8gen2" build local-dream gives every chip from the 8 Gen 2.
- **Not chip-specific**: the DiT models (Z-Image, FLUX Klein, Qwen Image, Krea) – plain model files (safetensors, and
  GGUF for some), not compiled for a chip, run by the app's image engine, whose NPU part is built for the 8 Elite only.

On another phone nothing is shown. Models you add yourself have no badge: the app does not know their build.
`chipFit` (ondevice.js) decides; the chip's name comes from its part number (SM8750 → 8 Elite).

Tests: unit (`chipfit.test.js`: only the two Anima Turbo models are exact; each "8 Gen 3 build" is an `_8gen3.zip`;
every image model has a badge on an 8 Elite; none on another chip), and the Snapdragon e2e test checks the badges.

Review: the DiT files were called GGUF, but most are safetensors, and "Any chip" overstated (the app runs them on the
8 Elite only); now "Not chip-specific", with a tooltip that says so. NovaAnime's slowness is no longer put down to its
build as a fact.

## 339. Claude Code can save a skill into Chronicle

Owner, with a screenshot of a Claude Code chat ("Persona Maker"): asked to make a skill, Claude Code answered that its
Chronicle tools cannot create one, wrote `skills/anime-image-prompting/SKILL.md` in the chat's files instead, and
suggested importing it or switching the chat to Ink. "Is this right? the tool for skills are on." It was right: since
166 a Claude Code chat gets the enabled skills as Claude Code skills (`~/.claude/skills`), but none of the skill tools –
`ccEnabled` set `skills: []`. Owner: "yes" to adding them.

- **save_skill and edit_skill** are now among Chronicle's MCP tools for Claude Code (`CC_TOOLS`). They are the app's
  own tools: a saved skill is in Settings › Tools & agent › Skills, offered in every chat, through the user's permissions as any call.
  edit_skill only once there is a skill. Not use_skill: Claude Code already has the skills in its folder, and runs
  them with its own Skill tool.
- They follow the persona's Skills switch: a toolset that turns Skills off gives Claude Code neither.
- **At once in Claude Code too.** A save or an edit is kept (settings saved) and copied to `~/.claude/skills` right
  away, not at the next message, so Claude Code's watcher shows it in the running session. A copy already under way
  may have read the list before the save, so a second one follows it; an unchanged set costs a hash per skill.
- edit_skill's description says to read `~/.claude/skills/<name>/SKILL.md` for the current text, instead of calling
  use_skill, which Claude Code does not have.
- Claude Code's prompt says to save a skill with the tool, because a SKILL.md it writes itself stays in its Linux only.
- They read and write no chat files, so the two workspace copies around a call are skipped.

Tests: unit (offered with skills, save but not edit with none, neither with Skills off, never use_skill, edit_skill's
description, the prompt line), and the Claude Code bridge e2e test: save_skill over MCP through the real bridge, the
skill copied to Claude Code's folder, and edit_skill changing its description.

Not tried on the phone: Claude Code picking up the new skill in its running session under proot (166 left the
watcher unverified there too); if it does not, it has the skill from the next message.

Review: no blocking bug; fixed:
- **The copy is waited for** (up to 20 s) before the answer, and the answer says where Claude Code reads the skill –
  or that `~/.claude/skills/<name>` is a folder of the user's own (left alone, so what is there is not this skill: it
  should rewrite it whole with save_skill), that it is switched off (no folder), or that the copy is slow or failed.
  Before, edit_skill's description could send it to read the user's unrelated SKILL.md.
- **edit_skill is named in the prompt only when it is offered.** With no skill yet, Claude Code's tool list (taken at
  its session's start) has save_skill only, and saving the same name again replaces a skill.
- Wording: "Settings › Tools & agent › Skills"; "a hash per skill".

Left as they are: a chat of another model with Skills off in its persona still gets save_skill (`applyToolset` turns
Skills off as an empty list, and the empty list still offers saving), while Claude Code gets neither; and a persona's
add/remove tool picks are not applied to Claude Code's tools at all – both older than this and not about skills alone.

## 340. Backspace deletes in the Hugging Face search box

Owner, with a screenshot of Models › More text models: "the letters in this textbox can't be deleted using backspace.
Only way to delete is highlighting then deleting."

The box's key handler was `onkeydown = (e) => e.key === 'Enter' && hfSearch()`. A handler set as an `on…` property
that returns `false` cancels the event, and that expression is `false` for every key but Enter. Letters still came in
(the phone's keyboard types through input events), but Backspace is a key press, and it was cancelled; deleting a
selection goes through input events, which is why that worked.

- It is a keydown listener now, which runs the search on Enter and never cancels a key.
- It was the only `on…` key handler of that shape in the app. A source check (`keyhandlers.test.js`) fails on any
  `.onkeydown/keypress/keyup/beforeinput = (…) => … && …` so it cannot come back.
- The GGUF e2e test types two letters too many, presses Backspace twice and expects them gone, then searches with
  Enter. Against the old handler it fails as on the phone ("tiny chatxx" stays).

Review: the explanation holds (Android keyboard letters come as composition, keyCode 229, which cancelling does not
stop; Backspace outside a composition is a real key; a hardware keyboard would have been blocked altogether), and no
other handler in the app cancels anything a user needs. Changed after it:
- The source check bans key and submit handler properties outright (`.onkeydown =` and the like, and inline
  `onkeydown=` in index.html), since none is left: the old check missed parenthesised and multi-line shapes.
- Enter in the box lets the keyboard go (so it does not cover the results), and the Enter that ends a composition
  does not search.

## 341. Gemma 4's thinking goes to the thought panel; the GPU is blamed less and can be tried again

Owner, with two screenshots of Ink on a GGUF Gemma 4 E2B: "the thoughts texts shows. The gguf models are so slow even
running on the gpu." The first showed the reply starting `<|channel>thought` followed by the model's whole thinking,
then `<channel|>` and the answer. The second showed the toast "… runs on the CPU: the GPU closed the app the last time
this model ran on it – choose the GPU in its settings to try again".

**Thinking.** The phone engine's replies were split on `<think>…</think>` only (decision 300). Gemma 4 writes its
thought as `<|channel>thought` … `<channel|>`. `thinkSplitter` now knows both: a thought opened by either tag goes to
the thought panel until its own closing tag (the other kind inside it is just text), tags split over pieces are held,
the line break after the opening tag and the blank lines after the closing one are dropped.

**The GPU.** It was not running on the GPU: a model whose GPU load once ended the app stays on the CPU (309 review).
Two problems with that:
- *Blamed too easily.* The mark was taken off only when the first reply finished, so the app ending for any other
  reason during that reply (Android closing it for memory, an image engine starting, the user) counted as a GPU
  crash. It is now taken off at the first token: by then the GPU has read the whole prompt and run its kernels.
- *No way back.* The toast said to choose the GPU in the model's settings, but it was chosen already, and choosing
  the same thing again does nothing. The ⚙ of such a model now says why it is on the CPU and has **Try the GPU
  again**: the mark is removed, the model let go of, and the next reply loads it on the GPU. The toast points there.

Not known: whether the GPU really ended the app for this model, or something else did during its first reply (the
owner had just closed the app with NovaAnime's Low RAM off). If it does again, the mark comes back and the model
stays on the CPU.

**Slow either way.** On the CPU, with thinking on, the model writes its whole thought before the answer: thinking off
(the 🧠 chip) is much faster for a chat like Ink's.

Tests: unit (Gemma 4's channel split anywhere, as on the owner's screen; the other tag inside a thought; text with
neither); e2e (a model kept on the CPU after a GPU crash shows the note and the button in its ⚙, which asks the engine
to try again, lets the model go and says so; a GPU too small for the model shows neither).

Review of 341, fixed:
- **The engine's own opening tag is not the GPU's first token.** For a template that opens the thought (decision 300),
  the engine says `<think>` before it reads the prompt; that cleared the GPU mark before the GPU had done anything, so
  a model whose GPU load ends the app would have ended it on every reply. The tag the engine says itself is skipped.
- **A template that opens Gemma 4's thought channel** is handled as one that opens `<think>`: the engine says
  `<|channel>thought` first, so the thought goes to its panel. A closing `<channel|>` with no opening is dropped.
- **Thought markers are never shown for a phone model, also with thinking off**, and chat titles and picture prompts
  lose Gemma 4's thought as they lost `<think>` (`withoutThoughts`).
- **Try the GPU again shows whenever the model is kept off the GPU**, also when it is not in memory or after the app
  starts again: the app remembers it per model when a reply says so (and forgets it when the model runs on the GPU or
  the button is used), and an open ⚙ is drawn again. While a reply is running the button says to wait: the engine is
  busy, so the model could not be let go of and nothing would change yet.
- The line break after an opening tag is dropped also when it comes in a piece of its own.

Not changed: a crash after the first token is not caught (it was not after the first reply either).

## 342. A chat back with a normal model after Claude Code: Claude Code's steps are not this model's tools

The owner asked whether switching a chat from Claude Code to another model (DeepSeek) breaks tool calls. The round
trip itself was fine: the normal model is offered its tools, its calls run and their results come back, and no
Claude Code step is sent as a call of its own (checked with a test, as on the phone: Claude Code calls a Chronicle tool
over MCP, then a normal model in the same chat calls list_files).

What was wrong is what the model was shown. Claude Code's reply went back as the model's own earlier turn with its
steps inline: `[Tool: mcp__chronicle__location]`, `[Ran: npm test]`, `[Tool: Edit main.py]`. A model copies its own
earlier turns, so it would call `Bash`, `Edit` or `mcp__chronicle__location` (tools it does not have), or write such a
bracket as text and stop, as if it had done the step. A call by a name it was not offered was answered "switched off
– tell the user to turn it on", which sent the owner looking for a Bash switch.

- **Claude Code's turn is its words, then its steps named as its own** at the end:
  `(Claude Code wrote this reply; its steps, done with its own tools – not yours: ran npm test; Edit main.py (failed))`
  (in a long turn its last 16, after how many came before). Nothing in it looks like a step the model could write.
- **The system prompt says so** while such a turn is in the chat (not one that was summarized away): earlier replies
  were written by Claude Code, another agent with its own tools; those are not this model's; to do something it calls
  one of its own, and never writes a step as text. A PC agent's turns are named after the agent.
- **`mcp__chronicle__x` runs `x`** when the chat offers `x`: that is Claude Code's name for the same Chronicle tool.
  The call is renamed before anything else, so it goes through the tool's own permission, plan-mode and mod gates.
- **Claude Code's own tool names (Bash, Read, Edit, Glob, Grep, WebFetch, TodoWrite…) are refused plainly:** "Bash is
  not one of your tools – it is Claude Code's… Use only the tools you were given… do not ask the user to turn Bash on".
  Chronicle's own MCP tools are `mcp_<server>_<tool>`, so a `mcp__` name is treated as Claude Code's only in a chat
  that had it.

A new Claude Code session given the chat so far still gets the inline form (decision 252): those are its own steps.

Tests: unit (the turn's text, the long list, the renaming, the refusal with and without Claude Code in the chat);
e2e (Claude Code calls a Chronicle tool over MCP; a normal model in the same chat is sent the turn in the new form and
the note, its own list_files call runs, `mcp__chronicle__list_files` runs list_files, `Bash` is refused plainly).

Not tested with DeepSeek itself: whether it stops copying Claude Code's steps is up to the model; the note and the new
form make it much less likely, and a copied name now runs the right tool or says why it did not.

## 343. The done check leaves out pictures and what a tool made

The owner's screen: "Wrote images/image-1046844418-4.png and ran nothing to check them – sent back once to check".
The done check (sending a turn that changed files and ran nothing back once) counted a picture `make_image` saved as
work to run, so every picture cost a turn the model spent saying the picture was fine.

- Pictures, sound, video, PDFs and office documents, archives, fonts and model files never need a check, whoever wrote
  them (as notes and logs did not).
- Files a tool *made or fetched* (make_image, screenshot_page, take_photo, fetch_url, web_search, deep_research and the
  picture viewers) are not work either, whatever their name.
- Code is checked as before, an SVG too (it is drawn from text that can be wrong).

Tests: unit (make_image, screenshot_page and deep_research leave nothing to check; media from any tool are left out;
code and SVG are not).

Review of 342 and 343, fixed:
- **A long Claude Code turn keeps its last steps**, not its first: the latest edits and commands are what the next
  model needs. Step titles keep 200 characters.
- **A Chronicle tool that is switched off** and called by Claude Code's name (`mcp__chronicle__shell`) gets its own
  name, so the answer is the usual "shell is switched off… tell the user to turn it on", which is right, not "not
  one of your tools".
- **A PC agent is named as itself**, in the note and in the refusal; the note names every agent that wrote in the
  chat, and mentions `mcp__chronicle__…` only when Claude Code is one of them. A group or guest chat, where other
  members' turns are sent as "[Name]: …" without the steps, gets no note.
- The done check's list of makers holds only tools that exist and can change files (`fetch_url`, `web_search` and
  `view_images` run as reads, with no file snapshot).

Not changed: a summary of older messages still describes Claude Code's steps without saying whose they were; once
summarized, its turns are no longer in the chat as replies to copy.

## 344. GGUFs on the phone: every fast core reads the chat, and the speed test finds the threads

The owner asked whether the GGUF models could be made faster on the phone, perhaps by changing llama.cpp. The engine
was already built the way that matters most on a Snapdragon: KleidiAI's Arm kernels, a CPU variant per core type
(i8mm and dot product on the 8 Elite), and Qualcomm's own Adreno kernels for the GPU, from an upstream of December
2026. Changing llama.cpp itself would mean carrying a fork of code Qualcomm and Arm tune upstream, for no known gain.
What we set was the problem:

- **The chat was read with 4 threads.** The engine took the phone's fast cores, at most 4, for both reading the chat
  and writing the reply. Reading is compute-bound and grows with the cores; the 8 Elite's eight cores are all fast
  (two at 4.3 GHz, six at 3.5). The chat is now read with every fast core (up to 8, `n_threads_batch`), whatever
  writes the reply. On this computer's 4 cores, with a small model: 1,396 tokens/s reading with 4 threads, 451 with 1.
- **Writing a reply is memory-bound**, and the best count differs per phone and model (more threads can be slower).
  It stays at the fast cores, at most 4, unless measured. **The speed test now tries 4, 6 and 8 threads** (as many as
  the phone has fast cores) on the loaded model, without loading it again (`llama_set_n_threads`), and keeps a count
  only when it is more than 5 % faster than the one the model runs with. A thread count set in the model's ⚙ wins;
  the result says so. Measured on the CPU, it is not used on the GPU.
- **The speed test is offered for every GGUF**, not only those with an MTP head (the head is still measured where
  there is one, with the chosen threads). It also reads a chat of about 700 tokens once, so it can say how fast the
  model reads: the short prompt is read again from memory on the later runs, which said nothing about reading.
- **A model set to the GPU is measured on the CPU too**, and the result says when the CPU writes more than 15 %
  faster ("choose it in ⚙ Settings › Runs on", and that the GPU still reads a long chat faster when it does). The
  owner found the GPU slow; the GPU is not always the faster one for writing, and now the phone can show it.

Tests: host (the real engine, a 135M GGUF: the reply's threads changed on the loaded model and back, the same greedy
reply each time, 1 thread → 182 tokens/s, 4 → 323, 1 again → 191; the long chat read faster with 4 batch threads than
1; the engine's other checks all pass); unit (4/6/8 tried, the fastest kept only when clearly faster; the order of the
runs and the threads each used; a model without MTP; a GPU model measured on the CPU too and the advice; the measured
count used on the CPU, not over a ⚙ setting, not on the GPU; the result lines); e2e (the Models sheet: the speed test
runs the counts, shows them, keeps 6, and the model's line says 6 threads).

Not measured on the phone: how much faster the 8 Elite reads with 8 threads than 4 (more, not 2×: the six slower cores
and the heat), and which count writes fastest there – that is what the speed test is for.

Review of 344, fixed:
- **A reply with the MTP head was written with the reading threads.** llama.cpp takes the batch count for any step
  of more than one token, and a reply step with the head's guesses is one: on the 8 Elite every such step ran with 8
  threads, whatever the test chose or the ⚙ set. The engine now sets both counts to the reply's once the chat is read,
  and back to every fast core before the next chat is read.
- **A model set to the GPU is measured on the CPU first**, so the test ends with the model loaded where it runs (it
  ended on the CPU, and the next chat loaded it again). A CPU that cannot take the model only leaves that comparison
  out; the GPU's figures are kept.
- **A short context** (a custom GGUF can have 512 tokens) skips the long chat, which would not fit.
- **No winner is not written down:** when no count beats the phone's default, nothing is saved (the model loaded
  again for the same count, and a backup carried a count to another phone). A model already running with a measured
  count keeps it. The result then says "With the default threads".
- The ⚙ threads setting says it is for writing the reply, and that the chat is read with every fast core.

Not changed: a model set to the GPU that runs on the CPU (it closed the app there once) does not use counts measured
on the CPU, as the MTP choice does not.

## 345. A model is kept off the GPU only when Android says the app crashed

The owner's speed test of a Gemma 4 E2B GGUF set to the GPU said it "runs on the CPU: the GPU closed the app the last
time this model ran on it". The app did not close during the test: the model had been marked earlier, and the test
said so. But the mark was given for any end of the app while a model was loading onto the GPU or had not yet written
a token there (decision 341): the app wrote a marker, and found it at the next start. The owner had just had the app
closed by Android for memory (NovaAnime with Low RAM off, decision 334) – an end of the app that, with a GGUF loading
onto the GPU at the time, looked exactly like a GPU crash. A model marked that way stayed on the CPU for good.

- **The marker names the process**, and at the next start Android's record of how that process ended (Android 11+,
  `ApplicationExitInfo`) decides: a native crash (llama.cpp's OpenCL backend aborts), a fatal signal or the app not
  responding (a hung GPU can freeze the screen) keep the model off the GPU; out of memory, closed by the user, an
  update, a crash in the app's own code do not – the model stays on the GPU, and the log says why it was not marked.
  No record (Android 10 and older): marked, as before.
- **What failed is kept with the mark:** for a native crash, the telling line of Android's crash record (a
  `GGML_ASSERT` with its file and line, an OpenCL error) is read from it. The toast when the model loads on the CPU and
  its ⚙ note say "Android said: a crash in the engine: …" – something to send back if it happens.
- Try the GPU again forgets that too.

The mark already on the owner's phone is from before this: Try the GPU again (in the model's ⚙) clears it once. If the
GPU really ends the app with this model, the mark comes back with Android's reason.

Tests: JVM (which reasons are put down to the GPU, the words, the line read from a crash record); e2e (the ⚙ note shows
what Android said; the earlier steps unchanged).

Not tested on a phone: reading the exit record and the crash record (only Android has them).

Review of 345, fixed:
- **The OpenCL backend's own exit was not put down to the GPU.** When the driver refuses a kernel the backend calls
  `exit(1)`, not abort; Android records that as the app ending itself, and the model went back to the GPU and ended
  the app on every load. The app never ends itself while the marker is there, so that counts.
- **A kill is not a crash.** Some phones report the low-memory killer as a signal (SIGKILL) instead of "out of
  memory": a signal counts only when it is not a kill.
- **What failed comes from llama.cpp itself, not Android's crash record.** llama.cpp's abort message went to stderr,
  which an app does not keep, so the crash record had no message and the line read from it would have been a library
  path. The engine now writes llama.cpp's abort message (and, for `exit(1)`, its last error line) to a file in the
  app's folder when it happens, and gives it to Android's crash record too; both files are removed before each GPU
  load, so what the next start reads is that load's.
- **Twice in a row is the GPU's doing.** If the app is closed for memory twice in a row while the same model loads on
  the GPU (its memory there may be what tips the phone over), it is kept off the GPU, saying so. A reply the GPU
  answers clears the count.

## 346. Quick speed wins: 16-bit chat memory, fewer threads on the GPU, the best guess length, Turbo's 4 and 6 steps

The owner asked how to make downloaded GGUFs and pictures (NovaAnime and the like) faster on the phone. Two research
passes (GGUF, pictures) ranked the ideas; this is the first round: small changes, each measured by the app itself.

GGUFs:
- **The chat's memory in 16 bits up to 8192 tokens on the CPU, 4096 on the GPU** (8 bits above, where the GPU takes
  it). It was 8 bits always.
  llama.cpp's faster CPU attention paths take only 16-bit memory, and 8 bits adds a rotation per layer on every
  backend. On the test computer (SmolLM2-135M, 4 threads, a 1,028-token chat) reading was 1,150–1,260 tokens/s with 16
  bits against 450–510 with 8 bits, five runs each; writing was within noise. The cost is memory: a 4K chat of an 8B
  model takes about 0.5 GB instead of 0.25. A context that does not fit in 16 bits is tried once in 8.
  16-bit memory rounds a little differently by how a chat was read in pieces, so a greedy reply after an edit may part
  ways with a cold engine's after a few words; the exact check stays, on 8-bit memory.
- **Two CPU threads by default when the model runs on the GPU**, not four. The CPU only does small parts there, and
  llama.cpp's idle threads spin for 200 ms after each step, heating the phone. When the GPU does not take the model
  after all, the CPU's own default is used. The speed test tries 1, 2 and 4 on the GPU (4, 6 and 8 on the CPU) and
  keeps a count that is clearly faster, used only where it was measured.
- **The MTP head may guess 2, 3 or 4 tokens ahead** (it was 2). The speed test tries each and keeps the fastest when
  it is clearly faster than no guessing; "MTP head: on" in ⚙ uses that count, else 2. The engine loads the head for up
  to 4; each reply asks for its own count.

Pictures:
- **Anima Turbo offers 8, 6 or 4 steps** (its maker's card lists all three), instead of the usual 12–50 list, which
  only made it slower. A count kept from before, or one a chat model asks for, that is not one of them becomes 8.
- **The prompt reader is kept loaded on a 12 GB phone** when the memory free as the engine starts holds both models
  with 2.5 GiB to spare (before: only phones over 15 GiB). Without it, each new prompt let the drawing model go and
  loaded it again – 4.1 s on the owner's log of a 768 picture. If the app or the engine ends mid-picture while it is
  kept, it is not kept on that phone again (a marker file while it draws, as for the GPU in decision 345).
- **Where a picture's time went** is shown after it is made: "(prompt 0.6 s · loading 4.1 s · drawing 14.9 s ·
  decoding 0.1 s)", from what the engine already measured – so the next round is decided on numbers.

Tests: host engine (16-bit memory by default, 8-bit when asked, both answer; the edit check split by memory type); JVM
(when the prompt reader is kept); unit (draft counts up to 4, threads measured on the GPU used only there, the speed
test's order of runs and its choices, Turbo's steps, the timing line); e2e (the speed test's 2/3/4 guesses, Turbo's
step list, 4 steps sent and kept, the usual list back for another model, the timing line).

Not tested on a phone: any of the speeds (only the host computer's reading speed was measured), whether 1–2 threads
help on the Adreno, whether 3 or 4 guesses beat 2 with the owner's models, how often 6–7 GiB is free on the owner's
phone when Turbo starts, and the picture quality at 4 and 6 steps.

Review of 346, fixed:
- **A thread count measured on the GPU is sent apart from the ⚙ setting.** It was sent as the setting, so when the GPU
  did not take the model after all (not enough memory free that moment, or kept off it by decision 345) the reply was
  written on the CPU with the GPU's one or two threads. Now the plugin uses it only when the model runs on the GPU.
- **The prompt reader is turned off only for an end for memory.** The marker now holds the app's process, and at the
  next start Android's record of how it ended decides (as in decision 345): out of memory or a kill turn it off; the
  user closing the app, a crash or an update do not. The engine's own end counts only when it was killed (SIGKILL). A
  phone over 15 GiB keeps the reader whatever happened, as before. The other Turbo model is stopped before the memory
  free is read, and an engine that had to start again without the reader is not taken to have it.
- **16-bit memory on the GPU only up to 4096 tokens.** The GPU fit check allows for the model and 512 MB, and the
  OpenCL backend ends the app when its memory runs out, so the 8-bit fallback would never get its turn there.
- **Guesses measured after the model moved** (the reload with the MTP head landing on the CPU) are not kept for the
  GPU.
- **The time a picture's parts leave out** (the engine starting, the picture saved) is shown when it is over 2 s, and
  the ⚡ button's tip names the GPU's 1, 2 and 4 threads and the 2, 3 and 4 guesses.
- Kept as it is: the host check of an edit against a cold engine compares the reply's start with 16-bit memory and
  all of it with 8-bit memory; a reuse error specific to 16-bit memory past the first words would not be caught.

## 347. Gemma 4's helper model guesses ahead; the speed test says what the engine fell back on

The second round of the speed ideas (346). The owner's GGUF is a Gemma 4 E2B. It has no MTP head of its own, so it
never guessed ahead. Google ships a small "assistant" model for each Gemma 4 that guesses the next tokens from the big
model's own memory. llama.cpp runs it as an MTP draft with the assistant as a separate file, and ggml-org converts it
next to its Gemma 4 GGUFs.

- **Two helpers in the catalogue, not listed on their own:** `mtp-gemma-4-E2B-it-Q8_0.gguf` (98 MB) and the E4B one,
  from ggml-org at pinned commits with their checksums (Apache-2.0). Q8_0 rather than Q4_0: on the test computer it
  had more of its guesses taken (86 of 221 against 79 of 242 at 3 ahead).
- **Which model gets which:** by what the engine read from the file the last time it loaded it (Gemma 4, and its
  width: 1536 for E2B, 2560 for E4B), else by Hugging Face's word for its kind and its name ("gemma-4-E2B…"). The
  model's ⚙ then offers "Download the Gemma 4 E2B helper". Once it is on the phone, the ⚙ setting is "Helper model:
  as the speed test found / on / off", and the speed test tries it 2, 3 and 4 ahead, as for an MTP head.
- **The engine checks a helper before llama.cpp loads it** – from the file's header: a Gemma 4 assistant, made for
  this model's width and vocabulary. One for another size would fail deep in llama.cpp; it is refused and the reason
  shown ("the helper is made for another size of Gemma 4 (width 2560, this model 1536)"). The helper goes on the same
  device as the model.
- **What the engine fell back on is said.** llama.cpp's info lines (not kept before) are read while the context is
  made: whether flash attention stayed on, and how many pieces each step is split into. The speed test says "Flash
  attention off (the GPU does not take it for this model)" and "Each step runs in N pieces between the GPU and the
  CPU", only when it happened. Those are the first things to look at if the GPU is slower than expected.

Measured on the test computer (x86, 4 threads, CPU, Gemma 4 E2B Q4_0): the same greedy reply with and without the
helper, 12 of 27 guesses taken; but no faster – 21.3 tokens/s without, 16.4 / 19.4 / 20.7 / 19.8 with 1–4 ahead. On a
CPU, checking several tokens costs about as much more as the guesses save; others report the gain on GPUs (+50–60%).
The speed test keeps it only when it is clearly faster, so on the CPU it stays off by itself.

Tests: host engine (the helper fits, guesses, the same reply; a helper for another size and for another model refused
with why, the model answering without it); unit (pairing by the engine's word, by name, not for another kind or a
model with its own head; sent with the request once on the phone; on/off; the speed test's words); e2e (a Gemma 4 E2B
from Hugging Face: the helper downloaded from its ⚙ with its pinned URL and checksum, tried by the speed test, used in
a chat 3 ahead, and not when switched off).

Not tested on a phone: any speed with the helper on the Adreno, whether the abliterated model takes as many guesses,
and the flash attention and split lines on the GPU.

### 347 review

A second reader (read-only) found nothing wrong in the engine's use of llama.cpp, and these smaller things, all fixed:

- **The helper was sent with every request once on the phone**, also with guessing off. The engine dropped it, but the
  request now carries it only when the model guesses.
- **"N pieces between the GPU and the CPU" would have shown on nearly every GPU run.** llama.cpp looks the words up on
  the CPU, so a model fully on the GPU is in 2 pieces. The line now uses the writing step's count (the last of
  "pp / tg") and shows only above 2, saying "2 is usual".
- **Deleting the helper left the app thinking it was there** until the sheet was opened again, and the models it
  guessed for still said "Helper model: on". The list of helpers on the phone is now read again at once. The
  speed-test results of those models are set to "not used: it was deleted". The confirmation says every Gemma 4 model
  of that size then writes without it. "Delete the helper" waits while a speed test runs.
- **The speed test could keep "guessing" when the helper was not taken.** A refused helper, or a missing file, gave
  plain runs, and noise could make one 5% faster. Guessing is now kept only when the engine says the helper was used.
  "Helper model not used" is said also without a reason, and the plugin gives one when the file is missing.
- **A GPU crash with the helper loaded was put down to the model alone.** The GPU mark now records the helper, and
  the crash line says switching the helper off may let the model run on the GPU.
- **The width check now uses the one llama.cpp checks**: the model's output width, not its inner width. A mismatch
  there stops the app instead of throwing an error the engine could catch.
- **A Gemma 4 file in a repo named "…-MTP"** was taken to have its own head by its name, so the helper was never
  offered. The engine now says whether the file has a head (`ownHead`). When it has none, the helper stands in.
- Smaller fixes: the capture buffer is cleared under its lock; a deleted Hugging Face model's engine info goes with
  it; the speed test's tooltip mentions the helper.

Tests: unit tests for the named-MTP Gemma 4 getting the helper, "not used" without a reason, the pieces line at 2 and
at 3, the helper not sent with guessing off, and the speed test not keeping guessing when the helper was refused.

## 348 – A thinking budget for models that think

With 🧠 on, a model that thinks (Qwen3, Gemma 4, DeepSeek R1 distills…) may think for hundreds or thousands of tokens
before it answers. On a phone at 10–20 tokens/s that is a minute or more before the first word of the answer. The app
allowed up to 3K tokens and could only stop the whole reply.

- **A per-model ⚙ "Thinking budget": no limit (default), 256, 512, 1K or 2K tokens.** It is used only when 🧠 is on,
  and shown under the model's name ("thinking up to 512").
- **The engine uses llama.cpp's own budget sampler** (`common/reasoning-budget`, used by llama-server's
  `--reasoning-budget`). It counts the thought's tokens from its opening tag. That is the tag the template wrote (the
  sampler is then given it as the prompt's end, so it counts from the first token), else the one the model writes
  itself (Qwen3 does). The tags are Gemma 4's `<|channel>thought … <channel|>` when the model's vocabulary has
  `<channel|>` as one token, else `<think> … </think>`. When the budget is spent, after the last whole character, the
  model is made to write "I have thought about this long enough; time to answer." and the closing tag. It then answers
  as after a thought of its own.
- **The closing line is in the model's own voice**, so the model reads it as its own decision to stop and goes on to
  answer (a note addressed to someone else was not tried; this wording worked on both models tested). It stays
  at the end of the thought in the reasoning panel, so the cut is visible there. The reply's figures say
  `thoughtCut`.
- **Room for the answer:** with a budget, the longest reply is the budget plus 1.5K (at least the 3K as before), and
  half of the chat length at most.
- It works with guessing ahead (an MTP head or a helper). A guess that is not the forced token is simply not taken.

Measured on the test computer (CPU), "17 sheep, buys 23, sells 9": Qwen3 0.6B thought 696 tokens without a budget,
and wrote 107 tokens in all with a budget of 24. The answer, 31, was still right. Gemma 4 E2B: 163 tokens without a
budget, 107 with 24, also right, and the same reply with its helper guessing 3 ahead (61 of 141 guesses taken).

Tests: host engine on Qwen3 (`<think>` written by the model) and Gemma 4 (the tag opened by the template, with the
helper). Each checks: not cut without a budget; cut at 24 with the closing line before the closing tag and an answer
after it; a shorter thought; the right answer; closed at once at 0; the same reply when guessing. Unit: the budget is
sent only with 🧠 on and never for a title; a value not offered is ignored; room for the reply; `thoughtCut` passed
on. E2E: the ⚙ list, the summary line, and the budget sent when 🧠 is on but not when it is off.

Not tested on a phone. Not tested: models whose thought tags are neither of these two (they think without a limit,
as before).

### 348 review

A second reader (read-only) checked the use of llama.cpp's budget sampler and found it correct:
- The prompt's end arms it.
- Guesses that were not taken never reach it.
- The forced line starts only after a whole character.

Fixed:

- **"2K" in a 4K chat gave no answer at all.** The reply's room there is 2K, so the line would have been forced at
  the very end, where the reply stops. The same happened with a short "Longest reply". 512 tokens of the room are now
  always kept for the closing line and the answer. The budget sent is the smaller of the setting and that room, and
  at least 64. The ⚙ hint says so.
- **A continued reply had no limit.** After Continue in the middle of a thought, the opening tag is already in the
  past, so the sampler waited for one forever. The engine now finds the open thought in the reply being continued
  and takes what was thought from the budget. It gives the sampler only the opening tag: given the whole thought
  instead, a budget spent within it used up the start of the closing line. The host test caught that; the line read
  "; time to answer.".
- **Tags that are plain text in a tokenizer that puts a space before the first piece** never matched, because
  llama.cpp drops that first piece from the prompt's end. The engine drops it from the tag too.
- **`thoughtCut` is said only with a budget, and only for the line followed by the closing tag.** Before, a reply
  that merely quoted the line set it.
- The summary says "thinking up to 512 tokens".
- The host test now checks that the thought ends by itself without a budget. That makes "shorter with a budget" a
  real comparison. It also checks the answer after either tag's length, and a continued thought (budget 8, after
  about 15 tokens already thought: cut at once, then the right answer).

Known and left: a model that writes its opening tag again inside the answer (asked "what does `<think>` do?") starts
a new budget there. The sampler's re-arming cannot be switched off through `common_sampler`. At worst the line and
the closing tag appear in that answer.

## 349 – Guesses taken from the chat itself (n-gram speculation)

A reply often repeats words already in the chat: a rewrite of a paragraph, a quote, code being edited, a story
continued with names and phrases from before. llama.cpp can guess ahead from that without any extra model. When the
last 8 tokens written appeared earlier in the chat, what followed them there is guessed (up to 16 tokens) and
checked in one step. A wrong guess costs one slightly larger step, and the reply is the same.

- **On by default for every GGUF, with a ⚙ "Guesses from the chat: on / off".** The summary under the name says "no
  guesses from the chat" when it is off.
- **llama.cpp's `ngram-map-k`**, with an 8-token key and up to 16 tokens guessed. It keeps count of how often each
  guess was taken. It is set up with every model the engine loads (it costs a small table); each request says how
  many it may guess, and 0 is off.
- **Not for models with recurrent layers** (Qwen3.5, LFM2 and other hybrid or recurrent models). Their memory cannot
  take back a wrong guess, so the engine does not set it up for them and reports `ngram: 0`.
- **With an MTP head or a helper:** llama.cpp asks the n-gram map first and the head when there is no n-gram guess.
  Both are limited to the count the speed test chose for the head, so the head never guesses more than it was
  measured with. With the head set off for a reply, there are no guesses at all, as before.
- **The speed test measures without them.** Its text repeats nothing, and a guess would only blur the counts.
- The engine's `mtp` figure now means a head or helper is loaded, not merely that something guesses.

Measured on the test computer (CPU, 4 threads, greedy, 200 tokens):

| Model | Task | Without | With n-gram guesses | Guesses taken |
|---|---|---|---|---|
| Qwen3 0.6B | Rewrite a paragraph with one name changed | 39.8–43.8 tok/s | 109–128 tok/s | 96 of 96 |
| Qwen3 0.6B | A new story | 44.3–47.4 tok/s | 45.4–46.9 tok/s | 1 of 11 |

The Qwen3 rows are three runs each; the story's differences (−4% to +6%) are run-to-run noise. The rewrite gives the
same greedy reply. (A Gemma 4 row was here first; it compared the helper together with the n-grams against no
guessing at all. The 349 review below has the right comparison.)

Found on the way: with a head or helper guessing, a long greedy reply can differ from the one written without it.
Checking several tokens in one step rounds slightly differently from one at a time. Gemma 4's story differed after
344 characters, with the helper alone too. The host test therefore compares the n-gram reply with the head-alone
reply when a head is loaded. The 347 helper test used a short reply and did not reach this. The words stay as likely
either way.

Tests:
- Host: on Qwen3 (no head) and Gemma 4 with its helper, the same reply with and without n-gram guesses, and many
  guesses taken in the rewrite.
- Unit: on by default and sent with a chat, off from ⚙, and never sent by the speed test.
- E2E: sent by default, the ⚙ choice, the summary line, and 0 once off.

Not tested on a phone. There the step that checks 16 tokens costs more than on this computer, relative to one token,
on the GPU in particular. The gain in a rewrite is expected but not measured.

### 349 review

A second reader (read-only) found the n-gram path itself correct: the output sizes, an empty guess, no draft context
assumed, and the hybrid-model check. These were wrong, all fixed:

- **With a head or helper loaded, n-grams could not be switched off.** They live in the same llama.cpp set as the
  head and are asked first on every step, so "Off" in ⚙ and the speed test's head runs still used them. Now, for a
  model that guesses with a head, they are part of how it is loaded: off means loaded without them. A change reloads
  the model, as switching the head does. Without a head, each reply still says whether it takes them, and nothing
  reloads.
- **The Gemma 4 comparison was wrong.** It set the helper with n-grams against nothing guessed, so the gain was mostly
  the helper's. Measured again with an engine loaded without n-grams, a rewrite with Gemma 4 E2B on the test
  computer:

  | Configuration | Speed | Guesses taken |
  |---|---|---|
  | Nothing guessed | 19.8 tok/s | – |
  | The helper alone (3 ahead) | 36.6 tok/s | 81 of 87 |
  | With n-grams too | 40.1 tok/s | 81 of 87 |

  With a head, an n-gram guess is limited to the head's count. It is only cheaper to make (no helper step), about 10%
  here. The big gain is for models without a head: 3× for Qwen3 0.6B.
- **The n-gram map went stale after a change of chat.** llama.cpp's map starts over by itself only when the chat got
  shorter, and then only partly. The engine now tells it first where the new chat parts from the one in memory. The
  host test caught the effect: after a long story chat and then a longer, different chat, a rewrite in a new chat
  took 0 of 0 guesses without this, and 96 of 96 with it.
- **A guess was marked as taken or not after steps that asked for none.** That could stop a good n-gram from being
  used again. Now it is marked only after a step that asked, or always with a head, which needs it.
- **After a head that could not be set up**, the n-gram-only set-up no longer reuses its settings, which could point
  to a context already freed.
- **The n-gram set-up also needs a memory that can be cut anywhere**, as the context reports it, not only judged by
  the kind of model.

Known and left: for a hybrid model (Qwen3.5, LFM2) the ⚙ still shows "On (default)". The hint says such models
cannot use the guesses, and the engine sets none up for them. (Changed by 350: they use them now.)

## 350 – Guesses from the chat for Qwen3.5 and other hybrid models

349 left out models with recurrent layers (Qwen3.5, LFM2, and other hybrid or recurrent models). Their memory keeps
one running state per layer instead of a row per token, so a wrong guess could not be cut back out. That included
the catalogue's own Qwen3.5 GGUFs. llama.cpp's memory can keep the states of the last few tokens to go back to (as
it does for an MTP head), so the ones it can do that for can be included: Qwen3.5 and LFM2 among them. llama.cpp
cannot for pure recurrent models (Mamba, RWKV) and some hybrids (Jamba, Falcon-H1, PLaMo2, Granite's hybrid…); they
still get no guesses (the engine checks what the memory can do after it is set up).

- **With the MTP head guessing:** the memory already keeps as many states as the head guesses. An n-gram guess is
  limited to the head's count, so it never goes back further than that.
- **Without it** (the speed test usually finds Qwen3.5's head slower on a CPU, so it is off there): the engine asks
  the memory to keep 4 states. An n-gram guess is then at most 4 tokens. Qwen3.5 keeps them by reading the last
  tokens again from one state (llama.cpp's replay), which costs little; LFM2 keeps 4 copies of its state instead
  (small for these models, a few MB, but not measured here).
- The ⚙ hint now says these models guess at most 4 tokens (or the head's count), and that some of that kind cannot.

Measured on the test computer (CPU, 4 threads, greedy, 200 tokens), with the catalogue's Qwen3.5 0.8B MTP Q4_0 (the
file CI uses):

| Head | Task | Without | With n-gram guesses | Guesses taken |
|---|---|---|---|---|
| Off | Rewrite a paragraph | 33.2 tok/s | 54.7 tok/s | 77 of 80 |
| Off | A new story | 32.5 tok/s | 32.1 tok/s | none made |
| On, 3 ahead | Rewrite | 27.2–28.0 tok/s (the head alone) | 41.7–44.4 tok/s | 84 of 90 |

Every run gave the same greedy reply as its reference. On this CPU the head alone is slower than no guessing (14.5
against 29.8 tok/s in the story), which is why the speed test turns it off. With n-grams, rewrites get faster with or
without it.

Tests:
- Host: the n-gram check on Qwen3.5 with its head and without (the same reply, guesses taken, the map starting over
  at a change of chat).
- A new `ENGINE_TEST_NGRAM=1` runs the whole engine check with n-gram guesses on and no head: new turns, a retry,
  edits and a swap back compared with a cold engine, side requests, Stop, a too-long chat. Qwen3.5 (32 checks, in its
  memory that keeps states) and SmolLM2 (32 checks) pass. The usual check without it still passes (Qwen3.5 35,
  SmolLM2 32).

Not tested on a phone.

### 350 review

A read-only review found nothing that goes wrong in the app as it is set up, and these:
- **The engine now keeps the bound itself.** With the head, the room for a guess was the count the request asked for.
  The app never asks for more than the head was set up with (4), but a request asking for more would have let the
  n-gram map guess past what the memory keeps, and the failed take-back was not noticed. Now a guess is never longer
  than the states the memory keeps, whatever is asked, and if a take-back fails anyway the reply stops there and the
  memory is put back from a checkpoint (or the chat is read again) instead of going on from a wrong one. Host test:
  Qwen3.5 with its head asked for 8 gives the very reply asked for 4 (with the bound taken out, the test fails and the
  failed take-back is reported).
- **A hybrid model whose head could not be set up** lost the n-gram guesses too (they were set up for 16, and the
  memory kept only the head's 4). They now go on at 4. The ⚙ figures say 4 for Qwen3.5 with its head too (they said
  16).
- Docs and hint: not every recurrent or hybrid model can use the guesses (above); Qwen3.5 keeps no copies of its state.
- Known and left: with the guesses set Off, a model without a head is still set up for them (its memory keeps the 4
  states); only the requests stop asking. For Qwen3.5 that costs little. For LFM2 it is a few copies of a small
  state, unmeasured. Setting them up only when On would load the model again after every speed test (which asks for
  none).

### Not done from the list: image Graph::run trims and ADPF hints

- **Trims in the image engines' graph runs:** the time there is in the model's own layers on the NPU/GPU. What the app
  does around them is a small share of a step, so nothing worth measuring would come of it.
- **ADPF (Android's performance hints):** they need a phone to tell whether they help, and a wrong hint can make the
  phone slower or hotter. Not done without a way to measure it.

## 351 – After a GPU crash with the helper loaded, the model keeps the GPU without the helper

The owner's phone (RedMagic 11 Air, 8 Elite) ran the ⚡ speed test on Huihui Gemma 4 E2B (Q4_0, from Hugging Face)
with its helper model, on the GPU. The app closed. The next start put the model on the CPU with:

> the GPU closed the app the last time this model ran on it (Android: a crash in the engine:
> ~/chronicle-harness/…/ggml-opencl.cpp:1401: GGML_ASSERT(0) failed, with its helper model loaded – switching
> the helper off in its settings may let it run on the GPU)

Line 1401 is `CL_CHECK(clEnqueueNDRangeKernel(...))`: the driver refused to run a GPU job. `CL_CHECK` logs the error
code, then asserts 0. The app kept only the assert, so the code (which says why) was lost. The second speed test ran
on the CPU and finished: with the helper, 27.9 tok/s against 17.9 without.

What changed:
- **The error before the abort is kept.** When llama.cpp's last error line has an OpenCL code and an abort follows, the
  note has both, with the code in words, for example "… GGML_ASSERT(0) failed (after: ggml_opencl:
  clEnqueueNDRangeKernel error -54 = CL_INVALID_WORK_GROUP_SIZE, a job shape this GPU does not take at
  ggml-opencl.cpp:1401)".
  - The build machine's folders and the OpenCL call's argument list are dropped.
  - The limit is 300 characters (it was 200).
- **A crash with the helper loaded no longer costs the model the GPU.** The helper is left out on the GPU from then
  on, and the model keeps the GPU without it (no helper at all there; set to the CPU, the model still takes its helper).
  - If the app closes again without the helper, the model goes to the CPU as before.
  - The marker names the helper only when it is actually loaded. One asked for but left out, or missing, cannot be
    what closed the app.
- **What the user sees:**
  - a toast "… runs on the GPU without its helper model: the app closed the last time the helper ran there with it";
  - in ⚙, a note saying so, with what Android said, and **Try the GPU again**, which tries the helper on the GPU again;
  - the speed test's line "Helper model not used: …" with the same reason.
  - Choosing the GPU again also clears it, as it does for the whole model.

Not known: which GPU job the driver refused, and why. The next crash will show the code. A model already marked
before this version stays on the CPU until **Try the GPU again**; from then on, a crash with the helper costs only
the helper.

Tests:
- JVM (`GpuExitTest`): the phone's own message gives the line above; an error line without a code is not taken as
  the cause; a code with no words stays as it is; the backend line for "without its helper".
- e2e (`gguf.spec.js`): that backend line gives the toast, the ⚙ note with what Android said, and Try the GPU again,
  which asks the phone to try again and clears the note.

Not tested on a phone: the helper left out after a real crash, and the error code really arriving with the abort.

## 352 – A home-built Anima Turbo zip can be imported

The owner asked how to build NovaAnime for the 8 Elite's NPU on their own PC. NovaAnime is a fine-tune of Anima, and
the 8 Elite build of Anima Turbo publishes its build scripts. So a NovaAnime build in that format can run on the
app's own Anima Turbo engine (decision 324). `docs/novaanime-npu-handoff.md` is the guide:
- what the PC needs (Linux, QAIRT 2.50.40 – not newer than the app's 2.51 runtime – 32 GB of memory, about 150 GB
  of disk);
- a Turbo version of NovaAnime: an "add the difference" merge, checked in ComfyUI before compiling;
- the build with the published scripts, Standard 8-bit only, reusing the decoder, tokenizers and (when NovaAnime did
  not change the prompt adapter) the prompt reader;
- packing, and the import on the phone.

The app's part:
- **"＋ Add a converted model (.zip)" recognises an Anima Turbo build:** `part0.bin` and `text.bin` with `part1–3.bin`,
  `dec.bin`, the Qwen word table (8-bit or fp16), the T5 table and both tokenizers.
  - A zip short of one is refused, naming what is missing.
  - It becomes the user's own model of family `animaturbo`: the same engine, sizes (512 and 768 classes), steps
    (8/6/4), Euler or Euler a, and CFG 1 as the listed Anima Turbo models.
  - As with every own model, it has no chip badge.
- **The engine already took the fp16 Qwen table;** the app's file check now does too.
- **Two scripts of our own** in `scripts/novaanime/`:
  - `merge_turbo.py`: the merge, checking that all three files are Anima drawing models (685 tensors), normalising
    the `net.` and `model.diffusion_model.` prefixes, and saying whether the prompt adapter changed;
  - `pack_for_phone.py`: checks the files, the table sizes and the size and tensor names inside the pieces, then
    writes an uncompressed zip64.

  The build scripts themselves are sebekblessing's and are not copied here.

Tests:
- unit (`ondevice.test.js`): a complete build, the fp16 table, an incomplete one with what is missing, `part0.bin`
  alone, and the app model made from it (family, steps, CFG, sizes, "Your own Anima Turbo model, from a zip (NPU)").
- Both scripts were run here on test files: the merge's arithmetic and output names, and the packer on a complete
  folder and on one missing a piece.

Not tested: the conversion itself (Qualcomm's SDK is not here), how the merged NovaAnime looks, and a real import
of such a zip on a phone.

### 351 and 352 review

A read-only review found no fault in the import route or the scripts' arithmetic. Fixed:
- **Two notes after Try the GPU again.** After a helper crash and then a whole-model crash, Try the GPU again on the
  CPU note left the helper's note behind, although the phone had forgotten both. Each button now clears both marks.
  The helper's mark is also forgotten once the model runs on the GPU without the suffix. Choosing the GPU again saved
  the cleared helper mark only at some later save; it is saved at once now.
- **A helper the engine did not take is not blamed.** The marker named the helper when its file was there, before the
  engine had checked it fits the model. After the load, a marker for a helper the engine refused names no helper.
- **The "In memory" line** shows only the GPU's name, not the helper's long note after it.
- **Last words:**
  - only an OpenCL error line is joined to the abort (any "error -N" line was);
  - a code of more than six digits is ignored instead of throwing;
  - a path that is not absolute (`llama.cpp/ggml/…/ggml-opencl.cpp`) also comes down to its file name. Before, it
    became `llama.cppggml-opencl.cpp`.
- **352:**
  - a build missing only `text.bin` is named as an incomplete Anima Turbo model;
  - `pack_for_phone.py` packs the fp16 Qwen table when the 8-bit one is the wrong size, as the engine would use it;
  - the guide runs the scripts with the export venv's Python and a full path. `-I` skips user-installed packages, so
    a plain `python3 -I` could miss torch.

Known and left:
- **Later crashes are not marked.** The GPU marker is removed at a load's first token and not written again while
  the model stays loaded. A crash in a later speed-test run (the 3 or 4 guesses, which reuse the load) leaves no mark.
  The owner's crash was marked, so it came during a load or its first reply.
- **The packer's name check is weak.** It searches for tensor names of four letters (`lora`, `cemb`, `keep`) in about
  a gigabyte, where they can occur by chance, so it only warns.

## 353 – An on-device model's reply shows its speed

Owner: "during chat for local models it doesn't show the token per second and other stuff after replies."

The line under a reply ("1.2K in · 312 out · 24 tok/s · 0.8 s to first") is made from the usage a server sends with
its reply. An on-device model has no server, so nothing was ever recorded and the line stayed empty. Yet its engine
says all of it when it finishes:
- llama.cpp: tokens read and written, writing and reading speed, the wait for the first token, guesses made and
  taken, where it ran;
- LiteRT-LM: fewer of these.

Now those figures are kept with the reply (`withLocalFigures`, `src/localfigures.js`) and shown the same way:

> 1.2K in · 225 out · 22.5 tok/s · read 176 tok/s · 0.4 s to first · 47 of 90 guesses · GPU

- **Writing speed** is the engine's own, without the wait before the first word. With tool rounds, the rounds' tokens
  and writing times add up. It has one decimal, as the speed test says it.
- **"read"** is how fast it read the chat.
- **"guesses"** shows only with a head, a helper or n-gram guesses.
- **CPU or GPU** is where it actually ran.
- **What is not known is not said:** LiteRT-LM gives no guesses.
- **Kept with the chat,** so the line stays after a restart, as a server's does.

Not changed: the context chip, which still fills only from a server's usage.

Tests:
- unit (`localfigures.test.js`): llama.cpp's figures, LiteRT-LM's fewer ones, two tool rounds adding up, and nothing
  shown for what is not known.
- e2e (`gguf.spec.js`): a GGUF reply shows "20 in · 3 out · 10.0 tok/s · read 120 tok/s · GPU".

Not tested on a phone.

### 353 review

A review of 353 found:
- **LiteRT-LM's token count was the whole conversation's.** `Conversation.getTokenCount()` counts every turn so far,
  so "out" grew with each reply. The reply's own count is `BenchmarkInfo.getLastDecodeTokenCount()`. Its prompt count,
  `getLastPrefillTokenCount()`, was already sent and is now passed on as "in".
- **An auto-continued part was not counted.** A reply cut at its length and continued showed only its first part.
  `continueReply` now adds its part's figures too.
- **A server's round after an on-device one** (the cloud fallback, a resumed reply) kept the on-device figures, which
  hid the server's speed and still said "GPU". A server's usage now drops them.
- **A wait under 0.05 s** printed "0.0 s to first". It is left out.

Left as they are:
- "read" is the last round's reading speed, not an average over tool rounds.
- A reply stopped by its chant gets its figures after it was saved, so they may be saved only with the chat's next change.

Tests:
- unit: LiteRT-LM's prompt count passed on (`localnative.test.js`); prompt counts summed and a tiny wait left out
  (`localfigures.test.js`).
- e2e (`gguf.spec.js`): a GGUF reply cut at its length and continued shows "40 in · 6 out". It fails without the fix.

Not tested on a phone.

## 354 – A local-dream picture says where its time went

Owner, with a NovaAnime v3 picture: "I unticked the low ram and use my ram expander to add a bit of ram. It can
generate now without crashing but still takes awhile." Its caption said "Made 1024 × 1024 on the NPU in 78 s · 10
steps", with nothing on where the 78 s went. Anima Turbo's own engine reports its parts (decision 346), but local-dream's
engine (SDXL, the listed Anima models, SD 1.5, the DiT models) reports only its whole time.

The app now times it from outside (`StepTimes.split`, called from `LocalDreamPlugin.generateOnce`):
- **starting the engine:** from asking for the picture to the engine answering. This is 0 when it was already running.
- **getting ready:** from the request to the first step's start, which covers reading the prompt and, with Low RAM,
  loading parts.
- **drawing:** the steps. The first step heard is counted at the pace of the others, since the engine reports a step
  only once it is done.
- **decoding:** from the last step to the picture arriving, which covers the decoder and the picture's way to the app.

The caption then reads, for example, "… in 78 s (starting the engine 9.2 s · getting ready 3.1 s · drawing 60.5 s ·
decoding 4.2 s) · 10 steps …". This shows whether the time goes to the steps (fewer steps help) or to starting and
loading (the next picture, with the engine still running, is faster).

Assumed, not seen: local-dream counts its steps from 1, as the Image tab's "Step 1 of 10" shows. With fewer than two
steps heard, nothing is said.

Tests:
- JVM (`StepTimesTest`): ten steps heard, steps heard from the third on, and too little heard.
- unit (`ondevicesettings.test.js`): the caption's new parts, and what is left over shown as "saving and the rest".

Not tested on a phone.

### 354 review

A read-only review found:
- **A picture started from another could show "drawing" longer than the whole time.** The steps before the first one
  heard were assumed to have run. A picture started from another runs only its last steps, and if the engine numbers
  them from where it starts, steps that never ran were added. Those steps are now capped at the time before the first
  one heard.
- **The leftover was labelled "starting the engine and saving"** for a second picture, though the engine was already
  running. With local-dream's parts it is now "saving and the rest".

Left as they are:
- After the OpenCL retry (SD 1.5 on an old GPU), the failed try shows only in the leftover.
- A 0-based step counter would move one step from "drawing" to "getting ready".

Tests:
- JVM: a picture started from another.
- unit: the leftover's label with the engine already running.

## 355 – NovaAnime's steps: 12 to 6, counted as the engine draws them

Owner, with NovaAnime v3 pictures: "can't change steps. It says steps total is 12 while generating." The Steps menu for
the listed Anima models offered only the usual 12–50, so nothing under the 10 each zip was made for. The bar said
"Step 1 of 12" for 10 steps. The new caption said "starting the engine 47.2 s · drawing 94.5 s · decoding 3.3 s ·
saving and the rest 26.0 s", with 26 s unexplained.

**Why 12:** local-dream's pipeline (`Pipeline::generate` in v3.0.0-alpha.8, the bundled engine, for every model but
the DiT ones) numbers its events 1…T, with T = steps + 2 (+1 with a start picture):
- one after the prompt is read, and one after a start picture is encoded;
- then one on entering each step, the first repeating the last number;
- then T−1 after the last step, and T after the decoder.

Decision 354's split read those as steps: it put the prompt into "drawing" and called the engine's last checks
"decoding".

**Changes:**
- **Steps:** the nine listed Anima Turbo builds take 12, 10, 8 or 6 steps: "Finer (12 steps)", "Best (10 steps, as it
  was made)", "Faster (8 steps)", "Fastest (6 steps)". CircleStone advises 8–12 for Turbo; 6 is offered as the
  fastest and may look worse. A saved count it does not take becomes 10. `stepName` now names counts from the model's
  own: as made is "Best", more is "Finer", fewer is "Faster", and the fewest is "Fastest". Anima Turbo's names are
  unchanged.
- **The bar:** `StepTimes.Track` follows the events. "Getting ready…" shows until the first step, then "Step 1 of
  10" … "Step 10 of 10". This applies to SD 1.5, SDXL and the listed Anima, but not to UltraFix, whose own label
  counts tiles, nor to the DiT models, which count differently.
- **The caption's parts**, from the same events:
  - getting ready: the prompt, and a start picture encoded;
  - loading: the drawing model, with Low RAM;
  - drawing: the steps, with the looks at the picture asked for;
  - decoding: the decoder;
  - finishing the picture: from the decoder to the PNG, in the app;
  - saving it in the chat's files: the copy kept in the open chat's workspace (decision 308), which was the likeliest
    part of the 26 s.
  - Whatever is left over is "the rest".

The DiT models keep 354's split.

Seen in the source, not on the phone: the looks at the picture. The engine draws one on entering a step, so the first
is of pure noise, and each costs a run of the decoder (about 3 s at 1024). "Show the picture while it is made" off
saves that time.

Tests:
- JVM (`StepTimesTest`): 10 steps shown as 10, with the parts; a start picture at 0.6, which runs 6 steps; events of
  another shape giving no times.
- unit: the step names and choices, and the caption's new parts.
- e2e (`ondevice.spec.js`): a listed Anima offers 12 to 6 and sends 8. Anima Turbo's test now checks the other model's
  own choices.

Not tested on a phone.

### 355 review

A read-only review checked `Track` against every path of the bundled engine: text to picture, a start picture with its
start-step limits, painting, the non-square SDXL and Anima pictures (a start picture at 1.0), 1 step, looks on and off.
It found no wrong count. It found:
- **The bar was full while the last step was still being drawn.** An event says a step has begun, not that it is done.
  Such events now carry `entering`, and the bar stands at the steps done, creeping towards the one being drawn.
- **"loading" included the first look at the picture.** The engine decodes the noise before it says the first step
  has begun. With a look there, nothing was loaded (Low RAM has no looks), so that time now counts as drawing.
- **"Reading the prompt…"** also covered encoding a start picture and loading with Low RAM. It now says "Getting
  ready…", as the bar's block does.
- **Pasted or history settings** with 20 steps were kept for a listed Anima model and quietly became 10. They now take
  the nearest count it has (20 → 12), with a note (`nearestSteps`).

Left as is: an Anima model you imported keeps the usual 12–50. It may not be a Turbo build, which needs fewer steps.

Tests:
- JVM: a look at the first step counted as drawing.
- unit: `nearestSteps`.
- e2e: the bar stands at 0 while the first step is drawn.

## 356 – Anima Turbo takes 10 and 12 steps too

Owner, after the first home-built NovaAnime (decision 352, built on their PC from the handoff): "so it works but max
steps and size is different." It made 768 × 768 in 23 s (prompt 1.3 s, loading 5.0 s, drawing 14.8 s at 8 steps),
against 78–171 s for local-dream's NovaAnime at 1024. Its Steps menu stopped at 8, while local-dream's went to 12.

- **Steps:** the app's Anima Turbo engine takes 1–50 steps on ComfyUI's simple schedule at shift 3
  (`pipeline.cpp sigmas`). Only the menu held it to 8, 6 and 4. CircleStone advises 8–12 for Turbo, so Anima Turbo v1.1
  and every home-built Turbo zip now offer 12, 10, 8, 6 and 4 (`TURBO_STEPS`): "Finest (12 steps)", "Finer (10 steps)",
  "Standard (8 steps, as it was made)", "Faster (6 steps)" and "Fastest (4 steps)". More steps take proportionally longer:
  about 18.5 s of drawing at 10 and 22 s at 12, from the 14.8 s measured at 8.
- **Names:** the count a model was made for is now "Standard". "Best" read wrong once finer counts sat above it. The
  listed Anima models read "Finer (12 steps)" and "Standard (10 steps, as it was made)".
- **Sizes, not changed:** the build has six graphs, `s512x512`, `s384x672`, `s672x384`, `s768x768`, `s576x1024` and
  `s1024x576`, so 768 is its largest square and 1024 only the long side of 576 × 1024. A 1024 × 1024 picture needs:
  - a rebuild on the PC with `s1024x1024` added to `SHAPES`, about 1 more hour;
  - a decoder with that graph: the published `dec.bin` has the six only, and the build guide's `export_dec.py` makes one;
  - the app to offer the sizes a build's `part0.bin` holds, instead of a fixed 768 and 512.
  
  Not done yet.

Tests: unit tests for the names and choices, both kinds of Anima, and a count it does not take becoming 8. e2e: Anima
Turbo's menu lists the five.

Not tested on a phone.

### 356 review

A read-only review confirmed the engine takes 10 and 12: `sigmas()` stays in range, nothing is sized for 8 steps, and
Java clamps to 1–50. It found:
- **A chat's "fast" picture would be 12 steps, the slowest.** Not so: a chat's picture (`makeImage({ chat: true })`)
  drops its quality's count for any model with its own defaults, which includes both kinds of Anima, and takes the
  Image tab's choice. Checked in the code, unchanged.
- **The handoff still said "8, 6 or 4".** Fixed.
- **1024 × 1024 would also need `pack_for_phone.py`'s size check widened.** The list of sizes lives in the published
  build's `build_shapes.sh` (`SHAPES`), the decoder's export in its `export_dec.py`. Noted for when it is done.

## 357 – An Anima Turbo build of one's own offers the sizes it holds: 1024 × 1024 too

Owner, after the first home-built NovaAnime (decision 356): "so it works but max steps and size is different", then
"can you create a handoff about that rebuild?" The steps were decision 356. The size needs a rebuild on the PC, which
the app has to be ready for.

**The handoff:** `docs/novaanime-1024-rebuild-handoff.md`, for the Claude session on the owner's PC that made the first
build. It covers:
- what the first build left: the six sizes' converted programs, so only `1024x1024` is converted;
- moving the old pieces aside, since `build_shapes.sh` skips a piece already built;
- `SHAPES` with the seventh size, `JOBS=1`, and what to do if a packing job is killed, without raising WSL's memory
  past 20 GB;
- the decoder with the same sizes (`export_dec.py STAGE=shapes`, `build_small_ms.sh dec`) and its weights' source;
- packing, the phone, and what to report.

The tall and wide 1024 sizes (896 × 1152, 1152 × 896) are optional there.

**The app:**
- **Sizes read at import.** A context binary keeps its graph names as text. So when a zip unpacks to an Anima Turbo
  build, `TurboSizes` scans its four pieces and `dec.bin` for names `s<W>x<H>`:
  - each name must stand alone, with each side a multiple of 16 from 256 to 2048;
  - a size counts only when all five files name it, because the engine loads that graph from each;
  - a name split across two reads is still found.
  
  On the published files it finds the six in 0.1 s. The names sit in the first 8 MB of `part0.bin`.
- **The import keeps them.** `ownKind(files, sizes)` keeps `sizes`, and the Size menu offers each square it holds
  ("Largest (1024)" with `1024x1024`).
  - With nothing read (an older import, or junk) it is the six, as before.
- **A shape and side are the nearest size the build holds:** the same shape first, then the nearest long side, the
  smaller on a tie.
  - The 1024 class asks for 1024 × 1024, 896 × 1152 and 1152 × 896. A build without the tall and wide ones makes
    576 × 1024 and 1024 × 576 there.
  - A size of one's own snaps the same way. Before, the 768 class started at a long side of 900 for every shape. Now a
    square snaps to 768 from a long side of 641 (800 goes to 768 rather than 512), and a portrait or landscape snaps to
    the 1024-long one from 849.
  - The listed Anima Turbo is unchanged (sides 768 and 512).
- **`pack_for_phone.py`** finds the sizes the same way. It prints the ones the app will offer and those beyond the
  published six, and warns for a size missing from a piece or the decoder, naming the file.

Tests:
- JVM (`TurboSizesTest`): names among binary data, split across every read length, at the end of the file, parts of
  longer words and odd sizes refused, and only sizes every file names.
- unit: a seven-size and a nine-size build's sides, shapes and own sizes; nothing read or junk → the six; a build with
  no square; the published model's sides unchanged.
- e2e: a seven-size zip imported, Size lists 1024/768/512, a picture made at 1024 × 1024 and a portrait at 576 × 1024,
  and the sizes kept over a reload.
- The packer was run on test folders (seven sizes; a decoder without 1024; a name across the 16 MB read).

Not tested: the rebuild itself, a real seven-size zip on the phone, and the 1024 graph's speed and memory there.

### 357 review

A read-only review found the scanner and the stored-model fallback sound, and the handoff's commands matching the
published scripts. Fixed:
- **Ties went to the slower size.** A custom 640 × 640 made 768 × 768. Ties now go to the smaller size.
- **A square side with no class of its own** (a build holding 640 × 640) was offered but made the 512 class. It now
  makes that square, and 9:16 and 16:9 at that long side.
- **Using a past picture's settings** took the 1024 side for a 576 × 1024 portrait that the 768 side also makes. It
  now takes the smallest side that makes it.
- **The import's size check could not be cancelled and said nothing.** It reads about 2.5 GB after the unzip. The
  status now reads "Reading which picture sizes it holds…", and Cancel stops it (checked every 4 MB).
- **`pack_for_phone.py` could take a name that runs into a word** when it lay exactly at its 64-byte overlap between
  reads. Matches in the overlap's first 32 bytes, already decided in the read before, are now skipped. Sizes of the
  same area print in a fixed order.
- **The handoff:**
  - It relied on `~/nova/env.sh`, which only the owner's PC has. The plain settings are now there as a fallback.
  - It now says that every new shell (after `wsl --shutdown`) needs step 0 again.
  - `export_dec.py` first runs test-set checks when `testset/prompts.json` exists. The handoff says to move that file
    aside.
  - `curl -f`, so a 404 is not saved as the weights.

Tests: JVM, Cancel stopping the scan. The unit and e2e tests are unchanged in what they check; ties went to the expected
side already.

## 358 – A handoff for JANIMA, in folders of its own

Owner: "Janima a fine tuned of anima. Would that work on phone if I convert it?", then "create a handoff for janima
convert". They keep the six sizes: "I think right now I am satisfied with this small resolution."

JANIMA (civitai.com/models/2642932) is a fine-tune of the 2B Anima under CircleStone's licence, made for about 24–30
steps at CFG 5. So it takes NovaAnime's path: the Turbo merge, a ComfyUI check, the published build, and a zip for the
app's import (decision 352). `docs/janima-npu-handoff.md` is for the PC session that built NovaAnime, and says only
what differs:
- **Its own `MODELS` and `WORK` folders.** `build_shapes.sh` skips sizes already converted in `WORK`, so a second model
  built in NovaAnime's `WORK` would silently be NovaAnime again. The merge must carry the name the scripts read
  (`anima-turbo-v1.1.safetensors`), so it gets its own `MODELS` too. The handoff says how to spot the mistake:
  "already converted" in a new `WORK`, or JANIMA drawing like NovaAnime.
- Not `~/nova/build_all.sh` as it is: it has NovaAnime's paths and done-markers.
- Getting the file from Civitai through Windows, finding the Anima it was trained from, and refusing the different
  29B "OOO_ANIMA".
- The ComfyUI check against JANIMA at its own settings, with what to change for each kind of fault.
- Its own prompt reader when the adapter changed: never NovaAnime's.
- Six sizes, Standard only; 1024 later through `docs/novaanime-1024-rebuild-handoff.md` in JANIMA's folders.

No app change: an Anima Turbo zip of any Anima imports as NovaAnime's did.

Not checked: JANIMA's file, its base, the merge's look, the build and the phone.

### 358 review

A read-only review confirmed the isolation: every path the build scripts touch is under `MODELS` or `WORK`, and the
three files linked into `MODELS` are all these steps read. Fixed:
- **The 1024 pointer** now lists every NovaAnime path to change in the 1024 handoff: the prompt reader's folder, the
  old-pieces folder, `env.sh` resetting the folders, and the zip's name.
- **A merge again after the build started** would have been built over with the old one ("already converted"). The
  handoff now says to start JANIMA's `WORK` afresh.
- **The prompt reader** is an explicit either/or by what the merge said. The packer cannot tell a wrong one.
- "already converted" means a wrong `WORK` only on the first run, and `tee` hides the exit status.
- JANIMA itself is linked into ComfyUI for the comparison, and `--base` follows the base step 1 found.

## 359 – Anima Turbo follows a guide picture

Owner: "the anima models don't have image to image? I realized when the agent tries to use the same image it said it
can't", then, offered a guide picture first or a true start picture later: "do guide pic first".

The app's Anima Turbo engine (Anima Turbo v1.1, and home-built zips such as NovaAnime) has no picture encoder, so it
cannot start from a picture (decision 324). Its drawing pieces carry kohya's Anima-LLLite any-test-like-v2 adapter:
- every published build has it, and the NovaAnime handoff builds it in;
- the extra inputs are `cemb`, the guide embedding, and `st`, its strength;
- the engine fed both as zeros.

The same published build has the guide reader, `ms/guide.bin`: 2.8 MB, the six sizes, grey picture → `cemb`. So a
picture can guide the layout and pose of a new one. Colours and details come from the prompt.

**The engine** (`pipeline.cpp`):
- A request may carry `guide` (a file of width × height grey floats 0..1), `guideBin`, `guideStrength` and `guideEnd`.
- The guide reader's graph for the size is loaded, run once and let go. Its picture input is taken channels-first or
  channels-last, whichever the file has; its output must be (1, L, 32).
- `st` is the strength while the noise level is at or above ComfyUI's `percent_to_sigma(guideEnd)` on shift 3, and 0
  after. The build's notes advise end_percent 0.5, which is sigma 0.75: 5 of 8 steps, 6 of 12.

**Java:**
- `GuideInput` turns the picture into Rec. 601 grey floats and keeps the strength to 0.1–2.
- `generateTurbo` decodes the picture (already cut to the size), writes the floats to the cache and finds the guide
  reader by name in the models folder. It deletes the file after.

**The app:**
- **Anima Turbo's picture is a guide:** "🖼 Follow a picture's layout".
  - The box has its own "How closely to follow it" (0.2–1.5, default 1, kept with the draft) in place of "How much to
    change".
  - No painting: a mask is refused with why, from the Image tab and from a chat.
  - It works at the six published sizes; another size is refused with why.
- **The guide reader is downloaded the first time** (2.8 MB, pinned, checked by its sha256), once for every Anima Turbo
  model. If it has gone from the phone, it is fetched again the time after.
- **The picture's line** reads "following the guide picture's layout (1)".
- **A chat's make_image** with `start_from` on Anima Turbo follows the picture. Its result says so, and the tool's
  description tells the model that this keeps layout and pose, with no change amount and no mask.

Tests:
- engine host tests: the input layouts and clamping, end_percent 0.5 being sigma 0.75, and the steps guided at 8;
- JVM: the grey floats, the strength range, and the request;
- unit: the guide reader's source, size and hash, the six sizes, and the strength;
- e2e: a guided picture at 576 × 1024, the reader fetched once, strength 1.3 passed on, no "how much to change" and
  no painting.

Not tested: the guide on the phone's NPU, meaning whether the reader's graph loads and how strongly the picture
guides.

### 359 review

A read-only review found the engine, Java and app paths sound. It checked:
- the grey 0..1 input matches the exporter, which scales it itself;
- the guide graph is released on every path;
- the request reaches the engine whole;
- the chat path is guided and its mask refused.

Fixed:
- **The Image tab's Stop did not stop the guide reader's first download.** The picture was then made anyway. Stop
  now cancels that download.
- **After a restored backup or a cleared models folder, the guide reader was still counted as downloaded.** The first
  guided picture then failed. The check of what is on the phone now covers it.
- **Paint from another model stayed drawn, with its "Clear the paint", once an Anima Turbo model was picked.** Both are
  hidden for a guide. The paint was already left out of the picture.

Kept: at 8 steps the 5th noise level is exactly 0.75, ComfyUI's end_percent 0.5, and it counts as guided. ComfyUI's
control ranges include their ends.

## 360 – Memory on or off for a whole persona

**Asked:** switch learning and memory off and on for one persona, in every chat with it, not only one chat.

**What there was:** two switches. Settings › Memory switched memory off for the whole app. "Use & learn memory in this
chat" switched it off for one chat (incognito 🕶).

**The new switch:** `persona.noMemory`, kept with the persona and in backups. While it is on:
- the persona learns nothing: no facts after replies, no notes of what happened, no "remember…" batch;
- it is sent none of its memories, no past-chat notes and no earlier words from other chats;
- the agent's `memory` tool is not offered, and a call made anyway reads and saves nothing;
- what it already remembers is kept, not deleted, and is back when the switch is on again.

**Where it is:** the persona editor, "🧠 Learn & use memory". (At first also a second switch in the chat sheet; see
the follow-up below.)

**How it is checked:** `memoryOn(conv, persona)` in `core.js` now also reads the persona. With no persona given it
uses the chat's persona, or none in a group. Every place that sends or learns passes the persona that speaks:
- in a group, each member learns and recalls by its own switch;
- an @mentioned guest likewise.

Also:
- the header's 🕶 shows when the chat's persona has memory off, not only an incognito chat;
- the chat's 🧠 list says whose switch is off;
- Settings › Memory's list, filtered to that persona, says its memories are kept but not used.

**Also changed:** an incognito chat now also hides the `memory` tool (and moves the learning mark, see the review). Before, the agent could still list and add
memories there, which "nothing is learned or used" did not match.

**Kept as it was:** "# something" typed in a chat still saves a shared memory. It is the user's own, explicit note.

Tests:
- unit: the tool is not offered with memory off, and a call reads and saves nothing;
- e2e:
  - switched off in the chat sheet: no learning and no memories sent, in that chat and a new one;
  - it stays off after a reload;
  - switched on again in the editor: it learns and remembers again;
  - with tools on, the `memory` tool goes and the others stay.

### 360 review

A read-only review checked every place memories are sent or written. Sending was covered everywhere: normal replies,
groups, guests, continue, impersonate, btw, proactive messages and phone models all build the prompt in one place,
which checks the speaker. Smart memory, cross-chat words and helper tools are gated per speaker.

Fixed:
- **What was said while memory was off was learned once it was on again.** Assistant chats learn in batches from a
  mark. That mark did not move while memory was off, so the next batch read the private messages too. The incognito
  switch already had this hole. A reply with memory off now moves the mark past itself.
  - Cost: messages waiting for a batch when memory is switched off (at most 2 at "every 3") are not learned.
- **The same for notes of what happened.** A stretch where no speaker's memory is on is now passed over, not noted
  later.
- **Notes followed the chat's persona, not each speaker.** With the host off, an @mentioned guest whose memory is on
  got no notes. Notes now check each speaker.
- **The `memory` tool followed the chat's persona, not the speaker.** In a group it was offered to a member whose memory
  is off; the call was refused, so nothing leaked. It is now offered by the speaker's own switch.
- **The switch travelled in chat exports.** A shared chat could arrive with a character's memory silently off.
  Re-importing your own chat after switching it made a duplicate character. The switch is now left out of the export
  and of the "same character" check.
- **In a group whose first member is off,** the chat's 🧠 list said "off" and pointed to a switch that groups do not
  show. The list and the context meter now use the first member whose memory is on.

Tests:
- e2e: back in the first chat after switching on, the batch holds only the new message;
- e2e: notes after a stretch with memory off hold only what came after;
- unit: the export leaves the switch out, and the same character is still found.

### 360 follow-up: one switch per place

The owner asked for the chat sheet's persona switch to go: the persona's memory is set in its persona settings. They
also asked whether the chat's own "Use & learn memory in this chat" conflicts with it.

It does not; memory works only when all three are on: Settings › Memory (the app), the persona, and the chat. It did
look like a conflict, though. With the persona off, the chat's box still showed ticked, a choice that changed nothing.

Now:
- **The chat sheet has only the chat's switch.**
- **While the chat's persona has memory off, that switch shows unticked and greyed,** with "Memory is off for <name> in
  its persona settings…" under it.
- **The chat's own choice is kept.** It is back as it was when the persona's memory is on again.
- A group shows no note: each member has its own switch.

The e2e tests switch it in the persona editor and check the greyed box, the note, and the chat's choice coming back.

## 361 – The Image Studio: making pictures on a page of its own

**Asked:** move image generation away from the image model list, which had grown cramped. Add an "Image Studio"
under Settings › App, on a new page, and make it look good.

**What it was:** On-device models › Image held everything in one long sheet: the prompt and every choice for making a
picture, the results, then the lists of models, upscalers and your own models.

**Now:**
- **🎨 Image Studio** is a sheet of its own, almost the full height of the screen. It opens from:
  - Settings › App › Image Studio;
  - a card at the top of On-device models › Image;
  - `/imagine`;
  - the toasts that say a model is ready.
- **Its parts are cards:**
  - ✍️ Prompt, with 📋 Paste and 🕘 History as chips in its heading;
  - 🧩 Model & size: the model across the width, then Quality, Shape and Size in a grid, and 📡 Another phone when
    paired;
  - 🎚 Fine-tune: CFG, sampler, seed;
  - 🖼 From a picture.
- **Generate** sits in a bar that stays at the bottom while the page scrolls, with the picture count and Stop.
- **Results** come under it as before.
- **Studio settings** are folded away: how often the picture shows, how long the engine stays loaded, tag
  suggestions, chat models' use.
- **With no image model,** the studio shows an empty page that says so, with "Get an image model".
- **📴 Models** in the studio's header goes to On-device models › Image. The two sheets swap rather than stack, as the
  models sheet sits under the studio's.
- **The Image tab** keeps only the models: the studio card (which names the models ready), image models, upscalers,
  lending the engine to another phone, and your own models.
- **A model's own switches** (Low RAM, one DiT half) stay on its row in the list. They belong to the model, not to one
  picture.

**How:** the generation markup moved whole, with every id kept. The code that draws it (`render()` in `models-ui.js`)
now runs while either sheet is open. Settings › App's menu items open pages only when they have a `data-page`.

Tests:
- e2e: the studio from Settings › App; its empty state; to the models and back; the model list without the prompt;
  the folded settings; the sticky Generate; a picture made.
- The Image tab tests now make pictures in the studio, and switch the model's own settings in the list.
- Checked by screenshots at a phone's width.

## 362 – Newer samplers for Anima Turbo (ER-SDE, Res multistep, DPM++ 2M), and the picker's title

**Asked:** "We limit the samplers? janima model recommended to use er_sde or other modern samplers." The screenshot
also showed the Sampler picker titled "Follow the prompt (CFG) 1".

**Where they go.** Only the Anima Turbo engine (our own engine, decision 324 onwards, which also runs a converted
JANIMA) gets new samplers: it now offers DPM++ 2M, Euler, Euler a, ER-SDE and Res multistep. The plain Anima
engine is local-dream's own, which only knows Euler and Euler a, so it keeps those two. SD 1.5/SDXL models keep
their list; the two new names are not offered there, and a saved "er_sde" falls back to DPM++ 2M for them
(`samplerFor`). The Java side passes a Turbo sampler through only if it is in `TURBO_SAMPLERS`, otherwise Euler.

**How they work.** Anima is a flow model: x = (1−σ)·x0 + σ·ε, and the model's velocity v gives
denoised = x − σ·v. Each sampler is written from its paper, in the same σ terms:
- DPM++ 2M (Lu et al., arXiv 2211.01095): second order from the previous denoised, in log-SNR steps; the last step
  (σ = 0) lands on the denoised.
- Res multistep (the RES exponential integrator of Zhang et al., arXiv 2308.02157): the RES second-order
  multistep with φ functions, no added noise.
- ER-SDE-Solver-3 (Cui et al., arXiv 2309.06169): third order with the λ·(e^(λ^0.3)+10) noise scaler and 200-point
  integrals, and fresh noise each step. σ = 1 has no log-SNR, so its first level starts a hair below (0.99996666 on
  the shift-3 schedule); the starting noise is still drawn at σ = 1.
ComfyUI's sampling code is GPL: it was read for its conventions (that offset, the default scaler) and nothing was
copied. To check the C++ independently, a small Python version of the three samplers (kept out of the repository)
gave reference numbers on a fixed toy model; the host test (`scripts/test-anima-host.sh`) now checks each sampler
against those to 2e-5, after 7 and after all 8 steps, and that ER-SDE with noise stays finite.

**The picker's title.** A select inside its own label (`<label>Sampler <select>`) took the label of the field
before it, so the Sampler sheet said "Follow the prompt (CFG) 1". `labelBefore` now uses the field's own label
first (without its value and greyed note). And since the custom picker lists hidden options too (greyed), the
sampler options are rebuilt for each model instead of hidden.

**Not tested on the phone:** how ER-SDE and Res multistep look on JANIMA, and their speed (ER-SDE does the same one
model call per step, so it should cost the same as Euler a).

## 363 – Anima Turbo takes 16, 20 and 24 steps too

Owner: "why the converted models their steps are limited 8 and not more than that?", then "yes add more."

The converted models (NovaAnime, JANIMA) are Turbo merges: Anima Turbo is mixed in, which is made for 8 steps at
CFG 1. The engine takes 1–50 steps (decision 356); only the menu stopped at 12, CircleStone's advice for Turbo. A merge
of a model made for many more (JANIMA's 24–30) may still gain from more, especially with ER-SDE (decision 362), so
every Anima Turbo model now also offers 16, 20 and 24 (`TURBO_STEPS`): "Finest (24 steps)", "Finer (20 steps)",
"Finer (16 steps)", then 12 to 4 as before. A pasted or asked count snaps to the nearest of these (`nearestSteps`), so
30 is 24 now; a stored count it does not take still becomes 8. A hot phone still lowers them to 12 (and a very hot one
to 8), with its note. Drawing time grows with the steps: about 1.9 s each at 768 × 768, so 30 s at 16 and 45 s at 24.

The JANIMA handoff's list of the app's steps is updated.

Tests: unit tests for the names, choices and snapping; the e2e Turbo test lists the eight.

Not tested on the phone: whether more steps look better on a Turbo merge, or overcook it.

## 364 – Copy a picture to the clipboard from the viewer

Owner, with a screenshot of the picture viewer (Download, Save as…, Share): "Add a copy image to clipboard here in the
image previews."

The viewer now has **📋 Copy picture** for PNG, JPEG, GIF and WebP pictures: a generated one in the Image Studio, one
in a chat, and one among a chat's files. A toast says "Copied the picture", or why it could not.

- **On the phone** (`ClipPlugin.copyImage`): Android's clipboard holds a picture as a content link, not the bytes. The
  picture is written to the cache's `share/` folder, the one the file provider already hands out for Share, as
  `clip-<its name>` (the name kept to letters, digits, `.`, `-` and `_`, else `picture.png`), and its link goes on the
  clipboard. Android lets the app that pastes it read it. Each copy deletes the copy before it.
- **Pasting it back into Chronicle:** the clipboard reader refused all of the app's own links (so another app cannot
  make it read its private files). It now also takes its own `share/clip-` copies, and nothing else of its own.
- **In a browser:** `navigator.clipboard.write` with a PNG, the one picture type browsers take; another type is
  turned into a PNG first.
- The temporary-file cleaner (decision 321) may delete share files older than an hour, a copy among them; pasting
  after that gets nothing.

Tests: e2e for the button (a workspace picture and a Studio picture; its message when the phone refuses), JVM for the
file name.

Not tested on the phone: pasting into other apps (Gboard, messengers) and back into Chronicle.

## 365 – CFG for Anima Turbo

Owner: "allow me to adjust cfg too for turbo models."

The Anima Turbo engine ran the drawing model once a step, with the prompt: CFG 1, and "leave out" unused. Now the
CFG slider works for every Anima Turbo model (1 to 12, still 1 by default):
- **The engine** (`pipeline.cpp`): above 1, each step also runs the drawing model with what to leave out, and mixes
  the two velocities as ComfyUI's CFG does: v = uncond + cfg·(v − uncond) (`cfgMix`). Both contexts come from one load
  of the text model, and each is kept for the next picture while it stays the same (`ctx_`, `ctxNeg_`). An empty
  "leave out" reads as "worst quality, low quality" (`DEFAULT_NEGATIVE`): the model needs a second prompt to steer away
  from, and the empty one has no words for the prompt reader. A guide picture (decision 359) is followed in both runs.
  A cancel is checked between the two.
- **Time:** two model runs a step, so the drawing takes about twice as long (about 3.7 s a step at 768 × 768). The
  note under the slider says so, and that Turbo builds are made for 1 (try 1.5 to 3; higher can look burnt).
- **Java** (`LocalDreamPlugin.withCfg`) keeps it to 1–12 and passes "leave out" (up to 4,000 characters) only above 1.
- **The app** keeps the CFG per model like the other choices; pasted settings and history set it too. A chat's
  picture with an Anima Turbo model takes the CFG set for it in the Image Studio.

Tests: host test for the mix and the 1–12 range (the rest runs on the NPU only); JVM for the request; e2e for the
slider, its note, the request (CFG 2.5 with "leave out") and the CFG kept per model.

Not tested on the phone: how a Turbo merge looks above CFG 1, the time, and the memory of the second text pass.

## 366 – Saved prompts in the Image Studio

Owner: "add prompt templates too. Like I like a prompt with settings that I made. I can save it."

**⭐ Saved**, beside Paste and History under the prompt, opens the saved prompts:
- **＋ Save the prompt and settings now** asks for a name (the prompt's start by default) and keeps the prompt, what to
  leave out, the model, the size as width × height, steps, CFG, sampler and, when one is typed, the seed (empty: a new
  one each time). A small picture of what the Studio shows then (if anything) is its thumbnail.
- **The same name** (in any case) asks before replacing it; the replaced one moves to the top, keeping its id.
- **Tapping one** puts it all back through the same path as Paste and History (`applyParams`): the model if it is on
  this phone (else the settings go to the model picked, and a toast says so), the nearest steps it takes, the size as
  the shape and side that make it.
- **🗑** deletes one after asking; pictures made with it stay. A search box shows from 8 saved.
- Kept with the app's settings (`ondevice.templates`, so in its backups), newest first, at most 100, each field
  checked when read (`cleanTemplate`; a thumbnail only as a JPEG data URL). Never sent anywhere.

The Studio's prompt heading had Paste and History beside it; with Saved they wrapped at phone width, so the three now
sit in a row under it. `cleanParams` moved from the history's module to `src/imageparams.js` so saved prompts share it
(and their pure parts, `src/imagetemplates.js`, are unit-tested).

Tests: unit tests for checking, replacing, the limit and the summary line; e2e for save, put back (another model and
prompt picked first), make, replace by name with a thumbnail, kept after a restart, and delete.

Not tested on the phone.

## 367 – LoRA slots for Anima Turbo, phase 1: the PC prototype

Owner: "next how do we deal with loras?", then "for now let's push our current one to public repo. Then option B."

Option B: LoRAs that the phone switches on and off, without making pictures that use none slower. The NPU file of each
drawing piece holds a fixed graph, so a LoRA cannot be merged into its weights on the phone. Instead each piece gets a
second graph that shares the first one's weights:
- `s<size>` – the plain graph, as today; pictures without a LoRA keep using it.
- `l<size>` – the same plus a **slot** on each layer a LoRA trains: the 10 of each block that kohya's
  `networks.lora_anima` trains (self-attention q, k, v, out; cross-attention q, k, v, out; MLP layer1, layer2) and the 6
  modulation layers diffusion-pipe also trains. A slot is two inputs per layer and piece, `a_<t>` (blocks × in × 32) and
  `b_<t>` (blocks × 32 × out); the layer's output gets `+ (x · a[j]) · b[j]`, added through forward hooks so the weights
  keep their names.

**The phone's conversion** (next phase): `a = downᵀ` padded with zeros to rank 32, `b = (up · strength · alpha / r)ᵀ`,
and for the three layers that write into the residual (attention outs and layer2) also divided by 256, the build's
residual scale. Both formats seen so far map onto it: kohya (`lora_unet_blocks_N_<layer>.lora_down/up/alpha`) and
diffusion-pipe / PEFT (`diffusion_model.blocks.N.<path>.lora_A/B`). Empty slots give exactly the plain graph's output.
Slot inputs are about 5 MB per block in fp16, so about 35 MB per piece.

**This phase (scripts only, our own code):**
- `scripts/novaanime/export_lora_slots.py` exports each piece twice, plain and with slots, using the published build's
  module at run time on the PC (imported, never copied). With `--check` it first runs a random rank-8 LoRA through the
  slot model and through a copy with the LoRA merged in, in fp32, and stops unless empty slots match the plain model
  exactly, the slotted and merged outputs agree within 1e-4, and the LoRA moved the output. The ONNX exporter names
  weights differently in the two graphs, so the slot graph's weights are renamed by content to the plain graph's names
  (`align_names`) – the context builder can share only weights with the same name.
- `scripts/novaanime/build_lora_slots.sh` converts both graphs to 8-bit DLCs as the build does and builds each piece
  twice: both graphs in one weight-shared file, and the plain graph alone, to show what the second graph costs.
- `docs/lora-slots-handoff.md`: what to run on the PC (768 × 768, Standard) and what to report.

Tested here on a 2-block model made from the published module's classes: empty slots vs plain 0, slots vs merged
8.8e-07, the LoRA moved the output by 0.42; all 23 weights named as the plain graph's (19 renamed); ONNX Runtime gives
the same output for both graphs with empty slots. The build script was run with stand-in QAIRT tools (flow, skips and
graph names only).

Not tested: the real model's export, the QAIRT conversion of the slot graph, whether the two graphs really share their
weights in the context file, and the slot graph's speed on the phone. Those decide whether phase 2 (the engine running
`l<size>`, a LoRA converter in C++, the Studio's LoRA picker) is built.

## 368 – The GGUF engine's host test makes its build folder

The public repo's first Tests run (2c0922f) failed in the llama-engine job: `scripts/test-llama-host.sh` wrote its log
to `.cache/llama-host.log` before anything had made `.cache`, which a fresh checkout does not have. Here the folder
was always there, and this branch's pushes do not run the Tests workflow (main and PRs only), so it never showed. The
script now makes the folder first. Checked with a build folder that did not exist: failed the same way before, built and
passed all checks with SmolLM2 after.

## 369 – LoRA slots for Anima Turbo, phase 2: the phone

The PC ran phase 1 on NovaAnime at 768 × 768. The checks passed: empty slots vs plain 0, slots vs merged ≤ 1.2e-6, and
the LoRA moved the output by 0.13–0.64. The two graphs share their weights in each piece: 195/191/191/194 shared. A
piece with both graphs is about 52 MB (10 %) larger than the plain one (≈ 560/544/544/546 MB vs 510/494/494/497 MB).
The extra is the slot graph's own program, its spill-fill and its io. So the phone side is built.

**The engine** (`anima/lora.cpp`, `pipeline.cpp`, `qnn.cpp`):
- **Graph choice:**
  - `loraSizes()` lists the sizes whose part0 has an `l<W>x<H>` graph beside the plain one.
  - A picture with LoRAs runs the `l` graph of its size, and one without runs the `s` graph.
  - Switching between them at the same size reopens only the four drawing pieces; the decoder stays.
  - A size or a LoRA request the model cannot take is refused up front (`canMake`), with its own words. It is no
    longer taken for a lack of memory, which had let the text model go for the rest of the engine's life. "Makes no
    W×H pictures" had the same problem.
- **Fixed inputs:** the slot inputs are filled once and packed into the graph's input buffers (`Graph::setFixed`). Each
  step then pushes only the inputs that change. They are filled again only when the LoRAs, their strengths, the size,
  or a file's size or time change. Every reopening of the pieces clears that key.
- **Filling the slots** (`fillSlots`):
  - Each piece's `a_<t>`/`b_<t>` pair is filled from its blocks. The residual scale comes from `lora_slots.json`
    beside the pieces, 256 if absent.
  - The note under the picture says how many layers were used, how many have no slot in this build, how many were
    reduced, and how many tensors (the prompt adapter's, the text model's) were skipped.
  - A slots event goes to the app after each target. This shows the engine is alive during a long fill, so the
    six-minute silence watchdog does not stop it.
  - Stop is heard between blocks.
- **The reader** (`lora.cpp`):
  - `.safetensors` is mapped, not copied. F32, F16, BF16 and F64 are read. Header, offsets and element counts are
    checked, and a count that overflows is a damaged header.
  - Names: kohya's (`lora_unet_blocks_N_<layer>`) and diffusion-pipe/PEFT's (`diffusion_model.blocks.N.<path>`, with
    the usual prefixes stripped), as lora_down/up, lora_A/B and alpha.
  - 2-D and (…, 1, 1) shapes are taken. A layer of another shape is refused as "a LoRA for another model?".
  - DoRA, LoHa/LoKr and files with nothing for the drawing layers are refused, each with its own reason.
- **Several LoRAs:** their ranks are put side by side. Above the slot's rank of 32, the sum is reduced to its best
  rank-32 form: a QR of each side, then a one-sided Jacobi SVD of the small middle, in double precision. The blocks are
  reduced on up to four threads.
- **The engine protocol:** `loras` (at most 8, strength −4..4) goes in, and `lora` (the note) comes out with the
  picture.

**The app:**
- **The library** (`LoraInfo.java`, `LocalDreamPlugin`):
  - LoRA files are kept in `anima-loras` in the models folder: `listLoras`, `importLora`, `deleteLora`.
  - At import the header is read from the picked stream first. A file that is not a LoRA for Anima is refused before
    the rest is copied: another model's, a DoRA or LoHa, another width (sa_q ≠ 2048 wide) or more than 28 blocks.
  - The header is capped at 16 MB. Running out of memory is caught.
  - Two names made plain alike are kept apart (`_2`, `_3`, …). The same file picked again replaces itself.
  - A `.part` file left by a closed app is removed at the next listing.
  - Each request is checked again: plain names only, files in the folder, at most 4, strength −2..2, 0 left out.
  - Import reads `loraSizes` with the model's sizes (`TurboSizes.scan`).
- **The Studio:** a 🧩 LoRAs section for Anima Turbo builds, and a library sheet to add, use and delete LoRAs.
  - Up to 4 LoRAs, each with a strength from −1 to 2.
  - At a size without slots, or with a build without them, this is said, and a picture is not made with the LoRAs
    quietly left out. The same applies to a picture made on another phone: the files are on this one.
  - The line under a picture names the LoRAs and the engine's note.
- **Saved prompts and picture settings** keep the LoRAs. An Anima Turbo picture made with none keeps an empty list, so
  "Use these settings" takes the picks off. Settings from before LoRAs (no list) leave the picks as they are.
- **The packer** (`pack_for_phone.py`) says which sizes take LoRAs, and packs `lora_slots.json` with slotted pieces.
- `docs/lora-slots-phone-test.md`: the test model to build on the PC from `both/`, the six pictures to make, and what
  to report.

**Review:** a review found:
- the fill could run for minutes with no sign or Stop;
- the size refusal was taken for a lack of memory;
- an element count could overflow;
- "made with none" could not be told from "from before";
- LoRAs were left out silently on another phone;
- the import had several details: names made plain alike, the whole file copied before its header was read, a header
  length able to run the app out of memory, and `.part` files left behind.

All of these are fixed as described above.

**Tests:**
- **Host** (`anima_test`): names in both formats; reading in each type; damaged and overflowing headers; slots as
  up·down·strength·alpha/r, padded, with writers divided by s; two LoRAs side by side; refusals; the reduction's error
  equal to the discarded singular values; blocks reduced on threads equal to each alone; Stop.
- **JVM** (`LoraTest`): names; counts in both formats; refusals; the header read from a stream with the rest left;
  name collisions; what reaches the engine; sizes with slots.
- **Unit:** picks, strengths, and why a model or size cannot take LoRAs.
- **e2e:** add, use at 0.8, the size refusal, taken off, put back from a saved prompt, and taken off again by a prompt
  saved without them.

**Not tested:** on the phone. Not known: whether the `l` graph runs there, its speed against the plain graph, the
memory with both graphs, the fill time with real LoRAs (above all with ranks over 32), and whether the pictures look
right.

## 370 – LoRA trigger words

The first LoRA run on the phone worked: NovaAnime with a kohya-trained character LoRA, 280 layers, 768 × 768 in 23 s
on the NPU. The user asked whether the LoRA could give the words that trigger it.

**Where the words are:** the trigger words shown on a LoRA's download page are not always in the file. But kohya's
sd-scripts write their training metadata into it:
- `ss_dataset_dirs`: the training folders, with the number of images in each;
- `ss_tag_frequency`: how often each caption tag was used, by folder, in the order first seen;
- sometimes `modelspec.trigger_phrase`.

In the user's file, each of the four folders' first tag is in every one of its images, and those four are exactly the
four trigger words the download page lists. Other tags are in every image too (pink hair, white dress), so being in
all images is not enough; being first is what tells the trigger apart, since it leads every caption.

**The rule** (`LoraInfo.words`):
- the trigger phrase's words come first;
- then, for each folder, its first tag when every image in it has that tag. Without folder counts, the folder's
  largest count stands in for "every image";
- older folders named `<repeats>_<words>` give those words instead.
- The tags used most over all folders, except the triggers, are kept as "trained with" tags: at most 12.
- The order matters, and org.json's JSONObject keeps none off the phone (and promises none on it), so the tag counts
  are read with an order-keeping scan (`orderedCounts`, through JSONTokener).
- A file with no such metadata (diffusion-pipe writes none) gives no words.
- Words are checked as shown: one line, no control or direction characters, at most 60 characters.

**In the app:**
- Each LoRA in use in the Studio shows its trigger words as chips, with the "trained with" tags folded under them.
  Tapping a chip adds that word at the end of the prompt, once.
- The words can be typed, with ✎, as the download page lists them. Typed words take the file's place, emptying them
  brings the file's back, and they are kept per file in the settings.
- The library and the import status name the trigger words, or say that the file names none.

**Tests:**
- JVM: the rule on kohya-shaped metadata, the trigger phrase, old-style folders, no folder counts, the 12-tag cap, no
  or broken metadata, and cleaning.
- The rule was also run on the user's own file. It found the four trigger words its download page lists. The file
  itself is not in the repo.
- Unit: cleaning, typed words over the file's, adding to a prompt once.
- e2e: the words named at import and in the library, chips added to the prompt once, a tag, typed words, and emptying
  them.

## 371 – LoRA slots filled about 4× faster

**What the phone showed.** NovaAnime at 768 × 768, CFG 3, ER-SDE, 8 steps:

| LoRAs | Loading | Drawing |
| --- | --- | --- |
| a rank-64 LoRA on all 448 layers (diffusion-pipe) | 9.8 s | 34.4 s |
| the same plus a rank-8 kohya LoRA | 23.2 s | 34.0 s |
| none | 2.6 s (back to the plain graph) | 29.0 s |

- The slot graph draws about 18 % slower, however many LoRAs it holds.
- The loading was almost all the fitting of ranks above 32 into the slots. It happens whenever the LoRAs or their
  strengths change.
- The pictures came out clean, and the character LoRA's details held through the fitting.
- The user asked for generation to be faster, so the fitting was the part to cut.

**The rank fitting** (`reduceRank`):
- It no longer makes both sides orthonormal at full length with Gram–Schmidt twice. Each side is summed into its small
  Gram matrix instead (upᵀ·up and down·downᵀ, r × r).
- A pivoted Cholesky of each gives the triangle a QR would. The r × r middle is split by the same one-sided Jacobi SVD,
  now keeping its column norms up to date.
- The R strongest parts are rebuilt as up·Tu and Td·down.
- Every pass over the long sides runs along their rows in memory order. The old rebuild wrote up's columns with a
  stride, which made the wide MLP layer slow.
- Directions a side does not really have (a pivot below 1e-12 of its largest) are dropped. This happens for dead or
  repeated directions, as trained LoRAs and stacked ones have.
- Per layer on this machine, at rank 72: 2048 × 2048 went from 35 to 16 ms, and the 8192-wide MLP layers from 150 and
  81 to 37 and 39 ms.
- The error against the full product is the same as before to 12 digits: random sides, decaying ones, dead columns, a
  repeated direction. The host test still checks that the error equals the discarded singular values.

**Sharing the work:**
- A piece's slot pairs are filled together (`LoraSet::fill`). All their layers, biggest first, are shared among up to 8
  cores. Before, one target's 7 blocks were spread over 4 threads at a time.
- Tensor reads switch on a type read once, instead of comparing type names for each number.

**Measured here** (4 cores), the user's pair as shapes, all 4 pieces: one rank-64 LoRA went from 6.4 to 1.8 s, and with
the rank-8 one from 6.9 to 1.9 s. The phone took 23 s for what took 6.9 s here, and it has 8 cores for this. So the
expected fill is a few seconds; this is not measured on the phone.

**Not changed:**
- The 18 % the slot graph costs while drawing: that is the build's.
- The ~2.6 s to switch between the plain and the slot graph. Keeping both graphs open at once would remove it, but each
  holds its own spill-fill memory (about 110–130 MB a piece), which is too much to add untested.

**Tests:** the host tests pass, with a new one: a piece's slot pairs filled together give the same as each alone.

## 372 – Faster Anima Turbo pictures: caches, less copying, CFG on the first steps

**Why:** the user asked for faster generation and for Fable's ideas. Fable's review of the engine named five changes the
app can make without a new build from the PC. Three others need the phone's numbers first (below).

**1. Where the drawing time goes** (`RunStats`):
- Every call into the NPU (`graphExecute`) is timed. The rest of a piece's run is this engine's own work: packing
  inputs and unpacking outputs.
- The engine's log says, for each picture: the steps, the piece runs, the NPU's time and the packing time.
- The `done` event carries `msNpu`. The line under the picture says `drawing 34.4 s, NPU 26.1 s`.
- This shows whether the 18 % the slot graph costs is the NPU or the extra inputs. That decides whether a cheaper slot
  layout in the PC build is worth it.

**2. Less copying between the four pieces:**
- `Graph::run` takes inputs and outputs as float lists or as `Bytes`: already in a port's encoding (fp16, or 8/16-bit
  with scale and offset).
- `Bytes` with the same encoding as the port are handed to the NPU as they are. Others go through floats, as before.
- The hidden state now goes part0 → part1 → part2 → part3 in the NPU's own encoding. Before, it was unpacked to floats
  after each piece and packed again for the next: 3 × 2 conversions of a large tensor per pass.
- The prompt contexts (with and without the prompt) and the prompt's pooled embedding are packed once per picture, not
  once per piece run. Part0's other outputs (the step's embeddings) go to the other pieces in the same way as the
  hidden state.
- Only part3's output (the velocity) is unpacked, since the sampler needs floats.

**3. A disk cache of prompts** (`<app cache>/anima-cache/prompts`):
- The text model's output for a prompt (256 × 1024 floats, 1 MB) is kept. The same prompt again skips the text model
  (about 0.6 s, or more when it has to be loaded).
- The file holds the stamp of the files it came from (text.bin, the word tables, the tokenizers: size and time) and the
  whole prompt text. It is used only if both match and every value is a finite number.
- The 32 most recently used are kept.

**4. A disk cache of LoRA slots** (`…/anima-cache/slots`):
- After the slots are filled, all four pieces' slot inputs are written to one file in the background, while the
  picture is drawn. The next picture waits for it before anything changes those buffers.
- The key: the size, the four pieces' and `lora_slots.json`'s stamps, and each LoRA file with its stamp.
- With **one LoRA**, the strength is not in the key. A new strength scales the stored `b_` sides by new ÷ old, which
  is exact for a single LoRA. It works on fp16 and fp32 slots; any other encoding is filled again.
- With two or more, their strengths are in the key: fitting them into the slots depends on the ratios.
- Coming back to a LoRA set (or one LoRA at the same or a lower strength) used before skips the fill: 9.8 s and 23.2 s on the phone.
- Only kept when there is room: the file's size plus 512 MB free. The 3 most recently used are kept (about 60 MB a
  piece, so a few hundred MB). Android may clear the app's cache, and then they are filled again.
- Files are written under a temporary name and renamed when complete. Every length is checked on reading, so a file
  cut short or from another version is not used.

**5. CFG on the first steps only** (a Studio choice, off by default):
- Under CFG, for an Anima Turbo build with CFG above 1: **CFG on** all the steps (the default), the first ¾, or the
  first half.
- The steps after that are drawn once, without what to leave out, so they take half as long. At 8 steps and CFG 3:
  6 guided steps are 14 piece passes instead of 16 (about an eighth less drawing), 4 are 12 (a quarter less). An earlier
  version of this entry said a quarter and three-eighths; that was wrong (see 373).
- The early steps set the layout and the colours, which is where CFG matters most. The later ones mostly add detail.
- The engine takes `cfgSteps` (0 = all, clamped to the step count). The line under the picture says
  `CFG 3 on the first 6`. The choice is kept for each model, in saved prompts, and in the picture history.

**Review (Fable), fixed:**
- **Strength:** a cached LoRA is only scaled *down*. Scaling fp16 values up would carry the rounding of a weaker fill,
  so a stronger strength is filled again and kept instead. Strength 0 is never rescaled (it is the fill's error, as
  before), and a file that says 0 is refused.
- **Where CFG stops,** the multistep samplers (DPM++ 2M, Res multistep, ER-SDE) take one first-order step. Their
  history would otherwise read the jump from a guided to an unguided estimate as a change over time.
- **A slots file** must hold each of a piece's slot inputs exactly once and nothing else. Files are synced to the disk
  before they are renamed into place.
- **Stamps** use the file's time to the nanosecond and its inode, so a retrained LoRA of the same size is told apart.
  Every key carries a cache version, so an app update that changes the text model's use or the fill does not match
  old files.
- **Cleanup:** temporary files an engine left when stopped mid-write are removed at its start.
- **Timing:** the NPU time no longer counts the previews' decoder.

**Not done yet:**
- **Keeping both graphs open** (no 2.6 s switch), and one spill-fill memory shared by the pieces. QNN can share it
  across contexts, but how much the phone gains and what memory it costs need measuring there first.
- **Shared buffers (rpcmem)** for the pieces' inputs and outputs, so the NPU reads them without a copy. Worth it only if
  the timings from 1 show the packing is a real part of the drawing.
- **A cheaper slot layout** in the PC build, if the timings show the slot graph's 18 % is in the NPU.

**Tests:**
- **Host:** the cache files read back what was written. They are refused for another stamp, another prompt, another
  size, a file cut short, a NaN, or a strength of 0. Only the newest are kept.
- **JVM:** `cfgSteps` is sent only with CFG above 1, and only for fewer than all the steps.
- **Unit:** the steps from a part, and the NPU time in the timing line.
- **e2e:** the choice is shown only for an Anima Turbo model with CFG above 1, reaches the engine as 6 and then 4 of 8,
  is said under the picture, and is kept for the model.
- **Not tested on the phone:** all of it. That covers the timings, the speed of the caches, the pass-through between
  the pieces, the rescaled strength, and how pictures look with CFG on part of the steps.

## 373 – The phone's numbers for 372, and LoRAs in any order

**The phone's test** (768², ER-SDE, 8 steps, the same two LoRAs: one rank-32-or-less, one reduced to rank 32):

| picture | prompt | loading | drawing | NPU |
| --- | --- | --- | --- | --- |
| 1: both LoRAs, CFG 1 | 0.9 s | 5.0 s | 17.1 s | 16.8 s |
| 2: the same again | – | – | 17.1 s | 16.8 s |
| 3: one LoRA taken off | – | 0.4 s | 17.0 s | 16.8 s |
| 4: both again (other order), CFG 3 on the first 6 | 0.9 s | 5.9 s | 29.3 s | 29.0 s |
| 5: the same, CFG 3 on all 8 | – | – | 33.8 s | 33.5 s |

**What they show:**
- **This engine's own work is about 2 % of the drawing** (0.3 s of 17). Nearly all of it is the NPU's. So:
  - the pass-through between the pieces (372) could not save much;
  - the slot graph's extra cost is inside the NPU's calls. That time also covers handing the NPU the slot inputs on
    every run (see 374), so it is not only the build's.
- **The slot fill is now seconds:** 5.0 s for picture 1 (with the switch from the plain graph), 0.4 s for one LoRA of
  rank 32 or less. Before 371 it was 23.2 s for a pair.
- **CFG on the first 6 of 8:** 4.5 s less drawing (13 %), as 14 passes instead of 16 predicts. The pictures (4 and 5,
  seed 123) look nearly the same. The first half would save about a quarter.
- **The slot cache was not used for picture 4.** The two LoRAs were picked in the other order, and the key followed the
  order, so they were filled again (5.9 s).

**The fix:** the LoRAs are put in one order (by file, then strength) before the key is made and the slots are filled.
The same set picked in any order now matches the slots in memory and the cache. A sum of LoRAs does not depend on the
order, so the slots are the same either way.

**Not tested on the phone:** a cache hit itself (the same LoRA set after another set, or after the engine restarts),
and the rescale of a single LoRA to a lower strength.

## 374 – A handoff for a cheaper LoRA slot layout

**Why:** the user asked for the PC's part of the next step. The slot graph draws about 18 % slower than the plain
graph: about 2.6 s a picture at CFG 1, about 80 ms for each of the 32 piece runs. A rank-32 slot adds only about 3 % to
a layer's arithmetic, so the cost is elsewhere. It is either the 448 small operations the slots add, or handing the
NPU tens of MB of slot inputs on every run.

**The handoff** (`docs/lora-slots-speed-handoff.md`):
- **Two variants** of the 768 × 768 slot build, packed as test models:
  - `nomods`: no slots on the 6 modulation layers (280 pairs instead of 448). Kohya's LoRAs do not train those layers.
  - `r16`: every slot is rank 16.
- **An optional per-operation profile** of today's piece on the phone, with the QAIRT SDK's runner over adb.
- **A phone test:** with and without a LoRA, on each layout.
- The app needs no update for either variant: the engine reads each slot's rank and layers from the graph's inputs.

**The build script:** `build_lora_slots.sh` takes `VARIANT` and `SLOT_ARGS`, which are passed to the export (for
example `--no-mods` or `--rank 16`). A variant is built into folders of its own (`<size>-<variant>`), so today's build
is not touched. Its plain graph is the same as today's, so the plain graph alone is not built again. `SLOT_ARGS` without
a `VARIANT` is refused, so two layouts never share a folder.

**Correction to 373:** the NPU time includes the transfer of the slot inputs on each run. So keeping them in memory the
NPU shares (registered once) is still worth trying on the phone side. It needs no new build.

**Tests:** `bash -n` on the script. The variants themselves can only be built on the PC.


## 375 – Pictures on the phone in the README, with a picture made there

**Why:** the user asked to publish the work since the last public update, with the README covering image generation
and one of their pictures as an example.

**The README** gains:
- **Models on the phone:** GGUF and LiteRT-LM chat models.
- **Pictures on the phone:** local-dream's engines, Anima Turbo on the 8 Elite's NPU, LoRAs added on the phone, and
  the Image Studio's prompts and history.
- **A picture made on the phone:** the user's picture with a character LoRA, at 768 × 768, with the times from the line
  under it. The note says Anima's weights are under a non-commercial licence.

**The PNG** (`docs/screenshots/anima-turbo-lora.png`) keeps the settings the app wrote into it, so the Image Studio can
read them back. Those are the prompt, what to leave out, the steps, sampler, CFG, seed, size and model name. They were
read before publishing: no personal details, nothing beyond the picture's own tags.

**`docs/FEATURES.md`** had one line for on-device models. It now has a part for the Image Studio, local-dream's
engines and Anima Turbo with its LoRAs, caches and timings.

## 376 – What the slot graph's time is, and the next layout

**The PC's profile** (step 3 of the speed handoff) of piece 1, both graphs, run by `qnn-net-run` on the phone:
- **Time:** +21 % per run, which matches the app's +18 %.
- **NPU cycles:** +13 %, that is +285 M cycles.
- **What the extra cycles are:**
  - **The slot adds: +109 M.** 112 adds of a slot's output onto a full activation, memory-bound.
  - **The slot on `mlp.layer1`: about 90–100 M.** The plain graph fuses that layer's product with the activation after
    it. The slot's add splits them, so the product costs 12–14 M per block, and the fused operations grow too.
  - **The slot products themselves: about 50 M.**
  - **The modulation slots: about 1 M.**
- **Moving the 45 MB of slot inputs costs nothing measurable.** The input operation is about 0, and RPC time is within
  2 ms of the accelerator's own time. This corrects 374's correction: shared memory would not help, and is not done.
- **Not explained:** the time grows 8 points more than the cycles. That is probably the 560 extra operations' own
  overhead.

**So:**
- `r16` is dropped: it halves only the smallest part.
- The next layout is **`nol1`**: no slot on `mlp.layer1`. It removes the broken fusion, that layer's add and its
  product, about a third of the extra or more.
- **The cost:** a LoRA's change to that layer is lost. There is no way to keep it without the split, because the
  change must be added before the activation.
- So it is measured before it is judged. `export_lora_slots.py --lora <file>` merges a real LoRA into each piece in
  fp32, on all its layers and on only those with slots, and prints how much of the LoRA's change on the piece's output
  is kept. It is measured on the owner's LoRAs.

**The export:**
- `--skip <targets>` leaves those targets without a slot. They are written to `lora_slots.json` as `skip`.
- `--lora <file>` (repeatable) takes kohya and diffusion-pipe names.
- The phone needs no change: it reads the slots from the graph, and the line under a picture already counts a LoRA's
  layers "with no slot in this build".

**Tests:** on a toy model (CPU torch here), the merge adds up·down·alpha/r on exactly the layers asked. It handles
kohya and PEFT names, a missing layer, and bf16 files. The real measurement runs on the PC.


## 377 – Round 2: leaving out the `mlp.layer1` slot is fast, but loses much of a LoRA

**The PC's report:** on JANIMA, at the owner's request. Piece 1's three layouts against the plain graph, from
`qnn-net-run` on the phone:

| layout | time per run | NPU cycles |
| --- | --- | --- |
| full slots | +31 % | +11.0 % |
| `nomods` | +29 % | +9.7 % |
| `nol1` (no slot on `mlp.layer1`) | **+10 %** | **+1.5 %** |

- `nol1` fuses `layer1`'s product with its activation again, which removes about 70 % of the slots' extra time. What is
  left is mostly the slot adds, plus time the cycle counters do not show.
- `nomods` has 210 fewer operations but saves only 2 % in time. So the gap between time and cycles is **not** mainly the
  number of operations.
- **The cost of `nol1`, measured on the owner's three kohya LoRAs** (`--lora`, in fp32): without the `layer1` slot,
  each piece keeps only **21–71 %** of a LoRA's change, mostly 30–70 %. That layer carries a large share of what these
  LoRAs learned. With nothing skipped, every line said 100.0 %, which checks the measurement.

**So:**
- `layer1` is both the most expensive slot and among the most important. There is no layout that keeps its change and
  its fusion: the change must be added before the activation, and that add is what splits them.
- **The full layout stays the default.** `nol1` (`janima-lora-nol1.zip`) goes to the phone for a side-by-side
  picture, but a LoRA kept at a third to two-thirds is expected to show clearly weaker.
- **If the owner still wants the speed for some LoRAs:** one piece can hold three graphs that share their weights
  (plain, full slots, `nol1`), at about 16 MB more per piece. The app would then offer "faster LoRAs (weaker)" as a
  choice. Only once the phone test shows the difference is worth it.
- `r16` and `nomods` are not pursued.

**The owner's choice (after 377):** stronger LoRAs over the speed. The full layout stays. `nol1` is not offered, and
neither is a three-graph file; the slot layout work ends here. The `nomods` and `nol1` builds on the PC can be
deleted.

## 378 – NovaAnime with LoRAs at every size, ready to share

**Why:**
- The owner wants to share their own NovaAnime build for the 8 Elite with LoRAs (the full layout, 377).
- LoRAs worked only at 768 × 768, the one size built with slots.

**Who allows sharing** (read from the sources, 2026-12-06):
- **Anima** (CircleStone Labs Non-Commercial License v1.2): a modified version may be shared for non-commercial use,
  if it comes with:
  - the licence;
  - its attribution notice;
  - a statement of what was modified;
  - no suggestion that it is official.

  Individuals may even sell what they made, but only the weights.
- **Nova Anime AM** (Crody, Civitai 2604424): derivatives and another licence are allowed, and credit is not required.
  Selling is not among its permissions, so it is shared free. Its written rules are about pictures: no commercial use
  of unedited ones.
- **JANIMA** (janxd, Civitai 2642932): derivatives are **not** allowed. Its builds stay private.
- **sebekblessing's build** (the prompt reader and word tables used here): published under the CircleStone licence.
  Its NOTICE names the other parts' licences: Qwen3 and the tokenizers Apache 2.0, the decoder MIT.
- **Not checked:** Qualcomm's terms for compiled context binaries. Others, sebekblessing among them, publish the same
  kind of files.

**The build** (`scripts/novaanime/build_lora_sizes.sh`):
- every size of the 1024 rebuild gets both graphs, `s<size>` and `l<size>`, exported and checked by
  `export_lora_slots.py`;
- the DLCs `build_lora_slots.sh` made are reused;
- each piece is then packed once, with all 14 graphs sharing their weights, one piece at a time. The published
  build's note gives about 45 GB for 15 graphs, so the handoff checks memory and swap first.
- The phone needs no change: it reads which sizes take LoRAs from the graph names.

**Sharing** (`scripts/novaanime/share/`):
- **`NOTICE.txt`:**
  - CircleStone's attribution notice;
  - what was modified (the merge with Turbo, 8-bit, compiled for the 8 Elite, LoRA slots);
  - that it is not official and is shared free;
  - Anima's NVIDIA Open Model License note;
  - the LLLite adapter, sebekblessing's files and their Apache-licensed parts;
  - the decoder's MIT licence in full.
- **`README.md`:** the model card, with the licence tags, the phones and app it runs on, the sizes, the settings, the
  licence terms and the credits.
- **The handoff** (`docs/novaanime-share-handoff.md`):
  - build, pack, then a phone test;
  - only after that, and the owner's go: a folder with the zip, `LICENSE.md` (fetched from CircleStone), `NOTICE`, the
    Apache licence, the model card and `SHA256SUMS`;
  - an upload to a private Hugging Face repository, which the owner makes public;
  - the owner signs in themselves; the PC session never sees the token.

**Tests:** `bash -n` on the script. The build, the phone test and the upload happen on the PC and the phone.

## 379 – Files a page script makes can be kept

**The report** (from building a skill that exports chord data): a file a page script made could not be saved to the
workspace.
- `eval` that clicked an `<a download>` for a `Blob` gave no file and no note, with or without `gesture`. A person's
  click on the same kind of link was caught.
- `download` refused the `blob:` address the script returned ("not a web page").
- `eval`'s result was cut at 20000 characters, and so was the `.out/` copy of the result, while the note pointed at it
  as the full output.

**Why:** the page script did catch the click, but only the actions that end in a page snapshot reported caught
downloads. `eval` returns its value without one, so the file stayed in the page, unsaid. The `.out/` copy is of the
result text, which `eval` had already cut.

**What changed** (`src/browsercontrol.js`, `src/pagescript.js`):
- **`eval` reports downloads.** After the script, the files the page script caught are saved to
  `/workspace/downloads/` and named in the result, as after a click (`pageDownloads`, shared with the snapshot path).
  A download the phone's browser reports while the script ran (a script that set `location` to a file) is fetched too.
- **`download` takes a page-made file.** A `blob:` address of the open page is read inside the page and saved under
  `name`; a `data:` address is decoded here. Without a `name`, the name comes from the type (`download.json`). A
  `blob:` address of another origin is refused: it only works in the page that made it.
- **A `blob:` download the browser itself reports** (the page navigated to one) is read the same way instead of
  being passed back as "get it with download".
- **`eval` `save_to`:** the whole return value goes into a workspace file: a string as it is, anything else as JSON
  with two-space indents. It is read from the page in parts of a million characters (up to 50 million) and checked
  for length. The result says where and shows the first 600 characters, so an agent does not pay for the data twice.
  Paths outside `/workspace`, with `.` or `..`, or into `.out/` or `.git/` are refused before the script runs.
- **The cut note is honest:** without `save_to`, a cut result now says the rest is not kept anywhere, and to run the
  script again with `save_to`.
- **A guard:** a script usually revokes its `blob:` address right after the click. While the page script is still
  reading those bytes, the revoke waits (15 s); any other revoke works at once.

**Tests:**
- `tests/unit/browserpagefiles.test.js` (a fake page):
  - downloads from `eval`, including a failed one and one the browser reported;
  - `blob:` and `data:` downloads, another origin's `blob:`, a `blob:` that is gone;
  - `save_to` past 20000 and past a million characters, refused paths, the cut note.
- `tests/e2e/pagescript-blobdownload.spec.js` (real Chromium): the report's exact script (append, click, remove,
  revoke) and a click on an anchor never put in the document are caught whole. A revoke nobody waits on still works.

**Not tested on the phone:** the Android WebView's own download listener with a `blob:` address. Playwright's
Chromium is not the WebView.

**Two flaky tests fixed on the way** (they failed in this gate, and 2 of 5 times on the code before it):
- `ccsession.spec.js` (an edited message forks the session) and `ccunsent.spec.js` (Retry forks the session) read the
  "last reply" right after Send. Until the new reply is on screen, that is still the previous one, so they sometimes
  read its session or clicked Retry on it. Each now waits for its own reply's text first.

## 380 – The NovaAnime build stays 8 Elite only; others can build their own

**Asked:** whether the build runs on other Snapdragon chips. It does not: its pieces are packed for the 8 Elite's NPU
(SM8750, Hexagon V79), and the app carries only that chip's NPU runtime. The newer 8 Elite Gen 5 would need the pieces
packed again (the DLCs are the same) and its runtime in the app. The owner chose to keep the build 8 Elite only (it
took about 7 hours) and let others build their own.

**What changed:**
- **The model card** (`scripts/novaanime/share/README.md`) says plainly that only the 8 Elite runs it, the Galaxy S25's
  "8 Elite for Galaxy" included, and not the 8 Gen 3 or the 8 Elite Gen 5. It warns to check the chip before the
  5 GB download.
- **A "Build it yourself" section:** where the scripts and guides are; what it takes (QAIRT, about 80 GB of disk, about
  48 GB of memory and swap, about 7 hours); and what another chip needs: the packing step, the prompt reader and
  decoder compiled for it, and an app with its runtime. Builds for other chips are untested.
- **`build_lora_sizes.sh`:** the chip is a setting, `SOC` and `ARCH` (the 8 Elite's `69` and `v79` by default),
  instead of being written into the packing config.

**Tests:** `bash -n`, and the packing config made with the defaults is valid JSON with the 8 Elite's values.

## 381 – The GGUF engine's CI test gives the same result on every runner

**What happened:** the public repository's `llama-engine` job failed after a push that did not touch the engine: 5 checks
the first time, 2 on a rerun, none on the push before. Every failure was a warm engine (which keeps its memory of the
chat) answering differently from a cold one on the same chat.

**Why:**
- The checks compare greedy replies word for word, with the tiny SmolLM2 135M.
- The test built the engine for the runner's own CPU (`GGML_NATIVE=ON`). A warm engine reads the chat in two pieces
  and a cold one at once, so their 16-bit memories round a little differently.
- On some CPUs a near-tie tipped: "the cat's paws" warm, "the cat's body" cold. The same happened when only the start
  of a reply was compared.
- So the outcome depended on which machine the job got.
- **Reproduced here:**
  - built for AVX2 (no AVX-512), the same 5 checks fail as in the first CI run;
  - built for this machine's AVX-512, all pass.
- Not a bug in the kept memory: Qwen3.5 0.8B matches exactly in every case.

**What changed:**
- **`scripts/test-llama-host.sh`** builds for one fixed CPU target: AVX2, FMA, F16C, no AVX-512. Every x86 runner
  computes the same numbers, so what passes here passes in CI. `LLAMA_HOST_NATIVE=ON` builds for the machine instead.
- **`engine_test.cpp`:** a model under 300M parameters runs its warm/cold checks with 8-bit memory, which rounds
  these differences away. It is exact on both builds. The larger model keeps the app's 16-bit memory and stays exact.

**Tests:** the engine's checks with both models, built for the fixed target and for this machine: 68 ok, none failed.

## 382 – NovaAnime with LoRAs in the app's download list

**Shared:** the owner published the build of decision 378 on Hugging Face,
[`Amon28/novaanime-v3-turbo-8elite-lora`](https://huggingface.co/Amon28/novaanime-v3-turbo-8elite-lora):
- the zip, for importing by hand;
- `phone/`, the same files unpacked, for the app (step 7 of `docs/novaanime-hf-upload.md`);
- the model card, NOTICE and licences.

The card the owner's session published is now `scripts/novaanime/share/README.md`. It has a gallery and says it works
only in Chronicle.

**The download list:** "NovaAnime v3 · 8 Elite · LoRA" (`novaanime-v3-turbo-lora`).
- **Pinned:**
  - the eleven files of `phone/` at commit `0902517a`, each with its size and SHA-256 as Hugging Face reports them
    (`lora_slots.json` and `t5_tokenizer.json` are not in LFS: hashed here);
  - they match the `phone-SHA256SUMS` the owner's session made;
  - 4,958,714,382 bytes in all, the zip's size less its own few bytes;
  - its Qwen word table and both tokenizers are the same bytes as sebekblessing's.
- **Sizes:** the seven of the 1024 rebuild, LoRAs at each one (`sizes` and `loraSizes`, as an import reads them from
  the files), so 1024, 768 and 512 are offered.
- **Other settings:**
  - ER-SDE by default (the owner's choice in every test), 8 steps, CFG 1;
  - RAM 10 GB or more;
  - made for the 8 Elite (`chipFit` says so).
- **Its name** sets it apart from local-dream's "NovaAnime v3 · Turbo" (an 8 Gen 3 build without LoRAs).
- **The engine** finds `lora_slots.json` beside the pieces, as for an imported build.

**Memory at 1024:** the owner's test on a 12 GB phone drew 1024 × 1024 but the phone lagged; 768 ran smoothly.
- The description says so.
- A new note under the size (`turboMemNote`): on a phone under 14 GiB (16 GB phones report about 15), an Anima Turbo
  picture larger than 768 × 768 adds "on a phone with less than 16 GB this size nearly fills the memory: it works, but
  the phone may lag while it draws (768 runs smoothly)". The same holds for an imported 1024 build.

**Tests:**
- unit:
  - the pins, the files against the zip's, the shared bytes;
  - the sizes and LoRA sizes, the defaults;
  - the note: at 1024 under 16 GB only, not at 768, 576 × 1024, on a 16 GB phone, or for another family.
- The catalogue's own checks: every file pinned; the small layout file allowed.

**Not tested on the phone:** downloading it from the list. The owner's import of the same files worked (decision 378).

**In the gate:**
- **`ondevice.spec.js`** counted two models made for the 8 Elite; it is three now, and NovaAnime's chip label is
  checked too.
- **A flaky test fixed:** `ccunsent.spec.js` "editing an older message forks the session" read the last reply before
  the new one was on screen, the race of decision 379. Its `turn` now waits for its own message's echo. Three runs of
  the file pass.
- `ccswitchtools.spec.js` failed once and passed in every rerun since.

## 383 – Chronicle's pick: the build made for Chronicle comes first

**Asked:** put NovaAnime at the top of the list with a label, since it was made for Chronicle, but only on the phones
it is right for.

**What changed:**
- **The mark:** a model can be marked as made for Chronicle (`pick: true`); NovaAnime v3 · 8 Elite · LoRA is.
- **`chroniclePick(m, device)`:** true only on a phone it was compiled for (`chipFit` exact: an 8 Elite, with the app's
  NPU runtime) and with the memory it needs (`fits`: 10 GB).
- **On such a phone:**
  - it comes first in the Image list, before the models already on the phone;
  - it gets a "★ Chronicle's pick" label in the accent colour and an accent border. The label's tooltip says why:
    built for Chronicle and this chip, LoRAs at every size up to 1024 × 1024.
- **On any other phone** (another chip, or less memory) the list is as before, with no label.

**Tests:**
- unit: the pick is NovaAnime on an 8 Elite with 11.5 GB; not with 7.6 GB, not on an 8 Gen 3, not with no phone read,
  never for sebekblessing's Anima Turbo.
- e2e: the Image list on an 8 Elite with 12 GB (first, labelled), with 8 GB, and on an 8 Gen 3 with 12 GB (neither).
- The decision-335 test (Anima on a 12 GB 8 Elite phone, installed model first) now expects the pick first, then the
  installed model, then the rest. Gate: lint 0, unit 1946 passed, e2e 35/35 in ondevice.spec.js after the fix; the
  perf.spec.js:276 history poll failed once in the full run and passed alone (unrelated timing).

## 384 – README: why Chronicle exists, the Image Studio pictures, the Hugging Face build

**Asked:** update the public README: the owner's note on why they made Chronicle, the two Image Studio screenshots, and
the link to the NovaAnime build on Hugging Face. Use as few CI runs as possible.

- A "Why I made it" section after the opening lines. It is the owner's own words, with the spelling tidied.
- "Pictures made on the phone": the two screenshots (with a LoRA, 25 s; without, 30 s), shrunk to 540 px JPEGs with
  no metadata. Under them: the Hugging Face link, and that the build works only in Chronicle and only on the 8 Elite,
  is about 5 GB, and makes a 12 GB phone lag at 1024 × 1024. The Image Studio bullet links the build too.
- The licence section is unchanged: no licence has been chosen, so all rights are reserved.
- HANDOFF.md: where the on-device model and Image Studio code is, and when CI runs. The tests run on pushes to main and
  on PRs, and the APK only on main or with `[apk]`. A commit that changes only `.md` files runs nothing, but pictures
  are not `.md`, so this commit says `[skip ci]`. Pushes to the work branch run no CI at all.

**Tests:** docs only; no code changed, so no gate.

## 385 – The APK artifact is kept one day

**Asked:** GitHub warned that the account had used 90 % of its 0.5 GB of Actions storage.

- Every APK build kept its APK as an artifact for GitHub's default of 90 days. The same APK is in the "latest" release,
  so that copy was only taking up space. In the private repo that was 222 artifacts (about 1.35 GB in the newest 100
  still live); in the public repo, 15 (about 470 MB, the newest at 77 MB each).
- Storage is billed in GB-hours over the month, so each copy costs until it expires. GitHub's docs say compute is free
  in public repos but do not say the same for storage, so the public repo's artifacts may count too.
- `retention-days: 1` on the APK upload. The test report on failure was already 7 days.
- The artifacts already kept stay until they expire (February–March) unless they are deleted.

## 386 – README: a friendlier sample picture

**Asked:** replace the Remielle picture at the end of "Pictures made on the phone". It could look suggestive and put
people off.

- It is now the owner's 1024 × 576 NovaAnime picture: a smiling, winking girl on a sofa by a window. The PNG is kept as
  the app saved it, so its prompt and settings still go back into the Image Studio. The caption gives only what the
  file says: 1024 × 576, 8 steps, CFG 1. The file has no timings, so the old caption's times are gone.
- The old file is removed from the tree (it stays in git history).

## 387 – test_roleplay_reply: the assistant tries a character with a preset

**Asked:** a way for the assistant to test a roleplay preset with a character and adjust the settings. The owner's
character replies come out too long and they want the agent to find out why.

- A creator tool, `test_roleplay_reply`, loaded on demand like the other creator tools. It takes a character, a preset
  (a name, "Standard", or none for the default), the user's message, optional earlier turns, 1–3 runs, and optionally
  another model to try.
- The reply is made the way a real chat makes it, by `hooks.rpTest` in engine.js. It uses a chat object that is
  never saved: the greeting comes first as the character's first reply (as `addGreeting` does), then the message.
  `apiMessages` builds the prompt, `modelFor`/`effortFor`/`samplerOpts` pick the model, effort and samplers, and
  `cleanRpReply` does the clean-up. So the test sees what the user sees. Tools are left out, as in a roleplay without
  them. The lorebook timers it would move are dropped, and nothing goes to the request inspector.
- What comes back is aimed at the length question:
  - the samplers sent, and where max_tokens comes from (the character, the preset, Standard, or the model's default);
  - whether the reply was cut off at the max length, with the note that a lower limit only cuts replies, and that to
    make them shorter the prompts have to say so;
  - the greeting's and example replies' lengths in words (models copy them);
  - the word count of each preset prompt;
  - every line of the preset or card that speaks about length;
  - each reply with its words, paragraphs, tokens and time;
  - and, on request, the whole prompt.
- No approval: it changes nothing. It is not a write in plan mode. Changing things still goes through
  roleplay_presets / edit_persona, which ask first.
- A Claude Code model cannot be called by the test: it asks for another model to be named.

**Tests:**
- unit: lookups (preset by name, Standard, default; ambiguous and unknown names), turns passed through, the report's
  lines (cut off, several runs, a failed run, clean-up, the prompt on request, a long reply cut);
- e2e: the assistant adds Mira and tests her with a preset holding max_tokens 300 and a "two paragraphs" line. The
  request had her card, her greeting and max_tokens 300; the report names the preset's limit, the line about length,
  the 5-word greeting and the cut-off; and no chat was saved.

**Gate:** lint 0, unit 1956 passed, e2e 564 passed.

## 388 – A roleplay preset can name a Claude Code model

**Asked:** "Is there a way to make a model default for roleplay? It always picks Soji" – then, on hearing that a preset's
model list holds only API models: "So every time I start a roleplay I have to manually choose Claude Code?"

- Why it was so: decision 238 made a roleplay never follow the last Claude Code pick of other chats, and the preset's
  list read only `state.models`, which never holds Claude Code (decision 165). When Claude Code was added, it got only
  the message text, not the character's prompt. That reason has been gone since the card started going with the
  session (decision 165's field report, then 238 and 305), but a roleplay still had to pick Claude Code by hand,
  every time.
- Now the preset page's Model list has a "Claude Code (your subscription)" group: Claude Code's models, as the
  picker's cache knows them, shown while Claude Code is set up. They are stored as `claude-code:<value>`, the id
  `ccJobModels` already uses. `ccModelFor` takes the preset's Claude Code model: a one-on-one roleplay with no
  messages of its own yet shows Claude Code in its header and becomes a Claude Code chat at its first send, as a
  picked one does.
- What wins, as with a preset's normal model:
  - a model picked in the chat: a normal one is pinned for that chat (`conv.modelPin`), and the toast says the
    preset picks Claude Code elsewhere; a Claude Code one sets the chat's own `acp`;
  - a chat already going on with a normal model stays with it;
  - group chats never go to Claude Code;
  - while Claude Code is not set up, the chat uses the app's model, as before.
- The chat's preset menu and toast name the model as "Claude Code · …". The roleplay_presets tool accepts the id.
  test_roleplay_reply refuses a Claude Code preset (it cannot call Claude Code) instead of quietly testing another
  model.
- Claude Code's reasoning effort is not set by the preset: the 🧠 chip sets it for each Claude Code model, as before.

**Tests:**
- unit: `ccModelFor` with a preset – it beats the last pick; a pin, the chat's own messages, a group and Claude Code
  not set up each keep it off; the chat's own pick still wins; routing makes the chat's `acp`.
- e2e: with the default preset on `claude-code:default`, the preset page shows it in the Claude Code group. A new
  roleplay shows Claude Code and its first message goes to Claude Code with the preset's main prompt. In another new
  roleplay, picking a normal model takes it off Claude Code.

**Gate:** lint 0, unit 1957 passed, e2e 564 passed and 1 failed: perf.spec.js:192 (Claude Code starting under load). It
passed when run alone. Repeated 4 times it failed 2 of 4 both on this commit and on the one before the change
(5707efc), so the flakiness is older than this change.

## 389 – A reply swiped back to after a retry goes on in its own Claude Code session

**Asked (with a screenshot of a Claude Code roleplay):** "I regenerated the previous reply. Then I go back, then I
received that something has changed" – the reply to "I kiss her" began with "(A new Claude Code session: the chat
changed since Claude Code last saw it…)".

- What happened: Retry forked the session at the cursor before the user's message (decision 253) and wrote version 3
  in the copy. Swiping back to version 2 made the chat differ from that copy, and the new message had no cursor of
  its own, so the only way out was a new session given the chat as text.
- Now each Claude Code reply keeps the session it ended in and the chat's fingerprint up to and including itself
  (`acpEnd = { sid, sig }`, set when its turn ends, also for a turn Claude Code took by itself). It is one of the
  fields a swipe keeps per version (`ALT_FIELDS`).
- At a send where the chat changed and the message's own cursor cannot help, the reply right before the message is
  checked: when its `acpEnd.sig` is the chat as it is now, that session is copied whole (`session/fork` without a
  cursorId – claude-agent-acp 0.112's fork-session.js forks "to the latest point" then, or to a pending rewind) and
  the message goes into the copy. That session ended exactly at that version, so the story goes on with real turns.
- Only when that session ended there: each session's latest point is kept too (`conv.acp.ends[sid]`, the newest 20).
  Turns deleted after a reply are still in its session, so that session is not copied whole; the chat gets a new
  session as before.
- `forkSession` leaves `cursorId` out when there is none (it was sent as null). A failed copy falls back to the new
  session as before, with the reason in the reply.

**Tests:** e2e (ccunsent): two turns, Retry (forked), swipe back to 1/2, send – no "new session" note, the reply comes
from a fresh copy of the first session with both earlier turns, and the next message stays in that copy. Without the
change the test fails on the note. A second test deletes the last turn and sends: no copy (it would hold the deleted
turn) – it fails without the session-end check. The fake agent forks a whole session when no cursorId comes.

## 390–399 – Old rules whose reason had gone (the audit asked for in the 388 round)

**Asked:** "check our other old rules that has no longer a reason behind it", then "for 10 … I don't know. 11 yeah off.
fix the others." Kept as they were: background jobs in a Claude Code chat (titles, story memory, the tracker) still
use the normal model (10: a choice, not a stale rule – it keeps those small jobs off the Claude plan and is faster;
nothing about Claude Code's cache is involved; changed after all by decision 400), and CFG-on-first-steps stays off
(11).

- **390 – schedule_task in Claude Code chats.** It was left out because a scheduled run went to the chat's normal
  model. Since decision 287 a scheduled run of a Claude Code chat (and a quiet check) is answered by Claude Code, so
  the tool is in `CC_TOOLS`, with the Autonomy switch as for any model.
- **391 – Jobs the app starts check their own model, not the OpenCode Go key.** Auto titles, writing first, the
  persona prompt generator, "make a chat persona" and the AI edit of a character field returned early with no Go key,
  even when the chat runs on a custom endpoint, a Zen free model or the phone. `canCallModel(settings, models, id)` in
  models.js answers as a send does: a Go key, a model with a source of its own, or a `claude-code:` id.
- **392 – A Claude Code chat can write first.** It was excluded because writing first went through the normal model.
  Now it goes into the chat's own session as a carry-on (`acpRespond(conv, { say, proactive: true })`), while Claude
  Code is set up; the reply is marked as written first, so the chat waits for the user before doing it again. A PC
  agent's chat still never writes first (the PC may be off).
- **393 – 🎨 Picture this in a Claude Code chat asks Claude Code.** It looked up `msg.model` (a display name there) and
  fell back to the preset's or app's model. Now Claude Code writes the picture prompt, with the chat's Claude Code
  model.
- **394 – Inspect prompt in the Claude Code context sheet.** It was hidden as "Claude Code builds its own", but the
  inspector has shown what Chronicle gives an agent since decision 241 (the session's prompt and the message). The
  button is there now.
- **395 – Files the browser saved are fetched data in the done check.** A page's download, `eval save_to` or
  `state save` counted as code to check and sent the agent back once. The browser joins the maker tools; a browser
  call on a page the agent serves still counts as a check, as before.
- **396 – Continue on a Claude Code reply.** It was refused with "send 'continue'" (outdated since the carry-on of
  decision 287) and hidden for agent chats. Now Continue sends the Continue nudge into the chat's session and adds the
  answer to the same reply. The session has that whole reply, so the next message is no "change". A failed Continue
  leaves the reply as it was and says why in a toast. A normal model's reply with tool steps and no agent parts gets a
  new message instead.
- **397 – Read-only tools run side by side also with tool hooks.** They ran one at a time with any tool hook on
  ("they share one shell"). Since decision 186 a shell takes one command at a time, and each hook sets its own
  variables before it runs, so two reads' hooks cannot mix.
- **398 – Leaving a chat while it compacts no longer cancels the reply.** Auto-compaction (and a group's pick of who
  speaks) ran as a foreground job, which leaving the chat stops, and then `respond()` gave no reply. Both run as
  background jobs now; Stop still cancels them, and a cancelled summary is never stored.
- **399 – The context chip is exact for models on the phone.** The engine reports how many tokens of prompt it read
  (`prompt` in its done event); that plus the reply becomes the reply's `ctx`, as a server's usage does. The chip and
  the sheet lose the "~".

**Tests:**
- unit: `schedule_task` offered to Claude Code with Autonomy, not without; `canCallModel` (Go key, own source, the
  phone, `claude-code:` ids, picker rows); the done check ignores files the browser saved.
- e2e:
  - write first in a Claude Code chat: once, in its own session, no message of the user's;
  - Continue on a Claude Code reply: added to the same reply, and the next message stays in the session;
  - Inspect prompt from the Claude Code context sheet shows the message it was sent;
  - with tool hooks set, three reads side by side each get their own hook's output and arguments, in order (this
    checks that results do not mix; it cannot see from the page whether they ran at the same time);
  - leaving the chat while it compacts: the reply still comes (fails without the change: 4 replies for 5 messages);
  - a phone GGUF reply sets the chip to the engine's 20 + 3 tokens.
- Not tested on the phone: the whole-session fork against the real claude-agent-acp, and write-first and Continue with
  the real Claude Code.

**Gate (389–399):** lint 0, unit 1959 passed, e2e 569 passed and 1 failed: ccretry.spec.js:46, which timed out at its
first send while Claude Code was starting. Repeated 4 times it failed 2 of 4 at that same step both on this commit and
on the one before the changes (2177724), so the flake is older. In the first gate run, ccretry also failed on its old
"no Continue on an agent's reply" check (updated: decision 396), and ccswitchtools and mcpstdio failed under load; both
passed when run alone.

## 400 – A Claude Code chat's title, story memory and scene tracker run on Claude Code

**Asked:** after item 10 of the audit was explained ("can you tell me what was the problem with 10?"), the owner
chose "Use Claude Code" over keeping the normal model or using Claude Code only as a fallback.

- What was found on the way: the audit said these jobs "use the normal model" in a Claude Code chat. They did only
  when started by hand (the story memory and tracker buttons). After a Claude Code reply nothing started them: the
  title, story memory and tracker run from `runCompletion`, and a Claude Code reply never goes through it. So a Claude
  Code chat never named itself, and its story memory and tracker never updated by themselves.
- Now `hooks.afterAgentReply` runs after each Claude Code reply, also after a turn Claude Code took by itself. It runs
  the title (when auto titles are on and the chat has no title yet), story memory (when it is due) and the tracker
  (when it is on for the chat). It skips a reply with an error and a quiet check's "nothing new".
- In a Claude Code chat these jobs, and 🎨 Picture this, run on the chat's Claude Code model (`ccJobModel`). Each runs
  in a job session of its own (decision 169's runner), never in the chat's session. While Claude Code is not set up,
  they use the normal model as before.
- Not changed: the living lorebook (decision 290) still runs on the normal model after every reply. Character memory
  (episodes) and smart memory are still not started by a Claude Code reply. Moving those would use the plan on every
  reply; they were not part of the question.

**Tests:** e2e: with auto titles on, a Claude Code chat's first reply names the chat with Claude Code's answer (a
job session), and no title request reaches the normal API. Without the hook the test fails.

**Gate:** lint 0, unit 1959 passed, e2e 571 passed (1 skipped).

## 401 – A shell command that only looks is a read: plan mode, 🛡 Ask first, and reads side by side

**Asked:** "How well our harness handles bash and python?" (newer models do more of their file work with Bash and
Python scripts), then "okay" to fixing the gaps found.

- Before, plan mode and 🛡 Ask first treated every shell command as a change: `ls`, `cat`, `grep` and `git status` were
  blocked while a plan waited, and in Ask-first each one asked. A model that looks around with the shell hit this on
  almost every step.
- `shellReadOnly(cmd)` (shellguard.js) uses the guard's own parser. Every command in the line must be one that only
  looks: also the ones in pipes and `sh -c`.
  - The commands: ls, cat, head, tail, grep, rg, find, wc, stat, diff, jq, `sed` with a script that only prints or
    substitutes in the output (no `-i`, `w`, `e`, `r`), and `git` status, log, diff, show, blame, ls-files and the
    listing forms of branch, tag, remote, stash and config.
  - No output may go into a file; `> /dev/null` and `2>&1` are fine.
  - Not read-only: options that write or run something (`find -delete/-exec`, `sort -o`, `rg --pre`, `git -c`,
    `git grep -O`, `--output`), `tail -f`, `uniq IN OUT`, `date MMDD…`, sudo, ssh, and anything the parser is not
    sure of. These count as changes as before.
- A review of the first version found ways to hide a write in a line it called read-only. It is now strict on purpose:
  - Lines the parser could read two ways are never read-only: `$'…'`, `${…}`, `$(…)`, backticks, `((…))`, heredocs,
    and `/dev/tcp`. For example, `((cat<<x))` hid the lines after it.
  - Also never read-only: any `VAR=value` (`PATH=.`, `LD_PRELOAD=`, `GIT_EXTERNAL_DIFF=`), any wrapper (`env`,
    `xargs`, `command`, `timeout`, sudo…), and a redirect to a computed target.
  - Long options are matched by any prefix, as GNU tools accept (`sort --out=`, `sed --in`, `git grep --open=`).
    Short options are matched inside clusters (`-s2020…`, `-ao`).
  - `sed` takes only `-n -E -r -s -z -u` and `-e`.
  - `git`: no `-c`, `--config-env` or `--exec-path`; `reflog` only bare or `show`; no `remote show` (it asks the
    server); no `help`.
  - Others: `uniq` and `xxd` take at most one operand; no `file -C`; no `printf -v`; no `rg --hostname-bin`.
  - A command whose options matter (find, sed, git, sort…) with a `$variable` or an unquoted `*` in its arguments is
    not read-only.
  - The cost: `wc -l $(find …)`, `xargs grep` and `X=1 ls` ask now, as they did before this decision.
- Plan mode (`writesFor`) and Ask-first (`asksFirst`) use it. `shell` with `restart` is still a change.
  `shell_job` poll, wait and list are reads; kill is a change.
- The shell guard's questions are unchanged. A look at a secret file still asks, in every mode.
- Reads side by side: a read-only shell command now joins the parallel batch with read_file, grep_files and the
  others, so a `read_file` next to it no longer waits for it. The shell itself still takes one command at a time
  (decision 186), so two shell looks queue in it.
- The fourth point in the assessment, "`edit_file` has no changed-since-read check", was wrong on a second look.
  `write_file` refuses to overwrite a file changed since it was read unless `overwrite: true` is given. `edit_file`
  needs its old text to still be in the file, and says when the file had changed since it was read. Nothing was
  changed there.

- Not changed: the shell guard (`shellDanger`) has the same parser blind spots, so `((cat<<x))` followed by an `rm`
  line is not caught by it. It is a net against a model's mistakes, not a wall (a model can write a script and run it),
  and a fix to the lexer itself is its own change.

**Tests:**
- unit: lists of commands that are and are not read-only, including every way round the first version that the
  review found; `asksFirst` for shell looks, writes, restart and `shell_job`.
- e2e (shellreads.spec.js):
  - Ask-first asks only about the `touch`, after the `ls` and `git status` ran;
  - plan mode runs `cat … | head` and blocks `rm`;
  - a `read_file` finishes while a shell look next to it is still running.
  - Each fails without its change.

## 402 – What the shell changes in a clone outside /workspace is checked and listed

- Before, the shell prompt sent big clones under /root to keep /workspace small, and /root is not mirrored into the
  app. A `sed -i` or a script that edited such a clone got no done check and no line under the reply.
- Now, after a shell command that is not read-only (decision 401), the app asks git which files are changed in the
  clones this chat made outside /workspace (`shellPlaces`, the last 4).
  - It runs in a subshell of the same shell, so the shell's folder does not move.
  - It allows 5 s and 300 files per clone, and lists each file with its content hash (`git hash-object`).
  - A file that is new to that list, or whose hash differs from the last look, is a change made by this command.
    A file that is clean again (committed or put back) is not.
  - The last look is kept with the workspace (`placeState`).
  - Both ways a command runs are covered: a plain command and one that runs as a job. A job that outlives the reply
    puts the list in its status.
- These files then:
  - go to the done check like workspace files;
  - get a line in the tool result, saying there is no undo for them and that git diff in the folder shows them;
  - get a "🐧 N files changed outside /workspace" card under the reply. It lists names only, with no diffs, and says
    Undo does not bring them back.
- Not covered: files outside a git clone the chat made (a folder made with mkdir under /root, a clone made by hand in
  the terminal), and changes the user makes in the terminal between two commands. Those are counted with the next
  command.

**Tests:**
- unit: reading the look and the change rules. The real script also runs against a real git repo: an edit, a deleted
  file, a name with a space, a new folder; a second look finds nothing; the shell's folder does not move.
- e2e: after a clone under /root, `cat` does not look; `sed -i` is listed in the tool result, the done check and the
  card; the same content again is not listed; new content is.
- Not tested on the phone: the script in the real Debian under proot (it uses git, tr, cut, paste, grep and sed from
  the base system).

**Gate (401–402):**
- First version: lint 0, unit 1966 passed, e2e 574 passed, 1 skipped and 1 failed. The failure was
  perf.spec.js:192 (Claude Code starting under load), which passed alone.
- After the review's hardening: lint 0, unit 1967 passed, e2e 570 passed, 1 skipped and 5 failed. The five were
  ccretry:46, ccgoon:26, ccresume:61, messages:102 and perf:192. All five passed when run again alone. None runs a
  shell command, so this was load.

## 403 – A roleplay on Claude Code no longer repeats its context with every message; Claude Code's slash commands run again

**Asked:** the owner showed the context sheet of a roleplay on Claude Code: 225 messages and 364,826 tokens used.
After the cause was explained, they said "okay" to the change.

**Why it was so big.**
- Since decision 305, each message to Claude Code in a roleplay goes with what the reply needs: the world info the
  last messages trigger, the card's depth prompt, the author's note, the preset's note, the post-history
  instructions and the length.
- A normal model gets its prompt rebuilt every turn, so these take room once. Claude Code keeps every message in its
  session, so each copy stayed. With a long preset or a constant lorebook entry, that is about 2,000 tokens a turn,
  roughly 220K of that chat's 365K.

**Now (`src/rpturn.js`, `trimTurn`):**
- `rpTurnContext` gives each part on its own; each world-info entry is a part of its own.
- A part goes again only when the session does not have it unchanged:
  - it is new or changed since it was last sent;
  - an instruction (depth prompt, author's note, preset note, post-history instructions) was last sent 10 or more
    messages ago, so it stays near the end of the context;
  - a world-info entry that is still triggered was last sent 8 or more messages ago.
- A part under 300 characters always goes, such as the length line or a short author's note: leaving it out saves
  little.
- In place of what was left out, one line: "(Still in force, as given in an earlier message and unchanged since: the
  instructions above on how to write and 1 world-info entry.)"
- The record of what the session has is kept per session (`conv.acp.turnSent`, with its session id). It is saved only
  once the message really reached Claude Code.
- A new or forked session gets everything again. So does a session after a compaction: either a /compact sent from the
  app, or Claude Code compacting by itself, seen as its reported context falling below 60% of the last report. A
  compaction during a turn drops that turn's record too.
- The context sheet of a Claude Code roleplay has a row with the size of this context and says it is sent again only
  when it changes, and in full every 10 messages.
- The inspector (Inspect the prompt) still shows the whole of it.

**A bug found on the way: Claude Code's slash commands had not run since decision 289.**
- Every message to Claude Code starts with the "[Sent …]" time line, and in a roleplay the context wraps it. So
  "/compact" (also the sheet's Compact now button), "/context" and the others reached the real Claude Code as plain
  text.
- The test agent hid it: it took the time line off before it looked for a "/".
- Now a message that is one of Claude Code's commands goes exactly as typed. A command is one Claude Code announced,
  or compact, context, usage, cost, clear, init or review.
- The test agent now sees a command only when the message starts with it, as Claude Code does.

**A second bug found by the gate: a quick answer could leave a message counted as "never sent".**
- A message counts as having reached Claude Code once the app's post of it returns (decision 254). If Claude Code's
  answer came back through the event loop first, the turn ended with the message still counted as unsent.
- The next message then carried it again: "[Earlier message of mine that did not reach you…]". It showed in
  ccmodels.spec.js now and then (a reply in the chat, and the same message sent again with the next one). A quick
  reply on the phone could do the same.
- Now an answer also counts as proof that the message was taken (`request` in acp.js), once.
- A unit test answers before the post returns: it fails without the change.

**Tests:**
- unit: the first message gets everything; the next leaves out the long parts and says they still apply, and keeps
  the short ones; a changed part goes at once; unchanged parts go again after 10 (instructions) and 8 (world info)
  messages; another session gets everything.
- e2e:
  - in a Claude Code roleplay with a long preset and a long world-info entry, the second message has neither, and has
    the "Still in force" line and the length; the context sheet shows the row;
  - "Compact now" reaches Claude Code as /compact (ccmodels.spec.js).
  - Both fail without the change.

**Not tested on the phone:**
- Whether the real Claude Code keeps to a preset's style as well with a full copy every 10 messages as with one every
  message.
- That the real claude-agent-acp runs /compact once it comes without the time line (the test agent copies what the
  adapter is expected to do).

**The owner's chat** keeps its 365K until a compaction: Compact now works after this update.

**Gate (403):** lint 0, unit 1972 passed, e2e 575 passed, 1 skipped and 1 failed: perf.spec.js:192 (Claude Code
starting under load, as in the gates before). It passed alone. Earlier runs of this gate also failed ccmodels:6 and
ccgoon:26. The ccmodels one was the "never sent" race above. Repeated 4 times each after the fix, ccmodels:6, ccgoon
and ccrpturn all passed.

## 404 – A Claude Code chat you left lets its session go; a memory report in Settings

**Asked:** "can you check the memory of the app. I noticed that my other apps are closing more often when I am using
chronicle. I am just roleplaying no image gen or local model turned on. I am using claude code." Brave, playing
sound and locked in recents, was closed.

- What was found:
  - Every open Claude Code session is a Claude Code process in the phone's Linux, about 300–400 MB each. The adapter
    (`claude-agent-acp`, another Node process), the bridge and proot come on top.
  - A chat's session stayed open for as long as the app ran. Opening a Claude Code chat picks up its session
    (decision 254's prewarm), and nothing let it go unless the chat moved to a normal model or was deleted. So each
    Claude Code chat looked at kept a process, and they added up.
  - While a Claude Code chat is open, the app holds its background protection (decision 234), and Chronicle is in
    front anyway. Android's low-memory killer closes apps in the background first, by importance. "Locked" in recents
    does not protect an app from it, and an app playing sound only ranks a little higher.
  - After each Claude Code reply, the title, story memory and tracker jobs (decision 400) each start a Claude Code
    process of their own for a short while, one at a time. Not changed here.
- Now a Claude Code chat you left, with nothing running in it, closes its session 2 minutes later (`ccidle.js`, the
  rule; acp-ui.js closes them). Kept: the open chat, and a chat with a reply, a background task or a pick-up under
  way. The clock starts when you leave the chat, or when its last reply or background turn ends.
- Only when this Claude Code can open a session again (session/load or session/resume): the session is on disk, and
  opening the chat picks it up while you read (the prewarm). The next message goes on in it, not in a new session
  with the whole chat. The real claude-agent-acp can do both. A Claude Code that cannot keeps its sessions as before.
- The session is taken off the client's list at once, before the close is sent: a message sent in that moment picks
  the session up again instead of prompting a closed one.
- Settings › Claude Code in Linux › Memory › Check: one look at /proc in Linux. It shows the phone's free memory (and
  swap), the sum of Chronicle's programs, the Claude Code processes, which chats have a session open, and the 12
  biggest programs. Android shows an app only its own processes there.

**Tests:**
- unit: the rule (left long enough → closed, the next due time, kept chats, unknown sessions); the report's reading
  and text, and the script run in a real shell.
- e2e (ccidle.spec.js):
  - a chat you stay in keeps its session; one you left closes it; back in the chat, the next message goes on in the
    same session with only the new message (fails without the change);
  - a Claude Code that cannot reopen sessions keeps them;
  - the Memory button shows the free memory, the Claude Code processes and the chat with an open session.

**Not tested on the phone:**
- How much memory each Claude Code process really holds on the owner's phone, and whether this is enough for Brave
  to stay open. The Memory button is there to look.
- How long the real Claude Code takes to pick up a closed session of a long chat when you open it again (it runs while
  you read; a message sent before it ends waits for it).

**Follow-up, after the owner's 🩺 Timing history** (a typing trace with `claude` at 118% CPU and keys waiting up to
144 ms, "not the app's code"; opening a chat froze for 2.5 s, "the app's own code"):
- **A session is picked up with session/resume first** when the agent offers it, then session/load. Load makes Claude
  Code send the whole session back as updates. The app reads each one and drops it, on the thread that draws the screen
  and takes the keyboard: for a long chat that is a lot of JSON. Resume goes on in the session without that. Closing
  idle sessions makes picking one up common, so this matters more now. Same order in the send's ladder and in the
  pick-up when a chat is opened. With no resume, load first as before.
- Whether the 2.5 s freeze was that replay is not known: its full report was not sent. It names the code that ran.
- **Claude Code runs at a lower CPU priority** (`nice -n 10` on the bridge, inherited by the adapter, every Claude Code
  and the commands it runs), when this Linux has `nice`. When both want the CPU, the screen and the keyboard go first.
  Claude Code is only slower while the phone is busy. proot itself, which does part of Claude Code's work, is started
  by the app and keeps its priority. Takes effect when Claude Code is started again.
- A session that was closed for being idle and could not be reopened says so in the reply, not "Claude Code had been
  restarted".
- Tests: e2e – coming back to the chat picks the session up with session/resume, not session/load (the test agent can
  now do both, and load replays the history); it fails with the old order. unit – the start command sets the lower
  priority only when `nice` is there.

**Gate (404):** lint 0, unit 1979 passed, e2e 578 passed, 1 skipped and 1 failed: perf.spec.js:192 (Claude Code
starting under load, as in the gates before). It passed alone.

**Gate (404 follow-up):** lint 0, unit 1979 passed, e2e 577 passed, 1 skipped and 2 failed. ccgoon:90 passed alone.
ccmodels:6 failed again alone, also at the commit before: another program in this test machine had started listening
on its port (41711; a plain request answers 401). On a free port, with these changes, it passed.

## 405 – The automatic backup no longer freezes typing

**Asked:** the owner's next 🩺 report: while typing, a key waited 2.2 s; a 2.4 s frame from a timer, "the app's own
code", the timer set in the backup's `breathe` after "Collecting chats…". (The report before it, opening a chat,
was 107 ms and "not the app's code" after decision 404.)

- What it was: the automatic backup (Settings › Data, into a phone folder) started while the owner typed. Its first
  step made backup.json from every chat at once: one `JSON.stringify` of all chats and their messages, its UTF-8 copy,
  and the first deflate slice, all in one go on the thread that draws the screen and takes the keyboard. The pauses
  the backup already took came only after that.
- Now backup.json is written a chat at a time: the chats are put together in pieces of about 256 KB, each pushed into
  the zip with a pause after it. The file is the same text as before (same keys, same order), so restore and merge
  read it unchanged.
- The automatic backup also waits while you type, between pieces and between the slices of big files: until 1.5 s
  after the last key, at most 30 s each time, so it still ends during long typing. The wait the folder save already
  had (decision 244) moved to `typing.js`, shared by both. A backup you start by hand does not wait.
- Measured here with 60 chats of 225 messages (23.5 MB): turning all of them into text at once took 89 ms in one block
  before compressing anything; the longest block of the new backup was 21 ms. The phone is many times slower.
- Not changed: reading the chats from the database is still one read of all of them.

**Tests:** unit – backup.json written in pieces is the same text as all of it at once, with 30 chats, and reads back;
the pause is called between pieces; no chats and an "everything" backup make valid JSON. The backup e2e tests pass.

**Not tested on the phone:** how long the backup's longest step is there now.

**Gate (405):** lint 0, unit 1981 passed, e2e 578 passed, 1 skipped and 1 failed: ccmodels:6, whose port (41711) is
still taken by another program on this test machine (it answers 401), as in 404's follow-up.

## 406 – Why the app stopped goes into the error log

**Asked:** the owner's next 🩺 history: "After pressing send: longest freeze 7.6 s · the app's own code", a typing
trace with a 1.5 s freeze, two Claude Code processes busy (72% and 50% CPU), and "after this freezing the app
crashes".

- "The app crashes" can be four different things, each with its own fix: Android closing the app for memory, a real
  crash, Android closing it for not answering (ANR), or only the screen's WebView ending (killed for memory or crashed).
  In the last case MainActivity already starts the screen again, so it looks like the app restarting.
- Nothing recorded which one it was. Now:
  - MainActivity notes each time the screen's WebView ends (the time, and crashed or killed for memory), the newest
    eight, in the app's preferences.
  - `Phone.lastExits` returns those and Android's own record of the app's ended processes (Android 11+: reason,
    status, how important the app was then, its memory then, Android's description).
  - 4 s after start, the ones not seen yet go into the error log (Settings › Data › 🧾 Error log), once each, oldest
    first, worded plainly (`exits.js`). The first look takes only the last day. Ones you or an update caused (swiping
    the app away, Force stop, installing) are left out.
- The 7.6 s freeze itself is not found yet: its full report was not sent. It names the code that ran.

**Tests:** unit – the wording of each kind, oldest first, nothing said twice, the ones left out. e2e – a stand-in phone
with a memory kill and a WebView ended for memory: both are in the error log, and after a restart neither is said again.

**Not tested on the phone:** the Android side (the record and the note) runs only there.

**Gate (406):** lint 0, unit 1984 passed, e2e 576 passed, 1 skipped and 4 failed, all at about 32 s, at the same moment
(the test machine under load): ccdelete:45, ccretry:46, ccidle:87, perf:192. All four passed alone, and all Claude
Code e2e tests (53) passed together after.

## 407 – The PC on the home network and over Tailscale; a link to a file opens the file

**Asked:** "pressing the python file brings up the browser. This is the pc file connection. I want you to improve it.
The qr code I want it to display local and tailscale. So in the app the pc connection can use either tailscale or
local connection." Their screenshot: a Claude Code reply's link "📄 pc-files.py (41 KB)" opened a page "https://
localhost/send/pc-files.py could not be loaded".

- The link: Claude Code wrote a markdown link to a file in the chat's folder (`send/pc-files.py`). Every link in a
  reply opened as a page, and in the app a relative link is the app's own address, so the screen went to a page
  that does not exist. Now a link that is not another site's (relative, the app's own address, or `file:`) opens that
  file of the chat (the same way a `code` path does, wspath.js), and a file that is not there is said ("… is not one
  of this chat's files"). Links to sites open in the browser as before.
- pc-files.py (version 6) looks for this computer's Tailscale address (`tailscale ip -4`, else the address the
  system uses to reach Tailscale's 100.100.100.100; only 100.64.0.0/10 counts). It prints both, "Address (home
  network)" and "Address (Tailscale)", and the QR code carries both (`&t=<Tailscale address>`, the same port; a long
  computer name is cut so the link stays within the 134 characters the QR code holds). Without Tailscale it says so.
  With `--host` (listening on one address only) Tailscale is not looked for.
- The app keeps both addresses of a computer paired that way (`urls`); `url` is the one in use.
  - Before the first request after a quiet minute, both are asked at once (a /health of at most 5 s) and the first
    that answers is used: leaving home does not cost a 30 s wait on an address out of reach.
  - When the address in use does not answer, the other is tried and, if it answers, the request goes there.
    After a time-out, the request may have reached the computer: it is sent again only when the first address no
    longer answers /health (a slow command is not run twice). A pc_shell that takes long stays a job, as before.
  - The one that answered is kept (saved), so the next start begins with it. Settings shows both: "… (in use) · also …".
  - Both out of reach: the message names both addresses.
- A computer added by typing its address has one address, as before. An older pc-files.py's QR code has one too:
  copy the new one to the computer and scan again to get both.

**Tests:** unit – the link pc-files.py makes with and without a Tailscale address (and its length), the app reading it,
a link whose Tailscale part is not an address ignored, the printed text with and without Tailscale; the real
pc-files.py behind a closed address: the other address is used and kept, a request fails over in the middle, both
closed names both; a time-out on an address that still answers is not sent again. e2e – a link with both addresses
where the home one is out of reach: the Tailscale one is used, shown as in use, and still in use after a restart; a
markdown link in a reply opens the chat's file and the app's page stays, a missing file is said, a site link stays a
site link.

**Not tested on the phone or a PC with Tailscale:** the Tailscale lookup ran here only with the address given in
PC_FILES_TAILSCALE (that variable also names it by hand, or "" turns it off), and the switch between networks only
against stand-ins.

**Gate (407):** lint 0, unit 1986 passed, e2e 581 passed, 1 skipped and 1 failed: perf:192 at about 32 s (the test
machine under load, as in 406); it passed alone.

## 408 – A provider that refuses tool results; a card opened with a tap stays put; scheduled tasks without vibration

**Asked:** three screenshots in a row. (1) "what is this?" – a SubQ Savant 1.4 reply stopped after two write_file
calls with "HTTP 400 – server_error: Upstream request failed: [validation_error] Validation failed: input/4/output:
must be string; input/4/output: must be array; input/4/output: must match a schema in anyOf". (2) "When I open up the
tool call. It scrolls down." (3) "for schedule check when it pops up have it an option to vibrate or make the phone not
vibrate. Right now it vibrates."

- **The 400.** The provider turns the chat request into its own Responses form (input items, a
  `function_call_output` per tool result) and its check refused the tool result's `output`. The app sends a tool
  result as a plain string, which SubQ's own documentation shows as the right form, so the fault is in the provider's
  conversion. The app cannot fix it there. It now works around it:
  - A 400 that names a tool part of the request (`input/N/output`, `messages/N/tool_call_id`, `function_call_output`…)
    before anything of the reply arrived: the same step is sent again with the tool turns written out as text
    (`flattenToolTurns`: "→ write_file({…})" from the assistant, "[Result of write_file] …" from the user). The tools are
    still offered, so the model goes on working.
  - The model is remembered for a week (`settings.flatToolTurns`): its next steps go as text from the start, with no
    refused request first. After a week the usual form is tried again, in case the provider fixed it.
  - It is noted in the error log once, with the provider's words.
  - The reply that already failed goes on with Resume.
- **The scroll.** After a touch, the chat waits 0.7 s for momentum scrolling and then catches up with the end if it
  was following it. Opening a card at the end of the chat made the content longer, so that catch-up scrolled the card
  away. Now tapping a card's header (a tool call, the thinking, "files changed" – any `summary` in the chat) means you
  are reading: the chat stops following the end, and the ↓ button takes you back.
- **Vibration.** Each task in ⏰ Scheduled has a switch, "📳 Vibrates" / "🔕 No vibration". schedule_task takes
  `vibrate: false` when you ask for it in words.
  - The run's message carries the task's id (`schedIds`), also when it went through the queue of the chat on screen.
    The "reply finished" notification for it then goes on an Android channel with vibration off ("Scheduled tasks
    without vibration"). It still shows, and still makes its sound unless the phone is on vibrate or silent.
  - The notice Android shows when the app was closed and could not run the task ("Did not run – …") uses a channel
    with vibration off for these tasks too.
  - A quiet check that finds nothing new still sends no notification at all, as before.

**Tests:** unit – which errors count as a refused tool part, and the week. e2e – a provider that refuses role:'tool'
(the mock answers with SubQ's message): the step is sent again as text, the reply finishes without an error, the
tools are still offered, and the next tool step is sent as text from the start; a tap on a tool card at the end of a
long chat leaves the chat where it was 1.2 s later (it scrolled 141 px before the fix); the vibration switch is kept,
the notification of a run is marked quiet with 🔕 and not with 📳, and the wake plan carries it.

**Not tested on the phone:** the Android channels (no vibration) and SubQ itself.

**Gate (408):** lint 0, unit 1989 passed, e2e 582 passed, 1 skipped and 3 failed: perf:192 and reimport:19 (load, both
passed alone) and ccroleplay:104, which timed out at "starting Claude Code…". The spec passes run once. Run three times
in a row it fails the same way on the code before this change too: its stand-in Claude Code uses one fixed port.

## 409 – The PC's QR code from a picture in the gallery

**Asked:** "the scan qr code. Make it also accept image from the gallery." (And, about 408: "the subq is in opencode go
a free model" – so the conversion that refused the tool results is OpenCode Go's, on its way to SubQ. 408's
workaround is not tied to a provider: it covers OpenCode Go's free SubQ Savant as it is.)

- Settings › Connections › Files on my PC has "🖼 QR from a picture" beside "📷 Scan the QR" (shown also where there is
  no camera). It opens the phone's picker for an image (the gallery, a screenshot, a photo sent from the computer). The
  QR code in it is read like a camera photo and pairs the computer the same way (both addresses, decision 407).
- A screenshot of the whole computer screen has the QR code small in it: reading is tried at up to 1200 px first (as
  for photos) and, when nothing is found in a bigger picture, again at up to 2400 px.
- A picture with no QR code in it is said ("No QR code found in that picture – crop it to the QR code…"), and one that
  cannot be opened too.

**Tests:** e2e – a 2400×1350 dark "screenshot" with the terminal's QR code (light on dark, 3 px modules) small in a
corner, picked as a file: the computer is paired with both addresses; without the 2400 px pass this picture is not read
(checked by taking it out: the test failed). A picture without a QR code says so.

**Not tested on the phone:** the Android picker itself (the same file input the app's other image pickers use).

**Gate (409):** lint 0, unit 1989 passed, e2e 586 passed, 1 skipped, none failed.

## 410 – The backup is made in a worker, a chat at a time

**Asked:** "I don't get that 7.6 freeze anymore. I disabled auto backup." (406's open question: "After pressing send:
longest freeze 7.6 s · the app's own code", and crashes after such freezes.)

- 405 wrote backup.json a chat at a time and waited while you typed, but the backup still began by reading **every
  message of every chat at once** (`conversations.all()`: one `getAll` over all messages) – on the screen's thread,
  with all of it held in memory together – and then turned each chat into JSON and compressed it on that thread too.
  A phone reads big records out of IndexedDB far slower than a computer, and holding every chat at once means long
  garbage collection on the same thread. Pressing send ends 405's "typing" pause, so the backup's work landed right
  after a send.
- Now:
  - The zip-writing is its own module with no app imports (`backupzip.js`). The same code makes every backup, so the
    format cannot drift between them.
  - It reads one chat at a time (`chatIds()`, then `chat(id)`), the newest first as before; `conversations.ids/get` in
    store.js for the screen's thread.
  - The automatic backup and Backup now run it in a worker (`backup.worker.js`). The worker opens the app's database
    itself (`backupsource.js`, the same records and shapes as store.js; the names in `dbnames.js`, shared with
    store.js), turns chats into JSON and compresses them there. Only finished pieces of about 1 MB come back to the screen
    to be written to the folder. The next piece is made only after that one is written, so the zip never piles up in
    memory, and writing still waits while you type.
  - Export everything (its extras are read with the app's own stores), a WebView without workers, and a worker that
    could not start make it on the screen's thread as before. Those are now a chat at a time too.
- The settings part (the header, without keys unless asked) is still made on the screen's thread: it is one object,
  as before.

**Tests:** e2e – 40 chats (about 40 MB), saved both ways (messages apart, and an older whole record), and a chat's
files both ways, backed up by the automatic backup: the worker made it, and the zip has every chat with every message
(newest first), the files with their dates, and the status counts them. A 10 ms timer on the screen's thread was
held up at most 6–9 ms during it (36 ms the old way on this machine – a phone is many times slower). The test fails
when the worker is turned off. Backup now and restore round-trip, the merge from the folder, and the unit tests of
backup.json (the same text as before) pass unchanged.

**Not tested on the phone:** how long it takes there, and whether the Android WebView starts the worker (if it does
not, the backup is made on the screen's thread, as before).

**Gate (410):** lint 0, unit 1989 passed, e2e 586 passed, 1 skipped and 1 failed: perf:192 at about 32 s (the test
machine under load, as before); it passed alone.

## 411. A Java crash keeps its stack trace; a failing plugin call no longer closes the app

- The report: Chronicle crashed three times while deleting an image model (7:12:13 in front, 7:12:15 in the
  background, 7:12:52 in front). The error log said only "it crashed … Android: crash". For a Java crash, Android's
  record (ApplicationExitInfo, decision 406) has no stack trace; the trace is the app's to keep. Reading the delete
  path (Dream.stop, Store.cancel, Store.remove, and the threads around them) did not show the line.
- What was found: Capacitor runs every plugin method on one thread ("CapacitorPlugins"). An exception thrown by any
  plugin method is rethrown there as a RuntimeException, and that closes the whole app. So one unguarded call
  anywhere is enough.
- Now:
  - **The trace is kept.** `ChronicleApp` (the app's Application, new in the manifest) installs `CrashLog` before any
    screen, service or receiver runs. Every uncaught exception is noted in "ocm_diag" before Android closes the app:
    the time, the thread, the process, and the trace (up to 4 KB, the newest four). `Phone.lastExits` returns them as
    `java`. `exits.js` puts the trace next to Android's "it crashed" from the same moment (within 15 s), as
    "Cause: <what was thrown – caused by the root> (thread …) at <the app's own frames>". A trace with no crash next
    to it is logged on its own. Another process of the app is named in the note.
  - **The plugin thread is guarded.** MainActivity runs that thread's message loop inside a catch
    (`CrashLog.guardPluginThread`). A plugin method that throws is noted (marked caught) and logged as "A call into
    Chronicle's Android side failed … and was stopped before it could close the app". The thread then goes on with
    the next call. The call that failed gets no answer, so what waited for it may not finish, and the note says to try
    again. The error log is checked again each time the app comes back to the front, not only at start.
  - **The delete path:** `Dream.stop` always answers, even if stopping the engine or the upscaler throws (noted in the
    engine log). `Store.remove` deletes on its own thread and answers any failure (Throwable, not only Exception).
    Before, a model of several GB was deleted on the plugin thread, and every other plugin call waited behind it.
    `wipe` never follows a symbolic link into a folder.

**Tests:** unit – a trace in one line (the root cause, the app's frames first); a crash with its trace, one without,
a caught one, one already seen, and another process. e2e – a crash's cause in the error log once, and a caught failure
logged when the app comes back to the front. The Java compiles.

**Not tested on the phone:** the recorder and the guard themselves (they only act on a real crash), and whether the
delete still crashes. If it does, the error log will now say where.

**Gate (411):** lint 0, unit 1991 passed, e2e 586 passed, 1 skipped and 2 failed: perf:192 at about 31 s (the test
machine under load, as before), which passed alone; and messages:102, which is flaky: it failed once alone, then passed
8 of 8, and it fails 1 in 8 on the code before this change too.

## 412. A chat model picks the image model and LoRAs for make_image

- The ask: can the agent add LoRAs when it makes a picture, and choose the model? It could not. make_image always used
  the Image Studio's model (or the first one on the phone) and never any LoRA.
- Now make_image takes:
  - `model`: an image model on the phone, by its name or id. Any case and spacing work, and so does a part of the name
    that fits only one model. Left out, it is the Studio's model, as before.
  - `loras`: up to four `{ name, weight }`. The weight is −1 to 2, default 1. A name alone, one object, or the list as
    JSON text also works (Claude Code's arguments are not coerced). They are matched to the LoRA files on the phone the
    same way.
- The tool's description lists what is on the phone (`imagechoices.js`, from `hooks.imageChoices`):
  - each image model with its style, the sizes it takes LoRAs at, and which one is used when `model` is left out;
  - the usable LoRAs with their trigger words: the ones typed on this phone, else the file's. A LoRA the engine
    marked as not for Anima is left out.
  The LoRA files are read once at start for this. They are read again from the phone when a call asks for LoRAs, so
  one added since is found.
- Trigger words: the asked LoRAs' trigger words are added to the end of the prompt, unless already in it. This is
  what tapping them does in the Studio; the trained-with tags are not added. The result says which words were added,
  and the LoRA line with its weights.
- Said, not quietly dropped:
  - LoRAs with a model that cannot take them: "… – Anything V5 cannot use them. Pick a model that takes LoRAs, or
    leave loras out".
  - A size without slots: the Studio's own check, "LoRAs: … takes LoRAs at 768 × 768 only".
  - An unknown name lists the ones on the phone; a name that fits several asks for the whole name.
  Nothing is made in these cases.
- Claude Code gets the same tool over MCP, from the same definition.

**Tests:** unit – the description's lists, matching models and LoRAs by name (exact first, a unique part,
unclear/unknown said with the names), the forms loras may come in, weights clamped, trigger words gathered (typed ones
first) and added once. e2e – a cloud model names an imported Anima Turbo build with LoRA slots and a LoRA at 0.7: the
engine gets that model, the LoRA and the prompt with its trigger word; the description lists both models and the
usable LoRA only; another model by part of its name; no model is the Studio's with no LoRA; a LoRA with a model without
slots, and an unknown model, are refused and nothing is made.

**Not tested on the phone.**

**Gate (412):** lint 0, unit 2000 passed, e2e 586 passed, 1 skipped and 3 failed at about 22–32 s (ccunsent:132,
mcpstdio:5, perf:192 – the test machine under load); all three passed alone.

## 413. Pictures in roleplay replies, and a look for each character

- The ask: bring image making into roleplay. Chub cards show pictures with `![image](url)`; ours should do that too,
  and draw on the phone as well. This is the first of the brainstormed ideas: the picture tag and the character look.
  Expression portraits, backgrounds, photos, lore pictures, the gallery and card helpers come next.
- **The tag:** `![caption](imagine: what to draw)`, anywhere in a reply (`rppics.js`). The renderer leaves a slot for
  each tag and fills it with a card (`rppics-ui.js`): the picture once drawn, else its caption and a 🎨 Draw button.
  - The slots carry a random nonce per render, so a `<div class="rp-pic">` written into the reply is never taken for one.
  - While the reply is written, a finished tag shows as its caption, not as the raw tag.
  - Read aloud, tags were already left out.
- **When it is drawn:** Settings › Roleplay › Pictures in replies.
  - "Shown with a Draw button" is the default.
  - "Drawn by themselves after each reply": the replies since your last message, after they settle, one at a time.
  - "Off": the model is not told; an existing tag shows its caption only.
- **What the model is told:** the editable prompt "Pictures in replies" (`rp_pictures`), only in roleplay, only when
  pictures are on and an image model is on the phone. It allows at most one picture per reply, for a moment worth
  seeing, never in every reply.
- **Kept with the message:** `msg.pics[key]`, the key a hash of the tag's prompt.
  - Swipes and edits keep the pictures of the tags they still have.
  - Redraw (↻) asks for a new seed unless the look has one.
  - A failed one shows why and can be tried again.
  - A PNG over ~600 KB is kept as a JPEG at 0.9 (a 1024 picture is ~1.5 MB as PNG).
  - Chats with pictures are bigger in backups.
- **The look** (🎨 Look in pictures, in the character editor and in each of your personas):
  - appearance words, a model (or the Image Studio's), up to four LoRAs with weights, a seed (empty: new each time),
    shape, size, and words to leave out;
  - a test picture is drawn from the editor.
  For a tag, everyone it names (by name, or first name, as a whole word) brings their appearance words, in the order
  named; the tag's own words follow. The first one named with settings chooses the model, LoRAs, seed, shape and size.
  This goes through make_image's path (412), so a LoRA with a model or size that cannot take it is said on the card,
  not dropped.
- **Pictures from the web** (`![](https://…)`): shown, as before. A new setting, "Loaded when tapped", shows a
  button naming the site instead; the reply is built in a `<template>`, where an `<img>` loads nothing.

**Tests:** unit – tags, keys, slots with the nonce, the streaming caption, looks checked, who a tag names (whole
words, first names, order), and what the image model is asked. e2e with the stand-in image engine – Seraphina gets a
look in the editor, and a reply with a tag shows a card with Draw. Drawing it sends her look's words before the tag's,
with her seed, and the picture is still there when the app starts again. The system prompt carried the instruction.
The web picture shows. With "by themselves", it is drawn after the reply with no tap, and the web picture waits for
one. With "off", the model is not told and there is no Draw button.

**Not tested on the phone.**

**Gate (413):** lint 0, unit 2006 passed, e2e 590 passed, 1 skipped and 2 failed at about 32 s (ccunsent:237, perf:192 –
the test machine under load); both passed alone.

## 414. Expression portraits, and the story's places as the background

The next two of the roleplay picture ideas, built on the look (413).

- **Expression portraits** (🎨 Look in pictures › Expression portraits, characters only):
  - eight moods: neutral, happy, sad, angry, surprised, embarrassed, scared, thinking;
  - each drawn from the look's words with "upper body portrait", the mood's words and "simple background", in the
    look's model and LoRAs, tall, with one seed for all of them (a new seed is put into Seed when it was empty, so
    they show the same person);
  - "Draw the missing ones", or one mood again by its button; "Remove them";
  - kept with the character art (`<id>.mood.<mood>`, 512 on the long side, JPEG), so backups carry them; the look
    lists which moods are drawn (`look.portraits`). They are kept as soon as they are drawn – closing the editor
    without Save does not lose them. Deleting the character deletes them; Settings › Storage lists each.
  - Character only (not your personas): only characters reply.
- **Which portrait a reply shows:** the mood is read from the reply's own words – no extra model call. Word stems per
  mood ("grin", "tear", "glare", "gasp", "blush", "trembl", "ponder"…); one in an action (`*…*`) counts twice; later
  in the reply counts more (where the character ends up); one right after "not"/"without" is skipped; picture tags
  and choices are not read. It takes one cue in an action, or two in speech; otherwise neutral. A mood with no
  portrait falls back to the neutral one, then to the avatar.
  - Settings › Roleplay › Expression portraits: as the reply's picture (default), big beside the reply, or off.
  - A reply is read once it is finished, not while it is written.
- **Scene background** (Settings › Appearance › Roleplay background › Scene):
  - the model is told (prompt "Scene pictures", editable) to add `![scene: the place](imagine: the place, no people)`
    at the start and when the place changes – apart from the one picture per reply;
  - a scene tag is drawn by itself after the reply, even with pictures on "Shown with a Draw button" (a background
    you have to tap for is no background); not with pictures off;
  - drawn tall like the screen, "scenery, no humans", with people left out, in the Image Studio's model – no one's
    look;
  - in the reply it is a small card (🏞 and the place); the newest one drawn goes behind the chat. Before the first,
    the character's card art (as "Character art").

**Tests:** unit `tests/unit/rpmoods.test.js` (10): the moods from actions and speech, neutral for nothing clear, a
word in passing or a negated cue, the end counting more, tags and choices not read; which portrait shows; the prompt;
the keys; the look's list; scene tags (caption, key apart from a plain tag, the request, while written). e2e
(ondevice.spec.js): the eight portraits drawn with the look and seed 77, kept after closing without Save, a happy
reply shows the happy portrait as its picture, still after a restart; with the scene background the model is asked
for scenes, the scene is drawn by itself (only it), with no people and tall, and replaces the card art behind the
chat.

**Not tested on the phone.** The mood reading is English-only.

**Gate (414):** lint 0, unit 2016 passed, e2e 593 passed, 1 skipped and 1 failed at 31.7 s (perf:192 – the test
machine under load); it passed alone.

## 415. Photos a character sends, and lorebook entries in pictures

- **Photo tags:** `![photo: caption](imagine: …)` (also `selfie`, `pic`). Drawn like any picture – the looks of whoever
  it names – with "smartphone photo, candid snapshot" in front and tall unless the look sets a shape. Shown as a photo
  (a white frame, tilted a little, 📷). The pictures prompt (`rp_pictures`) now says to use it when the character sends
  a photo (texting, or asked for one). Its key is apart from a plain tag's with the same words.
- **Lorebook picture words:** an entry has "Picture" in its More options (`entry.pic`, up to 300 characters), with a
  🎨 test picture. A picture whose caption or prompt names one of the entry's keywords gets the words – after the
  people's looks, before the prompt; scenes get them too. Whole words, any case unless the entry is case-sensitive;
  `/regex/flags` keys work (a bad one is skipped); off entries are not used; at most three entries per picture. The
  entries come from the chat's lorebooks as the reply's world info does (the character's, the chat's, the group's, your
  persona's) – whether or not the entry is active in the prompt right now.

**Tests:** unit (rpmoods.test.js): photo tags (caption, the word "photography" is not one, the request, the look's
shape wins, while written); picture words (whole words, regex, case, off, bad regex, at most three, in a scene). e2e:
a photo reply is a photo card, drawn with the look, seed 77 and the lorebook's words, tall, and the model is told
about photos; the entry's picture words show in its More options.

**Not tested on the phone.**

## 416. The pictures in a chat, an illustrated page, and an avatar from the look

- **Pictures in this chat** (chat menu › More): every picture drawn in the chat's replies, oldest first, in a grid with
  its caption (🖼, 🏞 scene, 📷 photo). A tap opens it in the picture viewer; ✕ or back closes the grid (back closes
  the viewer first). Pictures from other swipes of a reply are in it too (they are kept with the message).
- **Illustrated page** (Export chat › 🌐 Illustrated page (.html)): one file to read in any browser – each message
  with who wrote it, *actions* in italics, the drawn pictures in place (inside the file), a tag not drawn as its
  caption, a web picture as a link. Its Content-Security-Policy allows only pictures inside the file, so opening it
  loads nothing from anywhere; only data: PNG/JPEG/WebP/GIF pictures are put in. Light and dark.
- **Avatar from the look** (card help): under the look's test picture, "Use as the avatar" makes it the character's
  avatar (cropped square, from the top) and full art – kept on Save, like a picked photo. With Seed empty each test
  picture is new, so drawing again gives other takes to choose from.
- Not done from the brainstorm: writing the look's words from the character's description (it would need a model
  call; the words are typed).

**Tests:** unit `tests/unit/chathtml.test.js` (3): a message with an action, a drawn picture, one not drawn, a web
picture and choices; escaping and only data pictures; the page (title, names, count, CSP, system messages left out).
e2e: the gallery from the chat menu with the drawn picture, opened in the viewer, closed; the illustrated export; a
test picture made the avatar, in the chat's header after Save.

**Not tested on the phone.**

**Gate (415 and 416, run together):** lint 0, unit 2021 passed, e2e 598 passed, 1 skipped and 1 failed
(ui-batch-a:85 – the side list's chat menu showed the new "Pictures in this chat"; it is now hidden there with the
other in-chat items, and the test passes with the 416 tests).

## 417. How often a roleplay on Claude Code sends its unchanged context again is a setting

**Asked:** after decision 403 was explained again, the owner said an option for how often it repeats would be useful.

- Settings › Roleplay › "🤖 Roleplays on Claude Code: send the context again" (`ccRpRepeat`): with every message (as
  before 403), every 5, 10 (the default, as 403 had it), 20 or 40 messages, or only when it changes.
- World info that is still triggered goes a little more often than the instructions, as before: 10 → 8, and 0.8 of
  the number otherwise (5 → 4, 20 → 16, 40 → 32).
- "Only when it changes": a part is sent again only when its text changes. The record of what the session has used to
  forget anything last sent over 50 messages ago, which would have sent it again there; now it forgets only parts no
  longer in the turn. A new, forked or compacted session still gets everything, whatever the setting.
- With every message there is no "Still in force…" line (nothing is left out).
- Short parts (under 300 characters) always go, whatever the setting.
- The context sheet's row says which setting is on.
- Fewer copies keep Claude Code's context smaller; more copies keep the instructions closer to the end of it, where a
  model follows them more closely.

**Tests:** unit (rpturn.test.js, 4 new): the setting as intervals; every 20 (sent at 1, 21, 41; world info at 1, 17,
33); every message (each time, no "still in force" line); only on a change (once in 120 messages, a change still
goes, a new session gets all). e2e (ccrpturn.spec.js): with "every message" the second message to Claude Code has the
world info and the instructions again, and the context sheet says so; the default test is unchanged.

**Not tested on the phone.**

**Gate (417):** lint 0, unit 2025 passed, e2e 598 passed, 1 skipped and 2 failed: the new ccrpturn test (its mock
Claude Code port, 41818, was already ccidle's – both ran at once; now 41821) and perf:192 at 31.7 s (load). Both pass
now, run with ccidle.spec.js.

## 418. Testing a roleplay reply works with a preset on Claude Code

**Asked:** the owner's assistant (on DeepSeek) called test_roleplay_reply on a preset that runs on Claude Code; it
refused – "This preset runs on Claude Code, which the test cannot call" (decision 388) – and the owner asked why.

**Why it refused:** the test sent the prompt the way a normal model gets it, and Claude Code is not reached that way:
a Claude Code roleplay is a session in Linux. Since decision 169 the app has had a way to run a one-off text job on
Claude Code (a hidden session with no tools, one at a time, given up after 5 minutes); the test did not use it.

**Now:**
- A preset (or a model given to the test) on Claude Code is tested on Claude Code, through that job.
- What it is sent is what a new Claude Code roleplay session gets (`hooks.ccRpTestMessages` in acp-ui.js): the
  session's prompt as `personaPrompt` makes it (the character's roleplay prompt, without tools), and one message –
  the earlier turns, if the test has any, then the message with its roleplay context (world info, notes, how to
  write) as the first message of a session carries it.
- So the reply is like the first reply of a new session. The report says so, and that later in a long chat Claude Code
  also has every earlier message.
- Claude Code takes no samplers and no reasoning setting: none are sent, and the report says only the prompts set the
  length (the preset's max_tokens does not apply).
- It costs the user's Claude plan (one reply per run), and it is slower: each run starts its own session. The tool's
  description says so.

**Tests:** e2e (creator.spec.js): a preset on Claude Code – the reply comes from a Claude Code session whose prompt
is the roleplay prompt, with the test's message and the preset's instructions, no tools, no samplers; the report says
it was made by Claude Code. The test on a normal model is unchanged.

**Not tested on the phone.**

**Gate (418):** lint 0, unit 2025 passed, e2e 597 passed, 1 skipped and 4 failed – all four Claude Code tests that
waited on "starting Claude Code…" past their time limit under the load of the full run (ccunsent:237 and :254, the
new creator:234 at 42 s, perf:192); all four passed when run again together.

## 419. A card's designed notes pasted inside an html code fence show as the page; a card's style survives the dialogue colours

**Asked:** the owner showed the character page of an imported card (Aoi): its creator notes showed as a 145-line html
code box. Is it a bug or the card?

**The card:** its creator notes start with ` ```html ` – the creator pasted their designed page (styles, gradients,
fonts) inside a Markdown code fence, which tells any Markdown reader "this is code to show". (In the PNG the owner sent,
the card's own copy of the notes is cut off after 80 characters, still starting with the fence.)

**Now:**
- On the character page (and the full-screen art view's text), a field that is one ```html fence wrapped around a
  whole designed page (`unfenceHtml`, richhtml.js) is shown as the page – the way the app already shows HTML cards
  without the fence. A fence with text before or after it, more than one fence, another language, or HTML that is
  not a page (`<b>` in an example) stays a code box. Chat messages are not changed: there a fence is meant as code.
- **A bug found on the way, older than this:** the roleplay dialogue colours wrapped every "quoted" text in a span –
  also inside a card's `<style>` block, where the app's own scoping writes `[data-rich="rich1"]`. That broke the
  whole style block, so a designed card (notes or an HTML greeting) lost its own colours and layout rules in roleplay
  mode. `<style>` and `<script>` are now skipped.
- **And one in the card-style scoping:** an `@import url(…);` line (the fonts) was removed together with the first
  rule after it – it took the next `{` as its own. A statement like it now ends at its `;`. External fonts are still
  not loaded.

**Tests:** unit (richhtml.test.js): a fenced page unwrapped (closed, on the fence line, not closed), the cases left
alone, @import and the rule after it. e2e (charview.spec.js): a card with fenced notes shows them as the page, not a
code box, with the card's own colour from the rule after its @import, and nothing from Google Fonts.

**Not tested on the phone.**

**Gate (419):** lint 0, unit 2028 passed, e2e 599 passed, 1 skipped and 3 failed:
- perf:192 (load) and ccresume:61 (a mock Claude Code left over on its port by the run) passed when run again (3 of 3).
- messages:102 failed on its own too – also on the code before this change: about half its runs back to decision 411.
  The test reloaded the page right after a swipe, before the chat's save (a database write a moment later) had
  finished. Not a lost save in the app: the write ends milliseconds after the swipe. The test now waits for the saved
  chat to have the six messages before it reloads; 8 of 8 passed.

## 420. A custom endpoint's model always goes to its endpoint, never to OpenCode Go

**Asked:** the owner's screenshots: an endpoint on their PC ("local-pc", `http://192.168.31.104:8002/v1`). A message
failed with "HTTP 400 – Model pvd9d002:local-pc isn't included in OpenCode Go". With a model name typed in, the first
step of a reply worked (it thought and ran the shell), and the next step failed the same way.

**Why:** a custom endpoint's model id is `<endpoint id>:<model>`, and where it is sent comes from a table built from
the model list. Every model-list refresh (at a start; again after 10/30/90 s when a provider did not answer; after a
settings change) rebuilt that table from what answered *this time*. An endpoint that did not answer (a PC that is off,
asleep, or busy generating: a list request waits 15 s at most) kept its models in the picker (decision 193) but lost
their routes, unless a typed-in name was exactly the listed one. A model with no route is sent to OpenCode Go. A refresh
in the middle of a reply explains the second screenshot: step one routed, step two not.

**Now:**
- `routeOf` (api.js): a model id whose part before the `:` is a known endpoint goes to that endpoint with the rest as
  the model name, whether or not a list named it this time. An id of an endpoint that is no longer in Settings
  (`pv…:`) is refused with "This model's custom endpoint is no longer in Settings › Custom endpoints – pick another
  model" and is not sent to OpenCode Go.
- refreshModels (composer.js): the models kept from the last good list get their routes back.

**Tests:** unit (modelroute.test.js): the endpoint found by its id, a listed route still wins, the request goes to the
endpoint's /chat/completions with the bare name, a removed endpoint is refused with nothing fetched. e2e
(modelsfail.spec.js): an endpoint with a different typed-in name lists `local-pc`; at the next start its list does not
answer; a message still goes to it and nothing goes to OpenCode. Fails on the code before the fix.

**Not tested on the phone.**

**Gate (420):** lint 0, unit 2032 passed, e2e 601 passed, 1 skipped, 2 failed: creator:234 and perf:192 (Claude Code
tests that run long under the full run's load, as before); both passed when run again.

## 421. Transcribe audio files on the phone, translate with any model

**Asked:** "is there a local model for audio to text? for phones. then translating text to another language? maybe this
one can be any model since it is just text." Then: "I want it for audio files".

**Choice:** Qwen3-ASR (Alibaba, Apache 2.0), 0.6B or 1.7B in Q8_0, run by llama.cpp's mtmd library, which the vendored
llama.cpp already has: no new engine, no new download source beyond Hugging Face, pinned to a commit and checked by
SHA-256 like the other GGUF models. It knows 30 languages, finds the language itself (or is told one), and is good on
long, noisy recordings. Whisper would have meant a second engine (whisper.cpp) for the same job; Gemma's audio needs a
much larger model. The translation is plain text, so it goes to any model the owner uses (a cloud model, a custom
endpoint or one on the phone).

**Now:**
- 🎙 Transcribe audio page (Settings › App, the composer's + menu, or share an audio/video file to Chronicle). Pick a
  file, a language (or "find it"), the model, and whether to keep times. The pieces show as they are written, with a
  progress bar and a time left that is a guess.
- The phone decodes the file (MediaExtractor + MediaCodec, any format Android plays, video too), mixes it to mono and
  resamples it to 16 kHz (mtmd's resampler) into a cache file. The engine cuts it into pieces of about 30 s at the
  quietest moment near the end of each, skips silent pieces, gives each piece the end of the one before as context,
  and stops a piece that starts repeating itself. CPU only. One transcription at a time; Stop ends it after the
  current step and keeps what was written.
- Background protection runs while it works ("Transcribing a recording on this phone"); Stop all work stops it.
- The result: copy, save as .txt or .srt, "Ask about it in a chat" (a new chat with the transcript attached), and
  translate into a typed language with a chosen model, in parts of about 3,500 characters, keeping the times (so the
  .srt of the translation lines up). Transcripts are kept on the page (newest first) and can be removed.
- Models › Text has a "Speech to text" section with the two models (the 0.6B needs 3 GB of RAM, the 1.7B 5 GB).

**Tested on this machine (not the phone):** the engine with the real 0.6B model on a 17 s English clip: the transcript
was right word for word, 6.3 s on 4 cores. A 70 s recording made of four clips with a language set: cut at 25.0 s and
46.6 s (both in pauses), right text, 22.8 s. The 1.7B: the same clip right word for word, 10.6 s (the 0.6B again: 6.1 s). The time left on the page assumes
these speeds (3× and 1.5× faster than the recording); a phone may be slower, so it is shown as a guess. `asr_test` (host test) checks
the output parser, the loop cut, the cut points (synthetic audio with gaps) and silence.

**Tests:** unit (asr.test.js, 10): the text, .srt and time formats, the parts of a translation, the timed parser, file
names, languages. e2e (transcribe.spec.js, 6, with a fake engine): a picked file is transcribed, saved as .srt and kept
after a restart; translated with a cloud model (times kept, file name); Stop and opening from a share; ask in a chat;
the two models shown when none is installed; the browser build says it needs the phone.

**Not tested on the phone:** the audio decoding, the speed there, memory, a long recording.

**Gate (421):** lint 0, unit 2042 passed, e2e 606 passed, 1 skipped, 3 failed:
- ui-batch-a:63 counted three items in the composer's + menu; "Transcribe an audio file" is the fourth. The test now
  expects four and says why.
- ccunsent:132 and perf:192 (Claude Code tests that run long under the full run's load) passed when run again.

## 422. A quiet recording (soft-spoken, ASMR) is raised before it is transcribed

**Asked:** how the transcription (decision 421) handles normal talking, soft-spoken ASMR and heavy breathing, and how
good it is in other languages.

**Found (on this machine, both models, a 17 s English clip made into variants):** 30 dB quieter, an unvoiced
whisper-like version (the pitch taken out), that whisper 25 dB quieter, loud breaths over the speech and between the
sentences: all transcribed right or with a word or two off (the 0.6B once heard "rematched" for "matched"). Breathing
alone (20 s) gave no text, so nothing was made up. One fault: 40 dB quieter (about -56 dBFS) gave nothing. The
silence check (decision 421: a piece with under 0.1 s above -46 dBFS is not given to the model) took the whole
recording for silence.

**Now:** `level_gain` (asr_engine.cpp) measures the recording's louder moments (the 90th percentile of 20 ms frames).
Under -26 dBFS, each piece is raised so they reach about -20 dBFS, by at most +30 dB, before the silence check and the
model. A normal recording is not changed. The -40 dB clip is now transcribed word for word, and breathing alone still
gives no text.

**Tests:** asr_test: a normal tone is left alone, a tone 30 dB quieter is raised by about +23 dB, 20 dB quieter still
by +30 dB at most. scripts/test-llama-host.sh (run by CI) now also builds asr_test and runs its checks, which need no
model. (The cut-point check's test signal underflowed: an unsigned sum. It still has its silent gaps, so the check
stands; the new checks use a sine.)

**Not tested on the phone:** a real ASMR or whispered recording (the whisper here is made from normal speech).

**Gate (422):** lint 0, unit 2042 passed, e2e 607 passed, 1 skipped, 2 failed: ccgoon:111 and perf:192 (Claude Code
tests that time out under the full run's load), both passed when run again. scripts/test-llama-host.sh: asr_test
passed.

## 423. Say what the recording is; a Speech tab with models tuned for one language

**Asked:** "make the user choose what kind of sound it is? like for asmr, normal talk, conference, etc? so it adjust".
Then, with a screenshot of 🎙 Transcribe audio offering two models: "for the speech model list that should be located
inside on device models another category. These only two?"

**Tried first (this machine, both models, test recordings made from a 17 s English clip):** five kinds, each changing
the engine: Talk; Soft (raised up to +40 dB, quieter frames count as sound, repeats kept); Meeting (a high-pass at
80 Hz, a sentence about the room told to the model); Song (repeats kept); Noisy (a high-pass at 120 Hz, a sentence).
- A phrase said eight times: Talk kept one copy and a half. The engine cuts a run of the same words (decision 421, so
  a model stuck in a loop stops), and real repeats look the same. Soft and Song kept seven of the eight (the model
  itself merged two).
- A meeting room (echo, air-conditioning rumble, mains hum, quiet) and a noisy place (rumble as loud as the speech,
  hiss): the Meeting and Noisy kinds gave the same text as Talk, or a word worse ("in ink"). The filters and the
  sentence did nothing useful, so they are not offered. What did help on the meeting recording: the 1.7B (right where
  the 0.6B wrote "news printing" and "front-patrially"), and words to expect.
- Words to expect ("newsprint, front-page") fixed both of the 0.6B's mistakes. Unrelated words ("Alex, Chronicle,
  Kubernetes") changed nothing in the text, and breathing alone with them still gave no text.

**Now:**
- 🎙 Transcribe audio: "The recording is" – Talk, a meeting, a lecture (default; its line says a far or echoing
  recording is clearly better with a 1.7B) · Soft-spoken, whisper, ASMR · Song, chant, repeated words – each with a
  line saying what it changes. "Names or words to expect" (optional, up to 300 characters) is given to the model as
  context ("Words that may come up: …"), before the end of the previous piece. Both are kept as preferences and on
  the transcript.
- The engine: `tuning(kind)` (asr_engine.cpp). Soft: gain up to 100 (+40 dB), a frame is sound above 0.002 (not
  0.005). Soft and Song: `loop_cut(…, repeats)` only cuts a run no recording has (16 copies and 160 bytes), not three
  copies of a phrase. Talk is as before.
- On-device models has a Speech tab (Text · Image · Speech): Qwen's two models, then "Tuned for one language" – 12 made
  from Qwen3-ASR by others, each pinned to a commit and checked by SHA-256: Japanese (general, 1.7B), Japanese anime and
  game voices (0.6B), Korean (1.7B), Cantonese – Hong Kong (0.6B), Arabic dialects (1.7B), Vietnamese songs (0.6B), and
  languages Qwen's models do not know: Urdu, Khmer, Kazakh (0.6B), Tamil, Uzbek, Somali (1.7B). Each shows its licence
  (Kazakh: CC BY-NC 4.0; the anime one: "other", its card points to the training data's terms). The speech models left
  the Text tab. 🎙 Transcribe audio links to the tab, and the tab back to the page.
- Picked from about 80 Qwen3-ASR repos on Hugging Face: only those with both files the engine needs (the text model and
  its audio encoder, "mmproj") in llama.cpp's format, and a card saying what they were tuned for. Left out: single-file
  builds for other engines (no mmproj), a "1.7B Uncensored" and a Persian one whose cards are copies of Qwen's and say
  nothing of what changed, and Filipino/Tagalog: there is no Qwen3-ASR tuned for it.
- Every file's header (24 files, read from their first 12 MB) is Qwen3-ASR's: a `qwen3vl` text model and a `clip` file
  with a `qwen3a` audio encoder. The Cantonese one was run here in full: it loads and transcribes (it calls English
  "Cantonese", the text was right). How well each does in its own language is its maker's word.
- The 8-bit (Q8_0) files throughout: the 4-bit 1.7B (Q4_K_M) gave the same text but took 1.7× as long here.

**Tests:** asr_test: what each kind changes, a phrase said eight times cut to one in Talk and kept in Soft and Song,
twelve "shh" kept, sixty copies of a word still cut. unit (asr.test.js): Qwen's two then twelve tuned ones, every file
pinned, 8-bit, the right size and licence; the time left by a model's size; the kinds and the words cleaned. e2e
(transcribe.spec.js): the kind's line changes with the kind; the kind and the words reach the engine; from the page to
the Speech tab (2 + 12 rows, the licence shown, none among the text models) and back.

**Not tested on the phone.** The language models in their own languages: not tested here either.

**Gate (423):** lint 0; unit 2043 passed, 1 failed: memreport:44 (the memory report run in a real shell found no
processes once, under the full run's load), 3 of 3 passed on their own; e2e 608 passed, 1 skipped, 1 failed: perf:192
(the long Claude Code timing test), passed when run again. scripts/test-llama-host.sh: asr_test passed.

## 424. LiteRT-LM runs a speech model too; a chip on each on-device model names its engine

**Asked:** "start with litert. add a chip for models for what engine it uses like litert, etc. so users knows."

**What changed:**
- A third model on the Speech tab: **Qwen3-ASR 1.7B · LiteRT** (litert-community's `.litertlm`, 2.69 GB, pinned to
  commit `cb8ee0db…` and checked by SHA-256). LiteRT-LM is already in the app for the .litertlm chat models
  (`litertlm-android` 0.20.1), so nothing new is shipped.
- AsrPlugin.java: `runtime: "litert"` takes a LiteRT-LM path. The file is decoded as before; asr_jni.cpp gives the same
  rules the llama.cpp path uses – where to cut (`nativePlan`, pieces of about 24 s so none is over the model's 30 s
  window), how much to raise a quiet recording, which pieces are silence (`nativeSilent`, by the kind), and the answer
  tidied (`nativeAnswer`: a runaway repeat cut by the kind, a half character dropped, "language X<asr_text>" split off).
  Each piece goes as a 16 kHz 16-bit wav in a conversation of its own, greedy (top-k 1, temperature 0), at most 12
  tokens a second + 48. A language picked on the page is started for it (`language X<asr_text>` as a text item after
  the audio), so it writes only the text.
- **Run on: CPU / GPU** on the page for that model (kept as `asrBackend`, CPU by default). The audio encoder is on the CPU
  either way (the card: the GPU delegate rejects it); the text part where chosen. A GPU that does not start falls back to
  the CPU, and the Done line says so. Done now names the engine and where it ran ("LiteRT-LM · GPU", "llama.cpp · CPU").
- Words to expect are greyed out for it: its template has no system turn. Checked here: a system message telling it to
  write "Zorblax" changed nothing in the output.
- Engine chips: every on-device row (text, GGUF, helpers, image, upscalers, speech) has a chip naming what runs it –
  LiteRT-LM, llama.cpp, local-dream, local-dream DiT, or the Anima engine – with a line on where it runs when held
  (`engineOf` in ondevice.js).

**Checked here (computer, CPU, 4 threads, LiteRT-LM 0.20.1's Python package, the same .litertlm):** the 17.4 s test
clip word for word in 7.1–8.2 s (the llama.cpp 1.7B Q8 took 10.6 s on this machine at its fastest); a forced language
gives the text alone, the same words; the meeting and noisy versions of the clip right. Not run here: the GPU, and
LiteRT-LM's Android library (the card tested 0.17–0.19.2; the app has 0.20.1).

**Not done:** the 0.6B `.litertlm` needs LiteRT-LM's "Omni" runtime, not in the Android library yet; the NPU builds per
Snapdragon (5 s windows, a separate LiteRT NPU API) are a bigger job, left for later.

**Tests:** asr_test: `tidy`. unit: the LiteRT model (one file, pinned, runtime litert), the CPU/GPU choice cleaned,
`engineOf` for every on-device model (engineof.test.js). e2e (transcribe.spec.js): three Qwen models with their engine
chips, the Speech tab and the text list chips; with the LiteRT model: Run on shown, words greyed and not sent, GPU
reaches the engine, a GPU fallback said, llama.cpp's model still sends its words and runs on the CPU.

**Not tested on the phone.**

**Gate (424):** lint 0; unit 2048 passed; e2e 610 passed, 1 skipped, none failed. scripts/test-llama-host.sh: asr_test
passed. The Java and the JNI compile (gradle, and asr_jni.cpp checked against the JDK's headers).

## 425. Speech models on the Snapdragon NPU: llama.cpp's Hexagon backend

**Asked:** "could we do it like the image models where we rebuild it?" – then "yes B": turn on llama.cpp's own Snapdragon
NPU backend rather than compile each speech model for one chip.

**What changed:**
- `scripts/fetch-hexagon.sh` copies Qualcomm's Hexagon SDK 6.7 out of Qualcomm's public build image (the one
  llama.cpp's Snapdragon guide uses), pinned by digest, into `cpp/hexagon-sdk/` (git-ignored, like the QNN headers).
  CI runs it. Without it the app builds as before, with no NPU, and a warning.
- CMakeLists.txt: with the SDK, `GGML_HEXAGON` is on. The backend is a library of its own name,
  `libchronicle_npu_hexagon.so`, so the start does not load it (as with the GPU's OpenCL backend). Its NPU-side
  libraries for Hexagon v73, v75, v79, v81 and v85 (8 Gen 2, 8 Gen 3, 8 Elite, 8 Elite Gen 5, and the next) go next to
  it, about 9 MB in all; build.gradle keeps the ARM strip off them (they are Hexagon programs). The manifest asks for
  the phone's `libcdsprpc.so` (the NPU driver), not required.
- llama_engine.cpp: `npu_device()` loads it the first time a speech model asks, and gives the NPU device or why there is
  none. The chat GPU choice now skips the NPU (it calls itself a GPU too), so a chat set to the GPU still gets the Adreno.
- asr_engine.cpp: `load(…, device)` puts the text model and the audio encoder on the NPU; if that fails, the CPU, with
  why. The figures now say where it ran (`"backend"`).
- Transcribe page: **Run on** for every speech model – llama.cpp's: CPU or "NPU (experimental)"; LiteRT-LM's: CPU or
  GPU. Kept per engine (`asrBackendLlama`, `asrBackend`). Done says "llama.cpp · NPU", or "The CPU ran it: <why>".
- scripts/check-engines.sh fails a release without the NPU libraries (`ALLOW_NO_NPU=1` to skip).

**Why this way:** no model is rebuilt: the same GGUF files run, so Qwen's two and all 12 language models get the NPU,
and the 8-bit (Q8_0) weights they use are a type the backend runs. Compiling a model ahead for one chip (as the image
models are) would be a build per model and per chip.

**Limits:** llama.cpp calls this backend experimental. Operations it cannot do run on the CPU, which costs copies – how
much of Qwen3-ASR's audio encoder stays on the CPU is not known until it runs. Nothing here could run it: there is no
NPU on this computer. Only the build and the packing were checked.

**Tests:** unit: llama.cpp models offer CPU/NPU, LiteRT-LM's CPU/GPU, choices cleaned per model. e2e: NPU reaches the
engine, the choice is kept after a reload, a fallback says why; the LiteRT test now reads both engines' choices.
asr_test (computer, CPU): the 0.6B transcribes as before and reports `"backend":"cpu"`. The APK has the backend and
the five NPU-side libraries (Hexagon ELF files).

**Not tested on the phone.**

**Gate (425):** lint 0; unit 2049 passed; e2e 608 passed, 1 skipped, 3 failed: ccdelete:45, ccgoon:60, perf:192 (Claude
Code chat timing tests), all 3 passed when run again. scripts/test-llama-host.sh passed. The APK builds with the
Hexagon SDK.

## 426. Qwen3-ASR 0.6B on the 8 Elite's NPU: LiteRT's graph built for that chip

**Asked:** "you mentioned earlier there some that are not done, do those too" – from decision 424: the 0.6B LiteRT
model, and running speech on the Snapdragon NPU through LiteRT.

**What changed:**
- A new speech model, **Qwen3-ASR 0.6B · 8 Elite NPU**: litert-community's standalone graph for the SM8750
  (`qwen3_asr_0.6b_5s_f32_Qualcomm_SM8750.tflite`, 1.9 GB, pinned) and Qwen's `vocab.json`. Only on an 8 Elite
  (`npuOnly`, as the NPU image models), and it runs on the NPU only: Run on shows "NPU", nothing to choose. Its chip says
  "LiteRT".
- `libasr_npu.so` (cpp/asr_npu): a program of its own, as the Anima engine is. It opens LiteRT (`libLiteRt.so`, already
  in the app with LiteRT-LM) at run time, and LiteRT's Qualcomm dispatch (`litert-npu-runtime-qualcomm` 2.4.1, new) runs
  the graph with Qualcomm's QNN 2.51 runtime from `assets/ldrt`, as the image engines do. The graph has two parts:
  `encode` (5 s of audio as Whisper's 128 × 500 log-mel → 70 embeddings) and `decode` (embeddings, 64 tokens, a causal
  mask → the next token's scores). `decode` keeps nothing between steps, so every token runs it again, at most 64 per
  5 seconds. The engine works out the log-mel, the prompt ("language X<asr_text>" when a language is asked) and the
  mask, and turns tokens back to bytes with the vocabulary; it answers each piece as hex, so a cut character reaches the
  app unchanged.
- AsrPlugin `runNpu`: the same cutting, volume, silence and repeat rules as the other engines (asr_jni.cpp), with pieces
  of about 4 seconds (5 at most: the graph's window). Stop ends the process. If the NPU will not load it, the error says
  so; there is no CPU fallback (the graph is the NPU's only), and the llama.cpp 0.6B runs anywhere.
- The NPU runtime's copy to internal storage (LocalDreamPlugin) is now static, so both engines share one copy.
- check-engines.sh: a release needs `libasr_npu.so`, `libLiteRt.so` and `libLiteRtDispatch_Qualcomm.so`.

**What was not done, and why:** the 0.6B's `.litertlm` (CPU/GPU) needs LiteRT-LM's Omni engine, which is C++ only and
not in the Android library the app uses (0.20.1); building Omni for Android is a project of its own. The 0.6B already
runs on the CPU (and the NPU, decision 425) through llama.cpp. The standalone CPU graph (`_i8.tflite`) was tried: it
works, but the stateless decode makes it about 0.16 s a token on a computer's 4 cores – slower than llama.cpp – so it is
not offered.

**How it was checked:** the engine, built on this computer, ran the 0.6B's CPU graph (`_i8.tflite`) with LiteRT 2.4.1
(pip `ai-edge-litert`, CPU): the 17.4 s test clip in four 5 s pieces came out word for word as the Python reference, a
forced language too. asr_npu_test checks the log-mel against numpy's Whisper features, the prompt tokens, the mask and
the byte-level detokenizer. The 8 Elite graph was downloaded (its SHA-256 matches the pinned one): its two parts take
and give the same shapes as the CPU graph's. It needs the NPU, so nothing here could run it: on this computer the
engine loads it and stops at the first run with "the NPU could not run the model's encode graph" (LiteRT loads the
NPU's part on the first run), which is what a phone without that NPU will say.

**Not tested on the phone.**

**Gate (426):** lint 0; unit 2050 passed; e2e 609 passed, 1 skipped, 3 failed: ccunsent:132, ccidle:87, perf:192 (Claude
Code chat timing tests, run while a 1.9 GB download was going); perf:192 passed when run again, the other two failed
again alone, then passed on the next run. scripts/test-llama-host.sh passed (asr_npu_test too). The APK builds; it
carries libasr_npu.so, LiteRT's Qualcomm dispatch, and the decision 425 NPU-side libraries now byte for byte as built
(not stripped); check-engines passes.

## 427. GGUF chat models can run on the NPU (experimental)

**Asked:** after the NPU for speech (425, 426): does the NPU help text models too? Yes for the GGUF chat models, through
the same llama.cpp Hexagon backend 425 built; "go ahead".

**What changed:**
- A GGUF's ⚙ › Runs on gains "NPU (Snapdragon, experimental), else the CPU". The engine (`llama_engine.cpp`) takes
  `npu` as it takes `gpu`: it loads the Hexagon backend (`libchronicle_npu_hexagon.so`, 425) and puts the model on the
  HTP device; with no NPU, a model too big for it, or a load that fails, it runs on the CPU and says why
  ("cpu (…)"), as the GPU does. `nativeLoad` takes 0/1/2 (CPU/GPU/NPU) in place of a GPU flag.
- The Hexagon backend runs Q4_0, Q8_0, MXFP4 and the K-quants (Q4_K, Q5_K, Q6_K); other parts of a model stay on the
  CPU, as on the GPU. Its KV cache may be Q8 there (as the GPU's).
- No helper model (MTP/draft) on the NPU: the helper stays a GPU-and-CPU thing; the NPU's threads default to the big
  cores (the CPU still does the sampling and the parts the NPU will not).
- Crashes: the GPU's "closed the app" guard (341/345) is kept per device: a model that closed the app on the NPU runs on
  the CPU next, its ⚙ says so (with what Android said) and offers "Try the NPU again"; its record (`npuCrashed`, Java
  key `npu:<name>`) is apart from the GPU's, so one does not clear or block the other.
- ⚡ Speed test on a model set to the NPU measures the CPU first, then the NPU, and says how much faster the NPU reads a
  long chat; threads are measured per device. The badge, the summary, the line under a reply and "In memory" say NPU.

**Why experimental:** the Hexagon backend in llama.cpp is young; it mostly helps reading the prompt (prefill), heat and
a free CPU, and writing may be no faster than the CPU's. The speed test says which is better on the phone.

**How it was checked:** unit tests (sent with `backend: 'npu'`, measured against the CPU, threads its own, no helper),
an e2e test (the option, badge, in-memory line, the fallback toast, the NPU crash note and Try the NPU again, apart from
the GPU's), and the host engine test (`npu` on a computer with no NPU runs on the CPU with the reason).

**Not tested on the phone.**

**Gate (427):** lint 0; unit 2052 passed; e2e 610 passed, 1 skipped, 3 failed: ccidle:87, ccretry:46, perf:192 (Claude
Code chat timing tests); all 3 passed when run again. scripts/test-llama-host.sh with a small GGUF passed, the NPU
fallback check too.

## 428. The NPU tuned for chat models (from a review with another model)

**Asked:** "exchange ideas with fable see if it can further optimize", then "do what you recommend". A second model read
the NPU chat path (427) and llama.cpp's Hexagon backend; its points were checked against the code before any was taken.

**What changed:**
- **Big models split across NPU sessions.** One Hexagon session maps about 3.5 GB of weights; a bigger model had its
  weights mapped and unmapped while it ran (the backend's README, "Single-Device Mode"). The engine now sets
  `GGML_HEXAGON_DEVICES=4` before the backend loads (kept if set from outside) and gives a model one session per 2.5 GB
  of file (`npu_sessions_for`), so a 9B at 5.5 GB is split by layers across three ("Layer-Split Mode"). A session opens
  only when a model is put on it, so a small model still uses one. If the split will not load (a phone that will not
  open another session), it tries one session, then the CPU. The line says "npu (Hexagon, 3 sessions)".
- **8-bit context memory on the NPU always.** It had the GPU's rule (16 bits up to 4096 tokens), but the NPU's fast
  attention (8-bit HMX, htp-kparams.cpp) takes only an 8-bit memory; the memory is also half the size. A model that will
  not take it gets 16 bits, as anywhere.
- **Fewer CPU threads on the NPU.** The CPU mostly waits for the NPU, so the GPU's default (2) and the speed test's
  1, 2 and 4 are used there; the chat is read with the same count (it was all 8 fast cores). A model that falls back to
  the CPU reads with every fast core, as before.
- The Runs on hint says Q4_0 files run fastest on the NPU too (K-quants miss its fastest matmul on some widths).

**Checked and not taken:**
- A warm-up step at load: the backend already lays the weights out when the context is made (graph_optimize during
  the reserve), and the engine's load check (`common_context_can_seq_rm`) already runs two tokens through the model.
- Saved for when the speed test has NPU numbers from a phone:
  - more guesses per step on the NPU (a batch of up to 32 costs about one token there);
  - the power mode (`sustained_high_performance` vs the default `burst`);
  - the batch size.
- The review named `GGML_HEXAGON_DEVICES` correctly (`NDEV` is the old, deprecated name).

**How it was checked:**
- The host engine test checks the session count (1 GB → 1, 2.6 GB → 2, 5.5 GB → 3, never more than there are) and the
  NPU falling back to the CPU.
- The unit test checks the NPU's thread sweep (1, 2, 4).
- The rest needs the NPU.

**Not tested on the phone.**

**Gate (428):** lint 0; unit 2052 passed; e2e 612 passed, 1 skipped, 1 failed: perf:192 (Claude Code timing test,
while the host engine test was building alongside), passed when run again. scripts/test-llama-host.sh with a small GGUF
passed (the session counts too).

## 429. The NPU's sums, Let it go in the model picker, a file's own quant, and what the NPU leaves to the CPU

**Asked:** the speed test on the phone (Gemma 4 E2B on the NPU: 25.6 tokens/s writing against the CPU's 18.6, reading
33× as fast; "36 pieces"); then "it was thinking and it is failing? Non thinking works" (a thinking reply ended after
`<|channel>`, 1 token, "empty reply – trying again"); then "add let go here for local models" (the model picker's Local
list).

**What was found:** the same file (huihui-ai's abliterated Gemma 4 E2B, Q4_K), run here on the CPU with the same
engine, thinks and answers ("<|channel>thought … <channel|>Hello! How can I help you today?"): with guesses from the
chat, with an 8-bit memory, with and without a thinking budget. Its template opens the thought as Google's does. So the
fault is the NPU's arithmetic: by default llama.cpp's Hexagon backend does its matmuls in 8 bits (one scale per 2048
values) and keeps the values in between in 16 bits (`GGML_HEXAGON_OPLOWER=1`); Gemma is trained in bfloat16 and has
large activations, which overflow 16 bits. The backend's README gives the step-downs for this.

**What changed:**
- **The NPU's sums** (Models sheet, under "Keep a model loaded"; shown once a model is set to the NPU):
  - **Careful** (the new default): in-between values in 32 bits, and large values spread out before the 8-bit matmul
    (`OPLOWER=0`, `MM_FWHT=1`);
  - **Fastest**: the backend's own default;
  - **Most exact**: 16-bit matmul and attention (`MM_SELECT=2`, `FA_SELECT=2`, `OPLOWER=0`).

  The backend reads these once, when it loads in the app's process, so LlamaPlugin sets them just before
  (`applyNpuMath`), keeps the choice for the speech models (which share the backend), and says which one the NPU took.
  A change counts from the next app start, and the sheet says so. The speed test names the sums it measured with.
- **Let it go** in the model picker's Local list: "In memory: <model>" and Let it go, as in the Models sheet; the list
  follows the model in memory.
- **A file's own quant:** `quantOf` takes the last quant in a file name, so "…-qat-q4_0-…-Q4_K.gguf" is Q4_K, not Q4_0.
  A model added before says its own again.
- **What the NPU leaves to the CPU:** with a stub session, llama.cpp's own NPU check (`htp_kparams_check`) was run here
  on every op of Gemma 4 E2B's graph, as the NPU would hold its weights: it takes all of them. So the 36 pieces come from
  elsewhere: what the scheduler puts on the CPU (weights it keeps there, such as the per-layer embeddings). While an NPU
  model's context is made, the engine now turns on the scheduler's own account (`GGML_SCHED_DEBUG=1`) and keeps what the
  CPU's pieces take and give back (`split_summary`, "cpuParts"). The speed test shows it after the pieces line, so the
  next run on the phone says where the time goes.

**How it was checked:**
- The CPU runs above.
- The NPU op check: 1241 ops, none refused, both for writing and for reading 64 tokens.
- The host engine test: `split_summary` parses the scheduler's lines, whose format was checked against a real run.
- Unit tests: the sums named in the speed test, the CPU's part in the speed test, and the file's quant (also for a model
  added before).
- The e2e test: the sums sent (careful), changed to fastest, the note while the NPU still uses careful, and the new
  choice sent; Let it go in the picker, and the next reply loading the model again.

**Not tested on the phone:** whether Careful fixes Gemma's thinking on the NPU, and what it costs in speed. If it does
not, Most exact is the next try.

**Gate (429):** lint 0; unit 2052 passed; e2e 607 passed, 1 skipped, 6 failed: ccgoon:111, ccidle:87, ccresume:61,
ccroleplay:104, ccunsent:132, perf:276 (Claude Code chat timing tests); all 6 passed when run again. The gguf e2e file
passed alone. scripts/test-llama-host.sh with a small GGUF passed (split_summary too).

## 430. Pictures from the phone in a character's greetings and description

**Asked:** when the Persona Maker writes a roleplay character's greetings or description, it should be able to put
pictures in them, to show later. The pictures are files on the phone, not on the web.

**Before:** only the avatar could be a file (`image_path`). A greeting showed web pictures (`![](https://…)`) and
pictures drawn on the phone (`![…](imagine: …)`), but a path to a file on the phone showed nothing.

**What it does now:**
- **The tools:** `save_character`, `edit_persona` and `save_persona` look for pictures in the texts a person reads:
  - the card's description, personality, scenario, first message, example dialogue, creator's notes and extra
    greetings;
  - for a chat persona, its description, greeting and extra greetings.
  A picture is markdown `![caption](path)`, or `<img src="path">` in a designed HTML text. The path is any path
  `image_path` takes: a workspace path, `/phone/<path>`, or a shell path.
- **Keeping the picture:** each file is read before the user is asked, as `image_path` reads one (scaled to about
  1600 px). The approval names the pictures. Once the user agrees, each picture is kept in the app's picture store
  (`art`, key `cardpic.<hash>`, a SHA-256 of the picture, so the same picture is kept once). The text then points at
  `card-pic:<hash>`. So the picture stays when the file is moved or deleted, and it goes with backups, which carry
  every art key.
- **A file that cannot be read:** the call fails before the user is asked. The error names every such path, so the
  model can fix the path or leave the picture out. Nothing is kept half.
- **Edits:** `edit_persona` reads only the fields that changed, so an old text with a path that never worked does not
  block an unrelated change.
- **Showing it:** `card-pic:` pictures show in the chat (the greeting) and on the character's page (description,
  greetings). They are drawn from the store when the text is shown (`hydrateRich`); a markdown picture becomes an
  `<img data-card-pic>`, because the sanitizer would drop an unknown kind of address. A picture no longer kept shows a
  note with its caption.
- **What the model reads:** every prompt (`apiMessages`, and Claude Code's earlier turns) gets
  `[picture: caption]` instead. The model cannot see the picture, and the address means nothing to it. The short
  description in the character list gets the same note.
- **Storage:** Settings › Storage lists the pictures under character art, with the character whose texts show them.
  One that no character shows any more can be deleted there.

**Not done:** exporting a character as a card file keeps the `card-pic:` addresses. Another app (or Chronicle on
another phone, without a backup) cannot show them. A Chronicle backup carries them.

**How it was checked:**
- Unit tests (cardpics.test.js):
  - finding local pictures, but not web, drawn or already kept ones;
  - the same picture under two paths kept once;
  - markdown and HTML forms;
  - every unreadable path named, and nothing asked or kept;
  - `edit_persona` reading only the pictures it adds;
  - a declined change keeping nothing;
  - `save_persona`'s description;
  - the note the model reads.
- The e2e test (cardpics.spec.js), with a kept picture in the store:
  - the character's page shows it;
  - a missing one shows its note;
  - the greeting in the chat shows it;
  - the request to the model has `[picture: …]` and no `card-pic:`.

**Not tested on the phone:** the Persona Maker writing such a greeting with a real model, and a picture from
`/phone/…` (that path is read by the same code as `image_path`, which works on the phone).

**Gate (430):** lint 0; unit 2060 passed; e2e 612 passed, 1 skipped, 2 failed: ccidle:87 and perf:192 (Claude Code
timing tests). Both passed when run again. scripts/test-llama-host.sh with a small GGUF passed.

## 431. A reference picture's style, for the pictures drawn in roleplay

**Asked:** when the user sends a picture while making a persona, the Persona Maker should read the picture's settings
(how it was drawn: style, prompt). When it has none, it should work out the picture's style. Then pictures drawn in
roleplay can use that style.

**Before:** the look had appearance words, model, LoRAs, seed, shape and size. It had no style that applies to the
whole chat. The words went only into pictures that named the character, and a scene got none of the look. The Persona
Maker could neither read a picture's settings nor set a look.

**What it does now:**
- **Reading the settings (`src/picmeta.js`, `pictureSettings`):**
  - PNG text:
    - "parameters": A1111, Forge, SD.Next and Chronicle's own pictures, through the Image Studio's `parseParams`;
      Fooocus as JSON;
    - "prompt": ComfyUI's graph. Read: the sampler's positive and negative text, followed through linked text nodes
      and passed-on conditioning; the checkpoint or UNET; LoRA loaders; seed, steps, CFG and sampler; the empty
      latent's size;
    - "Comment": NovelAI;
    - "invokeai_metadata": InvokeAI.
  - JPEG and WebP: the EXIF user comment, where A1111 and Civitai write the same text. Both UTF-16 byte orders are
    read.
  - `<lora:name:w>` tags are taken out of an A1111 prompt into the LoRA list.
  - All of it is bounded, and a broken part is skipped: pictures are untrusted input.
- **Which picture is read:** the file as it was sent. A picture attached to a chat is kept, byte for byte, in the
  chat's files (`msg.imagePaths`); the model sees only a smaller copy without the settings. The tool context gives that
  path (`userImagePath`). A file path (`image_path`) is read the same way: a workspace path, `/phone/…`, or a shell
  path.
- **The tool `picture_settings`:**
  - **With settings:** it gives the prompt, the negative prompt, the model, the LoRAs, the seed and the rest. It says
    which model and LoRAs this phone has: names are matched loosely ("animagineXL_v31.safetensors" =
    "Animagine XL v3.1"). It lists the phone's models and LoRAs, and says what to keep in the look: style words in
    `style`, the character's features in `appearance`.
  - **Without settings:**
    - a model that saw the picture (sent in this chat) is asked to write its art style;
    - a file it has not seen is shown to it;
    - a model that cannot see pictures gets the style from the chat's vision helper (`describeImages`), asked for the
      art style only, as image-model words.
- **The look's art style (`look.style`):** a new field in the look and in the character editor ("Art style"). It goes
  first into every picture of a chat with that character: scenes, photos, and pictures they are not in.
  - Its model and LoRAs come with it, unless the person named first has their own.
  - The first one with a style is used: the chat's character before your persona.
  - Expression portraits and the look's test picture use it too.
  - A look without a style draws as before.
- **The tools set the look:** `look` on save_character, edit_persona and save_persona:
  - appearance, style, negative, model, loras, seed, shape, size;
  - only the fields given change, and "" clears one;
  - a model or LoRA must be one this phone has, else an error lists what it has;
  - the approval names the fields and shows the style and appearance;
  - read_persona shows the look.
  - Fixed on the way: edit_persona with only `image_path` was refused as "nothing to change".

**How it was checked:**
- Unit tests (picmeta.test.js), each on real byte layouts:
  - A1111 in a PNG, and in JPEG and WebP EXIF (both byte orders);
  - a ComfyUI graph with a linked text node, a LoRA and a size;
  - NovelAI and InvokeAI;
  - no settings, and broken files;
  - name matching;
  - the style in a picture, a scene, an expression portrait, and when someone named brings their own model;
  - the tool reading the file as sent (not the copy), with what the phone has;
  - the paths without settings: a model that saw it, a vision helper, a file shown to the model;
  - `look` on save_character and edit_persona, and a model or LoRA the phone lacks being refused.
- The e2e test: Art style in the character editor goes first into the picture drawn in a roleplay.

**Not tested on the phone:**
- a real reference picture from the user;
- the Persona Maker choosing what to keep;
- how much the style changes what the phone's model draws.

A model the phone does not have (most pictures from a PC) can't be used; only its words carry over.

**Gate (431):** lint 0; unit 2070 passed; e2e 612 passed, 1 skipped, 3 failed: ccmodels:157, ccmodels:192 and
ccswitchtools:7. The two ccmodels tests passed when run again. ccswitchtools fails about 2 runs in 5, also on the commit
before (checked with `--repeat-each 5` on both). scripts/test-llama-host.sh with a small GGUF passed.

## 432. Tool guidance that changed reaches chats that loaded the tools before

**Asked:** after 431, an older chat could not use the new art style field: "maybe still using the old tool".

**Why:** the definitions of a chat's tools are made again for every message, so an older chat did have the new
arguments (`look`) and `picture_settings`. But the guidance for the persona tools is held back with them (decision 175),
and `load_tools` gives it once, in its result, when the chat first loads one of them. A chat that had loaded them kept
that old text in its history, and the new guidance never reached it: nothing told it about `picture_settings` or the
look. Its earlier `read_persona` results also had no look.

**What it does now:** each chat keeps a fingerprint of the guidance `load_tools` gave it (`conv.toolGuides`, per
section). When a message is sent, a section the chat loaded whose text has changed since (an app update) is sent once,
with that message (`toolsNote`, kept on the message so it stays the same for the prompt cache). The note says the
earlier results of those tools may be out of date, to call them again. A chat from before has no fingerprints, so it
gets the guidance of what it loaded once. That also covers a tool that was called directly without `load_tools`, which
never gave guidance. Without held-back tools (the setting off), the guidance is in the system prompt and was always
current.

**Not covered:** a Claude Code chat gets Chronicle's tools over MCP, whose list Claude Code reads when its session
starts.

**How it was checked:**
- Unit tests: a chat from before gets the guidance of what it loaded, once; a section loaded with `load_tools` is not
  sent again until its text changes.
- The e2e test: an older chat that had loaded `read_persona` gets the note with the guidance on its next message
  (`picture_settings` in it), and not on the message after; the note stays with the message it came with.

**Gate (432):** lint 0; unit 2072 passed; e2e 616 passed, 1 skipped, none failed. scripts/test-llama-host.sh with a
small GGUF passed.

## 433. The NPU back on llama.cpp's own sums, and what a GGUF was doing when the app ended

**Asked:** three screenshots: Gemma 4 E2B on LiteRT-LM (GPU, 8K) worked and drew a picture; the same model as a GGUF
(huihui-ai's Q4_K) on the NPU wrote multilingual nonsense (1.3K in, 44 out); the same GGUF on the GPU, thinking on, at
2.7K of 8.2K, showed the dots for a long time and then the app closed.

**The NPU:** before decision 429 the NPU ran the Hexagon backend's own defaults and non-thinking replies were right.
429 made "Careful" the default: `GGML_HEXAGON_MM_FWHT=1`, which the backend has off by default (it rotates blocks of 32
values in both the weights and the activations before the 8-bit matmul; for Q4_K the weights take the Q4_1 path), and
`OPLOWER=0`. The nonsense came with that change. Careful is gone: Standard (the backend's own values) is the default
again, a saved "careful" means Standard, and Most exact (16-bit matmul and attention) stays as the choice to try for
Gemma's thinking. The NPU reads these values once per app run, so the app has to be started again after the update.

**The GPU:** the cause is not known. The GPU load uses only the GPU (the NPU's devices report themselves as GPUs to
llama.cpp, and a GPU load names its device), and the OpenCL backend has Q4_K. The GPU's crash record (decision 341)
only covers the time up to the first token, so an end after the thought began was not recorded anywhere but in
Android's list of exits. Now:
- LlamaPlugin keeps a small record of what the engine is doing (`llama-state`: the model, where it runs, loading /
  reading the chat / writing / in memory, since when), written a few times a reply and removed when the model is let go.
- At the next start that record, with llama.cpp's last words, moves to `llama-ended` (the last 6), and
  `Phone.lastExits` returns it with each exit's process id.
- The error log's line for that exit (decision 406) says which model was doing what, where, for how long, and – when
  llama.cpp aborted or the engine crashed – what llama.cpp said. When the model was working, a toast says it at once,
  with Android's reason and the memory the app held.

So the next time it happens, the toast and the error log say whether Android closed the app for memory, or the engine
crashed, and while it was reading or writing.

**How it was checked:**
- Unit tests: the exit notes with the model's record (matched by process, for each phase; llama.cpp's words only with
  its abort or a native crash; the toast only while it worked); Standard named in the speed test.
- The e2e test: Standard sent by default, the two choices, the note while the NPU still uses Standard, and Most exact
  sent after it is chosen.
- The Java side compiled; it was not run on a phone.

**Not tested on the phone:** that the GGUF on the NPU is right again with Standard; the GPU crash itself; the new
records.

**Gate (433):** lint 0; unit 2073 passed; e2e 615 passed, 1 skipped, 1 failed: perf:192 (a timing test, failed in 430
too), which passed when run again alone with the gguf e2e file. scripts/test-llama-host.sh with a small GGUF passed.

## 434. A GPU crash first takes flash attention away; what stays on the CPU is not counted against the GPU or NPU

**Asked:** with 433 on the phone, two things.
- The Huihui Gemma 4 E2B GGUF (Q4_K) set to the NPU ran on the CPU: "too big for the NPU: it needs about 4.2 GB and
  the GPU has about 4.0 GB free". It thought for a long time and sent an empty reply. "so not enough ram? … gpu/cpu don't
  have this message."
- On the GPU the app closed. 433's toast and error log said: a native crash 6 s into reading the chat, the app holding
  345 MB, and llama.cpp's last words `ggml-opencl.cpp:1401: GGML_ASSERT(0) failed (after: clEnqueueNDRangeKernel
  error -54 = CL_INVALID_WORK_GROUP_SIZE)`. Decision 351 saw the same error with the Q4_0 file, so it comes from
  Gemma 4 on this GPU, not from this quant.

**The size check** (decision 309) counted the whole file against the device: the file × 1.15 + 512 MB. But llama.cpp
keeps the input tables on the CPU and reads them from the file as needed. Gemma 4's per-layer embedding table
(`per_layer_token_embd`) is 1.8 GB of this file's 3.2 GB. The token table stays on the device as the output table,
unless the model has its own. The check now leaves out what stays on the CPU (`cpu_kept_bytes`, read from the GGUF's
header), so this model needs about 2.1 GB, not 4.2 GB. The message names what was short (the phone's free memory, the
NPU's or the GPU's – the NPU's said "the GPU"), and says that closing other apps or an image model frees some. The CPU
has no such check: it reads the file as needed.

**The GPU crash.** -54 means the driver refused the shape of a job llama.cpp sent. The job is not named. The
likeliest: the OpenCL flash attention for Gemma 4's 512-wide heads, which has its own kernels and work sizes for
reading a chat (and for long chats, a split kernel). Short prompts take another path, which fits the crash coming while
a 2.7K chat was read. The vendored llama.cpp is not changed. Instead:
- **A GPU crash first takes flash attention away:** the next load on the GPU has it off, with a 16-bit memory (8 bits
  need flash attention). The backend line and a toast say so. A crash without it too sends the model to the CPU, as
  before. Try the GPU again clears both.
- A model already on the CPU after a GPU crash (every one before this version) gets the GPU without flash attention
  from Try the GPU again; if it was already without it, with it again.
- The speed test's flash attention line says why it is off.
- **A crash after the first token counts too.** The GPU's marker goes at the first token (decision 341), so a crash
  later in the reply was never put down to the GPU. 433's record of what the engine was doing now covers it: an end of
  the app while the model was writing on the GPU or the NPU counts when Android recorded a crash or llama.cpp aborted.
  An end for memory, or with no record, does not.

**How it was checked:**
- Host engine test: `cpu_kept_bytes` on small GGUFs (none; the per-layer table; with its own output table, the token
  table too; a file that cannot be read). For this Q4_K file: per-layer table 1.79 GB, no output table, so 2.1 GB is
  needed.
- JVM test: the backend line without flash attention.
- The Java side compiled.

**Not tested on the phone:** whether flash attention is what the driver refused (if the GPU crashes again without it,
the model goes to the CPU and the error log says so); the NPU and GPU loading this model with the new size check.
- The crash toast and error log name the model as the list does, not by its file (`hf-6bc1f421ba87.gguf`).

**Gate (434):** lint 0; unit 2073 passed; e2e 615 passed, 1 skipped, 1 failed: perf:192 (a timing test that failed in the
full runs of 430 and 433 too), which passed when run again alone with the gguf e2e file. After the model-name change:
lint 0, unit 2073 passed, perf:192 and the gguf file passed. scripts/test-llama-host.sh with a small GGUF passed
(`cpu_kept_bytes` too); GpuExitTest (JVM) passed.

## 435. make_image uses the CFG, steps, sampler and size a chat model asks for

**Asked:** "The agent can send cfg value but the image gen follows what cfg value is set in the image studio. Check
what other values are not changing."

**Found:** for a model with its own defaults (Anima, Anima Turbo, the fast SDXL builds, Z-Image/FLUX), a chat's
picture dropped what the chat model asked for and used the Image Studio's setting for that model, without a word
(decisions 298 and 365 wrote this down for quality and Turbo CFG). Not used:
- **CFG** – the Studio's;
- **quality** (steps) – the Studio's;
- **sampler** – the Studio's; and the tool listed only the SD samplers, so ER-SDE and Res multistep (Anima Turbo,
  decision 362) could not be asked for at all;
- **size** – one the model does not make gave the Studio's size, though the tool says the nearest is used;
- **steps** for a model made for a few counts – a count it does not take gave its default, not the nearest.

Seed, shape, negative, the start picture, change, the mask, the model and the LoRAs were used as asked.

**Now** (`chatImageAsk`):
- CFG, sampler and steps are used as asked wherever the model has them.
- A new `steps` argument gives an exact count (the nearest the model takes, for one made for a few). The `quality`
  presets (12–50) stay for the usual models; a model made for its own few counts keeps the Studio's, and the result
  says to give `steps`.
- Z-Image/FLUX keep their own CFG and sampler (their engine has no other), and a sampler a model does not have is the
  Studio's.
- A size the model does not make is the nearest it does.
- Whatever was not used as asked is said in the tool's result ("Not used as asked: …"), with why and what was used.
- The tool's description lists, per model, what it is set to in the Studio (what a picture gets for what is left
  out), the step counts and samplers it takes, and its sizes. The CFG argument says the fast and Turbo models are made
  for 1 (the old "default 7.5" made chat models send 7.5).

The Image Studio's own pictures are unchanged. Roleplay pictures get the nearest size too.

**How it was checked:**
- Unit tests: `chatImageAsk` (a Turbo model takes CFG, sampler and steps; what it cannot take is said; a usual model
  takes the quality preset; Z-Image keeps its own); the per-model settings line in the description.
- The e2e test: a chat picture with an Anima Turbo model draws with CFG 2.5, ER-SDE and the nearest step count, and the
  result says so; a quality preset, a sampler it lacks and a size it does not make are said and not used; the
  description shows each model's settings.

**Gate (435):** lint 0; unit 2076 passed, 1 failed – the make_image unit test, which expected the preset's count as
`steps` (the tool now sends it as `quality`); fixed, and its file passes (13). e2e 614 passed, 1 skipped, 2 failed:
ccswitchtools:7 (flaky before, decision 431) and perf:192 (a timing test); both passed when run again alone.

## 436. A mixture-of-experts GGUF bigger than the RAM runs from storage

**Asked:** after the TensorFold posts (a 35B-A3B model running on a phone by reading its experts from storage), the
user agreed to look into large mixture-of-experts GGUFs on the CPU.

**Found:**
- The app refused them. A model from Hugging Face needed `1.2 × file + 1.2 GB` of RAM (`ramFor`), so an 18.6 GB
  Qwen3-30B-A3B Q4_K_M asked for 24 GB and was marked "too big for this phone".
- llama.cpp maps the file. A mixture of experts uses only part of its weights for each token (3 of 30 billion for
  30B-A3B). When the file is bigger than the RAM, the kernel drops pages and reads the experts back as tokens need
  them.
- On the phone, that does not happen today. llama.cpp's CPU repacking (the faster layout for ARM's int8 sums, for
  Q4_0, Q4_K, IQ4_NL, Q8_0…) copies every weight it can into ordinary memory, the 3-D expert tables too
  (`MUL_MAT_ID`). The file is then held in memory whole, and a file bigger than the RAM fails or is killed.
- This host's default test build (no AVX2) does not repack, so the first measurements streamed fine. A native AVX2
  build does repack, as the phone would.

**Measured** on the host (4 cores), OLMoE-1B-7B Q4_K_M (4.2 GB, 64 experts, 8 used per token), cold page cache, a
memory-limited cgroup (page cache counted), `engine_test <file> stream 4 [ram GB]`:

| Build, limit | Load | Writing |
|---|---|---|
| default, no limit | 3.9 s | 3.6–3.9 tok/s |
| default, 2.5 GB | 15.5 s | 2.1–2.6 tok/s |
| default, 1.5 GB | 4.1 s | 1.5 tok/s |
| native AVX2, no limit (2.9 GB repacked into memory) | 12.0 s | 18.0–19.4 tok/s |
| native AVX2, engine told 3 GB (nothing repacked, all mapped) | 2.5 s | 20.0–20.5 tok/s |
| native AVX2, 1.5 GB limit, repacking on | killed (out of memory) | – |
| native AVX2, 1.5 GB limit, from storage | 3.6 s | 2.0–2.2 tok/s |

Streaming works, and it slows as less of the file fits: with 36% of the file in memory, it ran at about 40–55% of full
speed on this machine's disk.

**Now:**
- **The app:**
  - `moeShare` finds a mixture of experts. A name like "30B-A3B" (total, then active) gives the active share (0.1).
    An expert architecture from Hugging Face's GGUF metadata (qwen3moe, olmoe, gpt-oss, deepseek, mixtral…) without
    such a name counts as 0.25.
  - `ramFor(size, share)` then asks for 2.5 times its active part kept in memory (`1.2 × file × share × 2.5 + 1.2 GB`),
    never more than the whole file. The 18.6 GB Qwen3-30B-A3B asks for 7 GB.
  - Models added before this are worked out again from their saved name and architecture.
  - The Hugging Face list says "runs from storage (slower)" for such a file. Its row carries an "experts" badge and,
    on a phone it does not fit whole, says it runs on the CPU, reads the experts from storage, and that the first
    load reads the whole file once.
- **The engine** (`runs_from_storage`):
  - On the CPU, a file bigger than the RAM holds with a 4K-token chat (the same measure: 1.2 × file + 1.2 GB, the
    RAM from the system) is loaded without the extra buffer types (`use_extra_bufts = false`). Its weights stay
    mapped from the file.
  - A model that fits is repacked as before. What it gives up is the repacked kernels' speed, which matters less than
    reading from storage.
  - The speed test says "Runs from storage: the N GB file is more than the M GB of RAM holds – …".
- The GPU and the NPU are not used for it. Their size check (decision 434) sends a file that does not fit them to the
  CPU, which is where it runs from storage.

**Not changed:** llama.cpp still reads the whole file once at load (`MAP_POPULATE`, hard-wired in the vendored
`llama-model.cpp`, which stays unmodified). On a phone's UFS storage that is some seconds per 10 GB. The pages it
reads are dropped as memory runs short.

**Not tested on a phone:**
- Android's memory behaviour with a mapped file bigger than the RAM (the low-memory killer counts mapped pages, but
  the page cache can be reclaimed).
- The phone's storage speed.
- Whether Q4_0's slower path without repacking is far behind on ARM.
- The TensorFold numbers (9–11 tok/s for a 35B-A3B on an S26 Ultra) were with Vulkan and their own expert cache, not
  llama.cpp's CPU path. Expect less here.

**How it was checked:**
- Unit tests: `moeShare` (names, architectures, a dense model, a backwards name), `ramFor` with a share, a custom
  model's `minRam` and `moe`, `whyNot` and `streamsHere` on 6, 11.2 and 32 GB phones, the suggested file, an old
  saved model worked out again, the speed test's line.
- e2e: a Qwen3-30B-A3B repo on a 7.6 GB phone. Q4_K_M is suggested and runs from storage, Q8_0 is too big, and the
  added row shows the badge and the note, with no "Not for this phone".
- Host engine test (`scripts/test-llama-host.sh`, ALL PASSED on both the default and a native build):
  `runs_from_storage` at 19/12, 3/12, 10/12, 9/12 GB and with the RAM unknown. The `stream` mode, with its RAM
  argument, gave the table above.

**Gate (436):** lint 0; unit 2078 passed. e2e 614 passed, 1 skipped, 3 failed: creator:234 (test_roleplay_reply on
Claude Code, 42.7 s), mcpstdio:5 and perf:192 (Linux timing tests). All three passed when run again alone (2.4, 2.9
and 15.3 s). Host engine test: ALL PASSED.

## 437. Engine fixes from a review of every engine (batch A)

**Asked:** "run fables to check for any engine optimizations", then "let it check other of our engines also".

**What ran:** six read-only reviews, one each for:
- the llama.cpp CPU path;
- running a mixture of experts from storage;
- the GPU and NPU;
- the Anima engine;
- the local-dream image engines;
- speech and LiteRT-LM.

No review opened the Qualcomm SDK folders. Their findings were checked against the code before anything changed. The
user picked batch A: crashes and bugs.

**Changed:**

- **The GPU crash on Gemma 4 (OpenCL -54).** In the vendored OpenCL backend, the flash-attention kernel for 512-wide
  heads in its split form runs 8 × 64 = 512 threads to a work-group.
  - That kernel is registered without the check every other attention kernel gets (`ggml_opencl_fa_kernel_fits_wg`),
    and the backend's own comment says Adreno's per-kernel limit is reported wrong.
  - It runs on steps of about 5–31 tokens:
    - one token takes the vector kernels;
    - 2–4 tokens take the direct path;
    - 32 or more take the decomposed path, which uses work-groups of 32–64.
  - Those are the steps of guessing ahead (n-gram guesses of up to 16, on by default; the helper's 4) and short
    reads. That fits both crashes: the speed test with the helper (decision 351), and the start of a reply after a long
    chat (434).
  - The engine now sets `GGML_OPENCL_FA_TUNE=512:512:8:16:1:0` before the backend loads. It turns that split kernel
    off, and those steps take its plain form (work-groups of 8). The vendored llama.cpp is unchanged.
  - Steps of other sizes, and models with other head widths, are not affected.
  - It may be slower on those steps. Whether it is the cause is only known on the phone. The retry without flash
    attention (decision 434) stays.
- **NPU sessions.** The count now leaves out what stays on the CPU (`cpu_kept_bytes`, as decision 434 did for the size
  check). A 3.2 GB Gemma 4 E2B Q4_K has about 1.4 GB on the NPU, so it gets one session, not two.
- **A failed step is said as such.** `llama_process` returning anything but 1 (no room) was reported as "the model ran
  out of room". It now says "the GPU/NPU/CPU could not work out the next word (llama.cpp error N)".
- **LiteRT-LM after a GPU crash.**
  - A model asked for the GPU that ran on the CPU, because the GPU had crashed it before, was compared with "cpu" on
    the next turn. It was released and loaded again every turn, and the whole conversation read again.
  - Now what was asked for is kept too, and the note on where it went is said on later turns as well.
  - A model set to the CPU no longer gets the GPU crash note.
- **Speech (llama.cpp, Qwen3-ASR).**
  - The context is 2048, not 4096. A piece of at most 37.5 s is about 490 audio tokens, plus at most 12 tokens a second
    and 48 of text, plus the 300-character hint.
  - Its memory is let go between pieces without writing over all of it.
  - `cut_points` took at least 5 s, so the NPU's 4-second pieces were 5 (the last up to 6.25 s, then cut again at
    5 s, mid-word). The floor is now 2 s, and the 4-second pieces fit the NPU's 5-second window.
- **Anima LoRAs in memory** are keyed by the file's full stamp (size, nanoseconds, inode), as the disk cache is. Before,
  size and whole seconds kept a LoRA replaced within the same second at the same size.
- **Models run from storage (fixing decision 436).**
  - 436's limit was the memory the model had to itself; a phone's RAM is also Android's and other apps'. `ramFor`
    with an expert share now adds 3 GB.
  - An 18.6 GB Qwen3-30B-A3B Q4_K_M asks for 10 GB, not 7: a 12 GB phone, not an 8 GB one.
  - Reading the share from the file's expert counts would need the file first (Hugging Face's API gives only the
    architecture), so names and architectures stay.

**Not changed (later batches):**
- setting aside the chat around side requests for sliding-window models (Gemma), and the 192 MB cap;
- starting image engines ahead of time, and fewer previews at 1024;
- Anima giving up one piece, not all four, for the text model;
- fetching experts as soon as they are chosen;
- the speed test's guess count measured at temperature 0;
- smaller items: batching token events, threads, the speech front end's FFT.

The flag for running out of length inside a thought was not added: the empty reply of 434 ended with a stop, not a
length.

**How it was checked:**
- Host tests:
  - `scripts/test-llama-host.sh`: the engine, `asr_test` with a new 4-second cut check, and `asr_npu_test`. ALL PASSED.
  - `scripts/test-anima-host.sh`: all passed.
- Unit tests: the new RAM figures (10 GB; refused on 8 GB, from storage on 11.2 GB).
- e2e: a 10 GB Q2_K of Qwen3-30B-A3B runs from storage on a 7.6 GB phone, and the 18.6 GB Q4_K_M is too big.

**Not tested on a phone:**
- the OpenCL setting, and whether it stops the crash;
- the NPU session count;
- LiteRT-LM after a GPU crash;
- speech on the NPU.

**Gate (437):** lint 0; unit 2078 passed. e2e 614 passed, 1 skipped, 3 failed: ccstop:60, mcpstdio:5 and perf:192 (Claude
Code and Linux timing tests). All three passed when run again alone (2.4, 2.9 and 15.5 s). Host tests: llama ALL PASSED,
Anima all passed.

## 438. Side requests keep the chat for sliding-window models; the set-aside cap follows free memory

**Asked:** batch B of the engine review (decision 437 left it for later).

**Changed:**
- A side request (a title, story memory, the scene tracker) on the model a chat is using sets the chat's place in
  memory aside and puts it back after. With a sliding-window model (Gemma) only the whole sequence can be kept
  (`seq -1`), so the chat had to be read again after each side request. Now it is set aside whole for those too.
- The cap on what is set aside was 192 MB; it is now the larger of that and a quarter of the free memory.

**How it was checked:** the host engine test asks a side request in the middle of a chat for each model and checks the
chat goes on without being read again (smol and Gemma). `scripts/test-llama-host.sh`: ALL PASSED.

**Not tested on a phone:** the time saved with Gemma 4 on a phone.

**Gate:** see 451.

## 439. The image engine starts early; fewer halfway previews at 1024

**Asked:** batch C.

**Changed:**
- Opening the Image Studio, or tapping its prompt, starts the image engine for the chosen model and size, so the first
  picture does not wait for it:
  - local-dream: the start is its own step (`startTurbo`), and it reads the width and height it is started with;
  - the Anima engine: a new `warm` op loads the pipeline (`Pipeline::warm`, `AnimaTurbo.warm()`).
- At 1024×1024 and above the halfway previews come every other step (they cost a decode each).

**How it was checked:** `scripts/test-anima-host.sh` (all passed, with the warm op); an e2e checks the studio asks the
engine to warm when it opens and when the prompt is tapped.

**Not tested on a phone:** the time saved, and the NPU's memory with an engine started early.

**Gate:** see 451.

## 440. Experts asked for ahead of use when a MoE model runs from storage; speed test guesses with the model's samplers

**Asked:** batch D: "fetching experts as soon as they are chosen" and the speed test's guess count.

**Changed:**
- **Expert prefetch.** When a mixture-of-experts GGUF runs from storage, the graph's eval callback watches each layer's
  `ffn_moe_topk` result. As soon as a layer's experts are chosen, the slices of that layer's expert weights for those
  experts are asked for from storage (`madvise(MADV_WILLNEED)`, page-aligned), so the reads overlap the other work. The
  info line says how many slices were asked for. `CHRONICLE_NO_PREFETCH` turns it off (for tests).
- **Speed test.** The runs with and without the helper (draft model) used temperature 0, which accepts more guesses than
  a chat does. They now use the model's own samplers; the threads sweep stays greedy.

**How it was checked:**
- OLMoE-1B-7B Q4_K_M (4.2 GB) on the host with a 1.5 GB memory limit (cgroup), 4 threads, two runs of three:
  - off: 2.6/2.4/2.4 and 2.1/2.2/2.3 tok/s;
  - on: 3.6/3.1/3.2 and 3.1/2.4/2.9 tok/s (117,006 slices asked for).
  - About 30% faster, 20–30% less time per reply; loading took 0.6 s longer.
- `scripts/test-llama-host.sh`: ALL PASSED. A unit test checks the speed test's samplers.

**Not changed:** a bigger batch while streaming (not measured).

**Not tested on a phone:** the gain with UFS storage and Android's page cache (the host test used a laptop SSD).

**Gate:** see 451.

## 441. Linux files keeps folder sizes

**Asked:** "Linux files takes quite a while to compute the size. Going inside folders and then back recomputes the size."

**Changed:** the sizes counted for a folder's subfolders are kept for 60 folders, by real path. Going back shows them at
once and counts again only after a minute. While a folder is counted, the summary uses its total from its parent's
count. An empty result is not kept.

**How it was checked:** lint, unit and e2e (the Linux files tests).

**Not tested on a phone:** big trees in the phone's shell.

**Gate:** see 451.

## 442. The character editor's lorebook button opens the character's own lorebook

**Asked:** "The edit character card roleplay. In here it says edit lorebooks. It goes into lorebook list. It should go to
the current lorebook of the character."

**Changed:**
- The button reads "📚 Edit “Name”…" when the character has a lorebook and opens that book; with none it reads
  "📚 Lorebooks…" and opens the list. It follows the select.
- Saving the book returns to the character editor; a book made from there is given to the character when it has none.

**How it was checked:** the e2e for the lorebook select: save closes the sheet, the select shows the new book, the button
opens it, Back goes to the list, None opens the list.

**Gate:** see 451.

## 443. A character's own expressions, written by the AI too

**Asked:** "can a persona tool create an expression list for the character?"

**Changed:**
- A character's look can list up to 12 expressions of its own besides the 8 built in: a name (letters), what to draw
  and words that show it. The portrait grid shows them; the look's "🎭 Own expressions" box takes one per line as
  `name: what to draw | word, word`. Removing one removes its picture.
- The mood of a reply is guessed with the expressions' words too, and the AI may pick them by name.
- `edit_persona` takes `look.expressions`, and `draw_portraits` (a list of moods, or `"missing"`) draws the portraits
  after the edit. It needs a character, a picture model and an appearance; what is drawn is saved one by one.

**How it was checked:** unit tests for the expressions (cleaning, cues, the mood guess, portraits of a custom mood) and
for `edit_persona` with expressions and drawing.

**Not tested on a phone:** drawing a set of portraits with an on-device model.

**Gate:** see 451.

## 444. Reasoning goes back with the tool steps it came with

**Asked:** "Muse Ember 1.1 free … Whenever it replies and uses a tool it likes to talk and repeat. Is it a harness problem
or a muse model problem?"

**Found:** a thinking model's reasoning was sent back only when the catalog named a reasoning field. For models streaming
`reasoning_content` or `reasoning` with no catalog entry, each tool step came back without its thinking, so the model
planned again from scratch and repeated what it had said. That is the harness.

**Changed:**
- The field a reply's reasoning came in is kept and used to send it back with the tool steps of that reply.
- A provider that refuses the field (a 400 naming it) gets the request again without reasoning, and the model is
  remembered for a week.

**How it was checked:** e2e: a model's tool steps get `reasoning_content` back; a provider that refuses it gets the
retry without, and the next reply's steps carry none.

**Not tested:** Muse Ember itself.

**Gate:** see 451.

## 445. Tool turns given as text read as results, and a call written as text is made

**Asked:** "subq savant 1.4 free opencode go model. Tool calls becomes unreliable as context grows."

**Found:** for providers that refuse tool turns (decision 408), earlier tool calls were written into the model's own
turns as `→ make_image({...})`. As those piled up, the model learned to write calls that way, as text.

**Changed:**
- The model's turns keep only their text; each result goes as a user message
  `[Result of your NAME call with ARGS]` and the result.
- In such a chat, a reply with no tool call whose text has `→ name({json})` for a tool it was given is turned into that
  call, and the line is taken out of the text.

**How it was checked:** unit tests for the flattening and the text calls; e2e: the flattened turns, and a model that
writes a call as text gets it made.

**Not tested:** SubQ Savant itself.

**Gate:** see 451.

## 446. Memories and other chats' notes go only when they fit the conversation

**Asked:** "Persona has memories and notes from other chats. does it send 12 memories everytime even if some memory is
unrelated? How about chat notes from other chats? those gets sent too for every message?"

**Found:** yes. Up to 12 facts went with every message (all of them when there were 12 or fewer, related or not), and up
to 8 notes from other chats (about 1,200 characters).

**Changed:** once there is a conversation, a fact or note goes when it shares a word with it or, with smart memory, is
close in meaning (similarity 0.3). The pinned ones always go, and the three best facts (two notes) of the rest, so a
new topic still has some. The limit stays 12.

**How it was checked:** unit tests for the selection.

**Gate:** see 451.

## 447. Removed "Change persona" from the + menu; a chip per provider in the model picker

**Asked:** "remove change persona here since pressing persona name on top…" and "add new sort chips (like claude chip)
whenever there is a new model. Here is beaver-net".

**Changed:**
- The + menu has no "Change persona" (the name at the top does it).
- The model picker has a chip for each of your own providers, and one for Zen, after Claude.

**How it was checked:** e2e: the Anthropic provider's chip shows its one model.

**Gate:** see 451.

## 448. The card sites' browser has navigation buttons

**Asked:** "The browse chub, botbooru, character archive… It currently is missing navigation buttons like back, refresh".

**Changed:** a bar at the bottom: back, forward (dimmed when there is nowhere to go), reload (stop while loading) and the
site's first page.

**Not tested on a phone:** the bar. The first APK build found the page-history hook written twice (the site's own
hook was already there); the bar's update moved into it, and the build passed.

**Gate:** see 451.

## 449. Transcribe audio has a button for the speech models

**Asked:** "transcribe audio it is missing a button to on device models for speech. Like image studio."

**Changed:** "📴 Models" in the Transcribe sheet's head opens the speech models.

**How it was checked:** e2e.

**Gate:** see 451.

## 450. Settings › On-device studio

**Asked:** "we need a new category name for image studio, transcribe audio in settings."

**Changed:** a group "On-device studio" with Image Studio, Transcribe audio and On-device models, before "App".

**How it was checked:** e2e.

**Gate:** see 451.

## 451. The chat menu's pictures item only where there are pictures

**Asked:** "pictures in chat button is showing for agent chat".

**Changed:** the chat menu's gallery item shows for roleplays and for chats that have pictures.

**How it was checked:** e2e: a plain chat has no gallery item.

**Gate (438–451):** lint 0; unit 2087 passed. e2e 619 passed, 1 skipped, 4 failed:
- three tests still expected what 447 changed: the + menu's four items (now three), a "Claude" chip filter that now also
  matched "Anthropic (Claude)", and the new provider chip's count (the mock provider has two models). Fixed; they pass.
- perf:192 (the Linux timing test) passed when run again alone.

Host tests: llama ALL PASSED (with the prefetch), Anima all passed (with warm).

## 452. Fixes from a review of the app (Fable)

**Asked:** "let fable find other more issues". A read-only review of the code outside the areas changed in 438–451
found these; each was checked in the code before fixing.

**Changed:**
1. **A pasted document starting with "# Title" was swallowed as a memory.** A remember line (`# text`) is now one line
   of at most 300 characters; anything longer is sent.
2. **Carry on (send with nothing typed) outside roleplay** sent the roleplay instruction ("move the story forward").
   Chats that are not roleplays or groups now get a plain one: go on with what you were doing or finish the answer,
   and say so if nothing is left; start nothing new. Its own prompt is editable (Settings › Prompts, "Send with an
   empty message (outside roleplay)"). The button's title no longer speaks of a story there. Carry on itself stays.
3. **⋮ › Compact and a typed `/compact` in a Claude Code or PC-agent chat** made Chronicle's summary with another
   model, which never reached the session. Both now send the agent's own `/compact`, as the context sheet already did.
4. **"Customized in this chat"** card text stayed when the chat moved to another character, so the new one was
   described with the old one's card. It is dropped with the change, as the chat's own system prompt already was.
5. **The context-size pickers** listed the app-wide model's maximum. This chat's picker uses the chat's model (its
   preset, character or pin), the persona editor the persona's model.
6. **Helper jobs in a Claude Code chat** – living lore, ✏️ Correct, `/polish`, lore suggestions and `/btw` – ran on the
   ordinary model (failing with no OpenCode key). They run on Claude Code like the title and story memory (decision
   400); `/btw` there is one answer without tools. The tools chip no longer says "not with this model" in such a chat.
7. **A character's page** opened twice by a double tap showed two pictures and buttons, or two characters mixed: only
   the last call fills it.
8. **Settings › Done** set a chat not started yet back to the default persona, dropping the one picked for it (and gave
   a new group a non-member). It does that now only when the default persona was changed in Settings, never for a group.
9. **A chat with no message of yours** (the character spoke first, then carry on) was named "Image". It is named after
   the character or group.
10. **"Write my next message" and `/polish`** wrote into the box of the chat you had moved to. The text becomes the
    draft of the chat it was for, and the other box is left alone.
11. **The 📁 chip** could show the previous chat's file count when its workspace loaded last: a late answer is dropped.
12. **The persona and group editors** lost what you typed on Back or a tap outside. They ask "Discard your changes?"
    (Keep editing / Discard). ✕ and Save close as before.
13. **A link the app was started with** (a reply notification, a persona shortcut) waits for the app to finish starting:
    before, the notification's chat could be not loaded yet, and a shortcut's new chat was replaced by the start's.

**Not changed:**
- Back while a reply runs still stops it (it may be how people stop a reply; a background reply goes on when you leave
  the app with Home).
- Other editors with a Save button (providers, snippets, lorebooks) have a list and an editor in one sheet, where Back
  goes to the list; they are not guarded yet.

**How it was checked:** unit (the remember line) and e2e: a pasted document is sent and a short `#` line is still
remembered; the persona editor asks only when something was typed, Keep editing keeps it; a chat carried on after a
greeting is named after the character; Settings › Done keeps a picked assistant; carry on in a plain chat gets the
plain instruction.

**Not tested on a phone:** the launch link timing, Back in the editors, and the Claude Code helper jobs.

**Gate (452):** lint 0; unit 2087 passed. e2e 624 passed, 1 skipped, 3 failed: prompts:5 counted 13 prompts on the Chats
tab and there are 14 with the new carry-on prompt (fixed); perf:192 and perf:276 (Claude Code timing tests) passed when
run again alone.

## 453. Tool kits: named sets of tools given to personas

**Asked:** "allow creating tool groups to easily assign tools per persona. Like tool group called 'coder' has necessary
tools for coding, a 'drawing' group for image gen. I can assign persona these groups an alternative way of assigning
each persona tools manually." (Also asked: how long the model list's NEW badge lasts – seven days from the refresh
that first lists the model; nothing changed.)

**Changed:**
- A **tool kit** is a name with tool groups and single tools added or taken out (the same choices as a persona's own
  tools). Kits are kept in the settings (`toolKits`, at most 30), so backups carry them.
- The persona editor's 🛠 Tools has the kits as chips. Ticking one hands the persona's tools to its kits; the list
  below then shows what they give, read-only. Unticking every kit brings back the tools picked by hand, which are
  kept.
- "＋ Save these tools as a kit" names what is picked (a name in use asks to replace that kit) and ticks it. "⚙ Kits…"
  changes a kit's tools (loads them below; save under the same name), renames or deletes one (deleting says which
  personas had it; they go back to their own tools).
- Several kits together: their groups and added tools are joined; a tool one kit takes out stays out unless another
  kit adds it by name.
- The tools a chat gets come from one place (`personaTools`), used by the tool list, the tools prompt, Claude Code's
  tools and the skills switch.
- The assistant: `read_persona` shows a persona's kits and the kits there are; `edit_persona`, `save_persona` and
  `save_character` take `tool_kits` by name (an unknown name is an error that lists the kits).

**How it was checked:** unit tests for kits (cleaning, joining kits, a removed kit); e2e: save the Research tools as a
kit, the persona gets only them; change the kit (Python added) and the persona follows; tick the kit on a second
persona and its chat gets the kit's tools.

**Not tested on a phone:** the chips and the kit menu.

**Gate (453):** lint 0; unit 2090 passed. e2e 623 passed, 1 skipped, 5 failed: ccidle:87, ccretry:46, ccswitchtools:7,
ccunsent:237 and perf:192 (Claude Code tests). All five passed when run again alone.

## 454. No "On-device models" item under Settings › On-device studio

**Asked:** "remove on device models in on device studio" (with a screenshot of the group).

**Changed:** the item added in 450 is gone; the group has Image Studio and Transcribe audio. The models are still in
Settings › Models (📴 On-device models), the model picker's 📴 Local, and the Image Studio's and Transcribe's own
model buttons.

**How it was checked:** the e2e for the group now expects the two items.

**Gate (454):** lint 0; unit 2089 passed, 1 failed (claudecode.test.js's install test timed out at 5 s; all 19 of that file
passed again alone). e2e 624 passed, 1 skipped, 4 failed: ccmodels:157, ccretry:46, ccunsent:254 and creator:234 (Claude
Code tests); all passed again alone, with uiphase2.

## 455. When the 8 Elite NPU speech model fails, say what LiteRT and Qualcomm's runtime said

**Asked:** a screenshot of Transcribe audio with Qwen3-ASR 0.6B · 8 Elite NPU: "Could not transcribe it: the NPU could
not run the model's encode graph (is this a Snapdragon 8 Elite?)". The phone is an 8 Elite, so the question in the message
was wrong, and the message said nothing about why.

**What the message meant:** the model loaded and was compiled for the NPU (that step has its own message), and the first
run of the encoder failed. LiteRT's own reason went only to the Android log, which the app never showed. What was ruled
out by reading LiteRT 2.4.1's Qualcomm dispatch: the DSP search path (LiteRT joins it with ";", as we do) and finding the
QNN libraries (it falls back to the app's library path). What could cause it: another engine holding the NPU (the image
engine is warmed up in the background since 439), the QNN runtime and the model's context not matching, or the DSP side
(FastRPC, the skel library) refusing it.

**Changed:**
- The engine turns on LiteRT's own logger (when the phone's LiteRT has it) and adds its last messages to the error:
  "… – LiteRT: …".
- On an error, the app adds the Android log's warnings and errors from Qualcomm's and LiteRT's parts since the run started
  (QNN, HTP, FastRPC, adsprpc, cdsp, dispatch, skel): "… – Android log: …", the last 6 lines.
- Before the NPU run, an image engine waiting on the NPU is stopped (it starts again when an image is made); the finished
  line says so.
- The run error no longer asks "is this a Snapdragon 8 Elite?" (the compile error still does, where it fits).
- The error goes to Settings › Error log too, with where it happened.

**How it was checked:** the engine built on this machine with the pip LiteRT and the CPU 0.6B model still transcribes a
test recording (CPU, and NPU falling back to the CPU graph); a broken model gives the plain error (the pip LiteRT has no
logger, so no LiteRT part, and nothing breaks). The e2e for the 8 Elite model fakes a failing run and checks the whole
message is shown and logged, and that the stopped image engine is mentioned.

**Not tested on a phone:** everything here: whether LiteRT's logger is in the phone's library, what the Android log shows
(Android lets an app read only its own log lines; the engine runs as the app, so its lines should be there), and whether
stopping the image engine is what fixes it. The next error text should say why.

**Gate (455):** lint 0; unit 2090 passed. e2e 625 passed, 1 skipped, 3 failed: ccstop:60, ccunsent:132 and ccunsent:254
(Claude Code tests, not touched here); all passed again alone. transcribe.spec 9/9.

## 456. The speech engine on the NPU gets the QNN runtime LiteRT is built for (QAIRT 2.52)

**Asked:** a screenshot of the error from 455's build. LiteRT's and the Android log's messages now said why:
"Qnn System library version 1.15.0 is mismatched. The minimum supported version is 1.16.0", then "Failed to set up QNN
manager", "Failed to allocate tensors".

**Why:** LiteRT 2.4.1's Qualcomm dispatch (`litert-npu-runtime-qualcomm`) is built against QAIRT 2.52.0.261104 (LiteRT's
`third_party/qairt/workspace.bzl` at v2.4.1), and checks the QNN System library's API version against it. The app ships
QNN 2.51 (from local-dream, decision 312), whose System library is 1.15.0; 2.52's is 1.16.0 (read from both libraries).
The model loaded and compiled because that does not need QNN yet; the first run did.

**What was not done, and why:**
- Going back to the 2.3.2 dispatch (built against QAIRT 2.50): LiteRT-LM's `libLiteRt.so` only speaks the new dispatch
  interface (`LiteRtDispatchQueryInterface`), and 2.3.2's exports only the old one (`LiteRtDispatchGetApi`).
- Moving the image engines to 2.52 too: local-dream v3 and the Anima Turbo engine are built against 2.51 and work on the
  phone; changing their runtime cannot be checked here.

**Changed:**
- `scripts/fetch-qnn-speech.sh` reads QAIRT 2.52's `libQnnHtp.so`, `libQnnSystem.so`, `libQnnHtpV79Stub.so` and
  `libQnnHtpV79Skel.so`, with Qualcomm's licence and notice, out of Qualcomm's public SDK zip (range requests, like
  `fetch-qnn.sh`), each pinned by SHA-256, into `assets/qnn252` (git-ignored; CI fetches it). About 23 MB, about 8 MB
  in the APK.
- The app copies them to their own folder on first use (and after an update), like the 2.51 runtime; the speech engine on
  the NPU uses only that folder. The image engines keep 2.51.
- `check-engines.sh` fails a build without them. THIRD_PARTY says what they are.

**How it was checked:** the 2.52 System library reports API 1.16.0 (the minimum LiteRT asks for), 2.51's 1.15.0. The
NPU model files on Hugging Face were uploaded in May 2026, so they were built with an older QAIRT, and QNN runs older
builds on a newer runtime. Java compiles; the APK has the four libraries and check-engines passes.

**Not tested on a phone:** whether the run now goes through. If something else is refused, the error will say so as in 455.

**Gate (456):** lint 0; unit 2090 passed. e2e 627 passed, 1 skipped, 1 failed: ccmodels:157 (a Claude Code test, not
touched here); it passed again alone.

## 457. Reading a recording: say how fast, and take the decoder's output without waiting on it

**Asked:** "when reading audio file. Is it normal for it to be slow? like 30 seconds steps"

**What it was:** "Reading the file…" was said once per 30 s of the recording (0:30, 1:00, …), so a long recording looked
like it moved in slow jumps whatever the speed. Reading itself should be far faster than playing it. On this machine,
llama.cpp's resampler (miniaudio, linear with its strongest filter, as the app uses it) takes 16 ms for
30 s of 44.1 kHz audio. The decoding loop fed one frame in and took one out per pass, waiting up to 10 ms for a free
input slot first. A simulation of a decoder with Android's dequeue rules showed this costs about a fifth, not more: the
wait ends as soon as a slot frees.

**Changed:**
- The loop feeds every free input slot and takes every finished output without waiting, and waits (5 ms) only when
  neither moved.
- "Reading the file…" is said a few times a second, with how fast it goes: "Reading the file… 12:30 of 45:00 · 60× its
  speed".
- When reading took 2 s or more, the finished line says how long: "Reading the file took 0:12."

**How it was checked:** the simulation (old loop 520 ms, new 408 ms for about 30 s of AAC frames, a 0.3 ms decode per
frame); the resampler timing above; the e2e checks the speed while reading and the time when done. Java compiles.

**Not tested on a phone:** the real speed. If it reads at only a few times the recording's speed, the cause is outside
this loop: most likely the file coming from a cloud provider (Drive and the like stream it as it is read) or a video's
sound track. The speed shown will tell.

**Gate (457):** lint 0; unit 2090 passed. e2e 627 passed, 1 skipped, 1 failed: ccswitchtools:7 (a Claude Code test, not
touched here); it passed again alone. transcribe.spec 9/9.

## 458. Tools say what they really did; the NPU speech engine's own output kept apart

**Asked:** a screenshot of a chat agent's finding: every make_image call said "Not used as asked: size 1024 (makes 512,
768: 768 used)" while the file came out at the size asked (576×1024). "Look for other inconsistencies with tools."
Then, testing 456's build: "Could not transcribe it: Value 0.0ms of type java.lang.String cannot be converted to
JSONObject".

**The speech engine on the NPU:** QNN 2.52 now loads (456 worked), and Qualcomm's runtime prints "0.0ms" to standard
output, the stream the engine answers the app on; the app read that line as the engine's and stopped. Now the engine
keeps a copy of stdout of its own for its answers and sends stdout itself to its log; the app also passes over any line
that is not the engine's (and reads from the "{" when something came before it on the line).

**make_image's size (the agent's finding):** the tool says size is the long side; for Anima Turbo the code took it as
the Studio's size class (768 makes 768×768, 576×1024 and 1024×576), so "1024" was "not used" and "768 used", and the
picture was the 576×1024 asked. Now a chat's size is the long side of the shape asked, matched to the sizes the build
holds; the note comes only when the picture is not that, and names the size made ("size 1024 square (… makes square at
512×512, 768×768: 768×768 used)"). The tool's model list gives a Turbo model's sizes as width × height, not "512, 768";
1152 can be asked (a build with 896×1152). The shape's text no longer says ¾ for all models.

**Others found by a review of what tools say against what they do (each traced in the code):**
- make_image, Anima Turbo: CFG above 12 was reported as asked while its engine used 12 – now 12 is used and said. A
  negative prompt at CFG 1 (its default) is not used by its engine – now said.
- make_image: CFG on part of the steps (the Studio's setting) is said ("CFG 3 on the first 4 steps"); fewer steps on a
  hot phone, and an NPU build that refused (the picture made on the GPU/CPU), are said in the result, not only in a toast
  or under the picture.
- make_image with upscale: a 4× picture that could not be saved was quiet and the 1× file was named as saved – now
  said. The upscale description said "2048 px" for every picture (a 1024 one becomes 4096; over 1024 cannot be).
- read_lorebook cut a lorebook at 40 000 characters without a word, and a long result's note then called that "the full
  output" – now it is whole (a long one is saved to a file as other long results are); only past 400 000 is it cut, and
  says so.
- fetch_url read with Exa (the web build, or the user's choice) gave the start of the page again for an offset, and text
  for format links/html – now it says these cannot be used there.
- memory add said "already there" (or "nearly the same as …") for another persona's own memory – now only a memory that
  reaches where the new one would counts.
- browser content's default was 8000 characters; the tool says 6000 – now 6000.
- A LoRA asked at weight 0 is not used, but its trigger words were still added to the prompt – not now.

**How it was checked:** unit tests for the Turbo sizes (the six published sizes and a build with the 1024 class), the
weight-0 LoRA, the memory scopes and a 120-entry lorebook; the e2e for a chat's make_image with a Turbo model (the size
note, CFG 15 → 12 said, the negative at CFG 1 said, the tool's size list). The engine built on this machine still answers
on its own output (CPU graph, the pip LiteRT).

**Not tested on a phone:** the NPU run after the stray line; the Exa note (no test server for Exa).

**Gate (458):** lint 0; unit 2094 passed. e2e 624 passed, 1 skipped, 4 failed: ccgoon:26, ccidle:87, ccmodels:157 and
share:3; all passed again alone (ccgoon and ccidle on a second try). ondevice.spec and transcribe.spec pass.

## 459. A helper GGUF from a repo ("mtp-….gguf") pairs with that repo's models, not listed as a model

**Asked:** a screenshot of On-device models: "mtp-ggml-model-bf16" (164 MB, from
huihui-ai/Huihui-gemma-4-E4B-it-qat-q4_0-unquantized-abliterated-GGUF) listed as a model of its own, with Use this model,
next to the Q4_K from the same repo. "this is odd mtp model shows as a standalone model".

**Why:** the file is Gemma 4's helper (the "assistant" that guesses ahead), named as ggml-org names theirs
("mtp-gemma-4-E4B-it-Q8_0.gguf"). The app knew helpers only as the two ggml-org files it lists (decision 347); any GGUF
added from a search was a model.

**Changed:**
- A GGUF added from Hugging Face whose file name starts with "mtp-" (or "mtp_") and is under 1.5 GB is a helper: it is not
  in the model lists or the picker, and the models from the same repo use it as their helper model (before Google's,
  and whatever their kind – the engine checks it against the model, as with the others, and the speed test says when it
  did not take it).
- The model's ⚙ shows it under Helper model (on / off / as the speed test found, Delete the helper), saying it came from
  the same repo; deleting it says the repo's models then write without it.
- A repo's file list in the search marks it "helper: guesses ahead for the models here", and never suggests it.
- One already on the phone moves there by itself: it is told apart by its file name, nothing is downloaded again.
- A full model with its own head ("…-MTP-Q4_K_M.gguf") stays a model.

**How it was checked:** unit test with the two files of that repo: the helper is out of the model list, paired with the
Q4_K (before the E4B helper), on when on the phone, and not suggested.

**Not tested on a phone:** whether llama.cpp takes this BF16 helper with that model (the speed test will say).

**Gate (459):** lint 0; unit 2095 passed. e2e 626 passed, 1 skipped, 2 failed: ccdelete:45 and perf:192 (not touched
here); both passed again alone.

## 460. The NPU's memory check asks for twice what goes there; the speed test says when it ran on the CPU

**Asked:** "couldn't do a speed test with this model. App crashes." The model was huihui-ai's Gemma 4 E4B Q4_K
(4.9 GB), set to the NPU, on a 12 GB phone. The error log had two "Android closed it to free memory" entries a
minute and a half apart. The app held 3.2 GB at the first and 6.0 GB at the second, and neither said what the model
was doing. A chat with it ran on the CPU. The E2B model above it runs on the NPU, and its speed test reads 29× as fast
as the CPU.

**What was found:**
- The speed test on a model set to the NPU measures the CPU first, then loads the model again on the NPU. Since the
  CPU stage, and chats, work with this model, the NPU load is the likely point of both kills.
- The engine's check before an NPU load (`gpu_wont_fit`, decisions 309 and 434) counted what goes to the NPU ×1.15
  plus 512 MB. For this file that is about 2.7 GB there (the per-layer table, about 2.2 GB, stays on the CPU), so it
  asked for about 3.6 GB free and passed.
- The NPU takes more than its weights. They are laid out again for it in memory shared with the NPU, while the file is
  read through the app's own mapping, and up to four sessions with their work buffers sit beside them. How much more
  could not be measured here.
- Why the error log said nothing about the model: every load first lets go of the model, and that deletes the record
  of what the engine is doing (decision 433). A new "loading" record was written only when the model's name changed.
  A load of the same model on another device (the speed test's CPU-then-NPU, or a setting changed) therefore had no
  record.
- After a second memory kill in a row while loading on the NPU, the model is kept off the NPU (decision 345). That is
  why the next chat ran on the CPU.

**Changed:**
- **NPU check** (`device_need_bytes`): before an NPU load the phone must have free twice what goes there plus 1 GB.
  - The 3.2 GB E2B (1.4 GB on the NPU) needs 3.8 GB.
  - This E4B needs about 6.4 GB, so on a 12 GB phone it runs on the CPU. The line says "too big for the NPU: it
    needs about 6.4 GB and the phone has about X GB free now".
  - The GPU's check is unchanged.
  - The factor comes from these two models on this one phone: it lets the one that ran through and stops the one that
    did not.
- **The "loading" record is written for every load**, after the old model is let go, with the device it loads on.
  An end of the app during any load now says "… was loading onto the NPU (for N s)".
- **The speed test says when it ran on the CPU** for a model set to the GPU or NPU, as its first line, with the
  engine's reason: "Set to the NPU, it ran on the CPU: too big for the NPU: …". Before, it showed only CPU numbers
  under a model badged NPU.

**How it was checked:**
- Host engine test: `device_need_bytes` for E2B (3.8 GB) and E4B (6.4 GB) on the NPU, and 2 GB on the GPU (2.8 GB,
  as before). The rest of scripts/test-llama-host.sh passed (ALL PASSED).
- Unit test: a model set to the NPU whose loads fall back to the CPU with a reason. The result carries `fellBack`
  with that reason and no CPU comparison. Its first line says it; with no reason, the line is said plainly.
- The Java side compiled.

**Not tested on a phone:**
- That the E4B now runs its speed test on the CPU without the app closing.
- That the E2B still has 3.8 GB free there and keeps the NPU. If it does not, it runs on the CPU and says how much
  was free.
- The new "loading onto the NPU" line in the error log.
- The E4B is still marked as having closed the app on the NPU. ⚙ › Try the NPU again clears that, and the new check
  then sends it to the CPU with the reason.

**Gate (460):** lint 0; unit 2096 passed. e2e 626 passed, 1 skipped, 2 failed: creator:234 and perf:192 (not touched
here); both passed again alone. scripts/test-llama-host.sh with a small GGUF: ALL PASSED.

## 461. The 0.6B built for the 8 Elite's NPU writes wrong text there: not offered any more

**Asked:** "transcribe npu loads. It looks broken. This is a japanese audio. I sent the audio file beginning 30
seconds." The screenshot showed Qwen3-ASR 0.6B · 8 Elite NPU, Japanese, Soft-spoken, writing
"Function!usmeta!allegedly!utableage!utable…".

**What was found:**
- **The pipeline is right.** The engine, built on this computer, ran the CPU build of the same model
  (`qwen3_asr_0.6b_5s_i8.tflite`, the same two graphs and shapes) on the user's 30 s clip. It wrote the Japanese
  correctly, piece by piece: "お、先生、どうしたんですか。", "この教室に何か用ですか。", "そしたら少し待っていた方が
  いいかもしれないですね。"…
- **The NPU build is not.**
  - The SM8750 file's compiled graph says it was built with QAIRT 2.44 in fp16 (`relaxed_precision_flag=true`).
  - Its only operations are fp16 ones. The decoder's normalisation is squaring (`Mul.fp16`), summing
    (`reduce_sum.fp16`) and `RSqrt.fp16`, all in 16 bits.
  - The decoder's values were measured on this computer, with llama.cpp and the same model's GGUF and a callback on
    each tensor: they reach about 5,800 in the residual stream (`l_out`, `ffn_inp`).
  - Any value over 256 squared is past fp16's 65,504. The normalisation then gives inf or NaN for that position.
  - Token 0 is "!", the place the old search stopped on a NaN row. That is the "!" between the words in the
    screenshot.
- **LiteRT's own speech sample** (google-ai-edge/litert-samples, Apache-2.0) lists Qwen3-ASR for the CPU only, with
  no GPU or NPU tick, though its settings name the NPU files.
- **How the sample feeds these graphs** differs from the engine in two ways:
  - The answer starts with "\n" only, since the encode graph's 70 places already hold "…<|im_start|>assistant".
  - The mask is a full causal mask with -0.7 × the largest float.

**Changed:**
- **The model is not offered** (`broken` on its catalogue entry, `asrBroken`):
  - It is left out of the speech lists unless it is on the phone, and is not picked to transcribe.
  - On the phone, its row says "Not working: …". The row says why and that Qwen3-ASR 0.6B with Run on: NPU
    (experimental) uses the NPU through llama.cpp instead. It has Delete and no Transcribe button.
- **The engine feeds the graphs as LiteRT's sample does:** the answer starts with "\n" (`kTurnStart` 1), and the mask
  is a full causal mask of -0.7 × FLT_MAX, written once.
- **The engine checks for overflow.**
  - An audio part with values that are not a number stops it, saying so.
  - The best token is chosen among the finite scores only, and those that are not are counted
    (`best_token`; `bad` in each piece's line).
  - A step with no finite score, or a piece where most steps had some, stops it. The message says the NPU's sums
    overflowed and that the CPU model reads the recording.
  - The audio part's largest value and the counts go to the log.
  - This stays in place in case litert-community publishes a build that works.

**How it was checked:**
- On this computer, the reworked engine and the CPU graph ran the user's clip with Japanese asked for and with the
  language left to the model; both are right, and the model found Japanese itself.
- asr_npu_test: the new prompt and mask, and the best token skipping inf and NaN.
- Unit test: the model is known as not working, with the way that works.
- e2e test: the model is not offered or picked, and its row says why and offers Delete. The reading-time checks moved
  to the llama.cpp 0.6B.

**Not tested on a phone:** whether the NPU build, fed as LiteRT's sample feeds it, still writes wrong text. The
measurements say it must. If litert-community publishes a build that works, the entry's `broken` note can go.

**Gate (461):** lint 0; unit 2096 passed. e2e 625 passed, 1 skipped, 3 failed: ccfork:45, ccgoon:90, ccunsent:33 (Claude
Code chat tests, not touched here); all three passed again alone. scripts/test-llama-host.sh: ALL PASSED (asr_npu_test
too).

## 462. A USB card reader read as raw storage – read only

**Asked:** "I have a usbc card reader I put on my phone. Can we fully access it? Like the agent said something is
blocking seeing its full information so I need a pc." An agent in a chat had found the card mounted as exFAT (fuseblk)
at /mnt/media_rw/45BD-0DF3, but not its cluster size: Android hides the raw card. Then: "so read only so it can't do
like reformat", and "Okay build it that way."

**Why it was blocked:** without root, no app can open the card's block device (/dev/block/…), so its boot sector, where
the cluster size and serial live, is out of reach of the shell. Android lets an app talk to a USB device itself through
the USB host API, once the user allows it. For a card reader, that means SCSI commands over USB mass storage's
bulk-only transport.

**Changed:**
- **UsbCard.java** holds the commands and the reading of what comes back, with no Android classes.
  - Only five commands are ever built: TEST UNIT READY, REQUEST SENSE, INQUIRY, READ CAPACITY(10) and READ(10).
  - `allowed` refuses anything else, and the command wrapper (`cbw`) is built only for an allowed command, with the
    data direction always from the reader to the phone. No write, format, erase, mode-select or vendor command can
    be built or sent.
  - It reads:
    - the reader's make;
    - the card's size;
    - an MBR or GPT partition table, or a card formatted without one;
    - each file system's boot sector: exFAT (cluster size, serial, revision, dirty and media-failure flags, percent in
      use, layout, and the label from the root folder), FAT32/FAT16 (cluster size, serial, label) and NTFS (cluster
      size, serial).
  - REQUEST SENSE is put in words ("no card in the reader").
- **UsbCardIo.java** does the USB side.
  - It finds mass-storage interfaces (class 8, SCSI, bulk-only), asks Android's permission (once per reader) and
    claims the interface. Claiming detaches Android's own driver, so the card leaves the phone's storage until the
    reader is plugged in again; Android has no public way to give it back.
  - It reads each slot of a multi-slot reader (GET MAX LUN), clears a stalled endpoint, and reads at most 128
    sectors at a time.
- **PhonePlugin:** `usbReaders`, `usbInspect` and `usbRead` (at most 8 sectors), one at a time on their own thread.
  The manifest says the app can use USB host (not required).
- **The `usb_storage` tool**, in Phone status & controls:
  - list: no question.
  - inspect: the figures above, in sentences.
  - read_sectors: a hex dump with offsets on the card.
  - Before inspect and read_sectors the user is asked every time. The question says it is read only, that the card
    leaves Android's storage until replugged, and not to do it while an app copies files to the card.
  - Two readers need a device named, and a bad sector number is refused, both before anyone is asked. Helpers do
    not get it, as with the other phone tools.

**How it was checked:**
- JVM test (UsbCardTest):
  - Every write, format, erase, mode-select, sync, unmap, start-stop and vendor opcode is refused, and no wrapper is
    built for one.
  - The wrapper's bytes and the status check.
  - Read bounds.
  - An exFAT boot sector as a camera formats a 256 GB card: 128 KB clusters, serial 45BD-0DF3, dirty flag, percent
    in use, the root folder's place, and the label entry.
  - FAT32, MBR, protective MBR, a card without a table, the GPT header and entries.
  - Capacity, sense, inquiry.
- Unit tests (phonectl): list without a question; inspect and read asked every time, with the read-only wording;
  the inspect text; the hex dump's offsets; no, no user, no reader, two readers, a bad sector, more than 8 sectors,
  Android saying no, an app without the native side.
- The Java side compiled.

**Not tested on a phone:**
- That this reader answers as a standard USB mass-storage device. Some readers need a moment after the card goes in;
  TEST UNIT READY is tried six times.
- Android's permission prompt.
- That the card comes back when the reader is replugged.
- The card chip's own registers (CID/CSD: maker, date, serial of the chip) are not reachable through most USB
  readers, and the vendor commands some use are not sent: they are not read commands this tool allows.

**Gate (462):** lint 0; unit 2099 passed (and UsbCardTest's 6 on the JVM). e2e 623 passed, 1 skipped, 5 failed: ccidle:56,
ccretry:46, ccroleplay:104, ccstop:60, ccswitchtools:7 (Claude Code chat timing tests). Run alone, three passed;
ccretry:46 and ccswitchtools:7 failed once more alone, then passed (both failed and passed this way in earlier gates).

## 463. Qwen3-ASR 0.6B on LiteRT: Omni built on the owner's PC (kit)

**Asked:** "the speech qwen 0.6b it has no litert?", then "let's try two" (build LiteRT-LM's Omni engine for Android),
and, once this session could not download its sources, "build on my pc then".

**Why not here:**
- The 0.6B's `.litertlm` needs LiteRT-LM's Omni engine. The Android library (litertlm-android, still 0.20.1 at
  Google's Maven) does not have it.
- Building Omni with Bazel needs TensorFlow and dozens of other sources as GitHub archives
  (github.com/…/archive → codeload.github.com). This session's network refuses those with a 403. The environment is
  already unrestricted, so the refusal comes from a policy above it, and it was not routed around. A headless browser
  was suggested and declined for the same reason.

**The kit** (scripts/omni):
- **asr_omni.cc:** a small program on Omni's C++ API. It speaks the app's NPU speech engine's lines:
  - "start end" pieces on stdin; ready, piece (hex) and error JSON on a copy of stdout.
  - One engine is loaded; each piece gets its own session with the audio pushed in 1-second chunks, as Omni's runner
    streams it, and is read until the session has no more.
  - Omni reads a piece in overlapping 5-second windows itself, so pieces can be longer than 5 s.
  - Confirmed text is joined without the space Omni's runner puts between chunks (wrong for Japanese and Chinese),
    except between two letters or digits.
  - It sets a cache folder, so XNNPack's packed weights are kept.
- **BUILD:** the target in a LiteRT-LM checkout, with qwen3_asr's registration and the default GPU accelerator, as
  omni_runner links them.
- **build-omni.sh** for Ubuntu 24.04 (WSL):
  - LiteRT-LM at a pinned commit (8ae7193), Bazel 7.6.1 through bazelisk, and the NDK r28b.
  - A PC build tested on the owner's audio with the 0.6B (pinned by SHA-256 d4444d51…).
  - Then the arm64 build, written to out/libasr_omni.so with its SHA-256 and its NEEDED libraries.
- **README.md:** the steps and what to send back.

**How it was checked:**
- The program was syntax-checked against Omni's real headers at that commit, with the session config generated by
  protoc and stubs for two headers Ubuntu's older Abseil lacks.
- The only errors were inside Omni's own stage.h (`MutexLock(Mutex&)`, newer than Ubuntu's Abseil; the build brings
  its own). None were in asr_omni.cc.
- The script passes `bash -n`.
- Nothing has been built or run, here or on a phone. The app has no model entry for it yet: that comes with the built
  file, and goes again if it does not work.

## 464. Qwen3-ASR 0.6B · LiteRT: the Omni engine from the owner's PC, in the app

**Asked:** the owner ran 463's kit and sent back:
- the test output: two pieces of a Japanese recording, each read in about 2.5 s on the PC's CPU, in Japanese;
- `libasr_omni.so`: an arm64 PIE executable, SHA-256 eff862b8…, 42.6 MB with debug information;
- `libasr_omni.txt`: what it was built from and the libraries it needs, all ones Android provides (libc, libm, libdl,
  liblog, libandroid, libEGL, libGLESv2/v3).

**Changed:**
- **scripts/omni/install-omni.sh:** checks the file against the tested build's SHA-256 (libasr_omni.so.sha256), strips
  its debug information (30.5 MB) and puts it in the git-ignored jniLibs folder, like the other engines that come from
  outside the repo. check-engines.sh checks its libraries when it is in an APK.
- **AsrPlugin:**
  - runtime `litert-omni`: the NPU runner (runNpu) with `omni`. It starts libasr_omni.so with the model, the
    decoded samples, the gain, the fast cores (at most 8) and a cache folder in the app's cache for XNNPack's packed
    weights.
  - Pieces as LiteRT-LM's (about 24 s), each sent whole: Omni reads its own overlapping 5-second windows.
  - No QNN runtime, no NPU freed, and no Android-log reading; the engine is named in errors.
  - `engines()` says whether this build has it.
- **The model:** Qwen3-ASR 0.6B · LiteRT (`asr-qwen3-0.6b-litert`): litert-community's `qwen3_asr_0.6b_5s_i8.litertlm`,
  960 MB, pinned by commit and SHA-256.
  - It runs on the CPU only. Its chip is "LiteRT-LM", naming the Omni engine.
  - Words to expect are not used. The language picker is disabled for it and no language is sent: Omni says the
    language it hears, so a picked one would only mislabel the text.
  - It is offered only where the build carries the engine (`engineNeeded: 'omni'`, `asrEngineHere`, read once at
    start). A copy on the phone in a build without it says "Not in this build" and can be deleted. CI's APKs do not
    have it.

**How it was checked:**
- Unit: the entry (file, pin, runtime), CPU only, no words or language, and not offered until the build says so.
- e2e: with the engine, it is picked, Run on is CPU, the language is disabled, and the call carries `litert-omni`,
  `cpu`, no language and no words. The llama.cpp 0.6B keeps the language picked. The model's row shows its engine and
  Transcribe. Without the engine, it is not picked, and its row says why and has Delete.
- The Java side compiled. The engine's checksum was checked and its libraries match the phone's.
- The owner's PC test read Japanese.

**Not tested on a phone:**
- That the engine starts there, how long its first load takes (XNNPack packs the weights once, into the cache), and
  how fast it reads compared with the llama.cpp 0.6B.
- If it does not work, it comes out again (the owner's call).

**Gate (464):** lint 0; unit 2100 passed. e2e 627 passed, 1 skipped, 3 failed: ccfork:45, ccidle:56, ccunsent:237 (Claude
Code chat tests, not touched here); all three passed again alone.

## 465. Qwen3-ASR 0.6B · LiteRT taken out again

**Asked:** after a test on the phone: "almost the same". On the same 2:07:10 recording:
- LiteRT-LM Omni, CPU: 30:14.
- llama.cpp, CPU, with Japanese picked: 31:17.

The text differed, and the llama.cpp text was better:
- Omni left words out (私は先生の奴です, 先生のもの, 癒されたいときも).
- It slipped into Chinese: 大好きです became 大鱼, and 夕阳西, 是, 嗯 and 咦 appeared.

The Omni settings' `language` hint is read only by its Whisper model, not by Qwen3-ASR. So it guesses the language in
every 5-second window, and in soft-spoken audio it sometimes guesses Chinese. Making it take a language would mean
changing Omni and building it again, for a model no faster than llama.cpp. Then: "yeah" (take it out).

**Changed:**
- 464 is undone in the app: AsrPlugin's Omni runner and `engines()`, the `litert-omni` runtime, the engine check, the
  language switch-off, the Omni chip, install-omni.sh and its pinned checksum. The engine is no longer put in the APK.
- The catalogue keeps an entry for `asr-qwen3-0.6b-litert`, marked `broken`, so the owner's downloaded copy (960 MB)
  is shown in On-device models › Speech, said to be gone, and can be deleted. It is never offered or picked.
- scripts/omni (the kit) stays, marked as not used, in case a later LiteRT-LM does better.

**How it was checked:**
- Unit tests: the entry is kept and known as gone.
- e2e: a copy on the phone is not picked, says "Chronicle no longer runs it", and has Delete and no Transcribe.

**Gate (465):** lint 0; unit 2099 passed. e2e 627 passed, 1 skipped, 2 failed: ccunsent:237 and creator:234 (not touched
here). creator:234 passed again alone. ccunsent:237 failed once more alone, then passed, and passed on 464's commit
too (it failed and passed the same way in 464's gate).

## 466. CI: the Hexagon SDK is copied out of its image as a runner that is not root can

**Asked:** the public repo's first CI run with decisions 387–465 (409655d) failed at "Fetch Qualcomm's Hexagon SDK":
`mkdir …/hexagon-sdk/build: permission denied`. It was the first time CI ran scripts/fetch-hexagon.sh; on this build
machine it runs as root.

**Why:** `docker cp image:/opt/hexagon/6.7.0.0 DIR` makes the image's read-only folders read-only before copying into
them. Root writes into them anyway; GitHub's runner user cannot.

**Changed:**
- The script streams the folder out (`docker cp … -`) into GNU tar. Tar writes into a read-only folder first and sets
  its permissions after.
- It then makes everything writable for its owner, so the folder can be moved into place and the build can write
  next to it.

**How it was checked:** as the `nobody` user, a tar of a folder tree with 555 permissions, extracted and moved this way,
ended with a writable tree. Before the change, with the steps in the old order, the move was refused. The script
passes `bash -n`. The full script was not run here: the SDK is already in place, so it would stop at its "already
present" check. CI runs it.

**Gate:** not run. Only a CI shell script changed; the app, tests and lint are untouched.

## 467. The CPU-report timing test gets a port of its own

**Asked:** after 466 the public CI's APK built, but the tests failed again. perf.spec.js:192 failed on both runs and on
both retries, stuck at "starting Claude Code…". Three others passed on their retry. Locally it had been a "known
flake" in every gate since decision 430.

**Why:** its fake Claude Code listens on port 41796, and so does ccroleplay.spec.js's. With two workers (CI, and the
local gate) the two files can run at once; one fake takes the port and the other test waits for a session that never
starts. A check of every port in tests/e2e found no other shared one (40495 in two files is a longitude).

**Changed:** perf.spec.js uses 41797, which no other test uses.

**How it was checked:** both files on two workers, as CI runs them, with the old port: perf:192 failed both times
("starting Claude Code…"). With the new one: 14 passed, three times in a row.

## 468. Test ports below Linux's range for outgoing connections

**Asked:** after 467, the public CI failed on another Claude Code test, ccunsent.spec.js:33. It failed on both tries,
again stuck at "starting Claude Code…", though its port (41800) was its own.

**Why:**
- Every fixed port the e2e tests start a fake Claude Code bridge on (41602–41841) is in Linux's range for outgoing
  connections, 32768–60999 (`/proc/sys/net/ipv4/ip_local_port_range`, the same here and on GitHub's runners).
- Any connection on the machine can hold such a port as its own end: the browser's, the mock server's.
- A bridge asked for a port that is held never listens, and its test waits for a session that never starts.
- ccunsent.spec.js had a note that 41801 "can be taken by the test machine's own proxy".
- This was the "known flakes" of nearly every gate: ccidle, ccstop, ccunsent, ccgoon, ccswitchtools, ccroleplay,
  ccretry, perf:192. They failed now and then, more on a busy runner, and passed alone.

**Changed:**
- Every such port in tests/e2e moved down by 20000 (41602–41841 became 21602–21841). None of the new ones was in
  use.
- The mock server refuses to start a fake Claude Code bridge on a port in that range (`badBridgePort`), and says why,
  so a test that asks for one fails at once.
- Not for `__spawn-bridge`: that port is the app's own MCP bridge port (39100–39899, src/mcpstdio.js). It is also in
  the range, which on a phone is a smaller but real risk. It is not changed here.

**How it was checked:** the full gate on two workers passed with no failures: lint 0, unit 2099, e2e 629 passed and 1
skipped. Every earlier gate in this session had two to five of these failures.

**Gate (468):** lint 0; unit 2099 passed; e2e 629 passed, 1 skipped, 0 failed.

## 469. The app's MCP bridges listen below Linux's range for outgoing connections

**Asked:** after 468 (the test ports): "keep improving the app". 468 had found that the app's own stdio-MCP bridge
ports, 39100–39899 (src/mcpstdio.js), are inside Linux's range for outgoing connections (32768–60999, Android's too).
There a connection in the app's Linux may hold the port, and the bridge then cannot listen. The server shows "did not
start" until it is tried again. Rare on a phone, but the same flaw the tests had.

**Changed:**
- `bridgePort` gives 19100–19899: the same hash, 20000 lower.
- Starting a bridge also stops one on the server's old port (`oldBridgePort`), so after an update no bridge is left
  running there.
- The unit tests that start real bridges (acp, ccmcp) pick random ports in 29000–29899, not 39000–39899.

**How it was checked:**
- Unit test (mcpstdio.test.js): the port is stable per server, in 19100–19899, and 20000 below the old one. The start
  command stops a bridge on both ports.
- acp and ccmcp unit tests and the e2e mcpstdio test pass.

## 470. Two tests that raced a slow CI runner

**Asked:** after 468 the public CI passed (1182d39: tests and APK). Two tests had failed on their first try in both
earlier CI runs and passed on the retry; each was looked at.

**Found:**
- **messages.spec.js:5** reloaded as soon as the 2 messages left were on screen. Deleting messages redraws them first
  and then saves the chat. On the runner the reload beat the save, and all 5 came back. In the app the gap is the
  time one save takes. The test now waits for the "messages deleted" toast, which comes after the save.
- **reimport.spec.js:19** waited the default 5 s for "⟳ Update from chub.ai". The check reads the card from the site
  again, and on the runner the button still said "Checking chub.ai…". The wait for it is now 15 s.

**How it was checked:** both pass here. They are tests only; the app is unchanged.

**Gate (469–470):** lint 0; unit 2101 passed. e2e 628 passed, 1 skipped, 1 failed: ondevice:321 (another toast was on
screen when it looked; not touched here), which passed again alone.

## 471. Fixes from a review of the on-device areas (Fable)

**Asked:** "keep improving the app … You can use fable … take a look if there are any inconsistencies in the UI front
end side or back end side". A read-only review covered Transcribe, the Models sheet, the Image Studio and the phone
tools. Each finding was checked in the code before fixing. The review found that the JS↔Java argument names and types
all matched.

**Changed:**
1. **A translation wrote into whichever transcript was on screen.** Opening another past transcript (or picking a
   file) during a long translation sent the rest of it there, saved over that one's translation, and threw on one
   without a translation. The handler now keeps the transcript it started for. The text and status are drawn only
   while that one is on screen, and a second Translate waits for the first.
2. **Image Studio: a Stop before the engine had the request was forgotten**, while a text model was let go first, and
   the picture was made anyway (the engine's own stop flag is reset when a request arrives). Generate now gives
   makeImage an abort signal, and Stop and "stop local work" abort it, as UltraFix already did.
3. **Deleting one helper model turned guessing off for every model with any helper.** Now only for the models that
   helper guessed for (`helperFor(model) === it`).
4. **The model row's MTP/helper line ignored ⚙'s On/Off.** It said "off until a speed test…" with On set, and the test's
   choice with Off set. It now starts "MTP head: on (set in ⚙), guessing N ahead." or "…: off (set in ⚙).". The line is
   also redrawn when that setting changes; it was redrawn only when the change happened to unload the model.
5. **A helper GGUF added on its own** (decision 459) had no row: no progress, no Pause, and Delete only in the ⚙ of a
   model from its repo. It now has a row in the GGUF list while it comes in or is on the phone.
6. **A running transcription showed as "stopped part-way" in Past transcripts, and its ✕ broke the job** (every later
   piece threw). It shows "transcribing…", and ✕ on it (or on one being translated) says to stop it first.
7. **"Ask about it in a chat" left its placeholder in every chat.** The hint now belongs to that chat: opening or
   starting another chat, or sending, sets "Message…" back.
8. **AsrPlugin.run caught Exception, not Throwable.** An Error (LiteRT-LM's LinkageError, OutOfMemoryError) left the
   call unanswered, and the page waited with Start hidden until the app restarted. It now catches Throwable.
9. **make_image: a chat model's size was dropped when the Studio was on "Your own size",** with nothing said. A size
   with no shape now gets a square, the size's own shape.

**How it was checked:**
- e2e for 6 and 7: a transcription is reopened while it runs, shows "transcribing…", and ✕ refuses; after 💬, a new
  chat has "Message…".
- e2e for 4: ⚙ Off, On and the default change the line at once.
- The fake engine in transcribe.spec takes a delay (`slowMs`).
- 1, 2, 3, 5, 8 and 9 were checked by reading. Each is a narrow guard, and triggering them would need a slower fake
  stream, a slow unload or two helpers on the phone. The Java side compiled.

**Gate (471):** lint 0; unit 2101 passed; e2e 629 passed, 1 skipped, 0 failed.

## 472. Speech to text writes four pieces at a time on the CPU, and says where its time went

**Asked:** "keep improving the app … Deep Research for methods … we can add, fix, optimize". A research pass (llama.cpp
source, Qwen3-ASR's paper, Qualcomm's notes) ranked faster transcription first. A 2-hour recording took 31 minutes on
the owner's phone's CPU. Its first item: decode several pieces at once. On a phone's CPU, writing is bound by reading
the weights, and a batch of N sequences reads them once (llama-batched-bench on this machine, Qwen3-ASR 0.6B: 42 tok/s
with one sequence, 72–76 with four).

**Changed:**
- **Lanes** (`asr_engine.cpp`, `transcribe_lanes`):
  - The speech model is loaded with up to N sequences, each with its own 1536-token memory (`kv_unified` off, they
    share nothing).
  - Each lane reads its piece alone (audio and prompt, `mtmd_helper_eval_chunks` with its sequence id). Every step
    then decodes one token of each lane in one batch, greedy, as before.
  - A lane takes the next piece when its own is done, and pieces are handed on in order.
  - A piece's context is the end of the text handed on so far, so with lanes it can be from a piece or two back.
  - Loops, the most tokens, silence and a forced language work as in the single path, which is unchanged for one
    lane.
- **The phone:** 4 lanes on the CPU (`ASR_LANES` in asr_jni.cpp). The NPU keeps one lane, since its path is untried
  with several; a model that falls back from the NPU to the CPU gets the lanes. Memory: about 700 MB more for the 0.6B
  or 1.7B (4 × 1536 tokens at 16 bits).
- **Where the time goes:** the engine sums the time spent hearing each piece (its audio encoder and the prompt) and
  writing its text. The figures carry `audioMs` and `textMs` (and `lanes`), and the Done line says "Hearing the audio
  took A, writing the text B (4 pieces at a time)". Not `readMs`: that name is already the app's time to read the
  file.

**How it was checked**, on this machine (a 4-core server CPU, not the phone), with the real Qwen3-ASR 0.6B Q8_0, on 95 s
of the owner's Japanese clip and an English clip, twice each:
- **Text:** the same with 1 and 4 lanes, except "the"/"The" and one "？"/"。", from the context being a piece further
  back.
- **Time with 15 s pieces:** 107.9 s with one lane (81.6 s hearing, 26.2 s writing), 102.4 s with four (84.5 s and
  17.7 s). Writing is a third faster.
- **But this machine spends most of its time hearing:** the audio encoder took 2.7–3.9 s per 13 s slice. The phone,
  with its faster matrix units, is expected to be the other way round, though that is not measured. The Done line's
  new figures will say it.
- **With 30 s pieces** (4 pieces): 106.0 s with one lane, 97.2 s with 2, 95.5 s with 4.
- e2e: the Done line shows the split.
- scripts/test-llama-host.sh: ALL PASSED.

**Not tested on a phone:** the gain there, and the memory. If four lanes are not faster on the phone, `ASR_LANES` goes
back to 1. If hearing is most of the time there too, the next step is the research's item 3: the audio encoder on the
GPU or NPU, overlapped with the CPU's writing.

**Gate (472):** lint 0; unit 2101 passed. e2e 628 passed, 1 skipped, 1 failed: reimport:19, which waited 15 s and still
saw the old answer. The cause was a check from before the test changed the card, which wrote its result back after
the test cleared the list; fixed in 473. It passed alone.

## 473. Fixes from a second review: Claude Code chats, roleplay pictures, backups (Fable)

**Asked:** the owner went to sleep and asked for the app to keep improving, with Fable used to look for issues. A
second Fable review covered Claude Code chats, roleplay pictures and backups. Each finding was checked in the code
before it was fixed.

**Changed:**
- **An edited Claude Code reply:** the edit is what the chat shows. Before, the reply's saved parts (its tool calls
  and text) were drawn instead, so the edit seemed lost. Swipes now keep each version's parts and pictures (`acpParts`,
  `pics` in ALT_FIELDS); before, a swipe showed another version's pictures.
- **Another model is not picked while Claude Code writes:** the toast says to wait or stop it. Before, the pick went
  through mid-reply, and the reply's end could not find the session it ran in, so the chat stayed "writing".
- **A new Claude Code session that never got its first message** (Stop, an error before the send) is closed and
  forgotten. Before, the next turn took it for a session that had the chat so far and sent only the last message, so
  the story was lost. A copied session (a retry or swipe) that never got its message is closed too, not left open.
- **Send with nothing typed** after a message of yours that has no reply asks Claude Code in a Claude Code chat.
  Before, it went to the chat's normal model. **Retry with guidance** in a Claude Code chat passes the guidance on.
- **Roleplay pictures:** a chat whose reply ended while another chat was still writing now gets its pictures when all
  are done. Before, it was skipped.
- **Merge from a backup** adds your personas, roleplay presets, folders and tool kits the phone does not have. Before,
  only chats, characters, memories, snippets, lorebooks, skills and MCP servers were merged.
- **Restore stops the replies running in every chat**, not only the one on screen. With Replace, those chats are not
  saved back over the restored ones.
- **Delete all chats closes their Claude Code sessions**, as deleting one chat does.
- **Reimport check race (from 472's gate):** a check from before the list was cleared no longer writes its old answer
  back (`checksGen`).

**How it was checked:**
- New e2e tests/e2e/ccguards.spec.js:
  - another model refused while Claude Code writes, and the reply then ends in its session;
  - Send with nothing typed after an unanswered message goes to Claude Code.
  - Both failed on the previous code.
- Unit: merge adds the four kinds and keeps the phone's own copy of each.
- reimport.spec passed 4 times in a row.

**Not tested on a phone:** all of it. These paths have no native part.

**Gate (473):** lint 0; unit 2102 passed; e2e 631 passed, 1 skipped, 0 failed.

## 474. Speech: long pauses cut short before the audio is heard

**Asked:** the owner asked for the app to keep improving overnight, from research. This is item 4 of the speech
research: voice activity trimming.

**Changed:** a pause of a second or more inside a piece is cut to 0.6 s before the audio encoder reads it. The first
and last 0.3 s of the pause stay. The encoder's time goes with the audio's length, and a pause has nothing to write.
- A frame is quiet by the same measure as a silent piece: 20 ms frames at or below the recording kind's silence level,
  after the gain.
- A piece that is all silence is still skipped, as before.
- The pieces' times in the transcript are unchanged: they are cut before anything is squeezed.
- In both paths (one lane and several); `Opts.squeeze`, on by default. The host test takes it as its 9th argument.

**How it was checked**, on this machine with the real Qwen3-ASR 0.6B Q8_0, 4 lanes, 30 s pieces:
- **88 s clip with three 6 s pauses** (an English clip four times, with room hiss between):
  - text the same with and without squeezing, in all four runs;
  - hearing took 58.2 and 58.2 s squeezed, against 64.8 and 71.3 s not squeezed.
  - The second pair shared the CPU with a browser test, so the figures are rough. The gain is about 10–18% of hearing
    the audio there.
- **70 s of speech with only natural pauses:** the text is the same. Hearing took 51.4 s squeezed, against 55.2 s.
- **Host checks:** new pure checks in asr_test (a 3 s pause becomes 0.6 s, a 0.8 s one and the sound are kept, and no
  pause leaves the audio alone). scripts/test-llama-host.sh: ALL PASSED.

**Not tested on a phone:** the gain there. It is largest for voice notes and meetings with long silences.

## 475. Fixes from a third review: group chats, queues, schedules, memories, lorebooks (Fable)

**Asked:** as 473, overnight. Fable reviewed the parts earlier reviews had not covered. All 12 findings were checked in
the code and fixed.

**Changed:**
- **A queued message with pictures or files** in a chat you left now waits for you to open the chat, and goes then
  with them. Before, it went out as its text alone, or as an empty message. An edit queued there waits too.
- **A scheduled task in the chat on screen** runs after a reply that failed, as it does in a chat not on screen. Before,
  it waited, while the task list said "sent to the chat". Each tick queued it again, and they all ran after your next
  message. A task still waiting in the queue is not queued again.
- **Memories are not learned from scheduled task prompts or the app's own notes** (a shell job finished…). They are
  not things you said about yourself.
- **A chat deleted while its memories were being learned** gets no new memories or story notes afterwards.
- **Group chats answered while off screen** (a queued message, a notification reply, a scheduled task) now answer as on
  screen: @mentions, who speaks next, everyone in turn. Before, only the first member answered.
- **The living lorebook in a group:** the request named all the members but the last, and could add you as an entry.
  Now it names all the characters, and you are known as you.
- **▶ Next in a group** goes on from the last member who spoke. Before, a reply from an @mentioned guest (or a member
  since removed) started over at the first member.
- **The memory cap (200):** what was learned and unchanged longest goes first, then what you wrote, never a pinned
  one. Before, it was the oldest entry, whatever it was.
- **Lorebook timers (cooldown, sticky, delay)** are kept from the request a reply was really made with. Before, the
  context chip's estimate, which runs while a reply streams, re-rolled them and its result was kept. A real reply no
  longer scans the draft in the box, which is the next message or another chat's; the previews still do.
- **A fork gets its own copy of the living lorebook.** Before, the fork shared it: it got what the original story
  added later, lost its lore when the original was deleted, and its undo edited the original's book.
- **Each lorebook keeps its own token budget.** Before, the smallest book's budget held the entries of all of them.

**How it was checked:**
- e2e (stress-queue.spec): a scheduled task after a failed reply runs on screen and is queued once; a queued picture
  message waits for its chat and then goes with the picture. Both failed on the previous code.
- Unit: lore budgets per book; the memory cap's order.
- The group answer off screen, the living lore names, ▶ Next, the fork's book and the learning guards were checked by
  reading the code paths, and by the gate's existing group, lore and fork tests.

**Not tested on a phone:** all of it. These paths have no native part.

**Gate (474–475):** lint 0; unit 2104 passed; e2e 633 passed, 1 skipped, 0 failed. scripts/test-llama-host.sh: ALL PASSED.

## 476. The app and its Android side agree (Fable review)

**Asked:** as 473, overnight. The owner asked to look for inconsistencies between the front end and the back end. Fable
compared each JavaScript call into the Android plugins with what the Java side reads and returns. The chat, model
download, local models, speech, pictures, shell and keep-alive calls all agree. Four mismatches were found and checked,
and are fixed here.

**Changed:**
- **An HTTP error answer on the phone keeps its headers.** The GoStream plugin sent them only for answers below 400.
  So an MCP server's 401 never showed its `WWW-Authenticate`, and a server that asks you to sign in was reported as
  "not authorized – check the token". The sign-in hints (resource metadata, scope) were lost too.
- **A request that times out is cancelled on the phone.** Before, it gave up in the app but held a connection and a
  thread for up to 5 minutes (MCP and registry calls).
- **Whole numbers where Java reads whole numbers.** Capacitor's `getInt` takes 1100.0000000000002 or 40.5 as missing,
  and uses its default:
  - a shell command's `timeout_s: 1.1` ran with a 60 s limit;
  - a custom GGUF with an odd context gave the reply and thought limits x.5, so there was no thought limit;
  - a top-k typed as 40.5 was ignored.
  - These are now rounded in the app, and custom models' contexts are kept whole.
- **An update downloaded while the app was not in front:** Android shows a notification instead of the install screen.
  The update bar now stays and says to tap the notification. Before, the bar went and the toast said to tap Install on
  a screen that was not there.

**How it was checked:**
- New unit tests/unit/apinative.test.js, with a fake GoStream plugin: a 401's headers reach the app, an answer without
  headers still works, and a timed-out request is cancelled. Two of the three failed on the previous code.
- The Java compiles.

**Not tested on a phone:** all of it. The Java change is the headers on an error answer.

**Gate (476):** lint 0; unit 2107 passed; e2e 633 passed, 1 skipped, 0 failed. Java compiles.

## 477. The browser and the phone folder: fixes from a review of their Android side (Fable)

**Asked:** as 473, overnight; the second half of 476's check. Fable compared the browser and phone-folder plugins with
their app side. Method names, option keys, result fields and events agree. Eight problems were found and checked, and
seven are fixed here.

**Changed:**
- **A page's HTTP error no longer sticks.** After a link answered 404, every later click, back or reload said "the
  page itself answered HTTP 404" until the next open. A batch of steps stopped there too. The status now belongs to the
  page it came from: it is cleared when another page starts, and when the tab changes. A local `/workspace` page's own
  404 is kept: it is set before the page starts, for its own address.
- **Mobile again after a desktop view:** the user agent was rewritten from the current one, so it stayed desktop in a
  phone-wide window. It now starts from the WebView's own each time. A popup tab gets the desktop view's wide viewport
  as well as its user agent.
- **phone_import of a file of 25–32 MB:** files up to 32 MB go to the workspace, but Android's read stopped at 25 MB
  ("too big"). It now reads up to 32 MB.
- **A delete Android refuses** (a read-only or cloud folder, a file in use) is an error. Before, it came back as
  `ok: false`, which no caller looked at: the tool said "Deleted", and the review counted it as saved.
- **A folder listing stops at 1000 entries.** phone_list now says when there are more. phone_import of such a folder is
  refused (import a sub-folder), not copied in part as if it were all.
- **A viewport of 412.5 px** is opened at 413. Android read the fraction as missing and opened at 390.
- **A real tap on a page wider than the window** uses the scale the page is drawn at, as screenshots do. Before, it
  landed up and to the left.
- **Not done:** the inline page preview's fallback uses a shared browser session. Two chats falling back at once could
  interrupt each other. This is rare, and is left as it is.

**How it was checked:**
- Unit: the viewport is rounded; phone_list says it was cut; a folder of 1000 is not imported; a file is read with the
  32 MB limit. All four failed on the previous code.
- The Java compiles.

**Not tested on a phone:** the Java changes (HTTP status, user agent, popup viewport, delete, tap scale).

**Gate (477):** lint 0; unit 2111 passed; e2e 633 passed, 1 skipped, 0 failed. Java compiles.

## 478. Messages that point to a page or button use its real name (Fable check)

**Asked:** as 473, overnight: inconsistencies in the front end. Fable checked every message that tells you where to go
("Settings › … › …") against the pages, sections and buttons as they are named. Fourteen were wrong or named things
differently. Each was checked and its text fixed:
- the token for git push: Settings › Connections › GitHub (it said "Settings › Updates", which does not exist);
- the full terminal: Settings › Connections › Linux terminal › 🖥 Full terminal (it said "☰ › Terminal"), in the
  sign-in toast and in the shell's password-prompt hint;
- Claude Code not set up: Settings › Account & models › Claude Code in Linux (it said "Settings › Claude Code");
- a custom endpoint gone: Settings › Account & models › Custom endpoints;
- characters writing first: Settings › Notifications & background › … (the page's full name), in the toast and the
  chat's info text;
- the other phone's image engine: On-device models › 📡 Lend… (it said "Models"), and 🎨 Image Studio › 📡 Another
  phone (it said "Image", which is a tab with no such button);
- Claude Code's update button is "Update", not "Install", once it is installed;
- the MCP registry: "Find a server in the MCP registry" (it said "Find servers");
- the portraits setting: "Expression portraits";
- the daily token budget: Settings › Data › Usage history › Daily token budget ("Usage" is only a heading);
- the chat's own settings: "“This chat”" (it said "chat sheet");
- Linux: the terminal button no longer says "Alpine". New installs are Debian. Too old a Node points to "Switch to
  Debian", not to "the newest Alpine". The GitHub messages say "Linux" is not installed, not "the Linux terminal" or
  "the Linux shell".
- **Not changed:** "Claude Code" is sometimes used for the card titled "Claude Code in Linux". The section heading
  "Claude Code (your subscription)" makes it easy to find.

**How it was checked:** the two unit tests that check these texts are updated. The gate runs the e2e tests against the
new texts.

**Not tested on a phone:** nothing native changed.

**Gate (478):** lint 0; unit 2111 passed; e2e 633 passed, 1 skipped, 0 failed.

## 479. Claude Code usage after a reset

**Asked:** the owner sent a screenshot of the side menu: "Claude Code usage – 5-hour 63% · resets now, Weekly 52% ·
resets now", with "Claude usage meter doesn't update properly".

**Why:** the meters show what Claude Code's `/usage` said when it was last asked. In the background it is asked only
while Claude Code is already running (it is never started for this), at most every 4 minutes. So when the limits reset
while it was not running, the old figures stayed, with a reset time in the past ("resets now").

**Changed:**
- **A window whose reset time has passed since Claude Code was asked** shows 0%, with the time it reset ("0% · reset
  7:00 AM"). It is out of date, not full. The Details sheet says "reset …, not asked since"; opening it asks Claude
  Code again, as before. The model picker's summary uses the same figures.
- **The background refresh** asks again at once when a reset has passed since the last answer, if Claude Code is
  running, without waiting the 4 minutes.
- **With the side menu open across a reset**, the meters are drawn again when it comes, and asked again if Claude Code
  runs.
- An answer given after a reset time keeps its own figure: the 0 is only for what was said before it.

**How it was checked:**
- e2e ccusagereset.spec: a cached answer from before a 5-hour reset shows 0% with the reset time and an empty bar, and
  the weekly window, not reset yet, shows its figure. On the previous code it showed "63% · resets now", as in the
  owner's screenshot.
- Unit: before and after a reset, an answer given after the reset time, the next reset, and the summary.

**Not tested on a phone:** the refresh while Claude Code runs (the same path as before, without the 4-minute wait).

**Also from the owner's second screenshot** (not a change): the phone transcribed 2:07:10 of Japanese in 24:25, about
5× faster than real time:
- reading the file took 2:23;
- hearing the audio took 19:59;
- writing the text took 4:02, 4 pieces at a time.
On the phone too, hearing the audio is most of the time (82%). So 472's lanes help only the smaller part. The next
step for speed is the audio encoder on the GPU or NPU (item 3 of the speech research).

**Gate (479):** lint 0; unit 2115 passed; e2e 633 passed, 1 skipped, 1 failed: ccgoon:111. Between its two reads of the last reply, the reply no longer had the session id. It passed alone 3 times out of 3, and in the five gates before this one. The usage change does not reach it: that fake Claude Code's reset dates are before its answer.

## 480. Linking a phone folder no longer starts a new Claude Code session

**Asked:** the owner linked a phone folder in a Claude Code chat and the next reply said "A new Claude Code session:
this chat's persona or its prompt changed … sent, with the 182 earlier messages as context". The owner asked: "I just
connected a phone folder and it resent the whole session?"

**Why:** the session's system prompt said which phone folder was linked (`The phone folder "X" is linked to this
chat.`, from harness report G6). Linking one changed the prompt, and a changed prompt counts as a changed persona,
which starts a new session with the whole chat as context.

**Changed:**
- **The prompt no longer names the folder.** It says, the same every time, that a phone folder can be linked, that a
  message from the app says when one is, and that phone_folder (status) tells which.
- **When the linked folder changes** (linked, another one, let go) since the session was last told, the next message
  starts with `[From the Chronicle app, not the user: the phone folder "X" is now linked to this chat.]`. This is said
  once, in the same session. A new session is told with its first message.
- **Sessions started before this update go on.** Their prompt had the old folder line, so it differs from the new one.
  A prompt that matches the old form, with the folder as it is now, counts as the same persona: no new session after
  the update.

**How it was checked:** e2e ccfolderlink.spec, with the fake Claude Code:
- the prompt has the new line;
- linking a folder mid-chat keeps the same session, and the next message carries the note, once;
- the message after it, in the same session, does not repeat it.
- It failed on the previous code.

**Not tested on a phone:** a session from before the update going on (the old-prompt match). It was checked by reading
the code; it runs only once per chat.

**Gate (480):** lint 0; unit 2115 passed; e2e 635 passed, 1 skipped, 0 failed.

## 481. Refresh of the Claude Code usage: Claude Code's own /usage text is read too, and a failed read is said

**Asked:** after 479 the owner tapped Refresh on the usage sheet. All three windows showed "0% · reset …, not asked
since", and the sheet said "As of Wed, Dec 9, 10:13 AM", three days earlier: "I hit refresh this is what it showed".

**Why:** no refresh had given figures since Dec 9; the app kept the old ones without saying so (479 only made them
show as reset). The adapter (claude-agent-acp, read in 0.117.1) gets the figures from Claude Code through an
experimental call, `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET`, with a 5-second limit
(`STRUCTURED_USAGE_TIMEOUT_MS`). When the call fails or takes longer, which is likely in the phone's Linux, it passes on
Claude Code's own `/usage` text instead of its markdown. Chronicle read only the markdown. The markdown itself is
unchanged since 0.112.

**Changed:**
- **Claude Code's own text is read** (`parseUsagePlain`). It reads "Current session" / "Current week (all models)" /
  "Current week (Fable)", then "N% used" and "Resets …". These may be on one line or on lines of their own; bars and
  terminal colours are ignored. Reset times may be "2pm (Asia/Manila)" (the next time it comes), "Dec 18, 5am
  (Asia/Manila)", "Dec 18 at 5:00 AM", or the adapter's "Dec 18, 5:00 AM GMT+8". Zones are IANA names, GMT±h, UTC or
  the short US names, and the phone's own zone when none is given.
- **Asked once more** when the first answer cannot be read: Claude Code is warm by then, so the adapter's read may
  finish in time.
- **A refresh that gives no figures is said** on the usage sheet:
  - an answer that cannot be read is shown as it came (lines that look like an e-mail address are left out), and
    kept in the error log, so it can be sent to fix the reader;
  - a failed ask says why.
  - The older figures stay below, marked as older.

**How it was checked:**
- Unit: the terminal's blocks, one-line windows, a reset time past today becoming tomorrow, each reset form, and an
  answer with no figures.
- e2e ccusagereset.spec, with the fake Claude Code answering in plain text (`usage=plain`) and with an unreadable
  answer (`usage=junk`): Refresh shows 27% and 44% from the plain text, and the unreadable answer is shown without its
  e-mail line. Both failed on the previous code (the sheet kept the old figures).

**Not tested on a phone:** the exact text Claude Code's /usage gives on the phone. The format read here is Claude
Code's terminal /usage as known, not seen from the owner's phone. If it differs, the sheet now shows the answer, to
send for a fix.

**Gate (481):** lint 0; unit 2119 passed; e2e 636 passed, 1 skipped, 1 failed: pcfiles:86, the PC-files list row with the Tailscale address not found in time. It passed alone 3 times out of 3; nothing in it is touched here.

## 482. A LoRA manager: each file looked up on Civitai

**Asked:** "we should improve loras, a lora manager. I remember comfyui has something like that. It checks our loras
and get the lora details, trigger words from civitai including an example image."

**What it is like:** ComfyUI's LoRA Manager finds each LoRA on Civitai by its file's hash. This is the same idea, made
from Civitai's public API, not from that project's code.
- `GET https://civitai.com/api/v1/model-versions/by-hash/<sha256>` needs no key.
- A file Civitai does not have answers 404 `{"error":"Model not found"}`.
- Both were checked against the live API: a real LoRA's answer, and an unknown hash.

**Changed:**
- **The LoRA library** (Studio › LoRAs › Add) has **🔎 Look up all on Civitai**, and **Look up on Civitai** on each
  file. Nothing is sent until asked. The sheet says what is sent: each file's SHA-256 to civitai.com, nothing else.
- **The fingerprint** is read on the phone (`hashLora`, the whole file, on its own thread). It is kept with the file's
  size and date: a file is read once, and again only when it changes. listLoras now gives each file's date (`mtime`).
- **What is kept per file** (`ondevice.loraInfo`):
  - the model and version names, and the base model it was made for;
  - the trigger words its page lists (a comma list is split);
  - its page;
  - up to 6 example pictures, with the prompt, negative, steps, CFG, sampler and seed they were made with.
  - Only pictures from Civitai's own image host are kept; videos are left out.
- **Each card** shows:
  - the name and version, with ↗ Civitai to open its page;
  - the base model ("Base model: Anima"). Made for another model ("Made for Pony, not Anima – Anima Turbo may not take
    it…") or for "Other", it is said;
  - the trigger words, each put into the prompt with a tap;
  - the example picture, a 450 px copy: a tap shows the next one. Civitai's R and up (nsfwLevel ≥ 4) are blurred until
    tapped. Under it, the settings it was made with, and **Use its prompt**, which puts its prompt and negative in the
    Studio.
  - A file not on Civitai says so, with the date it was looked up, and "Look again".
- **Trigger words:** the ones Civitai lists come before what the file says. Words you typed still come before both.
  The Studio's LoRA rows say "Civitai trigger words:". A chat model's make_image gets the same words, through the
  library entry (`civWords`).
- Deleting a LoRA drops what was kept for it.

**How it was checked:**
- Unit (civitai.test): the lookup address takes a SHA-256 only; what is kept from an answer shaped like the real one
  (words split, videos and other hosts left out, adult level kept); the 450 px copy; the base-model note; the settings
  line; found, 404, 429 and not-JSON; the order of words.
- e2e (ondevice.spec), with the fake engine and a fake Civitai:
  - nothing is sent before asking;
  - Look up all finds one file and not the other;
  - the card's name, base model, words, picture address and settings;
  - the adult example blurred, then shown on a tap;
  - Use its prompt fills the prompt and negative;
  - the Studio row shows Civitai's words;
  - a second lookup does not read the file again.
- The Java compiles.

**Not tested on a phone:** the real fingerprint of a big file (Java), Civitai answering from the phone (the app's
native request), and its pictures loading there.

**Gate (482):** lint 0; unit 2126 passed; e2e 638 passed, 1 skipped, 0 failed. Java compiles.

## 483. A chat model is told what each LoRA is

**Asked:** "In the chat the agent can see the loras? the brief description, trigger words?"

**Before:** make_image's description listed each LoRA by its file name, with its trigger words (Civitai's, since 482).
What a LoRA is was not said: a chat model had only "colorfix" to go on.

**Changed:**
- **A lookup also reads the model's page** (`GET /api/v1/models/<id>`). Nothing more is sent: the id comes from the
  first answer. It keeps:
  - its tags (style, character, anime…, up to 8);
  - its description as plain text (600 characters; HTML, scripts and entities handled);
  - the strength its author suggests, read from the description ("Recommended weight: 0.8-1" → 0.8–1; "strength
    0.7 ~ 0.9"; "weights 1 to 1.2").
  - The page failing leaves the lookup as it was.
- **make_image's list** now gives each looked-up LoRA as `"colorfix" (Anima Colorfix; style, anime; strength 0.8–1
  suggested; its page says: “Fixes washed-out colors…”; trigger words: colorfix, vivid colors)`.
  - The Civitai name is given when it differs from the file's.
  - The description is cut to 140 characters, on one line, in quotes, as "its page says". It is the author's text,
    not instructions.
- **The card** shows the tags and the suggested strength, and the description: 3 lines, tap for all of it. A ↻ button
  looks a LoRA up again.
- **Look up all** also looks again at LoRAs looked up before this version, which have no page details yet.

**How it was checked:**
- Unit:
  - the page as it came for a real LoRA (text, tags, "0.8-1"), and HTML entities;
  - the forms a strength is written in, and numbers that are not one;
  - the chat model's line, cut and quoted;
  - a lookup asking the version, then the page, and a page that fails;
  - imageChoicesText with the line.
- e2e (ondevice.spec): the card's tags, strength and description. After the lookup, a chat message's make_image
  description has `"colorfix" (Anima Colorfix; style, anime; strength 0.8–1 suggested; its page says: “…”; trigger
  words: colorfix, vivid colors)`, and the LoRA not on Civitai by its name only.

**Not tested on a phone:** Civitai's model page from the phone.

**Gate (483):** lint 0; unit 2130 passed; e2e 638 passed, 1 skipped, 0 failed.

## 484. Speech: the audio heard on the GPU while the CPU writes the text

**Asked:** "okay add those" (faster transcription), and "is this unrelated to what we did with the npu that is broken?"

**Why:** the owner's phone took 24:25 for 2:07:10 of Japanese (479's note). Of that, 19:59 was hearing the audio
(the audio encoder) and 4:02 was writing the text. The four lanes (472) speed up the writing only. Hearing is the
part to move.

**How it differs from the NPU run that gave wrong text (425):** "NPU (experimental)" puts all of the model, both the
encoder and the text decoder, on llama.cpp's Hexagon backend. Its text was wrong, and which part broke is not known.
This change keeps the text part on the CPU, as for a plain CPU run, and moves only the encoder:
- **CPU + GPU for hearing** (new): the encoder on the Adreno, through llama.cpp's OpenCL backend. The chat models use
  that backend already (decision 309). The encoder's operations are all ones it has: the 2-D convolutions (im2col and
  matrix products), GELU, norms, softmax and attention.
- **CPU + NPU for hearing** (new, experimental): the encoder alone on the NPU. Run beside the CPU, it also tells which
  half the NPU broke: right text here means the decoder was the broken part.

**Changed:**
- **The engine** (`asr::load`, `hear_device`) gives the encoder its own device (`mtmd` `device`). The text part stays on
  the CPU with its 4 lanes.
  - A device that will not take the encoder at load: the CPU does it, and the Done line says why.
  - One that fails while reading a piece: the encoder is made again on the CPU (`hear_on_cpu`) and that piece is read
    again, in both the one-lane and the lanes paths. The Done line then says so.
- **JNI and the plugin:** where it runs is now one of four (0 CPU, 1 all on the NPU, 2 hearing on the GPU, 3 hearing
  on the NPU), in place of yes/no NPU. The engine names it ("cpu+gpu (hearing on GPUOpenCL)"). The plugin answers
  `gpu-hear` or `npu-hear`, with the device.
- **Run on** lists: CPU, CPU + GPU for hearing, CPU + NPU for hearing (experimental), NPU (experimental). The CPU
  stays the default until the GPU is seen to give the same text. The Done line says "llama.cpp · CPU, heard on the
  GPU", or the CPU and why.

**How it was checked:**
- **Host:** asr_test takes a hearing device (its 10th argument). This machine has no GPU, so the CPU device stood in.
  This goes through the same path the phone's GPU takes: the encoder on a device of its own, the text on the CPU.
  With the real Qwen3-ASR 0.6B, the text was the same as without. The engine said "cpu+cpu (hearing on CPU)".
  scripts/test-llama-host.sh: ALL PASSED.
- **App:** unit asr.test (the four choices, kept per model); e2e transcribe.spec (the choice reaches the engine, the
  Done line names it, and a GPU that cannot take it says why).
- The Java compiles.

**Not tested on a phone:** all of the GPU and NPU part – the encoder on the Adreno, its speed, and whether its text is
the same as the CPU's. To compare, transcribe the same clip with CPU and with CPU + GPU for hearing, and read the Done
lines: "Hearing the audio took …". If the GPU's text is wrong or slower, it stays an option, not the default.

## 485. Anima LoRAs from Civitai, downloaded in the app

**Asked:** "okay add those" (482's next step: download LoRAs from Civitai in the app, by search or a pasted link).

**Checked against the live API first:**
- `GET /api/v1/models?types=LORA&baseModels=Anima&query=…` finds Anima LoRAs. Each has its versions, each version its
  files with their size and SHA-256.
- A download (`/api/download/models/<version>`) answers 401 without a key: Civitai asks for an API key to download.
  Looking up and searching need none.

**Changed:**
- **Studio › LoRAs › 🌐 Find LoRAs for Anima on Civitai:**
  - Opened, it shows the most downloaded ones; the box searches.
  - A pasted link finds that model, its version first: a model page with or without modelVersionId, a download link,
    or an AIR (`urn:air:…:civitai:123@456`).
  - Each result has its example picture (blurred from R up), its name, author and downloads, a version picker, the
    base model (said when it is not Anima) and size, and its trigger words. Then ⬇ Download, or ✓ On this phone, and
    ↗ Civitai.
- **The API key** is kept in the app's settings (`civitaiKey`), and left out of a backup without keys, like the other
  keys. Without one, Download says where to get one (civitai.com › Account settings › API keys). It is put on the
  download link as Civitai's `?token=`, which goes to civitai.com only, not to the file host it sends on to. Error
  messages never carry the link.
- **The download** is the app's own model downloader (resumable). It newly takes a Civitai download link only:
  - into the LoRA folder only (`anima-loras`);
  - only with the file's SHA-256 from Civitai, so what arrives is checked against it and nothing else can be kept;
  - with Civitai's size given in KB, checked as bytes when exact, else the SHA-256 alone checks it.
- **The file:** its name is made plain (letters, digits, . _ -), and taken names get -2, -3…. It is kept with what
  Civitai says of it, as a lookup would (482–483): its words, examples, tags and strength. A chat model is told what
  it is. A file Anima Turbo cannot use is said to be so.
- **Errors:** a 401 or 403 says the key was not taken. A checksum or size mismatch says what came was not the file,
  and nothing is kept.

**How it was checked:**
- Unit (civitai.test): the search address, a next page kept only when Civitai's, links and AIRs (and a look-alike host
  refused), a version's file (exact and inexact sizes, no SHA-256 → none), a model's versions with what each says, the
  file name, and the key on the link.
- JVM (CivitaiLoraTest): the downloader takes a Civitai LoRA link with its checksum into the LoRA folder. It refuses
  one without the checksum, into another folder, over http, from a look-alike host, or another Civitai path. Hugging
  Face is as before.
- e2e (ondevice.spec), with a fake Civitai and downloader:
  - opened, the most downloaded; a model without a .safetensors left out; a search's words sent;
  - no key: asked for, nothing downloaded;
  - with one: the download link with `?token=`, the plain name, the LoRA folder, the SHA-256;
  - the library card with Civitai's name and words; ✓ On this phone;
  - a pasted link with its version picked.

**Not tested on a phone:** a real download from Civitai (the key, its redirect to the file host, and the checksum
check of the real file).

**Gate (484–485):** lint 0; unit 2135 passed; e2e 640 passed, 1 skipped, 0 failed. JVM CivitaiLoraTest passed; the Java compiles; scripts/test-llama-host.sh: ALL PASSED. A first gate stopped on the key-handler rule (decision 340): the search box had an `onkeydown` property, which would have eaten every key but Enter. It is a listener now, and the e2e types into the box with Backspace.

## 486. Pictures in chats kept apart from the chats: a picture-heavy chat no longer fills the page's memory

**Asked:** "A chat has about 292 generated images. Now I am in that chat … just chatting. I am using claude. While it
is generating a response. I back out of app to another different app. A few minutes I go back and I see the app has
crashed so I need to resume claude again."

**Why:** every picture made in a chat was a data URL inside its message (the picture of a message, make_image and
show_image results, roleplay pictures, a swipe's versions). A chat of ~300 of them held its pictures as text in the
page's memory, and every chat's messages are loaded into memory in the background after start (decision 260). The
page's memory is the WebView's process, which Android ends first when an app is in the background and memory is
short. The app then starts its screen again (MainActivity's renderer handler), so the reply being written is cut off.
Every save of the chat (the end of a run, learning, an edit) also copied the whole chat, pictures and all, while the
reply was running.

**Changed:**
- **The picture store** (`store.pics`, `picstore.js`):
  - a picture made in a chat is a Blob in the database, under its fingerprint ("pic:<sha-256 prefix>.jpg"), so the
    same picture is kept once, a forked chat's too;
  - its message holds `ocmpic:<id>`, a few dozen bytes. Pictures under 4 KB stay inside the message.
  - Pictures you attach stay inside your message: the model reads them from there.
- **When it moves:** a chat is saved with its new pictures moved out first (persist). A chat saved by an earlier
  version is moved over when its messages are read, at start or in the background, and saved again. So the 292-picture
  chat shrinks the first time the app reads it.
- **Showing:** a picture is read when it is shown, as an object URL. The chat's are let go when another chat is
  opened. The picture of a message, pictures under replies, roleplay pictures, the gallery and the roleplay scene
  background all read it this way. The viewer gets the picture itself.
- **Exports** (the Chronicle .json chat file, the illustrated .html page) carry the pictures inside them again.
- **Backups:**
  - **Making one:** each picture goes in as a file of its own (`pics/<id>`), read one at a time, by Backup now and by
    the automatic backup's worker (backupsource.js).
  - **Restoring:** both backup readers put them back; one already on the phone is that picture.
  - **Older backups:** ones with pictures inside their chats restore as before, and are moved over when read.
- **Pictures no chat refers to** (a deleted chat or reply, a picture drawn again) are deleted, at most once a day:
  - only once every chat's messages are in memory;
  - not at all when a chat could not be read;
  - never one kept this run.
- **Also (485's key):** the Civitai key is one of the keys kept in the Android Keystore (TOP_SECRETS), not in the
  database, like the others.

**How it was checked:**
- **Memory, in Chromium:** the page's JavaScript memory with a chat of 120 pictures of 116 KB each, opened. The
  earlier version: 29.8 MB. This one: 11.3 MB, the app's baseline: the pictures are no longer in the page's memory at
  all.
- **Unit (picstore.test):**
  - a picture becomes a reference, kept once, and reads back the same;
  - small pictures, references and web addresses are left;
  - every place a message keeps one (roleplay pictures, shown pictures, make_image, a swipe's versions) is moved, and
    your attached pictures are not;
  - an export copy gets them back;
  - a picture drawn again during the move is not overwritten;
  - the sweep deletes what no chat refers to, but not what was kept this run;
  - a missing picture reads as nothing.
- **Unit (backuprestore.test):** a backup has `pics/<id>`, and restoring puts the same bytes and type back.
- **e2e (picstore.spec):**
  - a chat saved with its picture inside (as the earlier version did) is shown, and saved again with a reference
    (the stored chat under 1.5 KB, the picture in the store);
  - opened again, the picture comes from the store as an object URL and draws at its size;
  - the viewer gets the picture itself;
  - the .json export has the picture inside it and no reference.

**Not tested on a phone:** the background run itself – that Android no longer ends the WebView while Claude writes
with this chat open. The memory it held is gone, which was the cause seen. If it still happens, the error log's
"renderer gone" lines (decision 406) say whether Android ended it for memory.

**Gate (486):** lint 0; unit 2141 passed; e2e 641 passed, 1 skipped, 0 failed.

## 487. The app ending while a picture is made: what the image engine was doing is recorded, and an Error no longer closes the app

**Asked:** "figure out what causes the app to crash when it is in the foreground while generating an image."

**What can end it, from the code** (no record from the phone yet):
1. **Memory.** The image engine runs as processes the app starts (local-dream's server, the Anima Turbo engine), with
   several GB on the NPU. Android's low-memory killer knows only the processes Android registered: when memory runs
   out, it ends the app's own process, and the engine and the rest of the app's process group go with it. Decision 346
   saw this with Anima Turbo keeping its prompt reader loaded. Claude Code in the app's Linux and an on-device text
   model add to the same budget.
2. **The screen's WebView ended alone** (for memory): the app starts its screen again, which looks like a crash.
3. **A Java Error on the image plugin's own threads.** The worker that makes pictures, and the threads that read the
   engines' output, caught `Exception`, not `Error`. An `OutOfMemoryError`, for example while turning a big picture
   into base64 text (a 2048² picture is copied several times there), escaped the thread, and on Android that closes
   the whole app. Decision 471 fixed the same in the speech plugin.

**Changed:**
- **What the image engine is doing is recorded** (`DreamState`, like the text model's record, decision 433), in a
  small file written as it changes (a few times a picture): the model, the kind, the size, the LoRAs, the phase
  (loading the model, drawing step n of m, loaded between pictures), and the phone's free memory when the picture
  began and the least it had while it was drawn. Letting the engine go removes it.
  - **At the next start** the last process's record is kept ("dream-ended", the last 6). PhonePlugin.lastExits hands
    it to the page with Android's record of why the app ended, matched by process id.
  - **In the error log**, the line about why Chronicle stopped then says, e.g.: "… Android closed it to free memory.
    It was in front and held 900 MB. The image engine was drawing with Nova Anime Turbo at 1024 × 1024 (step 5 of 8),
    with 2 LoRAs. The phone had 3.3 GB free of 11.2 GB when it began, and 310 MB at the least while it worked." A
    picture cut off this way is also said at once, in a toast.
  - **When only the screen's WebView was ended**, its note carries the same record.
- **Errors on the image plugin's threads** (making a picture, starting the engine, upscaling, imports, and the threads
  reading the engines' output) are caught: the picture fails with a message, and the app stays. An out-of-memory error
  says "the app ran out of its own memory handling the picture – try a smaller size".

**How it was checked:**
- Unit (exits.test):
  - the record worded for each phase, and none for an ended engine;
  - it goes with Android's record of the same process, not another's, and is told at once while drawing;
  - the WebView's note with the record.
- The Java compiles. The record and the error-catching run only on the phone.

**Not tested on a phone:** which of the three it is on the owner's phone. The next time it happens, the error log
(Settings › Data › 🧾 Error log) says why Android ended the app, what the image engine was doing, and how much memory
was free. That tells which fix comes next: a smaller budget for the engine, the prompt reader not kept, or something
else.

**Gate (487):** lint 0; unit 2144 passed; e2e 641 passed, 1 skipped, 0 failed. The Java compiles.

## 488. A damaged secure connection said plainly

**Asked:** a screenshot of a Claude Opus reply that ended in "Network error talking to Anthropic (SSLProtocolException:
Read error: ssl=0x…: Failure in SSL library, usually a protocol error error:1e000065:Cipher functions:
OPENSSL_internal:BAD_DECRYPT … DECRYPTION_FAILED_OR_BAD_RECORD_MAC …)", with "bug? I ask it to search online and image
gen".

**What it is:** the phone's TLS library (BoringSSL) found that a record of the encrypted reply arrived altered: its
integrity check (the MAC) failed. That is the network path – unsteady Wi-Fi, a switch between Wi-Fi and mobile data
(the owner's status bar showed both, and Wi-Fi calling), a middlebox. It is not the app's own code:
- each request has its own connection, read on its own thread;
- Stop aborts only that request's connection;
- Android's HTTP stack takes a connection that failed out of use, so a retry has a new one;
- the web search and the picture ran between Anthropic requests and touch no connection of theirs.

The app already reads this as a network error and tries the request twice more (after 4 s and 12 s) before it says so.
Here all three failed.

**Changed:** the message is said plainly ("Network error: the connection to Anthropic was damaged on the way – the
encrypted data arrived altered (BAD_RECORD_MAC). That is the network, not Anthropic or the app: usually unsteady Wi-Fi,
or a switch between Wi-Fi and mobile data while the reply came. Tap Retry; if it keeps happening on this Wi-Fi, try
mobile data.") in place of a screenful of OpenSSL, for Anthropic and for the other providers' streams. A secure
connection a network intercepts (SSLHandshakeException, Trust anchor) is said plainly too. Both are still network
errors, so they are still tried again.

**How it was checked:** unit (transient.test): the owner's own text worded plainly and still retryable; a handshake
intercepted; other errors left as they are.

**Not tested on a phone:** nothing native changed.

**Gate (488):** lint 0; unit 2146 passed; e2e 639 passed, 1 skipped, 2 failed: perf:9 and perf:80, two timing tests of the page while a reply streams. They passed alone twice. Nothing here touches that path: only an error message's words.

## 489. LoRAs: a LoRA added is looked up on Civitai at once; Look up all does only what is new

**Asked:** "when adding new lora I have to find to look it up on civitai. We only have a look up all button. It should
skip the already looked up and only do the things it hadn't done yet"

**Before:** Look up all skipped the LoRAs found on Civitai, but not the ones Civitai did not have: those were looked up
again every time. A LoRA you added was not looked up until you found it in the list, or used Look up all.

**Changed:**
- **A LoRA added** (＋ Add a LoRA file) is looked up on Civitai at once. The line under Add says what was added and
  what Civitai has of it ("On Civitai: Anima Colorfix · v1.0", or "Not on Civitai"). It can be turned off: "Look up
  each LoRA I add on Civitai", on by default. A LoRA downloaded from Civitai (485) comes looked up already.
- **Look up all does only what is new:** the LoRAs not looked up yet. A LoRA found on Civitai is done, and so is one it
  did not have, which has its own Look again. One found before decision 483 still gets its page details.
- **The button says it:** "🔎 Look up 2 new on Civitai", or "✓ All looked up on Civitai" with nothing to do.

**How it was checked:** e2e (ondevice.spec, the LoRA manager test):
- "Look up 2 new" before, "✓ All looked up" and disabled after (one found, one not);
- a LoRA added is looked up at once, only it (its fingerprint read once), and the line says what Civitai has;
- turned off, one added is not looked up, and the button says "Look up 1 new".
- The tests' fake image engine now has a fake Civitai, so a LoRA added in any test never asks the real one.

**Not tested on a phone:** nothing native changed.

**Gate (489):** lint 0; unit 2146 passed; e2e 641 passed, 1 skipped, 0 failed.

## 490. A swiped-back version keeps its own Claude thinking

**Asked:** "agent chat. regenerating, going back to previous message. Claude still remembers the previous message?"

**Answer:** No. Claude is sent only the version on screen:
- Claude Code chats fork the session to before the message (253, 389).
- API chats send the chat as it is, and memories follow the version on screen.

One gap was found. The thinking blocks Claude's API hands back (kept so the next turn can show them again) were not saved per version. After swiping back, the message still held the newer version's blocks. Those blocks were never sent, because they are replayed only when their text matches the message. But the version swiped back to went without its own thinking.

**Changed:** `anthropic` and `reasoningKey` are saved with each version (ALT_FIELDS in engine.js), like the text and rounds.

**How it was checked:** e2e (anthropic.spec, new test):
- send, Retry, then swipe back to version 1, then send again;
- the request carries version 1's thinking block and text, and nothing from version 2.

**Not tested on a phone:** nothing native changed.

**Gate (490):** lint 0; unit 2146 passed; e2e 642 passed, 1 skipped, 0 failed.

## 491. Skill files open and edit in the Skills screen

**Asked:** "skill files can I also open and edit them? right now they are just texts."

**Changed:**
- **Files open:** Settings › Skills lists each file of a skill as a button (📄 style.md). Tapping it opens the file under the list, with:
  - its name (editable, so the file can be renamed or moved into a folder, e.g. notes/style.md);
  - its text;
  - its size;
  - Save file, Close and Delete file.
- **New files:** "＋ New file" adds one.
- **Saving:** a file is saved on its own; the skill's description and instructions are left as they are.
- **Names:** cleaned like the agent's `edit_skill` does (no leading /, no ../). SKILL.md and names already used are refused with a reason. A renamed file keeps its place in the list.
- **Size:** files over 200,000 characters are cut, the same limit as the agent's.
- **Claude Code:** sees the change on the next message, because the skills sync compares a hash of every file.

**How it was checked:**
- unit (skills.test): edit, rename in place, a path cleaned, names refused, the size cut, delete;
- e2e (skills.spec, new test): open, edit and save, rename, a used name refused, close, add, delete; reopening the screen shows the saved files and text.
- A phone-width screenshot was looked at.

**Not tested on a phone:** nothing native changed.

**Gate (491):** lint 0; unit 2147 passed; e2e 643 passed, 1 skipped, 0 failed.

## 492. A switch for Claude Code's idle compaction

**Asked:** "it does idle auto compact so I want to stop it in chronicles. Can you put a toggle or button somewhere in the settings?"

**Changed:**
- **The switch:** Settings › Account & models › Claude Code in Linux has "Compact a long chat when it is left alone", shown once Claude Code is installed. It is Claude Code's own setting: with it on, a chat of about 200K tokens or more left alone for about an hour is compacted before its cache runs out.
- **What it writes:** only `idleCompaction` in Claude Code's settings.json (`${CLAUDE_CONFIG_DIR:-~/.claude}/settings.json`):
  - off writes `"idleCompaction": false`;
  - on removes the key, which is Claude Code's default.
  - Everything else in the file is kept, and the file is written through a temporary file.
  - A file that is not a JSON object is left alone, and the reason is shown.
- **What it shows:** the file, not a setting kept in Chronicle. The status check reads that one value with a small Node filter, so a value set by hand shows too, and nothing else from the file leaves Linux. An unreadable file disables the switch with a note.
- **Open chats:** Claude Code reads its settings when it starts, so with Claude Code running, the message says to Restart.
- **Not touched:** compacting when the context is full stays on, and DISABLE_AUTO_COMPACT is not used, since it would turn both off.

**How it was checked:**
- unit (ccidlecompact.test): the real bash and Node scripts on a temporary HOME:
  - off creates the file;
  - on removes the key;
  - other keys, including a quote in a value, are kept;
  - a value set by hand is read;
  - bad JSON and a JSON array are left untouched;
  - no temporary file is left behind.
- e2e (ccidlecompact.spec): the switch on the card off then on, read back on Check again, a refusal sets the box back, and an unreadable file disables it.

**Not tested on a phone:** that Claude Code, run through its ACP adapter, honours `idleCompaction` from settings.json. The docs say the setting needs Claude Code 2.1.290 or newer, and that user settings apply to every session. Whether a running Claude Code picks the change up without a restart is also not checked, so the message asks for a Restart.

**Gate (492):** lint 0; unit 2151 passed; e2e 645 passed, 1 skipped, 0 failed.

## 493. Anima Turbo starts from a picture and paints a part (a picture encoder built on the PC)

**Asked:** "what should I do if I want to rebuild my anima model to support masking and full on reference image to start with?", then "sure" to the plan: an encoder built on the PC, and the engine and app side made ready for it.

**Why no model rebuild:** the phone's Turbo engine had only the decoder (`dec.bin`: the tiny Wan 2.1 decoder, taew2_1). The encoder half of the same small MIT model turns a picture into the latent the drawing model starts from. It does not depend on the drawing model, so one `enc.bin` with a build's sizes serves every Anima Turbo build.

**Changed:**
- **The PC script** (`scripts/novaanime/export_enc.py`, our own code):
  - It writes one ONNX per size in the layout `build_small_ms.sh enc` reads, as for the decoder and the guide reader.
  - A single picture is encoded as TAEHV encodes a one-frame video: the frame repeated to the four frames that fold into one latent frame. With four equal frames this reduces to an explicit form (two frame streams after the first time pooling, one after the second), and that form is what is exported.
  - `check` compares it with the general time-parallel computation and, with `--comfyui`, with ComfyUI's own encoder.
  - `shapes` checks every exported file in onnxruntime.
  - `pack_for_phone.py` packs `enc.bin` when it is in the folder, and says at which sizes the model will start from a picture.
- **The engine** (`pipeline.cpp`, `engine_main.cpp`):
  - A request may carry `init` (R, G, B planes of floats), `encBin`, `change` (0.05–1) and `mask` (floats, 1 = redraw).
  - The encoder's graph for the size is loaded, run once and let go. Both layouts of its input and output are taken.
  - **The steps:** `change` sets the start, t = change on the same shift-3 curve, and the steps are spread evenly from there down. ComfyUI's KSampler instead cuts `int(steps / denoise)` steps, which at 8 steps moves in jumps; its denoise 0.9 is the whole schedule. change 1 is the usual schedule exactly.
  - **The start:** the encoded picture noised to the first level with the seed's noise.
  - **A mask,** as ComfyUI's KSamplerX0Inpaint:
    - before each step, outside the mask is the start picture noised to that level;
    - after the model, the picture estimate outside it is the start picture's;
    - at the end, the latent outside it is the start picture's;
    - after decoding, the unpainted pixels are pasted back from the original. The app's mask is hard-edged, so the paste-back mask is softened over 6 pixels outside the painted edge: the painted part is all new, and there is no seam.
    - The mask at the latent's size is the mean of each 8 × 8 block.
  - A start picture with a guide picture, or a mask without a start picture, is refused.
- **Java:**
  - `StartInput` writes the picture's three planes and the mask (grey times alpha); a mask that paints nothing is refused.
  - `generateTurbo` treats the picture as a guide when `guideFile` is sent, else as a start through the model folder's `enc.bin`. The error says where to add one.
  - `importFile` takes `as: "enc.bin"` (a .bin, for an Anima Turbo folder only) and reads its sizes (TurboSizes). A file naming none is deleted and refused.
  - A zip with `enc.bin` reports its sizes too.
- **The app:**
  - A model with `encSizes` (`turboStarts`) shows "Use the picture": **Start from it** (the default: how much to change, and painting) or **Follow its layout only** (the guide picture of 359).
  - The model's card has "🖼 Add picture encoder (enc.bin)". It keeps the sizes the encoder has among the model's own, and then shows "🖼 Picture encoder ✓".
  - A size the encoder lacks is refused with the sizes it has.
  - The chat's `make_image` starts from the picture (with `mask_areas` or a mask file) on such a model. Its description says so.
- **The PC guide:** `docs/anima-start-picture-handoff.md`.

**How it was checked:**
- **The script:** run here with CPU torch on the real taew2_1 weights (from madebyollin/taehv, loaded as tensors only).
  - The export form equals the time-parallel encoder exactly (0 difference).
  - A test picture's encode → decode round trip was 35.9 dB at 512 and 36.2 dB at 768.
  - The ONNX files matched torch to 1e-6 at 512², 384 × 672 and 1024².
  - The comparison with the taehv repository's own encoder was not run: running downloaded code was refused here. The PC check against ComfyUI's encoder takes its place.
- **The engine:** host test (`scripts/test-anima-host.sh`):
  - the start levels;
  - the encoder's input and output layouts;
  - the latent mask's means;
  - a toy run in which the kept part stays exactly on the start picture's noised path at every step and ends on it, while the painted part reaches the model's picture;
  - the softened paste-back mask (1 over the painted part, ramping down outside it);
  - the pixel paste-back.
- **Java:** `StartInputTest` (JVM): the planes, the mask's grey times alpha, "paints nothing", the change range, and the request.
- **The app:**
  - unit tests (`loras.test`): encoder sizes kept among the model's, start versus guide, and the size refusal;
  - an e2e test (`ondevice.spec`): an imported build is a guide only; the encoder is added on its card; a start picture is sent with its change; a painted part is sent with its mask; a size the encoder lacks is refused; "Follow its layout only" sends the guide as before.

**Not tested on a phone:** all of it on the NPU, namely:
- whether the encoder converts and runs (QNN);
- how the pictures look, and the seam at a painted part's edge;
- how long the encoding takes.
The PC steps have not been run.

**Gate (493):** lint 0; unit 2152 passed; e2e 645 passed, 1 skipped, 1 failed: voicemode:29, which then passed alone twice (a timing test, untouched here). Host test (`scripts/test-anima-host.sh`): all passed. JVM `StartInputTest`: passed.

## 494. The picture encoder for every Anima Turbo model, and a guide for other users

**Asked:** the owner built `enc.bin` (check: 0 difference from ComfyUI's encoder, 27–30 dB round trip on a real picture, 14 MB, the PC's NPU simulator at correlation 0.9999994), asked "why does it had to be built on my pc?" and "can't be built in?", then "no need just add instructions for other users".

**Answer given:** the compile step needs Qualcomm's QAIRT tools, which need a Qualcomm sign-in and licence and run on x86 Linux. The file must also match the runtime version the app carries (2.50.40), and the owner's PC is the setup proven to make files the phone loads. The file is not tied to that PC: it runs on any 8 Elite phone. The owner chose not to host it, so the app gets no download for it.

**Changed:**
- **A guide for anyone:** `docs/anima-start-picture.md`. It covers:
  - what is needed: QAIRT 2.50.40, sebekblessing's build scripts, a Python, taew2_1, and ComfyUI optionally;
  - the check, export and compile steps;
  - adding the file on the phone, and what to expect, with the owner's numbers as reference.
- The NovaAnime model card (`scripts/novaanime/share/README.md`) has a short section pointing to it. The card button's tooltip points to it too.
- **Every Anima Turbo model takes the encoder,** not only models added from a zip. That includes the listed ones (Anima Turbo v1.1, NovaAnime), which other users download in the app.
  - A listed model's encoder sizes are kept by its id (`od().encSizes`) and dropped when the model is deleted.
  - The sizes kept are those the model makes.
- **Java:** `enc.bin` goes beside the drawing pieces, which a listed model's zip unpacks a folder or two down.
  - A failed or cancelled encoder import deletes only `enc.bin`, never the model's folder. The old cleanup would have deleted the whole folder on a cancel.

**How it was checked:** e2e (`ondevice.spec`, new test). The listed Anima Turbo v1.1 gets the encoder on its card:
- it goes into its own folder;
- only its sizes are kept (not 1024 × 1024);
- it is still there after a reload;
- a start picture is then sent with its change and without the guide.

The 493 test still passes.

**Not tested on a phone:** the encoder on a listed model's nested folder, and everything of 493 on the NPU.

**Gate (494):** lint 0; unit 2152 passed; e2e 647 passed, 1 skipped, 0 failed.

## 495. One picture encoder for all Anima Turbo models

**Asked:** "I have to attach the encoder per model? I have 3 anima model so 3 x 14mb is big"

**Changed:**
- **Where it lives:** the card button puts `enc.bin` in a folder of its own, `anima-encoder` in the models folder.
- **Every Anima Turbo model uses it,** at the sizes each makes: listed models and models added from a zip.
- **A model's own encoder comes first,** for one that came in its zip (`encFromZip`).
- **Java:**
  - `StartInput.encoderFor(modelDir, sharedDir)` picks the model's own encoder, else the shared one; the error names neither.
  - `StartInput.dropCopies`: after the shared encoder is added, copies of it inside model folders (added on each card by 494's build) are deleted when byte for byte the same, up to three folders down. A different encoder (from a zip) is kept, and so is a file outside a model's folder. The bytes freed are said.
  - It reads a byte at a time through buffers: `readNBytes` and ranged `Arrays.equals` are newer than the app's minimum Android.
- **The app:**
  - The sizes are `od().encShared`. `withEnc` gives each Anima Turbo model the shared sizes it makes, for the catalogue's and one's own; the rows of one's own models go through it too.
  - Adding the shared encoder clears the per-model sizes of 494 (they were the same file). It says how many models now start from a picture, and what was freed.
  - Deleting a model leaves the shared encoder for the others. A shared folder deleted outside the app is forgotten at the next list.
- **The guide** (`docs/anima-start-picture.md`) says: add it once on any card.

**How it was checked:**
- **JVM** (`StartInputTest`, two new tests):
  - the own-then-shared order;
  - copies deleted beside a model's pieces and two folders down;
  - one byte different kept, a non-model folder untouched, and the shared file kept;
  - a second run frees nothing.
- **e2e:**
  - Two listed Anima Turbo models: the encoder is added once, on one card, into `anima-encoder`, and both show "Picture encoder ✓" with the sizes each makes, after a reload too. A start picture on one is sent without the guide.
  - A zip model: the encoder goes to the shared folder, and the 493 flow (start, paint, size refused, layout) still holds.

**Not tested on a phone:** as 493, and the deleting of copies on the phone's storage.

**Gate (495):** lint 0; unit 2152 passed; e2e 647 passed, 1 skipped, 0 failed. JVM `StartInputTest`: passed.

## 496. The picture encoder as an optional download

**Asked:** the owner sent the `enc.bin` built on their PC: "I think you can attach this one in GitHub as an optional download when they have anima". Asked where, they picked a release on the public `chronicle-harness` repository; `opencode-mobile` is private, so phones could not download from it.

**Changed:**
- **The file:**
  - 13,799,424 bytes, SHA-256 `2c868c25…c9a0d` (the owner's PC reported the same).
  - It names the seven sizes 384 × 672, 672 × 384, 512², 1024 × 576, 576 × 1024, 768² and 1024², and the ports `rgb` and `lat` (checked with `pack_for_phone.py`'s own reader).
- **The release:** creating it from this session was refused ("Creating, editing, or deleting releases is not permitted for this session type"), so nothing was published. The owner makes it by hand: tag `anima-encoder-v1`, asset `anima-turbo-picture-encoder-8elite.bin`, plus taew2_1's MIT licence text. The release notes and licence file were handed over. Until it exists, the download fails with the error the downloader gives, and the file button still works.
- **The app** (`TURBO_ENCODER` in `ondevice.js`):
  - It is pinned: URL, size, SHA-256 and sizes.
  - Each Anima Turbo card without an encoder shows "⬇ Picture encoder · 13 MB" beside "📂 From a file". It is downloaded once (as `anima-encoder.bin` in the models folder), and every Anima Turbo model then starts from a picture at the sizes it makes.
  - It is found again on the phone after a reload, like the guide reader.
  - Without it, a picture on an Anima Turbo model is still a guide, and the note under it says where to get the encoder.
- **Java:**
  - `ModelStorePlugin.encoderRelease` allows that one release path on github.com (`/amon28/chronicle-harness/releases/download/anima-encoder-vN/<name>.bin`, no query), only with a SHA-256. GitHub's redirect to its file host is followed, and the content is checked against the hash.
  - `StartInput.encoderFor` looks for a model's own encoder, then one added from a file, then the downloaded one.
- **Docs:**
  - `docs/anima-start-picture.md` says most people just tap the download.
  - The NovaAnime card and THIRD_PARTY.md credit taew2_1 (MIT, Ollin Boer Bohan).

**How it was checked:**
- **JVM** (`StartInputTest`):
  - the order own → from a file → downloaded;
  - the release check: only https, this owner and repo, an `anima-encoder-vN` tag and a `.bin`, with a hash. It refuses another owner, the `latest` tag, an `.apk`, `..` and a look-alike host.
- **e2e** (`ondevice.spec`, new test):
  - without it, the note names the download;
  - one download from a card, pinned (URL, name, size, hash), and both listed Anima Turbo models show ✓;
  - kept after a reload and not fetched again;
  - a start picture is sent without the guide.
- The 493–495 tests still pass.

**Not tested on a phone:** the download itself (the release does not exist yet), and everything of 493 on the NPU.

**Gate (496):** lint 0; unit 2152 passed; e2e 648 passed, 1 skipped, 0 failed. JVM `StartInputTest`: passed.

## 497. Files attached in a Claude Code chat reach Claude Code

**Asked:** (screenshots: four files attached, "Read the handoff… do the handoff", and Claude Code searching the PC for a handoff) "Looks like it didn't see it but the files are in the workspace. I had to say the files are here. Is it how the messages are sent that it doesn't see I sent files?"

**Why:**
- Yes, it was how the message was sent. Every other model gets a message's attachments as `<file>` blocks before the typed text (`engine.js`, `fileToPrompt`).
- The Claude Code path (`acp-ui.js`) sent the typed text only, plus the paths of attached pictures.
- So the files were saved in the chat's folder, and their size was even counted under the message, but Claude Code was never told about them. It went looking for "the handoff" on the PC.

**Changed:**
- A message's attachments now go with it to Claude Code (and to a PC agent), first, as they do to any model:
  - a text file is read in;
  - a big file in the chat's folder is named with where it is;
  - a binary file is a short note with its path.
- `/workspace/` in those blocks (the Python workspace's name for the chat's folder) becomes the chat's folder as Claude Code sees it.
- The same applies to:
  - messages that were stopped before reaching Claude Code and go with the next one;
  - earlier messages sent as context to a new session.
- Claude Code's own slash commands go as typed, without attachments.

**How it was checked:** e2e (`ccfiles.spec`, new; the real acp-bridge with the fake agent). Two files (`handoff.md`, `notes.txt`) were attached with a typed line. The prompt Claude Code received holds both files' blocks and contents before the typed line, and no `/workspace/` path. The test fails on the code before this change.

**Not tested on a phone:** nothing native changed; the real Claude Code reading a 13 MB file's note and finding it in its folder.

**Gate (497):** lint 0; unit 2152 passed; e2e 649 passed, 1 skipped, 0 failed.

**Also (496 follow-up):** the owner's PC agent published the release from `docs/anima-encoder-release-handoff.md`. GitHub's record of the asset, read from here: `anima-turbo-picture-encoder-8elite.bin`, 13,799,424 bytes, digest sha256:2c868c25…c9a0d (the app's pin). `LICENSE-taew2_1.txt` is beside it, and `latest` is still the APK's release.

## 498. A switch for Claude Code's own memory (auto memory)

**Asked:** after seeing `~/.claude/projects/*/memory/` in the terminal: "can I disable memories? the claude memories. Like the automatic idle compaction. perhaps a toggle too."

**Changed:**
- **The switch:** the Claude Code card has a second one, "Let Claude keep its own memory notes". It is Claude Code's `autoMemoryEnabled` in its settings.json, not Chronicle's memories.
  - On is Claude Code's default: Claude writes notes in `~/.claude/projects/<folder>/memory/` and reads `MEMORY.md` at each session's start.
  - Off: nothing is written or read. The notes already there are kept; the info text says they can be deleted in the terminal.
- **The writer is shared** with 492: `ccSettingCmd(key, on)` switches only the keys it knows (`idleCompaction`, `autoMemoryEnabled`).
  - Off writes `false`; on removes the key.
  - Everything else in the file is kept, through a temporary file.
  - A file that is not a JSON object is left alone.
- **The status check** reads both values with the same Node filter, so only those values leave Linux.
- **The answers** are `@@SET` and `@@SETFAIL`. 492's `@@IDLECOMPACT` and `@@IDLEFAIL` are still read.
- **The card's code:** both switches are made by one `ccSwitch`, created before the card is first drawn.

**How it was checked:**
- **unit** (`ccidlecompact.test`, the real bash and Node on a temporary HOME):
  - memory off, then idle off, both keys in the file, then memory on again, which leaves only idle's key;
  - an unreadable file shows unreadable for both, and is not written;
  - an unknown key is refused;
  - 492's answers are still read.
- **e2e** (`ccidlecompact.spec`): the memory switch off and on, with the command naming its key; idle compaction untouched; both read back on Check again. 492's tests are updated for the key named in the command.

**Not tested on a phone:** whether Claude Code, through its ACP adapter, stops writing and reading its notes when the key is false. The Agent SDK docs list auto memory as read whatever the setting sources, and `autoMemoryEnabled: false` as the way to turn it off.

**Gate (498):** lint 0; unit 2154 passed; e2e 650 passed, 1 skipped, 0 failed.

## 499. A persona's single tools: counted right by the context meter, and kept for Claude Code

**Asked:** (screenshot: a persona's "Create personas, characters…" group on, 1 of its 12 tools ticked) "my context goes to 13k to 23k. I tested with all tools enabled under it. same 23k context. So it sends all even I only enabled one?"

**What was found:**
- **Ordinary model chats** (the owner's "local-pc" is a custom endpoint) already sent only the ticked tool. Checked against the mock server:
  - "Load seldom-used tools only when needed" off: one creator tool 39K characters of tools, all twelve 71K.
  - On: the creator tools wait in load_tools either way, about 27–28K.
- **The context meter** counted otherwise. Its estimate (`contextBreakdown`) took every tool of every group that is on, in full. It ignored the persona's single tools and load_tools, and wrote the tool guidance without the load_tools and picks options. So it showed the same ~10K extra (the creator tools' ~35K characters) whether one or twelve were ticked.
- **Claude Code chats** really did get all of a group's tools. The "chronicle" MCP server's list (`hooks.ccTools`) applied the persona's groups but not its single tools, and calls were checked against that same list, so a tool taken away could be called too.

**Changed:**
- **`toolsAsSent(conv, model, { extra, more })`** in engine.js is the request's tool list, taken out of `currentTools` unchanged: groups, single tools, a phone model's small set, load_tools and loaded-tool order. The request uses it.
- **The meter** uses it through `hooks.toolsEstimate`, with the tool guidance written with the same options as the request's system prompt (load_tools, a small model's set, picked tools, Bypass).
- **`hooks.ccTools`** applies the persona's single tools: one given from a group that is off, one taken from a group that is on. So Claude Code and PC agents are listed only those, and a call to one taken away is refused ("not available in this chat").

**How it was checked:**
- **e2e `cctoolpicks.spec`** (the real acp-bridge with the fake agent listing and calling Chronicle's tools):
  - with one of twelve creator tools ticked, only `roleplay_presets` of them is listed;
  - a tool given on its own from a group that is off is listed, and the rest of that group is not;
  - `save_persona` is refused.
  - It failed before the change, listing all twelve.
- **e2e `ctxtoolpicks.spec`:** the meter's tool part with load_tools off and on, one tool versus twelve. One is over 6K tokens less than twelve without load_tools; nearly the same with it; and far less than all sent in full. Its comparison failed before the change.
- `ccbridge.spec` still passes.

**Not tested on a phone:** the owner's custom endpoint's own token count.

**Gate (499):** lint 0; unit 2154 passed; e2e 656 passed, 1 skipped, 0 failed.

## 500. A custom endpoint: Save at once, and the context typed is the one used

**Asked:** (screenshots: an endpoint at a PC's address with Context 60000, its model list timing out; the model picker showing its "local-pc" at 33K) "pressing save on this takes a long time for some reason. I set context to 60k but why in the model picker it shows 33k?"

**Why:**
- **Save** waited for the endpoint's model list (`listProviderModels`) before it closed. A server that does not answer `/models` kept it waiting until the request timed out.
- **The picker's context** came from the server's own model list when it gives one (vLLM's `max_model_len`, OpenRouter's `context_length`…). The endpoint's Context field came only after it.
  - The field was also saved as 32768 when left empty, so a typed number could not be told from the default.
  - "local-pc" is the name the server lists (the typed name was "local"), with its 32,768: 33K.

**Changed:**
- **Save** stores the endpoint and closes at once ("… saved – reading its models…"). The model list is read after, with the same toast when it comes ("N models in the model picker") and the picker refreshed.
- **The context field:**
  - A typed context is marked (`contextSet`), and `ownContext(p)` puts it first in `modelAbilities`: the user knows the server they started.
  - Left empty, the model list's figure counts, else 32K. An empty field shows "from the server".
  - Endpoints saved before have no mark: any number but 32768 counts as typed.
- If the server really has less room, a request it refuses as too long still teaches the app its limit (the learned limits, as before).

**How it was checked:**
- **unit** (`modelcaps.test`): typed beats the list; empty lets the list say it; the old records.
- **e2e** (`provctx.spec`, two new mock endpoints: one listing "local-pc" with `max_model_len` 32768, one whose list answers after 6 s):
  - 33K with the field empty; 60K once 60000 is typed, and shown again in the form; 33K again when emptied;
  - Save with the slow list is back in under 3 s, and its "1 model in the model picker" comes later.

**Not tested on a phone:** the owner's endpoint itself.

## 501. A turn Claude Code took by itself is kept when it ends

**Asked:** (screenshot: two "Claude Code went on by itself" replies) "This session has finished responding earlier. I closed the app and the new replies suddenly disappeared."

**Why (reproduced):** such a turn starts as a message whose first part is the note "(Claude Code went on by itself …)". Claude Code's text goes on in that same part. When the turn ended, `finishAuto` read "one part" as "nothing came after the note" and took the message out: from the screen as soon as it ended, and from the chat that is saved.
- The reproduction: the fake agent's turn after a background command. The stored chat had 2 messages, and after a reload the reply was gone.

**Changed:**
- **The end of the turn:** the turn remembers its note's length. It is empty only when there is no other part and its text is no longer than the note.
- **Restoring on start:** a reply saved on its own (decision 258) is put back on start only as the chat's last message. A later one in the stored chat was saved after that copy, for example a second turn Claude Code took while the first was still open, and the chat is no longer cut after the restored reply.

**How it was checked:** e2e (`ccbg.spec`, new). A text-only turn Claude Code took by itself is still there when it ends, and after a reload with the chat opened again. The test failed before the change (1 reply instead of 2).

**Not tested on a phone:** the owner's turns with tool cards. They were not taken out by this check (more than one part), so the restore change is the one meant for them, and it is not reproduced here.

**Gate (500, 501):** lint 0; unit 2155 passed; e2e 658 passed, 1 skipped, 0 failed.

## 502. The typed context also reaches a model kept from an earlier list

**Asked:** "you didn't fix the local pc context?" (after 500, the model picker still showed 33K for the owner's endpoint with 60000 typed).

**Why:** decision 500 put the typed context into the abilities of each model read from the endpoint's list. When the endpoint's list does not answer (the PC asleep, or the server not started), the picker keeps that endpoint's models from the last list that did answer (decision 193/420). The kept entries were left as they were, still with the 32K the server had stated then. A restart had the same problem: the cached list was used before the endpoint was asked.

**Changed:**
- `withOwnContext(models, providers)` (modelcaps.js): gives every model of an endpoint that has a typed context that context. This covers models just listed, kept ones and cached ones.
- It is applied in three places:
  - after every model list;
  - to the cached list on start;
  - right on Save, so the picker shows the new figure before the list is read again.
- **Stale lists:** a model list that answers after a newer one was asked for (a second Save, or a slow endpoint) is not used. It was read with the old settings and would put the old context back.

**How it was checked:**
- **unit:** `modelcaps.test`, `withOwnContext`.
- **e2e:** `provctx.spec`, new test. The mock endpoint answers once with 32K, then its list fails. 60000 typed shows 60K in the picker, and still 60K after a restart, from the cache.
  - The slow-list test (500) now runs on its own. With both endpoints in one test, every refresh waited 6 s behind the slow one, and the "emptied → 33K" step timed out.

**Not tested on a phone:** the owner's endpoint itself.

**Gate (502):** lint 0; unit 2156 passed; e2e 660 passed, 1 skipped, 0 failed.

## 503. A rate limit is named for the provider that set it

**Asked:** (error on a reply) "HTTP 429 – rate_limit_error: Rate limit exceeded (minute window). Retry after 26s. / You hit an OpenCode Go usage limit — open the menu to see when it resets." – "not using opencode go model".

**Why:** after a failed reply, any error with "429" or "rate limit" in it got the OpenCode Go note. That included the models of a custom endpoint, Zen and others. Go's usage was then read and a resume was planned at Go's reset, which says nothing about that provider.

**Changed:**
- `rateLimitNote(model, error)` (transient.js) decides the note:
  - **An OpenCode Go model:** as before. The note, Go's usage read again, and auto-resume at its reset.
  - **Any other model:** "<endpoint name> (or OpenCode Zen, or the provider) is limiting how often it can be asked – its own limit, not OpenCode Go. Tap Retry in N s, or switch model."
    - The wait comes from the provider's own "retry after / try again in" figure (s, ms or minutes). Without one, it reads "in a moment".
    - Nothing of Go's is read, and no resume is planned.

**How it was checked:**
- **unit:** `transient.test`, the Go and non-Go notes and the wait figures.
- **e2e:** `ratelimitnote.spec`, new. The mock endpoint answers with the owner's exact error. The note names "My PC" with "Tap Retry in 26 s", with no Go words and no planned resume. A Go model's limit still gets Go's note. `autoresume.spec` is unchanged and passes.

**Not tested on a phone:** the owner's endpoint itself.
- **Also** (owner: "ctx for it is now 90k, I hit save. still 33k here. Is it the favorite keeping cache?"): favourites keep only the model's id. The Favorites tab shows the same model entries as All. `provctx.spec` gained that exact case: a favourite on an endpoint saved at 60000, changed to 90000, shows 90K in the Favorites tab. It passes. Its "saved" toast check also accepts the "1 model in the model picker" toast that can replace it first, and the file's tests now run one at a time (one switches the mock endpoint's list off).

**Gate (503):** lint 0; unit 2158 passed; e2e 663 passed, 1 skipped, 0 failed.

## 504. Every error and notice checked for OpenCode Go words on other providers

**Asked:** "can you check all the errors and check if they are all tied to opencode go" (after 503).

**Checked:** every message in src that names OpenCode Go or "Go", and every place that reacts to a limit or a busy provider.

**Already right:**
- The Zen note checks for a Zen model.
- The browser CORS note is only for OpenCode's own route.
- The auto-resume notice only follows a Go limit (since 503).
- The usage panel is Go's own.
- Anthropic's rate limit has its own wording.

**Changed:**
- **"The provider is busy"** (an overloaded 429/5xx) said "this is not your OpenCode Go limit" for every model. Now that clause appears only on a Go model.
- **The 🧠-off refusal** ("OpenCode Go may not take 🧠 off…") is only sent on OpenCode's route, which serves Zen models too. It now says "OpenCode".
- **The start screen:** with no Go key, every chat showed "Add your OpenCode Go API key to start chatting", even with your own endpoint, an on-device model or Claude Code ready.
  - Now that screen only appears when nothing can answer, and it names all four ways in.
  - Otherwise the chat's usual start screen shows.

**How it was checked:** e2e `ratelimitnote.spec`, 4 new tests:
- a busy custom endpoint: no Go words;
- a busy Go model: still says it is not the Go limit;
- no Go key with an endpoint of your own: the persona's start screen;
- no key and nothing else: the new wording.

**Not tested on a phone:** these come from the mock provider only.

**Gate (504):** lint 0; unit 2158 passed; e2e 667 passed, 1 skipped, 0 failed.

## 505. Audit batch 1: tools, browser, Linux and files

**Asked:** "go with what you want" – fix what the Sonnet audit found (8 findings in this area, each checked again in the code before fixing).

**Changed:**
- **Web addresses:**
  - fetch_url, browser open, screenshots, downloads and redirects refused any site whose name starts with fc, fd or fe80 (fdic.gov, f-droid.org, fcbayern.com) as a "local address". The IPv6 unique-local and link-local test now only looks at IPv6 literals.
  - IPv4-mapped local addresses are also caught in the hex form the URL parser writes them in (`[::ffff:7f00:1]`).
- **MCP tool names:**
  - Two servers whose names cut to the same 20-character slug ("Company Internal Docs A" and "…B") produced the same tool names. The second server took over the first's route, and many providers refuse a request with a duplicate function name.
  - The second now gets `_2`, `_3`…, named in the servers' own order, so a name means the same tool on every request.
- **Stopping stdio MCP servers:** removing or switching off a stdio server (in Settings, or with manage_mcp) left its mcp-bridge and program running in Linux. A bridge this run of the app started is now stopped. Linux is not started just for that.
- **In-app git:**
  - Restore, Pull and Clone changed the files under the chat's running Python, which kept working on the old copies. Python now reloads them on its next run.
  - Push, Pull and Clone now renew an expiring GitHub App sign-in first, as Linux commands already did. Before, they sent the expired 8-hour token.
- **apply_patch:** a patch naming the same file in two sections kept only the second section's change, because both were worked out from the original. The second section now goes on from the first one's result. The same file twice with a move is refused before anything is written.
- **manage_mod remove** with no one to ask (a scheduled or background reply) deleted the mod and its data. It is now refused, as manage_mcp does.
- **pc_job kill** stops a command on your computer, so it now counts as a write in plan mode and with Ask first, like shell_job kill.

**How it was checked:** unit tests:
- `unsafeurl.test` (new): public fc/fd/fe80 names open; loopback, private, unique-local, link-local and mapped local addresses are refused;
- `mcpcache.test`: two same-slug servers get distinct, correctly routed names;
- `mcpstdio.test`: stopBridge kills only a bridge this run started, once;
- `movefile.test`: two sections for one file keep both changes; with a move the patch is refused and nothing is written;
- `managetools.test`: remove without an asker is refused;
- `askfirst.test`: pc_job kill is a write.

**Not tested on a phone:** the git renew and the bridge stop need a real GitHub App sign-in and Linux.

**Gate (505):** lint 0; unit 2165 passed; e2e 667 passed, 1 skipped, 0 failed.

## 506. Audit batch 2: roleplay

**Asked:** "go with what you want" – the Sonnet audit's 11 roleplay findings, each checked again in the code before fixing.

**Changed:**
- **Lorebook import:**
  - An entry at a depth lost its depth when a Chub/SillyTavern card was imported, and when Chronicle's own export was imported again. The V2 position string ("before_char"/"after_char") was read before SillyTavern's number (4 = at a depth). The number now comes first.
  - SillyTavern's recursion switches are read and used:
    - "prevent recursion": the entry's text starts no other entry;
    - "exclude recursion": only the messages can start it, not another entry.
  - Both are written back on export.
- **Exporting a lorebook on its own:** the lorebook editor has an ⤴ Export button that saves a SillyTavern World Info file. FEATURES listed World Info export, but only a character's own book could leave the app, inside its card. The file imports back with every setting.
- **Card export:**
  - An imported card's own creator notes are written, not the app's 80-character summary of them.
  - The nickname and the group-only greetings are written too; import already read them.
- **Group-only greetings** (V3 cards) are now swipes of a group chat's opening. Before, they were imported and never used.
- **Picture tags:** a prompt with brackets in it, such as `a girl (smiling softly), (masterpiece:1.2)`, was cut at the first ")" and the rest showed in the reply. The tag now runs to the ")" that closes it, counting the brackets inside.
- **Fix marks:** an inch mark (5'6", a 6" blade) counted as a speech quote, and its odd count closed the paragraph with a stray quote. A `"` right after a digit is no longer counted.
- **Mood guesses:**
  - "human", "humble" and "humid" no longer read as humming, so happy.
  - "shakes hands" and "shakes her head" no longer read as shaking with fear.
  - A few similar false starts are left out: crystal, saddle, sober, stunning, snapshot.
- **Preset page:**
  - A field a preset leaves to Standard was shown blank. The next save wrote the blank into the preset, so Standard's author's note, prefill and the rest stopped applying to every chat using it.
  - Such a field now shows Standard's value and keeps following Standard unless it is changed on the preset's page.
- **Samplers changed by the assistant** (roleplay_presets set samplers) replaced the whole set, losing an imported stop list. Only the named ones change now, and null clears one.

**How it was checked:**
- **unit:** `rpaudit506.test` (new). It covers:
  - the depth entry from a SillyTavern card and from Chronicle's own export;
  - the recursion switches in activeLore;
  - the World Info round trip of every field;
  - creator notes, nickname and group greetings on export;
  - prompts with brackets (and an unfinished tag, and two on a line);
  - inch marks;
  - the moods, both the false ones and humming/shaking still counting;
  - the sampler merge.
- **e2e:**
  - `rppresetfollow.spec`: a preset field left to Standard shows Standard's value, follows a change to Standard, and becomes the preset's own once changed. It fails without the fix: the field was blank.
  - `loreexport.spec`: ⤴ Export saves the World Info file with the depth entry.

**Not tested on a phone:** sharing the exported file there (Android's share sheet).

**Gate (506):** lint 0; unit 2175 passed; e2e 669 passed, 1 skipped, 0 failed.

## 507. Audit batch 3: chat engine and providers

**Asked:** "go with what you want" – the Sonnet audit's 10 findings for the chat engine and the providers, each checked again in the code before fixing.

**Changed:**
- **Fallback model:** once it takes over, it answers the rest of the reply. Before, every later tool step went back to the model that was not answering: three tries, about 16 s of waiting, then a switch again. It also gets its own 🧠 level and prompt; one the first model took could be refused by it.
- **Continue:**
  - It is tried again, twice, after a provider hiccup before anything came (it was only a toast).
  - Its tool steps go as text, since no tools are sent with it; some providers refuse tool turns without tools.
  - Its tokens are counted.
- **Your own (OpenAI-compatible) endpoint:**
  - It is asked for its token counts (`stream_options.include_usage`). Before, it never was, so OpenAI, DeepSeek and the like showed nothing under the reply, in the usage history or in the daily budget.
  - A reasoning model there offers 🧠 Low / Medium / High, and the level is sent as `reasoning_effort`.
  - A server that does not know either parameter refuses the request. It is then sent again without it, and left out for that model from then on, as with refused samplers (decision 286).
  - **While its model list does not answer:**
    - Tools / Vision switched on the endpoint now reach the models kept from its earlier list, where the switches decided them (the list said nothing).
    - A model name only typed in, then taken out, leaves the picker.
  - A context typed anew for it replaces a limit learned from an earlier "too long" refusal. The smaller learned one kept winning after the server was started with a bigger window.
- **The last endpoint removed or switched off** (no OpenCode Go key) now empties the picker. Its models stayed in it, pickable and failing.
- **Anthropic (Claude) endpoint:** saving it kept its context at 32768, from the hidden field. That figure was used for models named by hand when its list could not be read. Its own context now stays.
- **Zen's free models without a Go key** no longer count as "something to chat with". Send needs the key for them, and it opened Settings while the app said a model was there.
- **👁 on every model row** (decision 42, written down and never built): the list says whether a model sees images, and it can be wrong or silent.
  - The 👁 next to the ☆ says otherwise for that model (✎ marks it as yours); a second tap goes back to the list.
  - Pictures can then be attached to it, and the picture tools hand it images directly.
  - A tap on the row itself still picks the model.

**How it was checked:**
- **unit:**
  - `modelcaps.test`: which abilities the switches decided, and that they follow the switches on kept models;
  - `modelprice.test`: Zen without a key.
- **e2e:**
  - `flaky.spec`, new: the fallback answers every later tool step; the overloaded model is asked only on the first. It fails without the fix: 3 more requests to the first model.
  - `cutoff.spec`, new: Continue after a 520 goes on.
  - `ownendpoint.spec` (new): token counts asked for and shown; a server that refuses stream_options gets the request again without it, and not again; a reasoning model's 🧠 levels and the level sent; the 👁 toggle.
  - `provctx.spec`, new:
    - Vision switched on while the list is down reaches the kept model;
    - a typed context clears the learned limit of that endpoint only;
    - the last endpoint removed empties the picker.
- A first full run caught that a tap on the middle of a model row landed on the 👁 badge, which was then among the badges. The 👁 moved next to the ☆.

**Not tested on a phone:** real providers' answers to stream_options and reasoning_effort.

**Gate (507):** lint 0; unit 2177 passed; e2e 678 passed, 1 skipped, 0 failed.

## 508. Audit batch 4: Claude Code and agent chats

**Asked:** "go with what you want" – the Sonnet audit's 6 Claude Code findings, each checked again in the code before fixing.

**Changed:**
- **Background tasks end with their session.** A command Claude Code left running stayed "running" on the helpers chip, held the keep-alive and its notification, and could not be stopped from there. This happened when its session was gone: Stop or Restart on the card, the bridge gone, or a retry, edit or persona change starting a new session or a copy. The session's tasks now end when it closes or is replaced, and an agent's tasks end when its connection goes.
- **Stop takes away an open permission question.** It stayed on screen after Stop, and came before the next turn's questions, with an answer the agent no longer waited for. The end of the turn takes it away too.
- **A chat started from the Claude Code card records where each message is in the session.** Before, only a chat that had picked a Claude Code model did. So Retry or an edit there always started a new session with the chat as text, not a copy of the session (decision 253).
- **Pictures are named with every message they came with.** A message only with a picture, a picture of an earlier message (to a new session), or one that never reached Claude Code: only the last message's pictures were named. The pictures are in the chat's folder, and Claude Code opens them with Read.
- **A picker refused while Claude Code writes changes nothing.** "Wait for Claude Code to finish" still cleared "start new chats on Claude Code" first.
- **A skill's own files are found from Claude Code.** An imported plugin's `${CLAUDE_SKILL_DIR}` became `/workspace/skills/<name>`, Chronicle's own runner's path, which does not exist in Claude Code's Linux. The SKILL.md written for Claude Code now names `/root/.claude/skills/<name>`, where its files are.

**How it was checked:**
- **unit:**
  - `ccbg.test`: a closed session's tasks end, and another session's stay;
  - `ccskills.test`: the skill paths.
- **e2e**, each failing without the fix:
  - `acp.spec`: Stop while the agent asks; the question sheet goes.
  - `ccsession.spec`: a card chat's edited message goes on in a copy of the session.
  - `ccfiles.spec`: an earlier picture is named to a new session.

**Not tested on a phone:** the bridge going away with a task running.

**Gate (508):** lint 0; unit 2179 passed; e2e 680 passed, 1 skipped, 1 failed. The failure was `cctoolpicks.spec:12`, a send that waited 30 s in the full run. It passed alone three times in a row.

## 509. Audit batch 5: on-device text and speech

**Asked:** "go with what you want" – the Sonnet audit's 10 on-device findings, each checked again in the code before fixing.

**Changed:**
- **Translating a transcript with an on-device model:**
  - It gets parts of about 1,200 characters, not 3,500, and up to 2,048 tokens to write each one out. A part longer than the reply length was cut, and the rest of it never translated; Japanese or Thai take many more tokens than English.
  - A part that is still cut is now said in the status, not passed off as the whole translation.
- **Voice mode in a roleplay:**
  - With "read only dialogue" and "skip *actions*", the reply so far is filtered as one, up to where no quote and no action is left open, and what is new in it is said.
  - Before, it was filtered a sentence at a time: narration with no quote in it was read aloud, and an action over two sentences kept its words.
  - A reply with no dialogue at all is still read whole, as 🔊 does.
- **A text-to-speech engine that fails to start** is let go, so the next speak tries it again and is told when it fails. Before, it was kept, and every later speak() or voices() waited forever: voice mode froze on "Speaking", and Settings › Voice on "Loading voices…".
- **LiteRT-LM:**
  - **"GPU only" after a GPU start once closed the app:** choosing it now tries the GPU again. The model was kept on the CPU for good, whatever was chosen.
  - **A real error mid-reply** (for example "Input token ids are too long") is said as an error. It was shown as a reply cut at its length, with a Continue that failed the same way. Only the engine's own words for a full context ("Max number of tokens reached…") count as a cut; Stop is a stop.
  - **A failed load is put down to the chat length** (and the length setting reset) only when a longer length than the model's own was asked for. A missing file or another failure no longer resets it.
- **Auto read-aloud** reads only a reply of the chat on screen. A Claude Code reply finishing in another chat was read in this chat's voice.
- **Voice mode ends when another chat is opened.** It stayed on "Thinking" or "Speaking" with nothing to stop, and holding the mic did nothing.
- **A one-file model downloaded part of the way** (a GGUF, a LiteRT-LM file) shows "Resume · N to go" and "Delete the N downloaded", as folder models did. The model list now reports its `.part`.
- **Transcribing** lets the image engine go and unloads a chat model left in memory (unless a reply is using it) before the speech model loads. A long file beside both could have Android close the app.

**How it was checked:**
- **unit:** `speech.test` (new): where a growing reply can be read (open quotes and actions), and strict dialogue-only.
- **e2e:** `voicemode.spec`, new: a roleplay reply streamed in pieces is read as its dialogue only. It fails without the fix: the narration was read.
- **Java:** compileReleaseJavaWithJavac. The LiteRT-LM limit message was taken from the library itself.

**Not tested on a phone:** the TTS engine failure, the LiteRT GPU retry and error/limit wording at run time, the partial download rows, and memory during a transcription.

**Gate (509):** lint 0; unit 2181 passed; e2e 682 passed, 1 skipped, 0 failed.

## 510. Audit batch 6: images and LoRAs

**Asked:** "go with what you want" – the Sonnet audit's 4 image findings, each checked again in the code before fixing.

**Changed:**
- **A LoRA download is no longer deleted by listing the LoRAs.** Listing them (deleting another, adding one, a chat picture with LoRAs) deleted every `*.safetensors.part` in the folder: a Civitai download still running failed, and one left by a closed app could never be resumed. A LoRA copied in from the file picker now has its own hidden name (`.<name>.importing`), and only those leftovers are cleared.
- **The settings text** (📋 Settings, the PNGs the history exports, Use these settings) now keeps:
  - Anima Turbo's ER SDE and Res Multistep samplers, with their CFG (both were left out);
  - its CFG on part of the steps (`CFG part`);
  - its LoRAs (`LoRAs: "file:strength; …"`).

  All of them are read back.
- **The 4× copy of a chat picture** is kept in the history with the LoRAs' trigger words in its prompt, as the 1× copy has them.

**How it was checked:**
- **unit:** `imageparams.test`, the round trip of sampler, CFG, CFG part and LoRAs.
- **Java:** compileReleaseJavaWithJavac.

**Not tested on a phone:** a LoRA download while the list is refreshed.

## 511. Audit batch 7: memory, backup and data

**Asked:** the same – the audit's 6 findings here.

**Changed:**
- **A chat's notes in the memory list** (several bullets, up to 650 characters) are no longer cut to a fact's 300 when saved, even when only moved to another persona.
- **Smart memory finds a changed memory by its new wording.** A learned update, Shorten, and a memory change undone or redone with a reply's version kept the old wording's vector.
- **Merge restore and sync** now also add the Skills page's skills, recipes, regex scripts, hooks and mods. Replace brought them back; Merge left them behind without a word.
- **A stretch of chat no model could note** (offline, every model failed) is read again next time. It was marked done and never noted.
- **Over the memory cap, a chat's notes go before learned facts.** There is one per chat, and they pushed out long-standing facts as chats piled up.
- **Deleting a chat** removes its files' git history too; it stayed in the database for good, and in exports. **Delete all chats** also removes every chat's search index and git history, and the living lorebooks that were a chat's own, as deleting one chat does.

**How it was checked:**
- **unit:**
  - `memoryselect.test`: notes before facts at the cap; an update drops the vector;
  - `backuprestore.test`: Merge adds the five lists.

**Not tested on a phone:** the notes stretch retried after a failure.

**Gate (510, 511):** lint 0; unit 2185 passed; e2e 681 passed, 1 skipped, 1 failed.
- The failure was `cctoolpicks.spec:12` again (also the one in 508). The cause was the pictures test added in 508 (`ccfiles.spec`): it used the same bridge port (21857), so the two clashed when they ran at the same time.
- It moved to 21871, and both now pass run together.

## 512. Audit batch 8: chat UI, skills and automation

**Asked:** "go with what you want" – the Sonnet audit's last 9 findings, each checked again in the code before fixing.

**Changed:**
- **A slash command or snippet** takes what you typed as it is. `$$`, `$&`, `` $` `` and `$'` in it (shell, regex, prices) were read as replacement patterns, and the text sent was altered.
- **An Excel attachment with a blank shared string** (a cell holding a space, an empty one) no longer shifts every string after it into the wrong cell. A cell names its string by its place in the list, and blank ones were dropped. A Word paragraph written as `<w:p …/>` no longer swallows the next one.
- **Plan mode:** "Approve, but use TypeScript" or "Rejected step 3 – change it" is a change asked for. Before, any answer starting with "approve" ran the plan unchanged, and any starting with "reject" dropped it. Only a bare approve or reject is one now.
- **The versions of an edited message** each keep the @file snapshot and the picture notes they were sent with. These stayed with the message whichever version was shown: lost on going back, or sent with a version that never had them.
- **A SKILL.md with a YAML block description** (`description: >-` or `|` and indented lines, common in Claude skills) imports with the text, not the marker. This is the description the model decides by.
- **▶ Run now on a repeating task** runs it once and keeps its time of day. It set the next run to now, and every later run moved to that time. A one-off is done after it, as before.
- **A recipe's text above its first "## step"** (how to go about it all) goes with the first step. It was read and never sent.
- **A scheduled recipe** leaves its runs in ⏰ Scheduled, as other tasks do. One the chat was too busy for runs on a later tick, instead of being lost for that day.
- **Updating a mod you had switched off** keeps it off. It was switched on again and started, with whatever permissions it had.

**How it was checked:** unit tests:
- `attachpdf.test`: blank shared strings; a self-closed Word paragraph;
- `askfirst.test`: plan answers, and $ patterns in a snippet;
- `skills.test`: block descriptions;
- `autonomy.test`: Run now;
- `recipes.test`: the text above the first step.

**Not tested on a phone:** a scheduled recipe in a busy chat.

**Gate (512):** lint 0; unit 2192 passed; e2e 682 passed, 1 skipped, 0 failed.

## 513. A helper job can be done by one of your personas

**Asked:** "when calling a helper/delegate subagent. Can it be assigned a persona?" … "yes, no memories. So it can choose to assign a persona or none. default is none."

**Changed:** `delegate` (Chronicle's models) and `ask_model` (Claude Code calling one of Chronicle's models) take an optional `persona`. Left out, the default, the helper is a plain one, as before. Named (its name or id, any case), the persona does the job:
- its instructions become the helper's role (`## Who you are: <name>`, before the helper's own rules), with {{char}} / {{user}} filled in;
- its own model is used, when it has one in the list and the call names no model;
- its tools are the ones its chats get – its groups, single picks and kits – within the call's `tools` (none / read / full). A persona with tools off answers without any;
- its memories are not given.

The persona names (up to 40) are in delegate's description, and `list_models` lists them for Claude Code. A name two personas share asks for the id, and an unknown one says which there are. The answer says it was done as that persona.

**How it was checked:**
- **unit:** `findmodel.test`:
  - finding a persona by id or name, and two of a name;
  - persona is optional in both tools and absent when there are none;
  - list_models names them.
- **e2e:** `delegate.spec` (new):
  - a persona with its own model and no tools: the helper's request goes to that model, with the persona's prompt as its role, and no tools though "read" was asked;
  - a persona with files and Python off: its helper gets web_search but not read_file;
  - the plain helper test is unchanged and passes.

**Not tested on a phone:** ask_model from a real Claude Code session with a persona. It goes the same way as delegate (the helper code is shared), and is checked here through its schema only.

**Gate (513):** lint 0; unit 2194 passed; e2e 684 passed, 1 skipped, 0 failed.
