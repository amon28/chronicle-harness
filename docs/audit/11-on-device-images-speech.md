# 11. Models on the phone, pictures, speech
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed.

Files: src/app/models-ui.js, src/app/imagehistory.js, src/app/imagelive.js, src/app/templates-ui.js, src/app/loras-ui.js, src/app/lanengine-ui.js, src/app/localapi-ui.js, src/app/upkeep-ui.js, src/app/transcribe-ui.js, src/app/interpreter-ui.js, src/app/overview-ui.js, src/app/voicemode.js, src/app/voiceclip.js, src/app/voice-settings.js, src/app/readvoices.js, src/app/reader-ui.js, src/ondevice.js, src/localllm.js, src/imageparams.js, src/speech.js, src/talk.js, src/imagetemplates.js

Tests: `tests/e2e/media650.spec.js` (10, all fail now), `tests/e2e/media650b.spec.js` (1, passes). Native engines were stand-ins.

## What each thing does
### Voice settings (Settings › Voice)
| Control | Where | What it does |
|---|---|---|
| `pref-voice-clips` | Voice | Characters and agents may send `[voice: …]` messages |
| `pref-tts-auto` | Voice | New replies are read aloud (not while locked, hidden, in voice mode or translator) |
| `pref-tts-actions` | Voice | Skip *actions* when reading |
| `pref-tts-dialogue` | Voice | In roleplay read only quoted speech |
| `pref-tts-rate` | Voice | Reading speed |
| "More about this" (2 buttons) | Voice | Explain better voices and narrator/character voices |
| `vs-engine` | Voice | Speech engine (phone engines, NeuTTS or ElevenLabs) |
| `vs-neu-page` | Voice | NeuTTS: opens its page on Hugging Face |
| `vs-neu-pick` | Voice | NeuTTS: picks the two model files |
| `vs-neu-forget` | Voice | NeuTTS: deletes them (asks first) |
| `vs-neu-clone` | Voice | opens Clone a voice (`clone-sheet`) |
| `vs-tune`, `vs-tune-fine`, `vs-tune-best`, `vs-tune-reset` | Voice | NeuTTS: liveliness, rhythm, likeness, pace, pauses of the voice picked; finer sound; the best of up to 4 takes; back to as it was made |
| `vs-lift`, `vs-lift-words`, `vs-lift-mark`, `vs-lift-hear`, `vs-lift-up`, `vs-lift-last` | Voice | NeuTTS: words that go up in this voice, the ^ at the cursor, hearing them (the last eight lines), how high, the last important word of each sentence |
| `vs-act` | Voice | NeuTTS: acts out the words (says a lively and a sad text when switched) |
| `open-voice-studio`, `vs-neu-studio` | settings menu, Voice | open the Voice Studio (`voice-studio`) |
| `vst-page`, `vst-pick` | Voice Studio | the page and the picker for the model files, while they are missing |
| `vst-voice`, `vst-clone` | Voice Studio | who says it, cloned voices first; opens Clone a voice, and picks the new one. Below them the folds `vs-tune` and `vs-lift` of that voice, borrowed from the Voice page |
| `vst-text`, `vst-marks` | Voice Studio | the words, with marks for how they are said; the buttons put a mark at the cursor or around what is selected |
| `vst-make` | Voice Studio | makes the line; stops it while it is made |
| `vst-strong`, `vst-best` | Voice Studio | how much a feeling changes the sound; 4 takes and finer sound for each part |
| `vst-by`, `ves-need`, `ves-key`, `ves-used`, `vs-eleven-studio` | Voice Studio, Voice | who makes it: NeuTTS on the phone or ElevenLabs; its key (the same as `vs-eleven-key`), credits used; the button in Settings › Voice opens it with ElevenLabs |
| `vst-tools` | Voice Studio | Say, Mix; with ElevenLabs also Change a voice, Sound effect, Music, Clean up, Voices, Dub, Write down, Made before. All but Say are drawn into `ves-page` by `elevenstudio-ui.js` |
| `ves-model`, `ves-stability`, `ves-similarity`, `ves-style`, `ves-speed`, `ves-boost`, `ves-lang`, `ves-format`, `ves-reset` | Voice Studio, ElevenLabs | how the voice sounds; only what was changed is sent |
| `vst-file`, `vst-feel`, `vst-unfeel` | Voice Studio | text from a file, web page or chapter; marks put in by the chat model, and taken back |
| `vst-people`, `vst-cast`, `vst-saidas` | Voice Studio | a voice for each name lines begin with; words said another way |
| `vst-list` | Voice Studio | the lines made: play, back into the box, export (save, save as, share), delete (asks first) |
| `cl-for` | Clone a voice | a new voice, or another manner of one that is there |
| `cl-mood` | Clone a voice | the manner, and its text to read: lively, calm, sad, angry, soft |
| `cl-page`, `cl-pick` | Clone a voice | the page and the picker for the third file |
| `cl-lang` | Clone a voice | the recording's language, and the words to read |
| `cl-rec`, `cl-file`, `cl-input` | Clone a voice | the microphone (20 s at most), or a sound file (10 minutes at most) |
| `cl-from`, `cl-long`, `cl-listen`, `cl-best` | Clone a voice | the part to use, hearing it, and finding the liveliest 8 seconds |
| `cl-said`, `cl-write` | Clone a voice | the words said; written by the phone's speech model when there is one |
| `cl-name`, `cl-ok`, `cl-make` | Clone a voice | its name, the speaker's consent (asked for each voice), and making it |
| `vs-eleven-key` | Voice | ElevenLabs key (a secret: left out of backups) |
| `vs-eleven-model` | Voice | ElevenLabs model |
| `vs-voice` | Voice | Default voice |
| `vs-test` | Voice | Speaks a sample |
| `vs-install` | Voice | Android's voice data screen, else the store |
| Narrator picker `vs-narrator` | Voice | Voice for roleplay narration |
| `pref-voice-pause` | Voice | How long a pause ends your turn (voice mode, translator) |
| `pref-voice-work` | Voice | Keep listening while an agent works |
| `pref-voice-progress` | Voice | Say what an agent is doing |
| `vs-interp` | Voice | Opens the talk translator |

### Speech in chat
| Control | Where | What it does |
|---|---|---|
| `mic-btn` | composer | Tap: dictate into the box. Hold: voice mode |
| `talk-btn`, `/voice` | composer | Voice mode |
| `vm-orb`, `vm-end`, `vm-now`, `vm-drop` | voice mode | Interrupt or send; end; give held words to the agent now; drop them |
| `mm-speak`, `mm-speak-from` | message ⋯ | Read this reply / from here to the end |
| `tts-play`, `tts-prev`, `tts-next`, `tts-stop`, `tts-what`, `tts-more` | reading bar | Pause, back, forward, stop, go to the message, speed and sleep timer |
| `.vc-play`, waveform, `Aa` | voice message | Play/pause, seek, show the words |
| `mm-overview`, `preview-overview` | message ⋯, file viewer | Opens Audio overview |
| "▶ Listen", "⬇ Save as a sound file" | under a script | Reads it in two voices; makes an mp3/wav (tap again stops) |

### Audio overview sheet
| Control | Where | What it does |
|---|---|---|
| Close | `overview-sheet` | Closes |
| `ov-about`, `ov-length`, `ov-model` | `overview-sheet` | What it talks about, how long, which model writes; cost is shown |
| two voice pickers, `ov-go` | `overview-sheet` | Voices of the two hosts; write the script into the chat, hidden from the AI |

### Talk translator (`interp-sheet`)
| Control | Where | What it does |
|---|---|---|
| 🎤 (two), ⌨ "Type instead" (two) | each half | Speak or type in that half's language; tap again to finish |
| `interp-lang-mine`, `interp-lang-theirs`, `interp-swap` | middle | Languages; swap them |
| Close | middle | Ends; asks whether to keep the talk as a chat |
| `interp-more`, `interp-sum` | options | Fold with the options |
| `interp-model` | options | Model that translates (same setting as Transcribe › Translate) |
| `interp-speak`, `interp-auto`, `interp-online` | options | Read translation aloud; take turns by itself; let recognition go online |
| `interp-voices` | options | Get missing voices |
| Heard text / translation (made in JS) | each half | Correct what was heard; say it again; ↻ retry |

### Live captions (`cap-sheet`, decisions 651, 652, 654)
| Control | Where | What it does |
|---|---|---|
| `open-captions`, `vs-captions`, `interp-captions` | Transcribe, Voice, talk translator | Open the page |
| `cap-models`, `cap-get-model` | page | Speech models; the second only when none is there that can do it |
| `cap-lang`, `cap-model`, `cap-drafts` | page | Language spoken, model (llama.cpp ones), words before the sentence ends; fixed while they run |
| `cap-start`, `cap-stop` | page | Android's setting for the box (once), Android's question (each time), then the box; end |
| `cap-to`, `cap-tr-model`, `cap-both` | page | Translate to, with which model (no agents), the original words too; can be changed while they run |
| `cap-copy` | page | Copy what was heard, with the translations |
| `cap-save` | page | Keep the text of each run in Transcribe › Earlier transcripts (off by default); switched on it takes this run from its start, switched off while they run it takes back what was put away |
| `cap-tile-add` | page | Android's question to add the quick-settings tile; how to do it by hand where it cannot ask; hidden once it is there |
| Live captions tile | quick settings | Start over the app in front (Android's question), end; opens the page when something is missing |
| ❚❚ / ▶, A+, ✕, top line, ◢ | the box | Pause, larger letters, end, move, size |

### Transcribe audio (`asr-sheet`)
| Control | Where | What it does |
|---|---|---|
| `asr-models`, `asr-more-models` | head, body | Speech models list |
| Close | head | Closes; a job goes on |
| `open-interp` | body | Talk translator |
| `asr-pick` | body | Choose an audio or video file |
| `asr-lang`, `asr-model`, `asr-backend`, `asr-times`, `asr-kind`, `asr-words` | body | Language, model, CPU/GPU/NPU, time marks, kind of recording, words to expect |
| `asr-start`, `asr-stop` | body | Transcribe; stop and keep what there is |
| `asr-copy`, `asr-save`, `asr-srt`, `asr-chat` | result | Copy, .txt, .srt, new chat with the transcript |
| `asr-to`, `asr-tr-model`, `asr-tr-go`, `asr-tr-stop` | translate | Target language, model, translate, stop |
| `asr-tr-copy`, `asr-tr-save`, `asr-tr-srt` | translate | Copy, .txt, .srt of the translation |
| Earlier transcripts rows and ✕ (JS) | `asr-hist` | Open or delete a saved transcript (newest 30 shown) |

### On-device models (`models-sheet`)
| Control | Where | What it does |
|---|---|---|
| Close; tabs Text / Image / Speech | head | Close; switch list |
| `od-api` "🔌 For programs in Linux", `od-api-on` | Text | Local OpenAI-style port for scripts |
| `od-api-stop`, `od-api-copy-url`, `od-api-show`, `od-api-copy-key`, `od-api-env`, `od-api-try`, `od-api-new` | same | Stop answer, copy address, show/copy key, env variables, test command, new key |
| `od-hf-q`, `od-hf-go` | Text | Search Hugging Face for GGUFs; repo row opens files; ⬇ Add |
| Model rows (JS): Download/Resume, Pause, Delete the part, ✕ Remove, Use this model, ⚡ speed test, ⚙, 🗑 | every tab | Fetch, pause, clean, pick, measure, set, delete |
| ⚙ panel (JS): chat length, reply length, runs on, threads, samplers, guessing, Reset | under a row | Per-model settings |
| "Let it go" (JS) | top | Unloads the model in memory |
| `od-asr-open` | Speech | Transcribe audio |
| `od-studio-open` | Image | Image Studio |
| `od-orphans-del` | Image | Delete unusable NPU builds and half-made models |
| 4× upscaler rows, ⚡ NPU build | Image | Download or delete |
| `od-own-convert`, `od-own-zip`, `od-emb-btn` | Image | Convert an SD 1.5 file, add a zip, embeddings |
| `od-upkeep` "Downloads and upkeep", `od-source` | bottom | Hugging Face or mirror |
| `od-clean-temp`, `od-logs`, `od-cache-all` | upkeep | Delete temporary files, show logs, clear engine caches |
| `od-lend` "📡 Lend", `od-lend-start`, `od-lend-stop` | bottom | Lend the image engine on Wi-Fi |
| "Credits and licences" summary | bottom | Text only |

### Image Studio (`studio-sheet`)
| Control | Where | What it does |
|---|---|---|
| `studio-models`, `studio-get-model`, Close | head | To the image models; close |
| `od-paste-settings`, `od-tpl-open`, `od-hist-open` | top | Paste settings, saved prompts, history |
| `od-prompt`, `od-negative` | | Prompt and what to leave out (kept as draft; tag suggestions) |
| `od-lan-use`, `od-engine` | | Pair another phone; make here or there |
| `od-img-model`, `od-steps`, `od-shape`, `od-size`, `od-w`, `od-h` | Model & size | Model, steps 1–50, shape, size, own size (clamped to what the model makes) |
| `od-cfg`, `od-sampler`, `od-schedule`, `od-cfg-part` | Fine-tune | Guidance, sampler, noise schedule, CFG on part of steps |
| `od-seed`, `od-seed-clear` | Fine-tune | Seed; empty it |
| `od-lora-add` | LoRAs | LoRA sheet |
| `od-init-pick`, `od-init-file`, `od-turbo-pic`, `od-strength`, `od-guide` | Start picture | Pick a picture; start from it or follow layout; how much changes |
| `od-mask-toggle`, `od-brush`, `od-mask-clear`, `od-init-clear`, `od-mask-focus` | Start picture | Paint a mask, brush, clear paint, drop picture, make small parts close up |
| `od-ref-add`, `od-ref-file` | refs | Pictures to take from (editing models) |
| `od-generate`, `od-count`, `od-gen-cancel` | | Make 1–10 pictures; stop |
| "⚙ Studio settings", `od-stride`, `od-keep` | | Preview frequency; how long the engine stays loaded |
| `od-tags-import`, `od-tags-remove`, `od-tags-file` | | Tag list for suggestions |
| `od-img-tool` | | Chat models may call `make_image` |
| Result buttons (JS): Add to this chat, Same seed, Change this, Settings, 4× sharper, UltraFix, strip | under picture | Use the result |

### Saved prompts, LoRAs, history, paste
| Control | Where | What it does |
|---|---|---|
| Close, `od-tpl-save`, `od-tpl-q`, rows and 🗑 | `od-tpl-sheet` | Save current prompt and settings; search (shown from 8); use or delete |
| Close, `od-lora-import`, `od-lora-cancel` | `od-lora-sheet` | Add a LoRA file; stop |
| `od-civ-find`, `od-civ-q`, `od-civ-go`, `od-civ-key`, `od-civ-more` | `od-lora-sheet` | Browse/search Civitai, key, more results |
| `od-lora-civ-all`, `od-lora-civ-auto`, `od-lora-blur`, `od-lora-search` | `od-lora-sheet` | Look up all, look up new ones, blur mature, search yours |
| Close, `odh-q`, `odh-model`, `odh-more` | `od-history-sheet` | Search and filter pictures |
| `odh-chats-go`, `odh-chats-more` | history | Pictures in chats (temporary and locked left out) |
| `odh-keep`, `odh-export`, `odh-import`, `odh-file`, `odh-clear` | history | How many to keep, zip out/in, delete the shown ones (asked) |
| `odh-use`, `odh-copy`, `odh-share`, `odh-del`, `odh-back` | one picture | Use settings, copy, share, delete, back |
| `odh-cgo`, `odh-cbig`, `odh-cback` | chat picture | Go to message, open/save, back |
| Close, `odp-text`, `odp-use` | `od-paste-sheet` | Paste a picture's settings; preview; apply |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | Studio + temporary chat | Leave the temp chat while a picture is made | BROKE, fixed (F1) | tried here `media650.spec.js` F1 |
| 2 | Picture history | Same: is the prompt kept in history | held (temp ids stay known) | read `src/app/imagehistory.js:110`, `src/tempchats.js` |
| 3 | Translator | App lock comes while it takes turns | BROKE, fixed (F2) | tried here F2 |
| 4 | Voice mode | App goes to the background while listening | BROKE, fixed (F3) | tried here F3 |
| 5 | Voice mode | Lock while on | held | test `fix621.spec.js:78` (ran) |
| 6 | Voice mode | Normal loop, silences, dialogue only | held | test `voicemode.spec.js:29`, `:48` (ran) |
| 7 | Add to this chat | While a reply is written | BROKE, fixed (F4) | tried here F4 |
| 8 | Voice settings | Change engine twice while the first list is slow | BROKE, fixed (F5) | tried here F5 |
| 9 | Delete a model | Image model while it draws | BROKE, fixed (F6) | tried here F6 |
| 10 | Delete a model | Text model while it writes | BROKE, fixed (F6) (engine unloaded, no warning; what the real engine then does needs a phone) | tried here (probe: unload called during the reply) |
| 11 | Delete a model | Speech model while transcribing | held (refused) | read `src/app/models-ui.js:293` |
| 12 | Transcribe | Share a second recording during a job | BROKE, fixed (F7) | tried here F7 |
| 13 | Transcribe | Stop keeps the text; delete a running one | held | test `transcribe.spec.js:139` (ran) |
| 14 | Transcribe | Stop before the engine has the job | held (native keeps the id) | read `AsrPlugin.java:226-326` |
| 15 | Transcribe | New file after a finished one | BROKE, fixed (F10) | tried here F10 |
| 16 | Transcribe | Open another transcript during translation: Stop button and translate status | odd (they stay and belong to the other one; its own text is not mixed) | read `src/app/transcribe-ui.js:159-169,377-445` |
| 17 | Transcribe | More than 30 transcripts | fixed (709); was odd (older ones cannot be opened or deleted here) | read `src/app/transcribe-ui.js:178` |
| 18 | Studio Generate | While a chat model draws | BROKE, fixed (F8) | tried here F8 |
| 19 | Saved prompts | Delete during a search, 8 to 7 | BROKE, fixed (F9) | tried here F9 |
| 20 | Read aloud | Leave a temporary chat while it is read | held | tried here `media650b.spec.js` |
| 21 | Read aloud | Delete the message being read | odd (its words are still read) | read `src/app/reader-ui.js:120` |
| 22 | Downloads | Tap twice; no space; pause of multi-file model | held | read `src/app/models-ui.js:107-163` |
| 23 | Downloads | NPU build, upscaler: stop it | odd (no Pause; only the notification's Stop) | read `models-ui.js:188-285` |
| 24 | Studio numbers | Huge/negative width, seed, CFG | held (clamped; a bad seed means random, silently) | read `src/ondevice.js:1122` |
| 25 | History | Keep lowered, import over Keep, delete shown | held (asks first) | read `imagehistory.js`, test `ondevice.spec.js:1698` |
| 26 | Temp/locked chats | Studio picture made with one open | odd (not kept in History, no word; on purpose, decision 617) | read `imagehistory.js:110` |
| 27 | Keys | ElevenLabs, Civitai, local API keys in backups | held | read `src/backup.js:13`, `src/store.js:295` |
| 28 | Translator | Hear, translate, keep or throw away, take turns | held | test `story619.spec.js:82`, `:126` (ran) |
| 29 | Audio overview | Cost, script, hidden from the AI, two voices, agent chat | held | test `story619.spec.js:141`, `fix621.spec.js:4` (ran) |
| 30 | Per-model settings | One model's settings into another | held for text ⚙; image models without own defaults share the last choices (on purpose, decision 312) | read `models-ui.js:546`, `:1124`; test `ondevice.spec.js:960` |
| 31 | Studio Stop | Stop before and during drawing, batch | held | read `models-ui.js:2574-2700` |
| 32 | LAN lending, local API port, Civitai, LoRAs, convert/zip | Errors and cancel | not tried (existing tests cover; need a second phone or account) | test `ondevice.spec.js`, `local620.spec.js` |
| 33 | Real engines | Speed, memory, heat, microphone, ElevenLabs | not tried (needs a real phone and accounts) | - |

## Findings
### F1. A picture still being made when its temporary chat is left is saved to that deleted chat's files and stays.
**Fixed (decision 650).**

Severity: high (private content stays on the phone).
Steps: temporary chat, send a message, Image Studio, Generate, start a new chat before it finishes. Expected: nothing of the temporary chat is left. Actual: a workspace with that chat's id and the picture is created after the chat was deleted. It is never cleaned up (the id leaves `tempChats`), and by the code a backup would include it (`src/backup.js:65,74` filter only ids still listed; read, not run).
Cause: `src/app/models-ui.js:1953` `keepInWorkspace(convId,…)` has no check that the chat still exists (same at `:2717`, `:2819` for 4× and UltraFix). Fix: skip the save when the chat is deleted or was a left temporary chat (`isTempId` and not current).
Repro: `media650.spec.js` F1. Confirmed.

### F2. The talk translator goes on behind the app lock and opens the microphone there.
**Fixed (decision 650).**

Severity: high (hears whoever holds the locked phone and sends it to a model).
Steps: translator with "Take turns by itself", the lock comes while a translation is read out. Expected: it ends, as voice mode does (decision 621). Actual: after the voice it listens again.
Cause: `src/app/voicemode.js:332` sets `hooks.locked` for voice mode only; `interpreter-ui.js` has no lock handling. Fix: have the lock also stop the translator (`quit()`), and do not start it while locked.
Repro: F2. Confirmed with a stand-in lock.

### F3. Voice mode opens the microphone again after the app goes to the background.
**Fixed (decision 650).**

Severity: medium (microphone on while the app is not on screen).
Steps: voice mode, listening, press Home. Expected: the microphone closes and stays closed. Actual: it is stopped, `turn()` counts a silence and starts listening again (up to 5 times). Words already heard are sent from the background.
Cause: `src/app/voicemode.js:370` stops the recogniser, `:55-58` starts a new turn with no `document.hidden` check. Fix: in `turn()`, show "paused" when `document.hidden`.
Repro: F3. Confirmed in the page; whether Android gives the sound to a hidden app needs a phone.

### F4. "Add to this chat" while a reply is being written leaves the reply frozen on screen.
**Fixed (decision 650).**

Severity: medium (the text is saved, but the screen does not show the rest until the chat is opened again).
Cause: `src/app/models-ui.js:2834` pushes the picture after the streaming message and `rerenderLast` (`render.js:2082`) then draws only the picture. Fix: insert the picture before the streaming message and redraw all, or refuse while a reply runs.
Repro: F4. Confirmed (stored text is complete).

### F5. Settings › Voice can list voices of two engines at once.
**Fixed (decision 650).**

Severity: medium (a voice of another engine can be saved; likely with a slow list such as ElevenLabs).
Cause: `src/app/voice-settings.js:18-38` `fill()` has no turn guard; a late answer appends to the newer list. Fix: a counter, drop stale answers.
Repro: F5. Confirmed.

### F6. A model can be deleted while it is in use.
**Fixed (decision 650).**

Severity: medium (the picture or reply in progress is broken off).
Actual: image model deleted while drawing, text model while replying: only the usual "Delete …?" is asked and the engine is stopped. Speech models are refused while transcribing.
Cause: `src/app/models-ui.js:293-300`. Fix: the same guard for `generating` and `localBusy()`.
Repro: F6 (image). Confirmed; text part confirmed only up to the unload call.

### F7. A recording shared to Chronicle during a transcription is ignored without a word.
**Fixed (decision 650).**

Severity: medium (the share does nothing).
Cause: `src/app/transcribe-ui.js:205` `if (shared?.uri && !job)`. Fix: say "wait or stop first", or keep it as the next file.
Repro: F7. Confirmed.

### F8. Generate does nothing while a chat model is drawing.
**Fixed (decision 650).**

Severity: low. Cause: `src/app/models-ui.js:3193` and `:2576` `if (generating) return;`. Fix: toast "a picture is being made already".
Repro: F8. Confirmed.

### F9. Deleting a saved prompt during a search can leave an empty list with no search box.
**Fixed (decision 650).**

Severity: low (reopening fixes it). Cause: `src/app/templates-ui.js:90-91` hides the box under 8 but still applies its text. Fix: clear the text when hiding.
Repro: F9. Confirmed.

### F10. The "Done: …" line of one recording stays under the next file or transcript.
**Fixed (decision 650).**

Severity: low. Cause: `#asr-status` (and `#asr-tr-status`) are never cleared in `transcribe-ui.js:230`, `:182`. Fix: clear on file pick and history tap.
Repro: F10. Confirmed.

## Not covered
- Real models, engines, microphone, speaker, notification and headphone controls, screen-off reading, NPU/GPU: need a phone.
- ElevenLabs, Civitai and Hugging Face with a real account or network.
- LAN lending between two phones, the local API port from Linux, own-model conversion: only read or left to existing tests.
- Damaged history zip, tag list limits, audio overview when its chat is deleted mid-write: not tried.
- Small screen / largest text and light theme for these sheets: not tried.

## The voices of the phone, once more (decisions 655 to 661, looked at in 662)
Two reviewers read the code (the pages; Android's side), each finding was then checked by hand. Tests: `tests/e2e/audit662.spec.js`, `clone656.spec.js`, `tests/unit/neulift.test.js`, `neutts.test.js`, `NeuLiftTest`, `NeuTalkTest`.

### What was tried
| Try | What happened |
|---|---|
| Save a persona while its voices load, or when they cannot be loaded | broke (V1), fixed |
| A persona whose cloned voice was deleted; the list of one persona arriving while another is open | broke (V1), fixed |
| A second recording after words were typed for the first; a manner changed after recording | broke (V2), fixed |
| Type while the words are being written down; move the part meanwhile | broke (V4), fixed |
| Read more than 5,000 characters with NeuTTS | broke (V3), fixed |
| Delete the voice that Settings uses; delete when the phone refuses; delete the voice another manner is being made for | broke (V5), fixed |
| Tune a voice, then play a voice message again; other reading speeds | broke (V6), fixed |
| “Mr.”, “p.m.”, “U.S.”, initials; people^, walked^, sometimes^, daylight's, l'amour, the ^ of other keyboards, a comma in a line | broke (V7, V8), fixed |
| “$5 … five dollars”, “every day … everyday”, “2026” as the last word | broke (V9), fixed |
| A short line and then a long one in a reading; a voice message made during a reading | broke (V10, V11), fixed |
| Read aloud during a call; a recording the engine refuses; 35 ms of sound | broke (V12 to V14), fixed |
| 320 pixels wide, the largest text | held |
| Restart; delete a voice with words and tuning; six quick taps on “Hear them”; other engine and back | held (switching the engine picks the default voice again: odd, as before; the words stay with their voice) |
| 20,000 words with 200 marks | held: 68 ms |
| 20,000 random texts cut into pieces | held: nothing lost or said twice |
| 8,117 random sounds, times and marks into the raising | held: no exception, nothing out of range, 31 ms at most |
| Stop before, during and after each step; closing the sheet while it records | held (read) |

### Findings, all fixed in 662
- **V1. High.** A persona lost its voice when saved while the voices loaded or could not be loaded, or when its voice was no longer there; a late list went to the persona opened next. Now it keeps its voice, shown as “(not found)”.
- **V2. High.** The words typed for one recording were kept for the next one: a voice made with the wrong words. Changing the manner blanked right ones.
- **V3. High.** A long reading with NeuTTS asked to spend ElevenLabs credits.
- **V4. Medium.** The words heard replaced what was typed meanwhile, or came from the part before.
- **V5. Medium.** Settings showed the default voice while the deleted one was still set; the phone's voice read. After a refused deletion the tuning was gone. The clone page stayed at “another manner of” a deleted voice.
- **V6. Medium.** A voice message kept its old sound after tuning, and was not played at the set speed.
- **V7. Medium.** A sentence ended after “Mr.” or “p.m.”: a cut there, and the wrong last word went up.
- **V8. Medium.** The wrong syllable (people^, walked^), or nothing (daylight's, ˆ typed by another keyboard); in “well, he^llo” each “well” went up.
- **V9. Medium.** What is said can have a word more often than what is written: the first one went up.
- **V10. Medium.** Seconds of silence between two voices: the next long line was made whole ahead, though it could have been heard while it was made.
- **V11. Medium.** Reading aloud waited until a whole voice message was made, and the other way round.
- **V12. Low.** “Read aloud” tapped during a call spoke over it.
- **V13. Low.** The model stayed in memory after a failure.
- **V14. Low.** An error at 35 to 42 ms of sound; the counts of tries and raised words took in the next part; another manner that is the voice's own was never used.

### Limits that stay
- A word in the middle of a Chinese text cannot be marked. A marked phrase in a sentence of over 300 letters can be cut apart.
- A year or an amount is said in other words: only as the last word does it go up, the last of what is said.
- Not covered: the real model, a phone, calls and headphones; how it sounds.

## Once more, after decisions 650 to 721 (decision 722, 28 December 2026)
Read: `src/localllm.js`, `src/speech.js`, `speakers.js`, `neutts.js`, `elevenlabs.js`, the pages for voice mode, captions, transcribing, the translator, reading aloud, Voice Studio and cloning, picture making in `models-ui.js`, and the plugins Llama, LocalLlm, LocalDream, ModelStore, Speech, NeuVoice, Asr, Caption. Tests: `tests/e2e/media722.spec.js`, `tests/unit/speech.test.js`, `speakers.test.js`, `localnative.test.js`, `SpeechStopTest`, `AfterTheEndTest`, `ClosedWhileDrawingTest`. Engines were stand-ins.

### What was tried
| Try | What happened |
|---|---|
| Stop in a chat that waits for the phone model behind another chat; Stop while the model loads; ask again at once | broke (W1), fixed |
| “Read only quoted speech” with „…“, „…”, »…«, 「…」; a voice for each character with »…« | broke (W2), fixed |
| Stop reading aloud before Android's voice has started | broke (W3), fixed |
| The app closed while words are to be said or a recording written down | broke (W4), fixed |
| The app closed while a picture is drawn | broke (W5), fixed |
| Downloads: broken off, resumed, no space, wrong size or checksum, two of one file, the app closed, the file deleted | held (read) |
| A model deleted while it writes, draws or is loaded; pictures of a chat and the Studio at the same time; a deleted chat's picture | held (read, `pictures-wait.spec.js`) |
| Translator: Stop, other language, correct, close while it translates | held (read) |
| Voice Studio and cloning: close, stop, a full phone, two things at once | held (read) |
| Cloned voices, Voice Studio lines and keys in a backup | held: not in it (read) |
| Captions: Stop while loading, pause, rotation, the page closed | held (read); odd: Stop drops the sentence that is just being said |

### Findings, all fixed in 722
- **W1. Medium.** Stop did nothing in a chat whose reply waited for the phone model, or whose model was loading: it went on “writing” until the other chat's reply, or the load, was over.
- **W2. Medium.** With German, Polish or Japanese quotation marks everything was read, or the narration instead of the speech.
- **W3. Low.** What was stopped in the first second was read out after all, with no bar to stop it.
- **W4. Low.** A call that came just after the app's end closed it with an error (NeuTTS, transcribing), as 708 found for the chat models; a recording that waited was still written down for nobody.
- **W5. Medium.** The image engine went on until the picture was done: gigabytes of memory, and its port, which the engine of the app opened again needs.
- **After the review.** A reply stopped while it waited still threw the other chat's model out of memory at its turn, and the Models sheet named the model it had not loaded; two models of one engine now wait for each other as two engines do. A call that came while the app closed took the image engine's Stop back. An inch mark (27") ended a quote in „…“. Tests: `tests/unit/stopwaits722.test.js`, `ClosedWhileDrawingTest`, `speech.test.js`.

Not looked at again: the ElevenLabs tools page (`elevenstudio-ui.js`), most of `loras-ui.js`, the picture history, lending to another phone, the C++ side; real models, voices and a phone.
