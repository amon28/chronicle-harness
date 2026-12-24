# 06. Personas, memory, skills
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed.

Files: src/app/personas-ui.js, src/app/charview.js, src/app/extras.js (memory sheet), src/app/learn-ui.js, src/app/skills-ui.js, src/app/settings.js (saved tools, prompts page), src/app/engine.js (learning), src/memory.js, src/skills.js, src/personas.js, src/prompts.js, src/cards.js, src/remember.js, src/chatexport.js

## What each thing does
### Persona manager (`personas-sheet`) and held menu
| Control | Where | What it does |
|---|---|---|
| Close | personas-sheet | Closes it |
| `persona-new` | personas-sheet | Editor for a new assistant or character, by the tab |
| `persona-import` / `card-file` | personas-sheet | Picks PNG, JSON or .charx cards; each becomes a character (art, lorebook, pictures, day plan; asks about a stage) |
| `open-lorebooks` | personas-sheet | Lorebooks (area 07) |
| tabs 💬 Assistants / 🎭 Roleplay (`data-ptab`) | personas-sheet | Which side is listed, with counts |
| `chub-url`, `chub-go` | roleplay tab | Downloads and imports the card at a chub.ai / botbooru link |
| `chub-browse`, `botbooru-browse`, `chararc-browse` | roleplay tab, phone only | In-app site browser; each download is imported |
| `persona-search` | personas-sheet | Filters by name and description |
| `persona-restore` | personas-sheet | Adds back deleted built-in assistants |
| row tap | list | Opens the editor |
| info (i) | personas-sheet | Explains {{char}}, {{user}} |
| `hm-edit`, `hm-copy`, `hm-share`, `hm-delete` | long press menu | Edit; duplicate (with picture); export; delete (asks) |
| `hm-default`, `hm-memory`, `hm-pin` | long press menu | Default for new chats / roleplays; its memories; home-screen shortcut |

### Persona editor (`persona-editor`)
| Control | What it does |
|---|---|
| Close | Leaves; asks if something is unsaved |
| `pe-avatar`, `pe-photo`, `pe-photo-input` | Pick a picture (cropped square for the avatar, full art kept) |
| `pe-photo-remove` | Back to emoji |
| `pe-emoji`, colour swatches (`pe-colors`) | Emoji and background |
| `pe-name`, `pe-desc` | Name, short description |
| `pe-rp` | Roleplay character (locked on in card mode) |
| `pe-gen-input`, `pe-gen-model`, `pe-generate` | A model writes the system prompt into `pe-prompt`; same button stops |
| `pe-prompt` | System prompt |
| `pe-to-card` | Switch to card fields |
| `pe-scenario-card` + info | The card is a world, the model narrates |
| `ai-edit`, `ai-field`, `ai-inst`, chips, `ai-run`, `ai-undo` | A model rewrites one card field; Undo puts the old text back |
| `pc-desc`, `pc-personality`, `pc-scenario`, `pc-examples` | Card fields |
| Advanced: `pc-note`, `pc-note-depth`, `pc-note-role`, `pc-system`, `pc-phi` | Character's note, its depth and role, prompt overrides |
| `pe-greeting` | First message (alternates are counted, not edited here) |
| `pe-lorebook`, `pe-lore-edit` | Its lorebook; open Lorebooks |
| `pe-stage` | Stage new chats start with |
| `pe-routine-box` | Their day (day plan; a model can draft it) |
| `pe-ctx`, `pe-model`, `pe-temp` | Context limit, own model, temperature |
| `pe-memory` | Learn and use memory with this persona |
| `pe-tools-box`, `pe-tools-on`, presets All/Coding/Research/Roleplay/None, group and tool switches, kits | Which tools its chats get |
| `pe-samplers` | Sampler settings |
| `pe-voice-box`, `pe-voice-engine`, `pe-voice`, `pe-voice-test`, info | Voice for read aloud |
| `pe-look-box` | Look in pictures: words, LoRAs, cast, expression portraits, test picture |
| `pe-default` | Use for new chats |
| `pe-save` | Saves; the replaced prompt goes to history (20 kept) |
| `pe-reset` | Built-in only: original name, prompt, avatar into the editor |
| `pe-export` | PNG / CHARX / JSON card |
| `pe-to-chat` | Character → a new chat persona written by a model |
| `pe-pin` | Home-screen shortcut (phone only) |
| `pe-history` | Earlier versions sheet |
| `pe-delete` | Deletes persona, pictures and memories (asks) |

### History, character page, your personas
| Control | Where | What it does |
|---|---|---|
| Close, info (i) | history-sheet | Closes; explains |
| Compare with now; Restore into the editor | history rows | Line diff; copies the old text into the editor |
| Close; Show more; chub.ai link; folded Definitions / Greetings / Lorebook | char-sheet | Read the card |
| 💬 Chat with `cv-chat`; ✏️ Edit; ⤴ Export; ⤵ Import chat `cv-import-chat`; 👥 Group chat | char-sheet | As named |
| ⟳ Update from site; ⟳ Re-import anyway; ↩ Undo the last update | char-sheet, downloaded cards | Checks the source on opening; applies only on tap |
| Close, info (i), row tap | me-sheet | Your personas; open one |
| `me-new` | me-sheet | New persona of yours |
| `me-label` | me-sheet | ID name: only in your lists |
| `me-name`, `me-desc` | me-sheet | {{user}} and its description |
| `me-lorebook`, `me-look-box` | me-sheet | Lorebook always on; look in pictures |
| `me-default`, `me-save`, `me-back`, `me-delete` | me-sheet | Default; save; back (asks if unsaved); delete (no asking: F7) |

### Memory, /learn, settings
| Control | Where | What it does |
|---|---|---|
| Close, info (i) | memory-sheet | |
| `mem-use`, `mem-learn` | memory-sheet | Same prefs as `pref-memory`, `pref-learn` |
| `mem-smart` | memory-sheet | Downloads an on-device model; facts picked by meaning |
| `mem-limit` | memory-sheet | Facts per message (All, 8, 12, 20, 40) |
| `mem-filter`, `mem-new`, `mem-new-scope`, `mem-add` (and Enter) | memory-sheet | Show one persona's; add a memory (F1) |
| row: 📌, ✎ (text and scope, Save), ×, Still true | memory-sheet | Pin; edit; delete at once; refresh an old fact |
| `mem-shorten` | memory-sheet | A model rewrites long ones (no review, no undo) |
| `mem-tidy`, `tidy-list` ticks, `tidy-apply`, `mem-tidy-undo` | memory-sheet, tidy-sheet | Proposed merges and removals; one undo |
| `mem-clear` | memory-sheet | Deletes those shown (asks) |
| `chat-mem-box`: 📌 ✎ × Add, `chat-mem-open` | This chat | The same for this chat's persona |
| `# text`, `/learn` | composer | Remember a line; a model proposes rule / memory / skill edit |
| Close, message, Approve, Skip | learn-sheet | Nothing is kept until Approve |
| 🧠 note under a reply: Undo, Manage | chat | Forget what that reply taught; open memory |
| `pref-memory` | settings memory | Use memories (read: `core.js` memoryOn) |
| `pref-learn` | settings memory | Learn from chats (read: engine.js after replies, episodes) |
| `pref-learn-every` | settings memory | After every reply / 3 / 6 (read: learnBatch) |
| `pref-episodes`, `pref-episode-every` | settings memory | Personas note what happened (read: episodesOn, needs learn) |
| `pref-learn-model` | settings memory | Model for learning (read: learnModels, /learn) |
| `pref-cross-recall` + infos | settings memory | Old messages of yours recalled; needs smart memory (read: engine.js:529, 3237) |
| `settings-memory` | settings memory | Opens the memory sheet |
| `prompts-search`, group tabs, textarea, Reset to default, info | settings prompts | Edit the app's prompts, saved as typed; empty = default is used |

### Skills and saved tools
| Control | Where | What it does |
|---|---|---|
| Close, info (i) | askills-sheet | |
| `askill-make` | askills-sheet | New chat with the Skill Creator |
| `askill-new`, `askill-name`, `askill-desc`, `askill-ins`, `askill-create` | askills-sheet | Create by hand (a taken name is refused) |
| `askill-import`, `askill-file` | askills-sheet | SKILL.md or zip (same name replaces: F5); a plugin zip goes to Packs |
| `askill-plugin` | askills-sheet | Opens Packs |
| row switch, description, instructions, Save, ⤴ Export, Put away / Use again, Delete | each skill | As named |
| Use the app's new text | edited built-in skill | Replaces your copy (asks) |
| 📄 file, ＋ New file, name, text, Save file, Delete file, Close | skill files | Read and edit extra files |
| pack group switch, Remove <pack> | pack skills | All on/off; uninstall (asks) |
| Close, row switch, Delete | skills-sheet (saved Python tools) | On/off; delete (asks) |
| tools `use_skill`, `save_skill`, `edit_skill` | model | Load, create/replace, change or delete skills |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | ID name | Text sent to the model, {{user}}, lists | held | test `personas.spec.js:341` (ran) |
| 2 | ID name | Picture words, story names, html/md/txt export, chat-to-persona writer, Claude Code line, mods' rp.get | held (all use `name`) | read `rppics-ui.js:39`, `whopanel.js:34`, `chatlist.js:1171`, `personas-ui.js:1425`, `acp-ui.js:1520` |
| 3 | ID name | Chronicle .json of a chat sent to someone | odd: carries ID name and your description; on purpose (decision 646) | read `chatexport.js:93` |
| 4 | ID name | /impersonate and "Writing as …" | held (show the agent's name) | read `composer.js:83` |
| 5 | Import of a chat | Two of you with same name and description, other ID name | odd: joined into the first | read `chatexport.js:249` |
| 6 | Your persona | Delete | BROKE, fixed (F7) | tried here |
| 7 | Your persona | Delete the last one; empty name | held | read `personas-ui.js:639,645` |
| 8 | AI rewrite | Another character opened before the answer | BROKE, fixed (F2) | tried here |
| 9 | ✨ Generate | Another persona opened before the answer | BROKE, fixed (F3) | tried here |
| 10 | History | Restore a version from before card fields | BROKE, fixed (F8) | tried here |
| 11 | History | Restore: note depth and role | odd: stay as now | read `personas-ui.js:1590` |
| 12 | Card import | name of only spaces | BROKE, fixed (F9) | tried here |
| 13 | Card import | {}, arrays, null, no name | held (clear error) | tried here (vitest, removed) |
| 14 | Card import | description as a list or number | odd: error "trim is not a function"; lorebook may stay behind | read `cards.js:193`, `personas-ui.js` importCardFile |
| 15 | Card import | same card twice | odd: two characters | read |
| 16 | Card export/import | round trip | held | unit `cardround604`, `cards`, `charx` (ran); test `reimport.spec.js:55` (read) |
| 17 | Editor | double tap Save / Create / Add | held | read (sheet closes, input cleared, buttons disabled) |
| 18 | Editor | model or lorebook or stage gone | held (kept or "None") | read `personas-ui.js:1302-1336` |
| 19 | Duplicate then delete original | cast pictures of the copy | held | read `rppics-ui.js:225` |
| 20 | Built-ins | restore, update of unchanged ones | held | unit `builtinpersonas641` (ran) |
| 21 | Memory add | for a roleplay character in the sheet | BROKE, fixed (F1) | tried here |
| 22 | Memory edit | move a roleplay memory to an assistant, or a shared one to a character | odd: then never sent (same cause as F1) | read `memory.js` visibleMemories, `extras.js` edit |
| 23 | Tidy up | a character with two roleplays | BROKE, fixed (F4) | tried here |
| 24 | Tidy / shorten / clear | apply, untick, undo, locked chat's notes | held | test `memory.spec.js:113,183` (ran) |
| 25 | Learning | retry, edit, swipe, Undo note, group, persona off, batching | held | test `memory.spec.js`, `memorybatch.spec.js` (memory.spec ran) |
| 26 | Learning | chat deleted or reply gone meanwhile | held | read `engine.js:6470-6475` |
| 27 | 200 limit | manual and pinned kept over learned | held; with 200 of your own the oldest goes silently | read `memory.js` trimMemories (decision 475) |
| 28 | `# text` | roleplay, memory off, temporary chat | odd: saves a shared memory there too; on purpose (decision under "Kept as it was") | read `engine.js:5220-5236` |
| 29 | /learn | temporary chat, memory off, nothing to learn | held | read `learn-ui.js:45-55` |
| 30 | Skill import | same name as yours | BROKE, fixed (F5) | tried here |
| 31 | Skills screen | switch another skill while typing | BROKE, fixed (F6) | tried here |
| 32 | Skills screen | close the sheet with unsaved edits | not tried; no guard on that sheet, so likely lost | read `skills-ui.js` |
| 33 | Skill export | quoted word at the end of the description | BROKE, fixed (F10) | tried here |
| 34 | Skills | create, files, bad zip, edited built-in | held | test `skills.spec.js` (ran) |
| 35 | Built-in skill | Delete | odd: no way to get it back (assistants have Restore) | read `skills.js` addBuiltinSkills |
| 36 | Prompts | edit, reset, search, tabs | held | test `prompts.spec.js` (ran) |
| 37 | Site browsers, home-screen pin, voices, photo picker, smart memory download | | not tried: needs a real phone or real sites | |

## Findings
Severity order: F5, F7 high; F1, F2, F3, F4, F6, F8 medium; F9, F10 low. All confirmed by a failing test (`tests/e2e/personas650.spec.js`, `tests/unit/personas650.test.js`).

### F1. A memory you add for a roleplay character is never sent to it.
**Fixed (decision 650).**

Severity: medium
Steps: Memory › "Who should know this" = a character › Add › chat with the character. Expected: the fact is sent. Actual: never sent; the sheet even says the character "sees ~N tokens per message". Cause: `extras.js` `mem-add` makes no `conv`, and `memory.js` visibleMemories in a roleplay needs `m.conv === convId`; the count calls memoryBlock with rp=false (`extras.js:817`). Fix: treat a manual memory without `conv` as known in every roleplay of that character, or do not offer characters there. Test: F1. Confirmed.

### F2. An AI rewrite of one character lands in whichever character is open when it arrives, and Undo carries text across characters.
**Fixed (decision 650).**

Severity: medium (another character's text replaces this one's; Save keeps it)
Steps: ✨ Edit a field on Ann, close, open Bea. Expected: Bea unchanged, no Undo. Actual: Bea's description becomes Ann's rewrite; after a finished rewrite, ↶ Undo stays in the next character and writes Ann's old text into it. Cause: `personas-ui.js:2744-2782` writes to the field id with no check of `draft`; `aiPrev`, `ai-undo`, `ai-status`, `ai-run` are not reset in openPersonaEditor. Fix: keep the draft the request was made for, cancel the stream and reset these when the editor opens or closes. Tests: F2, F2b. Confirmed.

### F3. ✨ Generate keeps writing after you leave, into the next persona's prompt.
**Fixed (decision 650).**

Severity: medium
Steps: Generate on persona One, close, open Two. Expected: Two's prompt stays. Actual: replaced by One's generated prompt. Cause: `genStream` (`personas-ui.js:1392-1530`) is cancelled only by the button and `pe-to-chat`. Fix: cancel it in openPersonaEditor and on close. Test: F3. Confirmed.

### F4. 🧹 Tidy up merges memories of two different roleplays; one of them forgets.
**Fixed (decision 650).**

Severity: medium (undo exists once; the review does not say which roleplay each line is from)
Steps: a character with a similar fact in two roleplays; Memory › Show that character › Tidy up › Apply. Expected: each roleplay keeps its own. Actual: one is deleted, the merged text lives only in the other. Cause: `extras.js:987` takes all facts of the scope regardless of `m.conv`. Fix: tidy each `conv` group on its own. Test: F4. Confirmed.

### F5. Importing a skill replaces your skill of the same name without asking.
**Fixed (decision 650).**

Severity: high (your instructions are lost, no undo)
Steps: have "meeting-notes"; Import a SKILL.md with that name. Expected: asked, or kept under another name. Actual: silently replaced; the toast says "Imported 1 skill". Also applies to built-in and pack skills. Cause: `skills-ui.js` importFiles, `Object.assign(existing, …)`. Fix: confirm per existing name (Create already refuses it). Test: F5. Confirmed.

### F6. Switching any skill on or off throws away text you have typed in a skill and not saved.
**Fixed (decision 650).**

Severity: medium
Steps: type in one skill's instructions, tap another's switch. Expected: text kept. Actual: back to the saved text. Same for Put away, Save of another skill, delete. Cause: `skills-ui.js` render() rebuilds every row from storage. Fix: update only the changed row, or carry unsaved values over. Test: F6. Confirmed.

### F7. Delete on your own persona deletes at once, without asking.
**Fixed (decision 650).**

Severity: high (the description and look you wrote are gone; no undo)
Steps: Your personas › open one › Delete. Expected: a question, as for personas, skills, lorebooks. Actual: gone. Cause: `personas-ui.js:658`. Fix: confirmSheet first. Test: F7. Confirmed.

### F8. Restoring a version from before "Use character-card fields" does nothing.
**Fixed (decision 650).**

Severity: medium
Steps: plain persona › Use character-card fields › change › Save › Version history › Restore › Save. Expected: the old text is back. Actual: toast says "Restored", nothing changes. Cause: `personas-ui.js:1591-1602`: with no `h.card` in card mode the text goes into the hidden `pe-prompt`, which Save overwrites from the card fields. Fix: put `h.prompt` into Description (or leave card mode). Test: F8. Confirmed.

### F9. A card whose name is only spaces imports as a nameless character.
**Fixed (decision 650).**

Severity: low
Cause: `cards.js:114` checks `!d.name` before `trim()`. Fix: trim first. Test: F9. Confirmed.

### F10. A skill description ending in a quote loses it through Export and Import.
**Fixed (decision 650).**

Severity: low
Cause: `skills.js` parseSkillMd strips a quote at either end even when unpaired. Fix: strip only a matching pair. Test: `tests/unit/personas650.test.js`. Confirmed.

## Not covered
Real phone (photo picker and crop, in-app card browsers, home-screen pins, voices, smart-memory download), real models (quality of learning, tidy, generate), lorebooks and roleplay behaviour (area 07), expression portraits and cast drawing, light theme and largest text on these sheets, pack and Claude plugin install (only the grouping was read), Claude Code's copy of skills.
