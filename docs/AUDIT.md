# The audit: what every feature does, and how it breaks

On 24 December 2026 every button, field, switch, command and tool of the app (as of decision 649) was gone through: what it does was written down, then it was tried to break. Twelve areas, one page each. **Read the page of an area before testing it again**: it says what was tried, what held, what broke and how we know.

| Area | Things listed | Rows of tries | Found | Of these serious |
|---|---|---|---|---|
| [01 The chat screen](audit/01-chat-screen.md) | 56 | 30 | 10 | 0 |
| [02 The chat list and your data](audit/02-chat-list-and-data.md) | 50 | 42 | 12 | 5 |
| [03 Models, providers, usage, context](audit/03-models-and-providers.md) | 53 | 40 | 10 | 3 |
| [04 Claude Code](audit/04-claude-code.md) | 66 | 28 | 12 | 6 |
| [05 Codex, Antigravity, PC agents, MCP, keys, packs](audit/05-other-agents-and-mcp.md) | 70 | 39 | 10 | 2 |
| [06 Personas, memory, skills](audit/06-personas-memory-skills.md) | 87 | 37 | 10 | 2 |
| [07 Roleplay](audit/07-roleplay.md) | 58 | 43 | 10 | 1 |
| [08 The assistant's tools, files, Git](audit/08-agent-tools-and-git.md) | 274 | 58 | 19 | 7 |
| [09 Browser, PC, phone](audit/09-browser-pc-phone.md) | 58 | 57 | 20 | 3 |
| [10 Linux, files, logs](audit/10-linux-storage-logs.md) | 42 | 22 | 8 | 4 |
| [11 Models on the phone, pictures, speech](audit/11-on-device-images-speech.md) | 88 | 33 | 10 | 2 |
| [12 Mods, settings, look](audit/12-mods-settings-look.md) | 59 | 47 | 14 | 2 |
| **All** | **961** | **476** | **145** | **37** |

All 145 findings were fixed in decision 650, nearly all with a test that failed before (the files with `650` in their name in `tests/unit` and `tests/e2e`). A row of the first column can hold several buttons.

Looked at again since then: the phone's own voices (655 to 661) in decision 662, 14 findings, all fixed, at the end of page 11.

## What was not tested
- **Nothing on a real phone.** Android's own side (camera, microphone, notifications, widgets, on-device engines, background work) was read or played by stand-ins. `docs/DEVICE-TESTS.md` is the list for the phone.
- No real models or accounts: Claude Code, Codex, Antigravity, GitHub, MCP servers and PCs were stand-ins.
- Small screens with the largest text and the light theme: only in part. The end of each page says what its area leaves open.
- Rows marked “odd” work, but not as you might think. They were left as they are, unless the row says fixed.

## Testing again
```
node scripts/audit-stale.mjs             # which areas changed since they were tested, in which files, and new buttons on no page
node scripts/audit-stale.mjs --mark 07   # after testing area 07 again
```
1. Run the first command. An area that is “unchanged” needs nothing.
2. For a changed area, read what changed and test only the features it touches. The big files (`src/app/engine.js`, `src/style.css`) belong to many areas: look at the changed lines, not at the name.
3. Put new buttons, tries and findings in the area's page. A finding gets a test that fails first, then the fix.
4. Mark the area and commit `docs/audit/tested.json` with it.
