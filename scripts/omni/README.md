# Qwen3-ASR 0.6B on LiteRT (Omni) – build on a PC

> **Not used by the app any more (decision 465).** Built and tried on a phone: as fast as the llama.cpp 0.6B, with
> worse text (Omni's Qwen3-ASR cannot be told the language). Kept in case a later LiteRT-LM does better.

Chronicle's 0.6B LiteRT speech model needs LiteRT-LM's Omni engine, which Google does not ship in its Android library
yet. These files build it for Android on a PC (decision 463). The result is one file, `libasr_omni.so`, which goes into
the app.

## What you need

- Windows with WSL2 and **Ubuntu 24.04** (or Ubuntu 24.04 itself). Ubuntu 22.04's clang is too old.
- About 40 GB free in WSL, and a few hours the first time. WSL's memory: 12 GB or more helps.
- In Ubuntu:

  ```sh
  sudo apt update && sudo apt install -y git curl unzip python3 build-essential clang ffmpeg file
  ```

## Build

Put this folder (`asr_omni.cc`, `BUILD`, `build-omni.sh`) in your Ubuntu home, for example `~/omni`, then:

```sh
cd ~/omni
bash build-omni.sh /mnt/c/Users/<you>/Downloads/some-japanese-audio.m4a
```

The audio file is optional, but please give one: the script then also builds a PC version, runs it on the first
30 seconds and prints the text it heard. That shows whether it works before anything reaches the phone.

- It downloads LiteRT-LM's source (pinned), Bazel and the Android NDK into `work/`, and the 0.6B model (960 MB) for the
  test. Running it again continues where it stopped.
- If the build is killed (out of memory), run it again with fewer jobs: `JOBS=2 bash build-omni.sh <audio>`.
- If it stops with an error, send the last 40 lines of what it printed.

## Send back

When it says **Done**, send these two files from `out/` to the chat:

- `libasr_omni.so` (the Android build)
- `libasr_omni.txt` (what it was built from and the libraries it needs)

Also say what the test printed for your audio.
