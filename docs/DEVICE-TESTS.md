# On-phone checklist (short)

The automated tests (about 1,600, run on every change) cover the app's logic and screens with stand-ins for Android
and Claude Code. This list is only what a real phone can show. **41 steps in 6 sittings, about 10 minutes each** –
do them in any order, one sitting at a time. For anything that fails, send the step number (e.g. "C4") and what you
saw, with a screenshot or the log if there is one.

The full reference list, per feature and decision, is in `docs/DEVICE-TESTS-FULL.md` (section numbers like 4dg in
the decisions point there). You do not need to go through it.

---

## A. The basics (once after each new APK)
1. The update installs over the old app; your chats, characters and settings are all there.
2. Send a message, switch to another app for 30 s, come back: the reply finished (or finishes) and you got a
   notification if it ended while you were away.
3. Settings › Data › Export backup, then Import it: no crash, nothing lost.
4. A long chat scrolls smoothly; opening the side menu, the model picker and Settings is instant.
5. Roleplay tab: pick a model; Chats tab: pick another; back to Roleplay – its own model is still selected.
6. A new roleplay shows no ⚡ Bypass chip, even with "Bypass for new chats" on.
7. Swipe the app away in the middle of a long reply, open it again: the half reply says it was cut off, and
   ↻ Continue finishes it. Ask the assistant to run
   `doctor`: its "background" row says how the last protection ended.

## B. Claude Code
1. Settings › Account & models › Claude Code › Update: the log ends with the versions (no "@@FAIL"); under
   "checking claude" it says nothing or "making claude a real file". Then type `claude --version` in the terminal.
2. Press Update a second time: still fine (this is the update that broke it before).
3. Pick a Claude Code model in the picker and chat: a reply comes; the 🪟 chip shows Claude Code's own numbers
   (e.g. "30K / 1M"), not your context cap.
4. Ask it something that needs a phone tool (e.g. "where am I?" or "list my phone folder"): it uses the chronicle
   tool, asking you first where your permissions say so.
5. Press Stop while it works: it stops within a few seconds. Tap the 🪟 chip: the Context sheet with Claude Code's
   numbers; type "/": Claude Code's commands are there, tagged.
6. Side menu: one usage card – OpenCode Go rows, a dashed line, then Claude Code's 5-hour and Weekly rows.
7. Settings › Tools & agent › Helper model → Claude Code · Sonnet; type `/polish i has went to shop` and send: the
   box gets the corrected text after a few seconds.
8. Open a Claude Code chat: the background notice shows while it is the open chat (Android would otherwise stop the
   app's Linux in the background, and with it every open session). Switch away for a minute, come back and send a
   message: it answers at once – no "picking up the earlier session…" first, the chat's session was picked up while
   you read.

## C. Phone tools (in a normal chat with tools on)
1. "Where am I?" (approximate): answers in about a second if a map app got a location recently.
2. Vibrate the phone, then set the volume to 50 %: the first asks once for phone controls, then both are quick.
3. Set the volume to 150 %: refused, "between 0 and 100", nothing changed.
4. Link a phone folder; write a file into a new subfolder; delete the file, then the empty folder: both go (after
   your review in Ask-first mode). Deleting a folder that still has a file in it is refused.
5. Import a phone file with `to` set to a folder name: it lands as folder/name, not a file named like the folder.
6. Take a photo holding the phone upright: it shows upright in the chat.
7. Copy some text that ends with a new line; ask the assistant to read the clipboard and put it back: the same text,
   same length.

## D. Browser (ask the assistant to use the browser)
1. Open example.com, click "Learn more", read the heading: it reports the new page (iana.org), not example.com.
2. A login page: it hands over to you (handoff), you sign in, it continues on the signed-in page.
3. Preview a page the assistant wrote, then ask it to download a file that page links to: it saves the file.
4. Watch the assistant's browser from the monitor button while it works.

## E. Linux and files
1. Settings › Linux terminal opens a full terminal; `ls /workspace` shows the chat's files.
1a. Debian (decision 190): on a phone with the old Alpine, Settings › Linux terminal says "Ready (Alpine)" – press
   **Switch to Debian**. It downloads (~30 MB), unpacks and fetches its first tools; then `cat /etc/os-release` says
   Debian 13, `ls /root` still shows your files, and `apt-get install -y jq && jq --version` works. Then Settings ›
   Claude Code › Install: the log shows apt-get and "Node from nodejs.org", and ends with the versions (sign in again
   only if it asks).
2. A command that runs long (e.g. `sleep 120`) gets a chip with a timer that keeps counting after you leave the app
   and come back.
3. Files: open a file from Linux, share it to another app, save one to Download.
4. Share an image from the gallery to Chronicle: it arrives in a chat.
5. Files on my PC (decision 223): on a computer on the same Wi-Fi run `python3 pc-files.py ~/Documents` (Windows:
   `py pc-files.py %USERPROFILE%\Documents`; allow it in the firewall when asked). Settings › Connections › Files on
   my PC: enter the address and secret it printed, + Connect → "✓ … shares Documents – read-only". In a chat with
   tools on: "what is in my Documents on the PC?" lists it; "copy report.pdf from my PC" puts it in the workspace.
   Restart the script with `--write`, Test again, then "save a note to my PC" asks first (Review mode) and the file
   is there on the computer.
6. A big video in the phone folder (decision 224): link a folder with a video over 32 MB (e.g. DCIM/Camera), ask
   "check the video with ffmpeg". It should take a few steps: phone_import says "In the shell now … /phone/<name>",
   then ffmpeg/ffprobe runs on it. Do it in Auto (or Bypass) and in Review: both work, no searching under /storage.

7. 📎 › Take a photo (decision 229): the camera app opens; the photo appears as an attachment. 📎 › Record a video:
   record a few seconds; a video-….mp4 chip appears; send "what is in this video?" – the assistant runs ffprobe/ffmpeg
   on /workspace/videos/…; 📁 shows it under videos/.

8. PC QR, auto start, full control (decision 230): `py pc-files.py %USERPROFILE%\Documents --autostart` prints a QR;
   Settings › Connections › Files on my PC › 📷 Scan the QR → "✓ … shares Documents". Log out and in on the PC: the
   phone still connects (Test). `py pc-files.py --full --autostart`, scan again → ⚠ FULL CONTROL; in a Review chat
   "what is in C:/Users?" works, "run ipconfig on my PC" asks first and shows the output. `--no-autostart` undoes it.

8b. The USB cable (decision 693). Tried on a phone (Snapdragon 8 Elite) and a Windows PC, chronicle-519172,
   `pc-files.py` 11 with `--autostart --cable`: first pairing over the cable; the cable chosen while Wi-Fi was on; working
   with Wi-Fi off and Tailscale unreachable; the cable pulled during a 60 s command (it went on over Wi-Fi, and ran once).
   **Still to try:** let the PC sleep and wake: it is back within half a minute. Two phones on the cable: pc-files names
   both and asks for `--phone`. USB debugging off, USB tethering on: the computer is found too. Restart the PC: with
   `--autostart` it connects by itself. (`py pc-files.py --cable-check` says what is missing.)
8c. Internet over the cable (decision 693). Tried on a phone (Snapdragon 8 Elite) and a Windows 11 computer,
   `--autostart --windows-proxy`: internet with the computer's Wi-Fi off, the phone on Wi-Fi and then on mobile data
   only; Windows used the proxy by itself; the cable pulled with sharing on: the old setting (no proxy)
   was back and pages loaded over Wi-Fi. Also a second computer paired with the phone: each was found by itself on the cable.
   With chronicle-520414 (decision 696): pc-files started again with sharing on and the phone not touched: sharing and the
   proxy were back a few seconds after it was up. Ended with `--stop`: the old proxy setting was back.
   **Still to try:** the same start with the phone's screen off for ten minutes before. Windows Settings › Proxy is as before
   after pc-files' process is ended in Task Manager and pc-files started again, and after its window is closed.
8d. The app's own notes (decision 694). Tried on a phone (Snapdragon 8 Elite), chronicle-520414: in an old Claude Code chat they are
   small lines in the middle, and a tap opens one (“New setup · conversation kept”).
   **Still to try:** Read aloud and Copy leave them out. With TalkBack on, the line is read as “Note from the app”, and a
   double tap opens it.
8e. Round 4 (decisions 697–702). Tried on a phone (Snapdragon 8 Elite) and a Windows computer, chronicle-520535
   (3: from Wi-Fi to mobile data and back). Still to try: a page opened while a real Wi-Fi login page waits (697).
   1. Connections › Files on my PC › ➕ Add this switch to Quick Settings. Close the app, cable in, pc-files running: tap the tile
      (Android may open the app once). The computer has internet; tap again: off, and the old proxy setting is back. Cable out: “No computer on the cable”.
   2. Wi-Fi off, limit 10, sharing on, load a few pages: the notification counts the MB, a notice comes at 8, and at 10 sharing stops
      and the computer uses its own connection. Then set the limit back to 500.
   3. Leave a Terminal open, change from Wi-Fi to mobile data, `cat /etc/resolv.conf` before and after: other servers, and names are found quickly.
   4. Switch 🎯 off for a persona, new chat: “Start a goal for me.” It says that the group is off and where you turn it on.
   5. Ask something with a long answer, leave the app, tap “reply ready”: the chat opens at the first line of that reply.

8f. Round 5 (decisions 703–732), each under 2 minutes. Tried on a phone (Snapdragon 8 Elite) and two Windows computers,
   chronicle-521256. Still to try: the cable's internet after adb was restarted on the PC (712).
   1. Claude Code, something with three steps or more: open the output of the first or second step at once and scroll down in it. The
      third step folds them into a “3 steps” box: open it, and the output is still where you had scrolled it (703).
   2. Claude Code: send `!ls`, then `/compact`. It compacts (before: it answered as if /compact were a question). The next message
      still knows what `!ls` said (731).
   3. Claude Code: while a reply runs, close the app from the recent apps, open it again, tap what it offers (Continue or Try again). It goes on
      knowing the chat, and does not begin by reading the whole chat again (705, 731).
   4. New scripts/pc-files.py (version 12) on the PC, window open: copy one file from the PC and one to it (712).
   5. Settings: delete an MCP server or a PC, and answer no. It asks first, and nothing is gone (709).

8g. Round 6 (decisions 733–738), each under 2 minutes. 1, 2, 3 and 5: tried on a phone (Snapdragon 8 Elite), chronicle-521635, and pc-files.py 13 on a
   Windows PC; 4 was not tried. A video and a large backup went from the phone to the PC and
   compared equal. 3 and 4 need the new scripts/pc-files.py (version 13) on the PC,
   started with `--write`. Still open from 8f: the cable's internet after adb was restarted on the PC (712).
   1. A chat with a task for every day at 08:00. Android's settings › Date & time: set another time zone by hand, open Chronicle, look at ⏰:
      still 08:00, for the next morning there. Set the time zone back to automatic: 08:00 again, and nothing ran in between (733).
   2. Claude Code, linked phone folder: “Import <a video over 32 MB> with phone_import, show it with ls -la, then delete the copy.” The path
      is in the chat's own folder (or your own file at /sdcard, and it says that this is no copy). The video is still on the phone.
      Then Settings › Storage › Copies of phone files in Linux: an old copy, if there is one, is there and can be deleted (734).
   3. “Send <the same video> from the phone folder to my PC.” It asks with the file's name and size, counts the percent, compares, and the
      video plays on the PC (735).
   4. Claude Code with DISABLE_TELEMETRY=1: model list › Claude, tap ↻. A line names the setting, and your favourite models are still there.
      Pick one that says “Not in Claude Code’s own list now”: it answers, or says that Claude Code does not have it (736).
   5. Settings › Data › Automatic backup: “Also copy it to a computer”, choose the PC, “Copy now”. It says “compared”, and the zip is in
      `Chronicle backups` on the PC (737).

(8h: tried on a phone (Snapdragon 8 Elite) and a Windows PC; 5: pc-files.py from 13 to 14 and from 14 to 15 by the app.)

8h. Round 7 (decisions 739–752), each under 2 minutes. Look at Settings › Data › Speed switches in the OLD app first: the new one does
   not show the 20 that are gone.
   1. Settings › Data › “Back up now”, twice. The second is much quicker, “Last backup” changes at once, and the app stays usable while it runs. Then
      “🔎 Check a backup…” on the newest: it says that it is complete, with your number of chats (739, 740, 741).
   2. Browse Chub in the app, download one character with one tap: it is there once. Tap download on the same card again: it does not come in a second
      time by itself (746).
   3. Chat: open an old chat, type half a sentence, attach a photo. Tap Roleplay, open one, tap Chat, then Roleplay, quickly a few times. Each side is where it
      was, with the words and the photo in the right chat (750).
   4. Then swipe the app away from the recent apps and open it: a new chat. The half sentence and the photo are still in the old one (745, 750).
   5. Sitting at the Windows PC: Settings › Connections › Files on my PC › “Update it”. After about 30 seconds it says version 15, and 🩺 is fine.
      If it says that this copy was started by hand, follow its steps once (742).

(8i: tried on a phone (Snapdragon 8 Elite), chronicle-522873.)

8i. Round 8 (decisions 753–757), chronicle-522873; each under 2 minutes.
   1. A character with a look: editor › Look in pictures › 👗 Outfits. If the clothes stand in the appearance words, “✂ Move the clothes into an outfit…”
      shows both parts first; Cancel changes nothing. Then add a second outfit, for example a swimsuit, worn at the beach (753).
   2. In a roleplay with them, pictures on: write that you two go to the beach. The next picture shows the swimsuit, the one after it too, until the story
      changes the clothes. This chat (tap the name at the top) › Outfits: pick the other one by hand; the next picture follows (753).
   3. In the same sheet, “How often pictures come”: about every 3 replies. Two replies without a picture, the third has one. Before that, ask “send me a
      photo of you”: it comes at once (754).
   4. In the editor of a character, type a sentence into the description, do not save, swipe the app away and open it, then open the same character: the
      sentence is offered again (756).
   5. Swipe the app away and open it on the Roleplay side: the start page is there faster than in the app before, and scrolling down the characters
      shows their pictures without gaps (757).

8j. Round 9 (decisions 758–760), chronicle-523120; each under 3 minutes. Round 10 came before these were gone through on a phone.
   1. Leave the app open for two minutes after the first start. Then Settings › Storage › “The app’s own data”: “Second copy of your chats and settings, and
      a reserve of 64 MB” is there, with a little more than 64 MB, and nothing says that the copy is not up to date (758).
   2. Write in your longest chat, and in one with many photos. After the reply go on scrolling and typing for a minute: no stutter, and the app does not
      start again by itself (758: the copy is written about 15 seconds after the last change).
   3. Make a small test chat, wait a minute, delete it. Swipe the app away and open it, twice, with a minute between: the chat stays away, and all others are
      there with their last words (758).
   4. A chat › Sampler settings: type 0,8 with a comma as the temperature, close, open it again: 0.8. Then read a reply aloud, pick 1.75× in the bar,
      change any switch in Settings, read aloud again: still 1.75× (760).
   5. With less than 3 GB free only: the notice says how much is free and that your chats’ words come back by themselves. “Make room” shows two lists, nothing
      is ticked, and what you made yourself stands under “Yours”. With more free room there is no notice (759).

(8k: tried on a phone (Snapdragon 8 Elite), chronicle-523431, and a Windows PC with pc-files.py 15.)

(8m: tried on a phone (Snapdragon 8 Elite), chronicle-526070.)

8m. Round 11, the last part (decision 772), chronicle-526070; about 5 minutes in all.
   1. Install it over the app you have. Let an agent open a web page with a form and fill in fields low on the page, while your keyboard is open and you type.
      Each field gets the right text, nothing else is pressed, and every letter is in your message. Before, it hit the field above or below.
   2. Keep the keyboard open and ask the agent for a screenshot of that page: its top is at the top of the picture, and nothing is shifted or missing.
   3. Let the agent hand you a page (a sign-in), and tap a field low on it: the keyboard opens, and the field is above it, not behind it.

(8l: tried on a phone (Snapdragon 8 Elite), chronicle-525766.)

8l. Round 11 (decisions 769–771), chronicle-525766; each under 3 minutes.
   1. Install it over the app you have. Your chats are there, and every API key is still in Settings and answers (771).
   2. Change an API key: put one wrong letter at its end and save. Close the app fully (swipe it away), open it again: a chat with that provider says the key
      is wrong, so the changed one is in use. Put the right key back, close fully, open again: the chat answers. (771)
   3. Write something long in a chat while an agent there fills in a form on a web page with the browser tool. The keyboard stays as it is, and every letter is
      in your message. Then the same with the keyboard closed: it does not open by itself (769).
   4. Let the agent open a page with a sign-in and hand it to you: tap a field, the keyboard opens and types into the page. Done: the keyboard closes (769).
   5. Ask an agent for a small web page, and to look at it with the page preview: its picture is in the chat (770; the second way itself cannot be forced).

8k. Round 10 (decisions 761–768), chronicle-523431; each under 3 minutes. Check 4 is the same as 8h.5.
   1. Install it over the app you have. Settings › Connections and your providers: every API key is still there, and a chat with a paid model answers. Swipe
      the app away, open it, look once more (767).
   2. Leave the app open for two minutes. Settings › Storage › “The app’s own data”, the line “Second copy …”: it says what is in the copy (words, photos,
      characters’ pictures) and tells you if chats are left out. No such words: all chats are in it (761).
   3. A chat › attach › pick about 20 photos from the gallery at once: all appear, and the app does not close (767). You need not send them.
   4. At the PC, pc-files.py open: Settings › Connections, under the computer’s name: ⬆ Update it (version 15). It comes back by itself, with version 15, and a folder
      opens (742, 765). “Could not be put in the place of the old one”: nothing is lost, tap again.
   5. Write some words in a roleplay and in a chat without sending. Go between Chat and Roleplay, swipe the app away, open it: each words are where you
      wrote them. In a roleplay whose replies get pictures, tap Retry while one is being drawn, and swipe back later:
      the picture is under the first version (763).

9. Claude Code roleplay (decision 238): open a one-on-one roleplay with a card that has a lorebook, model picker ›
   Claude chip › a Claude Code model. Write something that names a lorebook keyword: the reply stays in character and
   uses that entry; set an author's note in the chat sheet and it is followed. A group roleplay does not offer Claude Code.

## F. Voice, sites, updates
1. Read aloud a reply; voice input types what you say; voice mode answers aloud and listens again.
2. Browse Chub inside the app and import a character; it shows up with its picture.
3. A character's ⓘ / import buttons open and close without leaving two sheets open.
4. Settings › About › Check for updates: it says you are up to date (or offers the newer APK).
5. Turn the phone sideways and back in a chat and in Settings: nothing is cut off.
6. The largest text size (Settings › Look): menus and sheets still fit at your phone's width.
7. Leave the app for an hour with a scheduled task due: it runs, and you get its notification.
8. Restart the phone, open Chronicle: everything is there; the Claude Code card says "not running" until a chat
   starts it.
9. After any of the above went wrong: Settings › Data › 🧾 Error log lists it (Export it and send it along).
