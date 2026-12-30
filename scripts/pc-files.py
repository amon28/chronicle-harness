#!/usr/bin/env python3
"""
pc-files: lets Chronicle's assistant on your phone look at (and, if you allow it, save to) folders on this computer.
Python 3.8+, nothing to install.

    python3 pc-files.py ~/Documents ~/Projects/game
    python3 pc-files.py --write ~/Projects/game         # also let it save files (your files are never deleted)
    python3 pc-files.py --full                          # full control: any file, and run commands (see below)
    python3 pc-files.py ~/Projects --write --autostart  # remember these settings and start at every log-in
    python3 pc-files.py ~/Projects --write --autostart --cable   # and over the USB cable, with no Wi-Fi (see below)
    python3 pc-files.py --setup                         # a small window: pick folders, press one button (no commands)

It prints a QR code: in Chronicle, Settings › Connections › Files on my PC › Scan the QR (or type the address and the
secret it prints). When Tailscale is on here, the QR code holds both addresses – the home network's and Tailscale's –
and the phone uses whichever answers (at home the first, away the second). Every request needs "Authorization: Bearer
<secret>". Use it on your own network, or over Tailscale/WireGuard from elsewhere (--host 100.x.y.z listens only
there): anyone with the address and the secret can use what you share.

Only the folders you name are reachable – nothing above them, and no link inside them that points out of them. Each
folder gets a short name (its folder name, or the one you give as name=path); the phone sees paths like
"game/src/main.py". Read-only unless you start it with --write. Hidden files and folders (.git, .env, .ssh…) are left
out unless you start it with --dotfiles.

--full gives the phone FULL CONTROL of this computer, as your user: every file (absolute paths like /home/you/x or
C:/Users/you/x, hidden ones included, reading and saving) and running commands. Chronicle asks you on the phone before
each command unless that chat is in Auto or Bypass mode. Only use it with a phone and a network you trust.

--cable: with the phone on a USB cable and USB debugging on, Chronicle reaches this computer by itself – no Wi-Fi, no
tethering, no QR code after the first pairing. It uses adb, Google's own program (pc-files finds it, or says where to
get it; it never downloads it). The phone never sends the secret over the cable: this computer proves that it knows it
(/hello), and each request is signed with it. Several computers and phones are kept apart by that.
--cable-internet: with “Share internet over the cable” on in the app, this computer can use the phone's internet: an
http proxy at 127.0.0.1:8768. --windows-proxy also enters it in Windows while it works, and puts your own setting back
when the cable is unplugged, when pc-files stops, and – after a crash – when it starts again.

  GET  /hello?c=<random word>          {app, version, s, p}   without the secret; p proves that this computer knows it
  POST /cable  {on, relay, pair}       {state, words, phone, on, pairing, internet, sharing}   the USB cable
  GET  /health                         {app, version, write, full, dotfiles, os, folders: [{name}]}
  POST /list   {path, recursive, depth, max, skip: [folder names]}   {entries: [{path, dir, size, mtime}], cut, left_out}
  POST /stat   {path}                  {exists, dir, size, mtime}
  POST /read   {path, offset, length}  {data: base64, size, eof}
  POST /search {path, name, text, regex, count_only, all, max}
               {matches: [{path, line, text} | {path} | {path, count}], cut, skipped: [{path, why}], skipped_count, binary,
                left_out: [folders], searched, stopped}   node_modules, .git, dist, build… are left out unless all
  POST /write  {path, data: base64, append, mkdirs, backup}   {size, backup, link_to}   (with --write or --full)
               keeps the file's mode and owner; the replaced version stays as <file>.bak unless backup is false
  POST /put    {path, size, had, mkdirs, backup}   {id}   a file of any size, in pieces of up to 16 MB (version 13):
  POST /put/piece?id=…&at=<bytes so far>   the raw bytes of the next piece   {have}
  POST /put/done {id, size, sha256}    {done, size, sha256, backup, link_to}, or {checked, size}: ask again. Until size and SHA-256 are
               the same here as on the phone it has a temporary name beside its place; the file that was there stays as it was
  POST /put/plan {id, end: base64}     {runs: [[at, n]]}   (version 14) for an automatic backup, when /put answered plan: the end of the zip
               with its list; runs: what may be the same in the last backup of this phone here
  POST /put/have {id, at, n, sha256}   {same, have}   are the phone's next n bytes those? Then they are taken from the old backup, and not sent
  POST /put/drop {id}                  {why}, or what /put/done says when it is saved (changed: true when the file is another one since)   given up: the temporary file goes. So it does when nothing comes for 10 minutes
  POST /backups/thin {owner, files: [{path, size, sha256}]}   {deleted, gone, kept: [{path, why}]}   of the automatic backups a phone
               sent here with /put {owner, partial: pictures are missing in it}, all but the newest 3 – only files this program received itself and that are unchanged
  POST /backups/check {path}           {id}, then {id} until there is {report}   (version 14) is that backup whole, and what is in it? Only read
  POST /exec   {command, cwd, timeout, wait}  {job, running, exit, stdout, stderr, timed_out}   (only with --full)
               a command still running after `wait` (default 20 s) goes on as a job; timeout (default 600 s) ends it
  POST /job    {job, wait, kill}       the same, for a job: wait up to 25 s more, read its output, or kill it
  POST /update {id, to, sha256, was, data: base64}   {started}   (only with --full, and only signed) the app brings a newer pc-files.py: it is
               tried in the place of this one with the same settings, and stays only when it proves itself; else this one goes on (version 14)
  POST /jobs   {}                      the jobs kept now: [{job, command, cwd, running, exit, seconds, timeout}]
               /exec takes the job id from the phone (j + hex): sent twice – an answer lost on the way – it runs once
  POST /preview {command, cwd}         what a kill or delete would hit: {processes: [...], files: [...]}
  POST /screen {max_width, all}         (only with --full) a JPEG of the screen: {image, mime, width, height,
               screen_width, screen_height, how}
  POST /input  {type, x, y, x2, y2, button, double, dy, text, keys}   (only with --full) one mouse or keyboard action,
               in screen pixels: click | move | drag | scroll | type | key   → {ok, how}
  POST /ui     {ocr}   (only with --full, on Windows) the window in front as text: {window, items: [{t: type,
               n: name, x, y (its middle, screen pixels), w, h, v: value, s: state}], cut, ocr} – its buttons, fields and
               texts from Windows itself, or what Windows' own text recognition reads when the window names none
               /screen and /input use pc-screen (C:\\ProgramData\\pc-screen, a helper that also reaches the UAC prompt and the lock
               screen) when it is installed, else PowerShell on Windows, pyautogui, or the system's own tools.
"""
import base64, codecs, errno, fnmatch, hashlib, hmac, io, json, os, platform, re, secrets, shutil, signal, socket, stat, struct, subprocess, sys, threading, time, zipfile, zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = 15  # a new one: the SHA-256 of the last file of the version before goes into KNOWN in src/pcupdate.js (decision 742)
if sys.argv[1:] == ["--version"]:  # asked of a new copy before it takes the place of this one
    sys.exit(print(f"pc-files {VERSION}") or 0)
MAX_READ = 8 * 1024 * 1024
MAX_WRITE = 32 * 1024 * 1024
MAX_PIECE = 16 * 1024 * 1024
MAX_LIST = 2000
# search: a file is read line by line up to this size (it was skipped without a word above 4 MB), the walk has its own
# caps instead of the 2000-entry list cap (a repo with node_modules found nothing in its src), and folders a build or
# an install makes are left out unless asked for (decision 274)
MAX_SEARCH_FILE = 200 * 1024 * 1024
MAX_SEARCH_ENTRIES = 300000
SEARCH_SECONDS = 60
SKIP_DIRS = ("node_modules", ".git", "dist", "build", ".next", "target", "venv", ".venv", "__pycache__")
MAX_OUT = 200 * 1024
IS_WIN = os.name == "nt"

USAGE = """usage: pc-files.py FOLDER [FOLDER …] [--write] [--full] [--autostart] [--port 8766]

  Folders are written without a dash in front. For example:
    Windows:      py pc-files.py C:\\Users\\you\\Desktop --write
                  py pc-files.py "C:\\Users\\you\\Desktop\\New folder"
                  py pc-files.py ~/Desktop           (~ is your user folder)
    Mac / Linux:  python3 pc-files.py ~/Desktop ~/Projects/game --write

  --write         also let the assistant save files there (it never deletes yours; of the automatic backups the app
                  sends here when you switch that on, it keeps the newest 3)
  --dotfiles      also share hidden files (.git, .env, .ssh…) – usually leave this off
  --full          FULL CONTROL: every file on this computer and running commands (asked on the phone first)
  name=FOLDER     give a folder its own short name, e.g. notes=~/Documents/Notes
  --host IP       listen only on this address (e.g. your Tailscale 100.x.y.z); default all networks
  --autostart     remember these settings (and the secret) and start in the background at every log-in
  --no-autostart  stop starting at log-in, and stop the background copy
  --show-qr       show the QR code and address of the saved settings again (e.g. when it started by itself)
  --stop          stop the background copy (it starts again at the next log-in while --autostart is on)
  --setup         a small window that does the setting up: pick folders, tick what the phone may do, press Set up &
                  start. It saves the settings, turns --autostart on and shows the QR code. Two ticks there also add the
                  screen helper (the UAC prompt and the lock screen: pc-screen) and the boot task (reachable after a
                  restart, before sign-in: pc-files-boot) – each asks for Administrator once. --setup --check prints
                  what it sees, without a window
  --extras "screen=1 boot=1"   (what the setup window runs as Administrator) installs or removes those two extras
  --cable         also reach this computer over the USB cable (the phone needs USB debugging). Works with --autostart;
                  the first time, the phone asks whether to connect this computer
  --no-cable      with --autostart: stop using the cable
  --adb FOLDER    where adb is, when pc-files does not find it by itself (PATH, the Android SDK)
  --phone SERIAL  which phone, when more than one is plugged in
  --pair-cable    ask the phone on the cable again whether to connect this computer (pc-files must be running)
  --cable-check   says what is wrong with the cable, in plain words
  --cable-internet   let this computer use the phone's internet over the cable (the app has to share it)
  --windows-proxy    the same, and enter it as Windows' proxy while it works; your own setting comes back after
  --version       says which version this is
  --no-qr / --qr-invert   no QR code / dark modules light (for terminals with a light background)"""


# ---------- a QR code, drawn in the terminal (byte mode, error correction L, versions 1–6: up to 134 characters) ----------

_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gmul(a, b):
    return 0 if a == 0 or b == 0 else _EXP[_LOG[a] + _LOG[b]]


def _rs(data, n):
    gen = [1]
    for i in range(n):
        nxt = [0] * (len(gen) + 1)
        for j, c in enumerate(gen):
            nxt[j] ^= c
            nxt[j + 1] ^= _gmul(c, _EXP[i])
        gen = nxt
    rem = [0] * n
    for b in data:
        f = b ^ rem[0]
        rem = rem[1:] + [0]
        for i in range(n):
            rem[i] ^= _gmul(gen[i + 1], f)
    return rem


# version: (data codewords in all, error-correction codewords per block, blocks), alignment pattern centres
_QR_L = {1: (19, 7, 1), 2: (34, 10, 1), 3: (55, 15, 1), 4: (80, 20, 1), 5: (108, 26, 1), 6: (136, 18, 2)}
_ALIGN = {1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34]}


def qr_matrix(text):
    """→ a square list of rows of booleans (True = dark), or None when the text is too long."""
    data = text.encode("utf-8")
    ver = next((v for v in range(1, 7) if 4 + 8 + 8 * len(data) <= _QR_L[v][0] * 8), None)
    if ver is None:
        return None
    ndata, nec, nblocks = _QR_L[ver]
    bits = [0, 1, 0, 0] + [(len(data) >> i) & 1 for i in range(7, -1, -1)]
    for b in data:
        bits += [(b >> i) & 1 for i in range(7, -1, -1)]
    bits += [0] * min(4, ndata * 8 - len(bits))
    bits += [0] * (-len(bits) % 8)
    words = [int("".join(map(str, bits[i : i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = [0xEC, 0x11]
    while len(words) < ndata:
        words.append(pad[(len(words) - len(bits) // 8) % 2])
    per = ndata // nblocks
    blocks = [words[i * per : (i + 1) * per] for i in range(nblocks)]
    ecs = [_rs(b, nec) for b in blocks]
    final = [b[i] for i in range(per) for b in blocks] + [e[i] for i in range(nec) for e in ecs]

    size = 17 + 4 * ver
    mod = [[False] * size for _ in range(size)]
    fn = [[False] * size for _ in range(size)]

    def setf(x, y, dark):
        mod[y][x] = dark
        fn[y][x] = True

    for i in range(size):  # timing
        setf(6, i, i % 2 == 0)
        setf(i, 6, i % 2 == 0)
    for cx, cy in ((3, 3), (size - 4, 3), (3, size - 4)):  # finders and their separators
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                x, y = cx + dx, cy + dy
                if 0 <= x < size and 0 <= y < size:
                    d = max(abs(dx), abs(dy))
                    setf(x, y, d not in (2, 4))
    al = _ALIGN[ver]
    for i, ay in enumerate(al):
        for j, ax in enumerate(al):
            if (i == 0 and j == 0) or (i == 0 and j == len(al) - 1) or (i == len(al) - 1 and j == 0):
                continue
            for dy in range(-2, 3):
                for dx in range(-2, 3):
                    setf(ax + dx, ay + dy, max(abs(dx), abs(dy)) != 1)

    def draw_format(mask):
        d = (1 << 3) | mask  # error correction L = 01
        rem = d
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        f = ((d << 10) | rem) ^ 0x5412
        bit = lambda i: (f >> i) & 1 == 1
        for i in range(6):
            setf(8, i, bit(i))
        setf(8, 7, bit(6))
        setf(8, 8, bit(7))
        setf(7, 8, bit(8))
        for i in range(9, 15):
            setf(14 - i, 8, bit(i))
        for i in range(8):
            setf(size - 1 - i, 8, bit(i))
        for i in range(8, 15):
            setf(8, size - 15 + i, bit(i))
        setf(8, size - 8, True)

    draw_format(0)  # reserves the format areas before the data goes in
    i = 0
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                y = size - 1 - vert if ((right + 1) & 2) == 0 else vert
                if not fn[y][x] and i < len(final) * 8:
                    mod[y][x] = (final[i >> 3] >> (7 - (i & 7))) & 1 == 1
                    i += 1
        right -= 2

    masks = [
        lambda x, y: (x + y) % 2 == 0, lambda x, y: y % 2 == 0, lambda x, y: x % 3 == 0, lambda x, y: (x + y) % 3 == 0,
        lambda x, y: (x // 3 + y // 2) % 2 == 0, lambda x, y: x * y % 2 + x * y % 3 == 0,
        lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0, lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
    ]

    def apply(m):
        for y in range(size):
            for x in range(size):
                if not fn[y][x] and masks[m](x, y):
                    mod[y][x] = not mod[y][x]

    def penalty():
        p = 0
        for lines in (mod, [list(c) for c in zip(*mod)]):
            for row in lines:
                run, prev = 0, None
                for v in row:
                    run = run + 1 if v == prev else 1
                    prev = v
                    if run == 5:
                        p += 3
                    elif run > 5:
                        p += 1
                s = "".join("1" if v else "0" for v in row)
                p += 40 * (s.count("10111010000") + s.count("00001011101"))
        for y in range(size - 1):
            for x in range(size - 1):
                if mod[y][x] == mod[y][x + 1] == mod[y + 1][x] == mod[y + 1][x + 1]:
                    p += 3
        dark = sum(map(sum, mod))
        p += abs(dark * 20 - size * size * 10) // (size * size) * 10
        return p

    best = None
    for m in range(8):
        apply(m)
        draw_format(m)
        score = penalty()
        if best is None or score < best[0]:
            best = (score, m)
        apply(m)  # undo (masking twice restores)
    apply(best[1])
    draw_format(best[1])
    return mod


def qr_text(text, invert=False):
    """The QR code as terminal text: two rows per line with half blocks, a quiet zone of 2 around it."""
    m = qr_matrix(text)
    if m is None:
        return None
    q = 2
    size = len(m) + 2 * q
    dark = lambda x, y: q <= x < size - q and q <= y < size - q and m[y - q][x - q]
    light = lambda x, y: dark(x, y) if invert else not dark(x, y)  # a dark terminal: light modules are drawn
    lines = []
    for y in range(0, size, 2):
        row = ""
        for x in range(size):
            a, b = light(x, y), y + 1 < size and light(x, y + 1)
            row += "█" if a and b else "▀" if a else "▄" if b else " "
        lines.append(row)
    return "\n".join(lines)


# ---------- saved settings and auto start ----------


def config_dir():
    base = os.environ.get("APPDATA") if IS_WIN else os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")
    return os.path.join(base or os.path.expanduser("~"), "chronicle-pc")


CONFIG = os.path.join(config_dir(), "config.json")
PIDFILE = os.path.join(config_dir(), "pc-files.pid")
LOGFILE = os.path.join(config_dir(), "pc-files.log")


def load_config():
    try:
        with open(CONFIG) as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save_config(c):
    save_private(CONFIG, c)


def save_private(path, c):
    os.makedirs(config_dir(), exist_ok=True)
    # it holds the secret: private from the first byte, and swapped in whole
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", opener=lambda p, fl: os.open(p, fl, 0o600)) as f:
        json.dump(c, f, indent=2)
        f.flush()
        os.fsync(f.fileno())
    os.replace(tmp, path)


def find_folder(path):
    """The folder a typed path means, or None. Takes off stray quotes (cmd keeps a quote after a final backslash)."""
    path = path.strip().strip('"').strip("'").rstrip("\\/") or path
    if IS_WIN and re.fullmatch(r"[A-Za-z]:", path):
        path += "\\"  # D: alone means the current folder on D, not the drive
    real = os.path.realpath(os.path.expanduser(path))
    return real if os.path.isdir(real) else None


def not_a_folder(path):
    msg = f"not a folder: {path}"
    p = path.strip().strip('"')
    if p.startswith("-"):
        rest = p.lstrip("-")
        msg += f"\n  Folders are written without a dash in front: {rest!r}" + (" is a folder, so use that." if find_folder(rest) else ".")
    home = os.path.expanduser("~")
    real = os.path.realpath(os.path.expanduser(p.lstrip("-")))
    # Windows often keeps Desktop and Documents in OneDrive
    if real.lower().startswith(home.lower() + os.sep):
        od = os.path.join(home, "OneDrive", real[len(home) + 1 :])
        if os.path.isdir(od):
            msg += f"\n  Your Desktop/Documents are in OneDrive on this PC – try: {od}"
    if '" ' in path or path.endswith('"'):
        msg += '\n  In cmd, a backslash right before a closing quote ("…\\") swallows the quote – leave the last backslash out.'
    return msg + "\n\n" + USAGE


def is_tailscale(a):
    # Tailscale gives every device an address in 100.64.0.0/10
    p = a.split(".")
    return len(p) == 4 and all(x.isdigit() for x in p) and p[0] == "100" and 64 <= int(p[1]) <= 127


def tailscale_address():
    """This computer's Tailscale address (100.x.y.z), or "" when Tailscale is not on here."""
    if os.environ.get("PC_FILES_TAILSCALE") is not None:  # for tests, and to name it by hand ("" turns it off)
        return os.environ["PC_FILES_TAILSCALE"].strip()
    tools = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale", r"C:\Program Files\Tailscale\tailscale.exe"]
    for t in tools:
        try:
            out = subprocess.run([t, "ip", "-4"], capture_output=True, text=True, timeout=4, **({"creationflags": 0x08000000} if IS_WIN else {})).stdout
        except (OSError, subprocess.SubprocessError):
            continue
        for a in out.split():
            if is_tailscale(a):
                return a
    try:  # no tailscale command: the address the system would use to reach Tailscale's own 100.100.100.100
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("100.100.100.100", 1))
        a = s.getsockname()[0]
        s.close()
        return a if is_tailscale(a) else ""
    except OSError:
        return ""


def pairing_link(addr, sec, ts=""):
    from urllib.parse import quote

    name = socket.gethostname()[:24]
    for _ in range(25):  # the QR code holds 134 characters: a long computer name is cut
        link = f"chronicle://pc?u={quote(addr, safe='')}&s={quote(sec, safe='')}&n={quote(name, safe='')}" + (f"&t={quote(ts, safe='')}" if ts else "")
        if len(link) <= 134 or not name:
            return link
        name = name[:-1]
    return link


if sys.argv[1:2] == ["--pairing-link"]:  # for tests: the link of an address, a secret and a Tailscale address
    sys.exit(print(pairing_link(*sys.argv[2:5])) or 0)
if sys.argv[1:2] == ["--qr-matrix"]:  # for tests: the QR code of a text as rows of 0/1
    m = qr_matrix(sys.argv[2] if len(sys.argv) > 2 else "")
    sys.exit(print("\n".join("".join("1" if v else "0" for v in row) for row in m)) if m else "too long")

args = sys.argv[1:]
# cmd hands '"C:\x\" --write' over as one word: split it again
args = [w for a in args for w in ([a.split('" ', 1)[0], *a.split('" ', 1)[1].split()] if '" ' in a else [a])]
port, host, secret, allow_write, dotfiles, full, port_file = 8766, "0.0.0.0", os.environ.get("PC_FILES_SECRET") or "", False, False, False, None
roots = {}
action, show_qr, qr_invert, from_config, logfile, check_only, extras_spec = "", True, False, False, None, False, ""
cable, adb_given, phone_given, internet = None, "", "", ""  # cable None: not said, so the saved setting counts
CARRY, over_spec = None, ""  # CARRY: the settings of the copy this one takes over from (decision 742)
said = set()  # what was given now: it counts more than what is saved
while args:
    k = args.pop(0).strip()
    said.add(k)
    if k == "--write":
        allow_write = True
    elif k == "--dotfiles":
        dotfiles = True
    elif k == "--full":
        full = True
    elif k in ("--autostart", "--no-autostart", "--show-qr", "--stop", "--setup", "--pair-cable", "--cable-check"):
        action = k
    elif k in ("--cable", "--no-cable"):
        cable = k == "--cable"
    elif k in ("--cable-internet", "--windows-proxy"):
        cable, internet = True, "windows" if k == "--windows-proxy" or internet == "windows" else "on"
    elif k == "--extras":
        action = k
        extras_spec = args.pop(0) if args else ""
    elif k == "--carry-on":  # started by the copy it takes over from: everything comes in one line of stdin, the secret too
        CARRY = json.loads(sys.stdin.readline())
        logfile = CARRY["log"]
    elif k == "--install-over":
        action, over_spec = k, args.pop(0) if args else ""
    elif k == "--check":
        check_only = True
    elif k == "--no-qr":
        show_qr = False
    elif k == "--qr-invert":
        qr_invert = True
    elif k == "--from-config":
        from_config = True
    elif k == "--secret-stdin":
        secret = sys.stdin.readline().strip()
    elif k in ("--port", "--host", "--secret", "--port-file", "--log", "--adb", "--phone"):
        v = args.pop(0) if args else ""
        if k == "--port":
            if not v.isdigit() or int(v) > 65535:
                sys.exit(f"--port needs a number up to 65535, not {v!r}")
            port = int(v)
        elif k == "--host":
            host = v
        elif k == "--secret":
            secret = v
        elif k == "--log":
            logfile = v
        elif k == "--adb":
            adb_given = v
        elif k == "--phone":
            phone_given = v
        else:
            port_file = v
    elif k in ("-h", "--help", "/?"):
        print(__doc__)
        print(USAGE)
        sys.exit(0)
    elif k.startswith("--"):
        sys.exit(f"unknown option {k}\n\n{USAGE}")
    else:
        name, _, path = k.partition("=") if "=" in k and not find_folder(k) else ("", "", k)
        real = find_folder(path)
        if not real:
            sys.exit(not_a_folder(path))
        name = (name or os.path.basename(real.rstrip(os.sep)) or "root").replace("/", "_").replace("\\", "_")
        base, n = name, 2
        while name in roots:
            name, n = f"{base}-{n}", n + 1
        roots[name] = real

class CappedLog:
    """The log of a copy without a window: at 1 MB it starts anew, the one before is kept as .old. It cannot fill the disk."""

    encoding = "utf-8"

    def __init__(self, path, most=int(os.environ.get("PC_FILES_LOG_MAX") or 1 << 20)):
        self.path, self.most, self.lock = path, most, threading.Lock()
        self.f = open(path, "a", buffering=1, encoding="utf-8", errors="replace")

    def write(self, s):
        with self.lock:
            try:
                if self.f.tell() + len(s) > self.most:
                    self.f.close()
                    try:
                        os.replace(self.path, self.path + ".old")
                    except OSError:
                        pass  # held open by another program: started anew all the same
                    self.f = open(self.path, "w", buffering=1, encoding="utf-8", errors="replace")
                self.f.write(s)
            except (OSError, ValueError):
                pass  # a full disk must not stop the sharing
        return len(s)

    def flush(self):
        with self.lock:
            try:
                self.f.flush()
            except (OSError, ValueError):
                pass

    def isatty(self):
        return False


if logfile:  # started in the background (no console): what it prints goes to a file
    os.makedirs(os.path.dirname(os.path.abspath(logfile)), exist_ok=True)
    sys.stdout = sys.stderr = CappedLog(logfile)


for _s in (sys.stdout, sys.stderr):  # a name the console cannot show is printed with ?, it does not end the request
    if hasattr(_s, "reconfigure"):
        _s.reconfigure(errors="replace")


def lan_address():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        a = s.getsockname()[0]
        s.close()
        return a
    except OSError:
        return "127.0.0.1"


def addresses(host, port):
    """(the home-network address, the Tailscale address – "" when it is not on here) the phone can use."""
    if host not in ("0.0.0.0", ""):
        return f"http://{host}:{port}", None  # listening on one address only: Tailscale is not looked for
    lan, ts = lan_address(), tailscale_address()
    if ts == lan:
        return f"http://{ts}:{port}", ""
    return f"http://{lan}:{port}", (f"http://{ts}:{port}" if ts else "")


def print_pairing(addr, sec, show_secret=True, ts=None):
    print(f"Address (home network): {addr}")
    if ts:
        print(f"Address (Tailscale):    {ts}   – works from anywhere while Tailscale is on, on this computer and the phone")
    elif ts == "":
        print("Tailscale: not found on this computer (with it, the phone reaches this computer from anywhere)")
    if show_secret:
        print(f"Secret:  {sec}")
    if show_qr:
        q = qr_text(pairing_link(addr, sec, ts.split("//")[-1].rsplit(":", 1)[0] if ts else ""), qr_invert)
        if q:
            print("\nScan this in Chronicle (Settings › Connections › Files on my PC › Scan the QR):\n")
            print(q)
            print("\n(No QR on a light terminal? Add --qr-invert.)")
    print("The QR code holds both addresses: the phone uses whichever answers." if ts and show_qr else "Or enter the address and the secret by hand.", flush=True)


def _is_ours(pid):
    """Whether this process is a pc-files (on Windows: at least a Python)."""
    try:
        if IS_WIN:
            out = subprocess.run(["tasklist", "/fi", f"PID eq {pid}", "/fo", "csv", "/nh"], capture_output=True, text=True, errors="replace", timeout=30, creationflags=0x08000000).stdout
            return out.strip().lower().startswith('"py')
        out = subprocess.run(["ps", "-ww", "-p", str(pid), "-o", "args="], capture_output=True, text=True, errors="replace", timeout=10).stdout
        return "--from-config" in out or "pc-files" in out
    except (OSError, subprocess.SubprocessError):
        return False


def stop_background():
    try:
        with open(PIDFILE) as f:
            pid = int(f.read().strip())
    except (OSError, ValueError):
        return False
    if not _is_ours(pid):  # left from before a restart: the number may belong to any program now
        try:
            os.remove(PIDFILE)
        except OSError:
            pass
        return False
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/PID", str(pid), "/F"], capture_output=True, creationflags=0x08000000)
        else:
            os.kill(pid, 15)
    except OSError:
        pass
    try:
        os.remove(PIDFILE)
    except OSError:
        pass
    return True


# ---------- who is who: the phone and this computer prove they know the secret, without sending it (version 11) ----------
# Over the cable the phone finds this program at 127.0.0.1 – and any other computer's, or any app that listens there.
# So it never sends the secret to find out: it asks /hello with a random word, only the computer with that very secret
# can answer it, and every request after that is signed with the secret instead of carrying it.

SHORT_SECRET = 16  # a shorter one could be guessed from one answer of /hello: such a secret is not used over the cable
_BOOT = secrets.token_bytes(32)  # the words /hello gives out are this run's own
_SEEN = {}  # signed requests seen → when they are forgotten: one caught on the way cannot be sent again
_SEEN_LOCK = threading.Lock()
SESSION_S = 600


def mac(key, *parts):
    return hmac.new(str(key).encode(), "\n".join(str(p) for p in parts).encode(), hashlib.sha256).hexdigest()


def _session(now=None):
    t = str(int(now or time.time()))
    return t + "." + hmac.new(_BOOT, t.encode(), hashlib.sha256).hexdigest()[:32]


def _session_ok(s):
    t = s.partition(".")[0]
    return t.isdigit() and len(t) < 12 and secrets.compare_digest(_session(int(t) or 1).encode(), s.encode()) and abs(time.time() - int(t)) < SESSION_S


def hello(c):
    """The answer to the phone's random word. Nothing in it says which computer this is to somebody without the secret."""
    out = {"app": "pc-files", "version": VERSION}
    if len(secret) < SHORT_SECRET:
        return {**out, "short": True}
    s, on = _session(), (CABLE.on if CABLE else 0) or 0
    # on: the phone's port that adb holds for this computer now. An app on the phone that listens at another port and
    # passes everything on to this one could read along; the phone uses the cable only at the port named here
    return {**out, "s": s, "on": on, "p": mac(secret, "pc-files hello 1", c, s, on)}


def signed_parts(header):
    """'Chronicle s="…",n="…",b="…",h="…"' → its parts, or None."""
    kind, _, rest = header.partition(" ")
    if kind not in ("Chronicle", "ChroniclePair"):
        return None
    p = dict(re.findall(r'([snbh])="([0-9a-f.]{8,80})"', rest))
    return {**p, "kind": kind} if len(p) == 4 else None


def signature_ok(p, key, method, path, rid):
    return secrets.compare_digest(mac(key, "pc-files request 1", p["s"], p["n"], method, path, p["b"], rid).encode(), p["h"].encode())


def first_time(n):
    """False for a signed request that was here before."""
    now = time.time()
    with _SEEN_LOCK:
        for k in [k for k, t in _SEEN.items() if t < now]:
            del _SEEN[k]
        if n in _SEEN:
            return False
        _SEEN[n] = now + SESSION_S * 2 + 5
        return True


# A save or a click whose answer was lost because the cable was pulled is sent again over Wi-Fi, with the same number:
# it is done once, and the second time gets the first one's answer (commands have their own number, the job id).
_ONCE = {}
_ONCE_LOCK = threading.Lock()


def only_once(rid, work):
    if not re.fullmatch(r"[0-9a-f]{16,40}", rid or ""):
        return work()
    now = time.time()
    with _ONCE_LOCK:
        for k in [k for k, v in _ONCE.items() if v["at"] < now - 300 and v["done"].is_set()]:
            del _ONCE[k]
        one = _ONCE.get(rid)
        mine = one is None
        if mine:
            one = _ONCE[rid] = {"at": now, "done": threading.Event(), "out": None, "error": None}
    if mine:
        try:
            one["out"] = work()
        except BaseException as e:  # noqa: BLE001 – the second request gets the same refusal
            one["error"] = e
        one["done"].set()
    elif not one["done"].wait(110):
        raise Refused(504, "the same request is still being worked on")
    if one["error"] is not None:
        raise one["error"]
    return one["out"]


# ---------- the USB cable (--cable): Android's own adb makes this program reachable at 127.0.0.1 on the phone ----------

CABLE_PORTS = range(8766, 8774)  # looked at by the app, in this order (src/pccable.js has the same)
ANDROID_APP = "dev.chronicle.app"
GET_ADB = "https://developer.android.com/tools/releases/platform-tools"
CABLE_PHONES = os.path.join(config_dir(), "cable-phones.json")
PROXY_SAVED = os.path.join(config_dir(), "proxy-before.json")
CABLE_POLL = float(os.environ.get("PC_FILES_CABLE_POLL") or 2)
NO_WINDOW = {"creationflags": 0x08000000} if IS_WIN else {}


def _load(path, otherwise):
    try:
        with open(path, encoding="utf-8") as f:
            v = json.load(f)
        return v if isinstance(v, type(otherwise)) else otherwise
    except (OSError, ValueError):
        return otherwise


def _remove(path):
    try:
        os.remove(path)
    except OSError:
        pass


class AdbError(Exception):
    pass


class AdbDown(AdbError):
    """No adb server answers on this computer."""


def _adb_read(s, n):
    out = b""
    while len(out) < n:
        got = s.recv(n - len(out))
        if not got:
            raise AdbError("adb closed the connection")
        out += got
    return out


def _adb_block(s):
    try:
        n = int(_adb_read(s, 4), 16)
    except ValueError:
        raise AdbError("the program on adb's port does not answer like adb")
    return _adb_read(s, n).decode("utf-8", "replace")


def _adb_okay(s):
    st = _adb_read(s, 4)
    if st == b"FAIL":
        raise AdbError(_adb_block(s) or "adb refused")
    if st != b"OKAY":
        raise AdbError("the program on adb's port does not answer like adb")


def adb_port():
    p = os.environ.get("ANDROID_ADB_SERVER_PORT") or ""
    return int(p) if p.isdigit() and 0 < int(p) < 65536 else 5037


def adb_ask(service, serial="", want="", timeout=8):
    """One question to the adb server that runs on this computer, in its own language – not with the adb program: one
    of another version (Android Studio's) would end the server and start its own, again and again.
    want: "block" (an answer with its length), "status" (done or refused), "port" (done, and a port), "text" (until it ends)."""
    try:
        s = socket.create_connection(("127.0.0.1", adb_port()), 3)
    except OSError as e:
        raise AdbDown(str(e))
    try:
        s.settimeout(timeout)
        for q in (["host:transport:" + serial] if serial else []) + [service]:
            data = q.encode()
            s.sendall(b"%04x" % len(data) + data)
            _adb_okay(s)
        if want == "block":
            return _adb_block(s)
        if want in ("status", "port"):
            _adb_okay(s)
            return _adb_block(s) if want == "port" else ""
        out = b""
        while want == "text" and len(out) < 65536:
            got = s.recv(4096)
            if not got:
                break
            out += got
        return out.decode("utf-8", "replace")
    except OSError as e:
        raise AdbError(f"adb did not answer ({e})")
    finally:
        s.close()


def find_adb(given=""):
    """The adb program: the file or folder given, on PATH, in the Android SDK, or a platform-tools folder next to this
    script. "" when there is none. It is never downloaded."""
    exe = "adb.exe" if IS_WIN else "adb"
    home = os.path.expanduser("~")
    here = os.path.dirname(os.path.abspath(__file__))
    places = []
    if given:
        g = os.path.abspath(os.path.expanduser(given.strip().strip('"')))
        places += [g, os.path.join(g, exe), os.path.join(g, "platform-tools", exe)]
    # PATH by hand: Windows' own search looks in the current folder first, where any download could be called adb.exe
    places += [os.path.join(d.strip('"'), exe) for d in (os.environ.get("PATH") or "").split(os.pathsep) if os.path.isabs(d.strip('"'))]
    sdks = [os.environ.get("ANDROID_HOME"), os.environ.get("ANDROID_SDK_ROOT")]
    if IS_WIN:
        sdks += [os.path.join(os.environ.get("LOCALAPPDATA") or home, "Android", "Sdk"), r"C:\Android", r"C:\\"]
    elif sys.platform == "darwin":
        sdks += [os.path.join(home, "Library", "Android", "sdk"), "/opt/homebrew", "/usr/local"]
    else:
        sdks += [os.path.join(home, "Android", "Sdk"), "/usr/lib/android-sdk", "/opt/android-sdk"]
    places += [os.path.join(d, "platform-tools", exe) for d in [*sdks, here, os.path.join(home, "Downloads")] if d]
    for p in places:
        if os.path.isfile(p) and os.path.basename(p).lower() in ("adb", "adb.exe") and (IS_WIN or os.access(p, os.X_OK)):
            return p
    return ""


NO_ADB = (
    "adb was not found. It is Google's small program for reaching a phone over USB, and pc-files does not download it by itself. "
    f"Get “SDK Platform-Tools” for your system from {GET_ADB} , unzip it, and give its folder: --adb \"FOLDER\" "
    "(or unzip it next to pc-files.py). Nothing else is missing."
)


def adb_start(exe):
    """Starts the adb server. Its output is not read: the server keeps the pipe open, and reading it would never end."""
    try:
        r = subprocess.run([exe, "start-server"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=40, **NO_WINDOW)
    except (OSError, subprocess.SubprocessError) as e:
        return str(e)
    return f"it ended with code {r.returncode}. Another program may use its port 5037, or its folder is damaged" if r.returncode else ""


def adb_devices():
    out = []
    for line in adb_ask("host:devices-l", want="block").splitlines():
        m = re.match(r"(\S+)\s+(no permissions|\S+)(.*)$", line)
        if m:
            model = re.search(r"\bmodel:(\S+)", m[3])
            out.append({"serial": m[1], "state": m[2], "name": (model[1].replace("_", " ") if model else m[1])[:40], "wifi": bool(re.search(r":\d+$|\._adb", m[1]))})
    return out


def choose_phone(devs, wanted="", known=()):
    """→ (the phone to use or None, what is wrong as a short word, the same in plain words)."""
    usb = [d for d in devs if not d["wifi"]]
    if wanted:
        usb = [d for d in devs if d["serial"] == wanted]
        if not usb:
            return None, "no device", f"The phone {wanted} (given with --phone) is not connected. Plug it in, or start without --phone to use whichever phone is there."
    elif any(not d["serial"].startswith("emulator-") for d in usb):
        usb = [d for d in usb if not d["serial"].startswith("emulator-")]
    ready = [d for d in usb if d["state"] == "device"]
    if len(ready) > 1:
        old = [d for d in ready if d["serial"] in known]
        if len(old) == 1:
            ready = old
        else:
            names = ", ".join(f"{d['name']} ({d['serial']})" for d in ready)
            return None, "more than one device", f"More than one phone is plugged in: {names}. Nothing was opened on any of them. Unplug the other one, or say which: --phone {ready[0]['serial']}"
    if ready:
        return ready[0], "", ""
    states = {d["state"]: d for d in usb}
    if "unauthorized" in states or "authorizing" in states:
        d = states.get("unauthorized") or states["authorizing"]
        return None, "unauthorized", (
            f"The phone {d['name']} is plugged in, but it has not allowed this computer yet. Unlock the phone: it asks “Allow USB debugging?” – "
            "tick “Always allow from this computer” and tap Allow. If it does not ask: unplug the cable and plug it in again, or on the phone "
            "Developer options › Revoke USB debugging authorizations, then plug it in again."
        )
    if "no permissions" in states:
        return None, "no permission", "Linux does not let you use the phone's USB port. Install your system's Android rules (Debian and Ubuntu: sudo apt install android-sdk-platform-tools-common), then unplug the phone and plug it in again."
    if usb:
        d = usb[0]
        return None, "not ready", f"The phone {d['name']} is plugged in but not ready ({d['state']}). Unlock it; if that does not help, unplug the cable and plug it in again."
    return None, "no device", (
        ("The phone is only connected over Wi-Fi debugging, not by cable. " if devs else "No phone found on the USB cable. ")
        + "Plug it in with a cable that carries data (some only charge). On the phone, turn on USB debugging: Settings › About phone, tap Build number "
        "seven times, then Developer options › USB debugging. On Windows some phones also need their maker's USB driver."
    )


def _leftovers(own=0):
    """What a copy that was killed left on the phone (its own reverse rules) is taken away, once it is really gone."""
    try:
        names = [n for n in os.listdir(config_dir()) if re.fullmatch(r"cable-run-\d+\.json", n)]
    except OSError:
        return
    for n in names:
        path = os.path.join(config_dir(), n)
        r = _load(path, {})
        if r.get("to") != own and _listening(r.get("to")):
            continue  # that copy still runs (own: this one listens there now, so the other is gone)
        try:
            _unreverse(r.get("serial"), r.get("on"), r.get("to"))
            if r.get("forward"):
                adb_ask(f"host-serial:{r['serial']}:killforward:tcp:{int(r['forward'])}", want="status")
        except (AdbError, ValueError, TypeError):
            pass  # no adb, or the phone is gone: its rules went with it
        _remove(path)


def _listening(p):
    try:
        socket.create_connection(("127.0.0.1", int(p)), 1).close()
        return True
    except (OSError, ValueError, TypeError):
        return False


def _reversed(serial):
    """The phone's rules: {port on the phone: port here}. Another computer's are in it too."""
    out = {}
    for line in adb_ask("reverse:list-forward", serial, "block").splitlines():
        m = re.search(r"tcp:(\d+)\s+tcp:(\d+)\s*$", line)
        if m:
            out[int(m[1])] = int(m[2])
    return out


def _unreverse(serial, on, to):
    if serial and on and _reversed(serial).get(int(on)) == int(to):
        adb_ask(f"reverse:killforward:tcp:{int(on)}", serial, "status")


class Cable:
    """Watches for the phone and keeps this program reachable on it: after a replug, an adb restart, or sleep."""

    def __init__(self, port, adb="", phone="", internet="", pair_until=0):
        self.port, self.adb, self.wanted, self.internet, self.pair_until = port, adb, phone, internet, pair_until
        self.lock = threading.RLock()
        self.wake, self.ended = threading.Event(), False
        self.word, self.words = "", ""
        self.serial = self.name = self.made = None
        self.on = 0  # the port on the phone
        self.checked = self.adb_at = 0
        self.offers, self.offered = {}, set()  # one-time keys for a first pairing · phones asked in this pairing time
        self.relays = {}  # the last one each phone said
        self.relay, self.net = 0, None  # the app's port for "Share internet over the cable"
        self.phones = _load(CABLE_PHONES, [])
        self.runfile = os.path.join(config_dir(), f"cable-run-{port}.json")

    # -- what happened, said once

    def say(self, word, words):
        if (word, words) != (self.word, self.words):
            self.word, self.words = word, words
            print("cable: " + words, flush=True)

    def status(self):
        with self.lock:
            return {"state": self.word or "starting", "words": self.words, "phone": self.name or "", "on": self.on, "pairing": time.time() < self.pair_until, "internet": self.internet, "sharing": self.net.words() if self.net else ""}

    def run(self):
        _leftovers(self.port)
        while not self.ended:
            try:
                with self.lock:
                    if not self.ended:
                        self.step()
            except AdbError as e:
                self.lost(gone=False)
                self.say("adb", f"adb answered: {str(e)[:200]}. Trying again.")
            except Exception as e:  # noqa: BLE001 – the cable must not end the sharing over Wi-Fi
                self.lost(gone=False)
                self.say("error", f"{type(e).__name__}: {e}")
            self.wake.wait(CABLE_POLL)
            self.wake.clear()

    def step(self):
        try:
            devs = adb_devices()
        except AdbDown:
            self.lost()
            return self.start_adb()
        d, word, words = choose_phone(devs, self.wanted, self.phones)
        if not d:
            self.lost()
            return self.say(word, words)
        if d["serial"] != self.serial:
            self.lost(gone=self.serial is not None)  # (None after a question that went wrong: the rule on the phone is still there)
            self.serial, self.name = d["serial"], d["name"]
            self.relay = self.relays.get(self.serial, 0)  # adb was restarted: the app does not notice, and shares on
        self.reach()
        if self.on:
            self.maybe_offer()
            self.share()

    def start_adb(self):
        exe = find_adb(self.adb)
        if not exe:
            return self.say("no adb", NO_ADB)
        if time.time() - self.adb_at < 5 * CABLE_POLL:
            return  # not again at once: it may not be able to start
        self.adb_at = time.time()
        if self.word != "adb":
            self.say("adb", "adb is not running; starting it.")
        why = adb_start(exe)
        if why:
            self.say("adb", f"adb ({exe}) could not be started: {why}")

    def lost(self, gone=True):
        """The phone is gone, or adb is, and its rules with it. gone=False: only a question went wrong, the rules are still there."""
        if gone:
            self.made = None
        if self.net:
            self.net.stop()
            self.net = None
        self.serial = self.name = None
        self.on = self.checked = self.relay = 0
        self.offers.clear()

    def reach(self):
        now = time.time()
        if self.on and now - self.checked < 3 * CABLE_POLL:
            return
        there = _reversed(self.serial)
        if self.on and there.get(self.on) == self.port:
            self.checked = now
            return
        if self.on and self.net:
            # adb was restarted by another program, or the cable was out, between two looks: the way to the phone's relay
            # went with the rule. The app noticed nothing and says the same port as before, so it is built anew here
            self.net.stop()
            self.net = None
        self.on = 0
        if self.made and self.made[0] == self.serial and there.get(self.made[1]) == self.port:
            self.on = self.made[1]
        for p in [] if self.on else CABLE_PORTS:
            if p in there:
                continue  # another computer's, or another program's: never taken away
            try:
                adb_ask(f"reverse:forward:norebind:tcp:{p};tcp:{self.port}", self.serial, "status")
            except AdbDown:
                raise
            except AdbError as e:
                if "bind" in str(e).lower():
                    continue  # an app on the phone has that port
                raise
            self.on = p
            break
        if not self.on:
            # all are taken; one of them leads here (from copies of this program that were killed)
            self.on = next((p for p, to in there.items() if to == self.port and p in CABLE_PORTS), 0)
        if not self.on:
            return self.say("ports taken", f"The phone's ports {CABLE_PORTS[0]}–{CABLE_PORTS[-1]} are all in use by other programs. Restart the phone, then plug it in again.")
        self.checked, self.made = now, (self.serial, self.on)
        self.note()
        self.say("on", f"{self.name} is on the cable; Chronicle finds this computer by itself.")

    def note(self):
        os.makedirs(config_dir(), exist_ok=True)
        save_private(self.runfile, {"serial": self.serial, "on": self.on, "to": self.port, "forward": self.net.forward if self.net else 0})

    # -- the first pairing

    def open_pairing(self, seconds=600):
        with self.lock:
            self.pair_until = time.time() + seconds
            self.offered.clear()
            if not self.on:
                return self.words or "Looking for the phone…"
            return self.offer()

    def maybe_offer(self):
        if time.time() < self.pair_until and self.serial not in self.phones and self.serial not in self.offered:
            self.offer()

    def offer(self):
        """Opens Chronicle on the phone in the cable with a one-time key. The app asks the person there; the secret is
        fetched with the key after their yes, so it is in no link and in no log. The key goes beside the link (--es): Android
        may write a link to its own log."""
        from urllib.parse import quote

        self.offered.add(self.serial)
        key = secrets.token_hex(16)
        self.offers = {key: time.time() + 300}
        link = f"chronicle://pc?cable={self.on}&n={quote(socket.gethostname()[:24], safe='')}"
        out = adb_ask(f"shell:am start -a android.intent.action.VIEW -n {ANDROID_APP}/{ANDROID_APP}.MainActivity -d '{link}' --es k {key}", self.serial, "text", 20)
        if "Error" in out or "Exception" in out:
            words = f"Chronicle is not installed on {self.name}, or it could not be opened there. Install it, then run: pc-files.py --pair-cable" if "does not exist" in out else f"Chronicle could not be opened on {self.name}: {out.strip().splitlines()[-1][:200]}"
        else:
            words = f"{self.name} asks whether to connect this computer – answer there."
        print("cable: " + words, flush=True)
        return words

    def redeem(self, key):
        with self.lock:
            until = self.offers.pop(key, 0)
            if until < time.time():
                return False
            self.remember()
            return True

    def remember(self):
        if self.serial and self.serial not in self.phones:
            self.phones = [*self.phones, self.serial][-20:]
            save_private(CABLE_PHONES, self.phones)

    # -- the app says it is connected, and whether it shares its internet

    def announce(self, on, relay):
        with self.lock:
            if self.on and on == self.on:
                self.remember()
                if relay != self.relay and self.net:
                    self.net.stop()
                    self.net = None
                self.relay = self.relays[self.serial] = relay
        self.wake.set()

    def share(self):
        if not (self.internet and self.relay):
            if self.net:
                self.net.stop()
                self.net = None
                self.note()
            return
        if not self.net:
            net = PhoneNet(self.serial, self.relay, self.internet == "windows")
            net.open()
            self.net = net
            self.note()  # written before it is used: a copy that is killed leaves nothing nobody knows of
        self.net.look()

    def stop(self):
        proxy_restore()  # before waiting for the lock: whatever hangs there, Windows gets its own setting back
        with self.lock:
            if self.ended:
                return
            self.ended = True
            serial, on = self.serial, self.on
            self.lost()
            try:
                _unreverse(serial, on, self.port)
            except AdbError:
                pass
            _remove(self.runfile)
        self.wake.set()


# ---------- the phone's internet over the cable (--cable-internet, --windows-proxy) ----------


def pump(a, b, gone):
    try:
        while True:
            data = a.recv(65536)
            if not data:
                break
            b.sendall(data)
        b.shutdown(socket.SHUT_WR)  # this side is done; the other may still be sending
    except OSError:
        gone()


class PhoneNet:
    """An http proxy for this computer only (127.0.0.1). What it is given goes through adb to the app's relay, which
    does the looking up, the refusing and the connecting. Each connection begins with both sides proving the secret:
    other apps on the phone can reach the relay's port, and could take it over."""

    PORT = 8768

    def __init__(self, serial, relay, windows):
        self.serial, self.relay, self.windows = serial, relay, windows
        self.forward = 0
        self.server, self.port = None, 0
        self.open_now = threading.BoundedSemaphore(200)
        self.socks, self.lock = set(), threading.Lock()
        self.looked, self.works, self.failed, self.accept_errors = 0, None, 0, 0

    def words(self):
        if not self.works:
            return "waiting for the phone" if self.works is None else "the phone's relay does not answer"
        return f"on – http proxy 127.0.0.1:{self.port}" + (" (set in Windows)" if self.windows else "")

    def open(self):
        self.forward = int(adb_ask(f"host-serial:{self.serial}:forward:tcp:0;tcp:{int(self.relay)}", want="port"))
        for p in (self.PORT, 0):
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                if not IS_WIN:
                    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                s.bind(("127.0.0.1", p))
                s.listen(64)
                break
            except OSError:
                s.close()
        else:
            adb_ask(f"host-serial:{self.serial}:killforward:tcp:{self.forward}", want="status")
            raise AdbError("no free port for the internet proxy")
        self.server, self.port = s, s.getsockname()[1]
        threading.Thread(target=self.accept, args=(s,), daemon=True).start()

    def accept(self, s):
        """Takes connections. An error here can come back at once, for ever (no more files): so each waits longer, and
        after a few it ends instead of going round."""
        errors = 0
        while self.server is s:
            try:
                c, _ = s.accept()
                errors = 0
            except OSError as e:
                if self.server is not s:
                    return
                errors += 1
                self.accept_errors += 1
                if errors >= 5:
                    print(f"cable: the internet proxy stopped: {e}", flush=True)
                    self.failed = 99
                    return
                time.sleep(0.2 * errors)
                continue
            if not self.open_now.acquire(blocking=False):
                c.close()
                continue
            threading.Thread(target=self.serve, args=(c,), daemon=True).start()

    def connect(self, timeout=8):
        """A connection to the app's relay, after both have proved the secret."""
        up = socket.create_connection(("127.0.0.1", self.forward), 3)
        try:
            end = time.monotonic() + timeout  # for all of it: one letter now and then does not make it longer
            m = re.fullmatch(rb"CHRONICLE-RELAY 1 ([0-9a-f]{32})\n", _line(up, end))
            if not m:
                raise OSError("not Chronicle's relay")
            theirs, mine = m[1].decode(), secrets.token_hex(16)
            up.sendall(f"{mine} {mac(secret, 'relay computer 1', theirs, mine, int(self.relay))}\n".encode())
            if not secrets.compare_digest(_line(up, end), f"OK {mac(secret, 'relay phone 1', theirs, mine, int(self.relay))}\n".encode()):
                raise OSError("the relay does not know this computer's secret")
            up.settimeout(None)
            return up
        except BaseException:
            up.close()
            raise

    def serve(self, c):
        up = None
        try:
            up = self.connect()
            with self.lock:
                if self.server is None:
                    raise OSError("stopped")
                self.socks.update((c, up))
            for s in (c, up):
                s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                s.setsockopt(socket.SOL_SOCKET, socket.SO_KEEPALIVE, 1)

            def gone():
                for s in (c, up):
                    try:
                        s.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass

            t = threading.Thread(target=pump, args=(up, c, gone), daemon=True)
            t.start()
            pump(c, up, gone)
            t.join()
        except OSError:
            pass
        finally:
            with self.lock:
                self.socks.difference_update((c, up))
            for s in (c, up):
                if s:
                    s.close()
            self.open_now.release()

    def look(self):
        """Whether the relay answers; Windows is pointed at it only while it does."""
        if time.time() - self.looked < 2 * CABLE_POLL and self.works is not None:
            return
        self.looked = time.time()
        try:
            if self.failed >= 99:
                raise OSError("stopped")
            self.connect(4).close()
            self.failed = 0
        except OSError:
            self.failed += 1
        now = self.failed == 0 or (bool(self.works) and self.failed < 2)
        if now == self.works or (self.works is None and 0 < self.failed < 3):
            return
        self.works = now
        if now:
            print(f"cable: this computer can use the phone's internet: http proxy 127.0.0.1:{self.port}", flush=True)
            if self.windows:
                print("cable: " + proxy_set(f"127.0.0.1:{self.port}"), flush=True)
        else:
            print("cable: the phone's internet is off (Chronicle stopped sharing, or was closed)", flush=True)
            if self.windows:
                proxy_restore()

    def stop(self):
        s, self.server = self.server, None
        if self.windows:
            proxy_restore()  # first: programs must not be pointed at a port that is closing
        if s:
            try:
                s.shutdown(socket.SHUT_RDWR)  # wakes accept() where close() alone does not
            except OSError:
                pass
            s.close()
        with self.lock:
            left = list(self.socks)
        for c in left:
            try:
                c.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        try:
            adb_ask(f"host-serial:{self.serial}:killforward:tcp:{self.forward}", want="status")
        except AdbError:
            pass


def _line(s, end, most=200):
    out = b""
    while not out.endswith(b"\n"):
        s.settimeout(max(0.01, end - time.monotonic()))
        b = s.recv(1)
        if not b or len(out) >= most:
            raise OSError("no answer")
        out += b
    return out


# Windows' own proxy setting (Settings › Network › Proxy), for this user. What was there is saved before it is changed.
PROXY_KEYS = ("ProxyEnable", "ProxyServer", "ProxyOverride", "AutoConfigURL")
PROXY_REG = r"Software\Microsoft\Windows\CurrentVersion\Internet Settings"
FAKE_REG = os.environ.get("PC_FILES_FAKE_REGISTRY") or ""  # for tests: a file in place of the registry
PROXY_LOCK = threading.RLock()


def proxy_read():
    """{name: [kind, value] or None when it is not there}"""
    if FAKE_REG:
        have = _load(FAKE_REG, {})
        return {k: have.get(k) for k in PROXY_KEYS}
    import winreg

    out = {}
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, PROXY_REG) as h:
        for k in PROXY_KEYS:
            try:
                v, kind = winreg.QueryValueEx(h, k)
                out[k] = [kind, v]
            except FileNotFoundError:
                out[k] = None
    return out


def proxy_write(values):
    if FAKE_REG:
        have = {**_load(FAKE_REG, {}), **values}
        save_private(FAKE_REG, {k: v for k, v in have.items() if v is not None})
        return
    import ctypes, winreg

    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, PROXY_REG, 0, winreg.KEY_SET_VALUE) as h:
        for k, v in values.items():
            if v is None:
                try:
                    winreg.DeleteValue(h, k)
                except FileNotFoundError:
                    pass
            else:
                winreg.SetValueEx(h, k, 0, v[0], v[1])
    for what in (39, 37):  # INTERNET_OPTION_SETTINGS_CHANGED, INTERNET_OPTION_REFRESH: running programs notice it
        ctypes.windll.wininet.InternetSetOptionW(None, what, None, 0)


def proxy_set(addr):
    if not (IS_WIN or FAKE_REG):
        return f"--windows-proxy is for Windows; here, enter the proxy {addr} in your system's network settings."
    with PROXY_LOCK:
        if not proxy_restore() and _load(PROXY_SAVED, {}):
            return "another pc-files has set Windows' proxy already; that one stays."
        try:
            was = proxy_read()
            save_private(PROXY_SAVED, {"ours": addr, "pid": os.getpid(), "was": was})  # on the disk before anything changes
            # 1 = text, 4 = number. The home network, and names without a dot, stay direct
            proxy_write({"ProxyEnable": [4, 1], "ProxyServer": [1, addr], "ProxyOverride": [1, "<local>;localhost;127.*;10.*;192.168.*;169.254.*;100.*;*.local;" + ";".join(f"172.{n}.*" for n in range(16, 32))], "AutoConfigURL": None})
        except Exception as e:  # noqa: BLE001
            proxy_restore()
            return f"Windows' proxy setting could not be changed: {e}"
    return "Windows uses it now; your own proxy setting comes back when the cable is unplugged or pc-files stops."


def proxy_restore():
    """Puts back what was there before proxy_set – not what another copy has set that is still running."""
    with PROXY_LOCK:
        s = _load(PROXY_SAVED, {})
        if not s:
            return False
        if s.get("pid") != os.getpid() and _is_ours(s.get("pid")) and _listening(str(s.get("ours")).rpartition(":")[2]):
            return False
        try:
            now, was = proxy_read(), s.get("was") or {}
            if (now.get("ProxyServer") or [0, ""])[1] == s.get("ours"):  # else somebody has set another one since: that one stays
                proxy_write({k: was.get(k) for k in PROXY_KEYS})
                print("cable: Windows' own proxy setting is back.", flush=True)
        except Exception as e:  # noqa: BLE001 – kept, so the next start tries again
            print(f"cable: Windows' proxy setting could not be put back: {e}", flush=True)
            return False
        _remove(PROXY_SAVED)
        return True


def cable_tidy():
    """After a copy was stopped or killed: what it left on the phone and in Windows is put back."""
    proxy_restore()
    _leftovers()


def local_call(cfg, path, body):
    """A question to the copy that runs on this computer. → its answer, or None."""
    import urllib.request

    h = cfg.get("host") if cfg.get("host") not in ("0.0.0.0", "", "::", None) else "127.0.0.1"
    key, at = str(cfg.get("secret") or ""), f"http://{h}:{int(cfg.get('port') or 8766)}"
    web = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        # who is it? Another program may listen there while pc-files is not running: it gets neither secret nor question
        c = secrets.token_hex(16)
        with web.open(f"{at}/hello?c={c}", timeout=10) as r:
            j = json.loads(r.read(4096).decode("utf-8"))
        s = str(j.get("s"))
        if len(key) < SHORT_SECRET or not secrets.compare_digest(mac(key, "pc-files hello 1", c, s, j.get("on")).encode(), str(j.get("p")).encode()):
            return None
        data, n = json.dumps(body).encode(), secrets.token_hex(16)
        b = hashlib.sha256(data).hexdigest()
        req = urllib.request.Request(at + path, data=data, headers={"Authorization": f'Chronicle s="{s}",n="{n}",b="{b}",h="{mac(key, "pc-files request 1", s, n, "POST", path, b, "")}"'})
        with web.open(req, timeout=30) as r:
            return json.loads(r.read().decode("utf-8"))
    except (OSError, ValueError, AttributeError):
        return None


def by_hand():
    """A copy with --cable that was started by hand: these commands cannot ask it (its secret is not saved). → a sentence, or ""."""
    try:
        runs = [_load(os.path.join(config_dir(), n), {}) for n in os.listdir(config_dir()) if re.fullmatch(r"cable-run-\d+\.json", n)]
    except OSError:
        return ""
    on = next((r for r in runs if _listening(r.get("to"))), None)
    return f"A copy that was started by hand is on the cable (port {on['to']}). To be asked on the phone again, stop it there (Ctrl+C) and start it with --pair-cable added." if on else ""


def cable_check(cfg, adb, phone):
    """--cable-check: everything about the cable, once, in plain words."""
    exe = find_adb(adb)
    print("adb:     ", exe or "not found")
    try:
        devs = adb_devices()
    except AdbDown:
        if not exe:
            print(NO_ADB)
            return 1
        why = adb_start(exe)
        try:
            devs = adb_devices()
        except AdbError as e:
            print(f"adb could not be started: {why or e}")
            return 1
    except AdbError as e:
        print("adb answered:", e)
        return 1
    for d in devs:
        print("phone:   ", f"{d['name']} ({d['serial']}): {d['state']}" + (" – over Wi-Fi, not the cable" if d["wifi"] else ""))
    d, _, words = choose_phone(devs, phone, _load(CABLE_PHONES, []))
    print("cable:   ", f"{d['name']} is ready" if d else words)
    st = local_call(cfg, "/cable", {}) if cfg else None
    if not st:
        print("pc-files:", by_hand() or "is not running with --cable now. Start it with your folders and --cable (and --autostart to keep it).")
    else:
        print("pc-files:", st.get("words") or st.get("state"))
        if st.get("internet"):
            print("internet:", st.get("sharing") or "waiting for “Share internet over the cable” in the app")
    return 0 if d else 1


SCRIPT_COPY = os.path.join(config_dir(), "pc-files.py")
SERVICE = "chronicle-pc-files"


def autostart_paths():
    if IS_WIN:
        return os.path.join(os.environ.get("APPDATA", ""), r"Microsoft\Windows\Start Menu\Programs\Startup", SERVICE + ".vbs")
    if sys.platform == "darwin":
        return os.path.expanduser(f"~/Library/LaunchAgents/dev.chronicle.pc-files.plist")
    return os.path.expanduser(f"~/.config/systemd/user/{SERVICE}.service")


def background_python():
    if IS_WIN:
        # the windowless Python: next to this one, next to the base install (a venv), or on PATH
        for d in (os.path.dirname(sys.executable), os.path.dirname(getattr(sys, "_base_executable", "") or ""), sys.exec_prefix, sys.base_exec_prefix):
            w = os.path.join(d or "", "pythonw.exe")
            if d and os.path.exists(w):
                return w
        return shutil.which("pythonw") or sys.executable
    return sys.executable


def install_autostart():
    """Copies this script next to the saved settings (so moving the download does not break it) and starts it at log-in."""
    if os.path.realpath(__file__) != os.path.realpath(SCRIPT_COPY):  # run from that copy: nothing to copy
        shutil.copyfile(os.path.abspath(__file__), SCRIPT_COPY)
    py = background_python()
    cmd = [py, SCRIPT_COPY, "--from-config", "--log", LOGFILE]
    path = autostart_paths()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if IS_WIN:
        # a .vbs starts it with no window at all (a .cmd in Startup flashes a console window at every log-in)
        # UTF-16 with its mark: Windows Script Host takes any other file for the old code page, and a Python that writes UTF-8 (3.15, or
        # PYTHONUTF8) made C:\Users\José another folder: nothing started, not now and not at log-in (decision 765)
        line = " ".join('""' + c + '""' for c in cmd)
        # (a path in plain letters stays the plain file that it was: nothing new there where it worked)
        with open(path, "w", encoding="ascii" if line.isascii() else "utf-16", newline="") as f:
            f.write(f'CreateObject("WScript.Shell").Run "{line}", 0, False\r\n')
        old = path[: -len(".vbs")] + ".cmd"  # what an earlier version put there
        if os.path.exists(old):
            os.remove(old)
        # started now the same way as at log-in: Windows Script Host runs it with the window hidden (style 0), which
        # works whichever python it is – started directly, some Python installs still got a console window, and closing
        # that window stopped sharing
        subprocess.Popen(["wscript.exe", path], creationflags=0x08000000, close_fds=True)
        return "Windows Startup folder"
    if sys.platform == "darwin":
        items = "".join("<string>" + c.replace("&", "&amp;").replace("<", "&lt;") + "</string>" for c in cmd)
        with open(path, "w") as f:
            f.write(f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>dev.chronicle.pc-files</string><key>ProgramArguments</key><array>{items}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>\n')
        subprocess.run(["launchctl", "unload", path], capture_output=True)
        subprocess.run(["launchctl", "load", "-w", path], capture_output=True)
        return "a LaunchAgent"
    # in quotes: a folder of the path can have a space in its name (decision 765). What else means something there is escaped; systemd
    # takes the $ of the program's own path as it is, and the desktop reads every backslash twice
    line = " ".join('"' + re.sub(r'([\\"])', r"\\\1", c).replace("%", "%%").replace("$", "$$" if n else "$") + '"' for n, c in enumerate(cmd))
    desk_line = " ".join('"' + re.sub(r'([\\"`$])', r"\\\1", c).replace("\\", "\\\\").replace("%", "%%") + '"' for c in cmd)
    if shutil.which("systemctl"):
        with open(path, "w") as f:
            f.write(f"[Unit]\nDescription=Chronicle pc-files\nAfter=network-online.target\n\n[Service]\nExecStart={line}\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n")
        subprocess.run(["systemctl", "--user", "daemon-reload"], capture_output=True)
        r = subprocess.run(["systemctl", "--user", "enable", "--now", SERVICE + ".service"], capture_output=True, text=True)
        if r.returncode == 0:
            return "a systemd user service"
    # no systemd (or it refused): the desktop's own autostart, and a copy started now
    desk = os.path.expanduser(f"~/.config/autostart/{SERVICE}.desktop")
    os.makedirs(os.path.dirname(desk), exist_ok=True)
    with open(desk, "w") as f:
        f.write(f"[Desktop Entry]\nType=Application\nName=Chronicle pc-files\nExec={desk_line}\nX-GNOME-Autostart-enabled=true\n")
    subprocess.Popen(cmd, start_new_session=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return "the desktop's autostart"


def remove_autostart():
    path = autostart_paths()
    if sys.platform == "darwin":
        subprocess.run(["launchctl", "unload", "-w", path], capture_output=True)
    elif not IS_WIN and shutil.which("systemctl"):
        subprocess.run(["systemctl", "--user", "disable", "--now", SERVICE + ".service"], capture_output=True)
    for p in (path, path[: -len(".vbs")] + ".cmd", os.path.expanduser(f"~/.config/autostart/{SERVICE}.desktop")):
        try:
            os.remove(p)
        except OSError:
            pass
    stop_background()


# ---------- --setup: a small window that does the setting up (no commands to type) ----------


def _setup_health(host, port, secret, timeout=1.5):
    import urllib.error, urllib.request

    h = "127.0.0.1" if host in ("0.0.0.0", "", "::", None) else host
    req = urllib.request.Request(f"http://{h}:{int(port)}/health", headers={"Authorization": "Bearer " + str(secret or "")})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=timeout) as r:
            return "ok", json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return ("auth" if e.code == 401 else "down"), None
    except Exception:
        return "down", None


def _setup_console_python():
    exe = sys.executable
    if IS_WIN and exe.lower().endswith("pythonw.exe"):
        alt = os.path.join(os.path.dirname(exe), "python.exe")
        if os.path.isfile(alt):
            return alt
    return exe


def _setup_phone(cfg):
    """(home address, Tailscale address or "", the pairing link) for a saved config."""
    addr, ts = addresses(cfg.get("host", "0.0.0.0"), int(cfg.get("port") or 8766))
    ts = ts or ""
    return addr, ts, pairing_link(addr, str(cfg.get("secret") or ""), ts.split("//")[-1].rsplit(":", 1)[0] if ts else "")


def _setup_run(folders, write, full, dotfiles, port, extra=()):
    """Runs this script --autostart with those settings, from a temp copy: install_autostart() copies the running
    file into the settings folder, and a file cannot be copied onto itself."""
    import tempfile

    tmp = tempfile.mkdtemp(prefix="pc-files-setup-")
    try:
        tmp_script = os.path.join(tmp, "pc-files.py")
        shutil.copyfile(os.path.abspath(__file__), tmp_script)
        a = [_setup_console_python(), tmp_script, *folders]
        if write:
            a.append("--write")
        if full:
            a.append("--full")
        if dotfiles:
            a.append("--dotfiles")
        a += ["--port", str(port), "--no-qr", "--autostart", *extra]
        return subprocess.run(a, capture_output=True, text=True, errors="replace", timeout=120, creationflags=0x08000000 if IS_WIN else 0)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---------- extras (Windows): the screen helper (pc-screen: the UAC prompt + the lock screen) and the boot task (reachable before sign-in) ----------
# The setup window's two ticks pass the wanted state to this:  pc-files.py --extras "screen=1 boot=1"  (as Administrator).

EXTRA_DIR = r"C:\ProgramData\pc-screen"
SCREEN_TASK = "pc-screen"
BOOT_TASK = "pc-files-boot"

_PC_SCREEN_PS1_Z = """
eNq1O/1b20bSv/NXbHU8h3Sxhe2QTye5A0MSmhA4DE37Qp6rLK2xiqxVpRW2S/nfb2Z29S0T0sub9sHar5nZmdn50ipyYmduXiQy9sOrL5tHwu
PsNdsKnDR0Zzzesjb+xiK3m7gx5+FLFnCZYHvqBzxhCefMCT3mBr57zeSMMzWPHhfOio3TMJn5IWee4EmH+aEbpB4gognnuyMWxWIeSQKCXYEA
OAqGDYgZy+hgLAZQzEnY+Jfx2cERMxPo9tKAw0InuWaOZIl0YplGls0+cB4lTADehYivYbUT+Dcc0Cc+bA8ROa7EHleEiQiAbJ4kvtA49RrWwJ
mvR2R6BXsrgkAsEoJ6+Onk/Ix5PLmWImLmPp86aSA77LMfBuJKhEzE+c71LKtDOIt/CY9vgLX9wTO7B//1Xz5/9vQF7CVYdYhN+MSkYA5znSDg
cUZO6CkapLgGAUyBr2z08vIkFlcg4H1HOpe5GC9pjr2xeRDHIt4FVojwJOZTHvPQJfGPgbKtjU3Pj7G1Dg7MADbrGbBHD/hwOV4lks8fD7KOE7
Hg8XjGg+Dypm/3LiNsJ9i2+ZJvbWxsJrELMP61tZEmqBoKwLDSskfAZU6EJvY7HvLYd2sz9n3nKhSJ9N2kPhI7C2i299qHc+eqOXp4XOv4xGWt
5zQNpT/n9mEoeSyiMcjNd3kd+Rlf1heezWLueE2cn/nEHruxH0kbgPmgs384uOPhxkaUTuCIoYbD/uC4OUnCPtLRYLcbqDUX+0FwOI9ELE0DlD
fkweOBYX1h1YVAC4yx1A8l+3w2fsflLp2DkToGY6XTh55pDRtQHe/GiXyA2mFjLj86iSTtAcnJOOWAqopjIkTAjiMOiiWAK8kZqpwJvDqRMZt1
FA2O63aYSCXT/aCX3wnzfhrBvh3JCe/B0iwwlHHrXkfKGK2TZP48Ug9yFfEKbR5YFk3bGPC6QMgKhk318wGUHaT2e8pBKZygw0YzJwZqgUj9ZJ
+HvgvW1fpCQBKCwcZnu6dn5yeHn94es9tMWojfnQwL4aFtZkF0ysk4eB143lfmAx/PfBnwYXmxt/i5A39+wT8/j/0/OLWyh59HAlQXyUqov9p8
6wfBLvDDn6SSpr8NnKukIGYGMmGL8Uws1AHvAKkZYYN8mmZaQfOgw2Zj6R2GUSrV43Eq82cS6JDdPZS/VSaenB6PDsbj/yAXT492zw6PPxXMzF
RO6yHgU+evxjA9fOjhltWMQy+n6MHa+BDBN5R1BNgk1xTsJufAsYq+agVwoih/duderr2Rkz9KeCSQfpidsSmKL5/Aw5sCxgJggNmvKGHiK61v
42nkt5zOsrVp21sgEv4eHFfA89MPUAjM9jYbo89OcDtAMvmvK7BHYeZe2cKXM+rWLlh5NzGtOOGtBOYpD4s+xWanXKZxqPxhyBdAOOwUZNTts2
3WHYAPZVPHD9KY20RI1Uoi18aRswgPQ20RTeJkglDaZWFpM4z/tBzZIgAdCNMgGOZDUwGSBptt3jggNtyxngw+TepHnuytPjlzbhrZngzLYv6U
mUSFFdm5mWavXyNRgFwhi4ZsAgiuM7XFf7gQBxUpFsgbWQOcKKgqqxpYuWFl7Q8NG74IbCXPDuste71en/2pHgbZw3OlQmjNC4SDGtyGhSb8sH
7Qo3+Zytr/B961w8B+9BVYNMS45bJmkePIUT0uMwBZnfgoClCEkqaDj4N+253A0BHYvpkT2Gghj6cm2n4xNUuTLTU5N7uwBsUDCtO7vPRUmGfQ
FG0vYUKf2iVLCX29ggntB6wYp9MjrtGOtJgHYEJHKWHJEmhWVRpTJ0iUpJ638hW1QlmB7OTnp5xEBXrP47jEo3fK6MGWHg/I8pml6U2ZlHsKF5
prAczJxWb2gTz2CPGtARn5dmbHa6BxRFnt0lINOEKp5PZdDd9t3LVHVZ9V8N+MqlJge5uV06cHjwk5N60hymRMG+YYwo4WI6qBf0OAAxPVfjN8
JeP6jaS/q4MiQqXvfQOowtY/gJ71LoMwAz2jNIZcRGZ+2LyPZQehjFcnAlfCqYTFeECOJ79BunAYgsWdUxD9eQ3N786PD0thKcWA3hLEtpL84g
ubpFPVGfBQHQ9shJx/C3P0plSYf8TBa7iJSZi+lcPj3E3sR/7uwgEmwTOE7xJmZdtwvwEqMXwMySPprpI8bJQSWdi+rzafgF3MnPaDorMsMjs6
Ph8fqKy4Et0ih71VHoIR2rkAIjHBzIPODsMEqx5TAuWx802xYkbNh4Nf9vZr1KQqoL3BMMt1wipJ0/+VioMlOjlfFjScA+qLtz4PvOPpNOHS7B
VZWolbc3+4dlppG9f+X2JEnQdZwpNv8pylCPgvWJL90V+xREjAKQ+4AxowKh3HLPdqU+krz7+HFOU0R2IeweAkKIH9DsD2fDl3ogKgOiUL9TP7
ZvBjjrUNZbLKQPWjeDhAMhJA3V5QAFJULdXPqkpqjiPRB11PS/S8WETfiHwf9iJ5dS/iL8GoSaycPN0I3yOrZSpN9jEeLKwYBIoY7GVG7Jb57K
6zJsijSRbGd3cNDEdokcyyJWhy0gODVY7+MdzMok2CjXGmbyM2iv/gObXn2YyKffSW0EuGEX4BfG4Qoalif69sHaGXqGJ3Q8WLzJu0beQGwmxy
OZEmP1qVqaaCEABseKme1WHv2wb6tSAxROIRg3XkyJl9KlKgKFqyf7CnT548fmL3IPOikSNniQL6zLqsbwH0cNW2cLV24Xu1sMCupNRbQnyLgl
8iSAh4ge2QXx4d/3QAacnu3vj44/nZwRr+fOArs+QISAkxwKYH0MyHC7ivBHydzai4nBuM5hHBVMtPSRUSu4j9kw3YS6AaiDUBI7T71LYeIN7z
0DfdGdDl5rR/J4rRJUK/2yB5B+kskd1GZplOjOOocr3vUxXXiVevVPrc0S74DfvpgybhnjnFrm4NjoVXowOpzf5d59ZQ0X7Rls6EGi+wwRMXG/
093XAiXrSTyHGpOehhc+K413lX7zl2eWSRaMqBbhcNyAN5LKkNiEsEBnyqup/gtDSi56dEq381U0PPCJxYEOEDQjYTc4Vqh4gNPWo8xkbkXHEN
p5+188WDCnJXxkRjnya6ECLGotThBIS/PyAGzHxFaZ8YAJktNp7s6QaW8XWHEu2wLFrSuMPkAALQ/AyhPdbZFyo9GD5gAvvzz6L1tNJ6Vmk9r7
R2Kq3HlVa/0hpUWgeV1n659WSvZu414T9dm7qmE5YPEB6B0D6L/blp2WfiI77BOAzhWPlOKMvpb7b/ISW3P32ANSuwnD85QcpNnT/cFDWRm2oy
HNofeXglZ0hjHzmozjQiv+h9UTBd9uY123K22N//DiOv4PmPrRye5r8Fs7o06RHsdadvlZf2SktfNJe69dpRThQsHuBSpAUp3JpuIY3kHBUCeM
QNn4Cfhd3a43SimAm+Qm19aiGAKYLqqyegoj9o0t9bPsNCwJRMfZkiOYvFgmzEwdLlEVoJCCrD6xDOALvmq5fMgHVhqwnSktX5KZXYsviibi0h
69OmiNLAJ/0Bsl8nfrUKBiWQHhWoKFmEP5platOUK+ZbNP5pNOoTB6Er8HVQVijGEstYcY4g9jqFA+x1CCAwZmC17lLnreOZkCadTAfrO56AuB
7fzjoBr/t9dNwAdqV+FuuigNlXowDghoMlxlsC2Zj77CmIctU68gxGWhE/ew4jrZifvagoRhbGeq6anAePVObSJ4BGX5frX1a7RoUie5G9PzKs
RqV0TlhaMgxAgJyatIzqlCHBuB6i7xkeicCDiZXgf47Ds4nVKAMiSB3X05we/Y+AOoxgQtizUgXZ0ajXG/SoFrujSn46FhqfjkbHJ7/AyGj35O
z89GDv41mOp0kGkFeiQ9HPJvNSfVjGKxA2dAFx+BqV229jMX8/UVvFbbA7NvVD0AqcWEkNaDQP9OcY4jcyQF2iTGjwrl44nFgKub3vJ5EAkwOT
WqWp+EYVf+4ZFVDq/asJUMqnorRfAVvDPWs5LNAVUEl1WJlN2oWHi71hPbv3BK2bar+C9osXL5BWoW2KVoUJvmqkojQkJCZFwOYCwl51SDsqJj
ZneQ/mKIoArAqWd1HIQu8Hbdg8yXIMPhfxCgwKd8B/ESH22Lnh5hxfC6HY3lKRzD4Jr4oi+jwBT7cbx87KJDFWsRVCxZ0DVRYALcmhmH3XYqO0
NfqUzs2WUE+Qgrxhk/wFy3VuwOhdh5qAXlbTOqn42evMz6IQbtgP6s0HRKojEd5AoAb72idoJkx5ybxaKKBxAr8eSNz3IUkbfCLJMGo0qbQe/v
y/kwSNgibEyJ0QiBqu8aVCJdz3UVU+WHoZFmqRv0CxgVmIUfMiEq20MYek1cCd6OyVzgPqDC5bGpji6UOSda6os9BhAuEZdduhwNOdJaN+7DOH
2IpsVR9QCKumQO9xIsPSLieplPgiT/khGgMSALuapjKFKhwqO3jqwGcLVNoAegPZbgqKkvXPfc8LuBoY9HAEflPImqL2xf3eutU7evVOWqVGy6
AchywhCNmxqrHJivpgm6pyb48DziNzBx2QhoB+qj7+vM5DCrXQ46HKI//U8Qd+qXyzX50+FTHJhV2rEss1WN0Qfh49UuqD9QHkZOY2e3UCnikC
qdoTrZ31omfVrW6maKRMqGo1u1dVOS92rr6LxgHzB40lg2xNY2g1aNHTr8gjL6sM1vKjIbZcDtnrTxXfw0MmCYUSQnQTNtBlSwu9G9uGSbhX6F
5h96roruMcPGnIYD3pO2XSM1GhEK6+KioI/0QQGIX+qBeoGcAKez0USvcxEt0flFEpIGstkDJ9gCG/FqATPj8szCNfSoOcNhV59PtcwKGb9IKw
Lhdy2BkRiGUdBZAxNfSRribQpYzCfMG8xLDscRT40tx6tAUIcFrgJ1IHGR/h8ZUu0phNtajdeiD4Fq23dz3PhLw7su5bdYOrcDpyAqt1N/mbbV
V5uGkYnf5XNGVnrfZiJYxIo4tRmIOC2cakFau33W5GAk658L909L0fRYfufAg1mYCiGG99tCvkvfmuj76X3tuotFe2JoRUITzlUbAy30sZoaDw
/qR+Z8j0uwucnCbFa0/hrfJwAjGUtcS1TzlEemHC7TEtG6lLwwrGsDxOWEJ5pkqN6hVTc1ily0930FkBYp0+D9sQqktjKpi1P8e+5Kaitdcpr7
WqaAIVlq4pn/6YAFcfwBvNjt9gOuqA4qnbyceLPP7s7XNM4veAmYlJ8+EQOZG68AIy3MY+w2qPPP+d1aCSUhUNVeBH58ZR90Oz66E8Nq38rig3
kyJOq15tUDqQhhlkukX11scrPPQuAIsuJQHf/5aZysiUn5ndnfKpJZOg7UGZnZgQBDZeMPaXPKEDb8xg/OX2dnHLGRUY6YAfY9ugFXQ3rGxMII
d18EjAsVL3v2ZOAthu8BK0SPE+OFMvGBmWrZOFL8F+6HvWyZBugxW3kdlMgPXS0GB+KGRlJ1iHo62oc2yaFnv9hn0UIjKDTsFBi7JO+zDZc9zr
qxjfXuQpIg5km8DnH4UfmusPKcEuM44FxRnM8dVKVb9laV67dhTMW8xgNRh+dBgtJh8rGnS5JxNzzTpmr/IgilQVluqVkbY7G6D0yItSLj9spq
yVnnKOQFefcMdwjh1vNwjwJrVZ8EHXY4cNAOTexHVWt3zF+lRrRnvwe8rBrL8HeDxOLoyfu3T3zPiC6Q9eV4LzVvMR6M7JPsA538H3S8btpcHx
ds6l8fLSWMQiE86lcYdqi4V2P2zm5/gPudG4J9Qr3dHq5/Wa1l15jerVbU7ck97jOnGh0C4i+yCBMgAGvuMBtFKRpXHJyLO+glMdJLxQjb5bCj
p0FSo6eFcTjiitIb91z80ytAYPIFbrTOTQoS0kfR4H9u4kEUEq+YlTdimVaq+gN65r3jzpRHadppXUykkOgES52gN4yKZMk5dZkKTc1impX2kh
qYMaqzkRi3T/TByEnqlzR4CWvYnICvP41lDv4bfE3scL1+r8v1q/nTcIyLqHlygtAFiulntrWKDYDuHkNlozDGkzBRlgxIwKomUPKoIC/7eJbR
JuB86Q78mZHmmpPOtZM47Ku25an6bdGS0UcjhbdTJnQjbi3kr8G6KRoxq6SkEpxDAczAg6VLfSPVSZg+i/b7VgroUu4PeU5THB8Gi+wlJixXDt
RCwOwqw1jFmu4cYaavKQhQQToT4YPlYAt+G5jXl3D2EnHW+jpPF4czErDSGjSjY01whxDbKkyBm0w/dyzYgzga9VmTujVW+JsMJU7zStoYQQH9
zzZVNP7iAAwFjBzKNsxtv0QxVZC/PXqyJRhNL7G4x44YjiuUGaVYDO7SOIo4DdpX1ozLe1HZXq5mtcwQ8NV9Cw1uiss3uyhQWvM69Zq73b2PrX
xgaoYZcCd/q7D9Fb6BNr6IOt7mn2vZi3C+nLHMJNnrCt6sdVW528Bz9uggSJh3h1Pdna2JimIRknCHuuzM05bkCxF/HqxIB10WozAz9EuwzElQ
1Gy2BdqmAy07jt3bGL2/7dF3Y7uIN+4AuwvrsPRoh1VVEbgugOo68a4QeQ5PzGivYGclJ98tjlv7Mt9eHfViZ5ICzrU98W4o42Cj24UHeFv7x8
iaG1IpJCATiv+NFeCRvBMg0NzPO5pzRi8z92rnK5cgwZX/qS9bU8qNHD+8p/yz+H3CDa8o8jC+o2F5GPYUZvQ8d7m+WArxpxbSY09UJ9SAbbuP
+TsGKd+pryNdukwKVSV1D4uyFHp1RV3c1IBY7d7AOJ7qHH9PzSh4hsDHSHMliNtMOvAslwm5tUr0ZMm5HFuvhppLlZ/jgCRYpbtBpvarpoCzQk
WogQ4PzA+WgjDjTJ5ffT2DhE61Elmj8XWOB9PAC2HzlL0ugGw7QsCwHVvkrZpC9SNiPIPY1fDfj9FQ7BJwFbwM9zgeIld1P6uFNAMrhie6sIr7
h31ecIY7mCSe99z+MhbBJX/KqUOP/A046SPsKkI6KU16iyE/UQ788sQki+tHr7xec7ardv1FaMhiA0gwNJ2pJvuNe0SbWDlGs+md57zpJeT1lY
l4J61h1ziCW9hO3AmfovSguTmg==
"""

_BOOT_PS1 = r'''# Runs from the "pc-files-boot" scheduled task (session 0, no sign-in needed).
# Serves pc-files only while nobody is signed in; once a desktop exists, the
# Startup-folder instance takes over and this one stops its own copy.
$dir  = '@@DIR@@'
$py   = '@@PY@@'
$log  = "$dir\boot.log"
$env:APPDATA     = '@@APPDATA@@'
$env:USERPROFILE = '@@USERPROFILE@@'
$child = $null

function Note($m) { Add-Content $log ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $m) }
function SignedIn { @(Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -gt 0 }).Count -gt 0 }

Note "watcher started, pid $PID, signed in: $(SignedIn)"
while ($true) {
    if (SignedIn) {
        if ($child -and -not $child.HasExited) { $child.Kill(); Note "signed in, stopped boot copy $($child.Id)" }
        $child = $null
    }
    elseif (-not $child -or $child.HasExited) {
        if (-not (Get-NetTCPConnection -LocalPort @@PORT@@ -State Listen -ErrorAction SilentlyContinue)) {
            $child = Start-Process $py -ArgumentList "`"$dir\pc-files.py`" --from-config --log `"$dir\pc-files-boot.log`"" -WorkingDirectory $dir -WindowStyle Hidden -PassThru
            Note "nobody signed in, started pc-files pid $($child.Id)"
        }
    }
    Start-Sleep -Seconds 2
}
'''

_BOOT_TASK_XML = r'''<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.3" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <URI>\pc-files-boot</URI>
  </RegistrationInfo>
  <Principals>
    <Principal id="Author">
      <UserId>@@SID@@</UserId>
      <LogonType>S4U</LogonType>
    </Principal>
  </Principals>
  <Settings>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <RestartOnFailure>
      <Count>3</Count>
      <Interval>PT1M</Interval>
    </RestartOnFailure>
    <StartWhenAvailable>true</StartWhenAvailable>
    <IdleSettings>
      <Duration>PT10M</Duration>
      <WaitTimeout>PT1H</WaitTimeout>
      <StopOnIdleEnd>true</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <UseUnifiedSchedulingEngine>true</UseUnifiedSchedulingEngine>
  </Settings>
  <Triggers>
    <BootTrigger />
    <TimeTrigger>
      <StartBoundary>@@START@@</StartBoundary>
      <Repetition>
        <Interval>PT1M</Interval>
        <StopAtDurationEnd>true</StopAtDurationEnd>
      </Repetition>
    </TimeTrigger>
  </Triggers>
  <Actions Context="Author">
    <Exec>
      <Command>powershell.exe</Command>
      <Arguments>-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "@@BOOTPS1@@"</Arguments>
    </Exec>
  </Actions>
</Task>
'''


def _extras_admin():
    try:
        import ctypes

        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def _sid():
    try:
        out = subprocess.run(["whoami", "/user", "/fo", "csv", "/nh"], capture_output=True, text=True, errors="replace", timeout=20,
                             creationflags=0x08000000).stdout.strip()
        return out.rsplit(",", 1)[-1].strip().strip('"')
    except Exception:
        return ""


def extras_state():
    """Which extras are in place now: screen = the helper's token file is there, boot = the pc-files-boot task exists."""
    if not IS_WIN:
        return {"screen": False, "boot": False}
    st = {"screen": os.path.isfile(os.path.join(EXTRA_DIR, "token")), "boot": False}
    try:
        st["boot"] = subprocess.run(["schtasks.exe", "/query", "/tn", BOOT_TASK], capture_output=True, timeout=30,
                                    creationflags=0x08000000).returncode == 0
    except Exception:
        pass
    return st


def _ps_admin(script, timeout=240):
    return subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                          capture_output=True, text=True, errors="replace", timeout=timeout, creationflags=0x08000000 if IS_WIN else 0)


def _extras_screen_on():
    import zlib

    os.makedirs(EXTRA_DIR, exist_ok=True)
    with open(os.path.join(EXTRA_DIR, "pc-screen.ps1"), "wb") as f:
        f.write(zlib.decompress(base64.b64decode(_PC_SCREEN_PS1_Z)))
    tok = os.path.join(EXTRA_DIR, "token")
    if not os.path.isfile(tok) or os.path.getsize(tok) < 16:
        with open(tok, "w", encoding="ascii") as f:
            f.write("".join(secrets.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(32)))
    sid = _sid()
    if sid:
        subprocess.run(["icacls", tok, "/inheritance:r", "/grant:r", "*S-1-5-18:F", "*S-1-5-32-544:F", "*" + sid + ":R"],
                       capture_output=True, creationflags=0x08000000)
    ps = _PS_SCREEN_ON.replace("@@PS1@@", os.path.join(EXTRA_DIR, "pc-screen.ps1")).replace("@@TASK@@", SCREEN_TASK)
    r = _ps_admin(ps)
    if r.returncode != 0:
        raise RuntimeError("pc-screen task: " + ((r.stderr or r.stdout or "").strip().splitlines() or ["failed"])[-1][:300])


_PS_SCREEN_ON = r'''
$ErrorActionPreference = 'Stop'
$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "@@PS1@@" -Mode launcher'
$t = New-ScheduledTaskTrigger -AtStartup
$p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName '@@TASK@@' -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null
Start-ScheduledTask -TaskName '@@TASK@@'
'''

_PS_SCREEN_OFF = r'''
$ErrorActionPreference = 'SilentlyContinue'
Stop-ScheduledTask -TaskName '@@TASK@@'
Unregister-ScheduledTask -TaskName '@@TASK@@' -Confirm:$false
Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'pc-screen\.ps1' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
'''


def _extras_screen_off():
    _ps_admin(_PS_SCREEN_OFF.replace("@@TASK@@", SCREEN_TASK))
    for name in ("token", "pc-screen.ps1"):
        try:
            os.remove(os.path.join(EXTRA_DIR, name))
        except OSError:
            pass


def _ps_quoted(v):
    """For a PowerShell '…': C:\\Users\\O'Neil. The typographic ’ ends such a text too (EscapeSingleQuotedStringContent doubles the same five)."""
    return re.sub("(['\u2018\u2019\u201a\u201b])", r"\1\1", v)


def _extras_boot_on():
    import datetime
    import tempfile

    d = config_dir()
    port = int((load_config() or {}).get("port") or 8766)
    text = (_BOOT_PS1.replace("@@DIR@@", _ps_quoted(d)).replace("@@PY@@", _ps_quoted(_setup_console_python()))
            .replace("@@APPDATA@@", _ps_quoted(os.environ.get("APPDATA", ""))).replace("@@USERPROFILE@@", _ps_quoted(os.environ.get("USERPROFILE", "")))
            .replace("@@PORT@@", str(port)))
    boot = os.path.join(d, "boot.ps1")
    with open(boot, "w", encoding="utf-8-sig", newline="\r\n") as f:  # without the mark Windows PowerShell reads José wrong (decision 765)
        f.write(text)
    start = datetime.datetime.now().astimezone().replace(microsecond=0).isoformat()
    xml = _BOOT_TASK_XML.replace("@@SID@@", _sid()).replace("@@START@@", start).replace("@@BOOTPS1@@", boot.replace("&", "&amp;"))
    fd, tmpfile = tempfile.mkstemp(suffix=".xml")
    os.close(fd)
    try:
        with open(tmpfile, "w", encoding="utf-16") as f:
            f.write(xml)
        subprocess.run(["schtasks.exe", "/end", "/tn", BOOT_TASK], capture_output=True, creationflags=0x08000000)
        subprocess.run(["schtasks.exe", "/delete", "/tn", BOOT_TASK, "/f"], capture_output=True, creationflags=0x08000000)
        r = subprocess.run(["schtasks.exe", "/create", "/tn", BOOT_TASK, "/xml", tmpfile, "/f"], capture_output=True, text=True, errors="replace",
                           creationflags=0x08000000)
    finally:
        try:
            os.remove(tmpfile)
        except OSError:
            pass
    if r.returncode != 0:
        raise RuntimeError("pc-files-boot task: " + ((r.stderr or r.stdout or "").strip() or "schtasks failed")[:300])
    subprocess.run(["schtasks.exe", "/run", "/tn", BOOT_TASK], capture_output=True, creationflags=0x08000000)


def _extras_boot_off():
    subprocess.run(["schtasks.exe", "/end", "/tn", BOOT_TASK], capture_output=True, creationflags=0x08000000)
    subprocess.run(["schtasks.exe", "/delete", "/tn", BOOT_TASK, "/f"], capture_output=True, creationflags=0x08000000)
    _ps_admin(r"Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'boot\.ps1' -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
    try:
        os.remove(os.path.join(config_dir(), "boot.ps1"))
    except OSError:
        pass


def extras_apply(spec):
    """--extras "screen=1 boot=1": installs or removes the screen helper and the boot task. Run as Administrator."""
    if not IS_WIN:
        return "the extras are for Windows only"
    if not _extras_admin():
        return "the extras need Administrator (this copy is not elevated)"
    want = {}
    for part in (spec or "").split():
        k, _, v = part.partition("=")
        if k in ("screen", "boot"):
            want[k] = v.strip().lower() not in ("0", "no", "off", "false", "")
    have = extras_state()
    for key, on, off in (("screen", _extras_screen_on, _extras_screen_off), ("boot", _extras_boot_on, _extras_boot_off)):
        if key in want and want[key] != have.get(key):
            (on if want[key] else off)()
    now = extras_state()
    bad = [k for k in want if now.get(k) != want[k]]
    return ("extras not in the wanted state: " + " ".join(bad)) if bad else 0


def _extras_elevated(want):
    """One UAC prompt: runs this script --extras ... as Administrator and waits for it. 0 = OK, 1 = cancelled / failed."""
    spec = " ".join("%s=%d" % (k, 1 if want.get(k) else 0) for k in ("screen", "boot"))
    exe = _setup_console_python()
    script = os.path.abspath(__file__)
    ps = ("$p = Start-Process -Verb RunAs -Wait -PassThru -WindowStyle Hidden -FilePath '%s' -ArgumentList '\"%s\" --extras \"%s\"'; if (-not $p) { exit 1 }; exit $p.ExitCode"
          % (_ps_quoted(exe), _ps_quoted(script), spec))
    # (without $p the prompt was cancelled: "exit $p.ExitCode" would be 0 then, and the window said that all is set up.
    # Its words come in the code page of the console: an ü in "cancelled" must not end the setup window's work without a word)
    r = subprocess.run(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
                       capture_output=True, text=True, errors="replace", timeout=600, creationflags=0x08000000 if IS_WIN else 0)
    return r.returncode



def setup_check():
    cfg = load_config() or {}
    print("script: ", os.path.abspath(__file__))
    print("config: ", CONFIG, "(exists)" if os.path.isfile(CONFIG) else "(none yet)")
    ex = extras_state()
    print("extras: ", "screen helper", "on" if ex.get("screen") else "off", "| boot task", "on" if ex.get("boot") else "off")
    if cfg:
        addr, ts, _ = _setup_phone(cfg)
        print("folders:", ", ".join(cfg.get("folders") or {}) or "-", "| write:", bool(cfg.get("write")), "| full:", bool(cfg.get("full")), "| port:", cfg.get("port"))
        print("address:", addr, "| tailscale:", ts or "-")
        st, h = _setup_health(cfg.get("host"), cfg.get("port"), cfg.get("secret"))
        print("health: ", ("ok, v%s" % h.get("version")) if st == "ok" else st)
    return 0


def setup_window(check_only=False):
    """The setup window. tkinter is imported here only, so a login copy (--from-config) never loads it."""
    if check_only:
        return setup_check()
    try:
        import tkinter as tk
        from tkinter import filedialog
    except ImportError:
        sys.exit("--setup needs tkinter (the python.org Python has it).")

    if IS_WIN:
        try:
            import ctypes

            ctypes.windll.shcore.SetProcessDpiAwareness(1)
        except Exception:
            pass

    BG, CARD, BORDER = "#16171c", "#23252e", "#333744"
    FG, DIM, OK, BAD, ACCENT = "#e8eaf0", "#8d93a5", "#43d17a", "#ff5d5d", "#8d7dff"

    root = tk.Tk()
    root.title("Set up PC Files")
    root.configure(bg=BG)

    cfg = load_config() or {}

    main = tk.Frame(root, bg=BG, padx=22, pady=18)
    main.pack(fill="both", expand=True)

    tk.Label(main, text="Set up PC Files", bg=BG, fg=FG, font=("Segoe UI Semibold", 15), anchor="w").pack(fill="x")
    tk.Label(
        main,
        text="Lets Chronicle on your phone read and save files on this computer.\nPick what to share, then press one button.",
        bg=BG, fg=DIM, font=("Segoe UI", 9), justify="left", anchor="w",
    ).pack(fill="x", pady=(2, 14))

    def center():
        root.update_idletasks()
        w, h = root.winfo_reqwidth(), root.winfo_reqheight()
        sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
        root.minsize(w, h)
        root.geometry(f"{w}x{h}+{(sw - w) // 2}+{max(40, (sh - h) // 3)}")

    if cfg:
        tk.Label(main, text="This computer is already set up – change anything and press Set up to apply it.",
                 bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", pady=(0, 10))

    # -- folders
    tk.Label(main, text="Folders to share", bg=BG, fg=FG, font=("Segoe UI Semibold", 10), anchor="w").pack(fill="x")
    box = tk.Frame(main, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
    box.pack(fill="x", pady=(4, 6))
    lb = tk.Listbox(box, bg=CARD, fg=FG, selectbackground=ACCENT, selectforeground="#1a1420",
                    font=("Segoe UI", 9), height=5, activestyle="none", borderwidth=0, highlightthickness=0)
    lb.pack(side="left", fill="both", expand=True, padx=(6, 0), pady=4)
    sb = tk.Scrollbar(box, command=lb.yview)
    sb.pack(side="right", fill="y")
    lb.configure(yscrollcommand=sb.set)

    rows = []

    def add_folder():
        d = filedialog.askdirectory(parent=root, title="Choose a folder to share")
        if d:
            d = os.path.normpath(d)
            if d not in rows:
                rows.append(d)
                lb.insert("end", d)

    def remove_folder():
        for i in reversed(lb.curselection()):
            lb.delete(i)
            del rows[i]

    for path in (cfg.get("folders") or {}).values():
        if os.path.isdir(path):
            rows.append(os.path.normpath(path))
            lb.insert("end", rows[-1])

    fr = tk.Frame(main, bg=BG)
    fr.pack(fill="x", pady=(0, 12))

    def flatbtn(parent, text, cmd):
        return tk.Button(parent, text=text, command=cmd, font=("Segoe UI", 9), relief="flat", bd=0,
                         bg=CARD, fg=FG, activebackground=ACCENT, activeforeground="#1a1420",
                         cursor="hand2", padx=10, pady=4, highlightthickness=0)

    flatbtn(fr, "Add folder…", add_folder).pack(side="left")
    flatbtn(fr, "Remove", remove_folder).pack(side="left", padx=(6, 0))

    # -- permissions
    write_var = tk.BooleanVar(value=bool(cfg.get("write")))
    full_var = tk.BooleanVar(value=bool(cfg.get("full")))
    dot_var = tk.BooleanVar(value=bool(cfg.get("dotfiles")))

    def chk(parent, text, var, cmd=None):
        return tk.Checkbutton(parent, text=text, variable=var, command=cmd, bg=BG, fg=FG,
                              activebackground=BG, activeforeground=FG, selectcolor=CARD,
                              highlightthickness=0, bd=0, font=("Segoe UI", 10), anchor="w")

    def on_full():
        if full_var.get():
            write_var.set(True)

    chk(main, "Allow saving files", write_var).pack(fill="x")
    tk.Label(main, text="Chronicle may write files into the shared folders. It never deletes yours.",
             bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 6))

    chk(main, "Full control", full_var, on_full).pack(fill="x")
    tk.Label(main, text="See the screen, move the mouse, type, and run commands. Includes saving files.",
             bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 10))

    # -- the USB cable
    cable_var = tk.BooleanVar(value=bool(cfg.get("cable")))
    net_var = tk.BooleanVar(value=cfg.get("internet") == "windows")
    adb_at = [str(cfg.get("adb") or "")]

    def adb_words():
        got = find_adb(adb_at[0])
        if got:
            return "Plug the phone in and Chronicle connects by itself, without Wi-Fi. The phone needs USB debugging."
        return "Needs adb, Google's “SDK Platform-Tools” – not found here. Download it from\n" + GET_ADB + "\nunzip it, then choose its folder below. pc-files does not download it by itself."

    def pick_adb():
        d = filedialog.askdirectory(parent=root, title="Choose the platform-tools folder (it has adb in it)")
        if d:
            adb_at[0] = os.path.normpath(d)
        on_cable()

    def on_cable():
        cable_note.configure(text=adb_words())
        if cable_var.get() and not find_adb(adb_at[0]):
            adb_btn.pack(anchor="w", padx=(22, 0), pady=(0, 8), after=cable_note)
        else:
            adb_btn.pack_forget()
        root.geometry("")

    chk(main, "Connect over the USB cable", cable_var, on_cable).pack(fill="x")
    cable_note = tk.Label(main, text=adb_words(), bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w", justify="left")
    cable_note.pack(fill="x", padx=(22, 0), pady=(0, 6))
    adb_btn = flatbtn(main, "Choose the adb folder…", pick_adb)
    if IS_WIN:
        chk(main, "Use the phone's internet over the cable", net_var, lambda: net_var.get() and (cable_var.set(True), on_cable())).pack(fill="x")
        tk.Label(main, text="While the app shares it, Windows' proxy points at the phone. Your own proxy setting comes back when you unplug.",
                 bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 10))

    # -- extras (Windows; each change asks for Administrator once)
    ex_now = extras_state() if IS_WIN else {"screen": False, "boot": False}
    screen_var = tk.BooleanVar(value=bool(ex_now.get("screen")))
    boot_var = tk.BooleanVar(value=bool(ex_now.get("boot")))
    if IS_WIN:
        chk(main, "See the UAC prompt and the lock screen", screen_var).pack(fill="x")
        tk.Label(main, text="Installs the screen helper (pc-screen): the phone can see and click the UAC prompt and the lock screen.",
                 bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 6))
        chk(main, "Reachable after a restart, before signing in", boot_var).pack(fill="x")
        tk.Label(main, text="Installs the boot task (pc-files-boot): pc-files answers at the sign-in screen until you sign in.",
                 bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 6))
        tk.Label(main, text="Both need Administrator – one Windows prompt, only if a tick changed.",
                 bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w").pack(fill="x", padx=(22, 0), pady=(0, 10))

    # -- port
    pr = tk.Frame(main, bg=BG)
    pr.pack(fill="x", pady=(0, 12))
    tk.Label(pr, text="Port", bg=BG, fg=FG, font=("Segoe UI", 9)).pack(side="left")
    port_var = tk.StringVar(value=str(cfg.get("port") or 8766))
    tk.Entry(pr, textvariable=port_var, width=7, bg=CARD, fg=FG, insertbackground=FG, relief="flat",
             font=("Consolas", 10), justify="center").pack(side="left", padx=(8, 0))
    tk.Label(pr, text="8766 is the usual one – change it only if another program uses it.",
             bg=BG, fg=DIM, font=("Segoe UI", 8)).pack(side="left", padx=(10, 0))

    # -- go
    go = tk.Button(main, text="Set up & start", font=("Segoe UI Semibold", 11), relief="flat", bd=0,
                   bg=ACCENT, fg="#1a1420", activebackground="#a79cff", activeforeground="#1a1420",
                   cursor="hand2", padx=16, pady=9, highlightthickness=0)
    go.pack(fill="x")

    status = tk.Label(main, text="", bg=BG, fg=DIM, font=("Segoe UI", 9), anchor="w", justify="left")
    status.pack(fill="x", pady=(8, 0))

    def fail(msg):
        go.configure(state="normal", text="Set up & start")
        status.configure(text=msg, fg=BAD)

    def done(new_cfg):
        for w in main.winfo_children():
            w.destroy()

        tk.Label(main, text="You're set up", bg=BG, fg=OK, font=("Segoe UI Semibold", 15), anchor="w").pack(fill="x")
        tk.Label(main, text="pc-files is running now, and it starts by itself at every sign-in.",
                 bg=BG, fg=DIM, font=("Segoe UI", 9), anchor="w").pack(fill="x", pady=(2, 12))

        addr, ts, link = _setup_phone(new_cfg)

        m = qr_matrix(link)
        if m:
            n = len(m)
            cell = max(3, 232 // n)
            pad = 14
            side = n * cell + pad * 2
            c = tk.Canvas(main, width=side, height=side, bg="#ffffff", highlightthickness=0)
            c.pack(pady=(0, 8))
            for ri, row in enumerate(m):
                for ci, dark in enumerate(row):
                    if dark:
                        x0, y0 = pad + ci * cell, pad + ri * cell
                        c.create_rectangle(x0, y0, x0 + cell, y0 + cell, fill="#000000", outline="")

        tk.Label(main, text="Scan with Chronicle  ›  Settings  ›  Connections  ›  Files on my PC",
                 bg=BG, fg=FG, font=("Segoe UI", 9), anchor="w").pack(fill="x")
        tk.Label(main, text="Home network:  " + addr.split("//")[-1], bg=BG, fg=DIM,
                 font=("Consolas", 9), anchor="w").pack(fill="x", pady=(4, 0))
        if ts:
            tk.Label(main, text="Anywhere (Tailscale):  " + ts, bg=BG, fg=DIM,
                     font=("Consolas", 9), anchor="w").pack(fill="x")

        if new_cfg.get("cable"):
            tk.Label(main, text="Or plug the phone in with a USB cable: it asks whether to connect this computer.",
                     bg=BG, fg=FG, font=("Segoe UI", 9), anchor="w").pack(fill="x", pady=(6, 0))

        live = tk.Label(main, text="Checking it answers…", bg=BG, fg=DIM, font=("Segoe UI", 8), anchor="w")
        live.pack(fill="x", pady=(6, 10))

        def poll():
            for _ in range(12):
                st, h = _setup_health(new_cfg.get("host"), new_cfg.get("port"), new_cfg.get("secret"))
                if st == "ok":
                    root.after(0, lambda: live.configure(text=f"Answering · v{h.get('version')} · port {new_cfg.get('port')}", fg=OK))
                    return
                time.sleep(0.5)
            root.after(0, lambda: live.configure(text="Not answering yet – check pc-files.log in the settings folder.", fg=BAD))

        threading.Thread(target=poll, daemon=True).start()

        br = tk.Frame(main, bg=BG)
        br.pack(fill="x")

        def copy_link():
            root.clipboard_clear()
            root.clipboard_append(link)
            root.update()
            copyb.configure(text="Copied ✓")
            root.after(1200, lambda: copyb.configure(text="Copy link") if copyb.winfo_exists() else None)

        copyb = flatbtn(br, "Copy link", copy_link)
        copyb.pack(side="left", expand=True, fill="x", padx=(0, 6))
        flatbtn(br, "Close", root.destroy).pack(side="left", expand=True, fill="x")

        center()

    def start():
        if not rows:
            status.configure(text="Add at least one folder first.", fg=BAD)
            return
        try:
            port = int(port_var.get().strip())
            if not (1024 <= port <= 65535):
                raise ValueError
        except ValueError:
            status.configure(text="Port must be a number from 1024 to 65535.", fg=BAD)
            return
        extra = []
        if cable_var.get():
            if not find_adb(adb_at[0]):
                status.configure(text="The cable needs adb – choose its folder, or untick the cable.", fg=BAD)
                return
            extra = ["--windows-proxy" if net_var.get() else "--cable-internet" if cfg.get("internet") == "on" else "--cable"]
            extra += ["--adb", adb_at[0]] if adb_at[0] else []
            extra += ["--phone", str(cfg["phone"])] if cfg.get("phone") else []
        go.configure(state="disabled", text="Setting up…")
        status.configure(text="Saving settings and starting pc-files…", fg=DIM)

        def work():
            try:
                r = _setup_run(list(rows), write_var.get(), full_var.get(), dot_var.get(), port, extra)
            except Exception as e:  # noqa: BLE001
                root.after(0, lambda: fail(f"Could not run pc-files.py: {e}"))
                return
            if r.returncode != 0:
                lines = [ln for ln in (r.stderr or r.stdout or "").strip().splitlines() if ln.strip()]
                root.after(0, lambda: fail("pc-files.py refused: " + (lines[-1][:240] if lines else "unknown error")))
                return
            if IS_WIN:
                want = {"screen": bool(screen_var.get()), "boot": bool(boot_var.get())}
                if want != extras_state():
                    root.after(0, lambda: status.configure(text="Asking for Administrator for the extras…", fg=DIM))
                    code = _extras_elevated(want)
                    if code != 0:
                        root.after(0, lambda: fail("Extras were not changed – the Administrator prompt was cancelled, or it failed."))
                        return
                    root.after(0, lambda: status.configure(text="", fg=DIM))
            new_cfg = load_config() or {}
            root.after(0, lambda: done(new_cfg))

        threading.Thread(target=work, daemon=True).start()

    go.configure(command=start)

    center()
    root.mainloop()
    return 0


cfg = load_config()
if action == "--stop":
    was = stop_background()
    cable_tidy()
    sys.exit(print("Stopped the background copy." if was else "No background copy is running.") or 0)
if action == "--cable-check":
    sys.exit(cable_check(cfg, adb_given or (cfg or {}).get("adb") or "", phone_given or (cfg or {}).get("phone") or ""))
if action == "--pair-cable":
    r = local_call(cfg, "/cable", {"pair": True}) if cfg else None
    sys.exit(print("The phone on the cable: " + str(r.get("words") or r.get("state"))) or 0 if r and "state" in r else by_hand() or "pc-files is not running with --cable and --autostart. Run it with your folders and --cable first: the phone is asked then.")
if action == "--no-autostart":
    remove_autostart()
    cable_tidy()
    sys.exit(print("Auto start is off, and the background copy is stopped. The saved settings stay in " + CONFIG) or 0)
if action == "--show-qr":
    if not cfg:
        sys.exit("Nothing is saved yet – start it once with --autostart (and your folders).")
    lan, ts = addresses(cfg.get("host", "0.0.0.0"), cfg.get("port", 8766))
    print_pairing(lan, cfg["secret"], ts=ts)
    sys.exit(0)

if from_config or (not roots and not full and cfg and (action != "--autostart" or cable is not None)):
    if not cfg:
        sys.exit("No saved settings – start it with your folders (and --autostart to save them).")
    roots = dict(cfg.get("folders") or {})
    allow_write, dotfiles, full = allow_write or bool(cfg.get("write")), dotfiles or bool(cfg.get("dotfiles")), bool(cfg.get("full"))
    host, port = host if "--host" in said else cfg.get("host", host), port if "--port" in said else int(cfg.get("port", port))
    secret = secret or cfg.get("secret", "")
    cable = bool(cfg.get("cable")) if cable is None else cable
    internet = internet or (cfg.get("internet") or "" if cable else "")
    adb_given, phone_given = adb_given or cfg.get("adb") or "", phone_given or cfg.get("phone") or ""
if CARRY:
    roots, allow_write, dotfiles, full, from_config = CARRY["roots"], CARRY["write"], CARRY["dotfiles"], CARRY["full"], CARRY["from_config"]
    host, port, secret = CARRY["host"], CARRY["port"], CARRY["secret"]
    cable, adb_given, phone_given, internet = CARRY["cable"], CARRY["adb"], CARRY["phone"], CARRY["internet"]
if full and not roots:
    roots["home"] = os.path.realpath(os.path.expanduser("~"))
if full:
    allow_write = dotfiles = True
if not roots and action not in ("--setup", "--extras"):
    sys.exit("Say which folders to share.\n\n" + USAGE)
given = bool(secret)
# the saved secret stays: the phone keeps working after a restart, and when --autostart is run again
secret = secret or (cfg or {}).get("secret") if action == "--autostart" else secret
secret = secret or secrets.token_urlsafe(18)

if action == "--extras":
    try:
        sys.exit(extras_apply(extras_spec) or 0)
    except Exception as e:  # noqa: BLE001
        sys.exit("extras: " + str(e)[:300])

if action == "--setup":
    try:
        sys.exit(setup_window(check_only) or 0)
    except SystemExit:
        raise
    except Exception:  # started by pythonw there is no console: keep the reason
        import traceback

        try:
            os.makedirs(config_dir(), exist_ok=True)
            with open(os.path.join(config_dir(), "pc-files-setup.err"), "a", encoding="utf-8") as f:
                f.write(traceback.format_exc() + "\n")
        except OSError:
            pass
        raise

if action == "--autostart":
    c = {"folders": roots, "write": allow_write, "dotfiles": dotfiles, "full": full, "host": host, "port": port, "secret": secret}
    if cable:
        # the place of adb is kept: at log-in PATH and ANDROID_HOME are often not set. pair_until: the phone is asked now
        found = find_adb(adb_given)
        c.update({"cable": True, "adb": found or adb_given, "phone": phone_given, "internet": internet, "pair_until": time.time() + 600})
        if not found:
            print(NO_ADB + "\n")
        if len(secret) < SHORT_SECRET:
            print(f"The secret is shorter than {SHORT_SECRET} characters: the cable is not used with it.\n")
    save_config(c)
    stop_background()
    cable_tidy()
    how = install_autostart()
    print(f"Saved in {CONFIG} and set to start at log-in ({how}); it is running in the background now.")
    print(f"Log: {LOGFILE}.  Undo: --no-autostart.  QR again: --show-qr.\n")
    lan, ts = addresses(host, port)
    print_pairing(lan, secret, ts=ts)
    sys.exit(0)


class Refused(Exception):
    def __init__(self, status, msg, **more):
        super().__init__(msg)
        self.status, self.more = status, more


def is_abs(p):
    s = str(p or "")
    return s.startswith("/") or (len(s) > 2 and s[1] == ":" and s[2] in "/\\")


def shared(real, root):
    """Whether a real path is inside a shared folder, and not hidden there: a link (or a Windows short name, GIT~1)
    does not get around the dot rule. A drive or / as the folder ends in a separator already."""
    r, base = os.path.normcase(real), os.path.normcase(root)
    if r == base:
        return True
    base = base.rstrip(os.sep) + os.sep
    return r.startswith(base) and (dotfiles or not any(p.startswith(".") for p in r[len(base) :].split(os.sep)))


def is_link(path):
    """A symbolic link or a Windows junction (islink does not know those): listed, not gone into – they can loop."""
    if os.path.islink(path):
        return True
    try:
        return IS_WIN and getattr(os.lstat(path), "st_reparse_tag", 0) == 0xA0000003  # IO_REPARSE_TAG_MOUNT_POINT
    except OSError:
        return True  # gone meanwhile


def resolve(rel, must_exist=True):
    """'game/src/a.py' → the real path, inside that folder (links that lead out of it are refused).
    With --full an absolute path (/home/you/x, C:/Users/you/x) is taken as it is."""
    if full and is_abs(rel):
        real = os.path.realpath(os.path.expanduser(str(rel)))
        if must_exist and not os.path.exists(real):
            raise Refused(404, f"not found: {rel}")
        return real, os.path.splitdrive(real)[0] + os.sep, [str(rel)]
    parts = [p for p in str(rel or "").replace("\\", "/").split("/") if p and p != "."]
    if not parts:
        return None, None, []
    if ".." in parts:
        raise Refused(400, '".." is not allowed in a path')
    if not dotfiles and any(p.startswith(".") for p in parts[1:]):
        raise Refused(403, "hidden files and folders (names starting with a dot) are not shared")
    if parts[0] not in roots:
        raise Refused(404, f"no shared folder called {parts[0]!r} (shared: {', '.join(roots)})")
    root = roots[parts[0]]
    joined = os.path.join(root, *parts[1:])
    real = os.path.realpath(joined)
    if not shared(real, root):
        raise Refused(403, "that path leads outside the shared folder, or to something hidden in it")
    if must_exist and not os.path.exists(real):
        raise Refused(404, f"not found: {'/'.join(parts)}")
    return real, root, parts


def entry(rel, real):
    st = os.stat(real)
    return {"path": rel, "dir": os.path.isdir(real), "size": 0 if os.path.isdir(real) else st.st_size, "mtime": int(st.st_mtime * 1000)}


def walk(real, rel, recursive, depth=0, cap=MAX_LIST, skip=(), left_out=None):
    """depth: how many levels below this folder (0 = no limit when recursive); cap: at most this many entries.
    skip: folder names not gone into (each one is listed, and its path added to left_out)."""
    out, cut = [], False
    stack = [(real, rel, 1)]
    absolute = is_abs(rel)
    while stack:
        d, r, level = stack.pop(0)
        try:
            names = sorted(os.listdir(d), key=str.lower)
        except OSError:
            continue
        for n in names:
            if not dotfiles and n.startswith("."):
                continue
            fpath = os.path.join(d, n)
            fr = f"{r.rstrip('/')}/{n}"
            try:
                if not absolute:
                    # a link that leads out of the shared folder is left out
                    root = roots[fr.split("/")[0]]
                    rp = os.path.realpath(fpath)
                    if not shared(rp, root):
                        continue
                e = entry(fr, fpath)
            except OSError:
                continue
            if e["dir"] and n in skip:
                if left_out is not None:
                    left_out.append(fr)
                continue
            if len(out) >= cap:
                return out, True
            out.append(e)
            if recursive and e["dir"] and (not depth or level < depth) and not is_link(fpath):
                stack.append((fpath, fr, level + 1))
    return out, cut


def search_walk(real, rel, skip, deadline, state):
    """Every file below a folder, depth first, for search: no list cap, but at most MAX_SEARCH_ENTRIES entries and
    until the deadline (state["stopped"] says which ended it). Folders named in skip are left out (state["left_out"]).
    Yields (phone path, real path, size)."""
    absolute = is_abs(rel)
    stack = [(real, rel)]
    while stack:
        d, r = stack.pop()
        try:
            with os.scandir(d) as it:
                items = sorted(it, key=lambda x: x.name.lower())
        except OSError:
            state["skipped"].append({"path": r, "why": "could not be opened"})
            continue
        subdirs = []
        for de in items:
            n = de.name
            if not dotfiles and n.startswith("."):
                continue
            state["entries"] += 1
            if state["entries"] > MAX_SEARCH_ENTRIES:
                state["stopped"] = f"more than {MAX_SEARCH_ENTRIES} files and folders"
                return
            if time.time() > deadline:
                state["stopped"] = f"{SEARCH_SECONDS} s"
                return
            fr = f"{r.rstrip('/')}/{n}"
            try:
                if not absolute:
                    root = roots[fr.split("/")[0]]
                    rp = os.path.realpath(de.path)
                    if not shared(rp, root):
                        continue
                if de.is_dir():
                    if n in skip:
                        state["left_out"].append(fr)
                    elif not is_link(de.path):
                        subdirs.append((de.path, fr))
                    continue
                fst = de.stat()
                if stat.S_ISREG(fst.st_mode):  # a pipe or a device would keep the search waiting for ever
                    yield fr, de.path, fst.st_size
            except OSError:
                continue
        stack.extend(reversed(subdirs))


def rel_of(path, parts):
    return str(path) if full and is_abs(path) else "/".join(parts)


def do_list(b):
    path = b.get("path") or ""
    if not str(path).strip("/ .") and not (full and str(path).strip() == "/"):
        entries = []
        for n, r in roots.items():
            try:
                entries.append(entry(n, r))
            except OSError:  # an unplugged drive or a deleted folder does not hide the others
                entries.append({"path": n, "dir": True, "size": 0, "mtime": 0})
        return {"entries": entries, "cut": False}
    real, _, parts = resolve(path)
    if not os.path.isdir(real):
        return {"entries": [entry(rel_of(path, parts), real)], "cut": False}
    depth = max(0, int(b.get("depth") or 0))
    cap = max(1, min(20000, int(b.get("max") or MAX_LIST)))
    # skip: folder names not gone into – pc_import of a repo root stopped at node_modules' 2000 entries (decision 274)
    skip = tuple(str(x) for x in (b.get("skip") or []) if x)
    left_out = []
    entries, cut = walk(real, rel_of(path, parts), bool(b.get("recursive")) or depth > 1, depth, cap, skip, left_out)
    return {"entries": entries, "cut": cut, "left_out": left_out[:200]}


def do_stat(b):
    try:
        real, _, parts = resolve(b.get("path"))
    except Refused as e:
        if e.status == 404:
            return {"exists": False}
        raise
    if real is None:
        return {"exists": True, "dir": True, "size": 0}
    e = entry(rel_of(b.get("path"), parts), real)
    return {"exists": True, "dir": e["dir"], "size": e["size"], "mtime": e["mtime"]}


def do_read(b):
    real, _, parts = resolve(b.get("path"))
    if real is None or os.path.isdir(real):
        raise Refused(400, "that is a folder – list it instead")
    size = os.path.getsize(real)
    offset = max(0, int(b.get("offset") or 0))
    length = min(MAX_READ, max(0, int(b.get("length") or MAX_READ)))
    with open(real, "rb") as f:
        f.seek(offset)
        data = f.read(length)
    return {"data": base64.b64encode(data).decode("ascii"), "size": size, "eof": offset + len(data) >= size}


def _holds(f, needle, deadline):
    """Whether an open file has these bytes anywhere, ignoring case: read in blocks, far faster than line by line.
    True as well when the time is up: the search line by line then says so (version 10)."""
    tail = b""
    while True:
        block = f.read(1 << 20)
        if not block:
            return False
        block = tail + block.lower()
        if needle in block or time.time() > deadline:
            return True
        tail = block[-len(needle) :]


class PatternHung(Exception):
    pass


class PatternGone(Exception):
    pass


class PatternSearch:
    """Looks for a regular expression in files, in a small Python program of its own. A pattern comes from the assistant, and an
    ordinary one (.*word.*) on one very long line – a minified file, a .json – can take hours. While Python looks for
    it nothing else in the same program runs and nothing can stop it: the whole of pc-files stood still. Another
    program can be ended."""

    HUNG_S = 5  # no word from it for so long
    START_S = 30  # a slow disk, a virus scanner that looks at each program first
    # It ends itself 8 s after its last sign of life while it looks through a file: pc-files may have been killed
    # meanwhile, and then nobody else would end it. (A thread of faulthandler's own does it: it needs no turn from Python,
    # which has none to give while it looks for a pattern.) Between files the end of its input ends it.
    CODE = r"""
import faulthandler, json, re, sys, time
say = lambda x: (sys.stdout.buffer.write(json.dumps(x).encode() + b"\n"), sys.stdout.buffer.flush())
alive = lambda: faulthandler.dump_traceback_later(8, exit=True)
text, count_only = json.loads(sys.stdin.buffer.readline())
rx = re.compile(text, re.IGNORECASE)
say("ready")
while True:
    faulthandler.cancel_dump_traceback_later()
    ask = sys.stdin.buffer.readline()
    if not ask:
        break
    alive()
    try:
        with open(json.loads(ask), "rb") as f:
            line_no, n, last = 1, 0, time.time()
            while True:
                raw = f.readline(1 << 20)
                if not raw:
                    break
                line = raw.decode("utf-8", "replace")
                if rx.search(line):
                    n += 1
                    if not count_only:
                        say([line_no, line.strip()[:300]])
                if raw.endswith(b"\n"):
                    line_no += 1
                if time.time() - last > 1:
                    last = time.time()
                    alive()
                    say({"at": line_no, "n": n})
        say({"end": True, "n": n})
    except OSError as e:
        say({"error": e.strerror or str(e)})
"""

    def __init__(self, text, count_only=False):
        self.text, self.count_only, self.proc = text, count_only, None
        self.n = 0  # how often it fits in the file looked through last

    def start(self, wait=START_S):
        """An OSError when it does not get ready."""
        import queue

        self.proc = subprocess.Popen([_setup_console_python(), "-I", "-c", self.CODE], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, **NO_WINDOW)
        self.words = queue.Queue(1000)
        threading.Thread(target=self.listen, args=(self.proc.stdout, self.words), daemon=True).start()
        try:
            self.ask([self.text, self.count_only])
            if self.word(wait) != "ready":
                raise OSError("it did not start")
        except (OSError, ValueError, queue.Empty) as e:
            self.stop()
            raise OSError("the search program did not start") from e

    @staticmethod
    def listen(out, words):
        for w in out:
            words.put(w)
        words.put(None)

    def ask(self, what):
        self.proc.stdin.write(json.dumps(what).encode() + b"\n")
        self.proc.stdin.flush()

    def word(self, wait):
        w = self.words.get(timeout=wait)
        if w is None:
            self.words.put(None)  # stop() waits for it
            raise OSError("the search ended without a word")
        return json.loads(w)

    def lines(self, path, deadline):
        """→ (line number, the line) of each line that fits (none when only counting); (line number, None) now and then in
        a long file. How many there are is in self.n."""
        import queue

        self.n = 0
        if not self.proc:  # the one before hung
            try:
                self.start(max(1, min(self.START_S, deadline - time.time())))
            except OSError:
                raise PatternGone()
        try:
            self.ask(path)
            while True:
                w = self.word(self.HUNG_S)
                if isinstance(w, list):
                    yield w
                    continue
                if "error" in w:
                    break
                self.n = w["n"]
                if "end" in w:
                    return
                yield w["at"], None
        except queue.Empty:
            self.stop()
            raise PatternHung()
        except (OSError, ValueError):  # it is gone: the next file gets a new one
            self.stop()
            raise
        raise OSError(w["error"])

    def stop(self):
        p, self.proc = self.proc, None
        if not p:
            return
        p.kill()
        while True:  # its reader may be waiting to put a word down
            try:
                if self.words.get(timeout=5) is None:
                    break
            except Exception:  # noqa: BLE001
                break
        for f in (p.stdin, p.stdout):
            try:
                f.close()
            except OSError:
                pass
        p.wait()


def do_search(b):
    rx = None
    deadline = time.time() + SEARCH_SECONDS  # the phone waits 90 s
    if b.get("regex") and re.search(r"[*+{?]", str(b.get("text") or "")):
        rx = PatternSearch(str(b["text"]), bool(b.get("count_only")))
        try:
            rx.start()
        except OSError:
            rx = None  # no second Python can be started here: looked for in this one
    try:
        return _search(b, deadline, rx)
    finally:
        if rx:
            rx.stop()


def _search(b, deadline, apart=None):
    """apart: the program that looks for a pattern that repeats something; everything else is looked for here."""
    path = b.get("path") or ""
    name = str(b.get("name") or "")
    text = str(b.get("text") or "")
    limit = max(1, min(500, int(b.get("max") or 100)))
    if not name and not text:
        raise Refused(400, "give name (a pattern like *.py) or text (words to find in files), or both")
    if not str(path).strip("/ ."):
        starts = [(r, n) for n, r in roots.items()]
    else:
        real, _, parts = resolve(path)
        starts = [(real, rel_of(path, parts))]
    count_only = bool(b.get("count_only"))
    if text and b.get("regex"):
        try:
            rx = re.compile(text, re.IGNORECASE)
        except re.error as e:
            raise Refused(400, f"text is not a valid regular expression ({e}) – or leave regex out to find it as it is")
        hit = lambda raw: rx.search(raw.decode("utf-8", "replace")) is not None
    elif text.isascii():
        needle = quick = text.lower().encode()
        hit = lambda raw: needle in raw.lower()  # bytes: no decoding of lines that cannot match
    else:
        needle_s = text.lower()
        hit = lambda raw: needle_s in raw.decode("utf-8", "replace").lower()
    if not text or b.get("regex") or not text.isascii():
        quick = None
    skip = () if b.get("all") else SKIP_DIRS
    st = {"entries": 0, "stopped": None, "left_out": [], "skipped": [], "skipped_count": 0}
    matches, searched, binary, hung = [], 0, 0, 0

    def lines_here(f, hit):
        """→ like PatternSearch.lines"""
        line_no = 1
        while True:
            raw = f.readline(1 << 20)
            if not raw:
                return
            if hit(raw):
                yield line_no, raw.decode("utf-8", "replace").strip()[:300]
            if raw.endswith(b"\n"):
                line_no += 1
                if line_no % 5000 == 0:
                    yield line_no, None

    def skipped(p, why):
        st["skipped_count"] += 1
        if len(st["skipped"]) < 50:
            st["skipped"].append({"path": p, "why": why})

    def answer(cut):
        return {"matches": matches, "cut": cut, "skipped": st["skipped"], "skipped_count": st["skipped_count"], "left_out": st["left_out"][:50], "left_out_count": len(st["left_out"]), "searched": searched, "binary": binary, "stopped": st["stopped"]}

    for real, rel in starts:
        files = [(rel, real, os.path.getsize(real))] if not os.path.isdir(real) else search_walk(real, rel, skip, deadline, st)
        for fr, fpath, size in files:
            base = fr.rsplit("/", 1)[-1]
            if name and not fnmatch.fnmatch(base.lower(), name.lower()):
                continue
            if not text:
                matches.append({"path": fr})
                if len(matches) >= limit:
                    return answer(True)
                continue
            if size > MAX_SEARCH_FILE:
                skipped(fr, f"{size // 1048576} MB – over the {MAX_SEARCH_FILE // 1048576} MB a search reads")
                continue
            if time.time() > deadline:
                st["stopped"] = f"{SEARCH_SECONDS} s"
                break
            # line by line (a big log is read, not skipped), never more than a MB of one line at a time
            try:
                with open(fpath, "rb") as f:
                    if b"\0" in f.read(4096):
                        binary += 1
                        continue
                    f.seek(0)
                    searched += 1
                    if quick:  # most files do not have the words: skip them without splitting lines
                        if not _holds(f, quick, deadline):
                            continue
                        f.seek(0)
                    n = 0
                    for line_no, line in apart.lines(fpath, deadline) if apart else lines_here(f, hit):
                        if line is not None:
                            n += 1
                            if not count_only and not (matches and matches[-1].get("line") == line_no and matches[-1]["path"] == fr):
                                matches.append({"path": fr, "line": line_no, "text": line})
                                if len(matches) >= limit:
                                    return answer(True)
                        elif time.time() > deadline:
                            skipped(fr, f"the time ran out at line {line_no}")
                            st["stopped"] = f"{SEARCH_SECONDS} s"
                            break
                    if apart:
                        n = apart.n
                    if count_only and n:
                        matches.append({"path": fr, "count": n})
                        if len(matches) >= limit:
                            return answer(True)
            except PatternHung:
                skipped(fr, "the pattern took too long on one of its lines")
                hung += 1
                if hung >= 3:
                    st["stopped"] = "the pattern hung on 3 files"
            except PatternGone:
                skipped(fr, "the search program did not start again")
                st["stopped"] = "its search program did not start again"
            except OSError as e:
                skipped(fr, f"could not be read ({e.strerror or e})")
            if st["stopped"]:
                break
        if st["stopped"]:
            break
    return answer(False)


READ_ONLY = "this computer shares its folders read-only (start pc-files.py with --write to allow saving)"
_WIN_DEVICE = re.compile(r"(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\..*)?", re.I)


def windows_refuses(path):
    """Why Windows cannot have a file of this name, or "": NUL and COM1 are devices also with an ending, "a.txt:b" is hidden
    inside a.txt, and a dot or space at the end is dropped, so that another file is meant."""
    for n in re.split(r"[\\/]+", re.sub(r"^[A-Za-z]:", "", str(path))):
        if n in ("", "."):
            continue
        if re.search(r'[<>:"|?*\x00-\x1f]', n) or n[-1] in " ." or _WIN_DEVICE.fullmatch(n):
            return f"Windows cannot have a file or folder called {n!r}"
    return ""


def save_target(b):
    """Where a save goes, for /write and /put alike: (its real path, {link_to}, the folders made for it, the deepest first)."""
    if not allow_write:
        raise Refused(403, READ_ONLY)
    real, root, parts = resolve(b.get("path"), must_exist=False)
    absolute = full and is_abs(b.get("path"))
    if real is None or (len(parts) < 2 and not absolute):
        raise Refused(400, "give a file path inside a shared folder, e.g. " + next(iter(roots)) + "/notes.txt")
    if IS_WIN and windows_refuses(b.get("path") if absolute else "/".join(parts[1:])):
        raise Refused(400, windows_refuses(b.get("path") if absolute else "/".join(parts[1:])))
    if os.path.isdir(real):
        raise Refused(400, "that is a folder")
    parent, made = os.path.dirname(real), []
    if not os.path.isdir(parent):
        if not b.get("mkdirs"):
            raise Refused(404, "the folder it goes in does not exist")
        d = parent
        while not os.path.isdir(d) and os.path.dirname(d) != d:
            made.append(d)
            d = os.path.dirname(d)
        os.makedirs(parent, exist_ok=True)
        rp = os.path.realpath(parent)
        if not full and not shared(rp, root):
            raise Refused(403, "that path leads outside the shared folder")
    # a link is written through: resolve() gave the file it points to, so that file changes and the link stays
    asked = os.path.expanduser(str(b.get("path"))) if absolute else os.path.join(roots[parts[0]], *parts[1:])
    return real, ({"link_to": said_path(b, real)} if os.path.islink(asked) else {}), made


def said_path(b, real):
    """A real path as the phone would write it, next to the one it asked for."""
    if full and is_abs(b.get("path")):
        return real
    name = [p for p in str(b.get("path")).replace("\\", "/").split("/") if p and p != "."][0]
    return name + "/" + os.path.relpath(real, roots[name]).replace(os.sep, "/")


def like_the_old(tmp, old):
    """The new file keeps the old one's mode and (where allowed) owner: a 750 script and a 600 .env came back 644 (decision 274)."""
    try:
        os.chmod(tmp, stat.S_IMODE(old.st_mode))
        if not IS_WIN and (old.st_uid != os.getuid() or old.st_gid != os.getgid()):
            os.chown(tmp, old.st_uid, old.st_gid)
    except OSError:
        pass  # not allowed to give it away (a file of another user): it stays ours, with the mode kept


def keep_as_bak(real):
    """The version that is replaced stays as <file>.bak (one, replaced the next time). → its path, or None"""
    bak = real + ".bak"
    if os.path.islink(bak) or os.path.isfile(bak):
        os.remove(bak)  # a link there is not followed: the copy never lands somewhere else
    if os.path.exists(bak):
        return None
    try:
        shutil.copy2(real, bak)
    except OSError:
        _remove(bak)
        raise
    return bak


def do_write(b):
    if not allow_write:
        raise Refused(403, READ_ONLY)
    data = base64.b64decode(b.get("data") or "")
    if len(data) > MAX_WRITE:
        raise Refused(413, "too big to save in one go")
    real, link, _ = save_target(b)
    out = {"backup": None, **link}  # said even when none is made: a version 4 answer has no "backup" at all
    if b.get("append"):
        with open(real, "ab") as f:
            f.write(data)
    else:
        # write to a temporary file next to it, then swap: a cut-short save never leaves half a file
        tmp = f"{real}.pc-files-{os.getpid()}-{secrets.token_hex(4)}.tmp"  # its own name: two saves at once do not mix
        old = os.stat(real) if os.path.isfile(real) else None
        try:
            # over an existing file it starts private, so a 600 .env is never readable by others, not even briefly
            with open(tmp, "xb", opener=lambda p, fl: os.open(p, fl, 0o600 if old else 0o666)) as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            if old:
                like_the_old(tmp, old)
                if b.get("backup") is not False:
                    try:
                        bak = keep_as_bak(real)
                        out["backup"] = bak and said_path(b, bak)
                    except OSError as e:
                        out["backup_error"] = f"{type(e).__name__}: {e}"
            os.replace(tmp, real)
            if out["backup"]:
                _drop_older(real)
        except OSError:
            _remove(tmp)
            raise
    out["size"] = os.path.getsize(real)
    return out


# ---------- a file of any size, sent in pieces (version 13, decision 735) ----------
# /put makes a new file beside the place it is for, under a name nothing else has; each piece is added to it; /put/done reads it
# back from the disk and compares it with what the phone counted. Only then it gets its name, in one step. Whatever goes wrong
# before that, the temporary file goes: at once, after PUT_QUIET seconds without a word from the phone, or – when this program
# was ended or the power went – at a later start: a note in the settings folder names each one.

PUTS = {}  # id → what is known of it
PUTS_LOCK = threading.Lock()
PUT_QUIET = float(os.environ.get("PC_FILES_PUT_QUIET") or 600)
PUT_NOTES = os.path.join(config_dir(), "incoming")
PUT_SWEEPER = []
MOST_PUTS = 8
CHECK_S = 15  # /put/done answers after this long, also when it is not through: a request that takes minutes looks like a lost one


def _sig(path):
    """What tells that a file is still the same one, untouched; None: there is none."""
    try:
        st = os.stat(path)
    except FileNotFoundError:
        return None
    return (st.st_size, st.st_mtime_ns)  # (not its number: on a FAT drive Linux gives an untouched file another one now and then)


FAT32_ENDS = (1 << 32) - 1  # bytes


def disk_words(e, end=0, free=0):
    """end: how big the file would have been, free: what is free there. FAT32's own limit looks like a full disk on Windows."""
    if end > FAT32_ENDS and end - MAX_PIECE <= FAT32_ENDS and free > 4 * MAX_PIECE:
        return "that disk cannot have a file so big (FAT32 ends at 4 GB)"
    if e.errno in (errno.ENOSPC, getattr(errno, "EDQUOT", -1)) or getattr(e, "winerror", 0) in (39, 112):
        return "the disk of this computer is full"
    if e.errno == errno.EFBIG:
        return "that disk cannot have a file so big (FAT32 ends at 4 GB)"
    if isinstance(e, PermissionError):
        return "this computer does not allow writing there"
    return f"it could not be written here ({type(e).__name__}: {e.strerror or e})"


def _note(token):
    return os.path.join(PUT_NOTES, token + ".json")


def note_put(p, **more):
    """What a later start has to know of it, should this one be killed."""
    p["note"].update(more)
    os.makedirs(PUT_NOTES, exist_ok=True)
    save_private(_note(p["token"]), p["note"])


def too_long(real, tmp, allowed):
    """Why Windows would refuse one of the names this file has on its way, or ""."""
    longest = max(len(real) + 4, len(tmp))  # (+ 4: .bak)
    return "" if allowed or longest < 260 else f"that path is too long for Windows: {longest} characters with what is added while it is saved, and 259 is the most. Give a shorter one"


def _long_paths():
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\FileSystem") as k:
            return winreg.QueryValueEx(k, "LongPathsEnabled")[0] == 1
    except Exception:  # noqa: BLE001 – not Windows, or it does not say
        return False


def _unprotect(path):
    """Windows neither deletes nor replaces a write-protected file. Never one with a second name: that is the user's own file too."""
    if not IS_WIN:
        return
    try:
        st = os.lstat(path)
        if stat.S_ISREG(st.st_mode) and st.st_nlink == 1:
            os.chmod(path, 0o600)
    except OSError:
        pass


def _drop_file(path):
    """A file of our own goes."""
    _unprotect(path)
    _remove(path)


# An old version waits as <name>.pc-files-<token>.old when it could not become the .bak: a program has that open, or the power went.
# It becomes the .bak only when there is none, or the one there is exactly the one noted then. It is deleted only after this program
# has kept a newer old version as the .bak. In every other case it stays, with its note.


def _waiting(real):
    """The old versions of this file that wait: [(n, path)]. n counts up: a clock can be set back."""
    out = []
    try:
        for f in os.listdir(PUT_NOTES):
            note = _load(os.path.join(PUT_NOTES, f), {}) if re.fullmatch(r"[0-9a-f]{16}\.json", f) else {}
            keep = str(note.get("keep") or "")
            if note.get("real") == real and keep.endswith(f".pc-files-{f[:16]}.old") and os.path.lexists(keep):
                out.append((note.get("n") or 0, keep))
    except OSError:
        pass
    return out


def _drop_older(real, below=float("inf")):
    """Only after a newer one was kept. (Their notes go in tidy_puts, with what else they name.)"""
    for n, keep in _waiting(real):
        if n < below:
            _drop_file(keep)


def _bak_sig(bak):
    try:
        st = os.lstat(bak)  # a link is itself, not what it points to
    except FileNotFoundError:
        return None
    return [st.st_size, st.st_mtime_ns]


def _two_names(a, b):
    """Are these two names of one file? Killed in the middle of _name_new."""
    try:
        x, y = os.lstat(a), os.lstat(b)
    except OSError:
        return False
    return x.st_nlink > 1 and os.path.samestat(x, y)


def _keep_to_bak(note):
    keep, bak, n = note["keep"], note["real"] + ".bak", note.get("n") or 0
    if _two_names(keep, bak):
        return _remove(keep)
    if any(m > n for m, _ in _waiting(note["real"])):
        return  # the newest first
    now = _bak_sig(bak)
    if now is None:
        _name_new(keep, bak)  # (never over one that is made this very moment)
    elif now == note.get("bak") and not os.path.isdir(bak):
        _unprotect(bak)
        os.replace(keep, bak)
    else:
        return
    _drop_older(note["real"], n)


def settle_put(token, note):
    """What is left of one that did not get to its end goes, and what was there before is there again. → is all of it settled?
    note["keep"] is the old version on its way to .bak: a second name or a copy of it, or (moved) the only one there is. Once the
    temporary file is gone, the new one got its place, and the old version waits."""
    tmp, keep, real = str(note.get("tmp") or ""), str(note.get("keep") or ""), str(note.get("real") or "")
    if not tmp.endswith(f".pc-files-{token}.part"):
        return True
    folder = os.path.dirname(tmp)
    here = os.path.lexists(tmp)
    if keep.endswith(f".pc-files-{token}.old") and os.path.dirname(keep) == folder == os.path.dirname(real) and os.path.lexists(keep):
        try:
            if here and not os.path.lexists(real):
                _name_new(keep, real)
            elif here and (not note.get("moved") or _two_names(keep, real)):
                _drop_file(keep)
            else:
                _keep_to_bak(note)
        except OSError:
            pass
        if os.path.lexists(keep):
            if note.get("moved") and os.path.lexists(real):
                _drop_file(tmp)  # somebody made another file there: the new one is not needed any more
            return False
    _drop_file(tmp)
    if os.path.lexists(tmp):
        return False  # (Windows: another program has it open)
    try:
        if not here and os.stat(folder).st_dev != note.get("dev", 0):
            return False  # another disk, or none: that drive is not plugged in, and what is on it is not known
    except OSError:
        return any(not os.path.lexists(d) and os.path.isdir(os.path.dirname(d)) for d in note.get("made") or [])
    for d in note.get("made") or []:
        try:
            os.rmdir(d)  # only one that was made for it and is empty
        except OSError:
            break
    return True


def do_put(b):
    who = owner_of(b, False)
    if who and not re.fullmatch(r"chronicle-backup-[0-9A-Za-z-]{8,40}\.zip", str(b.get("path") or "").replace("\\", "/").split("/")[-1]):
        raise Refused(400, "only an automatic backup can be sent like this")
    size = None if b.get("size") is None else int(b["size"])
    if size is not None and size < 0:
        raise Refused(400, "size must not be negative")
    real, link, made = save_target(b)
    pid = secrets.token_hex(16)
    p = {"id": pid, "ask": {"path": b.get("path")}, "real": real, "link": link, "made": made, "size": size, "have": 0, "last": None, "read": {},
         "backup": b.get("backup") is not False, "who": who, "partial": b.get("partial") is True, "seen": time.monotonic(), "lock": threading.Lock(), "error": "", "out": None, "tmp": None, "stop": False}
    try:
        p["old"] = _sig(real)
        if who and p["old"]:
            raise Refused(409, "there is a file of that name already", same=received(who, real))
        if "had" in b:  # what the user saw when they said yes
            now = {"size": p["old"][0], "mtime": int(os.stat(real).st_mtime * 1000)} if p["old"] else None
            if now != (b["had"] and {"size": b["had"].get("size"), "mtime": b["had"].get("mtime")}):
                raise Refused(409, f"{b.get('path')} changed on this computer meanwhile, so it is not replaced")
        if p["old"] and not stat.S_ISREG(os.stat(real).st_mode):
            raise Refused(400, "that is not a file")
        if p["old"] and not os.stat(real).st_mode & 0o200:
            raise Refused(400, f"{b.get('path')} is write-protected on this computer, so it is not replaced")
        parent = os.path.dirname(real)
        free = shutil.disk_usage(parent).free
        if size is not None and free < size + (1 << 20):
            raise Refused(507, f"not enough room on this computer: {size / 1e9:.2f} GB needed, {free / 1e9:.2f} GB free")
        token = secrets.token_hex(8)
        # a short beginning of the name, so that you see in the folder what is coming; the whole one could get too long
        p["tmp"] = os.path.join(parent, os.path.basename(real).encode()[:60].decode("utf-8", "ignore") + f".pc-files-{token}.part")
        if IS_WIN and too_long(real, p["tmp"], _long_paths()):
            raise Refused(400, too_long(real, p["tmp"], False))
        p["token"] = token
        p["note"] = {"tmp": p["tmp"], "made": made, "dev": os.stat(parent).st_dev}
        with PUTS_LOCK:
            if sum(1 for x in PUTS.values() if not x["out"] and not x["error"]) >= MOST_PUTS:
                raise Refused(429, "too many files are being sent at once")
            PUTS[pid] = p
        try:
            note_put(p)  # before the file: a cut can come at any time
        except OSError as e:
            print(f"put: no note could be kept ({e})", flush=True)
        try:
            # over an existing file it starts private, as in do_write
            with open(p["tmp"], "xb", opener=lambda path, fl: os.open(path, fl, 0o600 if p["old"] else 0o666)):
                pass
        except OSError as e:
            raise Refused(507 if e.errno == errno.ENOSPC else 400, disk_words(e))
    except BaseException as e:
        put_fail(p, str(e))
        with PUTS_LOCK:
            PUTS.pop(pid, None)
        raise
    sweep_puts()
    return {"id": pid, **({"plan": True} if who and size is not None and receipts(who) else {})}


def put_fail(p, why):
    """It did not get here: nothing of it stays."""
    p["error"] = p["error"] or why or "it was given up"
    if p.get("note"):
        if settle_put(p["token"], p["note"]):
            _remove(_note(p["token"]))  # (else the note stays, and it is tried again: tidy_puts)
        return
    for d in p["made"]:
        try:
            os.rmdir(d)
        except OSError:
            break


def put_of(b):
    p = PUTS.get(str(b.get("id") or ""))
    if not p:
        raise Refused(410, "this file is not being received any more: pc-files was started again, or nothing came for some minutes")
    p["seen"] = time.monotonic()
    return p


def put_piece(p, at, n, body):
    """n bytes that belong at `at`. A piece whose answer was lost comes again: it is not added twice."""
    if p["error"] or p["out"]:
        raise Refused(409, p["error"] or "this file is here already")
    if not 0 < n <= MAX_PIECE:
        raise Refused(413, "a piece has between 1 byte and 16 MB")
    if at != p["have"] and at + n != p["have"]:
        raise Refused(409, f"this piece does not fit: {p['have']} bytes are here, it begins at {at}", have=p["have"])
    if p["size"] is not None and at + n > p["size"]:
        raise Refused(409, "that is more than the phone said the file has")
    data = body()
    with p["lock"]:
        p["seen"] = time.monotonic()
        if p["error"] or p["out"]:
            raise Refused(409, p["error"] or "this file is here already")
        mark = (at, n, hashlib.sha256(data).digest())
        if at != p["have"]:
            if mark == p["last"]:
                return {"have": p["have"]}
            raise Refused(409, f"this piece does not fit: {p['have']} bytes are here, it begins at {at}", have=p["have"])
        try:
            with open(p["tmp"], "r+b", buffering=0) as f:
                f.seek(at)
                left = memoryview(data)
                while left:
                    left = left[f.write(left):]
                if (at + n) >> 26 != at >> 26:
                    os.fsync(f.fileno())  # every 64 MB: a slow disk is not left with gigabytes to write at the end
        except OSError as e:
            try:
                free = shutil.disk_usage(os.path.dirname(p["tmp"])).free
            except OSError:
                free = 0
            put_fail(p, disk_words(e, at + n, free))
            raise Refused(507, p["error"])
        p["have"], p["last"] = at + n, mark
        return {"have": p["have"]}


# ---------- a backup made up of the last one here (version 14, decision 740) ----------
# Most of a phone's backup is in the last one too. The phone sends the end of the new zip (its list of files) first; compared with
# the list of the newest backup of this phone here it shows which long stretches may be the same. That is only a guess: for
# each stretch the phone then counts the SHA-256 of what it has, and the bytes from the old backup are taken only when theirs is the same.
# The old one is only read. In the end /put/done compares the whole new file, as always. The new one is a whole zip, and needs no other.

MOST_LIST = 16 << 20  # bytes: the end of the zip
MOST_FILES = 300000
RUN_MOST = 64 << 20  # one question
RUN_LEAST = 256 << 10  # what is shorter is sent: asking takes as long


class _End(io.RawIOBase):
    """A file of `size` bytes of which only the end is here; before it are zeros."""

    def __init__(self, size, end):
        self.size, self.end, self.pos = size, end, 0

    def seekable(self):
        return True

    def readable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, to, how=0):
        self.pos = max(0, to + (0, self.pos, self.size)[how])
        return self.pos

    def readinto(self, b):
        at = self.pos - self.size + len(self.end)
        data = self.end[at:at + len(b)] if at >= 0 else bytes(min(-at, len(b)))
        b[:len(data)] = data
        self.pos += len(data)
        return len(data)


def _list_length(f, size):
    """How long the zip's own list is, as its end says."""
    back = min(size, 22 + 65535 + 20)
    f.seek(size - back)
    e = b""
    while len(e) < back:
        more = f.read(back - len(e))
        if not more:
            break
        e += more
    n = e.rfind(b"PK\5\6")
    if n < 0 or n + 22 > len(e):
        raise ValueError("it is no zip, or it was cut short")
    if n >= 20 and e[n - 20:n - 16] == b"PK\6\7":
        f.seek(int.from_bytes(e[n - 12:n - 4], "little"))
        z = f.read(56)
        if z[:4] == b"PK\6\6":
            return int.from_bytes(z[40:48], "little")
    return int.from_bytes(e[n + 12:n + 16], "little")


def _listed(f, size):
    """(files: [(where its header begins, where the next thing begins, ZipInfo)], chats: {id: (at in backup.json's data, length, text length, sha)}) as a zip's own list says."""
    if _list_length(f, size) > MOST_LIST:
        raise ValueError("a very long list")  # before zipfile takes it into memory
    with zipfile.ZipFile(f) as z:
        infos = sorted(z.infolist(), key=lambda i: i.header_offset)
        if not infos or len(infos) > MOST_FILES:
            raise ValueError("no files, or very many")
        chats = {}
        if infos[-1].filename == "pieces.json" and infos[-1].file_size <= MOST_LIST:
            with z.open(infos[-1]) as one:
                text = one.read(MOST_LIST)  # (not z.read: that unpacks all there is, whatever the list says)
            for c in json.loads(text).get("chats") or []:
                chats[c[0]] = (int(c[1]), int(c[2]), int(c[3]), str(c[4]))
        ends = [i.header_offset for i in infos[1:]] + [z.start_dir]
        return [(i.header_offset, end, i) for i, end in zip(infos, ends)], chats


def _runs(new, old):
    """Where the new zip may have the same bytes as the old one: [[at, n, where in the old one]], in order."""
    out = []

    def add(at, n, frm, between=0):
        if n <= 0 or at < 0 or frm < 0:
            return
        last = out[-1] if out else [0, 0, -1]
        gap = at - last[0] - last[1]
        if out and 0 <= gap <= between and frm - last[2] == at - last[0]:
            last[1] += gap + n
        elif gap >= 0:
            out.append([at, n, frm])

    (files, chats), (had, had_chats) = new, old
    there = {i.filename: (at, end, i) for at, end, i in had}
    for at, end, i in files:
        o = there.get(i.filename)
        if not o:
            continue
        same = all(getattr(i, k) == getattr(o[2], k) for k in ("CRC", "compress_size", "file_size", "compress_type", "date_time", "flag_bits")) and end - at == o[1] - o[0]
        if same:
            add(at, end - at, o[0])
        elif i.filename == "backup.json":
            begin, first = at + 30 + len("backup.json"), o[0] + 30 + len("backup.json")
            for c, (x, n, plain, sha) in sorted(chats.items(), key=lambda kv: kv[1][0]):
                h = had_chats.get(c)
                if h and h[1:] == (n, plain, sha) and 0 <= x and x + n <= i.compress_size and 0 <= h[0] and h[0] + n <= o[2].compress_size:
                    add(begin + x, n, first + h[0], 8)  # (between two chats: a comma, 6 bytes)
    return [r for r in out if r[1] >= RUN_LEAST]


def do_put_plan(b):
    """→ {runs: [[at, n]]}: what the phone asks about with /put/have before it sends it. Nothing here is a promise."""
    p = put_of(b)
    if not p["who"] or p["size"] is None:
        raise Refused(400, "that is only for an automatic backup")
    try:
        end = base64.b64decode(str(b.get("end") or ""), validate=True)
    except ValueError:
        raise Refused(400, "that is no base64")
    if not 22 <= len(end) <= min(MOST_LIST, p["size"]):
        raise Refused(400, "the end of the zip is missing, or too long")
    runs, base = [], None
    for note, r in receipts(p["who"])[:KEEP_BACKUPS]:
        try:
            if state_of(note, r) != "same" or not _in_shared(r["path"]):
                continue
            base, sig = r["path"], _sig(r["path"])
            with open(base, "rb") as f:
                had = _listed(f, r["size"])
            runs = _runs(_listed(io.BufferedReader(_End(p["size"], end)), p["size"]), had)
            break
        except Exception as e:  # noqa: BLE001 – a list that cannot be read: all of it is sent
            print(f"backup: nothing taken from {os.path.basename(r['path'])} ({type(e).__name__}: {e})", flush=True)
            base = None
    with p["lock"]:
        p["seen"] = time.monotonic()
        if base and runs and not p["have"]:
            p["base"], p["runs"] = (base, sig), [r for r in runs if r[0] + r[1] <= p["size"]]
        return {"runs": [r[:2] for r in p.get("runs") or []]}


def _in_shared(real):
    """Is it still in a folder that is shared, now?"""
    now = os.path.realpath(real)
    return os.path.normcase(now) == os.path.normcase(real) and (full or any(shared(now, root) for root in roots.values()))


def do_put_have(b):
    """The phone's next n bytes have this SHA-256. Are they those in the old backup? Then they are taken from there. → {same, have}"""
    p = put_of(b)
    at, n, sha = int(b.get("at") or 0), int(b.get("n") or 0), str(b.get("sha256") or "").lower()
    if not 0 < n <= RUN_MOST or not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise Refused(400, "n or sha256 is wrong")
    with p["lock"]:
        p["seen"] = time.monotonic()
        if p["error"] or p["out"]:
            raise Refused(409, p["error"] or "this file is here already")
        mark = (at, n, sha)
        if at + n == p["have"] and mark == p["last"]:
            return {"same": True, "have": p["have"]}  # its answer was lost
        if at != p["have"]:
            raise Refused(409, f"this piece does not fit: {p['have']} bytes are here, it begins at {at}", have=p["have"])
        frm = next((r[2] + at - r[0] for r in p.get("runs") or [] if r[0] <= at and at + n <= r[0] + r[1]), None)
        if frm is None:
            return {"same": False, "have": at}
        h, left = hashlib.sha256(), n
        try:
            old = open(p["base"][0], "rb")
        except OSError:
            return {"same": False, "have": at}
        with old:
            try:
                if _sig(p["base"][0]) != p["base"][1]:
                    return {"same": False, "have": at}
                old.seek(frm)
            except OSError:
                return {"same": False, "have": at}
            try:
                with open(p["tmp"], "r+b", buffering=0) as f:
                    f.seek(at)
                    while left:
                        _going_on(p)
                        try:
                            data = old.read(min(left, 1 << 20))
                        except OSError:
                            data = b""  # a bad place on that disk
                        if not data:
                            break
                        h.update(data)
                        left -= len(data)
                        rest = memoryview(data)
                        while rest:
                            rest = rest[f.write(rest):]
                    if left or h.hexdigest() != sha:
                        f.truncate(at)  # nothing of it stays; the phone sends it
                        return {"same": False, "have": at}
                    if (at + n) >> 26 != at >> 26:
                        os.fsync(f.fileno())
            except OSError as e:
                put_fail(p, disk_words(e))
                raise Refused(507, p["error"])
        p["have"], p["last"] = at + n, mark
        p["taken"] = p.get("taken", 0) + n
        return {"same": True, "have": p["have"]}


def _going_on(p):
    if p["stop"]:
        raise Refused(409, "it was stopped")


def _read_on(p, what, path, until):
    """The SHA-256 of a file, read on from where the last call was; None: not through yet."""
    h = p["read"].setdefault(what, [hashlib.sha256(), 0])
    with open(path, "rb") as f:
        f.seek(h[1])
        for data in iter(lambda: f.read(1 << 20), b""):
            _going_on(p)
            h[0].update(data)
            h[1] += len(data)
            if time.monotonic() > until and h[1] < p["have"]:
                return None
    return h[0].hexdigest()


def _became(p):
    """The answer to /put/done once more. changed: the file there is another one by now, or gone."""
    try:
        same = _sig(p["real"]) == p["sig"]
    except OSError:
        same = False
    return p["out"] if same else {**p["out"], "changed": True}


def do_put_done(b):
    p = put_of(b)
    with p["lock"]:
        if p["out"]:
            return _became(p)  # its answer was lost
        if p["error"]:
            raise Refused(409, p["error"])
        sha, more = str(b.get("sha256") or "").lower(), {}
        if not re.fullmatch(r"[0-9a-f]{64}", sha):
            raise Refused(400, "sha256 is missing")
        try:
            if int(b.get("size") or 0) != p["have"] or os.path.getsize(p["tmp"]) != p["have"]:
                put_fail(p, f"not all of it arrived: {p['have']} of {b.get('size')} bytes")
                raise Refused(409, p["error"])
            until = time.monotonic() + CHECK_S
            if "new" not in p["read"]:
                with open(p["tmp"], "r+b") as f:
                    os.fsync(f.fileno())
            got = _read_on(p, "new", p["tmp"], until)
            if got is None:
                os.utime(p["tmp"])  # still at work on it (tidy_puts of another copy)
                return {"checked": p["read"]["new"][1], "size": p["have"]}
            if p["read"]["new"][1] != p["have"] or got != sha:
                put_fail(p, "what is on this computer's disk is not what the phone sent (the SHA-256 differs), so it was not saved")
                raise Refused(409, p["error"])
            # the very same file is there already – sent a second time, because the answer to the first was lost: its .bak stays too
            if p["old"] and p["old"][0] == p["have"] and _sig(p["real"]) == p["old"]:
                twin = _read_on(p, "old", p["real"], until)
                if twin is None:
                    os.utime(p["tmp"])
                    return {"checked": p["read"]["old"][1], "size": p["have"]}
                if twin == sha and _sig(p["real"]) == p["old"]:
                    settle_put(p["token"], p["note"])
                    p["sig"], more = p["old"], {"same": True}
            if not more:
                more = put_in_place(p)
        except OSError as e:
            put_fail(p, disk_words(e))
            raise Refused(507, p["error"])
        except Refused as e:
            put_fail(p, str(e))
            raise
        if not os.path.lexists(p["tmp"]) and not os.path.lexists(p["note"].get("keep") or p["tmp"]):
            _remove(_note(p["token"]))
        p["out"] = {"done": True, "size": p["have"], "sha256": sha, "backup": None, **p["link"], **more}
        if p["who"]:
            remember(p, sha)
        print(f"saved {b.get('path') or p['ask']['path']} ({p['have']} bytes" + (f", {p['taken']} of them from the backup before" if p.get("taken") else "") + ")", flush=True)
        return p["out"]


def put_in_place(p):
    """The compared file gets its name: in one step, and only if what is there is still what was there when it began."""
    tmp, real, out, keep = p["tmp"], p["real"], {}, ""
    changed = f"{p['ask']['path']} changed on this computer while the file was sent, so it is not replaced"
    if _sig(real) != p["old"]:
        raise Refused(409, changed)
    if p["old"]:
        like_the_old(tmp, os.stat(real))
        if p["backup"] and not os.path.isdir(real + ".bak"):
            # the old version is kept under a name of its own first, and gets .bak only when the new one is in its place: the .bak
            # that was there stays when it cannot be replaced
            keep = tmp[:-len(".part")] + ".old"
            note_put(p, keep=keep, real=real, bak=_bak_sig(real + ".bak"), n=1 + max([0, *(n for n, _ in _waiting(real))]))
            try:
                os.link(real, keep)  # a second name: gigabytes are not copied and need no room
            except OSError:  # a disk that has none (FAT)
                try:
                    if shutil.disk_usage(os.path.dirname(real)).free < os.path.getsize(real) + (64 << 20):
                        raise OSError(errno.ENOSPC, "not enough room for a copy")
                    shutil.copy2(real, keep)
                except OSError:
                    _drop_file(keep)
                    note_put(p, moved=True)  # no room: the old file itself moves, just before the new one comes
    p["sig"] = _sig(tmp)
    for left in (4, 3, 2, 1, 0):
        try:
            _going_on(p)
            if not p["note"].get("moved") or os.path.lexists(real):
                if _sig(real) != p["old"]:  # copying the old one can take minutes
                    raise Refused(409, changed)
                if p["note"].get("moved"):
                    os.rename(real, keep)
            if p["old"] and not p["note"].get("moved"):
                os.replace(tmp, real)
            else:
                _name_new(tmp, real)
            break
        except FileExistsError:
            raise Refused(409, f"{p['ask']['path']} was made on this computer while the file was sent, so it is not replaced")
        except PermissionError:  # Windows: a virus scanner looks at the new file for a moment, or a program has the old one open
            if not left:
                raise Refused(409, f"{p['ask']['path']} cannot be replaced now: a program on this computer has it open, or it is write-protected" if p["old"] else "this computer does not allow a file of that name there")
            time.sleep(0.5)
    if keep:
        try:
            _unprotect(real + ".bak")
            os.replace(keep, real + ".bak")
            _remove(keep)  # (still there when both were names of one file)
            out["backup"] = said_path(p["ask"], real + ".bak")
            _drop_older(real, p["note"]["n"])
        except OSError as e:  # it waits under that name (tidy_puts)
            out["backup"], out["backup_error"] = said_path(p["ask"], keep), f"{type(e).__name__}: {e}"
    if not IS_WIN:
        try:  # its new name is on the disk too, before anybody relies on it
            d = os.open(os.path.dirname(real), os.O_RDONLY)
            try:
                os.fsync(d)
            finally:
                os.close(d)
        except OSError:
            pass
    return out


def _name_new(tmp, real):
    """tmp becomes real, which must not be there: never over a file somebody made meanwhile."""
    if IS_WIN:
        return os.rename(tmp, real)  # refuses by itself
    try:
        os.link(tmp, real)
    except FileExistsError:
        raise
    except OSError:  # a disk without second names
        if os.path.lexists(real):
            raise FileExistsError(errno.EEXIST, "it is there", real) from None
        return os.rename(tmp, real)
    os.remove(tmp)


def do_put_drop(b):
    """Given up – or: what became of it? The answer stays for PUT_QUIET seconds."""
    p = put_of(b)
    p["stop"] = True  # before the lock: /put/done may be reading gigabytes, and looks at this
    with p["lock"]:
        if p["out"]:
            return {"why": "", **_became(p)}  # too late: it is saved
        why = "" if p["error"] in ("it was given up", "it was stopped") else p["error"]
        put_fail(p, "it was given up")
    return {"why": why}


def tidy_puts():
    """What a copy of this program that was ended left behind. Each note names one temporary file, whose name has the note's in it."""
    try:
        names = [n for n in os.listdir(PUT_NOTES) if re.fullmatch(r"[0-9a-f]{16}\.json", n)]
    except OSError:
        return 0
    with PUTS_LOCK:
        mine = {p.get("token") for p in PUTS.values() if not p["out"] and not p["error"]}
    for n in names:
        at = os.path.join(PUT_NOTES, n)
        token, note = n[:16], _load(at, {})
        if token in mine:
            continue
        real, keep = str(note.get("real") or ""), str(note.get("keep") or "")
        away = note.get("moved") and real and not os.path.lexists(real) and os.path.lexists(keep)  # the user's file is not in its place: that does not wait
        try:
            if not away and abs(time.time() - os.lstat(str(note.get("tmp") or "") or at).st_mtime) < PUT_QUIET * 1.5:
                continue  # another copy of this program may be at work on it
        except OSError:
            pass
        try:
            if settle_put(token, note) or (time.time() - os.path.getmtime(at) > 90 * 86400 and not os.path.lexists(keep)):  # (a drive that never came back)
                _remove(at)
        except OSError:
            pass  # another copy did it
    return len(names)


def tidy_tmps():
    """What save_private left when it was killed in the middle: one can hold the secret. Another copy may be writing a young one."""
    for d in (config_dir(), PUT_NOTES, RECEIVED):
        try:
            for n in os.listdir(d):
                f = os.path.join(d, n)
                if re.fullmatch(r"([0-9a-f]{16}|config|cable-phones|proxy-before|cable-run-\d+)\.json\.\d+\.tmp", n) and stat.S_ISREG(os.lstat(f).st_mode) and time.time() - os.lstat(f).st_mtime > 3600:
                    _remove(f)
        except OSError:
            pass


def sweep_puts():
    """Every so often: files the phone does not send on any more."""
    with PUTS_LOCK:
        if PUT_SWEEPER:
            return
        PUT_SWEEPER.append(threading.Thread(target=_sweep_puts, daemon=True))
    PUT_SWEEPER[0].start()


def _sweep_puts():
    while True:
        time.sleep(max(0.2, min(30, PUT_QUIET / 4)))
        try:
            for p in list(PUTS.values()):
                if time.monotonic() - p["seen"] < PUT_QUIET or not p["lock"].acquire(blocking=False):
                    continue
                try:
                    ended = p["out"] or p["error"]
                    if not ended:
                        p["seen"] = time.monotonic()  # the phone can still ask what became of it
                        put_fail(p, "nothing came from the phone any more")
                        print(f"given up: {p['ask']['path']} (nothing came from the phone any more)", flush=True)
                finally:
                    p["lock"].release()
                if ended:
                    with PUTS_LOCK:
                        PUTS.pop(p["id"], None)
            tidy_puts()
        except Exception as e:  # noqa: BLE001 – it goes on
            print(f"put: {type(e).__name__}: {e}", flush=True)


def end_puts():
    """This program is ended: what is half here goes now."""
    for p in list(PUTS.values()):
        p["stop"] = True
        if not p["out"] and p["lock"].acquire(timeout=2):
            put_fail(p, "pc-files was ended")
            p["lock"].release()


# ---------- a phone's automatic backups (version 13, decision 737) ----------
# The phone may send its automatic backups here, and only the newest KEEP_BACKUPS of them stay. That is the one thing this program
# ever deletes for the phone, so it is held small: it keeps a note of every backup it received itself (path, size, SHA-256, and
# which phone: a word only that phone knows, which is not the secret), and deletes only a file that has such a note, that this
# phone names with the same size and SHA-256, and that still has exactly that content. What you changed, moved or put there stays.
# One more stays when pictures are missing in each of the newest: the last one that has them all.

KEEP_BACKUPS = 3
RECEIVED = os.path.join(config_dir(), "backups")


def owner_of(b, must=True):
    word = str(b.get("owner") or "")
    if not word and not must:
        return ""
    if not re.fullmatch(r"[0-9a-f]{32,64}", word):
        raise Refused(400, "owner is missing")
    return hashlib.sha256(word.encode()).hexdigest()


def remember(p, sha):
    try:
        os.makedirs(RECEIVED, exist_ok=True)
        st = os.stat(p["real"])
        save_private(os.path.join(RECEIVED, p["token"] + ".json"), {"path": p["real"], "size": p["have"], "sha256": sha, "mtime_ns": st.st_mtime_ns, "dev": st.st_dev, "partial": p["partial"], "owner": p["who"], "n": 1 + max([0, *(r["n"] for _, r in receipts(p["who"]))])})
    except OSError as e:
        print(f"backup: no note could be kept, so it will not be deleted by itself later ({e})", flush=True)


def receipts(who):
    """The notes of one phone's backups, the newest first: [(note, {path, size, sha256, mtime_ns, dev, partial, n})]. n counts up: a clock can be set back"""
    out = []
    try:
        for n in os.listdir(RECEIVED):
            r = _load(os.path.join(RECEIVED, n), {}) if re.fullmatch(r"[0-9a-f]{16}\.json", n) else {}
            if who and r.get("owner") == who and isinstance(r.get("n"), int):
                out.append((os.path.join(RECEIVED, n), r))
    except OSError:
        pass
    return sorted(out, key=lambda x: -x[1]["n"])


def _content(path):
    """(size, SHA-256) of a plain file, or None: somebody wrote to it while it was read."""
    h, before = hashlib.sha256(), os.lstat(path)
    with open(path, "rb") as f:
        for data in iter(lambda: f.read(1 << 20), b""):
            h.update(data)
    after = os.lstat(path)
    return (before.st_size, h.hexdigest()) if (before.st_size, before.st_mtime_ns) == (after.st_size, after.st_mtime_ns) else None


def state_of(note, r, sure=False):
    """What became of the file of this note: "same" (what was received), "changed", "gone", or "" (it cannot be told now: a drive
    that is not plugged in, a file that cannot be read). sure: read to its end, else its size and time do. A disk that shows
    other times after it was plugged in again (FAT) has its files read once: the note has the new time then."""
    try:
        st = os.lstat(r["path"])
    except (FileNotFoundError, NotADirectoryError):
        try:
            return "gone" if os.stat(os.path.dirname(r["path"])).st_dev == r.get("dev") else ""
        except OSError:
            return ""
    except OSError:
        return ""
    if not stat.S_ISREG(st.st_mode) or st.st_size != r["size"]:
        return "changed"
    if not sure and st.st_mtime_ns == r["mtime_ns"]:
        return "same"
    try:
        got = _content(r["path"])
    except OSError:
        return ""
    if got != (r["size"], r["sha256"]):
        return got and "changed" or ""
    if st.st_mtime_ns != r["mtime_ns"]:
        r["mtime_ns"] = st.st_mtime_ns
        try:
            save_private(note, r)
        except OSError:
            pass  # read again the next time
    return "same"


def received(who, real):
    """The note's size and SHA-256 when this very phone sent that file and it is untouched, else None."""
    note, r = next(((n, r) for n, r in receipts(who) if os.path.normcase(r["path"]) == os.path.normcase(real)), (None, None))
    return {"size": r["size"], "sha256": r["sha256"]} if r and state_of(note, r) == "same" else None


THINNING = threading.Lock()  # one at a time: a phone that did not wait for the end asks again


def do_thin(b):
    if not allow_write:
        raise Refused(403, READ_ONLY)
    who = owner_of(b)
    with THINNING:
        return _thin(who, (b.get("files") or [])[:50])


def _thin(who, files):
    """Which stay: the newest KEEP_BACKUPS that are here and whole, each content counted once; and when pictures are missing in
    every one of those, the newest that has them all as well."""
    out = {"deleted": [], "gone": [], "kept": []}
    mine = [(note, r, state_of(note, r)) for note, r in receipts(who)]
    whole, seen = [], set()
    for _, r, state in mine:
        if state == "same" and r["sha256"] not in seen:
            seen.add(r["sha256"])
            whole.append(r)
    stay = whole[:KEEP_BACKUPS]
    if all(r.get("partial") for r in stay):
        stay += [r for r in whole if not r.get("partial")][:1]
    stay = {r["path"] for r in stay}

    def kept(path, why, again=False):
        out["kept"].append({"path": path, "why": why, **({"again": True} if again else {})})  # again: the phone names it the next time too

    for f in files:
        path = str(f.get("path") or "")
        try:
            real, _, _ = resolve(path, must_exist=False)
        except Refused as e:
            kept(path, str(e), e.status != 400)  # that folder may be shared again tomorrow
            continue
        note, r, state = next((x for x in mine if real and os.path.normcase(x[1]["path"]) == os.path.normcase(real)), (None, None, ""))
        if not r or r["size"] != f.get("size") or r["sha256"] != f.get("sha256"):
            kept(path, "not known here as a backup of this phone")
        elif state == "gone":
            out["gone"].append(path)
            _remove(note)
        elif state == "changed":
            kept(path, "changed on this computer")
            _remove(note)  # it is yours now
        elif not state:
            kept(path, "it cannot be read now", True)
        elif r["path"] in stay or len(whole) <= KEEP_BACKUPS:
            continue
        else:
            state = state_of(note, r, True)
            if state != "same":
                kept(path, "changed on this computer" if state == "changed" else "it cannot be read now", state != "changed")
                continue
            try:
                os.remove(r["path"])
                _remove(note)
                out["deleted"].append(path)
                print(f"deleted {path}: {KEEP_BACKUPS} newer automatic backups of this phone are here", flush=True)
            except OSError as e:
                kept(path, disk_words(e), True)
    return out


# ---------- is a backup here whole, and what is in it? (version 14, decision 741) ----------
# The app's “Check a backup” for a zip on this computer: every file in it is unpacked, its checksum compared, and backup.json read a chat at a
# time. Only read, never written; in a thread of its own, so that other requests go on; and the memory it takes does not grow
# with the zip, whatever its list says. The report is the one src/backupinspect.js makes on the phone.

CHECKS = {}  # id → {read, size, report, error, stop, seen, event}
CHECKS_LOCK = threading.Lock()
MOST_CHECKS = 2
CHECK_QUIET = 60  # nobody asks about it any more: it stops
CHECK_LIST = 128 << 20  # bytes of the zip's own list
CHECK_TEXT = 256 << 20  # characters of one chat, or of the settings
NAMED = 20
PIC_REF = re.compile(r"ocmpic:([0-9a-f]{16,64}\.(?:png|jpg|webp|gif))")
KEY_FIELDS = ("apiKey", "exaKey", "ghToken", "microlinkKey", "githubToken", "githubRefresh", "githubSshKey", "civitaiKey", "elevenKey", "localApiKey")


class _Stopped(Exception):
    pass


class _TooBig(Exception):
    pass


# a key written into the command or address of an MCP server, by the name before it (the app takes them out more exactly: src/secretsout.js withoutKeysIn)
MCP_KEY = re.compile(r"""(?i)(?:keys?|tokens?|secrets?|(?<![a-z])(?:pass(?:w(?:or)?d|phrase)?|pwd|pat|auth(?:orization)?|bearer))(?:'?=|["']?\s*:|'?\s)\s*(?:(?:bearer|basic)\s+)?['"]?(?!\d+\b|bearer\b|basic\b|oauth)[^\s'"$…/~.-][^\s'"…]{5,}|://(?!git@)[^/?#\s@'"…]+@""")


def _holds_keys(s):
    """src/secretsout.js holdsKeys"""
    def some(name, *keys):
        return any(isinstance(x, dict) and any(x.get(k) for k in keys) for x in (s.get(name) if isinstance(s.get(name), list) else []))

    device, proxy = s.get("ondevice"), s.get("proxyUrl")
    lines = [m.get(k) for m in (s.get("mcpServers") if isinstance(s.get("mcpServers"), list) else []) if isinstance(m, dict) for k in ("command", "url")]
    return bool(any(isinstance(x, str) and MCP_KEY.search(x) for x in lines) or any(s.get(k) for k in KEY_FIELDS) or some("providers", "apiKey", "adminKey") or some("mcpServers", "token", "oauth", "headers", "bridgeSecret") or some("acpAgents", "secret")
                or some("pcFiles", "secret") or some("automation", "token") or some("agentKeys", "value") or isinstance(device, dict) and device.get("lanUse")
                or isinstance(proxy, str) and re.match(r"\s*[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]*@", proxy))


def _no_constant(x):
    raise ValueError(f"{x} is no JSON")


class _JsonParts:
    """A JSON text in pieces: member(key, value) for each part of the outer object, and item(value, text, from, to) for each entry of the list `each`."""

    def __init__(self, each, member, item):
        self.each, self.member, self.item = each, member, item
        self.text, self.pos, self.state, self.key = "", 0, "start", None
        self.more, self.wait = [], 0  # what came since, and how much of it is waited for: a long chat is not tried again for every piece
        self.utf8 = codecs.getincrementaldecoder("utf-8-sig")("strict")  # (-sig: without the mark some editors put before a text)
        self.json = json.JSONDecoder(parse_constant=_no_constant)

    def push(self, data, last=False):
        self.more.append(self.utf8.decode(data, last))
        self.wait -= len(self.more[-1])
        if self.wait > 0 and not last:
            return
        self.text, self.pos, self.more, self.wait = self.text[self.pos:] + "".join(self.more), 0, [], 0
        while self._step(last):
            pass
        if last and self.state != "end":
            raise ValueError("it ends too early")

    def _value(self, last):
        try:
            v, end = self.json.raw_decode(self.text, self.pos)
        except json.JSONDecodeError as e:
            if last or not (e.msg.startswith("Unterminated string") or e.pos >= len(self.text) - 16):
                raise
        else:
            if last or end < len(self.text) or not isinstance(v, (int, float)):
                t, self.pos = (self.pos, end), end
                return v, t
        if len(self.text) - self.pos > CHECK_TEXT:
            raise _TooBig("one chat in it is too long for this computer. That says nothing about the backup: check it on the phone")
        self.wait = len(self.text) - self.pos
        return None

    def _step(self, last):
        while self.pos < len(self.text) and self.text[self.pos] in " \n\r\t":
            self.pos += 1
        if self.pos >= len(self.text):
            return False
        c, s = self.text[self.pos], self.state
        if s in ("key?", "key!") and c == '"' or s == "value?" and not (self.key == self.each and c == "[") or s in ("item?", "item!") and not (s == "item?" and c == "]"):
            got = self._value(last)
            if got is None:
                return False
            v, (a, b) = got
            if s[0] == "k":
                self.key, self.state = v, "colon"
            elif s[0] == "v":
                self.member(self.key, v)
                self.state = "after"
            else:
                self.item(v, self.text, a, b)
                self.state = "afterItem"
            return True
        go = {("start", "{"): "key?", ("key?", "}"): "end", ("colon", ":"): "value?", ("value?", "["): "item?", ("item?", "]"): "after", ("afterItem", ","): "item!", ("afterItem", "]"): "after", ("after", ","): "key!", ("after", "}"): "end"}.get((s, c))
        if not go:
            raise ValueError("something else than JSON" if s != "end" else "there is more after its end")
        if go == "after":
            self.member(self.key, None)
        self.state = go
        self.pos += 1
        return True


def check_backup(f, size, step):
    """f: the open file. step(bytes read of the zip): raises _Stopped when it is to end. → the report; an OSError: it cannot be read."""
    r = {"why": "", "size": size, "entries": 0, "app": "", "build": 0, "at": "", "everything": False, "keys": False, "chats": 0, "messages": 0, "locked": 0, "personas": 0, "memories": 0,
         "files": 0, "fileBytes": 0, "filesIn": 0, "pictures": 0, "art": 0, "history": 0, "extras": 0, "bad": [], "badCount": 0, "problems": []}
    head = f.read(2)
    if head == b"\x1f\x8b":
        return {**r, "why": "it is a .tar.gz (the Linux home archive?), not a backup of the app"}
    try:
        length = _list_length(f, size)
        if length > min(CHECK_LIST, size):
            return {**r, "why": "its list of files is damaged"}
        said, count, ends = _list_said(f, size)
        z = zipfile.ZipFile(f)
        infos = z.infolist()
        f.seek(getattr(z, "start_dir", 0))
        if _list_count(f.read(length)) != count or not ends:
            r["problems"].append({"kind": "zip"})  # the app reads it all the same, other programs do not
        # the list ends where the end record begins. More than 4 GB from before zip64 (decision 614): its numbers wrapped round, as src/zipread.js reads them
        shift = getattr(z, "start_dir", 0) - said
        if shift % (1 << 32):
            return {**r, "why": "its list of files is damaged"}
        if shift:
            before = wraps = 0
            for i in infos:
                i.header_offset += (wraps << 32) - shift
                if i.header_offset < before:
                    wraps += 1
                    i.header_offset += 1 << 32
                before = i.header_offset
    except (ValueError, zipfile.BadZipFile, zipfile.LargeZipFile, NotImplementedError, struct.error, MemoryError) as e:
        return {**r, "why": "it is no zip, or it was cut short while it was saved" + (f" ({e})" if "no zip" not in str(e) else "")}
    infos = [i for i in infos if not i.filename.endswith("/")]
    twice = len(infos)
    infos = {i.filename: i for i in infos}
    twice -= len(infos)
    r["entries"] = len(infos)
    if twice:
        r["problems"].append({"kind": "twice", "n": twice})
    if sum(i.compress_size for i in infos.values()) > size:
        return {**r, "why": "its list of files is damaged: the files lie over one another"}
    if "backup.json" not in infos and "chats.json" in infos:
        return {**r, "why": "it holds single chats you exported, not everything: “Import chats…” brings them back"}
    if "backup.json" not in infos and "history.json" in infos:
        return {**r, "why": "it holds the Image Studio’s pictures you exported, not everything: its history brings them back"}
    if "backup.json" not in infos:
        return {**r, "why": "backup.json is missing: it is a zip, but no backup of this app"}
    bad, done = {}, [0]

    def through(name, take=None):
        """All of a file, a piece at a time; zipfile compares its checksum at its end. → "" or what is wrong"""
        i, odd, got = infos[name], "", 0
        try:
            if i.compress_type not in (0, 8):
                raise ValueError("it is compressed in a way the app cannot read")
            f.seek(i.header_offset + 8)
            if int.from_bytes(f.read(2), "little") != i.compress_type:
                raise ValueError("it is not where the list says")
            if not i.compress_type and i.compress_size != i.file_size:
                raise ValueError("it is not as long as the list says")
            with z.open(i) as e:
                while True:
                    data = e.read(1 << 20)
                    if not data:
                        break
                    got += len(data)
                    if take and not odd:
                        try:
                            take(data)
                        except (ValueError, RecursionError) as x:
                            odd = str(x) or type(x).__name__
                    step(done[0] + int(i.compress_size * min(1, got / max(1, i.file_size))))
                packed = getattr(e, "_decompressor", None)
                if packed is not None and (packed.unused_data or not packed.eof):
                    raise ValueError("it is not as long as the list says")  # (as ZipCheck.java)
            if got != i.file_size:
                raise ValueError("it is shorter than the list says")
        except (ValueError, RuntimeError, NotImplementedError, EOFError, zlib.error, zipfile.BadZipFile, struct.error) as x:
            bad[name] = odd = str(x) or type(x).__name__
        done[0] += i.compress_size
        step(done[0])
        return odd

    def small(name):
        """A file as JSON; None: not there, False: not to be read"""
        if name not in infos:
            return None
        if infos[name].file_size > CHECK_LIST:
            return False
        parts = []
        try:
            return False if through(name, parts.append) else json.loads(b"".join(parts).decode("utf-8"))
        except (ValueError, RecursionError):
            return False

    ids, locked, refs, has, has_settings = [], set(), set(), [], []

    def member(k, v):
        if k == "app":
            r["app"] = str(v)[:100]
        elif k == "build":
            r["build"] = v if isinstance(v, int) else 0
        elif k == "exportedAt":
            r["at"] = str(v or "")[:100]
        elif k == "everything":
            r["everything"] = v is True
        elif k == "conversations":
            has.append(v is None)
        elif k == "settings" and isinstance(v, dict):
            has_settings.append(True)
            r["keys"] = _holds_keys(v)
            r["personas"], r["memories"] = (len(v[n]) if isinstance(v.get(n), list) else 0 for n in ("personas", "memories"))

    def item(c, text, a, b):
        if not isinstance(c, dict) or not c.get("id"):
            raise ValueError("one of the chats is none")
        r["chats"] += 1
        ids.append(c.get("id"))
        r["messages"] += len(c["messages"]) if isinstance(c.get("messages"), list) else 0
        if c.get("locked"):
            r["locked"] += 1
            locked.update(str(x) for x in (c.get("id"), c.get("workspace")) if x)
        refs.update(PIC_REF.findall(text, a, b))

    def problem(kind, **more):
        r["problems"].append({"kind": kind, **more})

    parts = _JsonParts("conversations", member, item)
    why = through("backup.json", parts.push)
    if not why:
        try:
            parts.push(b"", True)
        except (ValueError, RecursionError) as e:
            why = str(e) or type(e).__name__
    if why:
        problem("json", **({} if "backup.json" in bad else {"why": why}))
    elif r["app"] not in ("chronicle", "opencode-mobile"):
        return {**r, "why": "it is a zip with a backup.json, but not one of this app"}
    elif not (has and has[-1]):
        problem("json", why="it has no list of chats")
    elif not has_settings:
        problem("settings")

    meta = small("workspaces.json")
    if meta is False or meta is not None and not isinstance(meta, dict):
        problem("list")
        meta = None
    chats, pics, unlisted = set(), set(), 0
    for name, i in infos.items():
        m = re.match(r"workspaces/([^/]+)/(.+)$", name, re.S)
        if m:
            r["files"] += 1
            r["fileBytes"] += i.file_size
            chats.add(m[1])
            unlisted += meta is not None and not (isinstance(meta.get(m[1]), dict) and m[2] in meta[m[1]])
        elif re.fullmatch(r"pics/[0-9a-f]{16,64}\.(png|jpg|webp|gif)", name):
            pics.add(name[5:])
        elif re.fullmatch(r"art/[^/]+\.txt", name):
            r["art"] += 1
        elif name.startswith("pictures/"):
            r["history"] += 1
        elif re.fullmatch(r"extra/kv/.+\.json", name):
            r["extras"] += 1
    r["pictures"], r["filesIn"] = len(pics), len(chats)

    def said(name):
        m = re.match(r"workspaces/([^/]+)/", name)
        return name if not m or not why and m[1] not in locked else "workspaces/"  # (nothing about a locked chat)

    gone = [f"workspaces/{c}/{p}" for c, files in (meta or {}).items() if isinstance(files, dict) for p in files if f"workspaces/{c}/{p}" not in infos]
    if gone:
        problem("gone", n=len(gone), names=[said(x) for x in gone[:NAMED]])
    if unlisted:
        problem("unlisted", n=unlisted)
    if r["history"] or "history.json" in infos:  # the Image Studio's pictures come back by their list
        named = small("history.json")
        named = named.get("pictures") if isinstance(named, dict) else None
        named = {x["file"] for x in (named if isinstance(named, list) else []) if isinstance(x, dict) and isinstance(x.get("file"), str) and x["file"].startswith("pictures/")}
        n = len(named ^ {x for x in infos if x.startswith("pictures/")})
        if n:
            problem("history", n=n)
    pieces = small("pieces.json")  # a help for the next backup that no restore looks at: never more than a note
    if pieces is False or pieces is not None and not (isinstance(pieces, dict) and isinstance(pieces.get("chats"), list)):
        problem("pieces")
    elif not why and pieces:
        listed, there = pieces["chats"] + (pieces["files"] if isinstance(pieces.get("files"), list) else []), {*map(str, ids), *infos}
        n = sum(not (isinstance(x, list) and x and isinstance(x[0], str) and x[0] in there) for x in listed)
        if n or len(pieces["chats"]) != len(ids):
            problem("count", n=n)
    left = small("left-out.json")
    missing = [str(x)[:300] for x in left["pictures"]] if isinstance(left, dict) and isinstance(left.get("pictures"), list) else []
    if missing:
        count = left.get("count")
        problem("left", n=max(len(missing), count if isinstance(count, int) else 0), names=missing[:NAMED])
    shown = sorted(x for x in refs if x not in pics and "pics/" + x not in missing)
    if shown:
        problem("shown", n=len(shown), names=["pics/" + x for x in shown[:NAMED]])
    for name in infos:
        if name not in ("backup.json", "workspaces.json", "history.json", "pieces.json", "left-out.json"):
            through(name)
    bad.pop("pieces.json", None)  # (said above)
    r["badCount"] = len(bad)
    r["bad"] = [{"name": said(n), "why": w[:300] if said(n) == n else "it is damaged"} for n, w in list(bad.items())[:NAMED]]  # (zipfile's words can have the name in them)
    return r


def _list_count(cd):
    """How many files the zip's own list has (what its end can say of it, 16 bits of that); None: it is damaged."""
    p = n = 0
    while p + 46 <= len(cd) and cd[p:p + 4] == b"PK\1\2":
        p += 46 + sum(struct.unpack_from("<3H", cd, p + 28))
        n += 1
    return n & 0xffff if p == len(cd) else None


def _list_said(f, size):
    """Where the zip's end says that its list begins, how many files are in it (16 bits of that), and whether the end is all there."""
    f.seek(size - min(size, 22 + 65535 + 20))
    e = f.read()
    n = e.rfind(b"PK\5\6")
    ends = n + 22 + int.from_bytes(e[n + 20:n + 22], "little") <= len(e)
    if n >= 20 and e[n - 20:n - 16] == b"PK\6\7":
        f.seek(int.from_bytes(e[n - 12:n - 4], "little"))
        rec = f.read(56)
        if rec[:4] == b"PK\6\6":
            return int.from_bytes(rec[48:56], "little"), int.from_bytes(rec[32:34], "little"), ends
    return int.from_bytes(e[n + 16:n + 20], "little"), int.from_bytes(e[n + 10:n + 12], "little"), ends


def _checking(c, real):
    def step(read):
        c["read"] = read
        if c["stop"] or time.monotonic() - c["seen"] > CHECK_QUIET:
            raise _Stopped

    try:
        with open(real, "rb") as f:
            st = os.fstat(f.fileno())
            report = check_backup(f, st.st_size, step)
            try:
                now = os.stat(real)
            except FileNotFoundError:
                c["error"] = "it was deleted while it was read"
            else:
                if (now.st_size, now.st_mtime_ns) != (st.st_size, st.st_mtime_ns):
                    c["error"] = "it was changed while it was read"
                else:
                    c["report"] = report
    except _Stopped:
        c["error"] = "it was stopped"
    except _TooBig as e:
        c["error"] = str(e)
    except OSError as e:
        c["error"] = f"it cannot be read ({e.strerror or e})"
    except Exception as e:  # noqa: BLE001 – always an answer
        c["error"] = f"it cannot be looked into ({type(e).__name__}: {e})"
    c["event"].set()


def do_check(b):
    """{path} → {id}; then {id} again and again → {read, size}, in the end {report} or {error}; {id, stop: true}: it is not needed any more."""
    if not b.get("id"):
        real, _, parts = resolve(b.get("path"))
        if not real or not parts or not stat.S_ISREG(os.stat(real).st_mode):
            raise Refused(400, "that is not a file")
        c = {"read": 0, "size": os.path.getsize(real), "report": None, "error": "", "stop": False, "seen": time.monotonic(), "event": threading.Event()}
        with CHECKS_LOCK:
            for k in [k for k, x in CHECKS.items() if x["event"].is_set() and time.monotonic() - x["seen"] > CHECK_QUIET]:
                CHECKS.pop(k)
            if sum(not x["event"].is_set() for x in CHECKS.values()) >= MOST_CHECKS:
                raise Refused(429, "another backup is being checked: wait until it is done")
            cid = secrets.token_hex(16)
            CHECKS[cid] = c
        threading.Thread(target=_checking, args=(c, real), daemon=True).start()
        return {"id": cid, "size": c["size"]}
    c = CHECKS.get(str(b["id"]))
    if not c:
        raise Refused(410, "this check is not known any more: start it again")
    c["seen"] = time.monotonic()
    if b.get("stop"):
        c["stop"] = True
        return {"stopped": True}
    c["event"].wait(2)
    if not c["event"].is_set():
        return {"read": c["read"], "size": c["size"]}
    return {"report": c["report"]} if c["report"] else {"error": c["error"]}


JOBS = {}  # id → {proc, out, err, cwd, command, started, timeout}
JOBS_LOCK = threading.Lock()


def _oem():
    """Windows' console code page (cp850, cp437…): what cmd and most tools print in, unless told to use UTF-8."""
    try:
        import ctypes

        return "cp%d" % ctypes.windll.kernel32.GetOEMCP()
    except Exception:
        return None


def decode_out(data, cut=False):
    """A command's output as text: UTF-8 when it is, else (on Windows) the console's code page – "Größe" came out as
    "Gr��e" (decision 270)."""
    if cut:
        i = 0
        while i < 3 and i < len(data) and (data[i] & 0xC0) == 0x80:
            i += 1  # a character cut in two at the start of the tail
        data = data[i:]
    try:
        return data.decode("utf-8")
    except UnicodeDecodeError:
        pass
    cp = _oem() if IS_WIN else None
    if cp:
        try:
            return data.decode(cp)
        except (UnicodeDecodeError, LookupError):
            pass
    return data.decode("utf-8", "replace")


def _tail(path):
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            if size > MAX_OUT:
                f.seek(size - MAX_OUT)
            data = f.read()
        return decode_out(data, size > MAX_OUT), size > MAX_OUT
    except OSError:
        return "", False


def _watch(j):
    """One thread per job: keeps the timeout and notes when it ended, even when nobody asks about the job again."""
    try:
        j["proc"].wait(j["timeout"])
    except subprocess.TimeoutExpired:
        j["timed_out"] = True
        _kill_tree(j["proc"])
        j["proc"].wait()
    j["ended"] = time.time()


def _job_state(jid, j):
    code = j["proc"].poll()
    out, c1 = _tail(j["out"])
    err, c2 = _tail(j["err"])
    done = code is not None
    st = {"job": jid, "running": not done, "exit": code if done else None, "stdout": out, "stderr": err, "cut": c1 or c2, "cwd": j["cwd"], "timed_out": bool(j.get("timed_out")), "timeout": j["timeout"], "seconds": round((j.get("ended") or time.time()) - j["started"], 1)}
    return st


def _kill_tree(proc):
    try:
        if IS_WIN:
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, creationflags=0x08000000)
        else:
            os.killpg(proc.pid, 9)
    except OSError:
        pass


def _sweep_jobs():
    now = time.time()
    with JOBS_LOCK:
        for jid in [k for k, j in JOBS.items() if j.get("ended") and now - j["ended"] > 3600]:
            j = JOBS.pop(jid)
            for f in (j["out"], j["err"]):
                try:
                    os.remove(f)
                except OSError:
                    pass


def do_job(b):
    """A command that ran longer than the first wait: wait for it some more (up to 25 s a call), read it, or kill it."""
    jid = str(b.get("job") or "")
    j = JOBS.get(jid)
    if not j:
        raise Refused(404, f"no job {jid!r} (jobs are kept for an hour after they end, and not across a restart)")
    if b.get("kill"):
        running = j["proc"].poll() is None
        if running or not IS_WIN:  # Windows gives an ended job's pid to another program soon
            _kill_tree(j["proc"])
        if running:
            j["killed"] = True
            try:
                j["proc"].wait(5)
            except subprocess.TimeoutExpired:
                pass  # it would not die: the answer says it is still running
    wait = max(0, min(25, float(b.get("wait") or 0)))
    end = time.time() + wait
    while j["proc"].poll() is None and time.time() < end:
        time.sleep(0.2)
    st = _job_state(jid, j)
    st["killed"] = bool(j.get("killed"))
    return st


def do_jobs(b):
    """The jobs kept now, newest first – a job id lost with the chat can be found again."""
    _sweep_jobs()
    out = []
    with JOBS_LOCK:
        items = sorted(JOBS.items(), key=lambda kv: -kv[1]["started"])
    for jid, j in items:
        st = _job_state(jid, j)
        out.append({"job": jid, "command": j["command"][:200], "cwd": j["cwd"], "running": st["running"], "exit": st["exit"], "timed_out": st["timed_out"], "killed": bool(j.get("killed")), "seconds": st["seconds"], "timeout": j["timeout"]})
    return {"jobs": out}


def do_exec(b):
    if not full:
        raise Refused(403, "running commands needs full control (start pc-files.py with --full)")
    command = str(b.get("command") or "").strip()
    if not command:
        raise Refused(400, "give a command")
    cwd = os.path.realpath(os.path.expanduser(str(b.get("cwd") or "~")))
    if not os.path.isdir(cwd):
        raise Refused(404, f"no such folder: {b.get('cwd')}")
    # timeout: how long it may run in all (a job keeps going after the call returns); wait: how long this call waits
    timeout = max(1, min(6 * 3600, int(b.get("timeout") or 600)))
    wait = max(0, min(25, float(b.get("wait") if b.get("wait") is not None else 20)))
    _sweep_jobs()
    # the phone names the job, so a request sent again after its answer was lost runs nothing twice (decision 269)
    jid = str(b.get("job") or "")
    if not re.fullmatch(r"j[0-9a-f]{6,24}", jid):
        jid = "j" + secrets.token_hex(3)
    jobdir = os.path.join(config_dir(), "jobs")
    os.makedirs(jobdir, mode=0o700, exist_ok=True)
    outp, errp = os.path.join(jobdir, jid + ".out"), os.path.join(jobdir, jid + ".err")
    with JOBS_LOCK:  # looked up and started under one lock: the same request twice at once started it twice
        again = JOBS.get(jid)
        if not again and jid == b.get("job") and os.path.exists(outp):
            # sent again after this program was restarted: the command is known from before, and it may still be running
            raise Refused(409, f"job {jid} was started before pc-files was started again on the computer, so it is not run a second time. It may still be running, or be done; what it wrote is in {outp} and {errp}")
        if not again:
            with open(outp, "wb") as fo, open(errp, "wb") as fe:
                proc = subprocess.Popen(command, shell=True, cwd=cwd, stdout=fo, stderr=fe, stdin=subprocess.DEVNULL, creationflags=0x08000000 if IS_WIN else 0, start_new_session=not IS_WIN)  # CREATE_NO_WINDOW
            j = JOBS[jid] = {"proc": proc, "out": outp, "err": errp, "cwd": cwd, "command": command, "started": time.time(), "timeout": timeout}
    if again:
        if again["command"] != command:
            raise Refused(409, f"job id {jid} is already used by another command")
        print(f"asked again, not run again, in {cwd}: {command}", flush=True)  # decision 695: it looked like a second run
        end = time.time() + wait
        while again["proc"].poll() is None and time.time() < end:
            time.sleep(0.1)
        st = _job_state(jid, again)
        st["again"] = True
        return st
    threading.Thread(target=_watch, args=(j,), daemon=True).start()
    print(f"run in {cwd}: {command}", flush=True)
    end = time.time() + wait
    while proc.poll() is None and time.time() < end:
        time.sleep(0.1)
    return _job_state(jid, j)


def _sweep_old_output():
    """Output files of jobs from before a restart: nothing knows them any more (a job runs 6 hours at most)."""
    jobdir = os.path.join(config_dir(), "jobs")
    try:
        for n in os.listdir(jobdir):
            p = os.path.join(jobdir, n)
            if re.fullmatch(r"j[0-9a-f]{6,24}\.(out|err)", n) and time.time() - os.path.getmtime(p) > 86400:
                os.remove(p)
    except OSError:
        pass


def _targets_processes(command):
    """Processes a kill command would hit: [{pid, name, title}] (best effort; [] when it names none)."""
    import re, csv, io

    c = command.strip()
    names = re.findall(r"(?i)\btaskkill\b.*?/im\s+\"?([^\s\"]+)", c) + re.findall(r"(?i)\bstop-process\b.*?-name\s+\"?([^\s\",]+)", c) + re.findall(r"(?i)\b(?:pkill|killall)\b(?:\s+-\S+)*\s+\"?([^\s\"]+)", c)
    pids = re.findall(r"(?i)/pid\s+(\d+)", c) + re.findall(r"(?i)stop-process\b.*?-id\s+(\d+)", c) + re.findall(r"(?i)\bkill\b(?:\s+-\S+)*\s+(\d+)", c)
    if not names and not pids:
        return []
    procs = []
    try:
        if IS_WIN:
            out = subprocess.run(["tasklist", "/v", "/fo", "csv"], capture_output=True, text=True, errors="replace", timeout=30, creationflags=0x08000000).stdout
            for row in list(csv.reader(io.StringIO(out)))[1:]:
                if len(row) >= 9:
                    procs.append({"name": row[0], "pid": int(row[1]), "title": row[8] if row[8] != "N/A" else ""})
        else:
            out = subprocess.run(["ps", "-eo", "pid=,comm=,args="], capture_output=True, text=True, errors="replace", timeout=30).stdout
            for line in out.splitlines():
                parts = line.strip().split(None, 2)
                if len(parts) >= 2:
                    procs.append({"pid": int(parts[0]), "name": parts[1], "title": (parts[2] if len(parts) > 2 else "")[:120]})
    except (OSError, subprocess.SubprocessError):
        return []
    base = lambda n: n.lower()[:-4] if n.lower().endswith(".exe") else n.lower()
    want = [base(n) for n in names]
    return [p for p in procs if str(p["pid"]) in pids or base(p["name"]) in want][:50]


_DELETERS = {"rm", "del", "erase", "rd", "rmdir", "remove-item", "ri", "unlink"}
# what runs the rest of the line as a command, and which of its own options take a value
_WRAPPERS = {"sudo": {"-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U"}, "doas": {"-u", "-C"}, "env": {"-u", "-C", "-S"}, "time": set(), "nohup": set(), "nice": {"-n"}, "command": set(), "exec": set(), "timeout": {"-s", "-k"}, "builtin": set()}


def _delete_commands(command, depth=0):
    """The argument lists of every delete in a line: at its start, after && ; | &, behind sudo / env / time…, and inside
    sh -c "…", cmd /c … and powershell -Command "…". Only a delete at the very start was seen: sudo rm and ls && rm were
    previewed as hitting nothing (decision 274)."""
    import shlex

    try:
        lx = shlex.shlex(command.replace("\n", " ; "), posix=not IS_WIN, punctuation_chars=True)
        lx.whitespace_split = True
        toks = list(lx)
    except ValueError:
        toks = command.split()
    segs, cur, skip_next = [], [], False
    for t in toks:
        if skip_next:
            skip_next = False
            continue
        if t and all(ch in ";&|()" for ch in t):
            segs.append(cur)
            cur = []
        elif t and all(ch in "<>&" for ch in t):
            skip_next = True  # a redirection and its target (and the 2 of 2>)
            if cur and cur[-1].isdigit():
                cur.pop()
        else:
            cur.append(t.strip('"') if IS_WIN else t)
    segs.append(cur)
    out = []
    for seg in segs:
        while seg and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", seg[0]):
            seg = seg[1:]
        while seg and os.path.basename(seg[0]).lower() in _WRAPPERS:
            takes = _WRAPPERS[os.path.basename(seg[0]).lower()]
            seg = seg[1:]
            while seg and seg[0].startswith("-"):
                o, seg = seg[0], seg[1:]
                if o in takes and seg:
                    seg = seg[1:]
            while seg and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", seg[0]):
                seg = seg[1:]
            if seg and re.fullmatch(r"\d+[smhd]?", seg[0]):
                seg = seg[1:]  # timeout's duration
        if not seg:
            continue
        name = re.sub(r"(?i)\.exe$", "", os.path.basename(seg[0].replace("\\", "/"))).lower()
        rest = seg[1:]
        if depth < 3 and name in ("sh", "bash", "dash", "zsh", "ksh", "ash"):
            k = next((i for i, a in enumerate(rest) if re.fullmatch(r"-[a-z]*c[a-z]*", a)), None)
            if k is not None and k + 1 < len(rest):
                out += _delete_commands(rest[k + 1], depth + 1)
        elif depth < 3 and name == "cmd":
            k = next((i for i, a in enumerate(rest) if a.lower() in ("/c", "/k")), None)
            if k is not None:
                out += _delete_commands(" ".join(rest[k + 1 :]).strip('"'), depth + 1)
        elif depth < 3 and name in ("powershell", "pwsh"):
            k = next((i for i, a in enumerate(rest) if len(a) > 1 and "-command".startswith(a.lower())), None)
            if k is not None:
                out += _delete_commands(" ".join(rest[k + 1 :]).strip('"'), depth + 1)
        elif name in _DELETERS:
            out.append(rest)
    return out


def _targets_files(command, cwd):
    """Files and folders a delete command would hit: [{path, dir, size, items}] (best effort)."""
    import glob

    words = [w for args in _delete_commands(command) for w in args]
    found = []
    for w in words:
        w = w.strip('"')
        if not w or w.startswith("-") or (IS_WIN and w.startswith("/") and len(w) <= 3):
            continue
        p = w if os.path.isabs(os.path.expanduser(w)) else os.path.join(cwd, w)
        p = os.path.expanduser(p)
        for hit in [p] if os.path.lexists(p) else sorted(glob.glob(p))[:200]:  # a file really called a[1].txt
            d = os.path.isdir(hit) and not os.path.islink(hit)
            items = sum(len(fs) + len(ds) for _, ds, fs in os.walk(hit)) if d else 0
            found.append({"path": hit, "dir": d, "size": 0 if d else os.lstat(hit).st_size, "items": items})
    return found[:50]


def do_preview(b):
    """What a command is about to touch, before it runs: matching processes for a kill, matching files for a delete."""
    if not full:
        raise Refused(403, "needs full control")
    command = str(b.get("command") or "")
    cwd = os.path.realpath(os.path.expanduser(str(b.get("cwd") or "~")))
    return {"processes": _targets_processes(command), "files": _targets_files(command, cwd)}


# ---------- seeing and using the screen (version 7: the phone's pc_screen, like computer use) ----------
# Every way is tried in turn: a fake for tests (PC_FILES_SCREEN_FAKE: a folder with screen.png; actions are appended to
# inputs.jsonl), the pc-screen helper (a SYSTEM task that follows the input desktop, so it also sees the UAC prompt and
# the lock screen), then PowerShell on Windows (nothing to install), pyautogui / Pillow when installed, then the system's
# own tools (macOS screencapture, Linux grim / gnome-screenshot / scrot / import and xdotool / ydotool).
SCREEN_FAKE = os.environ.get("PC_FILES_SCREEN_FAKE") or ""
SCREEN_URL = os.environ.get("PC_SCREEN_URL") or "http://127.0.0.1:8769"
SCREEN_TOKEN = os.environ.get("PC_SCREEN_TOKEN_FILE") or r"C:\ProgramData\pc-screen\token"


def _helper_token():
    try:
        with open(SCREEN_TOKEN) as f:
            return f.read().strip() or None
    except OSError:
        return None


def _helper(path, body):
    import urllib.request, urllib.error
    req = urllib.request.Request(SCREEN_URL + path, data=json.dumps(body or {}).encode(), method="POST", headers={"X-Token": _helper_token() or "", "Content-Type": "application/json"})
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=25) as r:  # never through a proxy
            return r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        raise Refused(502, "pc-screen: " + e.read().decode("utf-8", "replace")[:300])
    except (urllib.error.URLError, OSError) as e:
        raise Refused(503, f"pc-screen is installed but not answering: {e}")


def _png_size(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if data[:2] == b"\xff\xd8":  # JPEG: the first frame header
        i = 2
        while i + 9 < len(data):
            if data[i] != 0xFF:
                i += 1
                continue
            m = data[i + 1]
            if m in (0xC0, 0xC1, 0xC2):
                return int.from_bytes(data[i + 7 : i + 9], "big"), int.from_bytes(data[i + 5 : i + 7], "big")
            i += 2 + int.from_bytes(data[i + 2 : i + 4], "big")
    return 0, 0


def _shrink(data, max_width):
    """A screenshot made smaller (and a JPEG) with Pillow when it is there; as it is otherwise."""
    try:
        from PIL import Image
        import io
    except ImportError:
        return data, ("image/png" if data[:4] == b"\x89PNG" else "image/jpeg")
    im = Image.open(io.BytesIO(data)).convert("RGB")
    if max_width and im.width > max_width:
        im = im.resize((max_width, max(1, round(im.height * max_width / im.width))), Image.BILINEAR, reducing_gap=2.0)
    out = io.BytesIO()
    im.save(out, "JPEG", quality=80)
    return out.getvalue(), "image/jpeg"


# One PowerShell kept running for the screen (version 8): starting one and compiling the types below took a second or
# more for every click and every picture. It connects back over 127.0.0.1 with a one-time word, runs one script at a
# time and ends when this program does.
_PS_HOST = r"""
$ErrorActionPreference = 'Stop'
$pcfC = New-Object Net.Sockets.TcpClient; $pcfC.NoDelay = $true; $pcfC.Connect('127.0.0.1', [int]$env:PCF_PORT)
$pcfS = $pcfC.GetStream(); $pcfR = New-Object IO.StreamReader($pcfS); $pcfW = New-Object IO.StreamWriter($pcfS); $pcfW.AutoFlush = $true
$pcfW.WriteLine($env:PCF_WORD); $env:PCF_WORD = ''
while ($null -ne ($pcfL = $pcfR.ReadLine())) {
  try {
    $pcfO = (& ([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($pcfL)))) | ForEach-Object { [string]$_ }) -join "`n"
    $pcfK = 'O'
  } catch { $pcfO = [string]$_; $pcfK = 'E' }
  $pcfW.WriteLine($pcfK + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$pcfO)))
}
"""
_ps_lock = threading.Lock()
_ps_kept = {"proc": None, "sock": None, "file": None, "not_before": 0}


def _ps_drop():
    for k in ("file", "sock"):
        try:
            _ps_kept[k] and _ps_kept[k].close()
        except OSError:
            pass
        _ps_kept[k] = None
    p, _ps_kept["proc"] = _ps_kept["proc"], None
    if p and p.poll() is None:
        p.kill()


def _ps_open(exe="powershell"):
    """The kept PowerShell, started when it is not there. → True, or False when it cannot be had now."""
    p = _ps_kept["proc"]
    if p and p.poll() is None and _ps_kept["sock"]:
        return True
    _ps_drop()
    if time.time() < _ps_kept["not_before"]:
        return False
    word = secrets.token_hex(16)
    srv = socket.socket()
    try:
        srv.bind(("127.0.0.1", 0))
        srv.listen(4)
        enc = base64.b64encode(_PS_HOST.encode("utf-16-le")).decode("ascii")
        _ps_kept["proc"] = subprocess.Popen([exe, "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env={**os.environ, "PCF_PORT": str(srv.getsockname()[1]), "PCF_WORD": word}, creationflags=0x08000000 if IS_WIN else 0)
        end = time.time() + 15
        while time.time() < end:
            srv.settimeout(max(0.1, end - time.time()))
            s, _ = srv.accept()
            s.settimeout(3)
            f = s.makefile("rb")
            try:
                if secrets.compare_digest(f.readline(100).strip(), word.encode()):
                    s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                    _ps_kept["sock"], _ps_kept["file"] = s, f
                    return True
            except OSError:
                pass
            f.close()
            s.close()
    except OSError:
        pass
    finally:
        srv.close()
    _ps_drop()
    _ps_kept["not_before"] = time.time() + 60  # each call starts its own meanwhile, as before
    return False


def _ps(script, timeout=30):
    """Runs a script in the kept PowerShell, or in one of its own when that cannot be started. → what it wrote"""
    with _ps_lock:
        if not _ps_open():
            return _ps_once(script, timeout)
        try:
            _ps_kept["sock"].settimeout(timeout)
            _ps_kept["sock"].sendall(base64.b64encode(script.encode("utf-8")) + b"\n")
            line = _ps_kept["file"].readline()
        except OSError:
            line = b""
        if not line.endswith(b"\n"):  # never sent twice: the click may have happened
            _ps_drop()
            raise Refused(500, "PowerShell stopped answering; it is started again for the next action")
        out = base64.b64decode(line[1:]).decode("utf-8", "replace")
        if line[:1] == b"E":
            raise Refused(500, "PowerShell: " + out.strip()[:400])
        return out


def _ps_once(script, timeout=30):
    # -EncodedCommand (UTF-16LE base64): the whole script at once – "-Command -" reads stdin line by line, which breaks
    # the multi-line blocks and here-strings below
    enc = base64.b64encode(script.encode("utf-16-le")).decode("ascii")
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], capture_output=True, text=True, errors="replace", timeout=timeout, creationflags=0x08000000)
    if r.returncode != 0:
        raise Refused(500, "PowerShell: " + (r.stderr or r.stdout).strip()[:400])
    return r.stdout


_WIN_TYPES = r"""
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
if (-not ('PcU' -as [type])) { Add-Type @'
using System; using System.Runtime.InteropServices;
public class PcU {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
}
'@ }
[void][PcU]::SetProcessDPIAware()
"""


def _win_shot(max_width, every):
    script = _WIN_TYPES + r"""
$b = if (%s) { [System.Windows.Forms.SystemInformation]::VirtualScreen } else { [System.Windows.Forms.Screen]::PrimaryScreen.Bounds }
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size); $g.Dispose()
$w = $b.Width; $h = $b.Height
if (%d -gt 0 -and $w -gt %d) { $w = %d; $h = [int][Math]::Round($b.Height * %d / $b.Width) }
$out = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($out); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($bmp, 0, 0, $w, $h); $g.Dispose()
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$p = New-Object System.Drawing.Imaging.EncoderParameters 1
$p.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]80)
$ms = New-Object System.IO.MemoryStream; $out.Save($ms, $enc, $p)
"$($b.Left) $($b.Top) $($b.Width) $($b.Height)"
[Convert]::ToBase64String($ms.ToArray())
$bmp.Dispose(); $out.Dispose(); $ms.Dispose()
""" % ("$true" if every else "$false", max_width, max_width, max_width, max_width)
    lines = _ps(script).strip().splitlines()
    left, top, sw, sh = (int(x) for x in lines[0].split())
    return base64.b64decode(lines[-1]), "image/jpeg", sw, sh, (left, top)


# The window in front as text: what Windows' UI Automation (screen readers use it) knows of it, else its own OCR.
_WIN_UI = r"""
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope]
$valP = [System.Windows.Automation.ValuePattern]::ValueProperty; $togP = [System.Windows.Automation.TogglePattern]::ToggleStateProperty
$selP = [System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty; $expP = [System.Windows.Automation.ExpandCollapsePattern]::ExpandCollapseStateProperty
$req = New-Object System.Windows.Automation.CacheRequest
foreach ($p in $AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::IsEnabledProperty, $AE::HasKeyboardFocusProperty, $AE::IsPasswordProperty, $valP, $togP, $selP, $expP) { $req.Add($p) }
$req.AutomationElementMode = [System.Windows.Automation.AutomationElementMode]::None
$seen = New-Object System.Windows.Automation.PropertyCondition ($AE::IsOffscreenProperty, $false)
$vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
$items = New-Object System.Collections.ArrayList; $st = @{ cut = 0; last = '' }
$plain = 'Pane', 'Group', 'Custom', 'Window', 'TitleBar', 'ScrollBar', 'Thumb', 'Separator', 'ToolBar', 'MenuBar', 'StatusBar', 'Header', 'List', 'Tree', 'Table', 'DataGrid', 'Tab', 'Menu', 'ToolTip'
function Short($t, $n) { $t = ([string]$t -replace '\s+', ' ').Trim(); if ($t.Length -gt $n) { $t.Substring(0, $n) + '...' } else { $t } }
function Take($from, $kind) {
  $on = $req.Activate()
  try { $all = $from.FindAll($TS::Descendants, $seen) } finally { $on.Dispose() }
  foreach ($e in $all) {
    $t = ([string]$e.GetCachedPropertyValue($AE::ControlTypeProperty).ProgrammaticName) -replace '^ControlType\.', ''
    if ($plain -contains $t) { continue }
    $r = $e.GetCachedPropertyValue($AE::BoundingRectangleProperty)
    if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue }
    $x = [int]($r.X + $r.Width / 2); $y = [int]($r.Y + $r.Height / 2)
    if ($x -lt $vs.Left -or $y -lt $vs.Top -or $x -ge $vs.Right -or $y -ge $vs.Bottom) { continue }
    $n = Short $e.GetCachedPropertyValue($AE::NameProperty) 160
    $v = $e.GetCachedPropertyValue($valP, $true); $v = if ($v -is [string] -and -not $e.GetCachedPropertyValue($AE::IsPasswordProperty)) { Short $v 200 } else { '' }
    if (-not $n -and -not $v -and $t -notin 'Edit', 'ComboBox', 'CheckBox') { continue }
    if ($t -in 'Text', 'Image' -and (-not $n -or $n -eq $st.last)) { continue }
    $st.last = $n
    if ($items.Count -ge 300) { $st.cut++; continue }
    $s = @()
    if (-not $e.GetCachedPropertyValue($AE::IsEnabledProperty)) { $s += 'disabled' }
    if ($e.GetCachedPropertyValue($AE::HasKeyboardFocusProperty)) { $s += 'has the focus' }
    if ([string]$e.GetCachedPropertyValue($togP, $true) -eq 'On') { $s += 'on' }
    $sel = $e.GetCachedPropertyValue($selP, $true); if ($sel -is [bool] -and $sel) { $s += 'selected' }
    if ([string]$e.GetCachedPropertyValue($expP, $true) -eq 'Expanded') { $s += 'open' }
    [void]$items.Add(@{ t = $(if ($kind) { $kind } else { $t }); n = $n; x = $x; y = $y; w = [int]$r.Width; h = [int]$r.Height; v = $(if ($v -ne $n) { $v } else { '' }); s = ($s -join ', ') })
  }
}
$root = $AE::RootElement; $front = [PcU]::GetForegroundWindow(); $title = ''; $area = $vs; $others = @(); $why = ''
try {
  $isMenu = New-Object System.Windows.Automation.PropertyCondition ($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Menu)
  foreach ($m in $root.FindAll($TS::Children, $isMenu)) { Take $m '' }
  if ($front -ne [IntPtr]::Zero) {
    $w = $AE::FromHandle($front); $title = Short $w.Current.Name 200; $b = $w.Current.BoundingRectangle
    if (-not $b.IsEmpty) { $area = [System.Drawing.Rectangle]::Intersect($vs, (New-Object System.Drawing.Rectangle ([int]$b.X), ([int]$b.Y), ([int]$b.Width), ([int]$b.Height))) }
    Take $w ''
  }
} catch { $why = [string]$_ }
$named = $items.Count
try {
  $isBar = New-Object System.Windows.Automation.PropertyCondition ($AE::ClassNameProperty, 'Shell_TrayWnd')
  $bar = $root.FindFirst($TS::Children, $isBar); if ($bar) { Take $bar 'Taskbar' }
} catch { }
$read = $false
if ((ASK_OCR -or $named -lt 8) -and $area.Width -gt 20 -and $area.Height -gt 20) {
  try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
    $asTask = @([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
    function Wait-For($op, $type) { $k = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if (-not $k.Wait(10000)) { throw 'text recognition took too long' }; $k.Result }
    $bmp = New-Object System.Drawing.Bitmap $area.Width, $area.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($area.Left, $area.Top, 0, 0, $bmp.Size); $g.Dispose()
    $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Bmp); $bmp.Dispose(); $ms.Position = 0
    $dec = Wait-For ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync([System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($ms))) ([Windows.Graphics.Imaging.BitmapDecoder])
    $soft = Wait-For ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $ocr = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
    if (-not $ocr) { throw 'Windows has no text recognition for your languages' }
    foreach ($l in (Wait-For ($ocr.RecognizeAsync($soft)) ([Windows.Media.Ocr.OcrResult])).Lines) {
      $x1 = 1e9; $y1 = 1e9; $x2 = 0; $y2 = 0
      foreach ($q in $l.Words) { $r = $q.BoundingRect; $x1 = [Math]::Min($x1, $r.X); $y1 = [Math]::Min($y1, $r.Y); $x2 = [Math]::Max($x2, $r.X + $r.Width); $y2 = [Math]::Max($y2, $r.Y + $r.Height) }
      if ($items.Count -ge 400) { $st.cut++; continue }
      [void]$items.Add(@{ t = 'Read'; n = (Short $l.Text 200); x = [int]($area.Left + ($x1 + $x2) / 2); y = [int]($area.Top + ($y1 + $y2) / 2); w = [int]($x2 - $x1); h = [int]($y2 - $y1); v = ''; s = '' })
    }
    $soft.Dispose(); $ms.Dispose(); $read = $true
  } catch { $why = ($why + ' ' + [string]$_).Trim() }
}
ConvertTo-Json -Compress -Depth 4 @{ window = $title; items = @($items); cut = $st.cut; ocr = $read; why = $why }
"""


def do_ui(b):
    """The window in front as text, each thing in it with where it is."""
    if not full:
        raise Refused(403, "seeing the screen needs full control (start pc-files.py with --full)")
    if SCREEN_FAKE:
        with open(os.path.join(SCREEN_FAKE, "ui.json"), encoding="utf-8") as f:
            return json.load(f)
    if not IS_WIN:
        raise Refused(501, "reading the screen as text works on Windows only")
    out = _ps(_WIN_TYPES + _WIN_UI.replace("ASK_OCR", "$true" if b.get("ocr") else "$false"))
    try:
        return json.loads(out)
    except ValueError:
        raise Refused(500, "the window could not be read: " + out.strip()[:300])


def ui_ways():
    """What /health says about reading the screen as text: "" when it cannot."""
    return "" if not full else "fake" if SCREEN_FAKE else "Windows" if IS_WIN else ""


_ORIGIN = [0, 0]  # the top-left of the last screenshot on the virtual screen (all monitors): input is relative to it


_shot_size = {}  # all monitors or not → the real size of the last full picture from pc-screen (version 9)


def _helper_shot(max_width, every):
    """A picture from pc-screen → (data, headers, real width, real height). Once the real size is known pc-screen is
    asked for the small picture itself: a full-size PNG made only to be shrunk here took twice as long (version 9)."""
    known = _shot_size.get(every)
    if known and max_width and known[0] > max_width:
        sw, sh = known
        k = max_width / sw
        data, h = _helper("/shot", {"scale": k, "all": every})
        w, ht = _png_size(data)
        if abs(w - sw * k) <= 1 and abs(ht - sh * k) <= 1:  # otherwise the screen changed: take it in full again
            return data, h, sw, sh
    data, h = _helper("/shot", {"scale": 1, "all": every})
    sw, sh = _shot_size[every] = _png_size(data)
    return data, h, sw, sh


def do_screen(b):
    """A picture of the screen: {image (base64), mime, width, height, screen_width, screen_height, how}."""
    if not full:
        raise Refused(403, "seeing the screen needs full control (start pc-files.py with --full)")
    mw = b.get("max_width")  # 0 = full size
    max_width = max(0, min(4096, int(1280 if mw is None or mw == "" else mw)))
    every = bool(b.get("all"))
    origin = (0, 0)
    if SCREEN_FAKE:
        with open(os.path.join(SCREEN_FAKE, "screen.png"), "rb") as f:
            data = f.read()
        mime, how = "image/png", "fake"
        sw, sh = _png_size(data)
        try:  # the real screen's size, when the picture stands for a smaller copy of it
            with open(os.path.join(SCREEN_FAKE, "screen.json")) as f:
                j = json.load(f)
            sw, sh = int(j["screen_width"]), int(j["screen_height"])
        except (OSError, ValueError, KeyError):
            pass
    elif _helper_token():
        data, h, sw, sh = _helper_shot(max_width, every)
        if max_width and sw > max_width:
            data, _ = _shrink(data, max_width)  # already small: this only makes it a JPEG
            if _png_size(data)[0] > max_width + 1:  # the first picture, and no Pillow: pc-screen makes it small (version 10)
                data, h = _helper("/shot", {"scale": max_width / sw, "all": every})
        mime = "image/jpeg" if data[:2] == b"\xff\xd8" else "image/png"
        how = "pc-screen" + (f" ({h.get('X-Desktop')} desktop)" if h.get("X-Desktop") else "")
    elif IS_WIN:
        data, mime, sw, sh, origin = _win_shot(max_width, every)
        how = "PowerShell"
    else:
        data, how = None, ""
        try:
            from PIL import ImageGrab
            import io
            im = ImageGrab.grab(all_screens=every)
            buf = io.BytesIO()
            im.save(buf, "PNG")
            data, how = buf.getvalue(), "Pillow"
        except Exception:
            pass
        if data is None:
            tmp = os.path.join(config_dir(), "screen.png")
            os.makedirs(config_dir(), exist_ok=True)
            tools = [["screencapture", "-x", "-t", "png", tmp]] if sys.platform == "darwin" else [["grim", tmp], ["gnome-screenshot", "-f", tmp], ["scrot", "-o", tmp], ["import", "-window", "root", tmp]]
            for t in tools:
                if not shutil.which(t[0]):
                    continue
                try:
                    if subprocess.run(t, capture_output=True, timeout=20).returncode == 0 and os.path.exists(tmp):
                        with open(tmp, "rb") as f:
                            data, how = f.read(), t[0]
                        os.remove(tmp)
                        break
                except (OSError, subprocess.SubprocessError):
                    continue
        if data is None:
            raise Refused(501, "no way to take a screenshot here: install Pillow (pip install pillow)" + (" or grim / scrot" if sys.platform.startswith("linux") else ""))
        sw, sh = _png_size(data)
        data, mime = _shrink(data, max_width)
    _ORIGIN[0], _ORIGIN[1] = origin
    w, h = _png_size(data)
    return {"image": base64.b64encode(data).decode("ascii"), "mime": mime, "width": w or sw, "height": h or sh, "screen_width": sw, "screen_height": sh, "how": how}


# key names → Windows virtual-key codes (extended keys marked: arrows, Home/End, Insert/Delete, Page Up/Down, Win)
_VK = {"ctrl": 0x11, "control": 0x11, "shift": 0x10, "alt": 0x12, "win": 0x5B, "super": 0x5B, "cmd": 0x5B, "meta": 0x5B, "enter": 0x0D, "return": 0x0D, "esc": 0x1B, "escape": 0x1B, "tab": 0x09, "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "insert": 0x2D, "home": 0x24, "end": 0x23, "pageup": 0x21, "pagedown": 0x22, "up": 0x26, "down": 0x28, "left": 0x25, "right": 0x27, "space": 0x20, "capslock": 0x14, "printscreen": 0x2C, "menu": 0x5D}
_VK.update({f"f{i}": 0x6F + i for i in range(1, 13)})
_EXT = {0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B, 0x5D}


def _keys(spec):
    """'ctrl+shift+t' → ['ctrl', 'shift', 't'] (lower case; a + at the end is the key itself: '+', 'ctrl++')."""
    s = str(spec or "").strip().lower()
    if not s:
        raise Refused(400, "keys is required, e.g. enter, ctrl+c, alt+tab")
    s = s.replace(" ", "")
    plus = s == "+" or s.endswith("++")
    return [p for p in s.split("+") if p] + (["+"] if plus else [])


def _vk(k):
    if k in _VK:
        return _VK[k]
    if k in ("+", "=", "-"):  # the + = key and the - key (zoom in and out with ctrl)
        return 0xBD if k == "-" else 0xBB
    if len(k) == 1 and (k.isalnum()):
        return ord(k.upper())
    raise Refused(400, f"unknown key {k!r} (use names like enter, tab, esc, ctrl, alt, shift, win, f5, up, a, 1)")


def _sendkeys_text(t):
    special = set("+^%~(){}[]")
    return "".join("{" + c + "}" if c in special else "{ENTER}" if c == "\n" else "{TAB}" if c == "\t" else c for c in t if c != "\r")


def _win_input(b, t, x, y):
    btn = str(b.get("button") or "left")
    down, up = {"left": (2, 4), "right": (8, 0x10), "middle": (0x20, 0x40)}.get(btn, (2, 4))
    ox, oy = (0, 0) if b.get("abs") else _ORIGIN  # abs: from /ui, already on the whole desktop
    lines = []
    if t in ("click", "move", "drag", "scroll") and x is not None:
        lines.append(f"[void][PcU]::SetCursorPos({x + ox}, {y + oy}); Start-Sleep -Milliseconds 40")
    if t == "click":
        for _ in range(2 if b.get("double") else 1):
            lines.append(f"[PcU]::mouse_event({down},0,0,0,[UIntPtr]::Zero); [PcU]::mouse_event({up},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 60")
    elif t == "drag":
        x2, y2 = int(b.get("x2")), int(b.get("y2"))
        lines.append(f"[PcU]::mouse_event({down},0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80")
        for k in range(1, 11):  # in steps: a page sees the mouse move, not a jump
            lines.append(f"[void][PcU]::SetCursorPos({round(x + (x2 - x) * k / 10) + ox}, {round(y + (y2 - y) * k / 10) + oy}); Start-Sleep -Milliseconds 25")
        lines.append(f"[PcU]::mouse_event({up},0,0,0,[UIntPtr]::Zero)")
    elif t == "scroll":
        lines.append(f"[PcU]::mouse_event(0x800,0,0,{-120 * int(b.get('dy') or 0)},[UIntPtr]::Zero)")
    elif t == "type":
        text = str(b.get("text") or "")
        # as data, never as PowerShell source: it takes the curly quotes ’ ‘ ‚ ‛ for ' too, so "It’s" ended the string
        data = base64.b64encode(_sendkeys_text(text).encode("utf-8")).decode("ascii")
        lines.append(f"[System.Windows.Forms.SendKeys]::SendWait([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('{data}')))")
    elif t == "key":
        vks = [_vk(k) for k in _keys(b.get("keys"))]
        for v in vks:
            lines.append(f"[PcU]::keybd_event({v},0,{1 if v in _EXT else 0},[UIntPtr]::Zero)")
        for v in reversed(vks):
            lines.append(f"[PcU]::keybd_event({v},0,{(1 if v in _EXT else 0) | 2},[UIntPtr]::Zero)")
    _ps(_WIN_TYPES + "\n".join(lines))
    return "PowerShell"


def _tool_input(b, t, x, y):
    """pyautogui when installed; else xdotool / ydotool (Linux) or cliclick (macOS)."""
    try:
        import pyautogui
    except Exception:  # not installed, or no display it can use (it raises its own errors then)
        pyautogui = None
    if pyautogui:
        pyautogui.FAILSAFE = False
        btn = str(b.get("button") or "left")
        if t == "click":
            pyautogui.click(x, y, clicks=2 if b.get("double") else 1, button=btn)
        elif t == "move":
            pyautogui.moveTo(x, y)
        elif t == "drag":
            pyautogui.moveTo(x, y)
            pyautogui.dragTo(int(b.get("x2")), int(b.get("y2")), duration=0.3, button=btn)
        elif t == "scroll":
            if x is not None:
                pyautogui.moveTo(x, y)
            pyautogui.scroll(-int(b.get("dy") or 0))
        elif t == "type":
            pyautogui.write(str(b.get("text") or ""), interval=0.01)
        elif t == "key":
            pyautogui.hotkey(*[{"win": "win", "super": "win", "cmd": "command", "meta": "command", "control": "ctrl", "escape": "esc", "return": "enter", "del": "delete"}.get(k, k) for k in _keys(b.get("keys"))])
        return "pyautogui"
    btn = {"left": "1", "middle": "2", "right": "3"}.get(str(b.get("button") or "left"), "1")
    if shutil.which("xdotool"):
        c = ["xdotool"]
        if t in ("click", "move", "drag", "scroll") and x is not None:
            c += ["mousemove", str(x), str(y)]
        if t == "click":
            c += ["click", "--repeat", "2" if b.get("double") else "1", btn]
        elif t == "drag":
            c += ["mousedown", btn, "mousemove", str(int(b.get("x2"))), str(int(b.get("y2"))), "mouseup", btn]
        elif t == "scroll":
            dy = int(b.get("dy") or 0)
            c += ["click", "--repeat", str(abs(dy) or 1), "5" if dy > 0 else "4"]
        elif t == "type":
            c += ["type", "--", str(b.get("text") or "")]
        elif t == "key":
            c += ["key", "+".join({"ctrl": "ctrl", "control": "ctrl", "win": "super", "cmd": "super", "meta": "super", "esc": "Escape", "escape": "Escape", "enter": "Return", "return": "Return", "backspace": "BackSpace", "del": "Delete", "delete": "Delete", "pageup": "Prior", "pagedown": "Next", "space": "space", "tab": "Tab", "up": "Up", "down": "Down", "left": "Left", "right": "Right", "home": "Home", "end": "End", "+": "plus", "-": "minus", "=": "equal"}.get(k, k) for k in _keys(b.get("keys")))]
        r = subprocess.run(c, capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            raise Refused(500, "xdotool: " + (r.stderr or "failed").strip()[:300])
        return "xdotool"
    if sys.platform == "darwin" and shutil.which("cliclick"):
        c = ["cliclick"]
        if t == "click":
            c.append(("dc:" if b.get("double") else "rc:" if btn == "3" else "c:") + f"{x},{y}")
        elif t == "move":
            c.append(f"m:{x},{y}")
        elif t == "drag":
            c += [f"dd:{x},{y}", f"du:{int(b.get('x2'))},{int(b.get('y2'))}"]
        elif t == "type":
            c.append("t:" + str(b.get("text") or ""))
        elif t == "key":
            ks = _keys(b.get("keys"))
            mods = [{"ctrl": "ctrl", "control": "ctrl", "alt": "alt", "shift": "shift", "cmd": "cmd", "meta": "cmd", "win": "cmd"}[k] for k in ks[:-1] if k in ("ctrl", "control", "alt", "shift", "cmd", "meta", "win")]
            last = {"enter": "return", "escape": "esc", "backspace": "delete", "delete": "fwd-delete", "up": "arrow-up", "down": "arrow-down", "left": "arrow-left", "right": "arrow-right", "pageup": "page-up", "pagedown": "page-down"}.get(ks[-1], ks[-1])
            c += ([f"kd:{','.join(mods)}"] if mods else []) + ([f"kp:{last}"] if len(last) > 1 else [f"t:{last}"]) + ([f"ku:{','.join(mods)}"] if mods else [])
        else:
            raise Refused(501, "scrolling needs pyautogui on a Mac (pip install pyautogui)")
        r = subprocess.run(c, capture_output=True, text=True, timeout=20)
        if r.returncode != 0:
            raise Refused(500, "cliclick: " + (r.stderr or "failed").strip()[:300])
        return "cliclick"
    raise Refused(501, "no way to use the mouse and keyboard here: install pyautogui (pip install pyautogui)" + (", or xdotool" if sys.platform.startswith("linux") else ""))


def do_input(b):
    """One mouse or keyboard action, in screen pixels: click (x, y, button, double) | move | drag (x, y, x2, y2) |
    scroll (dy: clicks, + down) | type (text) | key (keys like ctrl+c)."""
    if not full:
        raise Refused(403, "using the mouse and keyboard needs full control (start pc-files.py with --full)")
    t = str(b.get("type") or "")
    if t not in ("click", "move", "drag", "scroll", "type", "key"):
        raise Refused(400, "type is one of click, move, drag, scroll, type, key")
    x = int(b["x"]) if b.get("x") is not None else None
    y = int(b["y"]) if b.get("y") is not None else None
    if t in ("click", "move", "drag") and (x is None or y is None):
        raise Refused(400, f"{t} needs x and y")
    if t == "drag" and (b.get("x2") is None or b.get("y2") is None):
        raise Refused(400, "drag needs x2 and y2")
    if t == "type" and len(str(b.get("text") or "")) > 5000:
        raise Refused(413, "type at most 5000 characters at a time")
    if t == "key":
        _keys(b.get("keys"))
    print(f"input: {t}" + (f" at {x},{y}" if x is not None else "") + (f" keys {b.get('keys')}" if t == "key" else ""), flush=True)
    if SCREEN_FAKE:
        with open(os.path.join(SCREEN_FAKE, "inputs.jsonl"), "a") as f:
            f.write(json.dumps({k: b[k] for k in ("type", "x", "y", "x2", "y2", "button", "double", "dy", "text", "keys") if b.get(k) is not None}) + "\n")
        return {"ok": True, "how": "fake"}
    if _helper_token():
        # pc-screen's wheel counts + as up; here + is down (as with the other ways)
        out, _ = _helper("/input", {**b, "dy": -int(b.get("dy") or 0)} if t == "scroll" else b)
        try:
            j = json.loads(out)
        except ValueError:
            j = {}
        return {"ok": True, "how": "pc-screen", **({"answer": j} if j else {})}
    if IS_WIN:
        return {"ok": True, "how": _win_input(b, t, x, y)}
    return {"ok": True, "how": _tool_input(b, t, x, y)}


def screen_ways():
    """What /health says about the screen: how a screenshot would be taken here, or "" when none can."""
    if not full:
        return ""
    if SCREEN_FAKE:
        return "fake"
    if _helper_token():
        return "pc-screen"
    if IS_WIN:
        return "PowerShell"
    try:
        import PIL.ImageGrab  # noqa: F401
        return "Pillow"
    except ImportError:
        pass
    for t in (["screencapture"] if sys.platform == "darwin" else ["grim", "gnome-screenshot", "scrot", "import"]):
        if shutil.which(t):
            return t
    return ""


# ---------- a newer pc-files.py from the app (version 14, decision 742) ----------
# The app brings its own pc-files.py. The file that is here is not touched until the new one has proved itself:
#   1. do_update: only signed, only with --full, only a higher version, compared by SHA-256. It is written beside this file, must
#      compile, and must say its version. Nothing may be going on (a command, a file on its way).
#   2. This program stops listening and starts the new one as its child, with the very same settings (one line of stdin), Python and
#      window. It then asks the new one's /health here on this computer, for UPDATE_HOLD seconds.
#   3. Good: this file is kept as <name>.before-update, the new one gets its name in one step. This program only waits for its child
#      from then on (a window stays that window, systemd and the log-in keep the process they know). Only now the new one takes
#      work: nothing is begun in it that would be cut off if it had to go.
#      Not good: the child is ended, and this program, which never went away, listens again.
# So whenever it is killed, or the power goes, the file is the old or the new one, whole. The child ends when this program does: it
# holds a connection to it (the line).

UPDATE_START, UPDATE_HOLD = [float(x) for x in (os.environ.get("PC_FILES_UPDATE_S") or "60,12").split(",")]
MAX_SCRIPT = 4 * 1024 * 1024
SCRIPT = os.path.realpath(CARRY["at"] if CARRY else __file__)
WORK = {"n": 0, "shut": bool(CARRY)}  # signed or known requests being worked on now; shut: no new ones, the new copy takes over, or (in it) is only tried
WORK_LOCK = threading.Lock()
UPDATE = {"id": CARRY["id"], "from": CARRY["from"], "to": VERSION, "state": "trying", "why": ""} if CARRY else {"state": ""}
UPDATE_LOCK = threading.Lock()
HEIR = {"proc": None, "line": None, "tmp": "", "over": False}  # the new copy; over: this program itself is being ended
LINE = {"gone": False}  # in the new copy: the one that started it has ended


def say(words):
    """Prints, and goes on when that cannot be done (the window or ssh session is gone, the disk is full), or not now (a click in a Windows
    console holds everything that prints until a key is pressed): the way back must not end there, nor the new copy wait for its "kept"."""

    def out():
        try:
            print(words, flush=True)
        except (OSError, ValueError):
            pass

    t = threading.Thread(target=out, daemon=True)
    try:
        t.start()
        t.join(2)
    except RuntimeError:
        pass  # no thread to be had: not said


def work_begin():
    with WORK_LOCK:
        if WORK["shut"]:
            raise Refused(503, "pc-files.py is being updated on this computer; nothing was done. Ask again in half a minute", updating=True)
        WORK["n"] += 1


def work_end():
    with WORK_LOCK:
        WORK["n"] -= 1


def script_sha(path):
    """The SHA-256 of a pc-files.py; one that git gave Windows line ends is the same one."""
    with open(path, "rb") as f:
        return hashlib.sha256(f.read(MAX_SCRIPT).replace(b"\r\n", b"\n")).hexdigest()


def may_replace(path, was):
    """Why this file is not to be replaced by the app, or ""."""
    by_hand = " Put the new pc-files.py there by hand."
    if IS_WIN and _extras_admin():
        # its rights (who may change the file an administrator runs) could not be carried over to the new one for sure
        return "pc-files.py runs with administrator rights there, so it is not changed from the phone. Sign in on the computer (then the usual copy runs), or put the new pc-files.py there by hand."
    d = os.path.dirname(path)
    while path != os.path.realpath(SCRIPT_COPY):  # (that one --autostart made; a home folder kept in git does not make it a checkout)
        if os.path.exists(os.path.join(d, ".git")):
            return f"pc-files.py runs from a git checkout ({d}). Update it there with git pull."
        if os.path.dirname(d) == d:
            break
        d = os.path.dirname(d)
    try:
        st = os.stat(path)
        if not stat.S_ISREG(st.st_mode) or script_sha(path) not in was:
            return f"The file {path} is not the pc-files.py that came with Chronicle in version {UPDATE.get('from') or VERSION}: it was changed, or it is another one already. It is not overwritten." + by_hand
        if not st.st_mode & 0o200:
            return f"The file {path} is write-protected. It stays that way." + by_hand
        if not os.access(path, os.W_OK) or not os.access(os.path.dirname(path), os.W_OK):
            return f"The file {path}, or its folder, may not be changed by the user pc-files.py runs as. It stays that way." + by_hand
        if shutil.disk_usage(os.path.dirname(path)).free < 4 << 20:
            return "The disk is full."
    except OSError as e:
        return f"The file {path} cannot be read ({e})." + by_hand
    return ""


def tidy_update(path=SCRIPT):
    """What an update that was killed left beside this file. The number in a name is the program that is at it (0: the app wrote it)."""
    try:
        for n in os.listdir(os.path.dirname(path)):
            m = re.fullmatch(re.escape(os.path.basename(path)) + r"\.update-(\d+)-[0-9a-f]{16}\.py(\..*)?", n)
            f = os.path.join(os.path.dirname(path), n)
            if m and f != os.path.realpath(__file__) and (time.time() - os.path.getmtime(f) > 600 if m[1] == "0" else int(m[1]) == os.getpid() or not _is_ours(int(m[1]))):
                _remove(f)
    except OSError:
        pass


def update_busy(but=""):
    """What would be cut off now, in words, or "". Work that goes on outside a request (those are counted in WORK) belongs in here."""
    with JOBS_LOCK:
        jobs = [j["command"] for k, j in JOBS.items() if k != but and j["proc"].poll() is None]
    with PUTS_LOCK:
        puts = [p for p in PUTS.values() if not p["out"] and not p["error"]]
    if jobs:
        return f"A command is still running on the computer ({jobs[0][:60]}{f', and {len(jobs) - 1} more' if len(jobs) > 1 else ''}). Nothing was changed. Update when it has ended."
    if puts:
        return "A file is on its way to the computer. Nothing was changed. Update when it is there."
    with CHECKS_LOCK:
        checks = [c for c in CHECKS.values() if not c["event"].is_set()]
    return "A backup is being checked on the computer. Nothing was changed. Update when that is done." if checks else ""


def check_new(tmp, data, to):
    """The new file is the newer version it is said to be, and runs with this Python."""
    try:
        compile(data, "pc-files.py", "exec", dont_inherit=True)
        r = subprocess.run([sys.executable, tmp, "--version"], stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace", timeout=60, **NO_WINDOW)
        said_v = r.stdout.strip()
    except (SyntaxError, ValueError, OSError, subprocess.SubprocessError) as e:
        raise Refused(422, f"The new pc-files.py does not run with this computer's Python ({platform.python_version()}): {str(e)[:200]}. Nothing was changed.")
    if r.returncode or said_v != f"pc-files {to}":
        raise Refused(422, f"The new pc-files.py does not say that it is version {to}. Nothing was changed.")


def do_update(b):
    """Everything that can be found out before this program stops listening. Called only for a signed request (Handler.do_POST)."""
    if not full:
        raise Refused(403, "updating from the phone needs full control (start pc-files.py with --full)")
    to, sha, was, uid = b.get("to"), str(b.get("sha256") or ""), [str(x) for x in (b.get("was") or [])][:50], str(b.get("id") or "")
    if type(to) is not int or not re.fullmatch(r"[0-9a-f]{64}", sha) or not re.fullmatch(r"[0-9a-f]{16,40}", uid):
        raise Refused(400, "id, to or sha256 is missing")
    if to <= VERSION:
        raise Refused(409, f"This computer has version {VERSION}. An older one, or the same, is not installed.")
    if UPDATE["state"] == "trying" or not UPDATE_LOCK.acquire(blocking=False):
        raise Refused(409, "An update is under way on this computer already.", updating=True)
    tmp, going = "", False
    try:
        data = base64.b64decode(b.get("data") or "")
        if len(data) > MAX_SCRIPT or hashlib.sha256(data).hexdigest() != sha:
            raise Refused(400, "The new pc-files.py did not arrive whole. Nothing was changed.")
        why = may_replace(SCRIPT, was) or update_busy()
        if why:
            raise Refused(409, why)
        tidy_update()
        tmp = f"{SCRIPT}.update-{os.getpid()}-{secrets.token_hex(8)}.py"
        try:
            write_script(tmp, data)
        except OSError as e:
            raise Refused(507 if e.errno == errno.ENOSPC else 403, f"The new pc-files.py cannot be saved beside the old one: {e}. Nothing was changed.")
        check_new(tmp, data, to)
        with WORK_LOCK:
            WORK["shut"] = True
        end = time.monotonic() + 15
        while WORK["n"] > 1 and time.monotonic() < end:  # 1: this request
            time.sleep(0.05)
        why = "Another request is still being worked on. Nothing was changed. Try again in a moment." if WORK["n"] > 1 else update_busy()
        if why:
            raise Refused(409, why)
        UPDATE.clear()
        UPDATE.update({"id": uid, "from": VERSION, "to": to, "state": "trying", "why": ""})
        say(f"update: version {to} from the phone is tried in the place of version {VERSION}")
        threading.Thread(target=_update_go, args=(tmp, sha, was, to), daemon=True).start()
        going = True
        return {"started": True, "from": VERSION, "to": to}
    finally:
        if not going:
            if tmp:
                _remove(tmp)
            if UPDATE["state"] == "trying":  # its thread could not be started: the next one is not refused for that
                UPDATE.clear()
                UPDATE["state"] = ""
            with WORK_LOCK:
                WORK["shut"] = False
            UPDATE_LOCK.release()


def write_script(path, data):
    with open(path, "xb", opener=lambda p, fl: os.open(p, fl, 0o600)) as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())
    if script_sha(path) != hashlib.sha256(data.replace(b"\r\n", b"\n")).hexdigest():
        raise OSError("it reads back changed")


def carry_settings(at, listen_port, log, pair_until=0):
    return {"roots": roots, "write": allow_write, "dotfiles": dotfiles, "full": full, "host": host, "port": listen_port, "secret": secret, "cable": bool(cable), "adb": adb_given, "phone": phone_given,
            "internet": internet, "pair_until": pair_until, "from_config": from_config, "log": log, "at": at, "from": UPDATE["from"], "id": UPDATE["id"]}  # fmt: skip


def _update_go(tmp, sha, was, to):
    global CABLE
    try:
        end = time.monotonic() + 10
        while WORK["n"] > 0 and time.monotonic() < end:  # the phone gets its answer first
            time.sleep(0.05)
        close_doors()
        until = CABLE.pair_until if CABLE else 0
        if CABLE:
            CABLE.stop()
        _ps_drop()
        why = try_copy(tmp, to, carry_settings(SCRIPT, real_port, logfile, until)) or put_new(tmp, SCRIPT, sha, was)
    except Exception as e:  # noqa: BLE001 – whatever it was, this one goes on
        why = f"{type(e).__name__}: {e}"
    if not why:
        return keep_copy()
    end_copy()
    _remove(tmp)
    if HEIR["over"]:
        return
    say(f"update: version {to} is not used: {why} Version {VERSION} goes on.")
    while not open_doors():
        time.sleep(1)
    UPDATE.update({"state": "back", "why": why})
    with WORK_LOCK:
        WORK["shut"] = False
    UPDATE_LOCK.release()


def try_copy(tmp, to, settings):
    """Starts the new copy and lets it prove itself. → "" or why not"""
    srv = socket.socket()
    try:
        srv.bind(("127.0.0.1", 0))
        srv.listen(4)
        word = secrets.token_hex(16)
        try:
            quiet = bool(settings["log"]) or sys.__stdout__.fileno() < 0
        except (AttributeError, OSError, ValueError):
            quiet = True  # pythonw: there is nothing to print to
        out = subprocess.DEVNULL if quiet else None
        # no creationflags: the child has the window of this one, or none, as this one
        p = subprocess.Popen([sys.executable, *getattr(subprocess, "_args_from_interpreter_flags", list)(), tmp, "--carry-on"], stdin=subprocess.PIPE, stdout=out, stderr=out)
        HEIR.update({"proc": p, "tmp": tmp})
        try:
            p.stdin.write((json.dumps({**settings, "line": [srv.getsockname()[1], word]}) + "\n").encode())
            p.stdin.close()
        except OSError:
            pass  # it has ended already
        began, good, misses = time.monotonic(), 0, 0
        while True:
            time.sleep(0.2)
            if p.poll() is not None:
                return f"The new one ended by itself (exit code {p.returncode})."
            if not HEIR["line"]:
                HEIR["line"] = _take_line(srv, word)
            ok = bool(HEIR["line"]) and _proves(settings, to, word)
            now = time.monotonic()
            good, misses = (good or now, 0) if ok else (good, misses + 1)
            if ok and now - good >= UPDATE_HOLD:
                return ""
            if misses > 5 and good:
                return "The new one stopped answering."
            if not good and now - began > UPDATE_START:
                return f"The new one did not answer within {UPDATE_START:.0f} s."
    finally:
        srv.close()


def _take_line(srv, word):
    srv.settimeout(0.3)
    try:
        s, _ = srv.accept()
    except OSError:
        return None
    try:
        # 2 s for all of it: another program here that sends a letter now and then must not keep this computer unreachable
        if secrets.compare_digest(_line(s, time.monotonic() + 2).strip(), word.encode()):
            return s
    except OSError:
        pass
    s.close()
    return None


def _proves(st, to, word):
    """The new copy answers at the port, knows the secret, and has the same settings. Asked here, on this computer."""
    j = signed_health(st["host"], st["port"], st["secret"], 3)
    return bool(j) and j.get("version") == to and j.get("run") == word and [j.get(k) for k in ("write", "full", "dotfiles")] == [st["write"], st["full"], st["dotfiles"]] and [f.get("name") for f in j.get("folders") or []] == list(st["roots"])


def signed_health(at_host, at_port, key, timeout):
    """/health of a copy on this computer that proves it knows the secret, or None. It never gets the secret itself."""
    import urllib.request

    at, c, n = f"http://{'127.0.0.1' if at_host in ('0.0.0.0', '', '::', None) else at_host}:{int(at_port)}", secrets.token_hex(16), secrets.token_hex(16)
    web = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with web.open(f"{at}/hello?c={c}", timeout=timeout) as r:
            j = json.loads(r.read(4096))
        if not secrets.compare_digest(mac(key, "pc-files hello 1", c, j["s"], j["on"]).encode(), str(j["p"]).encode()):
            return None
        none = hashlib.sha256(b"").hexdigest()
        with web.open(urllib.request.Request(at + "/health", headers={"Authorization": f'Chronicle s="{j["s"]}",n="{n}",b="{none}",h="{mac(key, "pc-files request 1", j["s"], n, "GET", "/health", none, "")}"'}), timeout=timeout) as r:
            data = r.read(1 << 20)
            proof = mac(key, "pc-files answer 1", n, r.status, hashlib.sha256(data).hexdigest())
            return json.loads(data) if secrets.compare_digest(proof.encode(), str(r.headers.get("X-Pc-Proof")).encode()) else None
    except Exception:  # noqa: BLE001 – whatever it is, it is no proof
        return None


def put_new(tmp, path, sha, was):
    """The new file proved itself: the old one is kept as <name>.before-update, and the new one gets its name. → "" or why not"""
    bak = tmp + ".bak"
    try:
        why = may_replace(path, was)
        if why:
            return why
        if script_sha(tmp) != sha:
            return "The new file was changed on the computer meanwhile."
        with open(path, "rb") as f:
            old = f.read()
        write_script(bak, old)
        for f in (bak, tmp):
            like_the_old(f, os.stat(path))
        for a, b in ((bak, path + ".before-update"), (tmp, path)):
            for n in range(20):
                try:
                    os.replace(a, b)
                    break
                except PermissionError:  # Windows: another program (a virus scanner) looks at it just now
                    if n == 19:
                        raise
                    time.sleep(0.5)
        if not IS_WIN:
            d = os.open(os.path.dirname(path), os.O_RDONLY)
            try:
                os.fsync(d)
            except OSError:
                pass  # some file systems cannot
            os.close(d)
        return ""
    except OSError as e:
        return f"The new file could not be put in the place of the old one: {e}."
    finally:
        _remove(bak)


def keep_copy():
    UPDATE["state"] = "done"
    say(f"update: version {UPDATE['to']} runs now; the version before is kept as {os.path.basename(SCRIPT)}.before-update")
    try:
        HEIR["line"].sendall(b"kept\n")
    except OSError:
        pass


def end_copy(seconds=8):
    """Ends the new copy: it is asked first (its line goes), then stopped."""
    p, line = HEIR["proc"], HEIR["line"]
    HEIR["line"] = None
    if line:
        line.close()
    if not p:
        return
    for how, wait in ((lambda: None, seconds if line else 0.1), ((lambda: _kill_tree(p)) if IS_WIN else p.terminate, 2), (p.kill, 10)):
        try:
            how()
            p.wait(wait)
            break
        except (OSError, subprocess.TimeoutExpired):
            pass


def update_end():
    """This program is ended, and the new copy with it."""
    HEIR["over"] = True
    if HEIR["proc"]:
        trying = UPDATE["state"] == "trying"
        end_copy(15)
        if trying:
            _remove(HEIR["tmp"])


def heir_code():
    """The new copy took over and has ended: with which exit code. None: it runs, or there is none."""
    if UPDATE["state"] != "done" or not HEIR["proc"] or HEIR["proc"].poll() is None:
        return None
    return HEIR["proc"].returncode if HEIR["proc"].returncode >= 0 else 1


def hold_line():
    """In the new copy: "kept" comes through the line when it may stay; when the line ends, so does this program."""
    s = socket.create_connection(("127.0.0.1", CARRY["line"][0]), 10)
    s.sendall(CARRY["line"][1].encode() + b"\n")
    s.settimeout(None)

    def listen():
        try:
            while True:
                got = s.recv(100)
                if not got:
                    break
                if b"kept" in got:
                    with WORK_LOCK:
                        WORK["shut"] = False
                    UPDATE["state"] = "done"
        except OSError:
            pass
        LINE["gone"] = True
        time.sleep(20)
        os._exit(1)  # it could not end by itself

    threading.Thread(target=listen, daemon=True).start()


def install_over(spec):
    """The first time: versions 11 to 13 have no /update. With --full they can save this file beside theirs and start it (that is all
    that --full always could): --from-config --install-over <what the app says>. This program is then the one that tries, puts in place, or
    starts the old one again. Only for the copy that --autostart made; one in a window has settings that nobody else knows."""
    me, path = os.path.realpath(__file__), os.path.realpath(SCRIPT_COPY)
    if not re.fullmatch(re.escape(path) + r"\.update-0-[0-9a-f]{16}\.py", me):
        return print("--install-over is for the app") or 1  # nothing is deleted: this may be somebody's own file

    def refuse(why):
        print(json.dumps({"refused": why}), flush=True)
        _remove(me)
        return 1

    try:
        b = json.loads(base64.b64decode(spec))
        to, sha, was, uid, job = int(b["to"]), str(b["sha256"]), [str(x) for x in b["was"]], str(b["id"]), str(b["job"])
    except (ValueError, KeyError, TypeError):
        return refuse("The app's words did not arrive whole. Nothing was changed.")
    pid = _load_pid()
    old = signed_health(host, port, secret, 10) or {}
    UPDATE.update({"id": uid, "from": old.get("version"), "to": VERSION, "state": "trying", "why": ""})
    if script_sha(me) != sha or VERSION != to:
        return refuse("The new pc-files.py did not arrive whole. Nothing was changed.")
    if not full:
        return refuse("updating from the phone needs full control (start pc-files.py with --full)")
    if not pid or type(old.get("version")) is not int or not 11 <= old["version"] < VERSION:
        return refuse("The copy of pc-files.py that runs is not the one that starts by itself at log-in. This once, put the new pc-files.py there by hand and start it.")
    jobs = [j for j in ((local_call({"host": host, "port": port, "secret": secret}, "/jobs", {}) or {}).get("jobs") or []) if j.get("running") and j.get("job") != job]
    busy = f"A command is still running on the computer ({str(jobs[0].get('command'))[:60]}). Nothing was changed. Update when it has ended." if jobs else ""
    try:
        for n in os.listdir(PUT_NOTES):
            if time.time() - os.lstat(str(_load(os.path.join(PUT_NOTES, n), {}).get("tmp") or "") or me + "-").st_mtime < 60:
                busy = "A file is on its way to the computer. Nothing was changed. Update when it is there."
    except OSError:
        pass
    why = _kept_alive(pid) or may_replace(path, was) or busy
    if why:
        return refuse(why)
    tidy_update(path)
    print(json.dumps({"started": True, "from": old["version"], "to": VERSION}), flush=True)
    time.sleep(4)  # the phone reads that through the old copy
    stop_background()
    end = time.monotonic() + 20
    while _listening(port) and time.monotonic() < end:
        time.sleep(0.2)
    cable_tidy()
    try:
        with open(PIDFILE, "w") as f:
            f.write(str(os.getpid()))  # --stop ends this one, and with it the new copy
        why = try_copy(me, VERSION, carry_settings(path, port, LOGFILE)) or put_new(me, path, sha, was)
    except Exception as e:  # noqa: BLE001
        why = f"{type(e).__name__}: {e}"
    if not why:
        keep_copy()
        say(json.dumps({"done": VERSION}))
        while heir_code() is None:
            time.sleep(0.5)
        return heir_code()
    end_copy()
    _remove(me)
    say(json.dumps({"back": why}))
    start_installed(path)
    if _pid_is_mine():
        _remove(PIDFILE)
    return 1


def _pid_is_mine():
    try:
        with open(PIDFILE) as f:
            return f.read().strip() == str(os.getpid())
    except FileNotFoundError:
        return False
    except OSError:
        return True  # Windows: another program looks at it just now


def start_installed(path):
    """The copy --autostart made is started as at log-in, or directly when that one does not answer (Windows Script Host can be switched
    off); again when it ended, because another program had its port just then. For ten minutes: nobody else would start it before the next log-in.
    Until it serves, the number --stop looks for is this program's, so --stop ends the trying; once it served and was stopped, that number
    is gone, and it is not started again."""
    mine = _pid_is_mine()  # (not when the disk is full: then only its answer counts)
    ways = [[sys.executable, path, "--from-config", "--log", LOGFILE]]
    if IS_WIN and os.path.exists(autostart_paths()):
        ways.insert(0, ["wscript.exe", autostart_paths()])
    began = time.monotonic()
    while time.monotonic() - began < 600:
        cmd = ways[0]
        ways = ways[1:] or ways
        try:
            p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=not IS_WIN, **NO_WINDOW)
        except OSError:
            time.sleep(1)
            continue
        at = time.monotonic()
        end = time.monotonic() + (20 if cmd[0] == "wscript.exe" else 600)
        while time.monotonic() < end:
            if mine and not _pid_is_mine() or signed_health(host, port, secret, 3):
                return
            if p.poll() is not None and cmd[0] != "wscript.exe":  # (that one ends at once, and what it started goes on)
                if p.returncode == 0 or time.monotonic() - at < 20:
                    return  # --stop, or it cannot start; one that finds its port taken tries for 30 s
                break
            time.sleep(0.2)


def _load_pid():
    try:
        with open(PIDFILE) as f:
            pid = int(f.read().strip())
    except (OSError, ValueError):
        return 0
    return pid if _is_ours(pid) else 0


def _kept_alive(pid):
    """Something that starts the old copy again when it ends, or ends this program with it: then this way does not work."""
    by_hand = " starts it on this computer, so this once put the new pc-files.py there by hand: run it with --autostart."
    if sys.platform == "darwin":
        return "launchd" + by_hand
    try:
        with open(f"/proc/{pid}/cgroup") as f:
            if any(line.strip().endswith(".service") for line in f):
                return "systemd" + by_hand
    except OSError:
        pass
    return ""


CABLE = None


def do_cable(b):
    """The app says which port it found this computer on, and its relay's port; --pair-cable and --cable-check ask too."""
    if not CABLE:
        return {"state": "off", "words": "pc-files runs without --cable", "phone": "", "on": 0, "pairing": False, "internet": "", "sharing": ""}
    if b.get("on"):
        relay = int(b.get("relay") or 0)
        CABLE.announce(int(b["on"]), relay if 1024 <= relay <= 65535 else 0)
    words = CABLE.open_pairing() if b.get("pair") else ""
    return {**CABLE.status(), **({"words": words} if words else {})}


ROUTES = {"/list": do_list, "/stat": do_stat, "/read": do_read, "/search": do_search, "/write": do_write, "/put": do_put, "/put/plan": do_put_plan, "/put/have": do_put_have, "/put/done": do_put_done, "/put/drop": do_put_drop, "/backups/thin": do_thin, "/backups/check": do_check, "/exec": do_exec, "/job": do_job, "/jobs": do_jobs, "/preview": do_preview, "/screen": do_screen, "/ui": do_ui, "/input": do_input, "/cable": do_cable}
ROUTES["/update"] = do_update
ONCE = ("/write", "/input", "/put")  # sent again after a lost answer they must not be done twice (a file added to, a click)


class Handler(BaseHTTPRequestHandler):
    server_version = "pc-files"
    timeout = 60  # a connection that sends nothing does not keep its thread for ever

    def log_message(self, fmt, *a):
        pass

    unread = False  # the body was not taken in: too much of it for a request that is refused

    signed = None  # (key, the request's number) of a signed request: its answer is signed too

    def send(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        if self.signed:
            self.send_header("X-Pc-Proof", mac(self.signed[0], "pc-files answer 1", self.signed[1], status, hashlib.sha256(body).hexdigest()))
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.connection.settimeout(900)  # for the whole answer: 8 MB over a slow line away from home takes minutes
        self.wfile.write(body)
        if self.unread:
            # closed at once with much of it unread, the phone could lose the answer. A little more is taken and dropped, 2 s at most
            try:
                self.connection.shutdown(socket.SHUT_WR)
                self.connection.settimeout(0.5)
                until, left = time.monotonic() + 2, 4 << 20
                while left > 0 and time.monotonic() < until:
                    got = len(self.connection.recv(1 << 16))
                    if not got:
                        break
                    left -= got
            except OSError:
                pass

    def drain(self):
        """Reads and drops the body: closed with it unread, the phone sees a broken connection instead of the answer."""
        if self.path.split("?")[0] == "/put/piece":
            self.unread = True
            return
        try:
            left = min(int(self.headers.get("Content-Length") or 0), MAX_WRITE * 2)
            while left > 0:
                got = len(self.rfile.read(min(left, 1 << 16)))
                if not got:
                    break
                left -= got
        except (OSError, ValueError):
            pass

    def signature(self, p):
        """A request signed with the secret (or, for /pair, with the one-time key). The body is looked at in body()."""
        rid = self.headers.get("X-Request") or ""
        if p["kind"] == "Chronicle":
            key = secret if len(secret) >= SHORT_SECRET and self.path != "/pair" else ""
        else:
            key = next((k for k in list(CABLE.offers) if signature_ok(p, k, self.command, self.path, rid)), "") if CABLE and self.path == "/pair" else ""
        if not key or not signature_ok(p, key, self.command, self.path, rid):
            time.sleep(0.5)
            self.drain()
            self.send(401, {"error": "wrong secret"})
            return False
        self.signed = (key, p["n"])
        if not _session_ok(p["s"]):  # too long ago, or from before a restart: not done, the phone asks /hello again
            self.drain()
            self.send(401, {"error": "ask again", "again": True})
            return False
        if not first_time(p["n"]):
            self.drain()
            self.send(409, {"error": "this request was sent before"})
            return False
        self.body_hash = p["b"]
        return True

    body_hash = None

    def body(self, n):
        data = self.rfile.read(n)
        if len(data) < n:
            raise Refused(400, "the request was cut off")
        if self.body_hash and not secrets.compare_digest(hashlib.sha256(data).hexdigest(), self.body_hash):
            raise Refused(400, "the request was changed on the way")
        return data

    def authed(self):
        h = self.headers.get("Authorization") or ""
        p = signed_parts(h)
        if p:
            return self.signature(p)
        if not secrets.compare_digest(h.encode(), f"Bearer {secret}".encode()):
            time.sleep(0.5)  # slows guessing down
            self.drain()
            self.send(401, {"error": "wrong secret"})
            return False
        return True

    def do_GET(self):
        m = re.fullmatch(r"/hello\?c=([0-9a-zA-Z]{16,64})", self.path)
        if m:
            return self.send(200, hello(m[1]))
        if not self.authed():
            return
        if self.path.split("?")[0] == "/health":
            return self.send(200, {"app": "pc-files", "version": VERSION, "write": allow_write, "full": full, "dotfiles": dotfiles, "os": f"{platform.system()} {platform.release()}", "shell": "cmd" if IS_WIN else "sh", "host": socket.gethostname(), "folders": [{"name": n} for n in roots], "screen": screen_ways(), "ui": ui_ways(), "cable": bool(CABLE), **({"update": UPDATE} if UPDATE["state"] else {}), **({"run": CARRY["line"][1]} if CARRY and UPDATE["state"] == "trying" else {})})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        if not self.authed():
            return
        try:
            work_begin()
        except Refused as e:
            self.drain()
            return self.send(e.status, {"error": str(e), **e.more})
        try:
            self.work()
        finally:
            work_end()

    def work(self):
        if self.path.split("?")[0] == "/put/piece":
            return self.piece()
        fn = ROUTES.get(self.path.split("?")[0])
        if self.path == "/pair" and self.signed and CABLE:
            fn = self.pair
        if not fn:
            self.drain()
            return self.send(404, {"error": "not found"})
        try:
            n = max(0, int(self.headers.get("Content-Length") or 0))
            if n > MAX_WRITE * 2:
                return self.send(413, {"error": "request too big"})
            b = json.loads(self.body(n) or b"{}")
            if not isinstance(b, dict):
                raise Refused(400, "the request must be a JSON object")
            if fn is do_update and not self.signed:  # the secret itself went over the network, or it can be guessed: anybody there could have sent this
                raise Refused(403, f"an update is taken only in a signed request, and the secret has to have {SHORT_SECRET} characters or more")
            out = only_once(self.headers.get("X-Request"), lambda: fn(b)) if self.path in ONCE else fn(b)
            if fn is do_write:
                print(f"saved {b.get('path')} ({out['size']} bytes)", flush=True)
            self.send(200, out)
        except Refused as e:
            self.send(e.status, {"error": str(e), **e.more})
        except (BrokenPipeError, ConnectionError):
            pass  # the phone hung up: nobody to answer
        except Exception as e:  # noqa: BLE001 – always an answer, never a dropped connection
            self.send(500, {"error": f"{type(e).__name__}: {e}"})

    def piece(self):
        """/put/piece?id=…&at=…: what does not fit is refused before its bytes are taken in."""
        m = re.search(r"\?id=([0-9a-f]{32})&at=(\d{1,15})$", self.path)
        self.unread = True
        n = self.headers.get("Content-Length") or ""

        def body():
            self.unread = False
            return self.body(int(n))

        try:
            if not m or not n.isdigit():
                raise Refused(400, "id, at or the length is missing")
            self.send(200, put_piece(put_of({"id": m[1]}), int(m[2]), int(n), body))
        except Refused as e:
            self.send(e.status, {"error": str(e), **e.more})
        except OSError:
            pass  # the phone hung up in the middle of it: nothing of this piece was added

    def pair(self, b):
        """The first pairing over the cable: the pairing link, hidden with the one-time key the phone got through adb."""
        key, n = self.signed
        if not CABLE.redeem(key):
            raise Refused(410, "this question is too old – on the computer, run pc-files.py --pair-cable to be asked again")
        lan, ts = addresses(host, real_port)
        link = pairing_link(lan, secret, ts.split("//")[-1].rsplit(":", 1)[0] if ts else "").encode()
        pad = b"".join(hmac.new(key.encode(), f"pc-files pair 1\n{n}\n{i}".encode(), hashlib.sha256).digest() for i in range(len(link) // 32 + 1))
        return {"x": base64.b64encode(bytes(a ^ b for a, b in zip(link, pad))).decode("ascii")}


class Server(ThreadingHTTPServer):
    # on Windows "reuse" lets a second copy listen on the same port, and either one gets the requests
    allow_reuse_address = not IS_WIN

    def handle_error(self, request, client_address):
        # a connection the phone let go (the cable pulled, the app closed) is no fault: 30 lines each time filled the log
        if not isinstance(sys.exc_info()[1], (ConnectionError, TimeoutError)):
            super().handle_error(request, client_address)


if action == "--install-over":
    sys.exit(install_over(over_spec))
if CARRY:
    hold_line()
DOORS = []  # what listens


def start_cable(pair_until):
    global CABLE
    if host not in ("0.0.0.0", "", "127.0.0.1", "localhost"):
        try:  # listening on one address only: adb knocks at 127.0.0.1
            DOORS.append(Server(("127.0.0.1", real_port), Handler))
            threading.Thread(target=DOORS[-1].serve_forever, daemon=True).start()
        except OSError as e:
            print(f"cable: 127.0.0.1:{real_port} is taken ({e})", flush=True)
    CABLE = Cable(real_port, adb_given, phone_given, internet, pair_until)
    threading.Thread(target=CABLE.run, daemon=True).start()


def close_doors():
    while DOORS:
        d = DOORS.pop()
        d.shutdown()
        d.server_close()


def open_doors():
    """After an update that did not work: listening again at the same port. False: not yet."""
    global server
    try:
        server = Server((host, real_port), Handler)
    except OSError:
        return False
    DOORS.append(server)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    if CABLE:
        try:
            start_cable(CABLE.pair_until)
        except Exception as e:  # noqa: BLE001 – without the cable is better than not at all
            say(f"cable: {e}")
    return True


server, give_up = None, time.time() + (30 if from_config or CARRY else 0)
while server is None:
    try:
        server = Server((host, port), Handler)
    except OSError as e:
        if time.time() < give_up:  # started at log-in: the copy before it (the boot task's) may still be ending
            time.sleep(1)
            continue
        sys.exit(f"Could not listen on port {port}: {e}.\nIs it already running (auto start)? Then use --show-qr, or --stop first; or pick another --port." + ("\nTo use the cable with the copy that runs by itself: pc-files.py --cable --autostart" if cable else ""))
real_port = server.server_address[1]
if port_file:
    with open(port_file, "w") as f:
        f.write(str(real_port))
if from_config and not CARRY:  # (the number of the one that started this copy stays: ended, it takes this one with it)
    os.makedirs(config_dir(), exist_ok=True)
    with open(PIDFILE, "w") as f:
        f.write(str(os.getpid()))
_sweep_old_output()
tidy_tmps()
if not CARRY:
    tidy_update()
if tidy_puts():
    sweep_puts()  # one is too young to say, or its drive is away
print(f"Sharing {', '.join(f'{n} ({r})' for n, r in roots.items())} – {'read and save' if allow_write else 'read-only'}")
if full:
    print("FULL CONTROL is on: the phone can reach every file and run commands on this computer as you.")
if CARRY:
    print(f"update: version {VERSION} took over from version {CARRY['from']}, with the same settings.", flush=True)
elif not from_config:
    lan, ts = addresses(host, real_port)
    print_pairing(lan, secret, show_secret=not given, ts=ts)
    print("Ctrl+C stops sharing.", flush=True)
cable_tidy()  # what a copy that crashed left: Windows' proxy setting, rules on the phone
if cable and len(secret) < SHORT_SECRET:
    print(f"cable: not used – the secret is shorter than {SHORT_SECRET} characters. Start once with a longer one, or let pc-files make it.", flush=True)
elif cable:
    # started by hand, somebody sits here: a phone that was not connected before is asked. At log-in only just after --autostart
    start_cable(CARRY["pair_until"] if CARRY else float((cfg or {}).get("pair_until") or 0) if from_config else time.time() + 600)


def ending(*_):
    raise KeyboardInterrupt


for _n in ("SIGTERM", "SIGHUP", "SIGBREAK"):  # stopped by the system or by --stop: Windows' proxy setting is put back first
    if hasattr(signal, _n) and signal.getsignal(getattr(signal, _n)) != signal.SIG_IGN:  # nohup stays nohup
        signal.signal(getattr(signal, _n), ending)
if IS_WIN and CABLE:
    import ctypes

    def _closing(what):  # the window's ×, signing out, shutting down: Windows waits a few seconds for this
        if what in (2, 5, 6):
            CABLE.stop()
        return False

    _closing = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_uint)(_closing)
    ctypes.windll.kernel32.SetConsoleCtrlHandler(_closing, True)
# served from a thread: on Windows Ctrl+C does not reach a server waiting for requests in the main thread
DOORS.insert(0, server)
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    while heir_code() is None:
        time.sleep(0.5)
        if LINE["gone"]:
            raise KeyboardInterrupt
    sys.exit(heir_code())  # the new copy ended, and this program with it
except KeyboardInterrupt:
    for _n in ("SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"):  # a second Ctrl+C does not cut the tidying up short
        if hasattr(signal, _n):
            signal.signal(getattr(signal, _n), signal.SIG_IGN)
    update_end()
    end_puts()
    if CABLE:
        CABLE.stop()
    print("Stopped sharing.")
    server.shutdown()
