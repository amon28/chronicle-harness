# 03. Models, providers, usage and context
Tested: 24 December 2026, on the app as of decision 649 (the code lines named below are of that day). What stands under Findings was fixed in decision 650; “odd” rows are as they were, unless they say fixed. Gone through again on 28 December 2026 (decision 715): rows 41 on and F11 on, all fixed there.

Files: src/api.js, src/anthropic.js, src/responses.js, src/models.js, src/modelcaps.js, src/transient.js, src/toolids.js, src/wholejobs.js, src/contexterror.js, src/usage.js, src/compactat.js, src/foldcontext.js, src/memory.js, src/chatmodel.js, src/store.js, src/errorlog.js, src/agentkeys.js, src/lanengine.js, src/app/engine.js, src/app/settings.js, src/app/composer.js, src/app/keys-ui.js, src/app/lanengine-ui.js, src/app/learn-ui.js, src/app/info.js

## What each thing does
| Control | Where | What it does |
|---|---|---|
| `#model-btn` | header | Shows the chat's model (and preset name); title says why. Opens the picker, asks the lists again. A dot marks new models. |
| Close (×) | `#model-sheet` | Closes the picker. |
| `#model-search` | picker | Filters rows by name or id while typing; emptied on each open. |
| Filter chips | picker | All, ★ Favorites, Local, Claude, one per own endpoint and Zen, agents, Free, New, Vision, Reasoning, with counts. The chip stays chosen between opens. |
| ☆ / ★ on a row | picker | Favourite on/off, without picking (`favModels`). |
| 👁 on a row | picker | Says the model sees pictures or not; second tap goes back to the list's word (`visionOverride`). |
| Model row | picker | Picks it. In a chat whose preset, character or folder decides: this chat only (`conv.modelPin`). Else the app-wide model. |
| On-device models `#model-local-manage`, Let it go | picker › Local | Opens the Models sheet; frees the loaded model. |
| 🧠 `#effort-btn` | message box | Thinking level for the model, in every chat. A preset's level wins in its roleplays (offers to edit the preset). |
| `#ocg-box` and its summary row | Account & models | Folds the OpenCode Go card; open by itself with no key; summary says what is set. |
| `#api-key` | Go card | The Go key (Keystore on Android). Models and meters are read again on leaving the field. |
| `#toggle-key` | Go card | Show / Hide the key. See F7. |
| `#test-conn` | Go card | Sends "Reply with just: ok" to the SELECTED model and shows the answer (F5). |
| `#workspace-id` | Go card | Console workspace id for the meters; a pasted `console/<id>` URL is cut to the id. |
| `#pref-zenfree` | Go card | Adds Zen's free models to the picker. |
| `#open-models-2` | Account & models | Opens on-device models. |
| `#open-providers` | Account & models | Opens the endpoints sheet. |
| `#cc-box`, its summary row, More about this (×3) | Claude Code card | Folds the card; the ⓘ bubbles explain install, idle compaction, auto memory. |
| `#cc-install`, `#cc-terminal`, `#cc-recheck` | Claude Code card | Install in Linux, open the terminal, check again. |
| `#cc-cwd`, `#cc-start`, `#cc-stop`, `#cc-chat` | Claude Code card | Folder, start, stop, new chat. |
| `#cc-card-usage`, `#cc-mem` | Claude Code card | Show plan usage; check memory use. |
| `#cc-idle-agent`, `#cc-idle-rp`, `#cc-automem` | Claude Code card | Idle compaction for agent chats / roleplays; Claude's own memory notes. |
| `#agy-box`, its summary row, More about this (×2) | Antigravity card | Folds the card; explanations. |
| `#agy-install`, `#agy-terminal`, `#agy-recheck`, `#agy-start`, `#agy-stop`, `#agy-chat` | Antigravity card | Install, terminal, check, start, stop, new chat. |
| `#agy-compact`, `#pref-agy-persona`, `#pref-agy-jobs` | Antigravity card | When it summarizes; persona in its system prompt; allow background jobs on it. |
| `#codex-box`, its summary row, More about this | Codex card | Folds the card; explanation. |
| `#codex-install`, `#codex-terminal`, `#codex-recheck`, `#codex-start`, `#codex-stop`, `#codex-chat` | Codex card | Same as above for Codex. |
| `#codex-compact`, `#codex-memories`, `#pref-codex-jobs` | Codex card | Its auto-compact point; its memory notes; background jobs on it. |
| `#pref-fallback` | All models | Model that takes over after retries / waits fail, for the rest of that reply. A removed one stays listed "(not available now)". |
| `#learned-forget` | All models | Forgets context limits learned from "too long" errors (only those, not dropped parameters). |
| `#proxy-url` | Account & models | Web/iPhone only: proxy for OpenCode Go. |
| Close, More about this | `#prov-sheet` | Closes; explains endpoints and Kind of API. |
| `#prov-add-chub`, `#prov-add-anthropic`, `#prov-add-custom` | endpoints | New endpoint form with that preset. |
| Row switch, ✏ | endpoints list | Endpoint on/off; edit. Rows also show DeepSeek balance or Claude spend. |
| `#pv-name`, `#pv-url`, `#pv-key`, `#pv-admin`, `#pv-auth`, `#pv-via`, `#pv-api`, `#pv-models`, `#pv-context`, `#pv-maxtok`, `#pv-tools`, `#pv-vision` | endpoint form | Name, base URL, key, Claude Admin key (spend), auth header, WebView or app network, Auto/Chat/Responses, typed model names, context, max reply, tools, pictures. |
| `#pv-save` | form | Saves at once, reads models after. A new URL forgets what Auto found. |
| `#pv-test` | form | Reads the model list and sends a small chat request with the unsaved values. |
| `#pv-back`, `#pv-delete` | form | Back (asks if changed); Remove (asks). |
| `#open-usage`, drawer History | Data › Usage | Opens the usage sheet. |
| Close, More about this, tiles, chart | `#usage-sheet` | Today / 7 / 30 days tokens, requests, list price; 14-day chart. |
| Source rows, chat rows, model rows | usage | Where tokens went; busiest chats (tap opens; locked chats show their lock name); per model. |
| `#uh-budget` | usage | Daily token budget: one warning a day; proactive messages stop. |
| `#uh-run-usd`, `#uh-run-m` | usage | Limit for one reply, checked between tool steps (F3). Resume/Continue on the paused row. |
| `#uh-clear` | usage | Clears the history (asks). |
| `#open-keys`, `#keys-list` row and switch, `#key-add` | Connections | Keys for agents: list, edit, on/off, new. |
| Close, `#key-kind`, `#key-name`, `#key-host`, `#key-how`, `#key-header`, `#key-user`, `#key-value`, `#key-show`, `#key-note`, `#key-ask`, `#key-agents` | `#key-sheet` | API key, password or Linux variable; where it may go; value (never shown again; empty keeps it); ask first; also for agents in Linux. |
| `#key-save`, `#key-delete` | key form | Checks and saves; deletes after asking. Closing without Save tells a waiting agent "no". |
| `#od-lan-use` → Close, `#odl-host`, `#odl-code`, `#odl-go`, `#odl-forget` | `#od-lan-sheet` | Use another phone's image engine: private IPv4 (and port), 10-letter code; Connect pairs on this Wi-Fi; Forget goes back to this phone. |
| `#od-engine` | Image tab | Made on this phone / the other one. |
| `/compact [what to keep]` | slash command | Folds all but the last messages now (style from Settings › Chats; roleplays always by model). |
| `/goal` | slash command | Sets a goal that keeps the agent going (counts against the reply limit, F3). |
| Continue, Resume, Retry, Retry with another model | under a reply | Extend a cut reply; go on from finished tool steps; ask again; other model for this one. |
| Automatic (no button) | sending | Retries (2) on 5xx/network, waits for short 429s and for the network, fallback model, parameter a server refuses is dropped for good, tool results as text for a week when refused, too-long request rebuilt, auto-compaction, stale results stubbed, cache marks for Claude. |

## Tried to break
| # | Feature | What was tried | Result | How we know |
|---|---|---|---|---|
| 1 | /compact, on-device chat | compact a chat on a phone model | BROKE, fixed (F1) | tried here `models650.spec.js` |
| 2 | memory learning, on-device chat | one message with learning on | BROKE, fixed (F2) | tried here `models650.spec.js` |
| 3 | story memory, scene tracker on a phone model | read which model they use | odd: a cloud Flash model with "fast model" (the ⓘ says so) | read `src/app/engine.js:5749,5942` |
| 4 | reply limit + goal | goal, model answers in words only, 2M tokens a request, limit 1M | BROKE, fixed (F3): 4 requests | tried here |
| 5 | reply limit + auto-continue | cut reply over the limit | BROKE, fixed (F3): 3 requests | tried here |
| 6 | reply limit in tool steps | pause, Continue, no limit | held | test `runlimit630.spec.js:14,31,46` |
| 7 | reply limit $ on a model without a price | | odd: only tokens count (the hint says so) | read `index.html` usage sheet |
| 8 | key echoed in a 401 | server repeats the key | BROKE, fixed (F4) | tried here |
| 9 | keys in backups | | held | test `backupsecrets.test.js`, `store-secrets.test.js` |
| 10 | Test connection | Go key wrong, own-endpoint model selected | BROKE, fixed (F5) | tried here |
| 11 | compaction cut off | summary stream ends early, style Summary | BROKE, fixed (F6) | tried here |
| 12 | compaction answer empty, default style | stream with only [DONE] | held: the record alone is kept (toast says "summary") | tried here |
| 13 | compaction after leaving / Stop | | held | test `compact.spec.js:24` |
| 14 | stream cut inside tool arguments | half a `write_file` call, no finish | held: not run, model told it was cut | tried here |
| 15 | stream cut after the tool name | empty arguments | held: refused, missing fields | tried here |
| 16 | error object in a 200 answer | words, error, more words | held: words kept, error shown, later words dropped | tried here |
| 17 | cut inside a multi-byte character | | held (decoder streams; native side not checked) | read `src/api.js` (TextDecoder stream) |
| 18 | cut inside thinking / lost connection | | held | test `longrun627.spec.js:46`, `cutoff.spec.js:35` |
| 19 | usage numbers as text | `"1000"` | BROKE, fixed (F10): 2000 tokens shown as 10M, $14 | tried here `models650.test.js` |
| 20 | 429, 520, overload, empty reply, fallback | | held | test `flaky.spec.js`, `longrun627.spec.js:15,26,34`, `ratelimitnote.spec.js` |
| 21 | endpoint removed, its model still selected | | held: switched to another model | tried here |
| 22 | two endpoints, same model id | | held for routing; odd: the header shows only the bare name | tried here |
| 23 | endpoint switched off, chat pinned to it | | odd: chat falls back to the app model; a background job with no Flash model could still use the switched-off endpoint | read `src/api.js` routeOf, `src/memory.js:31` |
| 24 | endpoint moved to another server | dropped parameters, learned limits, tools-as-text | fixed (709); was odd: only the Auto API kind is forgotten; dropped parameters (e.g. 🧠 level) have no way back (`forgetUnsupported` has no caller) | read `src/api.js:619-630`, `src/app/settings.js:1057` |
| 25 | learned limit label | model id ending `:free` | fixed (709); was odd: "free 8K" | tried here |
| 26 | key deleted or endpoint removed mid-reply | | held: next step is refused with a plain message | read `src/api.js` streamChatOnce |
| 27 | Test, then edit another endpoint | slow server | BROKE, fixed (F8) | tried here |
| 28 | endpoint form numbers | negative Max reply / context | fixed (650); was odd: -5 is sent as max_tokens and every request fails; no check | read `src/app/settings.js:1005-1025` |
| 29 | Show key, reopen Settings | | BROKE, fixed (F7) | tried here |
| 30 | workspace id | pasted URL without `console/` | fixed (709); was odd: saved as "https:" | read `src/app/settings.js:388` |
| 31 | reply limit typed "0,5" (English locale browser) | | fixed (650); was odd: the comma is dropped, becomes 5 ($5 not $0.50). Comma-locale phone not tried | tried here |
| 32 | daily budget raised after the warning | | fixed (709); was odd: no second warning that day | read `src/app/engine.js:1920` |
| 33 | picker: favourites, chips, pin, effort per chat | | held | test `favorites.spec.js`, `chatmodel.spec.js`, `modeseparate.spec.js` |
| 34 | model list fails at start | | held | test `modelsfail.spec.js` |
| 35 | Responses / Anthropic / refused stream_options, min_p, tool role | | held | test `responses.spec.js`, `anthropic.spec.js`, `ownendpoint.spec.js`, `flattools.spec.js` |
| 36 | too long for the model | | held | test `contexterror.spec.js`, `provctx.spec.js` |
| 37 | agent keys: validation, closing the form, password field only | | held | test `agentkeys597.spec.js` |
| 38 | another phone: a name instead of an address, wrong code | | held | test `ondevice.spec.js` (about line 1990) |
| 39 | another phone: Forget while connecting | | BROKE, fixed (F9) | tried here |
| 40 | Claude Code / Antigravity / Codex cards | | not tried (areas 04, 05) | |
| 41 | a chat with a picture | go on with a model that reads text only | BROKE, fixed (F11) | test `models715.spec.js` |
| 42 | Continue | the server refuses it, it breaks off, or Stop | BROKE, fixed (F12) | test `models715.spec.js` |
| 43 | Mistral thinking models | `content` as a list of parts | BROKE, fixed (F13) | test `providers715.test.js` |
| 44 | two tool calls in one step | both with index 0 | BROKE, fixed (F13) | test `providers715.test.js` |
| 45 | Gemini 3 with tools | its signature in the next step, also for a helper | BROKE, fixed (F13) | tests `providers715.test.js`, `models715.spec.js` |
| 46 | an error with a number inside a 200 | OpenRouter 502, OpenAI server_error; the key in it | BROKE, fixed (F13) | test `providers715.test.js` |
| 47 | another model's tool-call ids | Kimi's to Claude, any to Mistral | BROKE, fixed (F14) | test `providers715.test.js` |
| 48 | an endpoint's Max reply | a model that refuses `max_tokens` | BROKE, fixed (F15) | test `providers715.test.js` |
| 49 | too long for the model | the words of llama.cpp, LM Studio, Kimi, GLM, Grok | BROKE, fixed (F16) | test `providers715.test.js` |
| 50 | jobs behind the chat | answer cut at its length, or the connection ended: story memory, scene sheet, /polish, Correct, card field, persona prompt, stage, translations | BROKE, fixed (F17) | tests `models715.spec.js`, `story619.spec.js`, `transcribe.spec.js` |
| 51 | an endpoint's key changed | next message while its model list is slow | BROKE, fixed (F18) | test `models715.spec.js` |
| 52 | an endpoint removed | its model in the kept list after a restart | BROKE, fixed (F18) | test `providers715.test.js` |
| 53 | two endpoints on the Responses API | change between them in one chat | BROKE, fixed (F19) | test `models715.spec.js` |
| 54 | token counts as text | a reply with two steps (F10 had only the totals) | BROKE, fixed (F20) | test `models715.spec.js` |
| 55 | the stream itself | empty chunks, last event without a blank line, JSON in place of a stream | held | read `src/api.js` sseParser |
| 56 | 429 for the whole day | does it go to the fallback model | odd: no, it says so and stops | read `src/transient.js` rateWait |
| 57 | story memory, scene sheet | an answer that never fits, over many replies | BROKE in the first repair of F17, fixed: three tries, then the new whole lines under the old memory, or nothing more | tests `models715.spec.js`, `wholejobs715.test.js` |
| 58 | jobs behind the chat | an endpoint with a short context that refuses input + max_tokens; a list that names the wrong context | BROKE in the first repair of F17, fixed | tests `wholejobs715.test.js`, `models715.spec.js` |
| 59 | jobs behind the chat | an endpoint that never says how an answer ended | BROKE in the first repair of F17, fixed | tests `wholejobs715.test.js`, `models715.spec.js` |
| 60 | a picture on an own endpoint | its list says nothing of pictures and Vision is off; it refuses them | BROKE in the first repair of F11, fixed: sent, and named only after a refusal | test `models715.spec.js` |
| 61 | Gemini 3 takes over in the middle of a reply | calls another model made have no signature | BROKE, fixed (F13) | test `wholejobs715.test.js` |
| 62 | a picture a seeing model refuses | "Unable to process input image", GIF, SVG, more than one, a 503 | BROKE in the first repair of F11, fixed: the error is shown and nothing is learned | tests `wholejobs715.test.js`, `models715.spec.js` |

## Findings
### F1. Compacting a chat on an on-device model sends the whole conversation to a server.
**Fixed (decision 650).**

Severity: high (private words leak). Steps: pick a phone model, chat, `/compact` (auto-compaction takes the same path). Expected: the phone model writes the summary, or the record alone is used. Actual: the transcript goes to `deepseek-v4.1-flash`. Cause: `src/app/engine.js:6203` `pickLearnModel(state.models, 'auto', …)` with no `isLocalModel` check; a long reply's folding has one (`engine.js:3633`) and `/learn` too (`learn-ui.js:57`). Fix: when the chat's model is local, write with it (or structured only). The same line sends an own-endpoint chat to OpenCode (read only). Test: `models650.spec.js` "compacting it sends nothing to a server". Confirmed.

### F2. Memory learning sends an on-device chat's messages to a server.
**Fixed (decision 650).**

Severity: high (private words leak). Learning is on by default, model "Auto". Steps: phone model, send one message (learnEvery 1 in the test; 3 by default). Actual: request to `deepseek-v4.1-flash` with the words. Cause: `engine.js:6001` `learnModels` → `memory.js:31`. The learning ⓘ names DeepSeek, so this may be intended; but Account says phone models are "offline, private", and `/learn` keeps local chats local. Fix: for a local chat on Auto, learn with that model (as `learn-ui.js:57`), or say plainly that it goes out. Test: `models650.spec.js` "memory learning … sends nothing to a server". Confirmed (the behaviour); owner to decide.

### F3. The limit for one reply is passed by goal reminders and by auto-continue.
**Fixed (decision 650).**

Severity: high (money/limit spent; bounded to a few requests). Steps: limit 1M tokens; (a) `/goal` with a model that answers without tools; (b) a reply cut at its length. Expected: pause. Actual: (a) 4 requests, (b) 3, no pause note. Cause: the limit is read only after a tool step (`engine.js:4255`); the goal nudge (`:3865`), stop-hook, code-check, to-do and work-check `continue`s come before it, and auto-continue (`:4314`) never asks. Fix: check `passed()` before each of these. Tests: "also holds for a goal…", "also holds for the automatic continue…". Confirmed (goal, auto-continue); the other `continue`s suspected.

### F4. A server that repeats the API key in its error gets it saved in the chat and the error log.
**Fixed (decision 650).**

Severity: medium (needs such a server, e.g. some proxies). Actual: the full key is on screen, in the stored reply (so in exports) and in `ocm.errlog`. Cause: `describeError` in `src/api.js` passes the text on; `errorlog.js:53` `scrub` only knows `sk-…`, GitHub, JWT, `Bearer`. Fix: replace every configured key (providers, admin, Go) in error text before it is shown or logged. Test: "the key is not kept in the chat or the error log". Confirmed.

### F5. "Test connection" under the OpenCode Go key tests whatever model is selected, not the key.
**Fixed (decision 650).**

Severity: medium. Steps: wrong Go key, an endpoint's (or phone, or Claude) model selected, Test connection. Actual: "✓ Connected" from the other provider. Cause: `src/app/settings.js:562` uses `state.settings.model`. Fix: use a Go model from the list (or `glm-5.3-flash`). Test: "tests that key…". Confirmed.

### F6. With style "Summary", a summary cut off half way replaces the earlier messages.
**Fixed (decision 650).**

Severity: medium (the model loses the chat's start; messages stay in the chat). Not the default style; roleplays are not compacted. Steps: compact while the summary stream ends without a finish reason (same for finish "length"). Actual: "The user wants" is the whole memory. Cause: `engine.js:6221` `onDone: () => resolve(out.trim())` ignores the reason. Fix: treat `incomplete`/`length` as failed. Test: "half a summary does not replace…". Confirmed.

### F7. The Go key stays readable after Settings is closed and opened again.
**Fixed (decision 650).**

Severity: low. Cause: nothing sets `#api-key` back to `password` (`settings.js:378`, `fillSettingsForm`). Fix: reset type and button label on fill. Test: "a key shown with “Show”…". Confirmed.

### F8. A slow endpoint Test writes its result on another endpoint's form.
**Fixed (decision 650).**

Severity: low. Steps: Test A, Back, edit B. Actual: B shows "replied: “from the slow one”". Cause: `settings.js:1031-1055` writes `#pv-status` with no check that the form is still A's; the test also holds draft routes until it ends. Fix: drop the answer when `provDraft` changed. Test: "a late Test result…". Confirmed.

### F9. "Forget it" pressed while another phone is being connected is undone by the late answer.
**Fixed (decision 650).**

Severity: low. Cause: `src/app/lanengine-ui.js:175-185` saves the pairing with no cancel check. Fix: a sequence number that Forget and closing raise. Test: "“Forget it” while it connects…". Confirmed (stand-in plugin).

### F10. Token counts sent as text are glued together.
**Fixed (decision 650).**

Severity: low (only a non-standard server). Actual: two replies of 1000 tokens show as 10M and $14, which would also trip the budget and reply limit. Cause: `src/usage.js` `tokensOf` / `addTokens` do not turn values into numbers (`engine.js:3074` too). Fix: `Number(x) || 0`. Test: `tests/unit/models650.test.js`. Confirmed.

### F11. A chat with a picture stops when its model is changed to one that reads text only.
**Fixed (decision 715).**

Severity: high. Actual: every message from then on failed with HTTP 400 (unknown variant `image_url`). Fix: `apiMessages` in `src/app/engine.js` sends such a model a note in place of the picture; `view_images` still describes it where a model that sees is there. Said once per chat and model. A model whose list says nothing of pictures gets them until it refuses.

### F12. Continue that does not get through leaves a cut reply looking finished.
**Fixed (decision 715).**

Severity: medium. Actual: the mark and the Continue button were gone, and going on by itself tried again. Fix: the mark comes back. `continueIn` in `src/app/engine.js`.

### F13. What some providers stream is misread.
**Fixed (decision 715).**

Severity: high for who uses them. Actual: Mistral's thinking models: "[object Object]". Two calls with index 0: one call "read_fileread_file". Gemini 3: the second step of a reply with tools refused. An error with a number after the answer began: not tried again. Fix: `src/api.js`, `src/responses.js`, `src/transient.js` (`streamErrorText`), `src/subagent.js`. Seen with stand-in servers, not the real ones.

### F14. A chat that used tools cannot go on with Claude or Mistral.
**Fixed (decision 715).**

Severity: high. Actual: the ids another model gave its calls are refused in every request. Fix: `src/toolids.js` rewrites them in the request only; the same chat always gives the same ids.

### F15. An endpoint's Max reply cannot be dropped.
**Fixed (decision 715).**

Severity: medium. Actual: a model that refuses `max_tokens` failed each time. Fix: left out for that model, as other refused parameters are.

### F16. "Too long" is not understood from five kinds of server.
**Fixed (decision 715).**

Severity: medium. Actual: the reply ended with the error; nothing was made shorter and no limit was learned. Fix: `src/contexterror.js`.

### F17. Half an answer takes the place of what was there.
**Fixed (decision 715).**

Severity: high. Actual: the story memory of a roleplay became its first line; half a translation went to the character or was spoken aloud. Fix: `cutOff` in `src/transient.js`, asked by each of these jobs. What was there stays; a job started by hand says why. These jobs ask for up to 4000 tokens (2048 on a phone model) where Max reply is shorter and the context has the room (`src/wholejobs.js`). A story memory cut off by its length three times stays as it is, with the new whole lines under it (up to 4000 characters); else it is not asked for again by itself. Lost connections only make it wait.

### F18. An endpoint's old key, or OpenCode, is asked.
**Fixed (decision 715).**

Severity: high (a removed endpoint's chat went to another company with the Go key). Actual: after Save the old key was used until the model list had come; after a restart a removed endpoint's model was sent to OpenCode. Fix: `src/app/settings.js`, `routeOf` in `src/api.js`.

### F19. Sealed reasoning goes to a model that cannot read it.
**Fixed (decision 715).**

Severity: medium. Actual: it was refused, and the new model then went without its own for a week. Fix: only reasoning of the same model is sent back. `src/app/engine.js`.

### F20. Token counts sent as text stand one after the other under a reply.
**Fixed (decision 715).**

Severity: low. Actual: "10001000" for two steps of 1000. Fix: made numbers where they arrive. `src/api.js`.

## Not covered
- Native streaming (GoStream), Keystore, real providers, real rate limits and meters: need a phone and accounts.
- The phone's model server for programs (`#od-api`, on-device models sheet) and lending this phone's image engine: not tried.
- Claude Code / Antigravity / Codex cards: listed, not exercised.
- Go usage meter drawing, planned resume after a usage limit, DeepSeek balance, Claude spend: existing tests only, not run.
- Small screen with xl text and light theme for these sheets; usage day sums across a DST change.
- The existing tests named above were read by title, not run.
