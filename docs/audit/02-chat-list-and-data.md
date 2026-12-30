# 02. The chat list and the user's data
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day), and again on 28 December what changed since (rows 43 to 68, findings G1 to G11, decision 720). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed.

Files: src/app/chatlist.js, src/app/chatmove-ui.js, src/app/storage-ui.js, src/app/autobackup.js, src/app/lock-ui.js, src/app/recap-ui.js, src/app/share-ui.js, src/app/widgets-ui.js, src/app/upkeep-ui.js, src/app/needsyou.js, src/app/settings.js (backup, restore, delete all), src/app/extras.js (tidy, update check), src/app/personas-ui.js (hold menu), src/store.js, src/backup.js, src/backupzip.js, src/chatexport.js, src/movedata.js, src/tempchats.js, src/privatechat.js, src/picfind.js

## What each thing does
| Control | Where | What it does |
|---|---|---|
| 💬 Chats, 🎭 Roleplay tabs | side menu | Go to that side, to the chat that was open there as you left it (750); each keeps its scroll and model; count and dot on the tab |
| `drawer-new` | side menu | New chat or roleplay (keeps the old chat's draft) |
| `drawer-temp` | side menu | New temporary chat: never saved, gone with its files when left |
| `conv-search` | side menu | Searches titles and words of all chats (both sides, archived too); locked chats by list name only; with smart memory also "in other words" |
| search hit | side menu | Opens the chat and the find bar with the words |
| `new-folder` | side menu | Sheet to make a folder (one level; folders do not nest) |
| folder header / its ⋮ | side menu | Fold or unfold (shut folder shows its chats' marks) / folder menu |
| chat row / its ⋮ | side menu | Open the chat / short chat menu |
| marks ❓ spinner blue dot 📌 🌿 ↗ 🔒 | side menu | Asks you, writing, new reply, pinned, fork, started by the assistant, locked |
| "Archived (n)" | side menu | Show or hide archived chats |
| "Show all (n)" / "Show less" | side menu, an open folder and Archived | The rest of its chats right there / back to the newest 5 and the folder's name (decision 749) |
| `needs-btn` | side menu | Chats waiting for you; one opens at once, more give a list with "Mark all as seen" |
| `open-wsm`, `open-marks`, `open-personas`, `open-memory`, `open-settings` | side menu | Open Workspace files, Bookmarks, Personas, Memory, Settings |
| usage cards, History, Console | side menu | Usage meters; tap the title to fold |
| `nf-input`, `nf-create`, ✕ | new-folder sheet | Name (40 characters, blank refused) and make the folder |
| `fm-new-chat`, `fm-setup`, `fm-rename`, `fm-delete`, ✕ | folder menu | New chat in it; instructions and defaults; rename; delete the folder (asks, chats stay) |
| `fm-rename-input`, `fm-rename-save`, `fm-rename-cancel` | folder menu | Save or leave the new name |
| `fm-prompt`, `fm-persona`, `fm-model`, `fm-files`, `fm-setup-save`, `fm-setup-cancel` | folder menu | Instructions sent with every message there; persona, model and files of new chats; Back asks before discarding |
| `cm-find`, `cm-fork`, `cm-pin`, `cm-rename`, ✕ | chat menu | Find in chat; fork (a fork of a temporary chat is a saved one); pin; rename |
| `cm-rename-input`, `cm-rename-ai`, `cm-rename-save`, `cm-rename-cancel` | chat menu | Type or suggest a name; save |
| `cm-settings`, `cm-character`, `cm-memory`, `cm-more` | chat menu | Chat settings, character editor, its memories, more rows |
| `cm-folder`, `cm-folder-new`, `cm-folder-add`, `cm-folder-cancel` | chat menu | Move into or out of a folder, or make one and move there |
| `cm-workspace`, `cm-new-here` | chat menu | Files and workspace sheet; new chat in the same files |
| `cm-compact`, `cm-to-persona`, `cm-stage`, `cm-panels`, `cm-ptest`, `cm-inspect`, `cm-gallery` | chat menu | Compact; make a persona; stage; mod panels; prompt test; inspect prompt; pictures |
| `cm-export`, `cm-export-json`, `cm-export-st`, `cm-export-html`, `cm-export-md`, `cm-export-txt`, `cm-export-many` | chat menu | Export as Chronicle .json, SillyTavern .jsonl, page, Markdown, text, or zip with files / several chats |
| `cm-lock` | chat menu | Lock (name for the list) or unlock, after fingerprint |
| `cm-archive`, `cm-delete` | chat menu | Archive/unarchive; delete chat, files, its memories and lorebook (asks; no Undo) |
| `hm-edit`, `hm-copy`, `hm-share`, `hm-delete`, `hm-default`, `hm-memory`, `hm-pin`, ✕ | hold menu (start screen) | Edit, duplicate, export, delete (asks), default for new chats, memories, phone home-screen shortcut |
| hold and drag an icon | start screen | Reorder characters ("Your order"). There is no hide |
| `recap-days`, `recap-talk`, `recap-rp`, `recap-model`, `recap-go`, ✕ | recap sheet | Period, which kinds, model; cost said first; writes a "Recap" chat |
| `many-q`, `many-all`, list boxes, `many-opt`, `many-more`, `many-more-title`, `many-go`, ✕ | pick-many sheet | Search, select all, tick, "with their files", what goes in / stays out, go |
| `restore-merge`, `restore-replace`, ✕ | restore sheet | Merge (newer chat wins) or replace everything (asks) |
| `backup-export`, `backup-import`, `backup-file` | Data | Backup zip; pick one to restore |
| `backup-keys`, `backup-pics`, `move-pics` | Data | Put keys / the picture history in |
| `chats-export`, `st-import`, `st-file` | Data | Export some chats; import .zip, .json, .jsonl, ChatGPT/Claude export |
| `move-export`, `move-linux-import` | Data | Everything with keys (asks) plus Linux home; bring the Linux home back |
| `ab-pick`, `ab-every`, `ab-keep`, `ab-now`, `ab-sync` | Data | Folder, how often, how many to keep, back up now, merge newest |
| `lock-on`, `lock-after`, `lock-secret` | Data | App lock, when it asks again, hide in recents |
| `storage-show` | Data | Opens Settings › Storage |
| `pref-shot-hours` | Data | When the assistant's screenshots are deleted (read in chatlist.js and tools.js) |
| `errlog-open`, `pref-perf`, `perf-open`, `open-usage` | Data | Error log; measure timings; timing history; usage history |
| `pref-go-usage`, `pref-claude-usage`, `pref-agy-usage`, `pref-codex-usage` | Data | Show each usage card in the side menu |
| `pref-update-check`, `gh-token`, `update-check` | Data | Automatic update check (see F8), token, check now |
| `clear-all` | Data | Delete all chats and their files (asks); named workspaces stay |
| ⓘ "More about this" buttons | Data | Show the longer text |
| `stg-refresh`, `stg-move`, `stg-delete` | Storage | Measure again; move ticked to a folder; delete ticked (asks) |
| Storage groups and row boxes | Storage | Chat/image/speech models, LoRAs, partial downloads, Linux and agent sessions, leftover chat folders, caches (deletable); app's own data (shown only); Chats (chat, files, memories), Chat files (files only), Character art, Picture history, Settings (shown only). "Tick the left ones", "Remove Linux entirely…", "Open" |
| `tidy-apply`, Cancel, ✕ | tidy sheet | Apply the ticked memory merges and removals (one Undo) |
| `share-here`, choice rows, ✕ | share sheet | What to do with what another app shared; in the open chat or a new one |
| `/recap [week, month, n]` | message box | Opens the recap sheet |
| Home-screen widgets | Notifications settings | Add a widget: next task, new replies, a character's last line, New chat and 🎤 |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Restore, Replace | Chat write fails at the second chat | BROKE, fixed (F1) | tried here, `tests/unit/restore650.test.js` |
| 2 | Restore, Merge | File only on this phone, newer chat in backup | BROKE, fixed (F2) | tried here, unit |
| 3 | Restore, Merge | The zip's files of a newer chat are damaged | BROKE, fixed (F2) | tried here, unit |
| 4 | Merge newest backup | While a reply is being written | BROKE, fixed (F3) | tried here, `tests/e2e/data650.spec.js` |
| 5 | Restore › Merge (file) | While a reply is being written | held | tried here (test removed after it passed) |
| 6 | Merge + locked chat | Newer unlocked copy in backup | BROKE, fixed (F4) | tried here, unit |
| 7 | Delete all chats | Locked chat with a picture in the history | BROKE, fixed (F5) | tried here, e2e |
| 8 | Share into open chat | Text already typed | BROKE, fixed (F6) | tried here, e2e |
| 9 | Import chat .json | Number/object as message text | BROKE, fixed (F7) | tried here, e2e |
| 10 | Import chat | null message, empty file, junk, broken .jsonl, HTML and script in title and text | held (refused with a message, or shown as text; null message gives a raw JavaScript error text) | tried here |
| 11 | Import zip | Same zip twice | held (two new copies, as meant: nothing written over) | tried here; read `src/chatexport.js:184` |
| 12 | Import zip | Cut-off zip; a backup zip given to Restore that is not one | held | tried here |
| 13 | Folders | Blank name, emoji and HTML in name, delete while its chat is writing | held (chat and reply stay, out of the folder) | tried here; test `folders.spec.js:5` |
| 14 | Temporary chat | Its menu, rename, search, saved list | held. fixed (709); was odd: "Fork this chat" makes a saved copy | tried here; test `temp588.spec.js:24` |
| 15 | Backup, recap, widget, export units | Existing unit files for backup, chat export, recap, widgets, move, folders, pictures, private | held (132 passed) | run here |
| 16 | Keys in backup | withoutSecrets against splitSecrets list | held | read `src/backup.js:21`; test `backupsecrets.test.js` |
| 17 | Locked chat leaks | Search, semantic search, bookmarks, export list, needs list, recap, widget, share shortcuts, storage rows | held | read `src/app/chatlist.js:596`, `marks-ui.js:23`, `engine.js:3289`, `chatmove-ui.js:136` |
| 18 | Storage delete of a locked chat | Without fingerprint | odd: allowed (decision 610 says so for files; the whole chat row does it too) | read `src/app/storage-ui.js:437` |
| 19 | Storage move of a chat | What is lost | fixed (709); was odd: scheduled tasks, pin and folder are not in the file, then the chat is deleted; moved files cannot be imported back with the chat | read `src/chatexport.js:22`, `storage-ui.js:239` |
| 20 | Delete all chats | A notification with a chat's words still up | fixed (709); was odd: not cleared (one deleted chat clears it) | read `src/app/settings.js:1381` vs `chatlist.js:1437` |
| 21 | Automatic backup | Two backups in one minute, second fails half way | odd: same file name, so the first good one is removed (very rare) | read `src/app/autobackup.js:21`, `src/phonefolder.js:124` |
| 22 | Chat delete, pin, archive, rename | Current chat, unsaved chat, locked chat | held | read `src/app/chatlist.js:1400-1470`; tests `stress-chatlist.spec.js`, `storage.spec.js:122` (read, not run) |
| 23 | App lock, fingerprint, widgets, share from a real app, SD card move, Linux home export/import | | not tried (needs a real phone) | |
| 24 | ChatGPT/Claude export import, recap with a failing model, large chats (hundreds), 360×640 with xl text, light theme | | not tried (time) | |
| 25 | Import ChatGPT .json | the 3rd of 4 saves fails (storage full) | BROKE, fixed (F9) | test `data650.spec.js` "fails part of the way" |
| 26 | Import Claude .json | number as a message's text, text as content | odd: that message is dropped with no word, "Imported 1 chat" | tried here |
| 27 | Automatic backup / Back up now | second backup in the same minute fails on its 2nd piece | BROKE, fixed (F10) | test "same minute" |
| 28 | Update check | app start without a GitHub token (build number faked in the built code); control with a token asks | BROKE, fixed (F8, now confirmed) | test "without a GitHub token" |
| 29 | /recap | app closed while the page is written, then Continue | BROKE, fixed (F11) | test "recap cut off" |
| 30 | /recap | app closed before any text was saved | held: "Tap Retry" | tried here |
| 31 | Chats of 6000 messages | start, open (24 drawn, about 1 s), search for an early word | held | tried here |
| 32 | 360x640, XL text, light | drawer, chat menu, new folder, folder menu, recap, data page, export picker, restore, storage | held (only passing cover by a sticky header or a toast) | tried here |
| 33 | Lock | deep link (= notification tap), talk link, drawer, search, "Open the original" from a fork: all with the prompt refused | held: no words shown, it asks | tried here |
| 34 | Storage: move a chat | chat with files that have git history | BROKE, fixed (F12) | test "git history" |
| 35 | Storage: delete a chat row | what goes beyond the note: living lorebook, git history, agent session, notification, a locked chat's history pictures | fixed (709); was odd: note says "the chat, its files and its own memories" | read `src/app/chatlist.js:1439-1455` |
| 36 | Storage: delete "Chat files" | a workspace other chats also work in | fixed (709); was odd: row is named after the owner only, note "the chat itself stays"; the other chats lose the files | read `src/app/storage-ui.js:441-445` |
| 37 | Storage: delete a model | what the model list warns (vision/helper models stop working) is not said here | fixed (709); was odd | read `src/app/models-ui.js:287-291`, storage confirm |
| 38 | Storage: Remove Linux, art, picture history, caches | confirm / note against code | held: says what goes (LoRAs and agent session rows not re-read) | read |
| 39 | Storage-move odd (F-first-round) | tasks, pin, folder not in the copy; files not imported back | on purpose: decision 516 promises only the chat imports back and files are copied | read DECISIONS 516 |
| 40 | Fork of a temporary chat | makes a saved chat | on purpose (engine.js comment), your own tap | read |
| 41 | Delete all chats | waiting question notification stays | fixed (709); was odd: no promise found in DECISIONS | read |
| 42 | SillyTavern export of a retried reply | current swipe slot | held: keepShown fills it after retry and edit | read only |
| 43 | Delete chat | the database refuses (a full phone ends that too); then write on in it | BROKE, fixed (G1) | tried here |
| 44 | Delete all chats | the same | BROKE, fixed (G1) | tried here |
| 45 | Delete chat | the same, while its reply is written | kept with what the reply had said (G1) | tried here |
| 46 | New chat | does not fit on the phone, then another chat is opened | BROKE, fixed (G2) | tried here |
| 47 | Temporary chat | Keep, and it does not fit | held (it is said that it could not be saved) | tried here |
| 48 | Chat list | a long chat tapped right after the start, then another one or New chat | BROKE, fixed (G3) | tried here |
| 49 | Import chat .json, .jsonl | a time that is none | BROKE, fixed (G4) | tried here |
| 50 | Export, fork | while the last reply is written again | BROKE, fixed (G5) | tried here |
| 51 | Export, fork | while a cut reply without older versions is being continued | odd: that reply is left out of the copy | read `src/versions.js` settledMessages |
| 52 | Scheduled task | daily at 02:30, the night the clocks go forward | BROKE, fixed (G6) | tried here (vitest) |
| 53 | Scheduled task | its chat deleted while it is being shortened for the task | held (no reply asked for) | tried here |
| 54 | Share | pictures together with a video or a recording | BROKE, fixed (G7) | tried here |
| 55 | Share | several recordings | the first is opened, the others are named now (G7) | read |
| 56 | Share | starts the app; into the open chat while it writes | held | tried here |
| 57 | Lock | what open sheets show of a locked chat after the app is left | BROKE, fixed (G8) | tried here |
| 58 | Two chats writing | rename, archive, pin, move or fork one of them | held | tried here (tests removed after they passed) |
| 59 | Import a chat file | while another chat writes | held | tried here (test removed after it passed) |
| 60 | Search | more than 80 chats found | odd: the header counts all, 80 are listed | read `src/app/chatlist.js` |
| 61 | Search | accents, Korean, `İ` before the word | not tried, read only | |
| 62 | Delete all chats | refused, with a new or a temporary chat open that is not in the list; then write there | BROKE, fixed (G9) | tried here |
| 63 | Delete chat, Delete all | refused: the draft, waiting words, search index, a half-written reply | BROKE, fixed (G9) | tried here; a locked chat's pictures, the Claude Code session and git history read only |
| 64 | /best | one of the copies cannot be deleted | BROKE, fixed (G9) | tried here |
| 65 | Delete chat | while its picture is put away for a save, or its messages are being read | BROKE, fixed (G10) | tried here |
| 66 | Fork | while an older version you went back to is retried; while a cut reply with older versions is continued | BROKE, fixed (G11) | tried here |
| 67 | Chat with impossible times that is on the phone already | open it, swipe to a version with such messages | BROKE, fixed (G4) | tried here |
| 68 | Scheduled task | first set for 02:30 on the day that does not have it | BROKE, fixed (G6) | tried here (vitest) |

## Findings
### F1. "Replace everything" that fails part of the way deletes the chats and files that were on the phone
**Fixed (decision 650).**

Severity: high (data lost)
Steps: Restore › Replace on a phone that runs out of room (or any write fails). Expected: nothing changes. Actual: chats and files are already deleted; only the part written so far is there; "Restore failed" shows for 5 s.
Cause: `src/backup.js:343-345` clears chats and workspaces first, then writes one at a time (`:377-393`); `src/app/settings.js:1352-1375` checks no free space and has nothing to go back to.
Fix: write the backup's chats and files first and delete what is not in it only after all writes worked (or check free space and keep the old data until done).
Test: `restore650.test.js` "Replace that fails part of the way keeps the chats". Confirmed.

### F2. Merge deletes files that are only on this phone, and can replace good files with nothing
**Fixed (decision 650).**

Severity: high (data lost)
Steps: a chat here has a file added after the backup's state (in Files or by Linux, no newer message), or the backup holds a newer copy of the chat; Restore › Merge or "Merge newest backup". Expected ("add what's missing", "nothing here is deleted"): the file stays. Actual: the chat's whole workspace is deleted and the backup's written. If the zip's copy of a file is damaged, the good one here is deleted too.
Cause: `src/backup.js:383-386` `deleteWorkspace` then `put` of only the backup's files; `readBackupFile` returns `{}` for all-damaged (`:280-289`).
Fix: in merge mode add or overwrite single files and never delete; skip the replace when any file was damaged.
Tests: `restore650.test.js` "Merge keeps a file that is only on this phone", "…damaged". Confirmed.

### F3. "Merge newest backup from folder" during a reply: the merged chat is written over again
**Fixed (decision 650).**

Severity: high (data lost; the toast says it merged)
Steps: a reply is being written; Settings › Data › Merge newest backup, the backup has a newer copy of that chat. Actual: after the reload the backup's messages are gone.
Cause: `src/app/autobackup.js:81-90` does not stop running replies (Restore does, `settings.js:1356-1357`); the run's save (also at the reload, `engine.js` saveRunning) writes the old chat back. It also uses `saveSettings`, not `saveRestoredSettings` (decision 605), so a late settings save can undo merged personas and memories (read only, not reproduced).
Fix: do in syncNow what doRestore does: stop all work first and end with saveRestoredSettings.
Test: `data650.spec.js` "Merge newest backup while a reply is being written". Confirmed.

### F4. Merge takes the lock off a locked chat
**Fixed (decision 650).**

Severity: high (private words leak)
Steps: lock a chat; merge a backup (or another phone's folder) holding a newer copy made without the lock. Actual: the chat is no longer locked, nothing is said.
Cause: `src/backup.js:377-380` puts the backup's chat over the local one, `locked`/`lockName` included.
Fix: in merge mode keep the local chat's `locked` and `lockName`.
Test: `restore650.test.js` "Merge keeps a chat locked". Confirmed.

### F5. "Delete all chats" leaves a locked chat's pictures, and they then show in the Image Studio's history with their prompts
**Fixed (decision 650).**

Severity: high (private words leak; breaks decision 619)
Steps: a locked chat that has a picture made before it was locked; Settings › Data › Delete all chats. Actual: the record stays; the history hides it only while a locked chat with that id exists, so now it is listed. Same for a locked chat removed by Restore › Replace (read only).
Cause: `src/app/settings.js:1381-1409` clears the store without `hooks.lockedGone` (only `deleteChat`, `chatlist.js:1436`, calls it); `src/picfind.js:81-83`.
Fix: call `hooks.lockedGone` for every locked chat before clearing (and in Replace).
Test: `data650.spec.js` "Delete all chats takes a locked chat's pictures". Confirmed.

### F6. Sharing into the open chat erases what you had typed there
**Fixed (decision 650).**

Severity: medium (typed text lost)
Steps: type something; share text or a file from another app; tick "Add it to the chat I have open"; pick a row. Actual: the box holds only the shared text (empty for a picture with "Just open it"); with a row that sends, the draft is gone too.
Cause: `src/app/share-ui.js:70-73` sets `input.value` (sharing to a character appends, `:84`).
Fix: append with `withShared` when `here`.
Test: `data650.spec.js` "Sharing something into the open chat". Confirmed.

### F7. A damaged chat file imports as "Imported" but the chat cannot be opened
**Fixed (decision 650).**

Severity: low (only a damaged or hand-made file)
Steps: import a chronicle .json whose message text is a number or object. Actual: "e.includes is not a function", the chat stays in the list and does not open.
Cause: `src/chatexport.js:165-175` checks only that `messages` is an array (`:260` copies messages as they are).
Fix: in planChatImport drop non-objects and turn a non-string `content` into a string.
Test: `data650.spec.js` "A damaged chat file with a number". Confirmed.

### F8. "Check for new versions" does nothing without a GitHub token
**Fixed (decision 650).**

Severity: medium (feature does not do what it says, now that the repo is public)
Steps: public repo, no token, switch on. Actual: no automatic check ever; only "Check now" works. The token's help says it is only needed while the repo is private.
Cause: `src/app/extras.js:1247` returns when `!state.settings.ghToken`.
Fix: drop the token condition for the automatic check.
No test (needs a native build number). Suspected (read only). Check that the repo is public before changing it.

### F8 update: CONFIRMED. The automatic update check never runs without a GitHub token.
**Fixed (decision 650).**

Test `data650.spec.js` "looks for an update by itself". Control with `ghToken` set: asks. Without: never asks. The hint says the token is only needed while the repo is private. Fix: drop `!state.settings.ghToken` in `src/app/extras.js:1247`.

### F9. A ChatGPT/Claude import that fails part of the way says nothing about the chats it saved, and does not list them.
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: import a conversations.json; one chat's save fails (storage full). Expected: the saved chats are listed and said. Actual: 2 chats are in storage, the list says "No chats yet", only the storage-full toast; importing again makes duplicates.
Cause: `src/app/chatmove-ui.js` importFromApp, second pass has no try/catch, so `landed()` is skipped (importChatsZip catches per chat). Fix: try/catch per chat, or `finally` call landed. Test: "fails part of the way".

### F10. Back up again within a minute, and if it fails the earlier good backup is deleted.
**Fixed (decision 650).**

Severity: medium (data lost; needs two backups in one minute and a failure, e.g. full storage or card). Confirmed.
Cause: name is to the minute (`autobackup.js` stamp), the first piece overwrites the file and `openPhoneWriter.abort()` removes it (`phonefolder.js:124-135`). Fix: add seconds, or write to a temp name and rename. Test: "same minute".

### F11. A recap cut off by closing the app offers "Continue", which writes the rest without the chats.
**Fixed (decision 650).**

Severity: medium. Confirmed.
Actual: Continue sends only "Recap of my chats, <dates>", the half page and "continue": the model has to invent the rest of the page.
Cause: `chatlist.js:410-417` marks it cut; `engine.js` continueIn does not exclude `msg.recap`. Fix: no Continue for recap; offer Retry. Test: "recap cut off".

### F12. Storage "Move to a folder" deletes a chat's files' git history without copying it.
**Fixed (decision 650).**

Severity: medium (data lost after a "move"). Confirmed.
Cause: `storage-ui.js` copyOut writes the chat export and the files only (git is LOCAL_ONLY); then deleteChat removes `gitData` (`chatlist.js:1448`), which decision 511 says is kept for good and in exports. The chat's Claude Code session folder is also removed and not copied (read only). Fix: copy the history with the files, or say it in the question. Test: "git history".

### Found again, 28 December (all fixed in decision 720, each with a test that failed first: `tests/e2e/data720.spec.js`, `tests/e2e/locked720.spec.js`, `tests/e2e/refused720.spec.js`, `tests/unit/data720.test.js`)
- **G1. A chat that could not be deleted was never saved again** (high). On a full phone the database can refuse a delete. The chat stayed in the list and nothing was said, but it was marked as deleted, so everything written in it later was gone at the next start. The same for “Delete all chats”. Now it is said, and the chats are ordinary ones again (`chatlist.js` removeOrKeep).
- **G2. A new chat that did not fit on the phone vanished when you opened another one** (high). It stays in the list now and is saved when there is room, as after a delete (`chatlist.js` notSaved). It is only in memory until then: closing the app loses it (the message says that your last changes could not be saved).
- **G3. A long chat opened over the one you tapped after it** (medium). Its messages were still being read. The last tap counts now.
- **G4. A damaged or hand-made chat file with an impossible time no longer keeps the chat list from opening** (high).
- **G5. An export or a fork while the last reply is written again left out its earlier version and every later message kept with it** (medium).
- **G6. A daily task at 02:30 ran at 03:30 for good after the clocks went forward** (low). It goes back to its own time the day after.
- **G7. Pictures and files shared together with a video or a recording were dropped without a word** (medium).
- **G8. When the app is left, a locked chat's tasks and its real name are hidden on open sheets too** (medium, private words).
- **G9. A delete that was refused had already taken what was the chat's own** (high; found by the review). Its draft, waiting words, search index and session went before the chat did, a reply it was writing was not saved, a chat open but not in the list stayed marked as deleted, and /best left a chat in the list whose words were never saved. All that goes only after the chat is gone now.
- **G10. A deleted chat came back** (high, rare, older than 720). A save that waited for a picture, or for the chat's messages to be read, wrote it again after the delete. Each looks once more now before it writes.
- **G11. A fork or an export took another version of the last reply than the one that was shown** (medium).

## Not covered
- 28 December: deleting a workspace that chats use, bringing in very large files, and Android's own code were read at most; Storage › Move, the lost-database notice and the automatic backups are in decision 717.
- Second round: huge export files; damaged .zip with files and .jsonl beyond round one; recap Stop, Retry failures and locked chats' words in an older recap (lock dialog does not mention recaps); export and backup of very large chats; widgets, needs-you, notifications and error log with a locked chat (read only); share into app and timing of coming back (native); folder rename to an existing name (read: no check, imports use the first); drag while the list refreshes; hold menu, tidy and share sheets at 360x640; LoRA and agent-session delete rows. There are no bulk actions with Undo in this area.
- Native Android code is read only; nothing was run on a phone.
