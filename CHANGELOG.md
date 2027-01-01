# What's new in Chronicle

The newest version is at the top. Install it from the [latest release](https://github.com/amon28/chronicle-harness/releases/tag/latest): it goes over the version you have, and your chats stay. The build number is in Settings, under App updates. Some older versions have no number here, because it was not written down.

## 1 January 2027 · build 526244

**Fixed**
- **The keyboard no longer opens by itself while an agent uses the browser.** What you are typing stays in your message, and no letter goes to the agent's page.
- **An agent's taps land in the right place while you type.** With your keyboard open, its taps and screenshots of a web page were too low by about the keyboard's height. And when a tap does miss, or Android gives it to a button right beside the words that were meant, that other thing is not pressed, and the agent is told what it would have hit.
- **A changed API key stays changed.** In a very rare case, when Android did not give the app its saved keys at several starts in a row, an older key could come back in place of a newer one.
- **The preview of a web page an agent made** works again when the app cannot open the page in the usual way. Before, it only said “No page is open”.

**Good to know**
- On a part of a web page that comes from another site, the app cannot see where an agent's tap lands. A miss there cannot be stopped.
- Only tested on a computer so far: the repair of the saved keys. Android's key store cannot be made to fail on a real phone.

## 30 December 2026 · build 523595

**New**
- **Your chats come back by themselves.** The app keeps a second copy of your chats, characters and settings, and uses it if Android ever deletes them on a nearly full phone.
- **A warning before the phone gets too full**, with “Make room”, which shows what you can delete.
- **Voice Studio:** turn text into speech with a voice made on the phone. With your own ElevenLabs account you can also change a voice, dub, clean up a recording, and make sounds and music.
- **Outfits in roleplay:** save sets of clothes for a character, and the pictures follow the story. You also choose how often pictures come.
- **USB cable to your computer:** your files without Wi-Fi, and the phone's internet for the computer, with a data limit and a quick settings tile.
- **Backups:** also copied to your computer if you like, and “Check a backup” says whether one is complete.
- **Big files go straight from the phone to your computer**, and the script on the computer can be updated with one tap in the app.

**Better**
- Chat and Roleplay each come back to the chat you had open, with the words you had not sent.
- A long job goes on while the screen is off, and a reply that was cut off goes on from its last step.
- Linux on the phone is faster, and the app starts faster with many chats and characters.
- A model on the phone stays loaded for a while when you leave the app and come back.
- The browser says why a page did not load, and daily tasks keep their local time when you travel.

**Fixed**
- All chats could be lost when the app was closed while it saved, or when the phone was full.
- Saved API keys, unsent words, attached photos, and the picture of a reply you retried could get lost.
- Adding many photos at once, or a very big file, could close the app or fill the phone.
- Many smaller faults in chats, roleplay, backups, Claude Code, Codex and the tools.

**Safer**
- Saved keys stay hidden from the models in more places, and the app asks first before more kinds of risky commands.

**Good to know**
- **Do not share backups made “without keys” before this version:** they can still hold keys of MCP servers. New ones do not.
- Keep at least 2 GB free on the phone. With less, Android may delete the app's data. Most photos and files in chats are not in the second copy, so keep making backups.
- Do you use “Files on my PC”? Copy the new script to your computer by hand this one time. After that the app can update it.
- Only tested on a computer so far: the Voice Studio, chats coming back after a real loss, the warning about a full phone, long jobs with the screen off, and a model that stays loaded.

## 25 December 2026 · build 515642
- **New:** live captions of what the phone plays, translated if you like.
- **New:** voices made on the phone in eight languages, also cloned from a short recording, only with the speaker's permission.
- **Good to know:** Chronicle's own code has a licence now: use it, change it and share it, but do not sell it.

## 24 December 2026
- **Fixed:** every feature was tried out, and 145 problems were repaired, among them “Replace everything” in Restore and shortening long chats.

## 23 December 2026
- **New:** Google Antigravity and OpenAI Codex in the phone's Linux, beside Claude Code.
- **New:** app lock and locked chats, temporary chats, a home screen widget, ElevenLabs voices, imports from ChatGPT and Claude.
- **New:** keys that an agent can use without seeing them, and pull requests with a review.
- **Better:** stronger mods, longer runs, and hands-free talking in a noisy place.

## 21 December 2026
- **New:** a cast for roleplay cards with a who's-who, a storage page, an ad blocker, workspaces shared between chats.
- **New:** the assistant can use your computer's screen, with your approval.

## 14 December 2026
- **New:** Anima Turbo starts from a picture or redraws a painted part, and LoRAs can be found on Civitai in the app.
- **Fixed:** many faults found when the whole app was checked.

## 11 December 2026
- **New:** speech to text on the phone for sound and video files, with subtitles and translation.
- **New:** pictures in roleplay, chat models on the Snapdragon NPU (experimental), and reading a USB card reader.

## 6 December 2026
- **New:** the NovaAnime picture model in the download list, with LoRAs at every size.

## 5 December 2026
- **New:** chat models that run on the phone without internet, and the Image Studio, which makes pictures on the phone.
- **New:** LoRAs for Anima Turbo, up to four at once.

## 28 November 2026
- **Better:** safer tools, clearer help for commands and for your computer's files, PDF and Office files, study tools.

## 27 November 2026
- **New:** the first public version.
- **Better:** faster with many chats and files, and one button to attach things.
