import { spawn } from 'node:child_process';
import { test, expect } from './helpers.js';

// Chats left behind keep at most about 100 MB of files in memory (sandbox.js, trimCache): three chats with 30 pictures of
// 1.7 MB each, then a small one. The bytes are what the browser itself says it holds, after a collection of garbage.
// BENCH=1 measures more: research/bench/files-by-size/README.md
const BENCH = !!process.env.BENCH;
const N = 30;
const SIZE = 1.7e6;
test.setTimeout(180_000);

const MANY = 100; // chat D, only measured
const seed = (app, chats = { A: N, B: N, C: N, E: 0 }) =>
  app.evaluate(
    async ([chats, size]) => {
      const db = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
      const done = (t) => new Promise((res, rej) => ((t.oncomplete = res), (t.onabort = () => rej(t.error))));
      const at = Date.now();
      for (const [i, [id, n]] of Object.entries(chats).entries()) {
        const t = db.transaction(['conversations', 'workspaces', 'wsfiles'], 'readwrite');
        t.objectStore('conversations').put({ id, title: 'Chat ' + id, createdAt: at + i, updatedAt: at + i, messages: [{ role: 'user', content: 'hi', at }, { role: 'assistant', content: 'words of ' + id, at }] });
        if (n) {
          t.objectStore('workspaces').put({ id, split: 1, shotSeq: { 'images/image': n } });
          for (let k = 0; k < n; k++) {
            const data = new Uint8Array(size);
            for (let o = 0; o < size; o += 65536) crypto.getRandomValues(data.subarray(o, Math.min(size, o + 65536)));
            t.objectStore('wsfiles').put({ data, mtime: 1 + k, by: 'the image model' }, [id, `images/image-${k + 1}.png`]);
          }
        }
        await done(t);
      }
      db.close();
    },
    [chats, SIZE],
  );
/** Opens a chat as a tap does. → ms until its words show and until its files are counted, the longest hold of the page, reads of files */
const open = (app, id, n) =>
  app.evaluate(
    async ([title, words, count]) => {
      const reads0 = globalThis.__reads.n;
      const tasks = [];
      const po = new PerformanceObserver((l) => tasks.push(...l.getEntries().map((e) => e.duration)));
      po.observe({ entryTypes: ['longtask'] });
      const row = [...document.querySelectorAll('.conv-item')].find((x) => x.textContent.includes(title));
      const t0 = performance.now();
      const until = async (ok) => {
        while (!ok()) await new Promise((r) => setTimeout(r));
        return Math.round((performance.now() - t0) * 10) / 10;
      };
      row.querySelector('.conv-title').click();
      const shown = await until(() => document.querySelector('.msg.assistant')?.textContent.includes(words));
      const files = await until(() => document.querySelector('#files-btn').title.startsWith(`${count} file`));
      await new Promise((r) => setTimeout(r, 300));
      po.disconnect();
      return { shown, files, hold: Math.round(Math.max(0, ...tasks)), reads: globalThis.__reads.n - reads0 };
    },
    ['Chat ' + id, 'words of ' + id, n],
  );
const heldMB = async (cdp) => {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  return Math.round((await cdp.send('Runtime.getHeapUsage')).backingStorageSize / 1e6);
};
async function start(app, on) {
  await app.evaluate((v) => localStorage.setItem('speed:files-by-size', v), on ? '1' : '0');
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.evaluate(() => {
    globalThis.__reads = { n: 0 };
    const getAll = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...a) {
      if (this.name === 'wsfiles') globalThis.__reads.n++;
      return getAll.apply(this, a);
    };
  });
  await app.click('#menu-btn');
}
/** What each picture of a chat is, read by the app itself for its 📁 sheet: in the database as it was. */
const sums = (app, id) =>
  app.evaluate(async (id) => {
    const db = await new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => res(e.target.result)));
    const s = db.transaction('wsfiles').objectStore('wsfiles');
    const l = await new Promise((res) => (s.getAll(IDBKeyRange.bound([id], [id, []])).onsuccess = (e) => res(e.target.result)));
    db.close();
    return Promise.all(l.map(async (f) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', f.data))].join()));
  }, id);

test('three chats of 51 MB and a small one: at most about 100 MB stay, and coming back shows the same files', async ({ app }) => {
  const cdp = await app.context().newCDPSession(app);
  await seed(app);
  const before = await sums(app, 'A');
  const after = {};
  for (const on of [false, true]) {
    await start(app, on);
    const base = await heldMB(cdp);
    const mb = [];
    for (const id of ['A', 'B', 'C']) {
      await open(app, id, N);
      mb.push((await heldMB(cdp)) - base);
    }
    await open(app, 'E', 0);
    mb.push((await heldMB(cdp)) - base);
    const back = await open(app, 'A', N);
    after[on ? 'new' : 'old'] = { mb, back };
    console.log(`${on ? 'new' : 'old'}: MB held in A, B, C, small chat: ${mb.join(', ')}; back to A: ${JSON.stringify(back)}`);
  }
  expect(after.old.mb[3]).toBeGreaterThan(140); // the switch off: all three, as before
  expect(after.old.back.reads).toBe(0);
  expect(after.new.mb[3]).toBeLessThan(110);
  expect(after.new.back.reads).toBe(1); // read again, once
  await app.evaluate(() => document.querySelector('#sidebar-close, #backdrop')?.click?.());
  expect(await sums(app, 'A')).toEqual(before);
});

test('measured: the time to come back', async ({ app }) => {
  test.skip(!BENCH, 'only with BENCH=1');
  test.setTimeout(500_000);
  await seed(app, { A: N, B: N, C: N, D: MANY, E: 0 });
  const cdp = await app.context().newCDPSession(app);
  const rows = { old: { A: [], D: [] }, new: { A: [], D: [] } };
  // BENCH=<file>: others that measure on this machine wait for it, and this waits for them
  const alone = async () => {
    if (process.env.BENCH === '1') return () => {};
    const p = spawn('flock', ['-w', '1200', process.env.BENCH, 'sh', '-c', 'echo mine; exec cat'], { stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise((res, rej) => (p.stdout.once('data', res), p.once('exit', () => rej(new Error('the lock was not free')))));
    return () => p.stdin.end();
  };
  for (let turn = 0; turn < 5; turn++) {
    const free = await alone();
    for (const on of turn % 2 ? [true, false] : [false, true]) {
      await start(app, on);
      for (const id of ['A', 'B', 'C']) await open(app, id, N);
      await open(app, 'E', 0);
      const to = rows[on ? 'new' : 'old'];
      await heldMB(cdp); // the worst case: until the browser collects, coming back finds the files still there and reads nothing
      to.A.push(await open(app, 'A', N));
      await open(app, 'D', MANY);
      await open(app, 'E', 0);
      await heldMB(cdp);
      to.D.push(await open(app, 'D', MANY));
    }
    free();
  }
  for (const [k, chats] of Object.entries(rows))
    for (const [id, l] of Object.entries(chats)) {
      const mid = (f) => l.map((x) => x[f]).sort((a, b) => a - b)[l.length >> 1];
      const mb = Math.round(((id === 'A' ? N : MANY) * SIZE) / 1e6);
      console.log(`${k}: back to ${id} (${mb} MB), medians of ${l.length}: words shown ${mid('shown')} ms, files there ${mid('files')} ms, page held ${mid('hold')} ms, reads ${mid('reads')}; files each: ${l.map((x) => x.files).join(' ')}`);
    }
});
