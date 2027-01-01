# Chronicle

Chronicle is an Android app for chatting with AI models, roleplaying with characters, and running an AI agent on your phone: it can search the web, read and write files, run Python and Linux commands, use MCP servers and drive a browser.

It is a personal, unofficial project. It is not affiliated with Anthropic, Google, OpenCode or any model provider.

## Why I made it

Chronicle is a personal project of mine: a harness I can use far away from my PC. I have already done a lot with it:
modding my router, building a web page for the router, and using an agent to reach my PC remotely.

## Built with Claude

Almost all of this code was written by **Claude** (Anthropic's AI model), working through **Claude Code**, with a person deciding what to build, testing it on a real phone and reporting what broke. The design notes in [`docs/DECISIONS.md`](docs/DECISIONS.md) are the record of that work. Expect the strengths and weaknesses that come with it: a lot was built quickly and is covered by automated tests, but not every feature has been tried on every phone.

The app can also *use* Claude:

- **With an Anthropic API key**, Claude models run inside Chronicle's own agent, billed to that key.
- **With Claude Code**, installed in the app's built-in Linux and signed in with your own Claude account, Chronicle can hand coding work to it. Chronicle never reads or copies Claude Code's sign-in.

**Google Antigravity** and **OpenAI Codex** work the same way: the official, unmodified CLI in the built-in Linux, signed in by you, driven over the Agent Client Protocol.

You don't need Claude at all: any OpenAI-compatible provider works, and the app started out around [OpenCode Go](https://opencode.ai).

## What's new

**1 January 2027:** an agent that uses the browser leaves your keyboard alone, and its taps land in the right place while you type.

**30 December 2026:** a second copy of your chats that comes back by itself, a warning before the phone is too full, the Voice Studio, outfits in roleplay, your computer on the USB cable, and backups on your computer. [`CHANGELOG.md`](CHANGELOG.md) has this and every earlier version in plain words.

## What it does

**Chat.** Any model from OpenCode Go/Zen, OpenRouter, DeepSeek, Anthropic, a local server or another OpenAI-compatible endpoint. Streaming replies, Markdown, code boxes, math and diagrams. Swipes and branches, editing, automatic summaries for long chats, a usage and cost view. Personas with their own prompt, picture, model and tools.

**Roleplay.** Character cards (PNG/JSON/CHARX, V1–V3) and lorebooks, with SillyTavern-style prompt building: author's notes, world info at depth, chat variables, group chats, story memory and impersonation. Pictures in the story, with outfits that follow it, and as often as you like.

**Agent.** Tools you switch on per chat or per persona:

- web search and page reading
- a per-chat workspace with file tools
- a Python sandbox, and a full Linux (Debian, via proot) with a shell and background jobs
- MCP servers, including sign-in and a registry browser
- a browser it drives like Playwright, which hands the page to you for sign-ins
- files on your computer: folders you share with a small script (`scripts/pc-files.py`), read-only unless you allow saving; over Wi-Fi or the USB cable, which can also give the computer the phone's internet
- the phone's calendar, contacts, places and notifications, each asking first
- helper agents on cheaper models
- API keys and passwords it can use without seeing them, each only for the addresses you name
- type and lint errors after its edits, your GitHub Actions runs followed, and a timeline of every step with replay from any of them
- plan mode, hooks, `AGENTS.md`/`CLAUDE.md` project instructions, undo and rewind

**Mods and stages.** Small sandboxed scripts add buttons, panels, commands and services to the app, and a stage gives a roleplay its own live screen. Agents can write them; you see the code and its permissions before anything is installed.

**Voice.** Speech to text on the phone, hands-free conversations, voices from the phone, NeuTTS (made on the phone, also in a voice cloned from a recording) or ElevenLabs, and sound files with a playable waveform. Live captions of what the phone plays, translated if you like. The Voice Studio turns text into speech and, with your own ElevenLabs account, changes voices, dubs, cleans up recordings and makes sounds and music.

**Models on the phone.** Chat models that run offline: any GGUF from Hugging Face on llama.cpp (on the CPU or the Adreno GPU) and LiteRT-LM models, with tools, thinking and a speed line under each reply.

**Pictures on the phone.** The Image Studio makes pictures with no server and no account:

- local-dream's engines (SD 1.5, SDXL, Z-Image Turbo, FLUX Klein, Qwen Image and others) on the NPU, GPU or CPU: start from a picture, paint what to change, 4× upscaling, your own SD 1.5 models with LoRAs;
- Anima Turbo (anime) on the app's own engine for the Snapdragon 8 Elite's NPU, with models you build on a PC (NovaAnime, JANIMA): CFG, ER-SDE and other samplers, a picture's layout to follow, and **LoRAs added on the phone** – up to four at once, at the strength you choose, with their trigger words read from the file. A ready-made NovaAnime build is [on Hugging Face](https://huggingface.co/Amon28/novaanime-v3-turbo-8elite-lora) and in the app's download list;
- saved prompts, a picture history, settings pasted as text, and any chat model can ask for a picture.

**Your data.** Everything stays on your phone. API keys are kept in the Android Keystore. Backup and restore make one zip, and "Export everything" also carries keys, git histories and the Linux home folder, so you can move to another phone. Automatic backups can also go to your computer, and “Check a backup” says whether one is complete. The app keeps a second copy of your chats and settings in case Android deletes them on a nearly full phone; keep at least 2 GB free all the same.

**Not everything was tried on a phone.** Some parts were only tested on a computer, among them the Voice Studio, chats coming back after a real loss, and the warning about a full phone. The end of [`docs/FEATURES.md`](docs/FEATURES.md) lists them.

The full feature list is in [`docs/FEATURES.md`](docs/FEATURES.md).

## Screenshots

| Chat | Agent with tools | Roleplay |
| --- | --- | --- |
| <img src="docs/screenshots/chat.png" width="250" alt="A chat with an assistant: a travel plan with headings, lists and a table"> | <img src="docs/screenshots/agent.png" width="250" alt="The Coder persona reading a CSV, running Python and writing a file, with each step shown"> | <img src="docs/screenshots/roleplay.png" width="250" alt="A roleplay with a character card: actions in italics, dialogue in colour"> |

| Chat list | Models | Settings |
| --- | --- | --- |
| <img src="docs/screenshots/chats.png" width="250" alt="The side list of chats with roleplay tab and usage meters"> | <img src="docs/screenshots/models.png" width="250" alt="The model picker with prices, context sizes and filters"> | <img src="docs/screenshots/settings.png" width="250" alt="The Settings page"> |

The pictures are made from the app itself with made-up chats (`SCREENSHOTS=1 npx playwright test tests/e2e/screenshots.spec.js`).

### Pictures made on the phone

| With a LoRA added on the phone | Without a LoRA |
| --- | --- |
| <img src="docs/screenshots/studio-lora.jpg" width="270" alt="The Image Studio showing a red-haired anime girl in a blue uniform, with the time each step took and the LoRA used"> | <img src="docs/screenshots/studio-rooftop.jpg" width="270" alt="The Image Studio showing an anime girl on a rooftop at dusk, with the time each step took"> |
| 768 × 768 in 25 s: 8 steps, CFG 1, one character LoRA (FiaRuud) | 768 × 768 in 30 s: 8 steps, CFG 3 on the first 6 |

Both are the Image Studio on a 12 GB Snapdragon 8 Elite phone's NPU, with the
[NovaAnime v3 Turbo build](https://huggingface.co/Amon28/novaanime-v3-turbo-8elite-lora) from Hugging Face. That build
works only in Chronicle and only on the Snapdragon 8 Elite. Other chips need their own build, which takes hours on a PC,
and the model card says how to make one. It is about 5 GB. On a phone with 12 GB of memory, 768 × 768 runs smoothly;
1024 × 1024 works, but the phone may lag while it draws.

<img src="docs/screenshots/novaanime-1024x576.png" width="540" alt="A pink-haired anime girl in a white jacket and blue skirt, winking and smiling, sitting on a sofa by a sunny window">

Made in the Image Studio on a Snapdragon 8 Elite phone's NPU with the NovaAnime build: 1024 × 576, 8 steps, CFG 1. The PNG carries its prompt and settings, so the Image Studio can take them back in. Anima's weights are under a non-commercial licence.

## Install

1. Open the [latest release](https://github.com/amon28/chronicle-harness/releases/tag/latest) on your Android phone and tap **chronicle.apk**.
2. Allow installing from your browser when Android asks, then **Install**.
3. Open Chronicle, add an API key in **Settings › Account & models**, pick a model and start a chat.

Updates install over the old version and keep your chats, as long as every build is signed with the same key (see below).

### "Blocked by Play Protect" / "this app may steal your data"

On some phones Android refuses to install Chronicle, or warns that it could steal data. This is Google Play Protect's **enhanced fraud protection**, which is on by default in several countries (among them the Philippines, India, Brazil, Thailand, Singapore and Malaysia). It blocks any app installed from outside the Play Store – a browser, a file manager, a chat app – that *declares* one of these permissions:

- reading or receiving SMS (Chronicle asks for **read SMS**, for the optional "read my texts" tool)
- reading notifications (Chronicle has a **notification listener**, for the optional "read my notifications" tool)
- accessibility services

The check only looks at the list of permissions in the app, not at what the app does with them. Chronicle keeps your data on your phone and these two tools only work after you switch them on and Android asks you, but Play Protect cannot know that. It's the same block any app with these permissions gets.

What you can do:

- **Install it anyway:** open the Play Store › your profile › Play Protect › ⚙ and turn off "Scan apps with Play Protect" for the install, then turn it back on. Or install from a computer with `adb install chronicle.apk` (not covered by this check).
- **Build it without those permissions** if you don't need texts or notifications: remove `READ_SMS` and the `NotifyListener` service from `android/app/src/main/AndroidManifest.xml` and build it yourself (see below). The rest of the app works the same.

Google is also bringing in **developer verification** (from September 2026 in Brazil, Indonesia, Singapore and Thailand, worldwide in 2027): apps on certified phones must come from a verified developer, or be installed through an extra "advanced" step. Read Google's [developer verification guide](https://support.google.com/android-developer-console/answer/16561738) and the [announcement](https://android-developers.googleblog.com/2026/03/android-developer-verification.html) for what that means for installing apps from GitHub.

## Build it yourself

```bash
npm install
npm run dev            # the web version at http://localhost:5173
npm run android:apk    # Android build → android/app/build/outputs/apk/release/
```

The Android build needs JDK 25 and the Android SDK. [`docs/DEV.md`](docs/DEV.md) has the setup and a fast build-and-install loop.

### Signing (so updates install over each other)

```bash
keytool -genkeypair -keystore release.keystore -alias chronicle -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Chronicle"
base64 -w0 release.keystore
```

In the repo's **Settings › Secrets and variables › Actions**, add:
- `OCM_KEYSTORE_BASE64`: the base64 text from the second command
- `OCM_KEYSTORE_PASSWORD`
- `OCM_KEY_ALIAS`: only if your key's alias isn't `chronicle`

Keep `release.keystore` out of git. Without these secrets, CI signs with a throwaway key and every update needs an uninstall first.

### Web version (optional)

Browsers block direct calls to some providers (no CORS). Deploy [`proxy/worker.js`](proxy/worker.js) as a Cloudflare Worker, host the app with the *Deploy PWA to GitHub Pages* workflow, and paste the worker's URL in the app's Settings.

## Tests

```bash
npm run lint
npm test               # unit tests (Vitest)
npm run test:e2e       # end-to-end (Playwright) against a mock model server
```

CI runs all three on every push. Things only a real phone can check (background work, notifications, the Keystore, voice, Linux) are on the manual checklist in [`docs/DEVICE-TESTS.md`](docs/DEVICE-TESTS.md).

## Docs

- [`CHANGELOG.md`](CHANGELOG.md): what each version brought, in plain words
- [`docs/FEATURES.md`](docs/FEATURES.md): everything the app does
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): how the pieces fit, and where things are in the code
- [`docs/DECISIONS.md`](docs/DECISIONS.md): why things are the way they are
- [`docs/HARNESS.md`](docs/HARNESS.md): how the agent's tools behave (also given to the agent)
- [`docs/MODS.md`](docs/MODS.md): writing mods (small JavaScript add-ons)
- [`docs/HANDOFF.md`](docs/HANDOFF.md): working on the code

## Licence

Chronicle's own code is under the **Apache License 2.0 with the Commons Clause** ([`LICENSE`](LICENSE)), copyright 2026 amon28. In short: use it, change it and share it for free, with the licence and the name kept; the right to sell it, or a service that is mostly it, is not given. So the source is available, but it is not “open source” as the Open Source Initiative defines it. The text in `LICENSE` is what counts.

The code, engines, models and voices made by others keep their own licences, listed in [`docs/THIRD_PARTY.md`](docs/THIRD_PARTY.md). Some allow only non-commercial use, local-dream's image engine among them.
