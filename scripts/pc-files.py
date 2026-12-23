#!/usr/bin/env python3
"""
pc-files: lets Chronicle's assistant on your phone look at (and, if you allow it, save to) folders on this computer.
Python 3.8+, nothing to install.

    python3 pc-files.py ~/Documents ~/Projects/game
    python3 pc-files.py --write ~/Projects/game         # also let it save files (never delete)
    python3 pc-files.py --full                          # full control: any file, and run commands (see below)
    python3 pc-files.py ~/Projects --write --autostart  # remember these settings and start at every log-in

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

  GET  /health                         {app, version, write, full, dotfiles, os, folders: [{name}]}
  POST /list   {path, recursive, depth, max, skip: [folder names]}   {entries: [{path, dir, size, mtime}], cut, left_out}
  POST /stat   {path}                  {exists, dir, size, mtime}
  POST /read   {path, offset, length}  {data: base64, size, eof}
  POST /search {path, name, text, regex, count_only, all, max}
               {matches: [{path, line, text} | {path} | {path, count}], cut, skipped: [{path, why}], skipped_count, binary,
                left_out: [folders], searched, stopped}   node_modules, .git, dist, build… are left out unless all
  POST /write  {path, data: base64, append, mkdirs, backup}   {size, backup, link_to}   (with --write or --full)
               keeps the file's mode and owner; the replaced version stays as <file>.bak unless backup is false
  POST /exec   {command, cwd, timeout, wait}  {job, running, exit, stdout, stderr, timed_out}   (only with --full)
               a command still running after `wait` (default 20 s) goes on as a job; timeout (default 600 s) ends it
  POST /job    {job, wait, kill}       the same, for a job: wait up to 25 s more, read its output, or kill it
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
import base64, fnmatch, json, os, platform, re, secrets, shutil, socket, stat, subprocess, sys, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = 10
MAX_READ = 8 * 1024 * 1024
MAX_WRITE = 32 * 1024 * 1024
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

  --write         also let the assistant save files there (it never deletes)
  --dotfiles      also share hidden files (.git, .env, .ssh…) – usually leave this off
  --full          FULL CONTROL: every file on this computer and running commands (asked on the phone first)
  name=FOLDER     give a folder its own short name, e.g. notes=~/Documents/Notes
  --host IP       listen only on this address (e.g. your Tailscale 100.x.y.z); default all networks
  --autostart     remember these settings (and the secret) and start in the background at every log-in
  --no-autostart  stop starting at log-in, and stop the background copy
  --show-qr       show the QR code and address of the saved settings again (e.g. when it started by itself)
  --stop          stop the background copy (it starts again at the next log-in while --autostart is on)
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
    os.makedirs(config_dir(), exist_ok=True)
    with open(CONFIG, "w") as f:
        json.dump(c, f, indent=2)
    if not IS_WIN:
        os.chmod(CONFIG, 0o600)  # it holds the secret


def find_folder(path):
    """The folder a typed path means, or None. Takes off stray quotes (cmd keeps a quote after a final backslash)."""
    path = path.strip().strip('"').strip("'").rstrip("\\/") or path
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
action, show_qr, qr_invert, from_config, logfile = "", True, False, False, None
while args:
    k = args.pop(0).strip()
    if k == "--write":
        allow_write = True
    elif k == "--dotfiles":
        dotfiles = True
    elif k == "--full":
        full = True
    elif k in ("--autostart", "--no-autostart", "--show-qr", "--stop"):
        action = k
    elif k == "--no-qr":
        show_qr = False
    elif k == "--qr-invert":
        qr_invert = True
    elif k == "--from-config":
        from_config = True
    elif k == "--secret-stdin":
        secret = sys.stdin.readline().strip()
    elif k in ("--port", "--host", "--secret", "--port-file", "--log"):
        v = args.pop(0) if args else ""
        if k == "--port":
            port = int(v)
        elif k == "--host":
            host = v
        elif k == "--secret":
            secret = v
        elif k == "--log":
            logfile = v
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

if logfile:  # started in the background (no console): what it prints goes to a file
    os.makedirs(os.path.dirname(os.path.abspath(logfile)), exist_ok=True)
    sys.stdout = sys.stderr = open(logfile, "a", buffering=1, encoding="utf-8")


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


def stop_background():
    try:
        with open(PIDFILE) as f:
            pid = int(f.read().strip())
    except (OSError, ValueError):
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
    shutil.copyfile(os.path.abspath(__file__), SCRIPT_COPY)
    py = background_python()
    cmd = [py, SCRIPT_COPY, "--from-config", "--log", LOGFILE]
    path = autostart_paths()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if IS_WIN:
        # a .vbs starts it with no window at all (a .cmd in Startup flashes a console window at every log-in)
        line = " ".join('""' + c + '""' for c in cmd)
        with open(path, "w") as f:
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
        items = "".join(f"<string>{c}</string>" for c in cmd)
        with open(path, "w") as f:
            f.write(f'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>dev.chronicle.pc-files</string><key>ProgramArguments</key><array>{items}</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>\n')
        subprocess.run(["launchctl", "unload", path], capture_output=True)
        subprocess.run(["launchctl", "load", "-w", path], capture_output=True)
        return "a LaunchAgent"
    if shutil.which("systemctl"):
        with open(path, "w") as f:
            f.write(f"[Unit]\nDescription=Chronicle pc-files\nAfter=network-online.target\n\n[Service]\nExecStart={' '.join(cmd)}\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n")
        subprocess.run(["systemctl", "--user", "daemon-reload"], capture_output=True)
        r = subprocess.run(["systemctl", "--user", "enable", "--now", SERVICE + ".service"], capture_output=True, text=True)
        if r.returncode == 0:
            return "a systemd user service"
    # no systemd (or it refused): the desktop's own autostart, and a copy started now
    desk = os.path.expanduser(f"~/.config/autostart/{SERVICE}.desktop")
    os.makedirs(os.path.dirname(desk), exist_ok=True)
    with open(desk, "w") as f:
        f.write(f"[Desktop Entry]\nType=Application\nName=Chronicle pc-files\nExec={' '.join(cmd)}\nX-GNOME-Autostart-enabled=true\n")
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


cfg = load_config()
if action == "--stop":
    sys.exit(print("Stopped the background copy." if stop_background() else "No background copy is running.") or 0)
if action == "--no-autostart":
    remove_autostart()
    sys.exit(print("Auto start is off, and the background copy is stopped. The saved settings stay in " + CONFIG) or 0)
if action == "--show-qr":
    if not cfg:
        sys.exit("Nothing is saved yet – start it once with --autostart (and your folders).")
    lan, ts = addresses(cfg.get("host", "0.0.0.0"), cfg.get("port", 8766))
    print_pairing(lan, cfg["secret"], ts=ts)
    sys.exit(0)

if from_config or (not roots and not full and cfg and action != "--autostart"):
    if not cfg:
        sys.exit("No saved settings – start it with your folders (and --autostart to save them).")
    roots = dict(cfg.get("folders") or {})
    allow_write, dotfiles, full = bool(cfg.get("write")), bool(cfg.get("dotfiles")), bool(cfg.get("full"))
    host, port, secret = cfg.get("host", host), int(cfg.get("port", port)), secret or cfg.get("secret", "")
if full and not roots:
    roots["home"] = os.path.realpath(os.path.expanduser("~"))
if full:
    allow_write = dotfiles = True
if not roots:
    sys.exit("Say which folders to share.\n\n" + USAGE)
given = bool(secret)
# the saved secret stays: the phone keeps working after a restart, and when --autostart is run again
secret = secret or (cfg or {}).get("secret") if action == "--autostart" else secret
secret = secret or secrets.token_urlsafe(18)

if action == "--autostart":
    save_config({"folders": roots, "write": allow_write, "dotfiles": dotfiles, "full": full, "host": host, "port": port, "secret": secret})
    stop_background()
    how = install_autostart()
    print(f"Saved in {CONFIG} and set to start at log-in ({how}); it is running in the background now.")
    print(f"Log: {LOGFILE}.  Undo: --no-autostart.  QR again: --show-qr.\n")
    lan, ts = addresses(host, port)
    print_pairing(lan, secret, ts=ts)
    sys.exit(0)


class Refused(Exception):
    def __init__(self, status, msg):
        super().__init__(msg)
        self.status = status


def is_abs(p):
    s = str(p or "")
    return s.startswith("/") or (len(s) > 2 and s[1] == ":" and s[2] in "/\\")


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
    if real != root and not real.startswith(root + os.sep):
        raise Refused(403, "that path leads outside the shared folder")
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
                    if rp != root and not rp.startswith(root + os.sep):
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
            if recursive and e["dir"] and not os.path.islink(fpath) and (not depth or level < depth):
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
                    if rp != root and not rp.startswith(root + os.sep):
                        continue
                if de.is_dir():
                    if n in skip:
                        state["left_out"].append(fr)
                    elif not de.is_symlink():
                        subdirs.append((de.path, fr))
                    continue
                yield fr, de.path, de.stat().st_size
            except OSError:
                continue
        stack.extend(reversed(subdirs))


def rel_of(path, parts):
    return str(path) if full and is_abs(path) else "/".join(parts)


def do_list(b):
    path = b.get("path") or ""
    if not str(path).strip("/ .") and not (full and str(path).strip() == "/"):
        return {"entries": [{"path": n, "dir": True, "size": 0, "mtime": int(os.stat(r).st_mtime * 1000)} for n, r in roots.items()], "cut": False}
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


def do_search(b):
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
    deadline = time.time() + SEARCH_SECONDS
    matches, searched, binary = [], 0, 0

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
                    line_no, n = 1, 0
                    while True:
                        raw = f.readline(1 << 20)
                        if not raw:
                            break
                        if hit(raw):
                            n += 1
                            if not count_only and not (matches and matches[-1].get("line") == line_no and matches[-1]["path"] == fr):
                                matches.append({"path": fr, "line": line_no, "text": raw.decode("utf-8", "replace").strip()[:300]})
                                if len(matches) >= limit:
                                    return answer(True)
                        if raw.endswith(b"\n"):
                            line_no += 1
                            if line_no % 5000 == 0 and time.time() > deadline:
                                skipped(fr, f"the time ran out at line {line_no}")
                                st["stopped"] = f"{SEARCH_SECONDS} s"
                                break
                    if count_only and n:
                        matches.append({"path": fr, "count": n})
                        if len(matches) >= limit:
                            return answer(True)
            except OSError as e:
                skipped(fr, f"could not be read ({e.strerror or e})")
            if st["stopped"]:
                break
        if st["stopped"]:
            break
    return answer(False)


def do_write(b):
    if not allow_write:
        raise Refused(403, "this computer shares its folders read-only (start pc-files.py with --write to allow saving)")
    real, root, parts = resolve(b.get("path"), must_exist=False)
    if real is None or (len(parts) < 2 and not (full and is_abs(b.get("path")))):
        raise Refused(400, "give a file path inside a shared folder, e.g. " + next(iter(roots)) + "/notes.txt")
    data = base64.b64decode(b.get("data") or "")
    if len(data) > MAX_WRITE:
        raise Refused(413, "too big to save in one go")
    if os.path.isdir(real):
        raise Refused(400, "that is a folder")
    parent = os.path.dirname(real)
    if not os.path.isdir(parent):
        if not b.get("mkdirs"):
            raise Refused(404, "the folder it goes in does not exist")
        os.makedirs(parent, exist_ok=True)
        rp = os.path.realpath(parent)
        if not full and rp != root and not rp.startswith(root + os.sep):
            raise Refused(403, "that path leads outside the shared folder")
    # a link is written through: resolve() gave the file it points to, so that file changes and the link stays
    asked = os.path.expanduser(str(b.get("path"))) if full and is_abs(b.get("path")) else os.path.join(roots[parts[0]], *parts[1:])
    out = {"backup": None}  # said even when none is made: a version 4 answer has no "backup" at all
    if os.path.islink(asked):
        out["link_to"] = real if full and is_abs(b.get("path")) else parts[0] + "/" + os.path.relpath(real, roots[parts[0]]).replace(os.sep, "/")
    if b.get("append"):
        with open(real, "ab") as f:
            f.write(data)
    else:
        # write to a temporary file next to it, then swap: a cut-short save never leaves half a file
        tmp = f"{real}.pc-files-{os.getpid()}.tmp"
        old = os.stat(real) if os.path.isfile(real) else None
        with open(tmp, "wb") as f:
            f.write(data)
        if old:
            # the new file keeps the old one's mode and (where allowed) owner: a 750 script and a 600 .env came back
            # 644 (decision 274)
            try:
                os.chmod(tmp, stat.S_IMODE(old.st_mode))
                if not IS_WIN and (old.st_uid != os.getuid() or old.st_gid != os.getgid()):
                    os.chown(tmp, old.st_uid, old.st_gid)
            except OSError:
                pass  # not allowed to give it away (a file of another user): it stays ours, with the mode kept
            # the version it replaces stays as <file>.bak (one, replaced the next time) unless the phone says not to
            if b.get("backup") is not False:
                bak = real + ".bak"
                try:
                    if os.path.islink(bak) or os.path.isfile(bak):
                        os.remove(bak)  # a link there is not followed: the copy never lands somewhere else
                    if not os.path.exists(bak):
                        shutil.copy2(real, bak)
                        out["backup"] = (bak if full and is_abs(b.get("path")) else parts[0] + "/" + os.path.relpath(bak, roots[parts[0]]).replace(os.sep, "/"))
                except OSError as e:
                    out["backup_error"] = f"{type(e).__name__}: {e}"
        try:
            os.replace(tmp, real)
        except OSError:
            try:
                os.remove(tmp)
            except OSError:
                pass
            raise
    out["size"] = os.path.getsize(real)
    return out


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


def _watchdog(j):
    """The timeout is kept even when nobody asks about the job again (it was only checked on a look, decision 269)."""
    if j["proc"].poll() is None:
        j["timed_out"] = True
        _kill_tree(j["proc"])


def _job_state(jid, j):
    code = j["proc"].poll()
    if code is None and time.time() - j["started"] > j["timeout"]:
        _watchdog(j)
        code = j["proc"].wait()
    out, c1 = _tail(j["out"])
    err, c2 = _tail(j["err"])
    done = code is not None
    if done and not j.get("reaped"):
        j["reaped"] = True
        j["ended"] = time.time()
        if j.get("timer"):
            j["timer"].cancel()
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
    # what an earlier run left: JOBS is empty after a restart, so those files stayed for good, with whatever the commands
    # printed (decision 602). 7 hours: a command runs 6 at most, and another copy of this script may still have it going
    jobdir = os.path.join(config_dir(), "jobs")
    for name in os.listdir(jobdir) if os.path.isdir(jobdir) else []:
        base, ext = os.path.splitext(name)
        if ext not in (".out", ".err") or base in JOBS:
            continue
        try:
            if now - os.path.getmtime(os.path.join(jobdir, name)) > 7 * 3600:
                os.remove(os.path.join(jobdir, name))
        except OSError:
            pass


def do_job(b):
    """A command that ran longer than the first wait: wait for it some more (up to 25 s a call), read it, or kill it."""
    jid = str(b.get("job") or "")
    j = JOBS.get(jid)
    if not j:
        raise Refused(404, f"no job {jid!r} (jobs are kept for an hour after they end, and not across a restart)")
    if b.get("kill"):
        _kill_tree(j["proc"])
        j["proc"].wait()
        j["killed"] = True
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
    print(f"run in {cwd}: {command}", flush=True)
    _sweep_jobs()
    import re
    # the phone names the job, so a request sent again after its answer was lost runs nothing twice (decision 269)
    jid = str(b.get("job") or "")
    if not re.fullmatch(r"j[0-9a-f]{6,24}", jid):
        jid = "j" + secrets.token_hex(3)
    with JOBS_LOCK:
        again = JOBS.get(jid)
    if again:
        if again["command"] != command:
            raise Refused(409, f"job id {jid} is already used by another command")
        end = time.time() + wait
        while again["proc"].poll() is None and time.time() < end:
            time.sleep(0.1)
        st = _job_state(jid, again)
        st["again"] = True
        return st
    jobdir = os.path.join(config_dir(), "jobs")
    os.makedirs(jobdir, exist_ok=True)
    outp, errp = os.path.join(jobdir, jid + ".out"), os.path.join(jobdir, jid + ".err")
    with open(outp, "wb") as fo, open(errp, "wb") as fe:
        proc = subprocess.Popen(command, shell=True, cwd=cwd, stdout=fo, stderr=fe, stdin=subprocess.DEVNULL, creationflags=0x08000000 if IS_WIN else 0, start_new_session=not IS_WIN)  # CREATE_NO_WINDOW
    with JOBS_LOCK:
        JOBS[jid] = {"proc": proc, "out": outp, "err": errp, "cwd": cwd, "command": command, "started": time.time(), "timeout": timeout}
    t = threading.Timer(timeout, _watchdog, (JOBS[jid],))
    t.daemon = True
    JOBS[jid]["timer"] = t
    t.start()
    end = time.time() + wait
    while proc.poll() is None and time.time() < end:
        time.sleep(0.1)
    return _job_state(jid, JOBS[jid])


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
            out = subprocess.run(["tasklist", "/v", "/fo", "csv"], capture_output=True, text=True, creationflags=0x08000000).stdout
            for row in list(csv.reader(io.StringIO(out)))[1:]:
                if len(row) >= 9:
                    procs.append({"name": row[0], "pid": int(row[1]), "title": row[8] if row[8] != "N/A" else ""})
        else:
            out = subprocess.run(["ps", "-eo", "pid=,comm=,args="], capture_output=True, text=True).stdout
            for line in out.splitlines():
                parts = line.strip().split(None, 2)
                if len(parts) >= 2:
                    procs.append({"pid": int(parts[0]), "name": parts[1], "title": (parts[2] if len(parts) > 2 else "")[:120]})
    except OSError:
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
        for hit in sorted(glob.glob(os.path.expanduser(p)))[:200]:
            d = os.path.isdir(hit)
            items = sum(len(fs) + len(ds) for _, ds, fs in os.walk(hit)) if d else 0
            found.append({"path": hit, "dir": d, "size": 0 if d else os.path.getsize(hit), "items": items})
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
        with urllib.request.urlopen(req, timeout=25) as r:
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
    r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", enc], capture_output=True, text=True, timeout=timeout, creationflags=0x08000000)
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
    except ImportError:
        pass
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


ROUTES = {"/list": do_list, "/stat": do_stat, "/read": do_read, "/search": do_search, "/write": do_write, "/exec": do_exec, "/job": do_job, "/jobs": do_jobs, "/preview": do_preview, "/screen": do_screen, "/ui": do_ui, "/input": do_input}


class Handler(BaseHTTPRequestHandler):
    server_version = "pc-files"

    def log_message(self, fmt, *a):
        pass

    def send(self, status, obj):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authed(self):
        h = self.headers.get("Authorization") or ""
        if not secrets.compare_digest(h.encode(), f"Bearer {secret}".encode()):
            time.sleep(0.5)  # slows guessing down
            self.send(401, {"error": "wrong secret"})
            return False
        return True

    def do_GET(self):
        if not self.authed():
            return
        if self.path.split("?")[0] == "/health":
            return self.send(200, {"app": "pc-files", "version": VERSION, "write": allow_write, "full": full, "dotfiles": dotfiles, "os": f"{platform.system()} {platform.release()}", "shell": "cmd" if IS_WIN else "sh", "host": socket.gethostname(), "folders": [{"name": n} for n in roots], "screen": screen_ways(), "ui": ui_ways()})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        if not self.authed():
            return
        fn = ROUTES.get(self.path.split("?")[0])
        if not fn:
            return self.send(404, {"error": "not found"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n > MAX_WRITE * 2:
                return self.send(413, {"error": "request too big"})
            b = json.loads(self.rfile.read(n) or b"{}")
            out = fn(b)
            if fn is do_write:
                print(f"saved {b.get('path')} ({out['size']} bytes)", flush=True)
            self.send(200, out)
        except Refused as e:
            self.send(e.status, {"error": str(e)})
        except (OSError, ValueError) as e:
            self.send(500, {"error": f"{type(e).__name__}: {e}"})


try:
    server = ThreadingHTTPServer((host, port), Handler)
except OSError as e:
    sys.exit(f"Could not listen on port {port}: {e}.\nIs it already running (auto start)? Then use --show-qr, or --stop first; or pick another --port.")
real_port = server.server_address[1]
_sweep_jobs()
if port_file:
    with open(port_file, "w") as f:
        f.write(str(real_port))
if from_config:
    os.makedirs(config_dir(), exist_ok=True)
    with open(PIDFILE, "w") as f:
        f.write(str(os.getpid()))
print(f"Sharing {', '.join(f'{n} ({r})' for n, r in roots.items())} – {'read and save' if allow_write else 'read-only'}")
if full:
    print("FULL CONTROL is on: the phone can reach every file and run commands on this computer as you.")
if not from_config:
    lan, ts = addresses(host, real_port)
    print_pairing(lan, secret, show_secret=not given, ts=ts)
    print("Ctrl+C stops sharing.", flush=True)
# served from a thread: on Windows Ctrl+C does not reach a server waiting for requests in the main thread
threading.Thread(target=server.serve_forever, daemon=True).start()
try:
    while True:
        time.sleep(0.5)
except KeyboardInterrupt:
    print("Stopped sharing.")
    server.shutdown()
