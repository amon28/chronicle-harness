// grep_files must not freeze the app: a pattern that can run away is searched for in a worker with a time limit, and
// finds exactly what the search on the page finds.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Worker as NodeWorker } from 'node:worker_threads';
import { grepFiles, seenState } from '../../src/codeedit.js';
import { canRunAway, grepWithLimit } from '../../src/greplimit.js';
import { runCodeTool, writeFileTool } from '../../src/codetools.js';
import { bytesToText, looksText } from '../../src/sandbox.js';

// the browser's Worker, played by a thread of node that runs the real src/grep.worker.js
const FILE = new URL('../../src/grep.worker.js', import.meta.url).href;
const started = [];
class PageWorker {
  constructor(url) {
    this.url = String(url);
    this.ended = false;
    this.asked = 0;
    this.t = new NodeWorker(
      `const { parentPort } = require('node:worker_threads');
       globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
       import(${JSON.stringify(FILE)}).then(() => parentPort.on('message', (data) => self.onmessage({ data })));`,
      { eval: true },
    );
    this.t.on('message', (data) => this.ended || this.onmessage?.({ data }));
    this.t.on('error', (e) => this.ended || this.onerror?.(e));
    started.push(this);
  }
  postMessage(m, transfer) {
    this.asked++;
    this.t.postMessage(m, transfer);
  }
  terminate() {
    this.ended = true;
    this.t.terminate();
  }
}

const enc = (s) => new TextEncoder().encode(s);
const space = (files) => ({ id: 'w' + Math.random(), files: Object.fromEntries(Object.entries(files).map(([p, s], i) => [p, { data: typeof s === 'string' ? enc(s) : s, mtime: 100 - (i % 7) }])) });
const parts = (w) => {
  const bytesOf = (p) => (looksText(w.files[p].data) ? w.files[p].data : null);
  return [Object.entries(w.files).map(([path, f]) => ({ path, size: f.data.byteLength, mtime: f.mtime })), bytesOf, (p) => (bytesOf(p) ? bytesToText(bytesOf(p)) : null)];
};
const EVIL = 'import.*from.*react';
const LONG = 'import from '.repeat(3334); // 40,000 characters on one line

beforeEach(() => {
  started.length = 0;
  globalThis.Worker = PageWorker;
});
afterEach(() => {
  for (const w of started) w.terminate();
  delete globalThis.Worker;
});

describe('a file search with a time limit', () => {
  it('knows which patterns could run away: those that repeat something', () => {
    for (const p of [EVIL, '(a+)+$', '\\w+', 'x{2,}', 'a?a?a?', '\\(?\\(?x']) expect(canRunAway({ pattern: p }), p).toBe(true);
    for (const p of ['TODO', 'foo|bar', '^import ', '(?:get|set)Name', '\\bx\\b', '[abc]d']) expect(canRunAway({ pattern: p }), p).toBe(false);
    expect(canRunAway({ pattern: '(a+)+$', literal: true })).toBe(false);
  });

  it('the pattern that froze the app: the file it hangs on is left out after 5 s and named, the rest is found, and the page answers meanwhile', async () => {
    const w = space({ 'a.js': 'import a from "react";\n', 'b.min.js': LONG, 'c.js': 'import x from "react";\n' });
    let last = performance.now();
    let gap = 0;
    const beat = setInterval(() => ((gap = Math.max(gap, performance.now() - last)), (last = performance.now())), 10);
    const t = performance.now();
    const r = await runCodeTool('grep_files', { pattern: EVIL }, {}, w);
    const took = performance.now() - t;
    clearInterval(beat);
    expect(r.result).toMatch(/^a\.js\n {2}1: import a from "react";\n\nc\.js\n {2}1: import x from "react";\n\n2 matches in 2 files\.\n\(not searched: b\.min\.js – this pattern takes too long on its long lines/);
    expect(took).toBeGreaterThan(4500);
    expect(took).toBeLessThan(9000);
    expect(gap).toBeLessThan(1500); // a busy machine; without the worker the page is held for the whole search
    expect(started).toHaveLength(2); // the second for what came after
    expect(started.every((x) => x.ended)).toBe(true);
    expect(seenState(w, 'b.min.js')).toBe('unseen');
  }, 20000);

  it('many such files: the first gets the whole time, the next two a fifth of it, the others are left out at once', async () => {
    const files = Object.fromEntries([1, 2, 3, 4, 5].map((i) => [`dist/${i}.min.js`, LONG]));
    const w = space({ ...files, 'dist/pic.png': new Uint8Array([1, 0, 2]), 'src/z.js': 'import x from "react";\n' });
    const t = performance.now();
    const r = await grepWithLimit(...parts(w), { pattern: EVIL }, { limitMs: 1500 });
    expect(performance.now() - t).toBeLessThan(6000);
    expect(started.map((x) => x.asked)).toEqual([1, 1, 1, 1]);
    expect(r).toMatchObject({ files: 1, searched: 1, binary: 1, slow: [1, 2, 3, 4, 5].map((i) => `dist/${i}.min.js`) });
    expect(r.hits.map((h) => h.path)).toEqual(['src/z.js']);
    const { formatGrep } = await import('../../src/codeedit.js');
    expect(formatGrep(r, EVIL)).toMatch(/1 match in 1 file\.\n\(not searched: dist\/1\.min\.js, dist\/2\.min\.js, dist\/3\.min\.js and 2 more – this pattern/);
    // nothing but such a file: "no match" must not read as "it is not there"
    const only = await grepWithLimit(...parts(w), { pattern: EVIL, glob: 'dist/1*' }, { limitMs: 300 });
    expect(formatGrep(only, EVIL)).toMatch(/^No match for .* in 0 files\.\n\(not searched: dist\/1\.min\.js –/);
  }, 20000);

  it('after a file it hung on, ordinary files still get the whole time', async () => {
    // some 0.7 s of honest work in one piece, by lines too short to hang on; a fifth of the limit would not be enough for it
    const line = 'import from '.repeat(160) + '\n';
    let n = 20;
    const t = performance.now();
    for (let i = 0; i < n; i++) new RegExp(EVIL + i).test(line);
    n = Math.ceil((n * 700) / (performance.now() - t));
    const w = space({ 'a.min.js': LONG, 'b.js': line.repeat(n) + 'import x from "react";\n' });
    const r = await grepWithLimit(...parts(w), { pattern: EVIL }, { limitMs: 2500 });
    expect(r).toMatchObject({ files: 1, slow: ['a.min.js'] });
  }, 20000);

  it('a pattern that hangs on ordinary lines is an error that says how to go on and between which files it was', async () => {
    const w = space({ 'a.js': 'x\n', 'b.js': 'a'.repeat(60) + '!\n', 'c.js': 'x\n' });
    await expect(grepWithLimit(...parts(w), { pattern: '(a+)+$' }, { limitMs: 1000 })).rejects.toThrow(/takes too long \(over 1 s, between a\.js and c\.js\)\. Simplify it/);
    expect(started.every((x) => x.ended)).toBe(true);
  });

  it('finds what the search on the page finds: same hits, order, counts and notes, over several pieces', async () => {
    const files = {};
    for (let i = 0; i < 1300; i++) files[`src/${(i * 7919) % 1300}/f${i}.${i % 3 ? 'js' : 'css'}`] = `é line ${i}\r\nlet v${i} = ${i % 5};\nneedle ${i % 11 ? 'x' : 'yy'}\n\n`;
    for (let i = 0; i < 6; i++) files[`big/${i}.txt`] = `needle y${i}\n`.repeat(70000); // 0.7 MB each
    files['pic.png'] = new Uint8Array([1, 0, 2, 0]);
    files['empty.txt'] = '';
    files['long.txt'] = 'b'.repeat(5000) + '\nneedle y\n' + 'c'.repeat(5000);
    files['src/page.min.css'] = 'x'.repeat(2001) + '\nneedle y\n'; // long lines have a piece of their own: the order stays
    files['huge.log'] = new Uint8Array(4 * 1024 * 1024 + 1).fill(97);
    const w = space(files);
    const { formatGrep } = await import('../../src/codeedit.js');
    for (const o of [
      { pattern: 'needle y+$' },
      { pattern: 'NEEDLE Y+$', ignoreCase: true, context: 3, max: 500 },
      { pattern: 'v\\d+ = 4', glob: '**/*.js', context: 1 },
      { pattern: 'v\\d+ = 4', glob: 'src/*/*.css', max: 7 },
      { pattern: 'needle y+', glob: 'big/*', max: 1 },
      { pattern: 'needle y\\d*', mode: 'count' },
      { pattern: 'needle y\\d*', mode: 'files' },
      { pattern: '^needle y+$', glob: 'long.txt', context: 5 },
      { pattern: 'nothing+here' },
      { pattern: 'x+', glob: 'none/*' },
    ]) {
      const old = grepFiles(...[parts(w)[0], parts(w)[2]], o);
      const now = await grepWithLimit(...parts(w), o);
      expect(formatGrep(now, o.pattern), JSON.stringify(o)).toBe(formatGrep(old, o.pattern));
      const lean = (r) => ({ ...r, hits: r.hits.map((h) => ({ ...h, before: h.before.map((l) => l.slice(0, 300)), after: h.after.map((l) => l.slice(0, 300)) })) });
      expect(now, JSON.stringify(o)).toEqual(lean(old));
    }
    expect(Math.max(...started.map((x) => x.asked))).toBeGreaterThan(2);
    expect(started.every((x) => x.ended)).toBe(true);
  }, 60000);

  it('exactly as many matches as asked for is not "stopped at the limit", one more is – also in a later piece', async () => {
    const pad = 'z'.repeat(1.5 * 1024 * 1024);
    const w = space({ 'a.txt': 'hit 1\nhit 2\n' + pad, 'b.txt': pad, 'c.txt': 'hit 3\n' + pad });
    const run = (max) => grepWithLimit(...parts(w), { pattern: 'hit \\d+', max });
    expect(await run(3)).toMatchObject({ truncated: false, files: 2, searched: 3 });
    expect(await run(2)).toMatchObject({ truncated: true, files: 1, searched: 3 });
  });

  it('a plain pattern and literal text stay on the page', async () => {
    const w = space({ 'a.js': 'a.*b\nneedle\n' });
    expect((await runCodeTool('grep_files', { pattern: 'needle|x' }, {}, w)).display.count).toBe(1);
    expect((await runCodeTool('grep_files', { pattern: 'a.*b', literal: true }, {}, w)).display.count).toBe(1);
    expect(started).toHaveLength(0);
  });

  it('a bad pattern is said in the same words, without a worker', async () => {
    const w = space({ 'a.js': 'x' });
    await expect(runCodeTool('grep_files', { pattern: '(a+' }, {}, w)).rejects.toThrow(/^Bad regular expression \(.*Pass literal: true/);
    expect(started).toHaveLength(0);
  });

  it('where no worker starts, the page searches, as before', async () => {
    const w = space({ 'a.js': 'needle yy\n' });
    const ways = [
      class { constructor() { throw new Error('no workers here'); } },
      class { constructor() { setTimeout(() => this.onerror({ message: '404' })); } terminate() {} },
      class { terminate() {} postMessage() {} }, // never says that it is ready
    ];
    for (const W of ways) {
      globalThis.Worker = W;
      expect((await grepWithLimit(...parts(w), { pattern: 'needle y+' }, { limitMs: 100 })).hits).toHaveLength(1);
    }
    delete globalThis.Worker;
    expect((await grepWithLimit(...parts(w), { pattern: 'needle y+' })).hits).toHaveLength(1);
  });

  it('Stop ends it at once', async () => {
    const stop = new AbortController();
    const w = space({ 'a.js': LONG });
    const p = runCodeTool('grep_files', { pattern: EVIL }, { signal: stop.signal }, w);
    setTimeout(() => stop.abort(), 700);
    const t = performance.now();
    await expect(p).rejects.toThrow('Stopped');
    expect(performance.now() - t).toBeLessThan(4000);
    expect(started.every((x) => x.ended)).toBe(true);
  });

  it('a file changed while the search ran counts as changed since it was seen', async () => {
    const w = space({ 'a.js': 'needle yy\n', 'b.js': 'needle yy\n' });
    const p = runCodeTool('grep_files', { pattern: 'needle y+' }, {}, w);
    w.files['a.js'] = { data: enc('needle yy, and more\n'), mtime: 200 };
    expect((await p).display.count).toBe(2);
    expect(seenState(w, 'a.js')).toBe('changed');
    expect(seenState(w, 'b.js')).toBe('same');
  });

  it('a file the assistant itself wrote while the search ran stays known to it: its next write is not refused', async () => {
    const w = space({ 'a.txt': 'needle yy\n', 'b.txt': 'needle yy\n' });
    const p = runCodeTool('grep_files', { pattern: 'needle y+' }, {}, w);
    expect((await writeFileTool({ path: 'a.txt', content: 'v2' }, {}, w)).ok).toBe(true);
    expect((await p).display.count).toBe(2);
    expect(seenState(w, 'a.txt')).toBe('same');
    expect((await writeFileTool({ path: 'a.txt', content: 'v3' }, {}, w)).result).toMatch(/^Wrote a\.txt/);
    // but a change by the shell after that write is still caught
    const q = runCodeTool('grep_files', { pattern: 'v3+' }, {}, w);
    await writeFileTool({ path: 'a.txt', content: 'v4' }, {}, w);
    w.files['a.txt'] = { data: enc('v5'), mtime: 300, by: 'the shell' };
    await q;
    await expect(writeFileTool({ path: 'a.txt', content: 'v6' }, {}, w)).rejects.toThrow(/changed by the shell since/);
  });
});
