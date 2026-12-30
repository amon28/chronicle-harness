// Decision 730: what you tap on a notification reaches what the notification was about, also while the app is starting.
import { test, expect, MOCK } from './helpers.js';

test.use({ appSettings: { githubToken: 'gho_mocktoken1234567890', githubUser: { login: 'tester' }, prefs: { tools: true, notifyDone: true } } });
const T = Date.now();
const put = (app, conv) =>
  app.evaluate((conv) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const tx = r.result.transaction('conversations', 'readwrite');
      tx.objectStore('conversations').put(conv);
      tx.oncomplete = res;
    };
  }), conv);
const saved = (app, id) => app.evaluate((id) => new Promise((res) => (globalThis.__ocmChatReq(id).onsuccess = (e) => res(e.target.result))), id);
const chat = (id, more) => ({ id, title: 'A project', createdAt: T, updatedAt: T, personaId: 'general', messages: [{ role: 'user', content: 'hi', at: T }, { role: 'assistant', content: 'hello', at: T }], ...more });
const fake = (waiting) => { // (one, or several with their moment: [[ms, action]])
  if (window !== window.top) return;
  globalThis.__ocmGithubBase = { web: `${globalThis.__MOCK}/gh`, api: `${globalThis.__MOCK}/ghapi` };
  globalThis.__ocmCiMs = 300;
  globalThis.__notes = [];
  globalThis.__ocmKeepAlive = {
    start: async () => {}, stop: async () => {}, update: async () => {}, awake: async () => ({}), clear: async () => {},
    requestPermission: async () => ({ granted: true }),
    notify: async (o) => void globalThis.__notes.push(o),
    pendingActions: async () => ({ actions: waiting && !Array.isArray(waiting) ? [waiting] : [] }),
    addListener: async (name, fn) => {
      globalThis.__tap = fn;
      if (Array.isArray(waiting)) for (const [ms, a] of waiting) setTimeout(() => fn(a), ms);
      return { remove() {} };
    },
  };
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
};

test('two repositories in one chat: “Fix it” is about the run its notification named', async ({ app, request }) => {
  const run = (id, sha, conclusion) => ({ id, name: 'CI', head_sha: sha, head_branch: 'main', status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: `https://github.com/tester/x/actions/runs/${id}`, created_at: new Date().toISOString() });
  const gh = (first) => ({ 'repos/tester/first/actions/runs\\?': { workflow_runs: [run(1, 'aaaaaaa1', first)] }, 'repos/tester/second/actions/runs\\?': { workflow_runs: [run(2, 'bbbbbbb2', 'failure')] }, 'actions/runs/\\d+/jobs': { jobs: [] } });
  await request.post(MOCK + '/__gh', { data: gh(null) });
  const w = (repo, sha) => ({ id: repo, repo: `tester/${repo}`, branch: 'main', sha, at: Date.now(), state: 'running', runs: [] });
  await put(app, chat('n1', { ci: [w('second', 'bbbbbbb2'), w('first', 'aaaaaaa1')] })); // the second was pushed last
  await app.addInitScript(fake);
  await app.addInitScript(() => (globalThis.__away = true));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const notes = () => app.evaluate(() => globalThis.__notes.filter((n) => n.kind === 'ci').map((n) => n.title));
  await expect.poll(notes, { timeout: 25000 }).toEqual(['❌ tester/second · main']);
  await request.post(MOCK + '/__gh', { data: gh('failure') });
  await expect.poll(notes, { timeout: 25000 }).toEqual(['❌ tester/second · main', '❌ tester/first · main']); // it takes the other one's place
  await app.evaluate(() => globalThis.__tap({ kind: 'ci', id: 'n1', action: '🔧 Fix it' }));
  await expect.poll(async () => (await saved(app, 'n1')).messages.filter((m) => m.role === 'user').at(-1).content).toContain('GitHub Actions failed for tester/first');
});

test('an answer typed on a notification while the app was closed is kept until the chats are read', async ({ app }) => {
  await put(app, chat('n2'));
  await app.addInitScript(fake, { kind: 'reply', id: 'n2', text: 'my typed answer' });
  // a phone that takes its time to read the list of chats
  await app.addInitScript(() => {
    const real = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...a) {
      const r = real.apply(this, a);
      if (this.name === 'conversations' && !document.body?.dataset.ready) Object.defineProperty(this.transaction, 'oncomplete', { set: (f) => this.transaction.addEventListener('complete', (e) => setTimeout(() => f(e), 4500)) });
      return r;
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(async () => (await saved(app, 'n2')).messages.map((m) => m.content), { timeout: 15000 }).toContain('my typed answer');
});

test('“Fix it” on the notification that is shown, after another run failed while the app was open', async ({ app, request }) => {
  const run = (id, sha, conclusion) => ({ id, name: 'CI', head_sha: sha, head_branch: 'main', status: conclusion ? 'completed' : 'in_progress', conclusion, html_url: `https://github.com/tester/x/actions/runs/${id}`, created_at: new Date().toISOString() });
  const gh = (first) => ({ 'repos/tester/first/actions/runs\\?': { workflow_runs: [run(1, 'aaaaaaa1', first)] }, 'repos/tester/second/actions/runs\\?': { workflow_runs: [run(2, 'bbbbbbb2', 'failure')] }, 'actions/runs/\\d+/jobs': { jobs: [] } });
  await request.post(MOCK + '/__gh', { data: gh(null) });
  const w = (repo, sha) => ({ id: repo, repo: `tester/${repo}`, branch: 'main', sha, at: Date.now(), state: 'running', runs: [] });
  await put(app, chat('n3', { ci: [w('second', 'bbbbbbb2'), w('first', 'aaaaaaa1')] }));
  await app.addInitScript(fake);
  await app.addInitScript(() => (globalThis.__away = true));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  const notes = () => app.evaluate(() => globalThis.__notes.filter((n) => n.kind === 'ci').map((n) => n.title));
  await expect.poll(notes, { timeout: 25000 }).toEqual(['❌ tester/second · main']);
  await app.evaluate(() => (globalThis.__away = false));
  await request.post(MOCK + '/__gh', { data: gh('failure') });
  await expect(app.locator('#toast')).toContainText('tester/first', { timeout: 20000 });
  await app.evaluate(() => globalThis.__tap({ kind: 'ci', id: 'n3', action: '🔧 Fix it' }));
  await expect.poll(async () => (await saved(app, 'n3')).messages.filter((m) => m.role === 'user').at(-1).content).toContain('GitHub Actions failed for tester/second');
});

test('two answers typed while the app starts keep their order', async ({ app }) => {
  await put(app, chat('n4'));
  const a = (text) => ({ kind: 'reply', id: 'n4', text });
  // (each looked by itself every 300 ms, the later one could be the first to see the app ready)
  await app.addInitScript(fake, [[100, a('A1')], [390, a('A2')], [680, a('A3')], [970, a('A4')]]);
  await app.addInitScript(() => {
    const real = IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll = function (...x) {
      const r = real.apply(this, x);
      if (this.name === 'conversations' && !document.body?.dataset.ready) Object.defineProperty(this.transaction, 'oncomplete', { set: (f) => this.transaction.addEventListener('complete', (e) => setTimeout(() => f(e), 3000)) });
      return r;
    };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await expect.poll(async () => (await saved(app, 'n4')).messages.filter((m) => m.role === 'user').map((m) => m.content), { timeout: 30000 }).toEqual(['hi', 'A1', 'A2', 'A3', 'A4']);
});
