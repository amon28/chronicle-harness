// Decision 539: the PC's screen, like computer use – the real scripts/pc-files.py (its test fake for the screen: a
// picture, and the actions written to a file), driven by the app's pc_screen tool
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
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

const { runPcTool, pcHealth, pcDefs, pcPrompt } = await import('../../src/pcfiles.js');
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
let pc;
let shareOnly;
beforeAll(async () => {
  fake = mkdtempSync(join(tmpdir(), 'pcs-fake-'));
  writeFileSync(join(fake, 'screen.png'), png(1280, 720));
  writeFileSync(join(fake, 'screen.json'), JSON.stringify({ screen_width: 2560, screen_height: 1440 }));
  const url = await start(['--full'], { PC_FILES_SCREEN_FAKE: fake });
  const h = await pcHealth({ url, secret: SECRET });
  pc = { id: 'w', name: 'Desk', url, secret: SECRET, full: true, screen: h.screen, os: 'Windows 11' };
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
    const before = inputs().length;
    await runPcTool('pc_screen', { action: 'click', x: 5, y: 5 }, ctx('ask', { convId: 'c3', ask }));
    await runPcTool('pc_screen', { action: 'click', x: 6, y: 6 }, ctx('ask', { convId: 'c3', ask }));
    expect(asked).toHaveLength(2); // c2 once (no), c3 once for both clicks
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
