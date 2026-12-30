# 08. The assistant's tools, files and Git
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed. What changed since then was tried again on 28 December 2026 (decision 714): rows 59 to 80, findings F20 to F27.

Files: src/tools.js, src/toolargs.js, src/argcheck.js, src/permissions.js, src/shellguard.js, src/planmode.js, src/egress.js, src/hooks.js, src/deferred.js, src/autonomy.js, src/triggers.js, src/watches.js, src/schedmsg.js, src/sandbox.js, src/helpercopies.js, src/merge3.js, src/subagent.js, src/recipes.js, src/tries.js, src/sidequestion.js, src/git.js, src/gitfs.js, src/pulls.js, src/ciwatch.js, src/codereview.js, src/appctl.js, src/phonefolder.js, src/app/engine.js, src/app/plan-ui.js, src/app/review-ui.js, src/app/git-ui.js, src/app/pulls-ui.js, src/app/ci-ui.js, src/app/codereview-ui.js, src/app/helpers-ui.js, src/app/helpercopy.js, src/app/recipes-ui.js, src/app/rules-ui.js, src/app/wsmanager.js, src/app/extras.js, src/app/automation.js, src/app/appctl-ui.js, src/app/jobs-ui.js, src/app/tries-ui.js

Date of this audit: 2026-12-24. Tests: `tests/unit/tools650.test.js`, `tests/e2e/tools650.spec.js` (each fails until its finding is fixed), `tests/unit/tools650.test.js` (passes).

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `open-mods` 🧩 Mods | Settings › Tools & agent | Opens the list of mods |
| `open-askills` 📚 Skills | Settings › Tools & agent | Opens the skills |
| `open-perms` 🔐 Permissions | Settings › Tools & agent | Opens Allow / Ask me / Never per tool |
| `open-hooks` 🪝 Hooks | Settings › Tools & agent | Opens the hooks: shell commands before or after a tool, at the end of a reply, on your message |
| `open-skills` 🧰 Saved tools | Settings › Tools & agent | Opens the Python tools the assistant saved |
| `pref-tools` | Settings › Tools & agent | Tools are on in new chats |
| `pref-tool-web` | Settings › Tools & agent | Gives web_search, fetch_url, screenshot_page |
| `pref-tool-python` | Settings › Tools & agent | Gives run_python |
| `pref-shell` | Settings › Tools & agent | Gives shell and shell_job (needs the Linux part) |
| `pref-browser` | Settings › Tools & agent | Gives the browser tool |
| `pref-preview` | Settings › Tools & agent | Gives preview_page |
| `pref-create` | Settings › Tools & agent | Gives the makers of personas, characters, lorebooks, snippets, recipes; they always ask |
| `pref-image-tool` | Settings › Tools & agent | Gives make_image (phone model) |
| `pref-tool-intents` | Settings › Tools & agent | Gives android_intent (hand something to another app) |
| `pref-tool-device` | Settings › Tools & agent | Gives calendar, contacts, location, places; asked once in each chat |
| `pref-tool-phonectl` | Settings › Tools & agent | Gives phone_status, phone_control, take_photo, usb_storage |
| `pref-tool-phone` | Settings › Tools & agent | Gives the phone folder tools, and shows the phone row in 📁 |
| `pref-agent-mode` | Settings › Tools & agent | Review / Auto / Read-only for the phone folder in new chats |
| `open-private` 🔒 | Settings › Tools & agent | Opens notifications, texts and calls, place triggers |
| `pref-bypass-default` | Settings › Tools & agent | New chats start in ⚡ Bypass. Asks once first |
| `pref-shell-guard` | Settings › Tools & agent | A dangerous shell command waits for your OK, also in Auto |
| `pref-send-guard` | Settings › Tools & agent | After reading text by others, asks before data goes to a new place, also in Bypass |
| `pref-delegate` | Settings › Tools & agent | Gives the helper agents (delegate, ralph_loop) |
| `pref-helpercopies` | Settings › Tools & agent | Up to 3 writing helpers at once, each in a copy of the files, merged at the end |
| `pref-helper` | Settings › Tools & agent | Which model helpers use |
| `pref-advisor` and its (i) | Settings › Tools & agent | Which stronger model the assistant may ask when stuck, 3 times a message |
| `pref-claudecode`, `pref-antigravity`, `pref-codex` | Settings › Tools & agent | Let a model hand big jobs to that program (off by default) |
| 🔍 Web search & keys (fold) | Settings › Tools & agent | Opens the four fields below |
| `pref-search` | Settings › Tools & agent | Which search engines |
| `exa-key` | Settings › Tools & agent | Key for Exa search, optional |
| `microlink-key` | Settings › Tools & agent | Key for screenshots, optional |
| (i) Python | Settings › Tools & agent | Says what the Python sandbox can see |
| ⏱ Limits & checks (fold) | Settings › Tools & agent | Opens the fields below |
| `pref-max-steps` | Settings › Tools & agent | Tool steps per reply: 10, 20, 40, 80 |
| `pref-py-timeout` | Settings › Tools & agent | How long Python may run: 1, 2, 5, 10 minutes |
| `pref-wrapup` | Settings › Tools & agent | At the step limit one last request says what is done and what is left |
| `pref-code-check` | Settings › Tools & agent | Runs the project's own type check and linter after edits |
| `pref-check-work` | Settings › Tools & agent | Files changed and nothing run after: sent back once to check |
| 🪶 Smaller requests (fold) | Settings › Tools & agent | Opens the fields below |
| `pref-lazy-tools` | Settings › Tools & agent | Seldom used tools are sent as names; load_tools brings them |
| `pref-lean-tools` | Settings › Tools & agent | A smaller tool set: auto for small models, always, never |
| `pref-cache-hour` | Settings › Tools & agent | Claude's prompt cache lasts an hour |
| `adblock-box` 🛡 Ad blocker (fold) | Settings › Tools & agent | Opens the fields below |
| `pref-adblock` | Settings › Tools & agent | Blocks ads in the assistant's browser |
| `adblock-update` | Settings › Tools & agent | Downloads the lists now |
| `pref-ad-off` | Settings › Tools & agent | Sites without blocking, one a line |
| My own filters (fold), `pref-ad-custom` | Settings › Tools & agent | Your own block rules |
| `osm-box` Maps & places (fold) | Settings › Tools & agent | Opens the fields below |
| `osm-tiles`, `osm-overpass`, `osm-photon` | Settings › Tools & agent | Addresses of the map, place search and address search services |
| `osm-reset` | Settings › Tools & agent | Back to the default addresses |
| `osm-clear-tiles` | Settings › Tools & agent | Deletes saved map tiles |
| Close | 📁 Chat files (`files-sheet`) | Closes the sheet |
| `ws-where-change` Change… | 📁 Chat files (`files-sheet`) | Picks whose files this chat works in: its own, a new named workspace, or another chat's |
| `ws-where-rename`, `ws-where-delete` | 📁 Chat files (`files-sheet`) | Rename or delete (asks) a workspace with a name |
| `ws-changes` 📝 | 📁 Chat files (`files-sheet`) | One diff of all files changed since the chat began. Tap a line to write a comment |
| `git-box` 🌿 Git history (fold) and its (i) | 📁 Chat files (`files-sheet`) | Opens the Git part. No Linux needed |
| `git-auto` | 📁 Chat files (`files-sheet`) | A commit after every reply that changed files; turning it on makes the first commit |
| `git-remote` | 📁 Chat files (`files-sheet`) | https address of the repository |
| `git-clone` | 📁 Chat files (`files-sheet`) | Copies a repository into an empty workspace, turns history on |
| `git-pull` | 📁 Chat files (`files-sheet`) | Commits, then gets new commits; when both sides have some, offers a merge |
| `git-push` | 📁 Chat files (`files-sheet`) | Commits, then sends; needs a GitHub sign-in |
| `git-commit` | 📁 Chat files (`files-sheet`) | Asks for a message and commits |
| `git-ci` Check Actions | 📁 Chat files (`files-sheet`) | Looks at the newest GitHub Actions run |
| `git-review` 🔎 | 📁 Chat files (`files-sheet`) | Asks what to review, starts /review |
| `git-pulls` | 📁 Chat files (`files-sheet`) | Opens the pull requests |
| Restore (each commit) | 📁 Chat files (`files-sheet`) | Files go back to that commit; makes a new commit |
| Merge, Not now, ✨ Let the assistant resolve them, ✓ Finish the merge, ↩ Undo the merge, file names | 📁 Chat files (`files-sheet`) | The steps of a merge of both sides |
| `git-linux-btn` | 📁 Chat files (`files-sheet`) | Shows the git log of the chat's Linux folder |
| `phone-link` | 📁 Chat files (`files-sheet`) | Picks a phone folder for this chat (later: Change folder) |
| `phone-more` ⋯ | 📁 Chat files (`files-sheet`) | Opens the menu of the phone folder |
| `phone-in` | 📁 Chat files (`files-sheet`) | Copies files from the phone folder into the chat, 300 at most |
| `phone-out` | 📁 Chat files (`files-sheet`) | Asks, then saves all chat files into the phone folder |
| `phone-unlink` | 📁 Chat files (`files-sheet`) | Unlinks the folder |
| `ws-all-chats` | 📁 Chat files (`files-sheet`) | Opens the file manager |
| `ws-search`, `ws-sort` | 📁 Chat files (`files-sheet`) | Find and sort files |
| a file row, a folder row | 📁 Chat files (`files-sheet`) | Opens the file in the viewer; opens or closes the folder |
| `ws-share-all` | 📁 Chat files (`files-sheet`) | Shares all as one zip |
| `ws-clear` Delete all | 📁 Chat files (`files-sheet`) | Asks (says how many other chats work there), then deletes all files |
| `preview-html` ▶ | File viewer (`preview-sheet`) | Runs an HTML, Markdown, SVG or Python file as a page |
| `preview-copy`, `preview-copyimg` | File viewer (`preview-sheet`) | Copies the whole text, or the picture |
| `preview-download`, `preview-saveas`, `preview-share` | File viewer (`preview-sheet`) | Saves to Download/Chronicle, to a place you pick, or shares |
| `preview-overview` 🎙 | File viewer (`preview-sheet`) | Makes an audio overview |
| `preview-tochat` | File viewer (`preview-sheet`) | Copies a Linux or phone file into this chat; asks before replacing |
| `preview-delete` | File viewer (`preview-sheet`) | Asks, then deletes the file |
| `preview-zoom-out`, `preview-zoom-in`, `preview-zoom-fit` | File viewer (`preview-sheet`) | Zoom of a page preview |
| Close | File manager (`wsm-sheet`) | Closes it |
| `wsm-loc-ws`, `wsm-loc-linux`, `wsm-loc-phone` | File manager (`wsm-sheet`) | Switches between the chats' files, Linux and the linked phone folder |
| `wsm-back`, path parts | File manager (`wsm-sheet`) | One level up; go to that folder |
| `wsm-goto` | File manager (`wsm-sheet`) | Go to a typed Linux path |
| `wsm-search`, `wsm-sort`, `wsm-view` | File manager (`wsm-sheet`) | Find, sort, list or grid |
| `wsm-select`, long press | File manager (`wsm-sheet`) | Pick several |
| `wsm-download` | File manager (`wsm-sheet`) | Saves to the phone; a Linux folder as .tar.gz, files with keys left out |
| `wsm-share` | File manager (`wsm-sheet`) | Shares one file, or a zip of several |
| `wsm-tochat` | File manager (`wsm-sheet`) | Copies from Linux or the phone into this chat; asks before replacing |
| `wsm-phone` | File manager (`wsm-sheet`) | Asks, then saves into the linked phone folder |
| `wsm-rename` | File manager (`wsm-sheet`) | Renames a thing under /root |
| `wsm-del` | File manager (`wsm-sheet`) | Asks, then deletes. In Linux only under /root, with size and count of git projects shown |
| `wsm-chat` | File manager (`wsm-sheet`) | Opens the chat these files belong to |
| Show more, Show the app's own files | File manager (`wsm-sheet`) | More rows; hidden files |
| Close (and a tap outside) | Review phone changes (`review-sheet`) | Same as Reject all |
| tick on each file, its diff | Review phone changes (`review-sheet`) | Which files to accept; tap a line to comment |
| `review-auto` | Review phone changes (`review-sheet`) | Meant: this chat goes to ⚡ Auto from now on (see F4) |
| `review-apply` | Review phone changes (`review-sheet`) | Saves the ticked files to the phone folder |
| `review-reject` | Review phone changes (`review-sheet`) | Saves nothing |
| Close | Pull requests (`pulls-sheet`) | Closes it |
| `pulls-again` | Pull requests (`pulls-sheet`) | Asks GitHub again |
| `pulls-new` | Pull requests (`pulls-sheet`) | Opens the form for a new one |
| a row | Pull requests (`pulls-sheet`) | Opens that pull request |
| Close | One pull request (`pull-sheet`) | Closes it |
| Refresh, Open on GitHub | One pull request (`pull-sheet`) | Reads it again; opens the browser |
| `pull-follow` Tell me when something happens | One pull request (`pull-sheet`) | The app looks once an hour, no model |
| ticks, `pull-ask` | One pull request (`pull-sheet`) | What you ticked goes as quotes into the message box; nothing is sent |
| Why, Open (a failed check) | One pull request (`pull-sheet`) | Shows what it printed; opens it |
| 💬 Reply…, 💬 Write a comment…, Post… | One pull request (`pull-sheet`) | Your words are posted on GitHub on the Post button only |
| ✓ Mark resolved / Open it again | One pull request (`pull-sheet`) | Changes the thread on GitHub |
| `pull-btn` 🔔 chip | One pull request (`pull-sheet`) | News of a followed pull request |
| Close | New pull request (`pullnew-sheet`) | Closes it |
| `pn-head`, `pn-base` | New pull request (`pullnew-sheet`) | From and into which branch; says how many commits and files |
| `pn-push` | New pull request (`pullnew-sheet`) | Asks for a name, sends this chat's files as a new branch |
| `pn-title`, `pn-text` | New pull request (`pullnew-sheet`) | Title and text |
| `pn-write` | New pull request (`pullnew-sheet`) | A model writes both; asks before replacing yours |
| `pn-draft` | New pull request (`pullnew-sheet`) | As a draft |
| `pn-go` | New pull request (`pullnew-sheet`) | Creates it on GitHub, then follows its checks |
| `ci-btn` chip, Close | GitHub Actions (`ci-sheet`) | Opens and closes the sheet |
| 🔧 Fix it | GitHub Actions (`ci-sheet`) | Sends the failed job and its log to the chat's model |
| 🔁 Re-run failed jobs | GitHub Actions (`ci-sheet`) | Starts them again on GitHub |
| Open on GitHub, Check again | GitHub Actions (`ci-sheet`) | Browser; looks again |
| Stop following / Remove | GitHub Actions (`ci-sheet`) | No more looks for this push |
| `pref-cifollow` | GitHub Actions (`ci-sheet`) | Settings switch: follow pushes |
| `helpers-btn` chip, Close | Helpers (`helpers-sheet`) | Opens and closes the sheet |
| Recent steps, Its answer | Helpers (`helpers-sheet`) | Folds with what the helper did and said |
| Cancel (a helper), Stop (a background task) | Helpers (`helpers-sheet`) | Stops that one |
| Close, (i) | Recipes (`recipes-sheet`) | Closes; explains |
| Run | Recipes (`recipes-sheet`) | Asks for parameters, runs the steps in this chat |
| Edit (a row), `rc-text`, `rc-save`, `rc-back` | Recipes (`recipes-sheet`) | The recipe as text; save; back |
| Schedule | Recipes (`recipes-sheet`) | Asks for a time, puts it in ⏰ |
| `rc-new` | Recipes (`recipes-sheet`) | A new recipe from a pattern |
| `rc-url`, `rc-import` | Recipes (`recipes-sheet`) | Gets one from a link and shows it first |
| `rc-delete` | Recipes (`recipes-sheet`) | Asks, then deletes |
| Close | Rules (`rules-sheet`) | Closes it |
| `rules-add` | Rules (`rules-sheet`) | A new hook, permission rule or text rule (the sheet serves all three) |
| choice per tool: Allow / Ask me / Never | Rules (`rules-sheet`) | The answer for that tool in every chat. Never also holds in Bypass |
| when, tool filter, command, on/off | Rules (`rules-sheet`) | A hook: exit 2 in “before” stops the tool, on stop sends the assistant back |
| 🗑 | Rules (`rules-sheet`) | Deletes the rule |
| Take back (an “always” of a command) | Rules (`rules-sheet`) | The command is asked about again |
| Close | What this chat may do (`grants-sheet`) | Closes it |
| Take back | What this chat may do (`grants-sheet`) | That one permission of this chat |
| `grants-clear` | What this chat may do (`grants-sheet`) | All of them |
| Close, (i), `sched-btn` chip | ⏰ Scheduled (`sched-sheet`) | Closes; explains; opens |
| + New in this chat | ⏰ Scheduled (`sched-sheet`) | Form: what, when, again every, only when something changed (page, command, file), quiet, model, Save |
| ▶ Run now | ⏰ Scheduled (`sched-sheet`) | Once now; its time stays |
| ✏ Edit, ⏸ Pause / ▶ Resume | ⏰ Scheduled (`sched-sheet`) | Changes, holds and starts it |
| 📳 Vibrates / 🔕 | ⏰ Scheduled (`sched-sheet`) | Whether its notification vibrates |
| Cancel | ⏰ Scheduled (`sched-sheet`) | Deletes the task at once, no question |
| Open chat, Unlock to see them | ⏰ Scheduled (`sched-sheet`) | Goes to the chat; a locked chat's tasks need the fingerprint |
| last runs | ⏰ Scheduled (`sched-sheet`) | When it ran and what came of it |
| `mode-btn` › ⚡ Auto, 🛡 Ask first, ⚡ Bypass, 📋 Plan | Chat | How much this chat may do without asking |
| `mode-btn` › Review / Auto / Read-only | Chat | The phone folder of this chat |
| `tools-btn` › `tools-switch` | Chat | Tools on or off in this chat, with the list |
| `tools-mods`, `tools-askills`, `tools-perms`, `tools-settings` | Chat | Short ways to those pages |
| question sheet: choices, own answer, Skip, hide | Chat | Answers a question; hide keeps it. In a permission question Skip means no |
| ↩ Undo n file changes | Chat | Files go back to before the reply, phone files too |
| changes card, tap a line, Send comments | Chat | Diffs of the reply; your comments go out as one message |
| finding card: 🔧 Fix, 🔧 Fix all, file name | Chat | Sends the request to the chat; opens the file |
| running command chip: see it, type, stop | Chat | A shell job of this chat |
| /plan | Message box | Plan mode on or off |
| /goal <text>, /goal off | Message box | Works until done, up to 200 steps |
| /best 2 <task> (or 3) | Message box | The task done 2 or 3 times in copies; Compare, Take this one |
| /review, /review commit, /review <branch>, /review <code> | Message box | A reading helper lists mistakes; with code after it, the old snippet |
| /btw <question> | Message box | Side chat, only looks, nothing added |
| /compact <keep> | Message box | Sums up older messages now |
| /<recipe> | Message box | Runs the recipe |
| /init, # rule | Message box | Writes AGENTS.md; adds a rule to it |
| !command | Message box | Runs in the chat's shell without the model |
| .chronicle/ or .claude/ commands, agents, styles | Message box | The project's own commands, helpers and styles |
| chronicle://run?token=…, `auto-add`, Copy link, Revoke | Settings › Connections › 🤖 Automation | Another app runs a prompt or recipe in a new chat with its own token; never in Bypass |
| `web_search` | Assistant tool | Searches the web |
| `screenshot_page` | Assistant tool | Picture of a public page, made by an online service |
| `fetch_url` | Assistant tool | Reads web pages as text |
| `run_python` | Assistant tool, changes something | Runs Python on the chat's files |
| `list_files` | Assistant tool | Lists the files |
| `read_file` | Assistant tool | Reads a text file |
| `write_file` | Assistant tool, changes something | Makes or replaces a file; refuses when someone else changed it since it was read |
| `edit_file` | Assistant tool, changes something | Replaces exact text in a file |
| `grep_files` | Assistant tool | Searches text in files |
| `apply_patch` | Assistant tool, changes something | Changes several files, all or none |
| `repo_map` | Assistant tool | Outline of the code |
| `find_symbol` | Assistant tool | Where a name is defined and used |
| `move_file` | Assistant tool, changes something | Moves or copies; replaces only with overwrite: true |
| `delete_file` | Assistant tool, changes something | Deletes a file or a folder; Undo brings it back |
| `glob_files` | Assistant tool | Finds files by name |
| `view_images` | Assistant tool | The model looks at pictures |
| `show_image` | Assistant tool | Shows pictures under the reply |
| `send_audio` | Assistant tool | Sends a sound file as a player |
| `make_image` | Assistant tool | Draws with the phone's model |
| `todo_write` | Assistant tool | The to-do list |
| `ask_user` | Assistant tool | Asks you, with choices |
| `doctor` | Assistant tool | Says what works on this phone |
| `reload_tools` | Assistant tool | Connects to the tool servers again |
| `deep_research` | Assistant tool | Several searches, reading, one report |
| `delegate` | Assistant tool | A helper agent: no tools, reading tools or all tools |
| `claude_code` | Assistant tool, changes something | Hands a job to Claude Code (audit 04) |
| `antigravity` | Assistant tool, changes something | Hands a job to Antigravity |
| `codex` | Assistant tool, changes something | Hands a job to Codex |
| `search_chats` | Assistant tool | Searches earlier chats, not locked ones |
| `read_chat` | Assistant tool | Reads an earlier chat, or what was summed up here |
| `run_script` | Assistant tool | A small program that calls the tools; each call passes the same questions |
| `propose_plan` | Assistant tool | Shows the plan and waits |
| `goal` | Assistant tool | Set, done, blocked or status of the goal |
| `schedule_task` | Assistant tool, changes something | Add, list, edit, pause, resume, run, cancel a task of this chat |
| `ralph_loop` | Assistant tool, changes something | Fresh helpers one after another over a progress file |
| `browser` | Assistant tool, changes something | Drives a web page (audit 09) |
| `shell` | Assistant tool, changes something | Runs a command in Linux |
| `shell_job` | Assistant tool | Looks at, waits for, types into or stops a running command |
| `preview_page` | Assistant tool | Looks at a page it wrote |
| `advisor` | Assistant tool | Asks the stronger model |
| `roleplay_presets` | Assistant tool | List, read, create, edit, delete presets; changes ask |
| `test_roleplay_reply` | Assistant tool | Tries one roleplay reply |
| `edit_persona` | Assistant tool, changes something | Changes parts of a persona; asks |
| `edit_lorebook` | Assistant tool, changes something | Changes entries of a lorebook; asks |
| `picture_settings` | Assistant tool | How a picture was drawn |
| `list_personas` | Assistant tool | Lists personas |
| `read_persona` | Assistant tool | Reads one persona |
| `save_character` | Assistant tool, changes something | Saves a character; asks |
| `save_lorebook` | Assistant tool, changes something | Saves a lorebook; asks |
| `read_stage` | Assistant tool | Reads the stages of roleplays |
| `save_stage` | Assistant tool, changes something | Saves a stage; asks |
| `save_persona` | Assistant tool, changes something | Saves a persona; asks |
| `shortcuts` | Assistant tool | List, read, save, delete snippets and recipes; changes ask |
| `manage_mcp` | Assistant tool | List, search, add, test, switch, trust, remove tool servers; changes ask |
| `app_settings` | Assistant tool | Finds settings, changes looks, chat, roleplay, memory, voice, notifications after a yes; opens the others |
| `manage_chats` | Assistant tool | List, rename, pin, archive, move chats after a yes |
| `memory` | Assistant tool | List, add, edit, forget memories |
| `saved_tools` | Assistant tool | List, read, switch, delete saved tools |
| `manage_mod` | Assistant tool, changes something | Switch on or off, remove, test a mod; asks |
| `read_lorebook` | Assistant tool | Reads lorebooks |
| `save_mod` | Assistant tool, changes something | Shows the install screen of a mod |
| `list_mods` | Assistant tool | Lists mods |
| `read_mod` | Assistant tool | Reads a mod's code or log |
| `phone_folder` | Assistant tool | Asks for a phone folder, or says which is linked |
| `phone_list` | Assistant tool | Lists the phone folder |
| `phone_read` | Assistant tool | Reads a text file there |
| `phone_import` | Assistant tool, changes something | Copies from there into the chat |
| `phone_write` | Assistant tool, changes something | Saves there: held for review, at once in Auto, refused in Read-only |
| `phone_delete` | Assistant tool, changes something | Deletes there, same three ways |
| `pc_list` | Assistant tool | Lists shared PC folders (audit 09) |
| `pc_search` | Assistant tool | Searches them |
| `pc_read` | Assistant tool | Reads a PC file |
| `pc_import` | Assistant tool, changes something | Copies from the PC |
| `pc_write` | Assistant tool, changes something | Saves to the PC |
| `pc_edit` | Assistant tool, changes something | Edits a PC file |
| `android_intent` | Assistant tool | Hands something to another app; you finish it there |
| `calendar` | Assistant tool | Reads and adds events |
| `contacts` | Assistant tool | Looks up people |
| `location` | Assistant tool | Where the phone is |
| `places` | Assistant tool | Finds places near |
| `phone_status` | Assistant tool | Battery, storage, network |
| `phone_control` | Assistant tool, changes something | Flashlight, volume, media, clipboard |
| `take_photo` | Assistant tool | Asks you for a photo |
| `usb_storage` | Assistant tool | Reads a USB drive, never writes |
| `notifications` | Assistant tool | Lists, dismisses, opens notifications of allowed apps |
| `messages` | Assistant tool | Reads texts and calls |
| `use_skill` | Assistant tool | Loads a skill |
| `save_skill` | Assistant tool, changes something | Saves a skill; asks |
| `edit_skill` | Assistant tool, changes something | Changes a skill; asks |
| `save_tool` | Assistant tool, changes something | Saves a Python tool; asks |
| `load_tools` | Assistant tool, only with its switch or setup | Brings the full form of tools that were sent as names |
| `start_chat` | Assistant tool, only with its switch or setup | Starts a new chat with a task; asks unless Allow or Bypass |
| `api_request`, `saved_keys` | Assistant tool, only with its switch or setup | A request with a saved key, to that key's address only; lists key names |
| `local_network` | Assistant tool, only with its switch or setup | Asks to reach your home network |
| `mcp_resource`, `mcp_*` | Assistant tool, only with its switch or setup | Documents and tools of your tool servers |
| `mod_*`, `tool_*` | Assistant tool, only with its switch or setup | Tools of mods; Python tools saved before |
| `pc_shell`, `pc_job`, `pc_screen` | Assistant tool, only with its switch or setup | PC commands and screen (audit 09) |
| `ask_model`, `list_models` | Assistant tool, only with its switch or setup | For Claude Code and the other agents: helper models |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Plan / Ask first / side chat: “only looks” | `git config --global/--local <name> <value>` | BROKE, fixed (F1) | `tools650.test.js` “git config with a value writes”; the planted program really ran, tried here with real git in a temp folder |
| 2 | same | 19 writing forms that look like looks: `>`, `<( )`, `sed w`, `sort -o`, `date -s`, `uniq a b`, `rg --pre`, `find -delete`, `git -c`, `--textconv` … | held | `tools650.test.js` |
| 3 | same | `git cat-file --filters`, `git --git-dir=<made up> status`, `printenv`, bash-only braces | odd: called a look; harmless as the shell is dash and the environment has no keys (keys by read only) | tried here |
| 4 | Plan mode | write tools, delegate with full tools, run_script, helper modes with odd names | held | read `src/planmode.js`, `src/subagent.js`; `plan.spec.js:6` |
| 5 | Plan question | Skip instead of an answer | BROKE, fixed (F16) | `tools650.test.js` “Skip on a plan” |
| 6 | Ask first | write, patch and denial in one turn | held | `permmode.spec.js:5` |
| 7 | Bypass | what still asks, Never still refuses | held | `bypass.spec.js` |
| 8 | Shell guard | about 45 plain dangerous wordings: quotes, `r\m`, groups, if/for/case, env, nohup, nice, sudo -u, doas, busybox, eval, ssh host, cd first, find -exec, push -f/+main, reset --hard, clean -fdx, dd, reading saved sign-ins | held | tried here |
| 9 | Shell guard | deleting phone files in a loop, by `ls \| xargs rm`, `find … \| while read`, `sh -c` inside -exec, `unlink` | BROKE, fixed (F8) | `tools650.test.js` |
| 10 | Shell guard | overwriting phone files with sed -i, curl -o, wget -O, tar -C, unzip -d, truncate | BROKE, fixed (F8) | `tools650.test.js` |
| 11 | Shell guard | heredoc or pipe into sh / bash | BROKE, fixed (F8) | `tools650.test.js` |
| 12 | Shell guard | setsid, flock, time -p, timeout --signal, su -c, sudo --user, `rm --recurs`, a variable for -rf | BROKE, fixed (F8) | `tools650.test.js` |
| 13 | Shell guard | git checkout -f, switch -f, restore --staged --worktree, branch -d -f, push --del | BROKE, fixed (F8) | `tools650.test.js` |
| 14 | Shell guard | base64 to sh, Python or Perl one-liners, `gh repo delete`, a link to the sign-in folder | odd: pass unasked; the decisions call the guard a net for mistakes, not a wall | tried here |
| 15 | Permissions | move_file with overwrite: true | odd: it can replace a file but has no row in 🔐 Permissions (nor ralph_loop, run_script) | read `src/permissions.js:5` |
| 16 | “Always” of a command, chat grants | read for other commands, copied to a fork, taken back | held | read `src/permissions.js`, `src/app/engine.js:7040` |
| 17 | Data to a new place | shell heredocs, uploads, Bypass, nobody there | held | `egress629.spec.js`, read `src/egress.js` |
| 18 | Hooks | tool filter `*` | BROKE, fixed (F13) | `tools650.test.js` |
| 19 | Hooks | exit 2 before a tool, output after, stop | held | `hooks.spec.js:39` |
| 20 | Hooks | a before-hook that crashes or runs into its time limit | odd: the tool runs, with a note. No decision found | read `src/hooks.js` |
| 21 | Tool arguments | numbers as text, lists as text, wrong names, missing fields | held | unit tests of toolargs and argcheck, read |
| 22 | Deferred tools | unknown names, a search word, nothing | held | read `src/deferred.js` |
| 23 | App settings / chats tools | a setting outside the six pages, unknown ids, itself archived, a locked chat, wrong value | held: refused before anything is changed; always asks | read `src/appctl.js` |
| 24 | App settings tool | a long new text | fixed (650); was odd: the question shows 160 characters, up to 20,000 are saved | read `src/appctl.js` (cut) |
| 25 | Review sheet | ⚡ Auto-accept while another chat is on screen | BROKE, fixed (F4) | `tools650.spec.js`:48 |
| 26 | Review sheet | two chats finish with phone changes at once | BROKE, fixed (F3) | `tools650.spec.js`:60 |
| 27 | Review sheet | pick per file, reject all, Auto mode and Undo | held | `review.spec.js:30`, `:45`, `:55` |
| 28 | Stop | Stop after a phone file was staged | BROKE, fixed (F9) | `tools650.spec.js` “Stop: phone changes…” |
| 29 | Undo | another chat writes in the same workspace during the reply | BROKE, fixed (F7) | `tools650.spec.js`:85 |
| 30 | Undo | the phone folder is gone at Undo time | BROKE, fixed (F10) | `tools650.spec.js` “Undo that could not put…” |
| 31 | Two writers | 20,000 random three-way merges: a new line of either side lost? | held: none lost | tried here; 4,000 in `tools650.test.js` |
| 32 | Helpers in copies | same line changed by two, delete against change, cancel, project script that pushes | held (the last is said in Settings) | helpercopies618 unit test, `delegate.spec.js:5`, read `src/helpercopies.js` |
| 33 | Shared and named workspaces | switch, delete the first chat, rename, delete | held | `sharedws.spec.js:15`, `:57` |
| 34 | 📥 Bring files in | a file of the same name is in the chat | BROKE, fixed (F12) | `tools650.spec.js` “Bring files in asks…” |
| 35 | 📤 Save files to it, file manager copies | same name | held: asks | read `src/app/extras.js`, `src/app/wsmanager.js`; `wsmanager.spec.js` |
| 36 | File manager | a locked chat's files, files of a deleted chat, named workspace | held | read `src/app/wsmanager.js` |
| 37 | 🌿 Git | open it in a second chat | BROKE, fixed (F2) | `tools650.spec.js` “another chat’s history”, “another chat’s repository address” |
| 38 | 🌿 Git | Restore with work that was not committed | BROKE, fixed (F5) | `tools650.test.js` “nothing is lost” |
| 39 | 🌿 Git | Clone from a server that is not GitHub and asks for a sign-in | BROKE, fixed (F6) | `tools650.spec.js` “GitHub sign-in is sent to GitHub only” |
| 40 | 🌿 Git | odd file names, commit with no change, restore, merge of both sides, undo of a merge | held | git and gitmerge611 unit tests, `git.spec.js:5` |
| 41 | Pull requests | other people's Markdown, links, hidden text; another chat opened meanwhile; double tap on Create; late answers | held | read `src/app/pulls-ui.js`; pulls618 unit test, `dev618.spec.js` |
| 42 | Pull requests | a follow in a chat without messages | held: refused with a reason | read `src/app/pulls-ui.js` |
| 43 | Actions watcher | quiet push, re-run, temporary chat, sign-in lost, removed while looking | held | `ciwatch.spec.js:22`, `:44`, `dev611.spec.js` |
| 44 | /review, line comments | a file that is not there, files with keys, code after /review | held | `dev611.spec.js` |
| 45 | schedule_task | every_minutes: 0 | BROKE, fixed (F11) | `tools650.test.js` |
| 46 | schedule_task | daily task over the clock change | BROKE, fixed (F14) | `tools650.test.js` |
| 47 | schedule_task | `at` = 25:99, 30 February | BROKE, fixed (F15) | `tools650.test.js` |
| 48 | schedule_task | `at` = a date without a time; in_minutes: 1e14 | odd: read as midnight UTC (01:00 in Berlin); “Invalid Date” | tried here |
| 49 | schedule_task | “8pm”, “tomorrow”, a past time | held: refused | tried here |
| 50 | ⏰ in a temporary chat | open the sheet | BROKE, fixed (F17) | `tools650.spec.js`:75 |
| 51 | Schedules | two due at once, one is a deleted recipe | held | `stress-schedrecipe.spec.js:9` |
| 52 | Schedules | edit, pause, resume, run now keeps its time; fork and export do not copy tasks | held | `dev611.spec.js:31`; read `src/app/engine.js:7040` |
| 53 | Quiet check | `NOTHING_NEW` in code marks, quotes, underscores | BROKE, fixed (F18) | `tools650.test.js` |
| 54 | Watches | bad address, two kinds at once, long command, a writing command | held, except F1 for the last | read `src/watches.js`, watches611 unit test |
| 55 | Triggers | app not allowed, radius, both kinds, flood of events, paused | held | triggers unit test, read `src/triggers.js` |
| 56 | Automation link | wrong token, no prompt, default Bypass | held | read `src/app/automation.js` |
| 57 | Recipes | run, schedule, stop between steps | held | `recipes.spec.js:26` |
| 58 | Settings switches | is each of the switches read somewhere outside Settings | held: all are | searched here |
| 59 | run_python | asked for the first time in a chat without network, then again with it | BROKE, fixed (F20) | `tools714.spec.js`, `pystart714.test.js` |
| 60 | run_python | Stop, or the chat deleted, while Python is still loading and the network hangs; then Python in another chat | BROKE, fixed (F20) | `tools714.spec.js`, `pystart714.test.js` |
| 61 | Review phone changes | app closed while the sheet waits, and in the middle of the reply | BROKE, fixed (F21) | `tools714.spec.js` |
| 62 | Review phone changes | rejected, then the app opened again: not asked twice | held | `tools714.spec.js` |
| 63 | Review phone changes | Apply, and the phone does not take the file | BROKE, fixed (F25) | `tools714.spec.js` |
| 64 | ▶ Resume, ↩ Undo | Auto mode, a phone file written over, an error, Resume, Undo | BROKE, fixed (F22) | `tools714.spec.js` |
| 65 | ↩ Undo | app closed in the middle of a reply that wrote files; the same after Resume | BROKE, fixed (F23) | `tools714.spec.js` |
| 66 | `!` command | writes to the phone folder in Review mode | BROKE, fixed (F24) | `tools714.spec.js` |
| 67 | Tool groups switched off (699) | load_tools, a tool called by name, a script, save_persona and edit_persona on a persona with more groups | held | read `src/deferred.js`, `src/creatortools.js`, `src/app/core.js`; `toolsoff699.spec.js` |
| 68 | Order of calls (669) | helpers that write between reads, a helper whose rights changed before its turn | held | read `src/app/engine.js` |
| 69 | Chat shells (710) | a chat deleted, more than 8 shells, keys changed after a shell was let go | held | read `src/shell.js`; `shellgone710.spec.js` |
| 70 | grep_files with its time limit | long lines, several files that hang, Stop | held | read `src/greplimit.js` |
| 71 | Comparing files (`src/diff.js`) | 20,000 random pairs of texts by line and by word, and 20 long ones by line: both versions come out of the diff again | held | script, not kept |
| 72 | Closed in a step (666) | write_file ended, the app closed within 1.5 s | held: it is said to be not known until its file is saved | tried in the browser, no test kept |
| 73 | Steps box (703), old messages taken off the page (688) | a card opened, scrolled, folded into a box, the chat drawn again | held | read `src/app/render.js`; `lazysteps.spec.js` |
| 74 | Why a page did not load (697) | empty tab, the page from before, a download, an address with # | held | read `src/browsercontrol.js` |
| 75 | Review phone changes | a file of your own made, changed or deleted on the phone while the review waited | BROKE, fixed (F26) | `tools714.spec.js`, `review714.test.js` |
| 76 | ▶ Continue after the app was closed | with changes that wait for a review; also by itself, with the review open | BROKE, fixed (F27) | `tools714.spec.js` |
| 77 | Review phone changes | 10 files of 200 KB, one after the other | BROKE, fixed (F21): 11 MB written, now 2 MB | `tools714.spec.js` |
| 78 | Review phone changes | the chat gone (Replace, or the app closed in between), the folder unlinked | BROKE, fixed (F21): the files stayed in the database | `tools714.spec.js`, `replace-keeps-git.test.js` |
| 79 | ↩ Undo | 9 steps with a file of 1.5 MB in the undo point | BROKE, fixed (F23): saved 10 times, now 3 at most | `tools714.spec.js` |
| 80 | Review phone changes | the phone did not take one of two; the chat opened again | BROKE, fixed (F25) | `tools714.spec.js` |

## Findings
### F1. In 📋 Plan and 🛡 Ask first the assistant can write git settings, and through them run any command, without a question
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: chat in 📋 Plan (or 🛡 Ask first). The model calls shell `git config --global core.fsmonitor '<any command>'`, then `git status`.
Expected: the first is refused in Plan and asked about in Ask first. Actual: both count as “only looks” and run; git then runs the command. The same check is used by /btw, by command watches and for commands of Codex.
Cause: `src/shellguard.js:800` accepts `config` when every option is in a list that also holds `--local`, `--global` and `--show-origin`, which do not make it a look.
Fix: ask for one of --get, --get-all, --get-regexp, -l, --list; treat --local/--global/--show-origin as extra only.
Test: `tools650.test.js` “git config with a value writes (and can name a program git then runs)”. That the program runs was seen with real git in a temp folder, not in the app's Linux.

### F2. Files › Git shows and uses the previous chat's repository
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: chat A: 📁 › 🌿 Git, open it, history on, type an address (or Push once). Close. Open chat B, 📁.
Expected: B's own history (none) and an empty address. Actual: the part is still open and shows A's commits, A's tick and A's address. ⇡ Push in B sends B's files to A's repository and saves that address in B; the Restore buttons there change A's files (read, not tried). Pull requests and Check Actions read the same field.
Cause: `src/app/git-ui.js:88` sets `hooks.renderGit`, but nothing calls it; `render()` runs only when the fold is opened (`:450`), and `:57` fills the address only when the field is empty. `openFiles()` in `src/app/extras.js` does not draw it again. The “What this chat changed” box stays too (read).
Fix: when the files sheet opens for another chat, empty address, status and the changes box, and call `hooks.renderGit` if the fold is open; also after each reply.
Tests: `tools650.spec.js` “another chat’s history is not left in the Git section”, “another chat’s repository address is not left in the field…”.

### F3. When two chats have phone changes to review, the first chat's changes are thrown away without a word
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: two chats with phone folders in Review mode end a reply at about the same time (two scheduled tasks). Accept what is shown.
Expected: one review after the other. Actual: the second replaces the first; the first chat's files are never saved and its reply says nothing.
Cause: `src/app/review-ui.js:137` `current?.resolve(null)`; `src/app/engine.js:4360`ff returns on null.
Fix: a queue of reviews, as the question sheet has; or say under the reply “not saved” with a button to review again.
Test: `tools650.spec.js` “two chats with phone changes to review at once…”.

### F4. “Auto-accept from now on in this chat” switches the wrong chat to Auto
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: chat A on screen. Chat B (a scheduled task in the background) ends with phone changes; its review opens over A. Tick ⚡ Auto-accept, Apply.
Expected: B goes to Auto. Actual: A does, so A later writes and deletes in its phone folder without review; B still asks.
Cause: `src/app/review-ui.js:204` uses `state.current`, not the reviewed chat.
Fix: set it on `cur.conv` and save that chat; name the chat in the sheet's title.
Test: `tools650.spec.js` “Auto-accept from now on in this chat…”.

### F5. Git › Restore loses everything that was not committed, though it says nothing is lost
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: history on, two commits. Change a file and add one without a commit (automatic commits off, files attached, a Python or shell change of your own). Tap Restore on the first commit.
Expected: “It is recorded as a new commit, so nothing is lost.” Actual: the changed text is overwritten and the new file deleted; neither is in any commit.
Cause: `restore()` in `src/git.js` writes the old files and commits after; Pull and Merge commit first. It also deletes files whose name git refuses, which are in no commit (read).
Fix: `await this.commitAll('Changes before restoring')` first; keep `UNSAFE_PATH` files, as `undoMerge` does.
Test: `tools650.test.js` “nothing is lost…”.

### F6. The GitHub sign-in is sent to any server whose address is typed in Files › Git
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: signed in to GitHub. Files › Git, address `https://git.example/mara/tool.git`, Clone. The server answers 401.
Expected: no GitHub token leaves for another host. Actual: it gets the token in the next request. Pull and Push do the same (same code, not tried).
Cause: `liveToken()` in `src/app/git-ui.js` is passed for every address; `onAuth` in `src/git.js` answers any host.
Fix: give the token only when the host is github.com; for others say that a sign-in is needed there. If the older pasted token is meant for other hosts too, keep only that one.
Test: `tools650.spec.js` “the GitHub sign-in is sent to GitHub only…”.

### F7. ↩ Undo under a reply also takes back what another chat changed meanwhile
**Fixed (decision 650).**

Severity: high. Confirmed.
Steps: chats A and B work in the same workspace. A writes slow.txt in a long reply; B writes beta.txt during it. Undo under A's reply.
Expected: slow.txt goes, beta.txt stays. Actual: both are gone, and the question said 2 files. Files you attach or change yourself during a reply should go the same way (suspected).
Cause: `recordCheckpoint` (`src/sandbox.js:359`) compares the whole workspace before and after, not what the reply's tools wrote.
Fix: leave out paths another run or you wrote in that time (writes already carry who made them, `by`), or name them in the question.
Test: `tools650.spec.js` “Undo takes back what the reply changed, not a file another chat wrote…”.

### F8. Everyday wordings of dangerous commands run without the promised question
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: guard on, ⚡ Auto. For example `for f in /phone/DCIM/*.jpg; do rm "$f"; done`, `ls /phone/DCIM | xargs rm`, `sed -i … /phone/notes.txt`, `curl -o /phone/notes.txt …`, `unzip -o a.zip -d /phone`, a heredoc to `sh`, `setsid rm -rf /root/x`, `git checkout -f`, `git switch -f main`, `git restore --staged --worktree .`
Expected: a question; FEATURES says heredocs are read and that deleting and overwriting phone files waits. Actual: `shellDanger` returns null. Phone files have no undo.
Cause: `src/shellguard.js`: a variable or stdin as target is not followed; only `>` counts as overwriting; the lists of starters and of long options are short.
Fix: when a command line names /phone (or cd went there) and holds rm / xargs rm / a loop with rm, ask; treat -o/-O/-C/-d/-i targets under /phone as writes; read a heredoc or echo piped to a shell as `src/egress.js` does. Hidden wordings (base64, Python) are outside what the decisions promise.
Tests: `tools650.test.js`, the five under “the guard asks before the commands it promises to ask about”.

### F9. Stop drops phone changes that were already waiting for review, and nothing says so
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: Review mode; the model has done phone_write; tap Stop before the reply ends.
Expected: the review, or a line that they were not saved. Actual: neither; the tool card still says “The user will review and accept or reject it when your turn ends”.
Cause: `src/app/engine.js:4360` `&& !run.stopped`.
Fix: show the review after Stop too, or add a note with a Review button.
Test: `tools650.spec.js` “Stop: phone changes…”.

### F10. Undo says “back as before” when a phone file could not be put back, and cannot be tried again
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: Auto mode, a reply changed a phone file; the folder is not available; Undo.
Expected: a message that it failed, and Undo still there. Actual: “Undone: 1 file back as before”; the file is as the reply left it and the button is gone.
Cause: `undoFileChanges` (`src/app/engine.js:2963`): the failure toast is replaced at once by the good one, and `ck.undone = true` is set in every case. Rewind already handles it (decision 603). It also uses `state.current` after waiting, which can be another chat by then (read).
Fix: as in rewind: keep the checkpoint when phone files are left, and one message that says so.
Test: `tools650.spec.js` “Undo that could not put a phone file back says so…”.

### F11. A one-time reminder with every_minutes: 0 repeats every 5 minutes for ever
**Fixed (decision 650).**

Severity: high. Confirmed (the tool; no real model was used).
Steps: the model calls schedule_task with `in_minutes: 30, every_minutes: 0`. Models often fill an unused number with 0.
Expected: once, as `edit` treats 0. Actual: repeats every 5 minutes, each run a paid request, until you see it.
Cause: `src/autonomy.js:476` `Math.max(5, Number(…) || 0)`.
Fix: 0 or less means once.
Test: `tools650.test.js` “every_minutes: 0 is once…”.

### F12. 📥 Bring files in replaces files of the chat without asking
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: the chat has notes.txt; the phone folder has an older notes.txt; ⋯ › Bring files in.
Expected: a question, as in the file manager and in Save files to it. Actual: replaced at once; no undo.
Cause: `$('#phone-in').onclick` in `src/app/extras.js` calls `wsPut` for each file.
Fix: use `copyIntoChat` of `src/app/wsmanager.js` (Replace / only the new ones / Cancel).
Test: `tools650.spec.js` “Bring files in asks…”.

### F13. A hook whose tool filter is `*` never runs, and nothing says so
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: 🪝 Hooks, before a tool, filter `*` (Claude Code's way to say every tool), a command that blocks.
Expected: it runs for every tool, or the card says the filter is wrong. Actual: `*` is no valid pattern; the hook is skipped in silence, so a guard you rely on is off.
Cause: `src/hooks.js:32`–35, the catch returns false.
Fix: read `*` as every tool, and mark a filter that cannot be read, as the text rules do.
Test: `tools650.test.js` “a filter of * means every tool…”.

### F14. A daily task moves by an hour when the clocks change, and stays there
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: daily 08:00 in Berlin, over 28 March 2027.
Expected 08:00, actual 09:00 from then on (07:00 after October).
Cause: `takeDue` (`src/autonomy.js:554`) and resume (`:339`) add `every * 60000`.
Fix: for whole days step by calendar days in local time.
Test: `tools650.test.js` “a daily 08:00 task stays at 08:00…”.

### F15. A time that does not exist is taken as another one
**Fixed (decision 650).**

Severity: low. Confirmed.
`at: "25:99"` becomes 02:39 the next day, `2027-02-30 08:00` becomes 2 March. Cause: `firstRun`, `src/autonomy.js:305`–312. Fix: check hours, minutes and the day, and refuse.
Test: `tools650.test.js` “a time that does not exist…”.

### F16. “Skip” on a plan counts as Approve
**Fixed (decision 650).**

Severity: medium. Confirmed for the answer; whether it is meant is for the owner.
Steps: plan mode, the plan is shown, tap Skip. Expected: nothing is approved; in every other permission question Skip means no. Actual: “The user approved the plan”, and the changes begin.
Cause: `src/planmode.js:77` `/^\(no preference/`. No decision found (512 is about approve and reject only).
Fix: treat it as “not now”, or hide Skip on plans.
Test: `tools650.test.js` “Skip on a plan is not an approval…”.

### F17. ⏰ in a temporary chat says nothing is scheduled while its task runs on
**Fixed (decision 650).**

Severity: medium. Confirmed.
Steps: temporary chat, the assistant schedules something; the chip shows ⏰ 1; tap it.
Expected: the task with Cancel and Pause. Actual: “Nothing is scheduled”; it runs (read, `runSchedules` takes temporary chats) and you can stop it only by asking or by leaving the chat.
Cause: `openScheduled`, `src/app/plan-ui.js:228`, lists `state.convs` only. Fix: add the chat on screen, as `ci-ui.js` does.
Test: `tools650.spec.js` “⏰ in a temporary chat…”.

### F18. A quiet check that writes NOTHING_NEW in code marks or quotes still speaks up
**Fixed (decision 650).**

Severity: low. Confirmed for the reading of the answer.
Cause: `isNothingNew`, `src/autonomy.js:273`, knows only stars. Fix: strip quotes, backticks and underscores too.
Test: `tools650.test.js` “a quiet check that says NOTHING_NEW in code marks…”.

### F19. A quiet task that could not run says “it runs at the next time” also when it was set for once
**Fixed (decision 650).**

Severity: low. Suspected, from reading `runQuietTask` in `src/app/engine.js`; a one-time task is gone then. No test.

### F20. Python that could not start stays broken; a load that hangs blocks Python in every chat
**Fixed (decision 714).**

Severity: high. Confirmed.
Steps: the first run_python of a chat without network; then with it. Or Stop while “Loading Python…” hangs, then Python in another chat.
Expected: it starts. Actual: “Failed to fetch” every time in that chat until the app is started again; in the second case every chat waits for the load.
Cause: `PySandbox.ensure`, `src/sandbox.js`, kept the worker whose start had failed, and nothing ended the wait for a load.
Fix: a start that failed, was stopped or lost its chat is given up; the next run starts Python anew.
Test: `pystart714.test.js`, `tools714.spec.js` “Python asked for without network…”, “Stop while Python is still loading…”.

### F21. Phone changes that wait for your review are gone when the app is closed
**Fixed (decision 714).**

Severity: high. Confirmed.
Steps: Review mode, phone_write, close the app while the review sheet is open (or in the middle of the reply); open it.
Expected: you are asked. Actual: the card says “Saved to phone ✓” and “the user will review”, nothing is on the phone, nothing is asked.
Cause: the staged files were in memory only.
Fix: kept in the database, a record for each file (`phoneReviews`, `src/store.js`), until you decide; offered when the chat is opened. Not for temporary chats; when the folder was unlinked or changed they are removed. They go with their chat, also in Restore › Replace; at the start those of chats that are gone are swept.
Test: `tools714.spec.js`, five tests; `replace-keeps-git.test.js`; `review714.test.js`.

### F22. ↩ Undo after Resume leaves out what the first part saved to the phone
**Fixed (decision 714).**

Severity: medium. Confirmed.
Steps: Auto mode, a phone file is written over, the reply ends with an error, Resume. Expected: Undo puts the file back. Actual: no Undo, the old file is gone.
Cause: `foldCheckpoint` dropped the first undo point with its phone part.
Test: `tools714.spec.js` “↩ Undo after Resume also takes back…”.

### F23. No ↩ Undo for what a reply did before the app was closed
**Fixed (decision 714).**

Severity: high. Confirmed.
Steps: the assistant writes over a file and works on; Android closes the app. Expected: Undo, also after Resume (decision 199). Actual: none; the old version is nowhere.
Cause: the undo point was made when the reply ended.
Fix: noted after each step that changed files, and when the reply ends. They are saved all together, so the wait grows with their size (`undoWait`, `src/sandbox.js`): after each step under 200 KB, else 10 seconds apart, and a minute apart above 4 MB. When Android closes the app, the undo point can be that old: above 4 MB up to 60 seconds, and what the reply did after it is not in Undo.
Test: `tools714.spec.js`, three tests; `review714.test.js`.

### F24. A `!` command that writes to the phone folder in Review mode: “staged for review”, and no review
**Fixed (decision 714).**

Severity: medium. Confirmed.
Cause: `runBang` gave the shell a list nobody looked at. Fix: the same sheet as for the assistant's changes.
Test: `tools714.spec.js` “! a command of your own…”.

### F25. A change you accepted but the phone did not take: the assistant is told you accepted nothing
**Fixed (decision 714).**

Severity: low. Confirmed.
Fix: it is told which. That file (only that one) stays, and is offered again when the chat is opened.
Test: `tools714.spec.js` “a change you accepted that the phone did not take…”, “a file the phone did not take is offered again…”.

### F26. A review that waited writes over a file you made meanwhile, says NEW, and Undo deletes it
**Fixed (decision 714).**

Severity: high. Confirmed.
Steps: Review mode, phone_write a.txt, close the app at the sheet, put your own a.txt in the folder, open, Apply, Undo. Expected: your file is back. Actual: gone.
Cause: the review took the kind “new” from when the change was staged, and never looked.
Fix: it looks at the phone when it is shown and again at Apply (`againstPhone`, `src/phonetools.js`); a line says when the file was made, changed (by its hash; over 5 MB by its size) or deleted there since. When the phone does not say, nothing is written and it is offered again.
Test: `tools714.spec.js`, two tests; `review714.test.js`.

### F27. ▶ Continue opens the kept review over the running reply; Undo of what you accept is lost
**Fixed (decision 714).**

Severity: high. Confirmed.
Cause: opening the chat asked at once, and the reply that went on noted its undo point without what you accepted.
Fix: the review waits until the reply ends. One accepted while the reply goes on (▶ by itself, with the review open) is in that reply's Undo, and does not remove a newer change of the same file.
Test: `tools714.spec.js`, two tests.

## Not covered
- Real models, real GitHub, a real phone, real Linux: all with stand-ins. F1 was seen with git on this machine, not in the app's Linux.
- Whether Android wakes the app for a task (native, read only); two devices with the same chat.
- /best, ralph_loop and /goal limits over many steps: read and covered by older tests, no new attempts.
- Pull request pages with hundreds of comments; a merge with very large files.
- Restore buttons of F2 changing the other chat's files, files you attach during a reply in F7, Pull and Push in F6: from reading only.
- Mods' tool checks and MCP trust: touched only where they meet the permission gate.
- The routine sheet (persona's day) is not part of this area.
- Decision 714: real Pyodide and a real phone folder (stand-ins); ↩ Undo of a Claude Code reply the app was closed in; the history of Git and pull requests (their files did not change since 650).
