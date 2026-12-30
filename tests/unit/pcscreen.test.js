// Decision 539: the PC's screen, like computer use – the real scripts/pc-files.py (its test fake for the screen: a
// picture, and the actions written to a file), driven by the app's pc_screen tool
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, renameSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

vi.mock('../../src/api.js', () => ({
  httpRequest: async (url, { method = 'GET', headers = {}, body = null } = {}) => {
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, headers: {}, body: await r.text() };
  },
}));
vi.mock('../../src/sandbox.js', () => ({ cleanPath: (p) => p, looksText: () => true, bytesToText: (b) => new TextDecoder().decode(b), wsPut: () => '' }));

const { runPcTool, pcHealth, pcDefs, pcPrompt, findItem } = await import('../../src/pcfiles.js');
const { okName } = await import('../../src/device.js');
const { isWriteCall } = await import('../../src/planmode.js');
const { CC_TOOLS } = await import('../../src/cctools.js');

const SCRIPT = fileURLToPath(new URL('../../scripts/pc-files.py', import.meta.url));
const SECRET = 'screen-secret-1';
const procs = [];
// a real PNG (1280×720, one grey pixel stretched – only its header matters here)
const crc = (buf) => {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const png = (w, h) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc((w + 1) * h, 128))), chunk('IEND', Buffer.alloc(0))]);
};
async function start(args, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pcs-'));
  const portFile = join(dir, 'port');
  const p = spawn('python3', [SCRIPT, '--host', '127.0.0.1', '--port', '0', '--port-file', portFile, '--secret-stdin', '--no-qr', ...args], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PC_SCREEN_TOKEN_FILE: join(dir, 'no-token'), PC_FILES_TAILSCALE: '', ...env } });
  p.stdin.end(SECRET + '\n');
  let out = '';
  p.stdout.on('data', (d) => (out += d));
  p.stderr.on('data', (d) => (out += d));
  procs.push(p);
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 50));
  if (!existsSync(portFile)) throw new Error('pc-files.py did not start: ' + out);
  return `http://127.0.0.1:${readFileSync(portFile, 'utf8').trim()}`;
}

let fake;
const thing = (t, n, x, y, more = {}) => ({ t, n, x, y, w: 80, h: 20, v: '', s: '', ...more });
const UI = {
  window: 'notes.txt - Notepad',
  items: [thing('MenuItem', 'File', 30, 40), thing('MenuItem', 'Edit', 80, 40), thing('Text', 'Save', 500, 500), thing('Button', 'Save', 600, 700), thing('Button', "Don't save", 700, 700), thing('Button', 'Close tab', 10, 10), thing('Button', 'Close window', 20, 10), thing('Edit', 'File name:', 400, 600, { v: 'notes', s: 'has the focus' }), thing('Taskbar', 'File Explorer', 900, 1420)],
  cut: 0, ocr: false, why: '',
};
let pc;
let shareOnly;
beforeAll(async () => {
  fake = mkdtempSync(join(tmpdir(), 'pcs-fake-'));
  writeFileSync(join(fake, 'screen.png'), png(1280, 720));
  writeFileSync(join(fake, 'screen.json'), JSON.stringify({ screen_width: 2560, screen_height: 1440 }));
  writeFileSync(join(fake, 'ui.json'), JSON.stringify(UI));
  const url = await start(['--full'], { PC_FILES_SCREEN_FAKE: fake });
  const h = await pcHealth({ url, secret: SECRET });
  pc = { id: 'w', name: 'Desk', url, secret: SECRET, full: true, screen: h.screen, ui: h.ui, os: 'Windows 11' };
  const share = mkdtempSync(join(tmpdir(), 'pcs-share-'));
  shareOnly = { id: 's', name: 'Laptop', url: await start([share], { PC_FILES_SCREEN_FAKE: fake }), secret: SECRET };
}, 20000);
afterAll(() => procs.forEach((p) => p.kill()));

const ctx = (mode = 'auto', extra = {}) => ({ settings: { pcFiles: [pc] }, convId: 'c1', vision: true, phone: { mode: () => mode }, ...extra });
const inputs = () => (existsSync(join(fake, 'inputs.jsonl')) ? readFileSync(join(fake, 'inputs.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
globalThis.__ocmPcSettle = 0;

describe('pc_screen: the computer’s screen, like computer use', () => {
  it('is offered only for a full-control PC whose pc-files.py can see the screen; a shared-folders one says no screen', async () => {
    expect(pc.screen).toBe('fake');
    expect((await pcHealth(shareOnly)).screen).toBe('');
    expect(pcDefs([pc]).map((t) => t.function.name)).toContain('pc_screen');
    expect(pcDefs([{ ...pc, screen: '' }]).map((t) => t.function.name)).not.toContain('pc_screen');
    expect(pcPrompt([pc])).toContain('pc_screen sees and uses its screen');
    expect(CC_TOOLS.has ? CC_TOOLS.has('pc_screen') : CC_TOOLS.includes('pc_screen')).toBe(true);
    expect(isWriteCall('pc_screen', { action: 'screenshot' })).toBe(false);
    expect(isWriteCall('pc_screen', { action: 'click' })).toBe(true);
  });
  it('a screenshot comes back as a picture, with its size and the screen’s', async () => {
    const r = await runPcTool('pc_screen', { action: 'screenshot' }, ctx());
    expect(r.ok).toBe(true);
    expect(r.images[0].url).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(r.result).toContain('1280×720 (the screen is 2560×1440');
  });
  it('a click at a point of the picture lands on the same point of the screen, and a new screenshot follows', async () => {
    const before = inputs().length;
    const r = await runPcTool('pc_screen', { action: 'double_click', x: 100, y: 50 }, ctx());
    expect(r.images).toHaveLength(1);
    expect(inputs().slice(before)).toEqual([{ type: 'click', x: 201, y: 101, button: 'left', double: true }]);
    await runPcTool('pc_screen', { action: 'drag', x: 0, y: 0, x2: 639, y2: 359, screenshot: false }, ctx());
    await runPcTool('pc_screen', { action: 'type', text: 'hello', screenshot: false }, ctx());
    await runPcTool('pc_screen', { action: 'key', keys: 'ctrl+s', screenshot: false }, ctx());
    await runPcTool('pc_screen', { action: 'scroll', amount: -2, screenshot: false }, ctx());
    expect(inputs().slice(before + 1)).toEqual([{ type: 'drag', x: 1, y: 1, x2: 1279, y2: 719 }, { type: 'type', text: 'hello' }, { type: 'key', keys: 'ctrl+s' }, { type: 'scroll', dy: -2 }]);
    await expect(runPcTool('pc_screen', { action: 'click', x: 1400, y: 10 }, ctx())).rejects.toThrow(/outside the last screenshot \(1280×720\)/);
  });
  it('Review asks once per chat; a no does nothing; read-only allows screenshots only', async () => {
    const asked = [];
    const no = await runPcTool('pc_screen', { action: 'click', x: 5, y: 5 }, ctx('ask', { convId: 'c2', ask: async (q) => (asked.push(q), 'Not now') }));
    expect(no.ok).toBe(false);
    const ask = async (q, opts) => (asked.push(q), opts[0]);
    await runPcTool('pc_screen', { action: 'screenshot' }, ctx('ask', { convId: 'c3', ask })); // x and y are pixels in this chat's own look (decision 650)
    const before = inputs().length;
    await runPcTool('pc_screen', { action: 'click', x: 5, y: 5 }, ctx('ask', { convId: 'c3', ask }));
    await runPcTool('pc_screen', { action: 'click', x: 6, y: 6 }, ctx('ask', { convId: 'c3', ask }));
    expect(asked).toHaveLength(2); // c2 once (no), c3 once for the look and both clicks
    expect(asked[1]).toMatch(/see Desk's screen and use its mouse and keyboard for the rest of this chat/);
    expect(inputs().length - before).toBe(2);
    const ro = await runPcTool('pc_screen', { action: 'key', keys: 'enter' }, ctx('readonly'));
    expect(ro.ok).toBe(false);
    expect((await runPcTool('pc_screen', { action: 'screenshot' }, ctx('readonly'))).ok).toBe(true);
  });
  it('a model that cannot see pictures gets the screen described', async () => {
    const r = await runPcTool('pc_screen', { action: 'screenshot' }, ctx('auto', { vision: false, describeImages: async (imgs) => ({ text: `${imgs.length} picture: a desktop`, model: 'Vision' }) }));
    expect(r.images).toBeUndefined();
    expect(r.result).toContain('Described by Vision');
  });
  it('the PC refuses the screen without full control, and bad input', async () => {
    const r = await fetch(`${shareOnly.url}/screen`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: '{}' });
    expect(r.status).toBe(403);
    const bad = await fetch(`${pc.url}/input`, { method: 'POST', headers: { Authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ type: 'key', keys: '' }) });
    expect(bad.status).toBe(400);
    const anon = await fetch(`${pc.url}/screen`, { method: 'POST', body: '{}' });
    expect(anon.status).toBe(401);
  });
});

// decision 560: on Windows without the pc-screen helper the text went into the PowerShell script itself, where ’ ends a string too
describe('typing and keys through PowerShell', () => {
  // the script's own key and typing code, without its server
  const src = readFileSync(SCRIPT, 'utf8');
  const part = src.slice(src.indexOf('_VK = {'), src.indexOf('def _tool_input('));
  const py = (code) =>
    execFileSync('python3', ['-I', '-'], { encoding: 'utf8', input: `import base64, json\nclass Refused(Exception): pass\n_ORIGIN = [0, 0]\n_WIN_TYPES = ''\nout = []\n_ps = lambda s, timeout=30: out.append(s)\n${part}\n${code}\n` });
  it('text is passed as data, whatever quotes it has', () => {
    const script = JSON.parse(py(`_win_input({'text': "It’s 'done' (50%)"}, 'type', None, None)\nprint(json.dumps(out[0]))`));
    const line = script.trim().split('\n').at(-1);
    expect(line).not.toMatch(/[’]|done/);
    expect(Buffer.from(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/.exec(line)[1], 'base64').toString()).toBe("It’s 'done' {(}50{%}{)}");
  });
  it('a + at the end is the key', () => {
    expect(JSON.parse(py(`print(json.dumps([_keys(k) for k in ['+', 'ctrl++', 'ctrl+shift+t', 'ctrl + c', 'ctrl+-']]))`))).toEqual([['+'], ['ctrl', '+'], ['ctrl', 'shift', 't'], ['ctrl', 'c'], ['ctrl', '-']]);
    expect(py(`_win_input({'keys': 'ctrl++'}, 'key', None, None)\nprint('keybd_event(187,' in out[0], 'keybd_event(17,' in out[0])`).trim()).toBe('True True');
  });
});

// decision 561: found on a real PC – pc-screen's wheel counts the other way, so scrolling down went up; and max_width 0
// (full size) was taken as "not given"
describe('through the pc-screen helper', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  const def = (name) => {
    const i = src.indexOf(`def ${name}(`);
    return src.slice(i, src.indexOf('\ndef ', i));
  };
  const run = (code) =>
    JSON.parse(
      execFileSync('python3', ['-I', '-'], {
        encoding: 'utf8',
        input: `import base64, json, os, sys\nclass Refused(Exception): pass\nfull, SCREEN_FAKE, IS_WIN, asked = True, "", False, []\n_ORIGIN = [0, 0]\n_helper_token = lambda: "t"\n_keys = lambda k: k\nSCREEN, PILLOW, _shot_size = [3000, 2000], True, {}\n_png_size = lambda d: tuple(json.loads(d))\ndef _shrink(d, w):\n    asked.append(["shrink", w])\n    s = json.loads(d)\n\n    return (json.dumps([w, round(s[1] * w / s[0])]).encode() if PILLOW and s[0] > w else d), ""\ndef _helper(path, body):\n    asked.append([path, body])\n    return ("{}" if path == "/input" else json.dumps([round(n * body["scale"]) for n in SCREEN]).encode()), {}\n${def('do_input')}\n${def('_helper_shot')}\n${def('do_screen')}\n_o, sys.stdout = sys.stdout, sys.stderr\n${code}\n_o.write(json.dumps(asked))\n`,
      }),
    );
  it('scrolling down scrolls down; other actions go as they are', () => {
    expect(run("do_input({'type': 'scroll', 'dy': 3})\ndo_input({'type': 'scroll', 'dy': -2, 'x': 5, 'y': 6})\ndo_input({'type': 'move', 'x': 1, 'y': 2})")).toEqual([
      ['/input', { type: 'scroll', dy: -3 }],
      ['/input', { type: 'scroll', dy: 2, x: 5, y: 6 }],
      ['/input', { type: 'move', x: 1, y: 2 }],
    ]);
  });
  const looks = (code) => run(code).filter((a) => a[0] === '/shot').map((a) => Math.round(a[1].scale * 1000) / 1000);
  it('asks for the small picture once the size is known, and for the full one again when the screen changed', () => {
    expect(looks('do_screen({})\ndo_screen({})\ndo_screen({})')).toEqual([1, 0.427, 0.427]);
    // a new resolution: its size is learnt again, and what is told to the phone is the new one
    expect(looks('do_screen({})\nSCREEN[:] = [1920, 1080]\nr = do_screen({})\nassert (r["screen_width"], r["screen_height"], r["width"]) == (1920, 1080, 1280), r\ndo_screen({})')).toEqual([1, 0.427, 1, 0.667]);
  });
  it('without Pillow the first picture is small as well', () => {
    expect(looks('PILLOW = False\nr = do_screen({})\nassert (r["width"], r["screen_width"]) == (1280, 3000), r\ndo_screen({})')).toEqual([1, 0.427, 0.427]);
  });
  it('max_width 0 is the full size', () => {
    const widths = (b) => run(`do_screen(${b})`).filter((a) => a[0] === 'shrink').map((a) => a[1]);
    expect(widths("{'max_width': 0}")).toEqual([]);
    expect(widths('{}')).toEqual([1280]);
    expect(widths("{'max_width': 800}")).toEqual([800]);
  });
});

// decision 569: a look as text, clicks by name, several actions in one call – a picture each time was the slow part
describe('the window as text', () => {
  const run = (args, c = ctx()) => runPcTool('pc_screen', args, c);
  it('read lists what is in the window, numbered; no picture, no question in read-only', async () => {
    const r = await run({ action: 'read' }, ctx('readonly', { convId: 'r1' }));
    expect(r.ok).toBe(true);
    expect(r.images).toBeUndefined();
    expect(r.result).toContain('"notes.txt - Notepad"');
    expect(r.result).toContain('[4] Button "Save"');
    expect(r.result).toContain('[8] Edit "File name:" = "notes" (has the focus)');
  });
  it('a click by its words or number goes to its place on the desktop, and the next look is text again', async () => {
    const before = inputs().length;
    await run({ action: 'read' }, ctx('auto', { convId: 'r2' }));
    const r = await run({ action: 'click', target: 'save' }, ctx('auto', { convId: 'r2' }));
    expect(r.images).toBeUndefined();
    expect(r.result).toMatch(/^click at Button "Save"\./);
    await run({ action: 'click', element: 1, look: 'none' }, ctx('auto', { convId: 'r2' }));
    expect(inputs().slice(before).map((i) => [i.x, i.y])).toEqual([[600, 700], [30, 40]]);
    // another chat's numbers are not this one's (decision 650)
    await expect(run({ action: 'click', element: 1, look: 'none' }, ctx('auto', { convId: 'r9' }))).rejects.toThrow('no element 1');
  });
  it('the phone left home, so the look came over the other address: its numbers and pixels still count (decision 712)', async () => {
    const before = inputs().length;
    const home = 'http://127.0.0.1:9'; // nobody answers there now
    const away = { ...pc, id: 'pc-away', url: home, urls: [home, pc.url] };
    const c = (convId) => ctx('auto', { convId, settings: { pcFiles: [away] } });
    await run({ action: 'read' }, c('r3'));
    expect(away.url).toBe(pc.url);
    await run({ action: 'click', element: 1, look: 'none' }, c('r3'));
    away.url = home;
    await run({ action: 'screenshot' }, c('r4'));
    await run({ action: 'click', x: 100, y: 50, look: 'none' }, c('r4'));
    expect(inputs().slice(before).map((i) => [i.x, i.y])).toEqual([[30, 40], [201, 101]]);
  });
  it('steps run in order in one call and stop at the first that fails', async () => {
    const before = inputs().length;
    const r = await run({ steps: [{ action: 'click', target: 'File' }, { action: 'type', target: 'File name', text: 'a.txt' }, { action: 'key', keys: 'enter' }], look: 'none' });
    expect(r.ok).toBe(true);
    expect(inputs().slice(before).map((i) => i.type)).toEqual(['click', 'click', 'type', 'key']);
    globalThis.__ocmPcFind = 0;
    const bad = await run({ steps: [{ action: 'click', target: 'Edit' }, { action: 'click', target: 'Print' }, { action: 'key', keys: 'enter' }], look: 'text' });
    expect(bad.ok).toBe(false);
    expect(bad.result).toMatch(/Step 2 \(click\) failed, the rest was not done: "Print" is not in the window/);
    expect(inputs().slice(before + 4).map((i) => i.type)).toEqual(['click']);
  });
  it('steps ask in Review and are refused in read-only when one of them does something', async () => {
    const steps = [{ action: 'wait', seconds: 0 }, { action: 'key', keys: 'enter' }];
    expect((await run({ steps }, ctx('readonly'))).ok).toBe(false);
    expect((await run({ steps }, ctx('ask', { convId: 'r9', ask: async () => 'Not now' }))).ok).toBe(false);
    expect(isWriteCall('pc_screen', { steps })).toBe(true);
    expect(isWriteCall('pc_screen', { action: 'read' })).toBe(false);
  });
  it('wait with target: until the words are there, or gone; says so when they do not', async () => {
    globalThis.__ocmPcPoll = 30;
    const ui = join(fake, 'ui.json');
    // swapped in one go: the stand-in reads it every 30 ms and would now and then meet an empty file
    const set = (items) => {
      writeFileSync(ui + '.new', JSON.stringify({ ...UI, items }));
      renameSync(ui + '.new', ui);
    };
    try {
      setTimeout(() => set([...UI.items, thing('Text', 'Download complete', 9, 9)]), 200);
      const r = await run({ action: 'wait', target: 'download complete', look: 'none' }, ctx('readonly', { convId: 'w1' }));
      expect(r.result).toMatch(/"download complete" is there \(after \d+ s\)/);
      setTimeout(() => set(UI.items), 200);
      expect((await run({ action: 'wait', target: 'download complete', gone: true, look: 'none' })).result).toMatch(/is gone/);
      const bad = await run({ steps: [{ action: 'wait', target: 'Never', seconds: 1 }, { action: 'key', keys: 'enter' }], look: 'none' });
      expect(bad.ok).toBe(false);
      expect(bad.result).toMatch(/Step 1 \(wait\) failed, the rest was not done: "Never" did not come up after 1 s/);
    } finally {
      set(UI.items);
    }
  });
  it('a number is one of the look that was shown, not of a look the app took meanwhile to find a word (decision 712)', async () => {
    const ui = join(fake, 'ui.json');
    const set = (items) => {
      writeFileSync(ui + '.new', JSON.stringify({ ...UI, items }));
      renameSync(ui + '.new', ui);
    };
    const c = ctx('auto', { convId: 'n1' });
    try {
      expect((await run({ action: 'read' }, c)).result).toContain('[2] MenuItem "Edit"');
      set([thing('Button', 'Delete all', 1, 1), ...UI.items]); // the window has one thing more at its top now
      const before = inputs().length;
      await run({ steps: [{ action: 'click', target: 'File' }, { action: 'click', element: 2 }], look: 'none' }, c);
      await run({ action: 'click', element: 1, look: 'none' }, c);
      expect(inputs().slice(before).map((i) => i.x)).toEqual([30, 80, 30]); // File, Edit, File – not “Delete all”
      // numbers that are said because a word fits several are those of that look
      await expect(run({ action: 'click', target: 'close' }, c)).rejects.toThrow(/\[7\] Button "Close tab"; \[8\] Button "Close window"/);
      await run({ action: 'click', element: 7, look: 'none' }, c);
      expect(inputs().at(-1).x).toBe(10);
      // …and only those: 1 was “File” in the last read, and is “Delete all” in this look, which was not said
      await expect(run({ action: 'click', element: 1, look: 'none' }, c)).rejects.toThrow('There is no element 1 in the last read (2 in it)');
    } finally {
      set(UI.items);
    }
  });
  it('Stop during the look that finds a click by word: nothing is clicked or typed any more (decision 712)', async () => {
    const stop = new AbortController();
    const was = globalThis.__ocmPcHttp;
    globalThis.__ocmPcHttp = async (url, { method = 'GET', headers = {}, body = null } = {}) => {
      const a = await fetch(url, { method, headers, body });
      const text = await a.text();
      if (url.endsWith('/ui')) stop.abort();
      return { status: a.status, headers: {}, body: text };
    };
    const before = inputs().length;
    try {
      await expect(run({ action: 'type', target: 'File name', text: 'a.txt', look: 'none' }, ctx('auto', { convId: 'stop1', signal: stop.signal }))).rejects.toThrow(/Stopped/);
      expect(inputs()).toHaveLength(before);
    } finally {
      globalThis.__ocmPcHttp = was;
    }
  });
  it('the OK for a screen is for that computer, not for the next one of the same name (decision 712)', async () => {
    const kept = [];
    let asked = 0;
    const c = (id) => ctx('ask', { convId: 'same-name', settings: { pcFiles: [{ ...pc, id }] }, deviceOks: { has: (w) => kept.includes(w), add: (w) => kept.push(w) }, ask: async () => (asked++, 'Allow for this chat') });
    await run({ action: 'read' }, c('pc_1'));
    await run({ action: 'read' }, c('pc_1'));
    expect(asked).toBe(1);
    await run({ action: 'read' }, c('pc_2'));
    expect(asked).toBe(2);
    expect(kept.map(okName)).toEqual([`screen of ${pc.name}`, `screen of ${pc.name}`]); // what 🔓 shows
    const no = await run({ action: 'read' }, { ...c('pc_3'), ask: async () => 'Not now' });
    expect(no.display.path).toBe(`screen of ${pc.name}`);
  });
  it('words that fit several are asked about; a button wins over a text, the window over the taskbar', () => {
    expect(findItem(UI.items, 'close').many).toHaveLength(2);
    expect(findItem(UI.items, 'file').item.x).toBe(30);
    expect(findItem(UI.items, 'explorer').item.t).toBe('Taskbar');
  });
  it('a PC that cannot read its screen is offered pictures only', async () => {
    const old = { ...pc, ui: '' };
    const d = pcDefs([old]).find((x) => x.function.name === 'pc_screen').function;
    expect(d.parameters.properties.action.enum).not.toContain('read');
    expect(d.parameters.properties.steps).toBeUndefined();
    const r = await run({ action: 'read' }, { ...ctx(), settings: { pcFiles: [old] } });
    expect(r.result).toContain('version 8');
  });
});

// the kept PowerShell itself (PWSH=<path to pwsh> to run it): the scripts are Windows' own, the way they are run is not
describe.runIf(process.env.PWSH)('one PowerShell kept running', () => {
  it('answers many scripts from one process, says an error, and is started again when it died', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    const part = src.slice(src.indexOf('_PS_HOST = '), src.indexOf('def _ps_once('));
    const types = src.slice(src.indexOf('_WIN_TYPES = '), src.indexOf('def _win_shot('));
    const ui = src.slice(src.indexOf('_WIN_UI = '), src.indexOf('def do_ui('));
    const out = execFileSync('python3', ['-I', '-'], {
      encoding: 'utf8',
      env: process.env,
      input: `import base64, json, os, secrets, socket, subprocess, sys, threading, time
IS_WIN = False
class Refused(Exception): pass
_ps_once = lambda s, t: 'once'
${part}
${types}
${ui}
_o = _ps_open
_ps_open = lambda: _o(os.environ['PWSH'])
r = [_ps('$PID'), _ps('$PID'), _ps('"caf\u00e9 \u2019"; 1..2')]
try: _ps('throw "no such thing"')
except Refused as e: r.append(str(e.args))
_ps_kept['proc'].kill(); _ps_kept['proc'].wait()
r.append(_ps('$PID'))
for s in (_WIN_TYPES, _WIN_UI.replace('ASK_OCR', '$true')):
    b = base64.b64encode(s.encode()).decode()
    r.append(_ps("$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b + "')), [ref]$null, [ref]$e); $e.Count"))
t = time.time()
for _ in range(50): _ps('1')
r.append((time.time() - t) * 20)
p = _ps_kept['proc']; _ps_kept['sock'].shutdown(2); p.wait(5)
_ps_drop()
_ps_kept['not_before'] = time.time() + 60
r.append(_ps('1'))
print(json.dumps(r))`,
    });
    const r = JSON.parse(out);
    expect(r[1]).toBe(r[0]);
    expect(r[2]).toBe('caf\u00e9 \u2019\n1\n2');
    expect(r[3]).toContain('no such thing');
    expect(r[4]).not.toBe(r[0]);
    expect(r.slice(5, 7)).toEqual(['0', '0']); // both Windows scripts parse
    console.log(`one script: ${r[7].toFixed(1)} ms`);
    expect(r[8]).toBe('once');
  }, 60000);
});
