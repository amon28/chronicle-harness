# Chronicle's UI: what exists, what to reuse, and what has drifted

The UI grew over 300 decisions, and older pieces are easily forgotten. A new feature then gets a second copy of
something that already exists (four sampler editors, four thinking controls), or none at all where an old control
would have fit (the 🧠 chip was nearly forgotten for phone models).

**Read this before adding any UI.** Find the closest existing control and its helper, and extend it. Add a new one
only when nothing fits, and then add it here.

Paths are under `src/app/` unless shown otherwise. `idx` is `index.html`.

---

## 1. Where things are

### The chat screen

| Control | Where | What it does |
|---|---|---|
| ☰ `#menu-btn` | header | the side menu (`openDrawer`, chatlist.js) |
| persona name `#persona-name-btn` | header | **This chat** sheet (`#chat-sheet`) |
| `#model-btn` | header | the model picker; names the chat's model (`hooks.modelHere`), with why in its title. In a chat whose preset or character picks the model, a pick is kept for that chat only (`conv.modelPin`). Filter chips include **Local** → "On-device models" → `#models-sheet` |
| Chip row above the composer | composer | preset, tools, 🧠 thinking, files, mode, ask, goal, todo, schedules, grants, helpers, mod chips, context. It scrolls sideways |
| 🧠 effort chip | chip row, right after tools | opens a `chooseOne` of the chat model's levels (`effortOptions`), with the current one marked. Saves `settings.effort[modelId]` for the model the chat really uses. Phone models: Off / On. When a roleplay preset sets the effort, it says so and offers to edit the preset – for a chat on Claude Code, Antigravity or Codex too (`hooks.agentEffort`, decision 608) |
| context chip | chip row | the context sheet: use, what takes the most space (`#ctx-big`, `drawBig`; ctxparts.js measures the request as `hooks.sentHistory` builds it), compact, Inspect |
| tools chip | chip row | the tools popover: the chat's switch, what is on, and Mods, Skills, Permissions; `#tools-settings` → Settings › Tools & agent |
| compose menu ＋ | composer | attach, `#cmp-persona` (This chat), snippets, … |
| `#select-bar` | above the composer, while words of a message are selected | Quote, Ask about this, Remember, Add to lorebook, Read from here (selectbar.js, decision 609). At the bottom on purpose: Android draws its own Copy menu beside the words |
| `#tts-pill` | above the composer, while something is read aloud | what is read (a tap goes to it), back, pause, forward, speed and sleep timer, stop (reader-ui.js, decision 616). Back, forward and the timer only show when there is more than one piece |
| `#job-panel` | above the composer, under `#jobs-bar`, after a tap on a running command | What it prints, a line to type into it, Ctrl-C and – on a terminal – arrows, Tab, Esc (jobs-ui.js, decision 615) |
| `#btw-panel` | above the composer, per chat | The side chat: Ask / Stop, Put into the chat, Make it a chat (btw.js, decision 615) |
| `#tries-bar` | above the composer, while a chat has `/best` attempts | How each stands (a tap opens its chat), Stop, Compare → `#tries-sheet` (tries-ui.js, decision 615) |
| `#voice-mode` | `/voice`, hold 🎤, `#talk-btn` (also beside a working agent) | conversation mode (voicemode.js). Phases: listening, thinking, working (an agent in steps: `#vm-held` with ↪ Use it now / ✕ Drop it), speaking, paused. Hidden while the agent's question is open (decision 618) |
| `#suggest-bar` | above the message box, off by default | the suggested next message (suggest-ui.js); painted by `updateSendMode` |
| 2/3 under a reply | the pager's number, a button | `#versions-sheet` (versions-ui.js); holding the pager opens it too |
| message ⋮ | each message | message menu: retry, retry with model `#mm-model`, three more versions `#mm-more-versions`, branch, delete, impersonate, … |
| chat ⋮ in the list | side menu | `#chat-menu`: rename, folder, `#cm-settings` (This chat), `#cm-character`, `#cm-memory`, More › Inspect / Prompt test, `#cm-lock` (Lock this chat, decision 610) |

### The side menu (`#drawer`)

| Part | What it is |
|---|---|
| Mode tabs | Chats / Roleplay / Code, with counts |
| `#needs-btn` 🔔 Needs you | above the list, hidden unless another chat waits (`state.asking`, `state.unseen`; needsyou.js). One chat: opens it. More: a `chooseOne` |
| Chat and folder rows | each with a ⋮ menu. A folder's (`#folder-menu`): new chat in it, **Instructions and defaults** (`#fm-setup-box`: `folders[].prompt`, `personaId`, `model`, `workspace`; folders.js, decision 614), rename, delete |
| Usage meters | Go usage (with History → usage sheet), Claude Code usage (Details → `#cc-usage-sheet`) |
| Footer | Files (`#wsm-sheet`), Personas (`#personas-sheet`), Memory (`#memory-sheet`), Settings |

### Settings (`#settings-sheet`, settings.js)

Settings has a menu with search (`#set-search`; it opens the fold a setting is in), shortcuts to sheets (Mods, Scheduled tasks, Image Studio, Voice Studio, Transcribe) and these pages:

| Page | Holds |
|---|---|
| Account & models | Go card, providers, Claude Code card, fallback model, learned limits, proxy |
| Chats | default persona, thinking display, context, compaction, titles, Enter sends, suggested next message, stats, times |
| Shortcuts | snippets, recipes, packs, flashcards (buttons only) |
| Roleplay | user personas, memory & lore, scene tracker, replies, pictures, colours, model & tools |
| Roleplay presets | the preset bar, prompts, note, prefill, samplers (`rps`), regex rules |
| Memory | use, learn, episodes, learn model, cross recall |
| Tools & agent | add-ons & permissions first, then tool switches, phone, asking first, helper models; rare options in folds (`.pc-adv.set-fold`) under Fine-tuning. A new switch goes to its group; a rare one into a fold, not to the end of the page |
| Connections | MCP, terminal, Keys for agents (`#keys-sheet`, form `#key-sheet`, keys-ui.js; also opened by an agent's request through `hooks.askAgentKey`), GitHub, OpenCode on PC, PC agents, PC files, automation |
| Voice | first the buttons of the talk translator and live captions, then read-aloud. The engine, voice and narrator (`#vs-narrator`) are set through `setPref`; `#vs-eleven` and `#vs-neu` show with their engine; `#vs-neu-clone` opens `#clone-sheet` (clone-ui.js); `#vs-tune` holds the sliders of the voice picked (`neuTune`) |
| Notifications | scheduled tasks, done notices, a cut-off reply going on by itself, proactive messages, quiet hours, home-screen widgets |
| Appearance | theme, icons, accent, tint, backgrounds, text size, code display |
| Prompts | every built-in prompt, with tabs and search |
| Data | in the order of use (decision 748): export backup (with a tick for the picture history), auto-backup, restore, Export chats… and Import chats… (`#many-sheet`), move to another app, app lock (`#lock-box`, only on Android; the choice is kept by AppLock.java, not in the prefs), storage, error log, perf trace, usage, updates, clear all, and last the closed box of speed switches (`#speed-box`; its rows are built when it opens, the search reads their list) |

Settings opens from many places:
- the side menu;
- the tools popover;
- the empty-state button;
- sending with no key;
- start-up with no model;
- the preset chip's "Edit presets…".

### Sheets and where they open from

| Sheet | Opened from | Edits |
|---|---|---|
| `#chat-sheet` This chat | header name, `#persona-btn` (groups), chat ⋮ › Settings, compose ＋ › Persona | per chat: context limit, output style, proactive, memory off, your persona, author's note, samplers `cs`, preset, lorebooks, background sound (`#chat-ambient`, roleplays), translation (`#tr-box`), story, tracker, card override, system prompt |
| `#personas-sheet` | side menu, Settings › Chats, This chat › Personas | the persona list |
| `#persona-editor` | a persona row, New, chat ⋮ › Character, card view, start screen | prompt or card, samplers `pes`, temperature `#pe-temp`, model, context, lorebook, voice, tools |
| `#stage-ask-sheet` | importing a card that brings a stage | shows its code; Add it / Leave it out |
| `#me-sheet` (your personas) | Settings › Roleplay, This chat › Manage | user personas |
| `#lore-sheet` | the persona manager's 📚, Settings › Roleplay, the persona editor's "📚 Lorebooks…" (decision 304); opens over them | lorebooks; by meaning: strictness `#lb-nearness` and "Compare with the open chat" (decision 612) |
| `#group-sheet` | This chat › Make group, card view, start screen | group members |
| `#models-sheet` | model picker › Local › On-device models, Account › Models, `/imagine` | on-device models, per-model settings (⚙), keep loaded, 🔌 For programs in Linux (`#od-api`, localapi-ui.js: the port on 127.0.0.1, its key, what runs), image model, `toolImage` |
| `#memory-sheet` | side menu, Settings › Memory, chat ⋮ › Memory, This chat | memories, plus `useMemory`, `learn`, `smartMemory`, `memLimit` |
| `#prov-sheet` | **only** Account › Providers | custom endpoints, per-provider vision, kind of API `#pv-api` |
| `#mcp-sheet`, `#pc-sheet`, `#private-sheet`, `#term-sheet` | one button each in Connections or Tools (the terminal also opens from Claude Code and the pty view) | MCP: a server's Test lists its tools, “Trust its labels” and “Show its pages in chats” (`.mcp-pages`, decision 620) |
| `#usage-sheet` | Data › Usage, the Go meter's History | `dailyBudgetM`, `runLimitUsd`, `runLimitM` (they have no Settings field) |
| `#sched-sheet` | Settings › Notifications, the schedule chip | each chat's schedules: ✏ Edit and "+ New in this chat" (one form, `taskForm` in plan-ui.js), ⏸ Pause |
| `#versions-sheet` | the 2/3 under a reply | the versions of that reply |
| `#learn-sheet` | `/learn` | the rule, memory or skill edits it proposes, approved one by one |
| `#cards-sheet` | `/cards`, Settings › Shortcuts & recipes, "✓ In …" under kept cards, the daily reminder | the flashcard decks (`settings.decks`), practice, the reminder (flashcards-ui.js, decision 616) |
| `#council-sheet` | `/council` | which models are asked and who merges (`councilModels`, `councilJudge`; council-ui.js) |
| `#recap-sheet` | `/recap`, Retry under a recap | which days, which chats, which model (`recapModel`; recap-ui.js) |
| `#overview-sheet` | message ⋯ › Audio overview…, the file viewer, Retry under a script | what it is about, length, model, the two voices (`overviewModel`, `overviewMinutes`, `overviewVoiceA`, `overviewVoiceB`; overview-ui.js, decision 619) |
| `#interp-sheet` (full) | the Transcribe page, Settings › Voice | the talk translator: `talkMine`, `talkTheirs`, `talkAuto`, `talkSpeak`, `talkOnline`; its model is Transcribe's `asrTrModel` (interpreter-ui.js, decision 619) |
| `#cap-sheet` | the Transcribe page, Settings › Voice, the talk translator's options | live captions: `capModel`, `capLang`, `capDrafts`, and their translation `capTo`, `capTrModel`, `capBoth`, the text kept `capSave`; their quick-settings tile is CaptionTileService.java, what it starts with CaptionStart.java; the box over other apps is Android's own window (captions-ui.js, CaptionService.java, CaptionBox.java) |
| `#voice-studio` | the settings menu, Settings › Voice (NeuTTS) | words said by a voice of the phone: `voiceStudio` (the draft, voice, strength, quality), the lines in `voiceLines` (store.js); it borrows `#vs-tune` and `#vs-lift` while open (voicestudio-ui.js, src/voicestudio.js, decision 664) |
| `#od-history-sheet` | Image Studio › 🕘 History, Storage, "Pictures in this chat" › 🔍 All chats | pictures made on the phone and, once you search, those in chats (imagehistory.js, src/picfind.js) |
| `#rules-sheet` | Roleplay presets (regex), Tools (hooks, permissions) | rules of three kinds |
| `#pulls-sheet` | Files › Git › Pull requests (`#git-pulls`) | the open pull requests of the repository; a row → `#pull-sheet` (its page: text, checks, comments with tick boxes, `#pull-ask`, `#pull-follow`), "Open a pull request" → `#pullnew-sheet` (pulls-ui.js, decision 618) |
| `#snippets-sheet`, `#recipes-sheet`, `#packs-sheet` | Settings › Shortcuts, plus the slash menu for snippets | |
| `#mode-sheet` | the mode chip | mode, and `agentMode` (the default) |
| `#many-sheet` | Settings › Data › Export chats… / Import chats…, chat ⋮ › Export chat… › With its files | pick some of many chats, with one option under the list (chatmove-ui.js `pickMany`, decision 614) |
| `#pick-sheet` | **every `<select>`**, through select-ui.js | |

---

## 2. Reuse these

### Sheets
- **Open and close.** `openSheet('#id', true|false)` (chatlist.js). The markup is
  `.sheet > .sheet-card > .sheet-head(h2 + button.icon-btn.small[data-close])`. A backdrop tap closes it unless the
  sheet is `.modal`. Android Back works through `anySheetOpen()`.
- **Popovers.** `anchorPopover` + `placeAbove` (chatlist.js). Do not write a new placer.
- **Full screen.** Use `.sheet.full`. (`.sheet-full` also exists; see §4.)
- **A sub-sheet from Settings.** Stack it on top; don't close Settings first, so closing it returns to Settings.
- **Stacking is automatic (decision 304).** `openSheet` puts a newly opened sheet above every open one, so never close the sheet you came from just to be seen. To refresh what is under a sheet when it closes, listen for its `sheet-close` event.
  `hooks.sheetClosed` refills the Settings form when a sheet over it closes. Opening a chat closes Settings.
- **List and editor in one sheet.** Give the editor's Back button `data-back`; Android Back then returns to the list.

### Choices and questions
| Helper | Use it for |
|---|---|
| `chooseOne(title, [{label, sub, value, danger, current}], hint)` | any "pick one" menu |
| `askText(title, default, opts)` | any name or rename prompt |
| `confirmSheet(title, hint, yes, no)` | any yes/no |

All three are in choose.js. Don't add new `confirm()`, `alert()` or `prompt()` calls, and don't build a rename box
for one feature.

### Diffs and findings (decision 611)
- **A diff whose lines take comments.** `noteLines(pre, path, ops)` (linenotes-ui.js) after drawing one child per op, and
  `hooks.notesBar()` under it for "Send 2 comments". `changesCard` (render.js) has both already.
- **A list of problems with a Fix button.** `msg.findings` on a message is drawn by `hooks.findingsCard`
  (codereview-ui.js); its words also go in `msg.content`, for the model and for export.
- **Text written by other people** (GitHub comments). `theirText` (pulls-ui.js): Markdown with pictures only on a tap and
  without the app's own buttons. To a model it goes as a quote that names who wrote it and says it is not from the user.
- **Files worked on in a copy, then put into the chat.** `openCopy` (app/helpercopy.js) + `mergeCopy` (helpercopies.js,
  decision 618): a copy with its own shell, Python and browser, merged three-way, conflicts reported and never written over.
- **Something to say at the start, above the message box.** `#cut-offer` (cutreply-ui.js): one at a time, with "Not now".

### Other building blocks
- An MCP server's page with a tool's result (decision 620): `.mcp-app` under the tool's card, made by `hooks.mcpAppBox(call)` (app/mcpapps-ui.js; rules and messages in mcpapp.js). Whoever takes a drawn message out of the chat calls `hooks.parkApps(root)` first, so that a living page moves to the new node. On the full screen it is a popover in the top layer; `openSheet` and Back leave it (`hooks.leaveAppPage`).
- **Selects.** A plain `<select class="field">` after a `.label` becomes a searchable sheet by itself. Its title
  comes from `aria-label` or the label. `data-native` opts out.
- **Settings fields.** A new pref needs three edits: the HTML in a `.set-page`, a fill line in `openSettings`, and a
  read line in `readSettingsForm`. Its default goes in `PREF_DEFAULTS` (core.js).
  - A pref set outside Settings uses `setPref(k, v)` (extras.js). Never assign `state.settings.prefs` directly.
  - Keep `.label`, `.toggle` or `.ghost-btn.block` so Settings search finds it.
- **Toggle rows.** `<label class="toggle"><input type=checkbox><span>Text<small class="t-hint">…</small></span></label>`.
  Inside sheets use `.toggle.small`.
- **ⓘ info.** `<button class="info-btn">` followed by `<span class="info-text" hidden>`, or `data-info="key"` with
  the text in `INFO` (info.js).
- **Navigation rows.** `button.ghost-btn.block.btn-2line > .b-ico + .b-txt(b, small) + .chev`.
- **Folded cards.** `details.conn-card` for a connection. `details.pc-adv` for "Advanced".
- **Samplers.** `buildSamplerBox(box, prefix, {withTemp})`, `fillSamplerBox(prefix, vals, fallback)` and
  `readSamplerBox(prefix)` (engine.js). The prefix names the place: `cs` chat, `pes` persona, `rps` preset.
  The box ends with a fold `details.sampler-rp` (DRY, XTC, Adaptive-P; roleplay only, decision 612). The ⚙ panel has the same fold.
- **Context selects.** `fillCtxSelect(sel, value, inheritLabel)`. For personas, `fillPersonaSelect` (personas-ui.js).
- **A server's question.** `hooks.askForm({ server, tool, message, fields | link, … })` (plan-ui.js) uses `#ask-sheet` and its queue:
  the form is `#ask-form`, who asks is `#ask-from`, and `#ask-later` is "Not now" (decision 612). The app's own questions stay `hooks.askUser`.
- **Toasts.** `toast(msg, ms)` (core.js). Swiped away, held while touched.
- **Hold menus.** `makeSortable(box, { onHold })`: held, an item shows a menu; moved on, it is dragged (decision 586).
- **An editor inside a sheet.** `data-guard` on its box and `guardForm(box)` once it is filled: Back, ✕ and a tap outside
  then ask before throwing away what was typed (decision 604).
- **Is there room?** `shareStream(name, write, { need })` and `freeSpace()` (extras.js) before a big file (decision 614).
- **Leaving a chat.** `leaving()` in chatlist.js: a temporary chat (`conv.temp`) is deleted there (decision 588).
- **Chips in the message box.** `state.pending` items by `kind`: image, file, `quote` (decision 609; folded into the text by `withQuotes`, src/quotes.js, when sent or queued). Use `splitQuotes(text).own` where only the user's own words count (mentions, learning). An element pointed at in the page preview (`#html-point`, point-ui.js, decision 615) is a `quote` with `label` and `src`: its picture goes along as an image where the model sees images.
- **A chat's name on the screen.** `chatTitle(c)` (lock-ui.js), never `c.title`: a locked chat has another name while it is shut (decision 610). `chatShut(c)` before showing anything from it, `openShut(c)` to ask for the fingerprint, `logTitle(c)` for logs, `titleById` for a name noted in another chat. A new tool that reads other chats takes its list from `toolChats` (src/chatlock.js), a new notification goes through `lockedNotice`.
- **Links and shares** wait for `appUnlocked()` before they show or ask something: the app lock may still lie over the page.
- **Message parts.** `messageNode`, `fileChip`, `changesCard`, `favStar`, `iconAct`, `pager`.
- **Blocks the app draws itself.** ` ```chart `, ` ```cards ` and ` ```map `: a file in src/app sets `richBlocks.own.<language>` (markdown.js),
  and `hydrateRich` calls it once the reply is complete. A block that cannot be read stays a code box with a `.map-error` line.
- **Is this chat private?** `isPrivateChat(conv)` (src/privatechat.js, decision 616): temporary or locked. Anything that shows or sends
  words of a chat outside that chat asks it: recap, home-screen widget, media notification, finding pictures.
- **A request beside a chat.** `requestText(conv, {model, messages, tag}, stops, onText)` (council-ui.js) with `hooks.beginRun` /
  `hooks.endRun` gives Stop, the notification and going on in the background. `costWords` (src/council.js) says the cost.
- **A message read in voices of its own.** `hooks.overviewParts(msg)` gives `[{ text, voice, engine, who }]`; `partsOf` (readvoices.js) returns it, and the reader bar shows `who`.

### Model logic: which model, which effort
- **`modelFor(conv, persona)`** (engine.js) is *the* model a reply uses. It picks, in order: a retry's model, a group
  speaker's own, the chat's pin, the preset's, the character's own, then the app-wide model.
  A chat begun in a folder with a model has that as its pin (`conv.pinOwn`, decision 614). For the UI use
  **`hooks.modelHere(conv)`** (`{ model, by, base, baseBy, persona, preset, effort, decides }`) and
  **`hooks.chatModel(conv)`** (the model object). Never use `state.settings.model` or `currentModel()` for a chat.
- **`effortOptions(m)`** and **`effortFor(conv, persona, modelId)`** (core.js) give the thinking choices. One chip
  serves every model kind: cloud efforts, Claude Code, and on/off for phone models (decision 300).
- **`hooks.agentEffort(conv)`** is the preset's effort in a roleplay on an agent of the phone's Linux: for the preset's own model,
  or any when the preset leaves the model to the chat (decision 608). It goes before `settings.effort`.
- **`contextLimit`** gives a chat's context; **`hooks.presetHere`** gives the preset in force.

---

## 3. Duplicates, forgotten UI and bugs found

Nothing in this section has been changed yet except where marked **fixed**. §5 proposes what to do.

### Bugs
1. **fixed (decision 301).** The AI preset tool wiped the API key and prefs when it saved a preset in a run where
   Settings had not been opened.
2. **fixed (decision 303).** **The header and the 🧠 chip ignored a persona's own model.** `shownModel()` (composer.js) skips the persona
   model. In a chat whose character has its own model:
   - the header names the app-wide model;
   - the 🧠 chip saves effort under the app-wide model's id while the reply reads it from the persona's model, so the
     tap does nothing.

   The same `currentModel()` / `state.settings.model` mistake appears in:

   | Place | File |
   |---|---|
   | the image-attachment vision check | composer.js |
   | the attachment context warning | composer.js |
   | the context chip, the context sheet's model name, and `contextNow` | render.js |
   | Correct (`#mm-correct`) | engine.js |
   | the sampler box's Claude note | engine.js |
   | the fast-model text | info.js |
   | the per-model compaction field (`#pref-compact-model`) | settings.js |
3. **fixed (decision 303).** **The persona editor dropped a model it couldn't list.** If a persona's model is not in the list right now, saving
   the persona loses it. The preset and advisor selects keep it as "(not available now)".
4. **fixed (decision 303).** **The inspector's "next request" preview left out the thinking effort.**
5. **fixed (decision 303)**, by refilling Settings when a sheet over it closes. **Four settings live in two places:**
   - `useMemory` / `learn`: Settings › Memory and the memory sheet;
   - `agentMode`: Settings › Tools and the mode sheet;
   - default persona: Settings and the persona editor.

   They now stay in step.
6. **`.cm-item` / `.cm-head` mean two things.** They are both "chat memory" rows and "chat menu" rows, and the chat
   menu's rules also restyle the memory rows in This chat.
7. **fixed (decision 303).** **Sub-sheets behaved two ways.** Twelve sub-sheets close Settings when they open, so closing them lands on the
   chat. Seven stack on top and return to Settings.
8. **fixed (decision 302).** In the dark theme, many code colours (built-ins, regexes, attributes, parameters) were
   the light theme's. The light rules were scoped on the first selector of each list only.
9. **fixed (decision 302).** `--muted` and `--border` were used but never defined. The text meant to be dim wasn't,
   and two borders were missing.
10. **fixed (decision 303)** for providers, your personas, lorebooks, snippets and recipes (packs has no back button).
    **Android Back in a list-and-editor sheet closed the whole sheet** instead of going back to the list. Affected:
   providers, your personas, lorebooks, snippets, recipes, packs.

### Built more than once
| What | Copies |
|---|---|
| Samplers | chat `cs`, persona `pes` (plus a separate `#pe-temp`), preset `rps`, and the on-device ⚙ panel. The ⚙ panel has its own inputs, camelCase keys and CSS, and doesn't show inherited values. Temperature can be set in 5 places |
| Thinking | the 🧠 chip, the preset's effort, `#pref-thinking` (only how the thought is shown), and the old local state |
| A note at depth (text, depth, role) | author's note, the preset's note, the character's note, the card override |
| Card fields | the persona editor (`pc-*`) and the per-chat override (`cc-*`, which also collides with the Claude Code `cc-*` ids) |
| Model `<select>` filled by hand | about 7 times: fallback, helper, advisor, learn, preset, persona, writer, retry |
| Lorebook `<select>` | 2 → 1 (`fillLoreSelect`, decision 304) |
| Voice picker | 3: voice-settings.js, personas-ui.js, and `voicePick` in readvoices.js (narrator and cast) – use the last one for a new place |
| Usage meters | 3, plus two identical "resets in" functions |
| Memory rows | 2: memory sheet and This chat |
| Rename / name boxes | 4 built per feature instead of `askText` |
| Native `confirm()` / `alert()` / `prompt()` | about 45 calls, though `confirmSheet` / `askText` exist |
| Ways to set a pref | `setPref`, direct assignment, `(prefs ||= {}).k =`, and the bulk form read |
| Tab styles | `.insp-tab`, `.mode-tab` (identical) and `.od-tab` (a third look, `.on` instead of `.active`) |
| Bordered rows | about 12 near-identical row classes with radius 10, 12 or 14 |
| Icon + title + subtitle rows | `.set-item`, `.btn-2line` and `.conn-card > summary` |
| GitHub tokens | Connections › GitHub and Data › Updates; the hints still say "Settings › Updates" |
| Claude Code in Linux | the Account card, and again in Connections › PC agents |
| A reply's timeline | ⋯ under the reply › Timeline (`#tl-sheet`) |
| GitHub Actions of a push | the chat's `#ci-btn` chip and `#ci-sheet`; Files › Git › Check Actions; the switch in Connections › GitHub |
| News of a pull request you follow | the chat's `#pull-btn` chip → its page; the look itself is a task in ⏰ (`watch.kind: 'pull'`) |
| Antigravity's usage | side menu, under Claude Code's (`#agy-usage-line`) |
| Codex in Linux | the Account card under Antigravity's (`#codex-box`), and the model picker once installed; its usage in the side menu (`#codex-usage-line`) |
| Antigravity in Linux | the Account card under Claude Code's (`#agy-box`), and the model picker once installed |
| Persona in Antigravity's system prompt | in that card, above the background jobs switch (`#pref-agy-persona`) |
| "Personas" | the AI personas and *your* personas, both labelled "Personas" |

### Forgotten, hidden or dead
- **fixed (decision 304)** **Group chats can't open This chat** (personas-ui.js). A group has no samplers, context limit, author's note or
  system prompt.
- **The 🧠 chip is at the far end of a sideways-scrolling row**, and it only cycles. A model with five efforts takes
  four taps.
- **fixed (decision 304)** **Lorebooks have one entry point:** the persona manager's 📚. Settings › Roleplay and the persona editor mention
  lorebooks but don't link to them.
- **fixed (decision 304), except This chat** **Settings search doesn't cover This chat, the memory sheet, the usage sheet or the models sheet.** So it can't find:
  - `smartMemory`, `memLimit` (memory sheet only);
  - `dailyBudgetM`, `runLimitUsd`, `runLimitM` (usage sheet only);
  - `keepLoaded` and the per-model settings (models sheet only).
- **fixed (decision 304)** **Prefs with no UI at all:** `episodeEvery`, `pyTimeout` (now in Settings), and the app-wide `outputStyle` (kept as the per-chat fallback; This chat sets it).
- **Dead UI.**
  - **removed (decision 303):** `#plan-btn`, always hidden since Plan moved into the mode chip.
  - Four hooks are never called: `openScheduled`, `openCcUsage`, `openPrivate`, `openRecipes`.
  - About 10 HTML ids and 6 classes have no JS or CSS use.
  - **removed (decision 303):** the CSS rules that matched nothing (`.conv-del`, `.section-label`, `.set-foot`,
    `.cc-usage-chip`, `.code-copy`, `.plan-chip`).
- **fixed (decision 303):** **Old paths in the UI copy and tool text.**
  - "Settings › Linux terminal" ×10: it is now Connections › Linux terminal.
  - "Settings › MCP servers" ×7.
  - "Settings › Updates", "Settings › Tools", "Settings › Usage", "Settings › Custom endpoints".
- **Code in odd places.** The Tools-page checkboxes are filled inside `fillFallbackSelect`. Several openers still
  close the side menu from when they lived there.
- **fixed (decision 303):** **Wrong HTML comments.** "💾 Data" sits above Prompts, "Usage history" above the error log, and "File preview" above
  tidy. `#pick-sheet` sits after the `<script>` tag.

---

### The design system (style.css, icons)

**Tokens exist only for colours and fonts.** `--bg`, `--bg-2`, `--bg-3`, `--line`, `--text`, `--text-2`, `--text-3`,
`--accent`, `--accent-ink`, `--danger`, `--code`, `--mono` and `--sans` are defined for each theme. Everything else is
hard-coded:

| What | Hard-coded values |
|---|---|
| Hex colours | 133 uses of 46 values. For example, 4 greens, 4 blues, 7 ambers and 3 reds for ok, info, warning and error |
| Font sizes | 32 values. Some are in px, so they ignore the text-size setting |
| Radii | 22 values. 99px and 999px are both used for the same pill |
| Spacing | 23 values |
| z-index | 16 values |
| Shadows | 12 values |

**Other problems in the CSS:**
- **The light theme is written twice.** The `prefers-color-scheme` block and `[data-theme="light"]` hold the same
  values.
- **53 fallbacks expect a blue accent:** `var(--accent, #3b82f6)`. The accent is white or black by default, so the
  "blue dot" isn't blue.
- **55 selectors are declared in more than one rule.** `.menu-item.current`, `.cm-*` and `.pty-keys` conflict.
- **69 classes are used in the HTML or JS with no CSS.** Some were clearly meant to be styled: `field small`,
  `primary-btn block`, `older-msgs`, `has-err`.
- **Five CSS rules match nothing.**

**Components:**
| Kind | What there is |
|---|---|
| Buttons | primary, ghost, danger, icon and link. Danger is said 4 ways. `.icon-btn.small` (36px) and several one-off buttons are under the 40px touch size |
| Chips and badges | about 20 styles. `.filter-chip.active` and `.wsm-loc.on` are the same control |
| Section labels | 12 near-identical uppercase rules |
| Progress bars | 4 styles |
| Spinners | 3 styles |
| Pulse animations | 4 |

**Icons come from four mechanisms:**
1. Emoji in labels, swapped for the chosen icon pack (icons.js);
2. 105 hand-drawn SVGs in index.html, which ignore the pack (the ✕ alone appears 59 times);
3. a third SVG set in render.js for the message actions;
4. emoji written into the CSS.

As a result, Delete, Fork, Retry and Edit look three different ways with a non-default pack. ✕ and ×, ⋮ and ⋯, and
☆ and ⭐ are mixed. Chevrons are text glyphs.

**DOM building.** `el(tag, cls, text)` is the only factory. It takes no attributes, children or handlers, so files
hand-roll the same things:
- toggles, built by hand in 17 places plus 2 private helpers;
- list rows: the "title, description, actions" row is built on `.persona-item` in 7 files;
- meters, 3 times;
- tabs, wired 5 times;
- empty states: about 98 `p.hint` with mixed padding.

## 4. Rules for new UI

1. **Look here first.** If a control for the same setting exists, link to it or extend it. Don't add a second
   editor.
2. **One setting, one editor.** A shortcut elsewhere opens that editor; it doesn't copy it. Show inherited values the
   way the sampler box does (`fillSamplerBox(…, fallback)`).
3. **"The model" is `modelFor(conv, persona)`.** Thinking choices come from `effortOptions` / `effortFor`.
4. **Dialogs go through choose.js. Prefs go through `setPref`.** A pref belongs in Settings, or is at least findable
   by Settings search.
   A page starts with what is used often; a long list, or what is rarely changed, goes into a closed fold below it.
5. **Sub-sheets stack on top of the sheet that opened them.** A sheet holding a list and an editor steps back to the
   list on Back.
6. **Reuse the classes in §2.** Before adding a row, tab or card style, use one that exists. Use the colour tokens.
   Don't add a hex colour, and don't add a `var(--x)` that no theme defines.
7. **Icons are emoji in the label,** so the icon pack draws them. Use an emoji that is in icons.js `MAP`, or add it
   there. Don't add an inline SVG or a CSS `content:` emoji.
8. **When you add or move a control, update §1. When you remove one, remove what pointed to it,** including the
   "Settings › …" paths in the copy.

---

## 5. Clean-up plan

The owner asked for the recommended clean-up. ✅ marks what is done (A, B, E, G and I in decision 303; D, H and part of C in decision 304).

Ordered by what a user would feel first.

| # | What | Size |
|---|---|---|
| A ✅ | **Use `modelFor` everywhere a chat's model is shown or checked** (bug 2): the header, the 🧠 chip, the vision check, the context chip and sheet, Correct, the compaction field. Add a test with a persona that has its own model | small |
| B ✅ | **Thinking in one place.** The 🧠 chip opens a `chooseOne` of the model's efforts (one tap instead of cycling) and moves forward in the chip row. The preset's effort shows as "from preset" in that list | small |
| C ½ | **Samplers in one widget.** (304: same fields and the phone model's values greyed in This chat; the ⚙ panel's own saving and the persona temperature are left) The on-device ⚙ panel uses `buildSamplerBox` (with the phone-only fields beside it), showing the model's values as fallbacks. Persona temperature joins the persona's sampler box | medium |
| D ✅ | **This chat for group chats**, with the fields that make sense for a group | medium |
| E ✅ | **One way into sub-sheets.** Stack them over Settings. Back steps out of list editors | small |
| F | **Dialogs.** Replace the ~45 native `confirm()`/`alert()`/`prompt()` calls and the 4 rename boxes with choose.js | medium, mechanical |
| G ✅ | **Sync the doubled prefs** (memory, agent mode, default persona) by having both places read and write through `setPref`, and the Settings form refresh on change | small |
| H ✅ | **Findability.** Settings search also indexes the memory, usage and models sheets. Lorebooks get a link from Settings › Roleplay and the persona editor. The prefs with no UI get one, or are dropped | small |
| I ✅ | **Copy and dead code.** Fix the old "Settings › …" paths and remove the dead ids, classes, hooks and `#plan-btn`. Fix the misleading HTML comments | small |
| J | **CSS.** One tab style, one bordered-row style, rename the doubled `.cm-*` classes, merge `.sheet.full` and `.sheet-full` | medium |
| L | **Design tokens.** Add `--ok`, `--warn`, `--info`, `--radius-*`, `--shadow-*` and a type scale. Move the hard-coded values onto them. Write the light theme once. Drop the blue fallbacks | medium |
| M | **One icon path.** Sheet ✕, the chat menu and the message actions go through the icon pack. Use one ✕, one ⋮ and one star | medium |
| N | **Small UI helpers next to `el`:** `toggleRow`, `listRow`, `meter`, `tabs`, `emptyState` and `toast.hide`. The hand-built copies then move onto them | medium |
| K | **One model `<select>` filler** (keeping "not available now"), one lorebook filler, one voice picker, one usage meter | medium |
