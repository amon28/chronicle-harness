import { test, expect, lastRequest } from './helpers.js';

// Decision 714 (bug hunt in the agent's tools): each of these failed before it.
const calls = (list) => `DOCALLS ${JSON.stringify(list)}`;
const say = async (app, text) => {
  await app.fill('#input', text);
  await app.click('#send-btn');
};
const idle = (app, timeout = 30000) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout });
const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
// a stand-in for Pyodide: enough of it for the worker to start and to "run" code
const PYODIDE = `export const loadPyodide = async () => ({
  FS: { chdir() {}, mkdir() {}, writeFile() {}, chmod() {}, utime() {}, readdir: () => ['.', '..'], stat: () => ({ mode: 0 }), isDir: () => true, analyzePath: () => ({ exists: true }), cwd: () => '/workspace', close() {}, rename() {}, unlink() {} },
  setStdout(o) { this.out = o; }, setStderr() {}, loadPackagesFromImports: async () => {}, runPython() {},
  runPythonAsync: async function (code) { if (code.includes('hello714')) this.out.batched('hello714 ran'); },
})`;

test.use({ appSettings: { prefs: { tools: true, toolPhone: true, toolShell: true } } });

test('Python asked for without network: it works once the network is back, in the same chat', async ({ app }) => {
  let online = false;
  await app.context().route('**/pyodide.mjs', (r) => (online ? r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: PYODIDE }) : r.abort('internetdisconnected')));
  await say(app, calls([['run_python', { code: 'print("hello714")' }]]));
  await idle(app);
  await expect(app.locator('.msg.assistant').last()).toContainText('RESULTS');
  await expect(app.locator('.msg.assistant').last()).not.toContainText('hello714 ran');
  online = true;
  await say(app, calls([['run_python', { code: 'print("hello714")' }]]));
  await idle(app);
  await expect(app.locator('.msg.assistant').last()).toContainText('hello714 ran');
});

test('Stop while Python is still loading: the next one does not wait for the load that hangs', async ({ app }) => {
  let online = false;
  await app.context().route('**/pyodide.mjs', (r) => (online ? r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: PYODIDE }) : undefined)); // no answer comes
  await say(app, calls([['run_python', { code: 'print("hello714")' }]]));
  await expect(app.locator('.msg.assistant').last()).toContainText('Loading Python', { timeout: 15000 });
  await app.waitForTimeout(400); // (a tap this soon after Send is taken for a double tap)
  await app.click('#send-btn');
  await idle(app, 5000);
  online = true;
  await app.evaluate(() => document.querySelector('#drawer-new').click()); // another chat
  await say(app, calls([['run_python', { code: 'print("hello714")' }]]));
  await expect(app.locator('.msg.assistant').last()).toContainText('hello714 ran', { timeout: 15000 });
});

const fakePhone = () => {
  if (window !== window.top) return; // the mods' frame has no storage
  const disk = JSON.parse(sessionStorage.getItem('disk') || '{}');
  globalThis.__disk = disk;
  const keep = () => sessionStorage.setItem('disk', JSON.stringify(disk));
  globalThis.__ocmPhoneFolder = {
    pick: async () => ({ uri: 'content://one', name: 'One' }),
    list: async () => ({ entries: Object.entries(disk).map(([path, d]) => ({ path, isDir: false, size: atob(d).length })) }),
    read: async ({ path }) => ({ base64: disk[path] }),
    write: async ({ path, base64 }) => ((disk[path] = base64), keep(), { existed: false }),
    remove: async ({ path }) => (delete disk[path], keep(), {}),
    exists: async ({ path }) => ({ exists: !!disk[path], isDir: false, size: 0 }),
  };
};
const linked = async (app) => {
  await app.addInitScript(fakePhone);
  await ready(app);
  await app.click('#files-btn');
  await app.click('#phone-link');
  await expect(app.locator('#phone-name')).toHaveText(/One/);
  await app.click('#files-sheet [data-close]');
};
const reopen = async (app) => {
  await ready(app);
  if (await app.locator('#messages > .msg').count()) return;
  await app.click('#menu-btn');
  await app.locator('#conv-list .conv-item').first().locator('.conv-title').click();
  await expect(app.locator('#messages > .msg').first()).toBeVisible();
};
const disk = (app) => app.evaluate(() => Object.fromEntries(Object.entries(globalThis.__disk).map(([p, d]) => [p, atob(d)])));
const sheet = (app) => app.locator('#review-sheet');

test('the app is closed while phone changes wait for your review: they are offered again, with Undo', async ({ app }) => {
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }], ['phone_write', { path: 'b.txt', content: 'two' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.waitForTimeout(1000);
  await reopen(app);
  await expect(sheet(app)).toHaveClass(/open/);
  await expect(app.locator('#review-list .review-item')).toHaveCount(2);
  expect(await disk(app)).toEqual({}); // nothing is saved without you
  await app.locator('#review-list .review-item', { hasText: 'b.txt' }).locator('input[type=checkbox]').uncheck();
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one' });
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  await app.waitForTimeout(1000);
  await reopen(app); // decided: not asked again
  await app.waitForTimeout(1500);
  await expect(sheet(app)).not.toHaveClass(/open/);
});

test('the app is closed in the middle of the reply: what it had staged is offered, and nothing is asked twice after Resume', async ({ app }) => {
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }], ['ask_user', { question: 'Go on?', options: ['Yes', 'No'] }]]));
  await expect(app.locator('#ask-question')).toContainText('Go on?', { timeout: 20000 });
  await app.waitForTimeout(1000);
  await reopen(app);
  await expect(sheet(app)).toHaveClass(/open/);
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one' });
  await app.locator('.msg.assistant button', { hasText: 'Resume' }).last().click();
  await idle(app);
  await app.waitForTimeout(500);
  await expect(sheet(app)).not.toHaveClass(/open/);
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
});

test('rejected before: it is not offered again when the app is opened', async ({ app }) => {
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.click('#review-reject');
  await app.waitForTimeout(1000);
  await reopen(app);
  await app.waitForTimeout(1500);
  await expect(sheet(app)).not.toHaveClass(/open/);
  expect(await disk(app)).toEqual({});
});

test('↩ Undo after Resume also takes back what the first part of the reply saved to the phone', async ({ app }) => {
  await app.addInitScript(() => window === window.top && !sessionStorage.getItem('disk') && sessionStorage.setItem('disk', JSON.stringify({ 'a.txt': btoa('before') })));
  await linked(app);
  await app.click('#mode-btn');
  await app.click('#mode-options [data-mode="auto"]');
  let n = 0;
  await app.route('**/chat/completions', async (route) => {
    n++;
    if (n === 2) return route.fulfill({ status: 400, headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: { message: 'broken' } }) });
    const delta = n === 1 ? { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'phone_write', arguments: '{"path":"a.txt","content":"after"}' } }] } : { content: 'Finished.' };
    const body = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: n === 1 ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n';
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body });
  });
  await say(app, 'change a.txt');
  await idle(app);
  expect(await disk(app)).toEqual({ 'a.txt': 'after' });
  const last = app.locator('.msg.assistant').last();
  await expect(last.locator('.act', { hasText: 'Undo 1 file change' })).toBeVisible();
  await last.locator('button', { hasText: 'Resume' }).last().click();
  await expect(last).toContainText('Finished.', { timeout: 20000 });
  await idle(app);
  app.once('dialog', (d) => d.accept());
  await last.locator('.act', { hasText: 'Undo 1 file change' }).click({ timeout: 5000 });
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'before' });
});

test('! a command of your own that writes to the phone folder in Review mode: you are asked, as for the assistant’s', async ({ app }) => {
  await app.addInitScript(() => {
    if (window !== window.top) return;
    const files = new Map(); // path → { data, mtime }
    const under = (p) => [...files.keys()].filter((k) => k.startsWith(p.replace(/\/$/, '') + '/'));
    const there = (p) => {
      if (files.has(p)) return { type: 'file', size: atob(files.get(p).data).length, mtime: files.get(p).mtime };
      if (under(p).length) return { type: 'directory', size: 0, mtime: 1 };
      throw new Error('File does not exist');
    };
    globalThis.__ocmFiles = {
      mkdir: async () => {},
      getUri: async ({ path }) => ({ uri: 'file:///data/' + path }),
      readdir: async ({ path }) => ({ files: [...new Set(under(path).map((k) => k.slice(path.length + 1).split('/')[0]))].map((name) => ({ name, ...there(`${path}/${name}`) })) }),
      readFile: async ({ path }) => (there(path), { data: files.get(path).data }),
      writeFile: async ({ path, data }) => void files.set(path, { data, mtime: Date.now() }),
      appendFile: async ({ path, data }) => void files.set(path, { data: btoa(atob(files.get(path)?.data || '') + atob(data)), mtime: Date.now() }),
      rename: async ({ from, to }) => (files.set(to, files.get(from)), files.delete(from), undefined),
      stat: async ({ path }) => there(path),
      deleteFile: async ({ path }) => void files.delete(path),
      rmdir: async ({ path }) => under(path).forEach((k) => files.delete(k)),
    };
    globalThis.__ocmShell = {
      status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
      exec: async ({ cmd, mounts }) => {
        const dir = /data\/(shell\/phone\/[^:;]+):\/phone/.exec(mounts || '')?.[1];
        if (cmd.includes('report714') && dir) files.set(`${dir}/report714.txt`, { data: btoa('mine'), mtime: Date.now() });
        return { output: '', exit: 0 };
      },
      kill: async () => {},
      addListener: async () => ({ remove() {} }),
    };
  });
  await linked(app);
  await say(app, '!cp report714.txt /phone/');
  await idle(app);
  await expect(app.locator('.msg.assistant').last()).toContainText('staged for review (phone): report714.txt');
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 5000 });
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'report714.txt': 'mine' });
});

for (const resume of [false, true]) {
  test(`↩ Undo is there for what a reply did before the app was closed${resume ? ', also after Resume' : ''}`, async ({ app }) => {
    await say(app, calls([['write_file', { path: 'a.txt', content: 'one' }]]));
    await idle(app);
    let n = 0;
    await app.route('**/chat/completions', async (route) => {
      if (++n === 2) return; // no answer: the app is closed meanwhile
      const delta = n === 1 ? { tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'write_file', arguments: '{"path":"a.txt","content":"two"}' } }] } : { content: 'Finished.' };
      const body = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: n === 1 ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n';
      await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body });
    });
    await say(app, 'write it again');
    await expect.poll(() => n, { timeout: 20000 }).toBe(2);
    await app.waitForTimeout(4000); // the files are saved when you have not typed for a moment
    await reopen(app);
    const last = app.locator('.msg.assistant').last();
    if (resume) {
      await last.locator('button', { hasText: 'Resume' }).last().click();
      await expect(last).toContainText('Finished.', { timeout: 20000 });
      await idle(app);
    } else await expect(last).toContainText('The app was closed');
    app.once('dialog', (d) => d.accept());
    await last.locator('.act', { hasText: 'Undo 1 file change' }).click({ timeout: 5000 });
    await expect(app.locator('#toast')).toContainText('Undone');
    await app.unroute('**/chat/completions');
    await say(app, calls([['read_file', { path: 'a.txt' }]]));
    await idle(app);
    await expect(last).toContainText('one');
    await expect(last).not.toContainText('two');
  });
}

test('a change you accepted that the phone did not take: the assistant hears that, not that you accepted nothing', async ({ app, request }) => {
  await linked(app);
  await app.evaluate(() => (globalThis.__ocmPhoneFolder.write = async () => { throw new Error('No room'); }));
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.click('#review-apply');
  await expect(app.locator('#toast')).toContainText('Could not save a.txt');
  await idle(app);
  await say(app, 'and now?');
  await idle(app);
  const said = JSON.stringify(await lastRequest(request)).match(/Last review by the user: [^\\]*/)[0];
  expect(said).toContain('a.txt');
  expect(said).toContain('could not be saved');
});

// ---------- what the review of 714 found ----------
/** The model's answers: one after the other, each a list of calls, or a text. `hold(n)`: the nth waits until `go()`. */
const answers = async (app, list, { hold = 0, slow = 0 } = {}) => {
  let n = 0;
  let go;
  const held = new Promise((r) => (go = r));
  await app.route('**/chat/completions', async (route) => {
    const a = list[n++];
    if (n === hold) await held;
    if (slow) await new Promise((r) => setTimeout(r, slow));
    const calls = Array.isArray(a);
    const delta = calls ? { tool_calls: a.map(([name, args], index) => ({ index, id: `c${n}_${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } : { content: a || 'Finished.' };
    const body = [{ choices: [{ delta }] }, { choices: [{ delta: {}, finish_reason: calls ? 'tool_calls' : 'stop' }] }].map((x) => `data: ${JSON.stringify(x)}\n\n`).join('') + 'data: [DONE]\n\n';
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'access-control-allow-origin': '*' }, body }).catch(() => {});
  });
  return { go, asked: () => n };
};
const undo = async (app) => {
  app.once('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 1 file change' }).click({ timeout: 5000 });
};
/** What is written to the database under keys that hold `part`: how often, and how many bytes. */
const watchWrites = (app, part) =>
  app.evaluate((part) => {
    const size = (v) => (v == null ? 0 : typeof v === 'string' ? v.length : v.byteLength !== undefined ? v.byteLength : typeof v === 'object' ? (v instanceof Map ? [...v] : Object.values(v)).reduce((n, x) => n + size(x), 0) : 8);
    const put = IDBObjectStore.prototype.put;
    globalThis.__wrote = { n: 0, bytes: 0 };
    IDBObjectStore.prototype.put = function (v, k) {
      if (String(k ?? v?.id ?? '').includes(part)) (globalThis.__wrote.n++, (globalThis.__wrote.bytes += size(v)));
      return put.apply(this, arguments);
    };
  }, part);

test('a file of your own made while the review waited: the sheet says so, and Undo brings it back', async ({ app }) => {
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.waitForTimeout(1000);
  await app.evaluate(() => sessionStorage.setItem('disk', JSON.stringify({ 'a.txt': btoa('MY OWN WORDS') })));
  await reopen(app);
  await expect(sheet(app)).toHaveClass(/open/);
  const item = app.locator('#review-list .review-item');
  await expect(item.locator('.review-badge')).toHaveText('REPLACE');
  await expect(item).toContainText('A file with this name was put on your phone');
  await expect(item.locator('.d-del')).toContainText('MY OWN WORDS');
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one' });
  await undo(app);
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'MY OWN WORDS' });
});

test('files changed or deleted on the phone while the review waited: the sheet says so, only for those', async ({ app }) => {
  await app.addInitScript(() => window === window.top && !sessionStorage.getItem('disk') && sessionStorage.setItem('disk', JSON.stringify({ 'a.txt': btoa('a'), 'b.txt': btoa('b'), 'c.txt': btoa('c'), 'd.txt': btoa('d') })));
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }], ['phone_write', { path: 'b.txt', content: 'one' }], ['phone_write', { path: 'b.txt', content: 'two' }], ['phone_delete', { path: 'c.txt' }], ['phone_write', { path: 'd.txt', content: 'one' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await expect(app.locator('#review-list')).not.toContainText('on your phone');
  await app.waitForTimeout(1000);
  await app.evaluate(() => sessionStorage.setItem('disk', JSON.stringify({ 'a.txt': btoa('a'), 'b.txt': btoa('B'), 'c.txt': btoa('C') })));
  await reopen(app);
  await expect(sheet(app)).toHaveClass(/open/);
  const item = (p) => app.locator('#review-list .review-item', { hasText: p });
  await expect(item('b.txt')).toContainText('was changed on your phone');
  await expect(item('c.txt')).toContainText('was changed on your phone');
  await expect(item('d.txt')).toContainText('was deleted on your phone');
  await expect(item('a.txt')).not.toContainText('on your phone');
});

test('▶ Continue after the app was closed: the review waits for the reply, and its Undo is there', async ({ app }) => {
  await app.addInitScript(() => (globalThis.__ocmCutMs = 300));
  await linked(app);
  const first = await answers(app, [[['phone_write', { path: 'a.txt', content: 'one' }]], 'never'], { hold: 2 });
  await say(app, 'write a.txt');
  await expect.poll(first.asked, { timeout: 20000 }).toBe(2);
  await app.waitForTimeout(1500);
  await app.unroute('**/chat/completions');
  const next = await answers(app, ['Finished.'], { hold: 1 });
  await ready(app);
  await app.locator('#cut-offer button', { hasText: 'Continue' }).click();
  await expect.poll(next.asked, { timeout: 20000 }).toBe(1);
  await app.waitForTimeout(1000);
  await expect(sheet(app)).not.toHaveClass(/open/);
  next.go();
  await idle(app);
  await expect(sheet(app)).toHaveClass(/open/);
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one' });
  await undo(app);
  await expect.poll(() => disk(app)).toEqual({});
});

test.describe('a reply that goes on by itself while the review of its first part is open', () => {
  test.use({ appSettings: { prefs: { tools: true, toolPhone: true, toolShell: true, continueCut: true } } });
  test('what you accept is in its Undo, and a newer change of the same file is still asked about', async ({ app }) => {
    await linked(app);
    const first = await answers(app, [[['phone_write', { path: 'a.txt', content: 'one' }]], 'never'], { hold: 2 });
    await say(app, 'write a.txt');
    await expect.poll(first.asked, { timeout: 20000 }).toBe(2);
    await app.waitForTimeout(1500);
    await app.unroute('**/chat/completions');
    const next = await answers(app, [[['phone_write', { path: 'a.txt', content: 'two' }]], 'Finished.'], { hold: 2 });
    await reopen(app);
    await expect(sheet(app)).toHaveClass(/open/);
    await expect.poll(next.asked, { timeout: 20000 }).toBe(2); // it went on
    await app.click('#review-apply');
    await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one' });
    await app.waitForTimeout(1000);
    next.go();
    await idle(app);
    await expect(sheet(app)).toHaveClass(/open/); // "two"
    await app.waitForTimeout(500);
    await app.unroute('**/chat/completions');
    await reopen(app); // closed again before you decided
    await expect(sheet(app)).toHaveClass(/open/);
    await expect(app.locator('#review-list .d-add')).toContainText('two');
    await app.click('#review-reject');
    expect(await disk(app)).toEqual({ 'a.txt': 'one' });
    await undo(app);
    await expect.poll(() => disk(app)).toEqual({});
  });
});

test('many phone changes that wait for your review: each is written once', async ({ app }) => {
  await linked(app);
  const big = 'x'.repeat(200000);
  await answers(app, [...Array.from({ length: 10 }, (_, i) => [['phone_write', { path: `f${i}.txt`, content: big }]]), 'Finished.']);
  await watchWrites(app, 'review:');
  await say(app, 'write them');
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 30000 });
  const w = await app.evaluate(() => globalThis.__wrote);
  expect(w.bytes).toBeGreaterThan(1.9e6);
  expect(w.bytes).toBeLessThan(2.5e6);
});

test('a big file in the undo point: it is not written again after every step', async ({ app }) => {
  const big = (c) => c.repeat(1500000);
  await answers(app, [[['write_file', { path: 'big.txt', content: big('a') }]], 'Finished.']);
  await say(app, 'write it');
  await idle(app);
  await app.waitForTimeout(3000);
  await app.unroute('**/chat/completions');
  await answers(app, [[['write_file', { path: 'big.txt', content: big('b') }]], ...Array.from({ length: 8 }, (_, i) => [['write_file', { path: `f${i}.txt`, content: 'x' }]]), 'Finished.'], { slow: 700 });
  await app.waitForTimeout(1500); // (nothing is saved while you type)
  await watchWrites(app, '\u0000ck');
  await say(app, 'write more');
  await idle(app, 60000);
  await app.waitForTimeout(2500);
  const w = await app.evaluate(() => globalThis.__wrote);
  expect(w.n).toBeGreaterThan(0);
  expect(w.n).toBeLessThanOrEqual(3);
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 9 file changes' })).toBeVisible();
});

test('a file the phone did not take is offered again when the chat is opened, only that one', async ({ app }) => {
  await linked(app);
  await app.evaluate(() => {
    const p = globalThis.__ocmPhoneFolder;
    const write = p.write;
    p.write = async (o) => {
      if (o.path === 'b.txt') throw new Error('No room');
      return write(o);
    };
  });
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }], ['phone_write', { path: 'b.txt', content: 'two' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.click('#review-apply');
  await expect(app.locator('#toast')).toContainText('Saved 1 change');
  await app.waitForTimeout(3000); // the undo point is saved when you have not typed for a moment
  await reopen(app);
  await expect(sheet(app)).toHaveClass(/open/);
  await expect(app.locator('#review-list .review-path')).toHaveText(['b.txt']);
  await app.click('#review-apply');
  await expect.poll(() => disk(app)).toEqual({ 'a.txt': 'one', 'b.txt': 'two' });
  await expect(app.locator('.msg.assistant').last().locator('.act', { hasText: 'Undo 2 file changes' })).toBeVisible();
});

const kvKeys = (app, add = null) =>
  app.evaluate(
    (add) =>
      new Promise((res, rej) => {
        const o = indexedDB.open('chronicle');
        o.onerror = () => rej(o.error);
        o.onsuccess = () => {
          const t = o.result.transaction('kv', 'readwrite').objectStore('kv');
          if (add) t.put({}, add);
          const r = t.getAllKeys();
          r.onsuccess = () => (o.result.close(), res(r.result.filter((k) => String(k).startsWith('review:'))));
        };
      }),
    add,
  );
test('kept phone changes go with the chat that is gone, and with the folder that was unlinked', async ({ app }) => {
  await linked(app);
  await say(app, calls([['phone_write', { path: 'a.txt', content: 'one' }]]));
  await expect(sheet(app)).toHaveClass(/open/, { timeout: 20000 });
  await app.waitForTimeout(1000);
  expect((await kvKeys(app, 'review:gone:5:a.txt')).length).toBe(2);
  await ready(app);
  await expect.poll(async () => (await kvKeys(app)).filter((k) => k.startsWith('review:gone:'))).toEqual([]);
  expect((await kvKeys(app)).length).toBe(1);
  // unlinked elsewhere before the chat was opened again: the change was not for another folder
  await app.evaluate(
    () =>
      new Promise((res, rej) => {
        const o = indexedDB.open('chronicle');
        o.onerror = () => rej(o.error);
        o.onsuccess = () => {
          const t = o.result.transaction('conversations', 'readwrite');
          const c = t.objectStore('conversations').openCursor();
          c.onsuccess = () => {
            if (!c.result) return;
            const v = c.result.value;
            delete v.phoneFolder;
            c.result.update(v);
            c.result.continue();
          };
          t.oncomplete = () => (o.result.close(), res());
        };
      }),
  );
  await reopen(app);
  await expect.poll(() => kvKeys(app)).toEqual([]);
  await expect(sheet(app)).not.toHaveClass(/open/);
});
