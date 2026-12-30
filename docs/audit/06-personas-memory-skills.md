# 06. Personas, memory, skills
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day), and again on 28 December what changed since, and two things that write the same text at once (rows 37 to 67, findings G1 to G12, decision 716). What stands under Findings was fixed in decision 650, G1 to G12 in 716; “odd” rows are as they were, unless they say fixed.

Files: src/app/personas-ui.js, src/app/charview.js, src/app/extras.js (memory sheet), src/app/learn-ui.js, src/app/skills-ui.js, src/app/settings.js (saved tools, prompts page), src/app/engine.js (learning), src/memory.js, src/skills.js, src/personas.js, src/prompts.js, src/cards.js, src/remember.js, src/chatexport.js, src/app/memedit.js, src/learn.js, src/findpersona.js, src/managetools.js (memory tool), src/backup.js (Merge)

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
| 14 | Card import | description as a list or number | fixed (709); was odd: error "trim is not a function"; lorebook may stay behind | read `cards.js:193`, `personas-ui.js` importCardFile |
| 15 | Card import | same card twice | odd: two characters | read |
| 16 | Card export/import | round trip | held | unit `cardround604`, `cards`, `charx` (ran); test `reimport.spec.js:55` (read) |
| 17 | Editor | double tap Save / Create / Add | held | read (sheet closes, input cleared, buttons disabled) |
| 18 | Editor | model or lorebook or stage gone | held (kept or "None") | read `personas-ui.js:1302-1336` |
| 19 | Duplicate then delete original | cast pictures of the copy | held | read `rppics-ui.js:225` |
| 20 | Built-ins | restore, update of unchanged ones | held | unit `builtinpersonas641` (ran) |
| 21 | Memory add | for a roleplay character in the sheet | BROKE, fixed (F1) | tried here |
| 22 | Memory edit | move a roleplay memory to an assistant, or a shared one to a character | fixed (709); was odd: then never sent (same cause as F1) | read `memory.js` visibleMemories, `extras.js` edit |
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
| 35 | Built-in skill | Delete | fixed (709); was odd: no way to get it back (assistants have Restore) | read `skills.js` addBuiltinSkills |
| 36 | Prompts | edit, reset, search, tabs | held | test `prompts.spec.js` (ran) |
| 37 | Learning | you change the memory while the model is asked | BROKE, fixed (G1) | tried here |
| 38 | Learning | two chats change the same memory at once | BROKE, fixed (G1) | tried here |
| 39 | Notes on a chat | you change them while the model is asked | BROKE, fixed (G1) | tried here |
| 40 | Memory ✎ | opened, the text learned anew meanwhile, only its scope changed, Save | BROKE, fixed (G1) | tried here |
| 41 | Shorten | you change one while it runs; the next batch fails | BROKE, fixed (G1); what was shortened before is saved now | tried here; read |
| 42 | Memory ✎ | the assistant's `memory` tool changes or adds one while you type | held | test `formskept.spec.js` (ran) |
| 43 | Learning | the persona deleted while the model is asked | BROKE, fixed (G2) | tried here |
| 44 | Persona | deleted while its reply runs, then the chat goes on | held | tried here |
| 45 | Persona editor | the assistant deletes the persona while you write in it, Save | BROKE, fixed (G3) | tried here |
| 46 | Persona | the assistant writes over your text (`edit_persona`, `save_persona`, `save_character` with replace) | BROKE, fixed (G4) | tried here (the first two) |
| 47 | Persona | `save_persona` with the name of a roleplay character, with a look or picture | BROKE, fixed (G5) | tried here (look) |
| 48 | Skills screen | a file's text typed, then another skill's switch or this one's Save | BROKE, fixed (G6) | tried here |
| 49 | Skills screen | the assistant changes or deletes the skill while you write in it | BROKE, fixed (G7) | tried here |
| 50 | SKILL.md | Windows line ends; quotes as YAML has them | BROKE, fixed (G8) | tried here (vitest) |
| 51 | Skill import | a zip with a picture or a font | was left out without a word; said now (G8) | tried here |
| 52 | `save_skill`, `edit_skill` | a description over 600 characters | was cut without a word; said now (G8) | tried here (vitest) |
| 53 | Skill import | the same one twice | held (asks) | read `skills-ui.js` importFiles |
| 54 | Skill import | a name with accents or in another script | odd: “Café notes” becomes caf-notes; without any Latin letter the file's name is used, or a clear error | read `skills.js` slugName |
| 55 | Memories by words | Hindi, Korean, accents left out | BROKE, fixed (G9) | tried here (vitest) |
| 56 | Learning | an update that differs only in a sign (C++ to C#) or a vowel sign | BROKE, fixed (G9) | tried here (vitest) |
| 57 | `memory` tool | in a roleplay, for this persona | BROKE, fixed (G10) | tried here (vitest) |
| 58 | `memory` tool | edit with smart memory; a text over 300 characters; list with a query without accents | BROKE, fixed (G10) | tried here (vitest) |
| 59 | `memory` tool | in a roleplay, for everyone (its default) | odd: goes to the assistants, as `# text` does; the roleplay itself sees it only with “About you in roleplays” on | read |
| 60 | Merge of another phone's backup | skills that came with the app; a skill or saved tool of the same name | BROKE, fixed (G11) | tried here (vitest) |
| 61 | Merge | skills doubled by an earlier merge | odd: stay double; delete one by hand | read |
| 62 | Backup of a newer version | a built-in assistant this app does not know | held (kept, can be deleted, no Reset) | read `personas.js`, `personas-ui.js` |
| 63 | Memory › Clear | after Tidy up | BROKE, fixed (G12) | tried here |
| 64 | This chat | a memory being added, then another one's pin | BROKE, fixed (G12) | tried here |
| 65 | Limits | 300 in every field, 200 rows drawn, ✂ in Remember | held (the field stops, “Show all”, the cut text is shown before it is kept) | read; test `memorylist.spec.js` (ran) |
| 66 | Limits | notes on a chat over 650 characters | odd: five full bullets lose the last few letters | read `memory.js` applyEpisode |
| 67 | Character search | “zoe” for “Zoë” | odd: not found, as in the other lists | read `personas-ui.js` |
| 68 | Site browsers, home-screen pin, voices, photo picker, smart memory download | | not tried: needs a real phone or real sites | |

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

### Found again, 28 December (all fixed in decision 716, each with a test that failed first: `tests/e2e/personas716.spec.js`, `tests/unit/personas716.test.js`, `tests/unit/mergenames716.test.js`)
- **G1. What you write in a memory while the app learns was written over** (high). A learning request takes seconds; its answer was applied to the text as it was by then, so your correction, or what another chat had just learned, was gone. Now the model is asked once more with the list as it is, and after that yours stays. The same for the notes on a chat (read again after the next reply), for ✂ Shorten and for Save after only the scope was changed.
- **G2. A deleted persona left memories behind** (low): learned a moment after it was deleted, listed under “Deleted persona”.
- **G3. Save in the editor of a persona the assistant had deleted said “Persona saved” and saved nothing** (medium). It is put back.
- **G4. The assistant's rewrite of your persona was not in Version history** (medium), so your text was gone.
- **G5. A new chat persona's look and picture went to the roleplay character with the same name** (medium).
- **G6. Text typed in a skill's file was thrown away by another skill's switch or by the skill's own Save** (medium).
- **G7. Save on a skill wrote back every field as the screen showed it** (medium): over what the assistant had changed meanwhile, and into nothing when it had deleted the skill. Only what you changed is written; when both changed the same text you are asked.
- **G8. A SKILL.md written on Windows lost its name and description** (medium); `''` and `\"` stayed in the text; pictures in a zip and the end of a long description went without a word.
- **G9. Memories in Hindi and most Korean ones never fitted a conversation**, nor did “café” when “cafe” was typed (medium); “writes C#” was not noted over “writes C++”; two personas whose names differ in vowel signs were taken for one.
- **G10. What a character noted with the `memory` tool in a roleplay was never sent** (medium, the same cause as F1); an edited memory was ranked by its old words; the cut to 300 characters was not said.
- **G11. Merging another phone's backup doubled the app's own skills** (medium), and could give two saved tools one name, which a model's server refuses.
- **G12. “Forget everything” left what Tidy up had removed**, and its Undo brought it back (low); a memory being typed in This chat went with a tap on another one's pin (low).
- **After a review of these repairs** (each again with a test that failed first): Merge left out a skill of the app's or of a pack that you had edited on the other phone, without a word – it now takes the place of an untouched one, or comes in under another name; a memory you deleted or gave to another persona during learning, and a second learning request that fails (the first answer is used without what conflicts); text typed in a skill the assistant deleted, in a skill's file when you tap another one (you are asked), and in This chat after another chat's panel; a name with an emoji, “thé”, Korean “I” and “my”; quotes inside a quoted description; and in a roleplay the memory tool lists only what is known there, and says “already there” only of that. As it was: there, too, the tool saves for everyone unless told otherwise.

## Not covered
Real phone (photo picker and crop, in-app card browsers, home-screen pins, voices, smart-memory download), real models (quality of learning, tidy, generate), lorebooks and roleplay behaviour (area 07), expression portraits and cast drawing, light theme and largest text on these sheets, pack and Claude plugin install (only the grouping was read), Claude Code's copy of skills.
