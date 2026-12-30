# 01. The chat screen
Tested: 28 December 2026 (decision 719: what changed since decision 650), before that 24 December 2026 in full, on the app as of decision 649 (the code lines named under F1–F10 are of that day). What stands under Findings was fixed in decisions 650 (F1–F10) and 719 (F11–F18); “odd” rows are as they were, unless they say fixed. Sending, the queue, drafts and /impersonate have their own round (decisions 706, 713).

Files: src/app/composer.js, src/app/engine.js (send, edit, retry, versions, message menu, compaction, impersonate), src/app/render.js, src/app/btw.js, src/app/versions-ui.js, src/app/marks-ui.js, src/app/timeline-ui.js, src/app/tries-ui.js, src/app/council-ui.js, src/app/flashcards-ui.js, src/app/select-ui.js, src/app/selectbar.js, src/app/linenotes-ui.js, src/app/suggest-ui.js, src/app/cutreply-ui.js, src/app/choose.js, src/app/needsyou.js, src/app/fence.js, src/snippets.js, src/chatstate.js, src/markdown.js, src/app/map-ui.js, src/maptiles.js

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `input` | message box | Your text. Enter sends (desktop, or setting on phone). Draft kept per chat and across restarts. "/", "@", "!", "#" and ``` act as below |
| `send-btn` | message box | Send; while a reply runs: Stop (empty box) or Queue (text); after a reply with an empty box: carry on (▶▶) |
| `steer-btn` | message box | Only while a reply runs and you typed: use it now |
| `attach-btn`, `file-input`, `photo-input` | message box | Opens the compose menu; the hidden pickers |
| `mic-btn`, `talk-btn` | message box | Speak into the box; hands-free voice mode |
| `compose-menu`: `cmp-attach`, `cmp-gallery`, `cmp-photo`, `cmp-video`, `cmp-transcribe`, `cmp-code`, `cmp-impersonate` | 📎 menu | Any file; photos and videos; camera photo; camera video; transcribe audio; code box; model writes your next message into the box |
| `edit-cancel` | edit bar | Leaves edit mode and empties the box and attachments |
| `clip-paste`, `clip-x` | above box | Paste the copied picture / dismiss the offer |
| `suggest-use`, `suggest-x` | above box | Put the suggested message in the box (never sends) / dismiss |
| `menu-btn`, `model-btn`, `persona-btn`, `persona-name-btn`, `chat-more-btn`, `browser-view-btn` | header | Drawer, model picker, persona and prompt of the chat, chat menu, assistant's browser (areas 02, 03, 06, 08) |
| `temp-keep` | temporary bar | Turns a temporary chat into a saved one |
| `find-input`, `find-prev`, `find-next`, `find-close` | find bar | Search inside the chat |
| `stage-open`, `stage-fold` | roleplay stage | Area 07 |
| `jump-btn` | over messages | Scroll to the newest message |
| `tts-what`, `tts-prev`, `tts-play`, `tts-next`, `tts-more`, `tts-stop` | reading bar | Go to what is read, back, pause, forward, speed/timer, stop |
| `preset-btn`, `tools-btn`, `effort-btn`, `files-btn`, `mode-btn`, `ask-chip`, `goal-btn`, `todo-btn`, `sched-btn`, `ci-btn`, `pull-btn`, `grants-btn`, `helpers-btn`, `ctx-btn` | chips under box | Roleplay preset, tools menu, thinking level, chat files, mode sheet, show the waiting question, goal, to-do list, scheduled tasks, CI, pull requests, what you allowed, helpers, context sheet |
| `vm-orb`, `vm-now`, `vm-drop`, `vm-end` | voice mode | Talk/interrupt, use now, drop, end |
| `pty-simple`, `pty-close`, ESC, /, –, HOME, ↑, END, PGUP, TAB, CTRL, ALT, ←, ↓, →, PGDN | terminal screen | Command box, close, extra keys (area 08) |
| `/impersonate`, `/compact`, `/voice`, `/polish`, `/unpolish`, `/guide`, `/imagine`, `/learn`, `/cards`, `/council`, `/recap`, `/btw`, `/plan`, `/goal`, `/review`, `/best` | box | Write my line; summarize older messages; voice mode; tidy draft; undo that; steer next reply unsaid; image on phone; propose rule from corrections; flashcards; several models, one answer; recap of chats; side question; plan mode; keep working until done; review changes; 2–3 attempts in copies |
| snippets `/tldr /explain /fix /review /translate /improve /shorter /continue /ooc /init /quiz /flashcards /explain-error` | box, "/" menu | Fill the box (or send, for /shorter and /continue) |
| mod, recipe, project (`.claude/commands`), MCP prompt and agent commands; "⚡ Manage snippets…" | "/" menu | Run or fill; open snippets |
| `@name`, `@path` | box | Call a persona in; attach a chat file's text |
| `!command`, `# note` | box | Run in Linux without the model; remember (AGENTS.md with tools on, else a memory) |
| ``` + Enter, "Done" | box | Opens / closes a code box |
| queue rows ↪, ✕ | above box | Steer with that queued message now; remove it |
| attachment chips ×, quote chips × | above box | Remove |
| quick-reply buttons | above box | Snippets marked "on the bar" |
| Copy, Edit, Continue, Undo file changes, ‹ n/m ›, ＋, Retry, Read aloud, ⋯ | under a message | As named; n/m opens the versions list; Edit on your message = new version on send; Edit on a reply changes it in place (Save/Cancel) |
| Resume, Continue, Try again, Open Billing, Another model, Cancel (auto retry) | under a failed or cut reply | Go on from finished steps / finish the text / resend |
| code bar: Code, Wrap, Preview, Copy, "Show all n lines" | in replies | As named |
| `mm-star`, `mm-speak`, `mm-speak-from`, `mm-overview`, `mm-picture` | ⋯ menu | Bookmark, read, read from here, two-voice overview, picture |
| `mm-retry`, `mm-retry-guided`, `mm-guide`, `mm-guide-go`, `mm-retry-model`, `mm-model`, `mm-model-go`, `mm-more-versions` | ⋯ menu | Retry; with your note; with another model; three more versions |
| `mm-correct`, `mm-correct-text`, `mm-correct-go`, `mm-correct-keep`, `mm-correct-discard` | ⋯ menu | Rewrite by instruction, shown as a diff to keep or drop |
| `mm-timeline`, `mm-branch`, `mm-delete`, `mm-delete-after`, `mm-hide` | ⋯ menu | Step times; fork; delete one (asks); delete from here (asks); hide from the model |
| `mm-rewind`, `mm-rewind-phone`, `mm-rewind-both`, `mm-rewind-chat`, `mm-rewind-files` | ⋯ menu | Go back: messages, files, or both; optionally the phone folder |
| selection bar: Quote, Ask about this, Remember, Add to lorebook, Read from here | above box | Acts on the selected words |
| diff line tap, "Send n comments", "Remove them" | change cards | Line notes |
| `tools-switch`, `tools-mods`, `tools-askills`, `tools-perms`, `tools-settings` | tools menu | Tools for this chat on/off; open mods, skills, permissions, tool settings |
| `mode-default` and the mode rows (Auto, Ask first, Bypass, Plan, Review, Auto, Read-only) | mode sheet | Mode of this chat; optionally for new chats |
| `ask-hide`, `ask-prev`, `ask-next`, `ask-other`, `ask-send`, `ask-skip`, `ask-later` | question sheet | Hide, page, type own answer, answer, let it decide, not now |
| `text-input`, `text-ok`, Cancel | text sheet | One-line question of the app |
| `choose-sheet`, `pick-sheet`, `pick-search` | sheets | Pick one; the app's own dropdown with search |
| `marks-search`, tabs, row, ✕ | bookmarks sheet | Search, filter, go to message, remove |
| `versions-more`, row, 🗑 | versions sheet | Three more; show; delete a version (asks) |
| `ctx-compact`, `ctx-inspect`, "Remove summary" | context sheet / chat | Compact now; prompt inspector; send everything again |
| `tl-sheet` rows, "Replay from here" | timeline | Replays from that step in a copy |
| `todo-clear` | to-do sheet | Clears the list |
| `council-q`, `council-ctx`, `council-search`, model ticks, `council-judge`, `council-go`, answer tabs, "Copy this answer", "Merge them" | council | As named |
| side panel: Ask/Stop, ×, "Put into the chat", "Make it a chat" | /btw | Side chat, not added to the chat |
| tries strip: Try n, Stop, Go on, Compare, ×; "Take this one", "Open its chat" | /best | Watch, compare, take an attempt |
| `cards-back`, card flip and choices, Keep these, Practise, grades, deck ⋯ (rename, share, save CSV, delete), Add/Save/Delete card, reminder switch and time | flashcards | As named |
| Needs you, cut-reply offer (Continue, Open the chat, Not now) | drawer / above box | Jump to what waits; go on after the app was closed |
| `pref-persona`, `settings-personas`, `pref-thinking`, `pref-ctx-other`, `pref-autocompact`, `pref-compact-at`, `pref-compact-model`, `pref-compact-style`, More about this | Settings › Chats | Default persona, personas, reasoning display, context window, auto-compact and when, per-model row, style |
| `pref-autotitle`, `pref-enter`, `pref-stats`, `pref-autocontinue`, `pref-suggest-next`, `pref-times` | Settings › Chats | Name chats; Enter sends; tokens under replies; continue cut replies; grey suggestion; message times |
| `settings-snippets`, `settings-recipes`, `settings-packs`, `open-cards` | Settings › Shortcuts | Open each |
| `snip-new`, `snip-restore`, `snip-cmd`, `snip-title`, `snip-text`, `snip-send`, `snip-bar`, `snip-save`, `snip-back`, `snip-delete` | snippets sheet | Edit snippets |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Edit and resend | delete earlier messages while editing | BROKE, fixed (F1) | tried here `chat650.spec.js` F1 |
| 2 | Edit and resend | version swipe of an earlier reply while editing | BROKE likely, fixed (F1, same cause) | read `src/app/engine.js` send, `edit.index` |
| 3 | Correct it | close sheet, open another message, answer arrives | BROKE, fixed (F2) | tried here F2 |
| 4 | Edit | start with a half-typed draft, Cancel | BROKE, fixed (F3) | tried here F3 |
| 5 | Edit | new chat and back while editing | BROKE, fixed (F4) | tried here F4 |
| 6 | "/" menu | type `/fix`, press Enter (tools on) | BROKE, fixed (F5) | tried here F5 |
| 7 | Write my next message | with a draft in the box | BROKE, fixed (F6) | tried here F6 |
| 8 | /btw | empty chat; while a side answer runs | BROKE, fixed (F7) | tried here F7a; busy case tried here |
| 9 | /council | while a reply runs | BROKE, fixed (F7) | tried here F7b |
| 10 | Snippets | name a snippet `recap` | BROKE, fixed (F8) | tried here F8 |
| 11 | /best | close the "copies" question, Take again | BROKE, fixed (F9) | tried here F9 |
| 12 | Edit a reply | two taps | BROKE, fixed (F10) | tried here F10 |
| 13 | Retry, Continue, carry-on | two taps in one go: one request each | held | tried here |
| 14 | Edit a failed reply | 401 then Edit | held | tried here |
| 15 | Compact now | while a reply streams | held (button disabled) | tried here |
| 16 | Queue, steer | queue, remove, stop, steer in tool work | held | test `queue.spec.js:6`,`:24`,`:43`,`:71` (ran) |
| 17 | Edit while running | cancel, send | held | test `editwhilerunning.spec.js:6`,`:20` (ran) |
| 18 | Cut-off replies | length, drop, Continue after hiccup | held | test `cutoff.spec.js:15`,`:26`,`:35` (ran) |
| 19 | Compaction | /compact with focus, leave chat while it runs | held | test `compact.spec.js:3`,`:24` (ran) |
| 20 | Drafts | per chat | held (but see F3, F4) | test `chatstate.spec.js:3` (ran) |
| 21 | Paste, quick bar, !command, @file | main paths | held | test `paste.spec.js:7`, `quickbar.spec.js:5`, `bang.spec.js:3`, `atfiles.spec.js:5` (ran) |
| 22 | Questions | skip, pages, tap outside, own chat | held | test `plan.spec.js:6`–`:80` (ran) |
| 23 | Rewind, replay | files and conversation | held | test `rewind.spec.js:18`, `timeline.spec.js:5` (ran) |
| 24 | Selection, versions list, Needs you, suggestion | main paths, temporary chat | held | test `reading609.spec.js:40`–`:180` (ran) |
| 25 | Temporary chat | never saved, gone on leaving, draft goes | held | test `temp588.spec.js:24`,`:115` (read) |
| 26 | Bookmarks in a temporary chat | listed while you are in it | held | read `src/app/marks-ui.js` draw() |
| 27 | /council, /recap, charts, cards | main paths | held | test `extras616.spec.js:41`–`:115` (read) |
| 28 | Pure parts (fence, snippets, cards, council, rich HTML, fold, versions, chart) | unit suites | held (115 tests) | ran 12 files in `tests/unit` |
| 29 | Attachments, camera, gallery, transcribe, mic, voice mode, reading bar, keyboard pictures | native paths | not tried (needs a real phone) | |
| 30 | Rich HTML, web pictures, preview | hostile markup | not tried (existing `richhtml` tests only) | |
| 31 | Find in the chat | words across the colours of code, bold, a link; İ; a reply that is drawn anew | BROKE, fixed (F11) | tried here `chat719.spec.js` |
| 32 | Find in the chat | Korean, capitals with accents, table cells, `&amp;` | held (“cafe” finds “Café” since 744) | tried here |
| 33 | Retry with a note / another model | a reply begins by itself (answer from a notification) while the menu is open | BROKE, fixed (F12) | tried here |
| 34 | Reading further up | hide, delete, summing up, Settings saved, a quiet scheduled check | BROKE, fixed (F13) | tried here |
| 35 | Swipe between versions | drag of a wide formula; in the text of a reply you edit | BROKE, fixed (F14) | tried here |
| 36 | Rewind the conversation | with a half-typed draft | BROKE, fixed (F15) | tried here |
| 37 | Edit, ‹ › of a reply | while another reply is written | BROKE, fixed (F16) | tried here |
| 38 | Back button | message menu open over the search bar | BROKE, fixed (F17) | tried here |
| 39 | /best | the chat is deleted while the first attempt is made | BROKE, fixed (F18) | tried here |
| 40 | Drawing of replies | 320 px wide, normal and largest text: 400-letter words (plain, bold, code, link, heading, quote, nested list, table cell, footnote, details), 14 columns, long formulas, Arabic and Hebrew with code, broken markdown, wide HTML | held (nothing wider than the screen) | tried here |
| 41 | Links and HTML in replies | `javascript:`, `file:`, `intent:`, `data:`, `vbscript:` links, `onerror`, `script` | held (no link, nothing ran) | tried here |
| 42 | Copy | message with Korean, a table with an escaped bar, code with `&amp;` and a tab; the code alone | held (as written) | tried here |
| 43 | Bookmarks, timeline, versions list, notices, reading aloud | messages that are gone, a version deleted, a message that changes | held | read `src/app/marks-ui.js`, `timeline-ui.js`, `versions-ui.js`, `src/notices.js`, `src/app/reader-ui.js` |

## Findings
### F1. A message you are editing can replace a different message.
**Fixed (decision 650).**

Severity: medium (old text stays in versions; the chat shows the wrong thing and later replies are cut away).
Steps: send alpha, bravo, charlie; Edit bravo; delete the reply to alpha and then alpha ("only this"); send. Expected: bravo replaced. Actual: charlie is replaced, bravo stays.
Cause: edit mode stores a position: `src/app/engine.js` `editMessage` (`setEditing({ conv, index })`), used in `sendNow` as `messages[edit.index]`. Also used by a queued edit. A version swipe of an earlier reply does the same (read only).
Fix: keep the message object and use `messages.indexOf` at send; drop edit mode if it is gone.
Repro: `chat650.spec.js` F1. Confirmed.

### F2. A slow "Correct it" answer appears in another message's menu, and Keep changes the first message.
**Fixed (decision 650).**

Severity: medium.
Steps: ⋯ › Correct on reply 1, Correct, close; ⋯ › Correct on reply 2 before the answer. The button says "Correcting…"; then reply 1's diff appears there. Keep edits reply 1.
Cause: `src/app/engine.js` `#mm-correct-go` writes the shared box without checking that the menu is still for that message.
Fix: ignore the result unless `conv.messages[mmIndex] === msg` and reset the button in `openMsgMenu`.
Repro: F2. Confirmed.

### F3. Editing a message throws away what you were typing (text and attachments).
**Fixed (decision 650).**

Severity: medium (typed words lost).
Steps: type a draft, Edit an older message, Cancel. Expected: draft back. Actual: empty box.
Cause: `engine.js` `editMessage` overwrites `input.value` and `state.pending`; `#edit-cancel` empties both.
Fix: put both aside in `editing` and give them back on Cancel and after the edit is sent.
Repro: F3. Confirmed (attachments: read only).

### F4. Leave a chat while editing and the old message comes back as a new one.
**Fixed (decision 650).**

Severity: medium (Send then adds a duplicate; attached pictures of the message are dropped).
Cause: `engine.js` `hooks.leaveChat` saves the edit text as the chat's draft; `chatlist.js` `selectConv`/`startChat` end edit mode.
Fix: when editing, save the put-aside draft (F3) instead of the box, or nothing.
Repro: F4. Confirmed.

### F5. Typing /fix and pressing Enter puts /best in the box.
**Fixed (decision 650).**

Severity: medium (with tools on; /best costs several replies if then sent with a task).
Cause: `src/app/composer.js` `slashMatches` also matches descriptions ("…fix the login test"), lists built-ins first, and the Enter handler takes the first row. Same for any own snippet whose name is a word in an earlier description.
Fix: sort an exact command name first, then prefixes, then description matches.
Repro: F5. Confirmed.

### F6. "Write my next message" replaces your typed draft with no way back.
**Fixed (decision 650).**

Severity: medium.
Cause: `engine.js` `impersonate` sets the box to the generated line; `before` is used only if nothing came.
Fix: ask first, or append, or offer to put the draft back.
Repro: F6. Confirmed.

### F7. /btw and /council throw the typed question away when they cannot run.
**Fixed (decision 650).**

Severity: medium (typed words lost).
Cases: /btw in an empty chat or while a side answer runs; /council while a reply runs, in a roleplay or agent chat, or with one model.
Cause: `engine.js` `sendNow` clears the box before `sideQuestion` decides; `src/app/council-ui.js` `councilTyped` clears before `openCouncil` returns its toast.
Fix: return true/false from both and clear only when taken.
Repro: F7a, F7b. Confirmed (roleplay/agent/one-model: read only).

### F8. A snippet named like an app command saves fine and never runs when typed.
**Fixed (decision 650).**

Severity: low. E.g. recap, cards, btw, council, learn, guide, imagine, plan, voice.
Cause: `composer.js` `#snip-save` only checks other snippets; `sendNow` handles built-ins first.
Fix: refuse reserved names. Repro: F8. Confirmed.

### F9. After /best, "Take this one" can add the same attempt twice.
**Fixed (decision 650).**

Severity: low.
Steps: take an attempt, close "And the attempts' own chats?", Compare, take again: its messages are added a second time.
Cause: `src/app/tries-ui.js` `takeOver` leaves `conv.tries` set until that question is answered.
Fix: mark it taken (hide Take) before asking. Repro: F9. Confirmed.

### F10. Two quick taps on a reply's Edit throw a script error.
**Fixed (decision 650).**

Severity: low (nothing visible; lands in the error log).
Cause: `engine.js` `editReply`: the text is already replaced, `body` is null.
Fix: return if the node has `.edit-box`. Repro: F10. Confirmed.

### F11. Find in the chat missed words that are on the screen, and lost its matches.
**Fixed (decision 719).** Severity: medium.
`const total` in coloured code, or words with bold, a link or `code` in the middle: 0 matches, because each piece of text was searched alone. A text with “İ” marked the wrong letters or threw an error. A match in a reply still being written was gone when it was done: the arrow jumped to the wrong place.
Cause and fix: `src/app/render.js` `findBlocks`, `foldFind`, `findAgain`: a paragraph, cell or code box is searched as one text; matches are looked up again once their message was redrawn. The word “Copy” on code boxes no longer counts.

### F12. Retry from an open message menu took a reply away that had just begun.
**Fixed (decision 719).** Severity: high (a message and its running reply left the chat; two replies ran at once).
Steps: ⋯ › Retry with a note, write it; meanwhile an answer sent from a notification starts a reply; tap Retry. Fix: `src/app/engine.js` `regenerate` says “Wait for the reply to finish”; the note stays in its box.

### F13. The chat jumped to its end while you read further up.
**Fixed (decision 719).** Severity: medium.
After hiding, deleting or correcting a message, undoing file changes, a rewind of files only, “Picture this” ending, summing up ending, Save in Settings, translation settings, and scheduled quiet checks (twice each). Fix: they use `hooks.redrawChat`, which keeps your place, instead of `renderMessages`.

### F14. Dragging a wide formula sideways changed the version of the reply.
**Fixed (decision 719).** Severity: medium (at the newest version it even began a new reply, which costs). The same in the box in which you edit a reply. Fix: the swipe in `src/app/render.js` leaves out formulas, text boxes and sliders, as it did code and tables.

### F15. Rewinding the conversation replaced what you were typing.
**Fixed (decision 719).** Severity: medium. Your draft now stays, below the text that comes back.

### F16. Edit and ‹ › on a reply did nothing while another was written, without a word.
**Fixed (decision 719).** Severity: low. They say “Wait for the reply to finish”, as Retry and Delete do.

### F17. Back closed the search bar hidden under a menu, not the menu.
**Fixed (decision 719).** Severity: low. `src/app/extras.js`: the search bar comes after sheets, the picture gallery and the drawer.

### F18. /best went on with its next attempts after its chat was deleted.
**Fixed (decision 719).** Severity: medium (paid replies nobody could see or stop). `src/app/tries-ui.js` `goOn` stops.

### F19 to F22 (tested again, decision 766)
Repro tests: `tests/e2e/chat766.spec.js`. All **fixed (decision 766)**.
- **F19**, medium: “Compact now” and “Inspect the prompt” stood beside the screen, out of reach, when the Context sheet was higher than the screen.
- **F20**, medium: Rewind wrote your words into the box of a chat opened meanwhile, or into an open edit of another message, or twice.
- **F21**, medium: a “reply ready” notification, the New chat shortcut and a character's shortcut closed an editor with unsaved text without asking.
- **F22**, low: a second tap on ✎ threw away what you had changed in the edit.

## Not covered
- Needs a phone: camera, gallery, Android file and photo pickers, big-file copy, scanned PDFs on device, mic, voice mode, reading bar, keyboard-sent pictures, notifications, flashcard reminder.
- Only via existing tests or reading: translation of messages, charts, flashcard practice, side chat tools, council merge failures, settings switches under Settings › Chats (not each re-checked where read), chips for goal/CI/pulls/grants/helpers (other areas).
- Not tried: light theme, rotation, storage write failures, locked chats on this screen.
- A real model: quality of compaction, suggestions, corrections.
