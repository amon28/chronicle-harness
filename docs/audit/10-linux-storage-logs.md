# 10. Linux: shell tool, terminal, setup, files, workspace manager, error log, timings, update check, memory report
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed. Gone through again on 28 December 2026 (decision 717, rows 23 to 40, F9 to F15): Linux broken off half-way, Storage, backups in a folder, logs, a damaged database.

Files: src/shell.js, src/shellfs.js, src/jobs.js, src/linuxfiles.js, src/app/terminal-ui.js, src/app/pty-ui.js, src/app/wsmanager.js, src/app/wspath.js, src/app/extras.js (file viewer, update check), src/errorlog.js, src/app/errlog-ui.js, src/perf.js, src/app/perf-ui.js, src/memreport.js, src/ccupdate.js, src/app/engine.js (inspector, linuxTop), src/app/storage-ui.js (Linux rows), src/app/lostdata.js, android LinuxSwap.java, ShellPlugin.java and FolderPlugin.java (read only), src/selftest.js, src/perfsim.js, src/agentsim.js

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `open-terminal` | Settings › Connections | opens the full terminal when Linux is installed, else the Linux sheet |
| Close (×) | term sheet | closes the sheet; a running command goes on |
| `term-install-btn` | term sheet | downloads and unpacks Debian, then fetches first tools |
| `term-in` | term sheet | command line; Enter runs it |
| `term-run` | term sheet | runs the command in the `terminal` shell (5 min limit); off while running |
| `term-stop` | term sheet | stops what runs there and restarts that shell |
| `term-clear` | term sheet | empties the output box |
| `term-full` | term sheet | opens the full terminal |
| `term-switch` | term sheet, Alpine only | installs Debian in place of Alpine after a confirm; /root stays |
| `term-remove` | term sheet | removes Linux after a confirm |
| ⓘ "More about this" | term sheet | shows the help text |
| `term-allfiles` | term sheet | asks Android for all-files access (/sdcard) |
| `pty-simple`, `pty-close`, `pty-keys` (ESC / – HOME ↑ END PGUP TAB CTRL ALT ← ↓ → PGDN) | full terminal | command box, end the terminal, keys a phone keyboard lacks; swipe scrolls |
| tool `shell` (command, timeout_s, terminal, restart) | agent | one shell per chat; /workspace and /phone; over 30 s it becomes a job |
| tool `shell_job` (poll, wait, send, kill, list; lines, wait_s, text, key, enter) | agent | follows a job of this chat |
| `open-wsm`, `ws-all-chats` | drawer, Files sheet | open the file manager |
| `wsm-loc-ws` / `wsm-loc-linux` / `wsm-loc-phone` | file manager | chat workspaces / Linux disk / linked phone folder |
| `wsm-back`, path crumbs, `wsm-goto`, place chips | file manager | move around (go-to and places: Linux only) |
| `wsm-search`, `wsm-sort`, `wsm-view` | file manager | filter, sort, grid or list |
| `wsm-select`, row checkbox, long press | file manager | pick several |
| `wsm-download`, `wsm-share` | selection bar | save to the phone (Linux: streamed; a folder as .tar.gz) or share |
| `wsm-tochat` | selection bar (Linux, phone) | copy into the open chat; asks before replacing |
| `wsm-phone` | selection bar (workspaces) | write into the linked phone folder after a confirm |
| `wsm-rename`, `wsm-del` | selection bar | rename / delete (Linux: only under /root, key and sign-in folders refused) |
| `wsm-chat` | file manager | opens that chat |
| "Show more", "Show the app's own files" | file manager | next page; hidden dot files |
| `preview-tochat`, `preview-delete` | file viewer | copy a Linux or phone file into the chat; delete a workspace file |
| `errlog-open` | Settings › Data | opens the error log |
| Close (×), ⓘ | error log | close; help |
| filter chips | error log | show one kind |
| entry | error log | opens its chat, if it still exists |
| `errlog-copy`, `errlog-export`, `errlog-clear` | error log | copy / share as .txt / empty (no confirm) |
| `pref-perf` | Settings › Data | measure timings after a send, a chat switch and while typing |
| `perf-open`, Close (×) | Settings › Data | timing history (newest 30) |
| entry, its Copy, `perf-copy-all`, `perf-clear` | timing history | unfold, copy one, copy all, empty |
| `pref-update-check`, `update-check`, banner Update / Later | Settings | look for a newer build; install or dismiss |
| `cc-mem` | Claude Code card | memory used by the app's Linux programs |
| Close (×) | inspector | close |
| "Last sent" / "Next reply (preview)" (`data-insp`) | inspector | which request is shown |
| `insp-copy` | inspector | copies the request body as JSON (no headers) |
| `insp-expand` | inspector | unfolds or folds every message |
| "Remove Linux entirely…", Linux rows | Settings › Storage | sizes of Linux and Claude Code's sessions; remove |
| "What can go?" / "Show everything", "Show N smaller ones" (759) | Settings › Storage, or "Make room" on the notice of a phone that gets too full | the same rows as two lists, biggest first: what can be fetched again, and what is yours |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Copy Linux → chat | a path starting `workspace/` that already exists in the chat | BROKE, fixed (F1) | tried here |
| 2 | File manager viewer | `workspace/a.txt` beside `a.txt`: open, then Delete | BROKE, fixed (F2) | tried here |
| 3 | Error log | tool error in a temporary chat, then leave it | BROKE, fixed (F3) | tried here |
| 4 | Linux Download | into the linked folder where the name is taken | BROKE, fixed (F4) | tried here; native overwrite read `FolderPlugin.java` exportLinuxFile |
| 5 | Copy limit | two 14 MB files picked one by one | BROKE, fixed (F5) | tried here |
| 6 | Command box | a command whose output comes in pieces (as ShellPlugin sends it) | BROKE, fixed (F6) | tried here with a stand-in; native read `ShellPlugin.java` onData |
| 7 | Command box | output over 60,000 characters | BROKE, fixed (F7) | tried here, same stand-in |
| 8 | File manager, locked chat | open its files, app to background and back | BROKE, fixed (F8) | tried here |
| 9 | Linux files | hidden sign-in folder by path, `..`, private keys, odd names (quotes, é) | held | test `linuxfiles.spec.js` (run) |
| 10 | Linux delete / rename | protected folders, links, outside /root, taken names | held | test `linuxchange614.test.js`, `files614.spec.js` (run) |
| 11 | Terminal install | failed install, Alpine → Debian | held | test `terminal.spec.js:41,59,73` (run) |
| 12 | Error log | crashes, tool errors, filters, open chat, clear | held | test `errorlog.spec.js:15,49`, `errorlog.test.js` (run) |
| 13 | Error log | a command ending with exit 1: its whole output is logged (display error "exit code 1" is under 13 characters), exit 127 logs only the head | odd | read `src/app/engine.js:4147` |
| 14 | Error log | locked chat: its name is hidden, but the tool error text is kept, and `doctor` shows the newest 8 to any chat | odd (suspected leak) | read `src/doctor.js:93-97` |
| 15 | Error log | entries under 400 ms apart keep pushing the write back; it is written when the app goes to the background | odd | read `src/errorlog.js` save |
| 16 | Timings | traces for send, typing, chat switch, Linux programs | held | test `perf.spec.js` (run) |
| 17 | Inspector | Expand all, then switch tab: the button still says "Collapse all" | fixed (709); was odd (cosmetic) | read `src/app/engine.js` insp-expand |
| 18 | Update check | release text without "Build #" reads as "You're up to date"; a hung request leaves "Checking…" | fixed (709); was odd | read `src/app/extras.js` latestRelease, checkForUpdate |
| 19 | Memory report | chat titles of open sessions: temporary chats unnamed, shut locked chats masked; output never stored | held | read `src/app/acp-ui.js:295`, `memreport.test.js` (run) |
| 20 | Shell tool and jobs | queueing, stop while waiting, timeouts, second shell while a job runs | held | unit `shell*.test.js`, `jobs` (run) |
| 21 | Real terminal, real proot, Android export | not tried | not tried | needs a phone |
| 22 | Double tap, two installs at once (Switch to Debian, then Remove) | not tried | not tried | stand-in cannot show what the native side refuses |
| 23 | Storage › Move | a chat's files whose names look the same on the card (`a:b.txt` and `a_b.txt`, `Notes.md` and `notes.md`, two long ones), and a file called `git-history.zip` | BROKE, fixed (F9) | `linux717.spec.js` |
| 24 | Storage › Move | a chat whose messages cannot be read | BROKE, fixed (F10) | `linux717.spec.js` |
| 25 | Storage › Delete | something Android could not delete; a read-only folder (Go's module cache) | BROKE, fixed (F11) | `linux717.spec.js`, `StorageSizeTest`; the read-only folder by hand as another user than root |
| 26 | Linux install | broken off while it unpacks (closed app, full disk), and between the renames | BROKE, fixed (F12) | `LinuxSwapTest` |
| 27 | Export everything, Import Linux home, Download of a folder | Android ends Linux half-way; the disk is full | BROKE, fixed (F13) | `movedata.test.js`, `linux717.spec.js` |
| 28 | Installing in Linux | after an install that was cut off ("dpkg was interrupted") | BROKE, fixed (F14) | `dpkg717.test.js`; the message with a real apt |
| 29 | Start | the browser part emptied a damaged database | BROKE, fixed (F15) | `linux717.spec.js` |
| 30 | Start | after Delete all, on a new phone, after Clear data: nothing is said | held | `linux717.spec.js` |
| 31 | Automatic backups | the folder taken away, a full folder: said, with ✗ in the status | held | read, `autobackup.spec.js` |
| 32 | Backups | two exports, an export and a restore, two folder downloads at once | held (refused, and said) | read |
| 33 | Logs | keys in them, their size | held (cleaned; 500 and 200 entries at most) | read |
| 34 | Shell commands | names with spaces, quotes, newlines, other letters | held | read, `linuxfiles.spec.js` |
| 35 | Name servers, Faster Linux, chat shells let go (681 to 683, 697 to 704, 710) | the code read again | held | read |
| 36 | Download of a folder | closed while it packs: the packed copy stays in Linux (`/var/tmp/chronicle-folder`) until the next such download | odd | read |
| 37 | Linux sheet | the page starts anew (not the app) during an install: the first tools are not fetched | odd | read |
| 38 | Command box | after the time limit it says the shell was restarted; it is not | odd | read |
| 39 | Automatic backup | a cloud folder that never answers: this one never ends, and nothing is said | odd | read |
| 40 | Merge after a lost database | some API keys, model and endpoint choices do not come back by Merge (Restore › Replace brings the choices) | on purpose | read |

Existing tests run: errorlog, perf, terminal, linuxfiles, files614, bigexport, wsmanager specs (40 passed); unit errorlog, linuxfiles, linuxchange614, shell*, memreport, ccupdate, shellfs*, jobs, wspath (311 passed).

## Findings
All repro tests are in `tests/e2e/linux650.spec.js`, named F1 to F8. All fail now.

### F1. Copying from Linux or the phone folder can write over a chat file without asking.
**Fixed (decision 650).**

Severity: high. Steps: the chat has `main.js`; in Files › Linux pick a folder called `workspace` (holding `main.js`) and one other file, Copy into this chat, keep the empty folder. Expected: asks before replacing. Actual: `main.js` is replaced; the toast only says "Copied". Cause: `src/app/wsmanager.js` copyIntoChat checks `w.files[x.dest]`, but `wsPut` stores `cleanPath(dest)`, which drops a leading `workspace/` and turns `\` into `/` (`src/sandbox.js:13,288`). The same check serves the phone folder (read). Fix: clean every `dest` before the clash check, or write with `exact: true`; also refuse two items with one destination. Confirmed.

### F2. A file in a folder called `workspace` opens as the file beside it, and Delete removes that other file.
**Fixed (decision 650).**

Severity: high. Steps: a chat has `a.txt` and `workspace/a.txt`; open `workspace` › `a.txt`, Delete. Expected: its own words, then only it goes. Actual: shows `a.txt`, deletes `a.txt`. With no `a.txt` it says "That file no longer exists". Cause: `openWsFile` does `cleanPath(path) || path` (`src/app/extras.js:432`); decision 604 fixed only the multi-select delete. The chat's Files sheet uses the same function (read). Fix: use the exact key when `w.files[path]` exists. Confirmed.

### F3. What a tool said in a temporary chat stays in the error log after the chat is deleted.
**Fixed (decision 650).**

Severity: high (private words kept). Steps: temporary chat, a tool fails on `mara-divorce-letter.txt`, leave the chat. Expected: nothing left. Actual: `ocm.errlog` keeps the text, shown, exported and read by `doctor`. Cause: `logError` removes only the title for a temporary chat (`src/errorlog.js` logError). Failed shell commands put their output there too (row 13). Fix: do not log (or log only the kind and tool) when `isTempId(conv)`; same question for locked chats. Confirmed.

### F4. Saving a Linux file into the linked phone folder writes over a phone file of the same name without asking.
**Fixed (decision 650).**

Severity: high (the user's file is lost). Steps: the linked folder has `logo.png`; Files › Linux, pick `logo.png`, Download, choose the folder. Expected: asks, or saves under another name. Actual: exported at once; Android opens the existing file with "wt". Cause: `src/app/wsmanager.js` linuxDownload, `FolderPlugin.java` exportLinuxFile. A folder's `name.tar.gz` goes the same way. `wsm-phone` does warn. Fix: check `exists` first and confirm. Confirmed in the app (no question); the overwrite itself is read.

### F5. The "300 files and 25 MB at a time" limit does not hold for files picked one by one.
**Fixed (decision 650).**

Severity: low (heavy on memory and storage). Steps: pick two 14 MB files, Copy into this chat. Actual: both copied; each may be 32 MB and any number may be picked. Cause: `src/app/wsmanager.js` linuxToChat gives picked files `size: 0` and applies no count. Fix: use the listed sizes and the same caps. Confirmed.

### F6. The command box shows a command's output twice.
**Fixed (decision 650).**

Severity: medium. Any command whose output comes in more than one piece (`apt-get update`). Cause: `ShellPlugin.java` onData sends the pieces as `out` events and then the whole output as one more `out` event; `src/app/terminal-ui.js` appends every event. Fix: append only the pieces and take the rest from the result, or have the last event carry only what is new. Confirmed with a stand-in that copies the native behaviour; the native side is read only.

### F7. A long output leaves the command box empty.
**Fixed (decision 650).**

Severity: medium. Actual: after an output over 60,000 characters nothing is left, not even the `$ command` line. Cause: `src/app/terminal-ui.js` append removes whole nodes while over MAX, including the one just added (the last event is one node with everything). Fix: cut the new text to its last MAX characters first. Confirmed with the same stand-in.

### F8. The file manager keeps showing a locked chat's files after the app was in the background.
**Fixed (decision 650).**

Severity: medium. Steps: open a locked chat's folder in Files, switch apps, come back. Expected: shut again. Actual: the list stays, and `openWsFile`, share and download have no lock check. The same after the 1-minute limit of a menu-only open (read). Cause: `hooks.lockChanged` (`src/app/chatlist.js:1152`) does not redraw or leave the scoped folder. Fix: in lockChanged, `scope = null` when that chat is shut, and close its preview. Confirmed.

### F9. Move could lose a file whose name looks like another's on the card.
**Fixed (decision 717).** The second was written over the first, then both were deleted here. Now it gets a number, and a long name keeps its ending.

### F10. Move wrote an empty file for a chat that could not be read, and deleted the chat.
**Fixed (decision 717).** It stays, and why is said.

### F11. Storage said "Deleted" for what was still there.
**Fixed (decision 717).** Android's answer was not looked at. Read-only folders in a chat's Linux folder go now.

### F12. A Linux install that was broken off left an empty /root.
**Fixed (decision 717).** /root was moved away before unpacking, and the half system stayed (hundreds of MB). Now it unpacks beside the old Linux first (`LinuxSwap.java`), and the next start of the app puts right what was cut off, at every rename: a whole Linux is put in place, never a half one. Files made in a /root since stay as they are; older ones of the same name are in `/root/root-before-…`.

### F13. "⏳ Packing the Linux home folder…" for ever.
**Fixed (decision 717).** Android had ended Linux, or the disk was too full to write that it had ended. Both are said. The packed file, as big as /root, goes in every case, also after the app was closed. When only the page starts anew, the next start waits for what still runs in Linux, and says how the import of a home folder ended (cut off: /root may be half replaced).

### F14. After an install that was cut off, nothing could be installed in Linux any more.
**Fixed (decision 717).** The app finishes the cut one first. What the assistant or you type (`apt-get install …`) still gets dpkg's own message, which says what to do.

### F15. A database that Android's browser part emptied: only "No chats yet."
**Fixed (decision 717).** A mark outside the database (`ocm_hadChats`: how many chats, the backup folder) tells it from an empty app. The newest automatic backup is offered: again at each start until it is merged, you say no, or there are chats; until then, or until you turn them on, no automatic backup is made, and that is said. The backup's settings win over what a fresh start sets by itself. The ancient database (`opencode-mobile`) is not copied in again.

## Not covered
- Real proot, the real terminal (vim, htop), Android's export and folder access, all-files access, the update install: need a phone.
- Shell guard rules, Git, Review of the phone folder, backups, the storage page's chat deletion: done by others.
- Claude Code / Codex install cards in Linux (areas 04, 05).
- Pressing Remove Linux while an install or a running job is active.
