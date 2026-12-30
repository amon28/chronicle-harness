# 07. Roleplay
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day), and again on 28 December: what changed since, other languages, odd cards, forks, and changes made while a helper works (rows 44 to 72, findings G1 to G11, decision 718). What stands under Findings was fixed in decision 650, G1 to G11 in 718; “odd” rows are as they were, unless they say fixed.

Files: src/app/engine.js, src/app/personas-ui.js, src/app/rppresets-ui.js, src/rppresets.js, src/rpsamplers.js, src/lore.js, src/livinglore.js, src/lorehelp.js, src/tracker.js, src/quest.js, src/rp.js, src/rpmarks.js, src/rpturn.js, src/rpmoods.js, src/group.js, src/regexscripts.js, src/app/rules-ui.js, src/stages.js, src/app/stages-ui.js, src/app/rppics-ui.js, src/rppics.js, src/app/translate-ui.js, src/translate.js, src/proactive.js, src/app/prompttest-ui.js, src/app/storymap-ui.js, src/app/whopanel.js, index.html, src/ambient.js, src/app/ambient-ui.js, src/wordedge.js, src/saferegex.js, src/storyparts.js, src/storypeople.js, src/storymap.js, src/cards.js, src/charx.js, src/cardpics.js, src/versions.js, src/reimport.js, src/chatindex.js (recall by name)

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `pref-rp-persona` | Settings › Roleplay | your default "me" persona ({{user}}, {{persona}}) |
| `open-me` | Settings › Roleplay | opens personas, memory and lore |
| `pref-story`, `pref-story-every`, `pref-story-model`, ⓘ | Settings › Roleplay | story memory on; every N messages; which model writes it (and scene sheet, living lore, goal) |
| `pref-rp-recall`, ⓘ | Settings › Roleplay | older messages that fit the scene are sent again |
| `pref-rp-lore`, ⓘ | Settings › Roleplay | lorebooks used in roleplays |
| `pref-living-lore`, `pref-living-every`, ⓘ | Settings › Roleplay | living lorebook for new roleplays; every N replies |
| `settings-lorebooks`, `open-lorebooks` | Settings, character list | open `lore-sheet` |
| `pref-rp-about-you`, ⓘ | Settings › Roleplay | "about you" memories in roleplays |
| `pref-tracker`, `pref-tracker-fields`, ⓘ | Settings › Roleplay | scene sheet for new roleplays; its fields |
| `pref-rp-choices` | Settings › Roleplay | 2–4 choice buttons under a reply |
| `pref-auto-turns` | Settings › Roleplay | replies of a group's ⏵ Auto |
| `pref-rp-noemoji`, `pref-rp-fixmarks`, `pref-rp-trim` | Settings › Roleplay | clean-up of finished replies |
| `pref-rp-pics`, ⓘ | Settings › Roleplay | pictures inside replies: Draw button / by themselves / off |
| `pref-rp-pic-every`, ⓘ; `chat-pic-every`, ⓘ | Settings › Roleplay; This chat | how often pictures come: when it fits / every reply / about every 3, 5, 10 / only when I ask; one chat can have its own (754) |
| `pref-rp-portraits`, ⓘ | Settings › Roleplay | mood portrait as avatar / big / off |
| `pref-web-pics` | Settings › Roleplay | web pictures shown / tap to load |
| `pref-rp-colors`, `pref-rp-action`, `pref-rp-quote`, `rp-colors-reset` | Settings › Roleplay | colours of *actions* and "dialogue"; reset |
| `pref-tools-rp`, `pref-ctx-rp`, ⓘ | Settings › Roleplay | tools on in new roleplays; context limit |
| `pref-cc-rp-repeat`, ⓘ | Settings › Roleplay | how often an agent roleplay gets world info etc. again |
| `rp-preset-sel`, `rp-preset-default` | Settings › Roleplay presets | preset on the page; default for roleplays |
| `rp-preset-new`, `rp-preset-dup`, `rp-preset-rename`, `rp-preset-del` | presets | new (copy, empty, 4 starters), duplicate, rename, delete (asks) |
| `rp-preset-export`, `rp-preset-import`, `rp-preset-file` | presets | JSON out; own or SillyTavern preset in |
| `rp-preset-model`, `rp-preset-effort` | presets | the preset's model and reasoning effort |
| `pref-rp-main`, `rp-main-default`, `pref-phi`, ⓘ | presets | main prompt; fill default; post-history instructions |
| `rp-samplers` (summary, `rps-*` boxes) | presets | temperature, max tokens, penalties, stops, DRY/XTC/Adaptive-P |
| `pref-rp-note`, `pref-rp-note-depth`, `pref-rp-note-role` | presets | preset's note, depth, role |
| `pref-rp-prefill`, `pref-rp-imp`, `pref-rp-names`, `pref-rp-name-links` | presets | prefill, impersonate prompt, "Name:" prefixes, tap names (who's who) |
| `open-regex`, `rules-add`, per rule: On, name, 🗑, find, replace, Character/My messages, stage, character, test box | presets › `rules-sheet` | regex scripts, stages save / display / prompt |
| `preset-btn` | composer chip | pick this chat's preset, or Edit presets |
| `lb-new`, `lb-import`, `lb-file`, list row, ⓘ, close | `lore-sheet` | new book; import World Info / chub / card; open one (locked chat's asks) |
| `lb-name`, `lb-scan`, `lb-budget`, `lb-recursive`, `lb-meaning`, `lb-nearness`, `lb-near-check` | book editor | name, scan depth, budget, recursion, find by meaning, strictness, try it |
| entry (made in JS): keys, content, On, Always, 🗑, Filter + logic, Position, depth, role, Order, Chance, sticky, cooldown, delay, One of + weight, Case-sensitive, Whole words, Title, Picture words + 🎨 | book editor | one lorebook entry |
| `lb-add-entry`, `lb-save`, `lb-back`, `lb-export`, `lb-delete` | book editor | add, save (drops entries with no keys and no text), back (asks if changed), export, delete (asks) |
| `loresug-add`, `loresug-redo`, close | `loresug-sheet` | add ticked suggestions; suggest again |
| `stage-new`, list rows (None, own, ready-made), ✏, close | `stage-sheet` | pick or make a stage for this chat |
| `stage-e-name`, `stage-e-wish`, `stage-e-write`, `stage-e-html` (summary), `stage-e-load`, `stage-e-file`, `stage-e-save`, `stage-e-back`, `stage-e-del` | stage editor | write with AI or paste/open HTML; save, back, delete |
| `sa-go`, `sa-no`, code summary, close | `stage-ask-sheet` | a card's stage: add it or leave it out |
| `stage-fold`, `stage-open` | panel above chat | fold; open the sheet |
| `chat-persona-search`, `chat-persona-all`, `chat-make-group`, `chat-manage`, close | `chat-sheet` | pick a character; group; persona manager |
| `chat-map` | `chat-sheet` | story map (`smap-sheet`: forks and versions, tap opens; close) |
| `chat-me`, `chat-me-manage` | `chat-sheet` | who you are in this chat |
| `chat-ctx`, `chat-style`, `chat-ambient`, `chat-routine`, `chat-proactive`, `chat-memory`, ⓘ | `chat-sheet` | context limit, reply style, background sound, character's day, write first after quiet, memory on/incognito |
| `tr-box`, `tr-on`, `tr-mine`, `tr-theirs`, `tr-model`, ⓘ | `chat-sheet` | translation both ways |
| `story-box`, `story-auto`, `story-text`, `story-update`, `story-rebuild` | `chat-sheet` | story memory: on, edit, update, rebuild |
| `living-box`, `living-on`, `living-update` | `chat-sheet` | living lorebook of this chat |
| `goal-box`, `goal-text`, `goal-steps-text` (summary), step ticks, `goal-plan` | `chat-sheet` | story goal and steps |
| `tracker-box`, `tracker-on`, `tracker-text`, `tracker-update`, ⓘ | `chat-sheet` | scene sheet |
| `chat-mem-box`, `chat-mem-open` | `chat-sheet` | this chat's memories |
| `an-text`, `an-depth`, `an-role`, ⓘ | `chat-sheet` | author's note |
| `chat-preset`, `chat-samplers` (summary) | `chat-sheet` | preset and samplers of this chat |
| `chat-lore` (made in JS: search, checkboxes) | `chat-sheet` | lorebooks of this chat; the character's are fixed on |
| `lore-suggest` | `chat-sheet` | suggest entries for the character's book |
| `chat-card-box`, `cc-first_mes`, `cc-description`, `cc-personality`, `cc-scenario`, `cc-mes_example`, `cc-system_prompt`, `cc-post_history_instructions`, `cc-depth_prompt`, `cc-depth`, `cc-save`, `cc-reset`, ⓘ | `chat-sheet` | card fields for this chat only |
| `chat-prompt-box`, `chat-prompt-sum`, `chat-prompt`, `chat-prompt-save`, `chat-prompt-reset` | `chat-sheet` | system prompt for this chat |
| `ge-search`, `ge-all`, member rows, `ge-scene`, `ge-main`, `ge-mode`, `ge-name`, `ge-scenario`, `ge-memory`, ⓘ | `group-sheet` | group: members (tap order = reply order), scenario card, main character, who replies, name, instructions, memory |
| `ge-save`, `ge-chat`, `ge-remove`, close | `group-sheet` | save (needs 2), chat settings, back to one persona. No mute or "speak as" control exists |
| `pt-msg`, `pt-ctx`, `pt-add`, `pt-run`, ⓘ, close | `pt-sheet` | one message against several models/prompts |
| `mm-retry`, `mm-retry-guided`, `mm-retry-model`, `mm-delete`, `mm-delete-after`, version arrows | message menu | versions; memory, lore, story memory follow them |
| ▶▶ carry on, `/impersonate`, ⏵ Auto, @mention, choice chips | composer / chat | next speaker or continue; write my line; group talks by itself; call a member; tap an answer |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | scene sheet | retry after the sheet was updated | BROKE, fixed (F1) | tried here `roleplay650.spec.js` F1 |
| 2 | scene sheet | delete / swipe / edit and resend | BROKE, fixed (F1, same code) | read `src/app/engine.js:6516` |
| 3 | scene sheet | edit it while an update runs | BROKE, fixed (F3) | tried here F3a |
| 4 | scene sheet | helper answers with a refusal line that has a colon | BROKE, fixed (F7) | tried here `roleplay650.test.js` F7 |
| 5 | scene sheet | retry / edit while the helper reads; chat deleted | held | read `engine.js:5761` |
| 6 | story memory | Rebuild while the provider returns 500 | BROKE, fixed (F2) | tried here F2 |
| 7 | story memory | edit while an update runs | BROKE, fixed (F3) | tried here F3b |
| 8 | story memory | delete or retry the turn that updated it | held | test `story.spec.js:32`, `:44` |
| 9 | story memory | "Update now"/Rebuild while the automatic update runs | odd: returns with no message | read `engine.js:5927` |
| 10 | living lore | retry, swipe, fork, late answer after retry | held | test `livinglore.spec.js:45,108,122,146` |
| 11 | living lore | "Update now" while one already runs | fixed (709); was odd: says "Nothing to read yet" | read `engine.js:5824`, `personas-ui.js:468` |
| 12 | living lore | switched off while it runs | fixed (709); was odd: the result is still written | read `engine.js:5854` |
| 13 | living lore | temporary chat left while it runs | held (deleted check) | read `engine.js:5854`, `chatlist.js:1570` |
| 14 | lorebook | retry with an entry that has a cooldown | BROKE, fixed (F4) | tried here F4 |
| 15 | lorebook | `/x{1,3}/` key typed in the editor | BROKE, fixed (F6); `/x+/` works | tried here F6 |
| 16 | lorebook | `/(a+)+$/` key against 27 letters | BROKE, fixed (F9), 30 s | tried here F9 |
| 17 | lorebook | regex characters in plain keys, empty key, broken regex, recursion loop (4 passes), budget per book | held | test `lore.test.js:13,29,39`; read `src/lore.js:36` |
| 18 | lorebook | + New then Back untouched | BROKE, fixed (F10) | tried here F10 |
| 19 | lorebook | export and import back | held | test `loreexport.spec.js:7` |
| 20 | lorebook | delete a book that a chat and a character use | held (ids filtered) | read `personas-ui.js:2535`, `engine.js:228` |
| 21 | lore suggestions | suggest, pick, add | held | test `lorehelp.spec.js:6` |
| 22 | presets | delete the preset a chat picked, with a default set | BROKE, fixed (F5) | tried here F5 |
| 23 | presets | preset file with a number as a prompt | BROKE, fixed (F8) | tried here F8 |
| 24 | presets | SillyTavern import: switched-off jailbreak prompt | fixed (709); was odd: imported anyway (`prompt_order` not read) | read `src/rppresets.js:101` |
| 25 | presets | own model, effort, field left to Standard | held | test `roleplay.spec.js:148`, `rppresetfollow.spec.js:7`, `stress-grouppreset.spec.js:17,45` |
| 26 | story goal | goal cleared or changed while "Break into steps" runs | fixed (709); was odd: cleared → a JavaScript error in a toast; changed → old steps on the new goal | read `personas-ui.js:513-515` |
| 27 | story goal | a step ticked because of a reply you then retry | odd: stays ticked | read `engine.js:5797` |
| 28 | pictures in replies | swipe while a picture is being drawn | fixed (709); was odd: saved on the version now shown, the first one loses it | read `rppics-ui.js:97` |
| 29 | mood portraits | text changed while the mood is compared | held | read `rppics-ui.js:834` |
| 30 | stages | retry/delete, state and "tell" follow the reply; no network | held | test `roleplayideas.spec.js:102,156` |
| 31 | stages | card stage asks first | held | test `roleplay613.spec.js:76` |
| 32 | translation | switch chat while your message is translated; failure | held (not sent, said) | read `engine.js:5408-5420` |
| 33 | translation | the model drops the mark of a link you typed | fixed (709); was odd: the link is left out (only code and pictures are re-added) | read `src/translate.js:36` |
| 34 | group | a member deleted; all members deleted with "Everyone, in turn" | fixed (650); was odd: all gone = your message gets no reply and no notice | read `core.js:217`, `engine.js:6362` |
| 35 | group | two members with one name | odd: "natural" mode can only pick the first; @name calls both | read `src/group.js:96,9` |
| 36 | group | Stop during a run; Auto ends on typing, Stop, error | held | read `engine.js:1668,6286`; test `roleplayideas.spec.js:76` |
| 37 | impersonate | Stop, switch chat meanwhile | held (line kept as that chat's draft) | read `engine.js:6709-6762` |
| 38 | temporary chat | tracker/story saving a chat that must not be written | held (store refuses) | read `store.js:159` |
| 39 | locked chat | its living book in the lists | held (shown as locked, asks) | read `personas-ui.js:2265` |
| 40 | regex scripts | broken pattern | held | test `regexscripts.test.js:18`. Catastrophic pattern: same risk as F9, not run |
| 41 | proactive, story map, prompt test, ambient, rp colours, backgrounds | existing tests read, not extended | held | test `proactive.spec.js:5`, `storymap.spec.js:3`, `prompttest.spec.js:3`, `roleplay613.spec.js:152`, `rpcolors647.spec.js:13`, `rpbg.spec.js:10` |
| 42 | voices per character, picture generation | | not tried (needs a phone; voices: area 11) | |
| 43 | agent roleplay | | not tried (area 04 has Claude Code; only shared paths read) | |
| 44 | lorebook | keys in Japanese, Chinese, Korean, Hindi; a Latin name next to them | BROKE, fixed (G1) | tried here `roleplay718.test.js` |
| 45 | lorebook | scan depth 1; a hidden message; `{{user}}` as a key | BROKE, fixed (G2) | tried here `roleplay718.spec.js` |
| 46 | lorebook | an entry longer than its book's token budget | odd: never sent, and nothing says so (as in SillyTavern) | read `src/lore.js` |
| 47 | who's who, picture words, recall by name | names in the same languages | BROKE, fixed (G1) | tried here |
| 48 | living lore, suggestions | two names that differ in one vowel sign; a name of one emoji | BROKE, fixed (G3) | tried here |
| 49 | living lore | an entry changed or deleted by you while the helper reads | BROKE, fixed (G4) | tried here |
| 50 | living lore | messages deleted, then the story goes on | BROKE, fixed (G4) | tried here |
| 51 | scene sheet | two replies close together (a group); retry of a reply that began while the sheet was written | BROKE, fixed (G5) | tried here |
| 52 | scene sheet | a sheet written with “：” | BROKE, fixed (G5) | tried here |
| 53 | fork | from an earlier message, with sheet, lorebook, memories and story of later ones | BROKE, fixed (G6) | tried here |
| 54 | fork | of the whole chat; swipe in the fork | held | test `fork.spec.js`, `stress-fork.spec.js`, `livinglore.spec.js` (ran) |
| 55 | group | a member taken out, or the group ended, while another one answers | BROKE, fixed (G7) | tried here |
| 56 | cards | a lorebook with an empty entry, a number as a key, a list as text; a V3 lorebook file | BROKE, fixed (G8) | tried here |
| 57 | cards | export into a PNG that has an iTXt card | BROKE, fixed (G8) | tried here |
| 58 | cards | compressed text chunks (zTXt, compressed iTXt) | odd: “no card found” | read `src/cards.js` |
| 59 | cards | V1, V2, V3, CharX, damaged files | held | test `cards.test.js`, `cardround604.test.js`, `charx.test.js` (ran) |
| 60 | macros | `$` in a name or a prompt; `{{description}}` with `{{char}}` in it; the short line in the lists; a group's others | BROKE, fixed (G9, G10) | tried here |
| 61 | macros | `{{char}}` in a regex script's replacement or written by the model | odd: stays as it is | read |
| 62 | regex keys | patterns that take very long; the same as a key for picture words | BROKE, fixed (G11) | tried here |
| 63 | story in parts, batches of learning, holds after a reply | retry, edit, delete meanwhile | held | read; test `storyinparts.spec.js`, `story619.spec.js` (ran) |
| 64 | group | the scenario card for the other members | odd: cut at 2,500 characters without a word | read `src/app/engine.js` |
| 65 | group | @name with a Korean particle, or a name two members share | odd: not called; both called | read `src/group.js` |
| 66 | cards | a damaged file | odd: the message is JavaScript's own | read |
| 67 | lore suggestions | two runs at once | not tried | |
| 68 | scene sheet, story memory | the length limits | not looked at: decision 715 | |
| 69 | keys and names | emoji, fancy letters, Chinese and Hindi right against letters and digits | held after a repair in the same round (a search never ended) | tried here (1,500 made-up texts) |
| 70 | group | ended, or the only one chosen taken out, while the app chooses who speaks | held after a repair in the same round (nobody answered) | tried here |
| 71 | scene sheet | Retry while it is being written | held after a repair in the same round (asked for twice more) | tried here |
| 72 | fork | a memory added and dropped again after its end; an ordinary chat | held after a repair in the same round | tried here |
| 73 | pictures by count (754) | a model that always writes one: retry, delete, edit, Continue, two in one reply, a reply cut by closing the app, a group, Claude Code | held after a repair in the same round (a lone "!" flashed while it was written) | tried here |
| 74 | pictures by count (754), reviewed | a photo promised and sent later, each member of a group, ⏵ Auto with a model that always writes "asked:", Continue after a swipe, the setting changed in the middle, import and Restore | held after repairs in the same round | tried here |

## Findings
### F1. A retried, swiped or deleted reply stays in the scene sheet.
**Fixed (decision 650).**

Severity: medium
Steps: scene sheet on; send twice; retry the second reply. Expected: the sheet goes back with the reply, as memories, lore and story memory do. Actual: the new reply is asked for with the sheet written from the thrown-away one; after a delete the deleted facts keep being sent.
Cause: `src/app/engine.js:6516` (`undoMemoryLog`) has nothing for `conv.tracker` or `conv.vars`; `tracker` is not kept per version (`src/versions.js:5`).
Fix: keep a `trackerLog {before, after}` on the reply, as `storyLog` does.
Repro: `roleplay650.spec.js` F1. Confirmed (retry); delete/swipe by reading.

### F2. "Rebuild from whole chat" that fails throws the story memory away.
**Fixed (decision 650).**

Severity: high (hand-written text lost)
Steps: edit the story memory; tap Rebuild while offline or the provider errors. Expected: the old memory stays. Actual: the box is empty; the next save of the chat stores that.
Cause: `src/app/personas-ui.js:574-580` sets `conv.story = undefined` before `updateStory`; also lost when an update is already running or the transcript is empty.
Fix: give `updateStory` a "from zero" option and replace only on success.
Repro: `roleplay650.spec.js` F2. Confirmed.

### F3. What you type in the story memory or scene sheet while it updates is overwritten.
**Fixed (decision 650).**

Severity: medium (your edit is lost; the update starts by itself 1.5 s after a reply)
Steps: send; while the helper works, edit the box. Expected: your text stays. Actual: the helper's answer, made from the old text, replaces it. Emptying the box also gets undone.
Cause: `src/app/engine.js:5764` (tracker) and `:5976` (story) do not check that the old text is still the one they read.
Fix: remember the text at the start; drop or rerun if it changed.
Repro: `roleplay650.spec.js` F3a, F3b. Confirmed.

### F4. Retrying a reply leaves out a lorebook entry that has a cooldown.
**Fixed (decision 650).**

Severity: medium
Steps: entry with cooldown 5; send its keyword; retry. Expected: the retry gets the same entry. Actual: it is missing from the prompt. After deletes the cooldown also lasts too long.
Cause: `src/app/engine.js:4331` commits `conv.loreTimers`; nothing rewinds them when the reply is replaced; `src/lore.js:147` then sees the entry as cooling.
Fix: keep the timers as they were on the reply and restore them on retry/delete, or ignore timers set at a turn >= the current one.
Repro: `roleplay650.spec.js` F4. Confirmed.

### F5. A chat whose preset was deleted uses Standard, not the default preset.
**Fixed (decision 650).**

Severity: medium
Steps: default preset A; a chat picks B; delete B. Expected: A (the question says "Chats that use it go back to the default", decision 261). Actual: Standard: another model, prompts and samplers, while the chat's picker shows "Default (A)".
Cause: `src/rppresets.js:18` `activePreset` returns null for a missing id.
Fix: fall back to `s.rpPresetId` when `conv.rpPreset` names no preset (`''` stays Standard).
Repro: `roleplay650.test.js` F5. Confirmed.

### F6. A regex lorebook key with a comma is cut in two in the editor.
**Fixed (decision 650).**

Severity: medium (the entry never fires)
Steps: type `/to{1,3}wer/i` as the key; save; write "tower". Expected: it fires. Actual: two dead keys `/to{1` and `3}wer/i`. Editing an imported entry's keys does the same.
Cause: `src/app/personas-ui.js:2355` splits on every comma; the secondary keys (`:2390`) too.
Fix: do not split inside `/…/`.
Repro: `roleplay650.spec.js` F6. Confirmed.

### F7. A helper's refusal with a colon replaces the scene sheet.
**Fixed (decision 650).**

Severity: low
Actual: "I cannot do this: …" becomes the sheet and is sent with every message.
Cause: `src/tracker.js:31` takes any "x: y" lines when no known field was found.
Fix: with no known field, keep the old sheet (or require two lines).
Repro: `roleplay650.test.js` F7. Confirmed (pure function).

### F8. A damaged preset file imports fine and then breaks replies.
**Fixed (decision 650).**

Severity: low (needs a hand-changed file)
Actual: `rpPhi: 5` is kept; building the prompt throws `text.includes is not a function`.
Cause: `src/rppresets.js` `makePreset`/`importPreset` copy fields without checking their type.
Fix: run imported fields through `cleanField`.
Repro: `roleplay650.test.js` F8. Confirmed (pure functions; not sent through the app).

### F9. One bad regex key freezes the app.
**Fixed (decision 650).**

Severity: medium (app stuck; needs such a key, which can come inside an imported card or lorebook)
Actual: `/(a+)+$/` on 27 letters took 30 s on the main thread; each more letter doubles it. SillyTavern files are untrusted input.
Cause: `src/lore.js:40` runs any key regex on the page's thread; `src/regexscripts.js` likewise.
Fix: refuse nested quantifiers on import/save, or cap the scanned length for regex keys, or run them in a worker with a time limit.
Repro: `roleplay650.test.js` F9. Confirmed.

### F10. "+ New lorebook" then Back leaves an empty "New lorebook".
**Fixed (decision 650).**

Severity: low
Cause: `src/app/personas-ui.js:2542` puts the book in the list before anything is saved; Back does not take it out.
Fix: remove it on Back when still untouched.
Repro: `roleplay650.spec.js` F10. Confirmed.

### Found again, 28 December (all fixed in decision 718, each with a test that failed first: `tests/unit/roleplay718.test.js`, `tests/e2e/roleplay718.spec.js`)
- **G1. Lorebook keys in Japanese and Chinese, and Korean ones with a particle, never started an entry** (high for those who write in them): a key had to stand between spaces. A Hindi key started inside a longer word. The same for who's who, picture words and recall by name. One rule now, `src/wordedge.js`.
- **G2. With scan depth 1 no key was ever found, and every other depth looked at one message less** (medium): the empty reply being written counted. Messages hidden from the AI started entries, and `{{user}}` or `{{char}}` as a key did nothing.
- **G3. Two people whose names differ in a vowel sign were one entry of the living lorebook** (medium), so one's facts were written over the other's.
- **G4. A lorebook entry you changed or deleted while the living lorebook was being updated was written over or came back** (medium). It stays yours. After messages were deleted, the next ones were not read (medium).
- **G5. The scene sheet missed a reply that ended while it was being written** (medium; in a group nearly every round), and a retry of the next reply took the earlier one's facts away. Hidden messages were sent to the helper. A sheet with “：” counted as empty.
- **G6. A fork from an earlier message knew what came later** (medium): scene sheet, living lorebook and the chat's memories. They go back to what they were at that message; the original keeps all.
- **G7. A member taken out of a group still answered in the round that was going on** (low); so did the others after “Back to one persona”.
- **G8. One odd entry cost a card its whole lorebook** (medium). A lorebook file of format V3 was refused. A card exported into a PNG that had one as iTXt kept the old one beside it.
- **G9. `$$`, `$&` or `$'` in a name or in your main prompt changed the prompt** (low).
- **G10. `{{char}}` was sent or shown as it is** (low): inside `{{description}}`, `{{persona}}` and the like, and in the line under a character's name. In a group, another member's “{{char}} is a miller” was said of the one who answers.
- **G11. More patterns that take very long are caught now, also where a key is matched to picture words** (low): they can no longer freeze the app.

## Added since
- Decision 753 (29 December): outfits for pictures, `tests/unit/outfits753.test.js`, `tests/e2e/outfits753.spec.js`. Not covered: a real chat model writing the braces, a real image model, clothes words in languages other than English beyond a few.

## Not covered
- Real models, real image drawing, voices per character, expression portraits on a phone.
- Roleplay on Claude Code / Codex / Antigravity (area 04).
- Temporary and locked roleplays, groups and proactive messages were mostly read, not run in the browser.
- Choice chips, reply clean-up switches, rp colours, who's who/cast editor, story map, prompt test: not attacked beyond existing tests.
- Small screen with largest text and light theme for these sheets.
