// Decision 765: what pc-files.py writes and reads on a real Windows PC (played here: single functions of the script, with Windows' own programs
// left out), and paths with a space in the auto start of Linux. Encodings are the ones Windows uses: Windows Script Host takes a .vbs for
// UTF-16 when it has the mark, else for the ANSI code page; Windows PowerShell 5.1 takes a .ps1 for UTF-8 only with the mark.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = process.env.PCFILES || join(import.meta.dirname, '../../scripts/pc-files.py');
const HEAD = `
import ast, json, os, sys, types
src = open(sys.argv[1], encoding="utf-8").read()
def take(names, **having):
    """These functions and constants of the script, alone."""
    ns = {"__name__": "part", **having}
    for n in ("os", "sys", "time", "subprocess", "shutil", "re"):
        ns.setdefault(n, __import__(n))
    for x in ast.parse(src).body:
        if getattr(x, "name", None) in names or isinstance(x, ast.Assign) and getattr(x.targets[0], "id", None) in names:
            exec(compile(ast.Module([x], []), "pc-files.py", "exec"), ns)
    return ns
def windows_reads(path, bare="cp1252"):
    d = open(path, "rb").read()
    return d.decode("utf-16") if d[:2] == b"\\xff\\xfe" else d.decode("utf-8-sig") if d[:3] == b"\\xef\\xbb\\xbf" else d.decode(bare)
def fake(run=None):
    """subprocess without starting anything"""
    s = types.SimpleNamespace(run=run or (lambda *a, **k: types.SimpleNamespace(returncode=0, stdout="", stderr="")), Popen=lambda *a, **k: None, DEVNULL=-3, PIPE=-1)
    return s
say = lambda x: print(json.dumps(x))
`;
let dir;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'pcwin-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const py = (code) => JSON.parse(execFileSync('python3', ['-c', HEAD + code, SCRIPT, dir], { encoding: 'utf8', env: { ...process.env, PYTHONUTF8: '1' } }).trim().split('\n').pop());

const AUTOSTART = `
d, name, win = sys.argv[2], NAME, WIN
home = os.path.join(d, name); os.makedirs(home)
mine = os.path.join(home, "pc-files.py"); open(mine, "w").close()
ns = take(["install_autostart"], IS_WIN=win, __file__=mine, SCRIPT_COPY=mine, LOGFILE=os.path.join(home, "pc.log"), SERVICE="chronicle-pc-files", subprocess=fake(),
          background_python=lambda: os.path.join(home, "pythonw.exe"), autostart_paths=lambda: os.path.join(home, "at", "chronicle-pc-files.vbs"))
os.environ["HOME"] = home
`;
describe('the auto start', () => {
  // how Python writes a file that is given no encoding: the code page, or UTF-8 (Python 3.15, or PYTHONUTF8 set)
  it.each([['José Müller', 'utf-8'], ['José Müller', 'cp1252'], ['Łukasz 山田', 'cp1252'], ['Alex', 'cp1252']])('Windows, a user named %s (Python writes %s): Windows reads the path of the file as it is', (name, code) => {
    const r = py(`${AUTOSTART.replace('NAME', JSON.stringify(name)).replace('WIN', 'True')}
ns["open"] = lambda p, mode="r", encoding=None, **k: open(p, mode, encoding=encoding or "${code}", **k)
ns["install_autostart"]()
t = windows_reads(os.path.join(home, "at", "chronicle-pc-files.vbs"))
say([t.count("\\r\\n"), t.count("\\n"), '""' + mine + '""' in t, '""' + ns["background_python"]() + '""' in t, t.startswith('CreateObject("WScript.Shell").Run "')])
`);
    expect(r).toEqual([1, 1, true, true, true]);
  });

  it('Windows, a path in plain letters: the file stays the plain one it was up to version 14, byte for byte but for one line end', () => {
    const r = py(`${AUTOSTART.replace('NAME', '"Alex"').replace('WIN', 'True')}
ns["install_autostart"]()
raw = open(os.path.join(home, "at", "chronicle-pc-files.vbs"), "rb").read()
was = 'CreateObject("WScript.Shell").Run "' + " ".join('""' + c + '""' for c in [ns["background_python"](), mine, "--from-config", "--log", ns["LOGFILE"]]) + '", 0, False\\r\\n'
say(raw == was.encode("ascii"))
`);
    expect(r).toBe(true);
  });

  it('Linux: a $, a backslash and a quote in the path are part of it too', () => {
    for (const which of ['lambda n: "/bin/" + n', 'lambda n: None']) {
      const r = py(String.raw`${AUTOSTART.replace('NAME', () => String.raw`'a \${HOME} b\\n q"x \x60 $c ${which.length}'`).replace('WIN', 'False')}
import re
ns["shutil"] = types.SimpleNamespace(which=${which}, copyfile=None)
ns["install_autostart"]()
unit = bool(ns["shutil"].which("x"))
f = os.path.join(home, "at", "chronicle-pc-files.vbs") if unit else os.path.join(home, ".config/autostart/chronicle-pc-files.desktop")
line = [l for l in open(f) if l.startswith("Exec")][0].split("=", 1)[1].strip().replace("%%", "%")
if not unit:
    line = line.replace("\\\\", "\\")  # the file format's own escape comes before the quoting
words = [m[1] for m in re.finditer(r'"((?:[^"\\]|\\.)*)"', line)]
bare = [] if unit else [w for w in words if re.search(r"(?<!\\)[$\x60]", w)]
words = [re.sub(r"\\(.)", r"\1", w) for w in words]
if unit:  # systemd: $$ is one $, but not in the program's own path
    bare = [w for w in words[1:] if "$" in w.replace("$$", "")]
    words = words[:1] + [w.replace("$$", "$") for w in words[1:]]
say([bare, words == [ns["background_python"](), mine, "--from-config", "--log", ns["LOGFILE"]]])
`);
      expect(r).toEqual([[], true]);
    }
  });

  it('a Mac: & in the path (R&D) leaves the file one that launchd can read', () => {
    const r = py(`${AUTOSTART.replace('NAME', '"R&D <1>"').replace('WIN', 'False')}
import plistlib
ns["sys"] = types.SimpleNamespace(platform="darwin")
ns["install_autostart"]()
say(plistlib.load(open(os.path.join(home, "at", "chronicle-pc-files.vbs"), "rb"))["ProgramArguments"] == [ns["background_python"](), mine, "--from-config", "--log", ns["LOGFILE"]])
`);
    expect(r).toBe(true);
  });

  it('Linux: a space or a % in the path is part of the path, for systemd and for the desktop', () => {
    for (const which of ['lambda n: "/bin/" + n', 'lambda n: None']) {
      const r = py(`${AUTOSTART.replace('NAME', `"My 100% Python ${which.length}"`).replace('WIN', 'False')}
import shlex
ns["shutil"] = types.SimpleNamespace(which=${which}, copyfile=None)
ns["install_autostart"]()
f = os.path.join(home, "at", "chronicle-pc-files.vbs") if ns["shutil"].which("x") else os.path.join(home, ".config/autostart/chronicle-pc-files.desktop")
line = [l for l in open(f) if l.startswith("Exec")][0].split("=", 1)[1]
say([[w.replace("%%", "%") for w in shlex.split(line)] == [ns["background_python"](), mine, "--from-config", "--log", ns["LOGFILE"]], line.replace("%%", "").count("%")])
`);
      expect(r).toEqual([true, 0]);
    }
  });
});

describe('the start with Windows, before anyone signs in (--setup)', () => {
  it('boot.ps1 and its task: José, O\'Neil, O’Neil and & in a path are what they are', () => {
    const r = py(`
import xml.etree.ElementTree as ET
d = os.path.join(sys.argv[2], "José O'Neil O’Neil & Co"); os.makedirs(d)
os.environ.update(APPDATA=d, USERPROFILE=d)
kept = {}
def run(cmd, **k):
    if "/xml" in cmd:
        kept["xml"] = open(cmd[cmd.index("/xml") + 1], "rb").read().decode("utf-16")
    return types.SimpleNamespace(returncode=0, stdout="", stderr="")
ns = take(["_ps_quoted", "_extras_boot_on", "_BOOT_PS1", "_BOOT_TASK_XML"], config_dir=lambda: d, load_config=lambda: {"port": 8766}, _setup_console_python=lambda: d + "/python.exe", _sid=lambda: "S-1-5-21-1", BOOT_TASK="t", subprocess=fake(run),
          _ps_admin=lambda *a, **k: None)
try:
    ns["_extras_boot_on"]()
except NameError as e:
    if "xml" not in kept: raise
t = windows_reads(os.path.join(d, "boot.ps1"))
value = lambda n: [l for l in t.splitlines() if l.replace(" ", "").startswith(n + "=")][0].split("=", 1)[1].strip()
values = [value(n) for n in ("$dir", "$py", "$env:APPDATA", "$env:USERPROFILE")]
args = [x.text for x in ET.fromstring(kept["xml"].split("?>", 1)[-1].strip()).iter() if x.tag.endswith("Arguments")][0]
import re
one = lambda v: re.sub("(['\\u2018-\\u201b])\\\\1", "\\0", v[1:-1])  # to PowerShell all five of these end a '…', and two are one
say([[len(re.findall("['\\u2018-\\u201b]", one(v))) for v in values], [v[1:-1].replace("''", "'").replace("’’", "’").replace(d, "D") for v in values], args.endswith(f'-File "{os.path.join(d, "boot.ps1")}"')])
`);
    expect(r).toEqual([[0, 0, 0, 0], ['D', 'D/python.exe', 'D', 'D'], true]);
  });

  it('who is signed in: a name written in the old code page of the console does not lose the number behind it', () => {
    const r = py(`
import subprocess
real = subprocess.run
def run(cmd, **k):
    k.pop("creationflags", None)
    return real([sys.executable, "-c", r"import sys; sys.stdout.buffer.write(b'\\"desk\\\\j\\x81rgen\\",\\"S-1-5-21-7-1001\\"\\r\\n')"], **{**k, "encoding": "cp1252"})
ns = take(["_sid"], subprocess=types.SimpleNamespace(run=run))
say(ns["_sid"]())
`);
    expect(r).toBe('S-1-5-21-7-1001');
  });

  it('“cancelled” at the Administrator prompt, said in the old code page: the setup window hears a no, not a crash that leaves it waiting', () => {
    const r = py(`
import subprocess
real, asked = subprocess.run, []
def run(cmd, **k):
    asked.append(cmd[-1])
    k.pop("creationflags", None)
    return real([sys.executable, "-c", r"import sys; sys.stderr.buffer.write(b'Der Vorgang wurde nicht ausgef\x81hrt'); sys.exit(1)"], **{**k, "encoding": "cp1252"})
ns = take(["_ps_quoted", "_extras_elevated"], IS_WIN=True, __file__="x", _setup_console_python=lambda: "py", subprocess=types.SimpleNamespace(run=run))
say([ns["_extras_elevated"]({"boot": True}), asked[0].split("; ", 1)[1]])
`);
    expect(r).toEqual([1, 'if (-not $p) { exit 1 }; exit $p.ExitCode']); // cancelled there is no $p, and PowerShell ends with 0 after "exit $p.ExitCode" (tried)
  });
});

describe('the new file gets its place', () => {
  it.each(['.bak', ''])('a virus scanner that holds the file ending in new%s for a moment only makes it wait', (held) => {
    const r = py(`
import hashlib
d = sys.argv[2]; path = os.path.join(d, "pc-files.py"); tmp = path + ".new"
open(path, "w").write("old"); open(tmp, "w").write("new")
tries = []
def replace(a, b, real=os.replace):
    if a.endswith(".new${held}") and len(tries) < 3:
        tries.append(a)
        raise PermissionError(13, "The process cannot access the file because it is being used by another process", a)
    return real(a, b)
os.replace = replace
def write(p, data):
    with open(p, "wb") as f: f.write(data)
ns = take(["put_new"], IS_WIN=True, may_replace=lambda *a: "", script_sha=lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest(), write_script=write, like_the_old=lambda *a: None,
          _remove=lambda p: os.path.exists(p) and os.remove(p), time=types.SimpleNamespace(sleep=lambda s: None))
say([ns["put_new"](tmp, path, ns["script_sha"](tmp), []), open(path).read(), open(path + ".before-update").read() if os.path.exists(path + ".before-update") else None, sorted(os.listdir(d)), len(tries)])
`);
    expect(r).toEqual(['', 'new', 'old', ['pc-files.py', 'pc-files.py.before-update'], 3]);
  });
});

describe('"Check a backup" on the PC', () => {
  it('sees a key inside the command or address of an MCP server, and none in what the app leaves of it (762)', async () => {
    const { withoutKeysIn } = await import('../../src/secretsout.js');
    const key = 'ntn' + '_4f9Kq27Zx81mB3';
    const held = [
      `NOTION_TOKEN='${key}' npx -y notion-mcp`, `WEATHER_API_KEY=${key} npx weather`, `npx weather --api-key ${key}`, `npx weather '--api-key' '${key}'`, `npx x --header 'Authorization: Bearer ${key}'`,
      `OPENAPI_MCP_HEADERS='{"Authorization": "Bearer ${key}"}' npx notion`, `sh -c 'API_KEY=${key} npx x'`, `https://mcp.example.com/sse?api_key=${key}`, `https://alex:${key}@example.com/mcp`,
    ];
    const none = ['npx -y @example/files /root/work', 'uvx git+ssh://git@example.com/a/b', 'npx x --auth none', 'npx x --max-tokens 100000', 'npx token-counter --port 8080', 'npx x --token "$MY_TOKEN"', 'https://example.com/mcp', 'npx x --key-file ./a.pem', 'npx monkey-mcp', 'npx x --auth oauth2'];
    const py = `${HEAD}
print(json.dumps([take(["MCP_KEY", "_holds_keys", "KEY_FIELDS"])["_holds_keys"]({"mcpServers": [{"command": x}, {"url": None}, 5]}) for x in json.loads(sys.argv[2])]))`;
    const says = (l) => JSON.parse(execFileSync('python3', ['-c', py, SCRIPT, JSON.stringify(l)]).toString());
    const all = says([...held, ...held.map(withoutKeysIn), ...none]);
    expect([...held, ...held.map(withoutKeysIn), ...none].filter((x, i) => all[i] !== i < held.length)).toEqual([]);
  });
});
