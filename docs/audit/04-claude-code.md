# 04. Claude Code in the phone's Linux
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed.
Looked at again: 28 December 2026 (decision 721), what changed since 650 and what was not tried then: rows 29–53, findings F13–F25 (F22–F25 and rows 43–53 after a review of the first repairs).

Files: src/app/acp-ui.js, src/app/claudecode-ui.js, src/app/ccmodels-ui.js, src/app/helpers-ui.js, src/app/plan-ui.js, src/acp.js, src/claudecode.js, src/cctask.js, src/ccbg.js, src/ccidle.js, src/cctools.js, src/ccskills.js, src/ccmodels.js, src/ccupdate.js, src/bridge.js, src/claudeplugin.js

Date of this audit: 2026-12-24. Tests: `tests/e2e/claudecode650.spec.js` (15 tests, each fails until its finding is fixed), `tests/e2e/claudecode650b.spec.js` (5 tests, pass), and their helper `tests/e2e/ccfake.js` (a fake bridge and agent that run inside the test). The real `claude` program was never started, so nothing here was seen with the real one or on a phone.

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `cc-box` | Settings › Account & models | Opens the Claude Code card and reads its state from Linux |
| `cc-status` | Claude Code card | Says installed or not, signed in or not, running and in which folder, update available |
| `cc-install` Install / Update | Claude Code card | Installs or updates Node, Claude Code and its adapter; the log shows below |
| `cc-terminal` | Claude Code card | Closes Settings and opens the terminal with `claude` typed, so you sign in yourself |
| `cc-recheck` Check again | Claude Code card | Reads the state again |
| `cc-cwd` | Claude Code card | Folder in Linux it starts in |
| `cc-start` Start / Restart | Claude Code card | Starts the bridge with a new secret; when it runs, starts it anew |
| `cc-stop` | Claude Code card | Stops the bridge (shown only while it runs) |
| `cc-chat` New chat | Claude Code card | New chat that goes to Claude Code |
| `cc-card-usage` Show | Claude Code card | Opens the usage sheet; the short sum stands beside it |
| `cc-mem` Check | Claude Code card | Shows what memory Claude Code and the app's other Linux programs use, and which chats are open in it |
| `cc-idle-agent`, `cc-idle-rp` | Claude Code card | Idle compaction for agent chats (on) and for roleplays (off) |
| `cc-automem` | Claude Code card | Claude Code's own memory notes, written into its settings.json |
| `cc-log`, `cc-mem-out` | Claude Code card | Text boxes for the install log and the memory report |
| (i) buttons | Claude Code card | Show the longer explanation |
| `cc-usage-sheet` Close | Claude subscription usage | Closes the sheet |
| `ccu-refresh` Refresh | Claude subscription usage | Asks Claude Code for `/usage` again in a hidden session |
| `ccu-list`, `ccu-status` | Claude subscription usage | One bar for each limit with its reset time; "As of …"; says so when the answer could not be read |
| `cc-usage-line` Details | Side menu | 5-hour and weekly bars; Details opens the usage sheet |
| `pref-claude-usage` | Settings › Data | Shows or hides the subscription usage |
| `pref-claudecode` | Settings › Tools & agent | Lets other models hand tasks to Claude Code (tool `claude_code`); off by default |
| `pref-cc-rp-repeat` | Settings › Roleplay | How often a roleplay sends unchanged context again |
| Model lists for background jobs | Settings | Claude Code's models can be picked for background jobs (169) |
| `.cc-model` rows | Model picker | Pick a Claude Code model: the chat becomes a Claude Code chat; from one of its models to another only the next message changes |
| ☆ on a row | Model picker | Favourite |
| ↻ `.cc-models-refresh` | Model picker, Claude chip | Asks Claude Code for its model list again (uses nothing of the plan) |
| Any normal model | Model picker | Takes the chat off Claude Code and closes the session; refused while it writes |
| `effort-btn` 🧠 | Under the message box | Effort level, from the levels the model says it has |
| 🪟 context chip | Under the message box | How full Claude Code's own context is |
| `send-btn` | Message box | Sends; while a reply is written it is Stop (cancel is sent; after 6 s the chat goes on without an answer). A second tap within 0.3 s with an empty box does nothing |
| Message typed while it writes | Message box | Waits in the queue and goes out after the turn |
| Retry | Under a reply | Copies the session up to before your message and asks again |
| Continue | Under a reply | Carries on in the same session |
| ‹ › on a reply or message | Under a message | Swipes between versions; the next message goes on from a copy of the session that version ended in |
| Edit on a message | Under a message | Copies the session up to before it and sends the new words |
| `helpers-btn` ⏳ | Above the message box | Number of background tasks; opens their cards |
| Background-task card, Stop | `helpers-sheet` | What runs, for how long, last step, output file; Stop asks Claude Code to end it |
| Question sheet `ask-sheet` | Over its own chat only | "Claude Code wants to: …" with the choices it sent |
| `ask-options` rows | Question sheet | Answers it |
| `ask-other`, `ask-send` | Question sheet | Own words: counts as no, and your words go as the next message |
| `ask-skip`, `ask-hide` | Question sheet | You decide / hides the question, `ask-chip` brings it back |
| Allow / Deny in the notification | Android | Same answer from outside the app |
| "/" menu | Message box | Claude Code's own commands as it announced them, beside the app's |
| `/review` | Message box | A review kept beside the session ("aside", 617) |
| `/council`, `/best` | Message box | Refused in a Claude Code chat |
| `!command` | Message box | Runs a command in the chat's Linux, output in the chat (see F4) |
| `acp-box`, `acp-list` | Settings › Connections | List of agents: New chat, ✏ Rename, 🗑 Remove |
| `acp-name`, `acp-url`, `acp-secret`, `acp-add` | Settings › Connections | Adds an agent on a PC by address and secret |
| "Claude Code went on by itself" | In the chat | A turn it took when a background task ended, shown as a reply |
| Tools of the app for Claude Code | MCP bridge, src/cctools.js:21 | Web search, keys, pictures, sound, phone and PC files, device, calendar, contacts, location, browser, memory, chats, schedules, personas, lorebooks, mods, skills, app settings. Not in tasks started by another model: `manage_mcp`, `notifications`, `messages` |
| `ask_model`, `list_models` | MCP bridge | Claude Code asks one of the app's models; only with helper agents on, never in a task another model started |
| Your MCP servers | MCP bridge | Handed to each session when tools are on |
| Skills | ~/.claude/skills | The app's skills are copied there before a session; your own folders are left alone |
| Group on Claude Code | Group chat | One session writes everyone, one turn each (622) |
| Roleplay on Claude Code | Roleplay chat | The card goes with the session, what changes goes with the message (403) |

### What each session path does
| Path | What the chat shows | What Claude Code knows | Cost |
|---|---|---|---|
| New chat | nothing | the message | one message |
| Chat came from another model | "A new Claude Code session …" | whole chat as text (cut at 250,000 characters) | whole chat |
| Next message, session open | nothing | everything | one message |
| Session let go after 2 min away, or Linux stopped, or app restarted after a finished reply | nothing | everything (resumed) | one message |
| Prompt, tools or servers changed | "the session was copied …" | everything, new setup | one message, but a changed prompt means the cache no longer fits (known, not measured here) |
| Retry, edit or swipe of the last turn | nothing | copy up to before that message | one message |
| Older message changed | "the chat changed …" | whole chat as text (253, on purpose) | whole chat |
| App closed during a reply, Stop before sending, `!command` | "the chat changed …" | whole chat as text | **whole chat: F1, F2, F4** |
| Fork of a chat | "A new Claude Code session …" | whole chat as text (on purpose, src/app/engine.js:7042) | whole chat |
| Claude Code of one chat died, bridge alive | "Session not found" each time | nothing new | chat is stuck: F5 |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Resume | App closed while a reply is written, opened again, next message | BROKE, fixed (F1) | test `claudecode650.spec.js` |
| 2 | Resume | App closed while a message was still being got ready | BROKE, fixed (F1) | test `claudecode650.spec.js` |
| 3 | Resume | App closed right after a reply ended (the flaky `ccresume.spec.js:119`), copy run about 15 times | BROKE, fixed (F1) | tried here: 4 of about 15 failed |
| 4 | Retry + Stop | Stop while the session is being copied, then a new message | BROKE, fixed (F2) | test `claudecode650.spec.js` |
| 5 | Retry + Stop | Stop after the copy was made, before the message went | BROKE, fixed (F2) | test `claudecode650.spec.js` |
| 6 | Edit + Stop | Edited message stopped, swiped back to the first wording, new message | BROKE, fixed (F2) | test `claudecode650.spec.js` |
| 7 | Retry + Stop + swipe | Swiped back to the old reply, new message | BROKE, fixed (F3) | test `claudecode650.spec.js` |
| 8 | `!command` | Run one, then a new message | BROKE, fixed (F4) | test `claudecode650.spec.js` |
| 9 | Image Studio "add to chat" | A picture put into a Claude Code chat, then a message | not tried (read only; same cause as F4) | read `src/app/models-ui.js:2843` |
| 10 | Dead process | Claude Code of one chat killed mid-reply, next messages, also after leaving and coming back | BROKE, fixed (F5) | test `claudecode650.spec.js`; 4 messages in a row tried here |
| 11 | Roleplay card | Card with `{{random:…}}`, six messages | BROKE, fixed (F6) | test `claudecode650.spec.js` |
| 12 | Retry | On a reply cut off by closing the app | BROKE, fixed (F7) | test `claudecode650.spec.js` |
| 13 | Delete + own turn | Two messages deleted, then a turn it takes by itself, then a message | BROKE, fixed (F8) | test `claudecode650.spec.js` |
| 14 | Prompt change | One number in the middle of the prompt, same length | BROKE, fixed (F9) | test `claudecode650.spec.js` |
| 15 | Context meter | Edit an early message so that the session gets much shorter | BROKE, fixed (F10) | test `claudecode650.spec.js` |
| 16 | Background chip | A file whose text says "Command running in background with ID" | BROKE, fixed (F11) | test `claudecode650.spec.js` |
| 17 | Stop | Agent does not listen to Stop and writes on 12 s later | BROKE, fixed (F12) | test `claudecode650.spec.js` |
| 18 | Own turn | Message sent while it goes on by itself | held | test `claudecode650b.spec.js` 1st |
| 19 | Dead Linux | Linux stopped mid-reply, app open, next message | held | test `claudecode650b.spec.js` 2nd |
| 20 | Model switch | Other Claude model picked mid-reply | held: running reply keeps its label, same session | test `claudecode650b.spec.js` 3rd |
| 21 | Edit + swipe | Edited message answered, swiped back, new message | held | test `claudecode650b.spec.js` 4th |
| 22 | Questions | Two chats ask at once, the first one left open | held: each answer went to its own question | test `claudecode650b.spec.js` 5th |
| 23 | Retry + Stop | Stop 30 ms after Retry with a slow close | held | tried here |
| 24 | Own turn | App closed after a turn it took by itself, next message | held: resumed, one message sent | tried here |
| 25 | Error | First message fails with "overloaded", second message | held: same session | tried here |
| 26 | Send | Send tapped twice at once in a new chat | fixed (709); was odd: the second tap is Stop, the message stays in the chat unsent | tried here |
| 27 | Temporary chat | Error in a temporary chat, then searched localStorage and the database for its words | held: nothing found | tried here |
| 28 | Fork of a chat | What the copy starts with | odd: whole chat to a new session, on purpose | read `src/app/engine.js:7042` |
| 29 | Stop | Stop while a step runs | BROKE, fixed (F13) | test `cc721.spec.js` |
| 30 | Dead process | Claude Code killed while a step runs | BROKE, fixed (F13) | test `cc721.spec.js` |
| 31 | To-do list | It writes on after its list | BROKE, fixed (F14) | test `cc721.spec.js` |
| 32 | Dead process + Retry | Killed in a reply with the app open, next message, Retry on that | BROKE, fixed (F15) | test `cc721.spec.js` |
| 33 | Connection | The first requests to the bridge are refused, then three messages | BROKE, fixed (F16) | test `cc721.spec.js` |
| 34 | Own turn | It goes on by itself while a `!command` runs | BROKE, fixed (F17) | test `cc721.spec.js` |
| 35 | Hide | A message hidden from the AI while a reply is written | BROKE, fixed (F18) | test `cc721.spec.js` |
| 36 | Questions | Linux ends with a question open | BROKE, fixed (F19) | test `cc721.spec.js` |
| 37 | Questions + Stop | Stop tapped twice, 0.1 s apart, while a question waits; then a message | BROKE, fixed (F20) | test `cc721.spec.js` |
| 38 | Two chats | Both send while the bridge is gone and Linux is slow | BROKE, fixed (F21) | test `cc721.spec.js` |
| 39 | Questions | Two in one chat at once, the first refused, the second "always" | held | test `cc721.spec.js` |
| 40 | Questions | Chat deleted while one waits | held: the question goes, nothing is allowed, the chat stays deleted | test `cc721.spec.js` |
| 41 | Resume | The sessions are gone on disk; next message, one more, Retry | held: the chat goes along once | test `cc721.spec.js` |
| 42 | Updates | Unknown kinds, empty and binary content, 2–3 million characters, a file of 100,000 lines, a step never announced | held | test `cc721.spec.js` |
| 43 | Resume | Stop while a session is loaded, then a message | BROKE, fixed (F22) | test `cc721.spec.js` |
| 44 | Resume | A load that takes longer than its two minutes, with nothing coming | BROKE, fixed (F22) | test `cc721.spec.js` |
| 45 | Resume | A long history that still comes in after two minutes | BROKE, fixed (F22) | test `cc721.spec.js` |
| 46 | Own turn | A message sent the moment the `!command` ends | BROKE, fixed (F17) | test `cc721.spec.js` |
| 47 | Hide | A message hidden while another is on its way; next message, or Retry | BROKE, fixed (F18) | test `cc721.spec.js` |
| 48 | Hide | Hidden during a reply, shown again after it | BROKE by the first repair, fixed (F18) | test `cc721.spec.js` |
| 49 | Hide | Hidden while a quiet scheduled check runs | BROKE, fixed (F18) | test `cc721.spec.js` |
| 50 | Hide | A message that never went, or a `!command`’s output, hidden; next message | BROKE, fixed (F23) | test `cc721.spec.js` |
| 51 | Stop | Two taps 0.13 s apart on a page busy for 0.7 s | BROKE, fixed (F20) | test `cc721.spec.js` |
| 52 | Connection | One let go of while Linux is asked about it | BROKE, fixed (F24) | test `acpclose.test.js` |
| 53 | Install | One look at a running install gets no answer | BROKE, fixed (F25) | test `claudecode.spec.js` |
| 54 | Slash commands | `/compact` after a `!command`, and after a message stopped before it went | BROKE, fixed (F26) | test `agents731.spec.js` |
| 55 | Its own turn | App closed while it goes on by itself, words or a step | BROKE, fixed (F27) | test `agents731.spec.js` |
| 56 | Quiet check | Nothing new, and a new session had to be started for it | BROKE, fixed (F28) | test `agents731.spec.js`, `quietschedule.test.js` |
| 57 | Slash commands | `/compact` stopped; the app closed during it, then a message and Retry | held | tried here (stand-ins) |
| 58 | Plan mode | Approve, refuse, words of your own, the app closed while the question is open | held | tried here (stand-ins) |
| 59 | Steering, thinking | Into a step, into an open question, with one waiting; thinking level changed and put back | held | tried here (stand-ins) |
| 60 | Steps | A helper in a helper that ends out of order; 400 edited files in one reply | held | tried here (stand-ins) |
| 61 | Always allow | The answer goes to Claude Code as it is; if it asks again, so does the app | held | tried here (stand-ins) |
| 62 | Its own turn | It asks something: answered; a message sent into it (the question is cancelled) | held | tried here (stand-ins) |
| 63 | Groups | Closed in the second member's turn, typed answer, `/compact`, quiet check, swipe back | held | tried here (stand-ins) |

## Findings

### F1. After the app was closed during a reply, the next message sends the whole chat again
**Fixed (decision 650).**

- Severity: high
- Steps: Claude Code chat with a few replies; send a message; while the reply is written, close the app (or Android closes it); open it, send the next message.
- Expected: the session is resumed (it exists and has all of it) and only the new message goes.
- Actual: "(A new Claude Code session: the chat changed since …)" and the whole chat goes as text. In a long chat that costs a lot of the user's limit, and tool results are lost.
- Cause: `acp.seen` and `acpEnd` are saved only when a reply ends (src/app/acp-ui.js, `finally`, about l.1356–1360). After a cut reply `seen` is one turn behind, the last message has no cursor and the reply before it no `acpEnd`, so every branch at l.1040–1120 fails and the last one (l.1121) starts anew. The same happens when the app closes while the message is still being got ready.
- Fix idea: save the "sent" mark (`turnOf`, `acpSigBefore`) with the chat right after `onSent`. When `seen` equals the history up to an earlier message and only unanswered or cut turns follow, resume the session and hand over only what it did not get.
- Flaky `ccresume.spec.js:119` (line 127, "s4" instead of "s3"): this same branch. The test reloads when the "writing" mark goes, but the save after the end of the turn comes a moment later. When the reload wins, storage still has the reply as unfinished. A user hits that exact moment rarely, but the same state each time the app is closed mid-reply. The test should wait for the save; the app needs the fix above.
- Tests: "F1 app closed while a reply is written …", "F1 app closed while a message was being got ready …". Confirmed (fake agent).

### F2. Stop before a retried or edited message was sent makes the next message send the whole chat again
**Fixed (decision 650).**

- Severity: high
- Steps: tap Retry (or edit the last message), tap Stop at once, send a new message.
- Expected: the session goes on from before or after the last turn, one message is sent.
- Actual: new session, whole chat as text.
- Cause: the old reply is still in the session while the chat no longer has it, so `seen` does not fit. The way back looks only at the message just before (`before.at(-1)`, l.1070 and l.1096), which is the unsent reply without `acpEnd`. The roll-back at l.1340–1350 returns to the old session but not to a state that fits the chat.
- Fix idea: skip messages marked `acpUnsent` when looking for the point to copy from, and also use the cursor of the last message that was sent.
- Tests: three tests that start with "F2". Confirmed (fake agent).

### F3. After Retry, Stop and a swipe back, Claude Code does not get the reply that is on screen
**Fixed (decision 650).**

- Severity: high
- Steps: Retry, Stop at once, swipe ‹ to the old reply, send a new message.
- Expected: Claude Code knows the reply you see.
- Actual: new session with the whole chat, but that reply is missing from it. It answers without knowing what it said.
- Cause: `acpUnsent` is put on the message (l.1338) and stays when another version is shown, since it is not in `ALT_FIELDS` (src/versions.js). `withEarlierTurns` (src/ccmodels.js:149) then leaves the reply out.
- Fix idea: add `acpUnsent` to `ALT_FIELDS`. An edited message swiped back (`switchVersion`) keeps the mark too (read only).
- Test: "F3 Retry stopped at once and swiped back …". Confirmed (fake agent).

### F4. A !command in a Claude Code chat makes the next message send the whole chat again
**Fixed (decision 650).**

- Severity: high
- Steps: Claude Code chat; type `!ls`; send any message.
- Expected: the session goes on and is given the command and its output, as `/review` does since decision 617.
- Actual: new session, whole chat as text.
- Cause: `runBang` (src/app/engine.js:5514) adds two messages without `acpAside`. Image Studio's "add to chat" does the same (src/app/models-ui.js:2843): suspected, only read.
- Fix idea: mark both as `acpAside: true` in agent chats.
- Test: "F4 a !command does not make …". Confirmed for `!command` (fake agent).

### F5. When Claude Code of one chat dies, that chat stays broken
**Fixed (decision 650).**

- Severity: high
- Steps: Claude Code of a chat is killed (Android short of memory) while the bridge lives; send messages.
- Expected: the session is opened again and the message goes.
- Actual: every message fails with "Session not found". Leaving the chat and coming back at once does not help. By the code, being away over 2 minutes, Restart or restarting the app would (not tried). The failed messages count as sent, so Claude Code would not be told of them (read, not tested).
- Cause: the session stays in `client.sessions` (src/acp.js), so the check before a send takes it as open and never reopens it.
- Fix idea: on "process died" or "Session not found", take the session out of `client.sessions`, treat the message as unsent and open the session again.
- Test: "F5 Claude Code of one chat was killed …". Confirmed with the fake agent. That the real adapter answers "Session not found" after such a death is an assumption.

### F6. A card with {{random}} copies the session before nearly every message
**Fixed (decision 650).**

- Severity: high for such cards, others are not touched
- Steps: roleplay on Claude Code with a card whose description has `{{random:a,b,c}}`; send several messages.
- Expected: the card is filled in once for the session.
- Actual: "(This chat's persona or its prompt changed: the session was copied …)" on most messages, and a copy each time. A new prompt at the start of the session means its cache no longer fits, so the whole story should be read again at full price (that part is known about the service, not measured here).
- Cause: `rpSessionPrompt` (src/app/engine.js:815) fills in the macros anew for each message and the result is what the fingerprint is made of. `{{roll}}`, `{{time}}`, `{{idle_duration}}` and `{{lastMessage}}` go the same way (read only). Decision 154 accepts that `{{random}}` re-rolls for ordinary models; no decision was found that wants session copies.
- Fix idea: make the fingerprint from the text before the macros are filled in, or keep the filled-in text with the session.
- Test: "F6 a card with {{random}} …". Confirmed (fake agent).

### F7. Retry on a reply that was cut off asks the same message twice in the session
**Fixed (decision 650).**

- Severity: medium
- Steps: close the app while a reply is written; open it; tap Retry on the cut reply.
- Expected: the session goes back to before the message, or is told that this is a second try.
- Actual: the session, which already has the message and half an answer, gets the same message again and is not told. Work with tools can be done twice.
- Cause: `seen` still fits the chat before that message, so nothing looks changed; that the message was sent is not saved (same as F1).
- Fix idea: with the "sent" mark of F1, copy to before the message or add a note.
- Test: "F7 Retry on a reply that was cut off …". Confirmed (fake agent).

### F8. Deleted messages stay known to Claude Code after a turn it took by itself
**Fixed (decision 650).**

- Severity: medium
- Steps: delete messages; before you write again a background task ends and Claude Code goes on by itself; send a message.
- Expected: it no longer has the deleted messages.
- Actual: the next message goes into the old session, which still has them. Nothing says so.
- Cause: `finishAuto` (src/app/acp-ui.js:423) sets `seen` to the chat as it is now, also when it did not fit before that turn.
- Fix idea: set `seen` only when it fitted the chat before the turn.
- Test: "F8 deleted messages are gone …". Confirmed (fake agent).

### F9. A change in the middle of a prompt that keeps its length is not noticed
**Fixed (decision 650).**

- Severity: medium
- Steps: send a message; change "25" to "35" in the middle of the chat's prompt; send a message.
- Expected: Claude Code gets the new prompt.
- Actual: the session goes on with the old one, with no word about it. The same check is used for tools and MCP servers (read only).
- Cause: `sigOf` (src/app/acp-ui.js:183) is the length, the first 64 and the last 64 characters.
- Fix idea: a real hash of the whole text. Fingerprints saved before must still count as equal once, or each chat is copied once.
- Test: "F9 a prompt changed in its middle …". Confirmed (fake agent).

### F10. Going back in a chat is taken for a compaction
**Fixed (decision 650).**

- Severity: low
- Steps: long chat; edit an early message so that the session gets much shorter.
- Expected: nothing special.
- Actual: the chat is marked as "no longer whole" (`acp.cut`), so by the code the next message carries all the roleplay context and the story memory again. The mark was tested, the extra text was not.
- Cause: src/app/acp-ui.js:527 compares the new session's context with the old session's.
- Fix idea: forget `acp.ctx` when the session changes.
- Test: "F10 a shorter session …". Confirmed (fake agent).

### F11. Text in a file can start a background task that does not exist
**Fixed (decision 650).**

- Severity: low
- Steps: Claude Code reads a file with the words "Command running in background with ID: b7x2".
- Expected: no ⏳ chip.
- Actual: the chip shows a running task. By the code it stays up to 3 hours (src/ccbg.js:8) and keeps the chat's session open that long.
- Cause: src/app/acp-ui.js:497 looks at the result of every tool.
- Fix idea: only for commands (kind `execute`), and only at the start of the result.
- Test: "F11 a file that speaks of …". Confirmed (fake agent).

### F12. Words that come late after Stop become a new turn and block the chat for a minute
**Fixed (decision 650).**

- Severity: low
- Steps: tap Stop while Claude Code does not react (a stuck tool); it writes on more than about 9 s later.
- Expected: late words of the stopped turn are dropped.
- Actual: they show as "Claude Code went on by itself – a task … ended", which is not true, and the chat counts as writing until 60 s without news; your next message waits.
- Cause: src/app/acp-ui.js:1302 stops waiting after 6 s, and l.489–494 take anything later than 2.5 s as a turn of its own.
- Fix idea: while the stopped prompt has not answered, drop its updates.
- Test: "F12 words of a stopped turn …". Confirmed (fake agent).

### F13. A step that was open when the reply ended says "running" for good
**Fixed (decision 721).**

- Severity: medium
- Steps: Stop, or Claude Code killed, while a command runs.
- Expected: The step ends with the reply.
- Actual: It spins on in the chat, also after the reply is over.
- Cause: only the app's restart ended open steps (`endOpenParts`, src/cutstep.js).
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F14. The to-do list is gone within 15 s
**Fixed (decision 721).**

- Severity: medium
- Steps: Claude Code makes a list and writes on.
- Expected: The list stays under the reply until it ends.
- Actual: It goes at the next look of the 15-second timer.
- Cause: the timer that takes "no answer yet" away cleared the same line.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F15. Killed in a reply with the app open: Retry on the next reply sends the whole chat
**Fixed (decision 721).**

- Severity: high
- Steps: Linux or Claude Code ends in a reply; send a message; Retry on its reply.
- Expected: The session goes back one message.
- Actual: A new session with the whole chat as text (what 705 mended for a closed app).
- Cause: `session/resume` gives the first message no cursor; `session/load`, which does, was chosen only after the app was closed.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F16. A refused connection lives on: each word comes two or three times
**Fixed (decision 721).**

- Severity: high
- Steps: The bridge refuses `initialize` once or twice (a busy phone); send again.
- Expected: One answer.
- Actual: The answer stands two or three times in one reply. By the code each permission question would be handled as often too (not tried).
- Cause: the failed client was taken out of the list but went on reading.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F17. What it says by itself while a !command runs is lost
**Fixed (decision 721).**

- Severity: medium
- Steps: A background task ends while a `!command` or `/review` runs in the chat.
- Expected: Its words are shown.
- Actual: They are in its session only.
- Cause: `onUpdate` drops everything while any run of the chat is open.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F18. A message hidden while a reply is written stays with Claude Code
**Fixed (decision 721).**

- Severity: high
- Steps: While it writes, hide an earlier message from the AI; send the next one.
- Expected: Claude Code no longer has the hidden words.
- Actual: The old session goes on, with them in it, and nothing says so.
- Cause: `seen` was made from the chat as it was after the reply, with the change in it.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F19. "Your answer did not reach Claude Code" when nobody answered
**Fixed (decision 721).**

- Severity: low
- Steps: Linux ends with a question open.
- Expected: Only the reply says that it ended.
- Actual: A message about an answer and a line in the error log.
- Cause: the question that is called off counted as an undelivered answer.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F20. Two quick taps on Stop start the reply again
**Fixed (decision 721).**

- Severity: medium
- Steps: Tap Stop twice within 0.3 s.
- Expected: It stops.
- Actual: The second tap is ▶▶ and the reply goes on.
- Cause: the guard against a double tap (709) did not count the tap that stops.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F21. Two chats start the bridge twice
**Fixed (decision 721).**

- Severity: medium
- Steps: The bridge is gone, two chats send, and the look at Linux takes seconds.
- Expected: It is started once.
- Actual: The second start ends the first chat's reply.
- Cause: `ensure` (src/app/claudecode-ui.js) did not look again after the slow answer.
- Test: `cc721.spec.js`. Confirmed (fake agent).

### F22. A message sent while its session is still being loaded gets no answer
**Fixed (decision 721).**

- Severity: high
- Steps: The next message loads the session (F15); Stop, or two minutes go by; the message goes over `session/resume`.
- Expected: Its answer.
- Actual: An empty reply, no error.
- Cause: what comes during a `session/load` is dropped as history, and the load still ran beside the resume. One load runs at a time, resume waits for it, and the two minutes count from the last piece of history that came.
- Test: `cc721.spec.js`. Confirmed (stand-ins).

### F23. Hidden, and told all the same
**Fixed (decision 721).**

- Severity: medium
- Steps: A message is stopped before it goes, or a `!command` ends; hide it; send another one.
- Expected: It is not told.
- Actual: It goes along with the next message.
- Cause: what goes along did not look at `hidden`.
- Test: `cc721.spec.js`. Confirmed (stand-ins).

### F24. A connection let go of ends the tasks of the one after it
**Fixed (decision 721).**

- Severity: low
- Steps: The bridge does not answer, Linux is asked why, meanwhile it is started again.
- Expected: The new connection's tasks go on.
- Actual: The old one's end comes late and ends them. Seen in the client alone, not in the app.
- Cause: `fail` (src/acp.js) spoke for a closed client; `onClose` did not look whose end it was.
- Test: `acpclose.test.js`. Confirmed (stand-ins).

### F25. An install counts as ended after one look without an answer
**Fixed (decision 721).**

- Severity: medium
- Steps: Linux is busy during an install, one look gets nothing.
- Expected: It is followed on.
- Actual: The card says "Not installed yet." while the install runs.
- Cause: `follow` (src/app/claudecode-ui.js); as Codex and Antigravity in decision 723.
- Test: `claudecode.spec.js`. Confirmed (stand-ins).

### F26. /compact after a !command compacts nothing
**Fixed (decision 731).** Severity: medium. The command's output (or a message that was stopped before it went) was put in front of it, so it was a plain message. It goes alone now; what waits to be told goes with the message after it.

### F27. After the app was closed while Claude Code went on by itself, the next message sends the whole chat again
**Fixed (decision 731).** Severity: medium (it costs the whole chat). As F1, for a turn it took by itself.

### F28. A quiet check that found nothing stays in the chat and notifies
**Fixed (decision 731).** Severity: low. Only when the app had put its own note ("a new session: …") in front of the answer. Codex and Antigravity too.

## Not covered
- A session that sends nothing at all for four minutes while it is loaded: after that a new one gets the whole chat, as before.
- Decision 721 left out: chat files against Linux files, the continue-later timer after a usage limit, a changed clock, and “Undo file changes” (Claude Code replies have none, whether the app was closed or not).
- The real Claude Code, its adapter and a phone. The fake agent does what the code and the older tests say the adapter does.
- Install, update and sign-in, and the memory report: read only.
- A slow or lost connection to the bridge (requests that hang), and a full disk in Linux.
- A closed session left in the list when closing is slow (`closeSession` in src/acp.js, about l.318): read, looks possible, my try did not hit it.
- Background jobs and the `claude_code` task: read only, no new tries. A background result in a locked chat, and renamed or linked files: read only or not looked at (decision 731).
- Permission questions in a temporary chat, or answered from the notification: the older `ccnotify.spec.js` is there, no new tries.
- The older cc*.spec.js files were not all run again; only `ccresume.spec.js:119` was (5 of 5 passed).
- src/ccskills.js, src/claudeplugin.js and src/bridge.js were looked at only in part, with no tries.
