import { test, expect, send } from './helpers.js';

// Decision 720, after the review: a delete the database refuses leaves the chat as it was, with everything of its own;
// a chat that was deleted stays deleted.
const ready = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const saved = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result))));
const seed = (app, list) =>
  app.evaluate(
    (l) =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction(['conversations', 'messages', 'kv'], 'readwrite');
          for (const { messages, ...c } of l) {
            t.objectStore('conversations').put({ createdAt: Date.now(), updatedAt: Date.now(), ...c, split: 1 });
            t.objectStore('messages').put(messages, c.id);
            t.objectStore('kv').put({ mine: c.id }, 'vec:' + c.id);
          }
          t.oncomplete = () => res();
        };
      }),
    list,
  );
const indexes = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').getAllKeys().onsuccess = (e) => res(e.target.result.filter((k) => String(k).startsWith('vec:'))));
      }),
  );
const talk = (w) => [{ role: 'user', content: `question ${w}`, at: 1 }, { role: 'assistant', content: `answer ${w}`, at: 2 }];
const two = [{ id: 'a', title: 'Alpha', updatedAt: 5, messages: talk('alpha') }, { id: 'b', title: 'Beta', messages: talk('beta') }];
const row = (app, t) => app.locator('.conv-item').filter({ has: app.locator('.conv-name', { hasText: new RegExp(`^${t}`) }) }).first();
/** The database refuses to delete chats (ids: only these). */
const refuse = (app, on = true, ids = null) =>
  app.evaluate(
    ([x, ids]) => {
      const p = IDBObjectStore.prototype;
      p.__del ||= p.delete;
      p.__clear ||= p.clear;
      const abort = (fn) =>
        function (...a) {
          const r = fn.apply(this, a);
          if (this.name === 'conversations' && (!ids || ids.includes(a[0]))) this.transaction.abort();
          return r;
        };
      p.delete = x ? abort(p.__del) : p.__del;
      p.clear = x ? abort(p.__clear) : p.__clear;
    },
    [on, ids],
  );
const drawer = (app) => app.evaluate(() => document.body.classList.contains('drawer-open') || document.querySelector('#menu-btn').click());
const open = async (app, t) => {
  await drawer(app);
  await row(app, t).locator('.conv-title').click();
};
const del = async (app, t) => {
  await drawer(app);
  await row(app, t).locator('.conv-more').click();
  await app.click('#cm-delete');
};
const refused = (app) => expect(app.locator('#toast')).toContainText(/could not be deleted/, { timeout: 5000 });
const clearAll = async (app) => {
  await drawer(app);
  await app.click('#open-settings');
  await app.click('.set-item[data-page="data"]');
  await app.click('#clear-all');
  await refused(app);
};
test.beforeEach(async ({ app }) => void app.on('dialog', (d) => d.accept()));

for (const [what, btn] of [['a new chat', null], ['a temporary chat that is then kept', '#drawer-temp']])
  test(`Delete all chats refused with ${what} open: what is written there is saved`, async ({ app }) => {
    await seed(app, [two[0]]);
    await ready(app);
    if (btn) {
      await app.click('#menu-btn');
      await app.click(btn);
      await send(app, 'temporary words');
    }
    await refuse(app);
    await clearAll(app);
    await refuse(app, false);
    await app.locator('#settings-sheet [data-close]').first().click();
    if (btn) await app.click('#temp-keep');
    await send(app, 'words in the new chat');
    await expect.poll(async () => JSON.stringify((await saved(app)).map((c) => c.messages.map((m) => m.content)))).toContain('words in the new chat');
    expect((await saved(app)).length).toBe(2);
    expect(await indexes(app)).toContain('vec:a'); // its search index is still there
  });

test('/best: a copy that could not be deleted is said and stays, the other one is gone', async ({ app }) => {
  const at = Date.now();
  const copy = (i) => ({ id: 't' + i, title: `Try ${i} of 2: x`, forkOf: { id: 'a', title: 'Alpha' }, messages: [...talk('alpha'), { role: 'user', content: 'do it', at, attempt: { task: 'do it', of: 'a' } }, { role: 'assistant', content: 'made ' + i, at }] });
  await seed(app, [{ id: 'a', title: 'Alpha', updatedAt: at + 1000, messages: talk('alpha'), tries: { task: 'do it', at, list: ['t1', 't2'] } }, copy(1), copy(2)]);
  await ready(app);
  await open(app, 'Alpha');
  const bar = app.locator('#tries-bar');
  await expect(bar.locator('.chip', { hasText: '✓ done' })).toHaveCount(2, { timeout: 10000 });
  await refuse(app, true, ['t1']);
  await bar.locator('[aria-label="Take none of them"]').click();
  await app.locator('#choose-list button', { hasText: 'Delete the 2 copies' }).click();
  await refused(app);
  await refuse(app, false);
  await drawer(app);
  await expect(app.locator('#conv-list .conv-name').filter({ hasText: /^Try/ })).toHaveText([/^Try 1/]);
  expect((await saved(app)).map((c) => c.id).sort()).toEqual(['a', 't1']);
});

test('a chat deleted while its picture is being put away does not come back', async ({ app }) => {
  const url = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAA'.repeat(4000);
  await seed(app, [{ ...two[1], updatedAt: 5 }, { id: 'a', title: 'Alpha', messages: [{ role: 'user', content: 'q', at: 1 }, { role: 'assistant', content: 'pic', at: 2, pics: { x: { url } } }] }]);
  await app.addInitScript(() => {
    const d = crypto.subtle.digest.bind(crypto.subtle);
    const wait = new Promise((r) => (globalThis.__go = r));
    crypto.subtle.digest = async (...a) => {
      if (a[1].byteLength > 50000) await wait;
      return d(...a);
    };
  });
  await ready(app);
  await open(app, 'Alpha');
  await send(app, 'more');
  await del(app, 'Alpha');
  await expect.poll(async () => (await saved(app)).length).toBe(1);
  await app.evaluate(() => globalThis.__go());
  await app.waitForTimeout(1200);
  expect((await saved(app)).map((c) => c.title)).toEqual(['Beta']);
});

test('a refused delete while a reply is written: what it had said is saved at once', async ({ app }) => {
  await app.fill('#input', 'STEPSTHENSLOW go');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText(/paragraph 3/, { timeout: 15000 });
  await refuse(app);
  await del(app, 'STEPSTHENSLOW');
  await refused(app);
  await refuse(app, false);
  await expect.poll(async () => { const m = (await saved(app))[0]?.messages.at(-1); return `${m?.role} ${!!m?.streaming} ${/paragraph 3/.test(m?.content)}`; }, { timeout: 5000 }).toBe('assistant false true');
});

test('a refused delete leaves the draft, and what waited for the reply', async ({ app }) => {
  await seed(app, two);
  await ready(app);
  await open(app, 'Alpha');
  await app.fill('#input', 'STEPSTHENSLOW go');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText(/paragraph 1/, { timeout: 15000 });
  await app.fill('#input', 'this one waits');
  await app.click('#send-btn');
  await expect(app.locator('#queue-bar')).toContainText('this one waits');
  await app.fill('#input', 'my long draft');
  await open(app, 'Beta');
  await refuse(app);
  await del(app, 'Alpha');
  await refused(app);
  await refuse(app, false);
  await open(app, 'Alpha');
  await expect(app.locator('#input')).toHaveValue('my long draft');
  await expect(app.locator('#queue-bar')).toContainText('this one waits');
  // and when the app is closed now, both are there at the next start
  await open(app, 'Beta');
  await ready(app);
  await open(app, 'Alpha');
  await expect(app.locator('#input')).toHaveValue(/this one waits[\s\S]*my long draft/);
});

test('a chat that was deleted takes its draft, its waiting words and its search index with it', async ({ app }) => {
  await seed(app, two);
  await ready(app);
  await open(app, 'Alpha');
  await app.fill('#input', 'my long draft');
  await open(app, 'Beta');
  await del(app, 'Alpha');
  await expect.poll(() => indexes(app)).toEqual(['vec:b']);
  expect(await app.evaluate(() => JSON.stringify({ ...localStorage }))).not.toContain('my long draft');
  await expect(row(app, 'Alpha')).toHaveCount(0);
});

test('a delete that fails inside the database says why, and asks for space only when that is the reason', async ({ app }) => {
  await seed(app, [two[0]]);
  await ready(app);
  await app.evaluate(() => {
    const p = IDBObjectStore.prototype;
    const d = p.delete;
    p.delete = function (...a) {
      if (this.name === 'conversations') {
        this.add({ id: 'zz' });
        this.add({ id: 'zz' });
      }
      return d.apply(this, a);
    };
  });
  await del(app, 'Alpha');
  await refused(app);
  const says = await app.locator('#toast').innerText();
  expect(says).not.toMatch(/null|undefined|space/);
});

test('a chat on the phone with impossible times opens', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', updatedAt: 1e18, createdAt: -5, messages: [{ role: 'user', content: 'q', at: 1e18 }, { role: 'assistant', content: 'new one', at: 'yesterday', alts: [{ content: 'old one', at: 1e18, tail: [{ role: 'user', content: 'tail words', at: 1e18 }] }, { content: 'new one', at: 2 }], altIndex: 1 }] }]);
  await ready(app);
  await open(app, 'Alpha');
  await expect(app.locator('#messages')).toContainText('new one');
  await app.locator('.msg.assistant .pager-btn', { hasText: '‹' }).click();
  await expect(app.locator('#messages')).toContainText('tail words');
});

test('a fork while a cut reply is being continued has that reply, not an older version', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: [{ role: 'user', content: 'q', at: 1 }, { role: 'assistant', content: 'B half', at: 5, cut: { reason: 'length' }, alts: [{ content: 'A whole', at: 2, tail: [{ role: 'user', content: 'old later q', at: 3 }] }, { content: 'B half', at: 5 }], altIndex: 1 }] }]);
  await ready(app);
  await open(app, 'Alpha');
  await app.route('**/chat/completions', async (r) => {
    await new Promise((x) => setTimeout(x, 7000));
    await r.continue().catch(() => {});
  });
  await app.locator('.msg.assistant').last().locator('button', { hasText: 'Continue' }).first().click();
  await app.waitForTimeout(700);
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect.poll(async () => (await saved(app)).find((c) => /fork/.test(c.title))?.messages.map((m) => m.content)).toEqual(['q', 'B half']);
});

test('a fork while an older version, shown again, is retried has the one that was shown', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: [{ role: 'user', content: 'q', at: 1 }, { role: 'assistant', content: 'first', at: 2, alts: [{ content: 'first', at: 2 }, { content: 'second', at: 5 }], altIndex: 0 }] }]);
  await ready(app);
  await open(app, 'Alpha');
  await app.route('**/chat/completions', async (r) => {
    await new Promise((x) => setTimeout(x, 7000));
    await r.continue().catch(() => {});
  });
  await app.locator('.msg.assistant').last().locator('button', { hasText: 'Retry' }).first().click();
  await app.waitForTimeout(700);
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect.poll(async () => (await saved(app)).find((c) => /fork/.test(c.title))?.messages.map((m) => m.content)).toEqual(['q', 'first']);
});

test('a locked chat with a damaged message can be deleted', async ({ app }) => {
  await seed(app, [two[1], { ...two[0], locked: true, messages: [{ role: 'user', content: 'q', at: 1 }, { role: 'assistant', content: 'a', at: 2, rounds: 5 }] }]);
  await ready(app);
  await app.evaluate(() => document.querySelector('#clear-all').click());
  await expect.poll(async () => (await saved(app)).length).toBe(0);
});
test('a chat begun while the files of deleted ones are still cleaned up stays on screen', async ({ app }) => {
  await seed(app, two);
  await app.addInitScript(() => {
    const wait = new Promise((r) => (globalThis.__go = r));
    const tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, ...a) {
      const t = tx.call(this, stores, ...a);
      if (globalThis.__slow && !globalThis.__held && /work/.test(stores)) Object.defineProperty(t, 'oncomplete', { set: (fn) => t.addEventListener('complete', () => ((globalThis.__held = true), wait.then(fn))) });
      return t;
    };
  });
  await ready(app);
  await open(app, 'Alpha');
  await app.evaluate(() => ((globalThis.__slow = true), document.querySelector('#clear-all').click()));
  await expect.poll(() => app.evaluate(() => !!globalThis.__held)).toBe(true);
  await app.evaluate(() => document.querySelector('#drawer-new').click());
  await send(app, 'a fresh start');
  await app.evaluate(() => globalThis.__go());
  await app.waitForTimeout(1000);
  await expect(app.locator('.msg.user')).toContainText('a fresh start');
});
