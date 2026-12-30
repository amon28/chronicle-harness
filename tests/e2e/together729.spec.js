import { test, expect } from './helpers.js';

// Decision 729: what the repairs of round 5 do together – several things under way at once in a chat.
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
          const t = q.result.transaction(['conversations', 'messages'], 'readwrite');
          for (const { messages, ...c } of l) {
            t.objectStore('conversations').put({ personaId: 'general', createdAt: Date.now(), updatedAt: Date.now(), ...c, split: 1 });
            t.objectStore('messages').put(messages, c.id);
          }
          t.oncomplete = () => res();
        };
      }),
    list,
  );
const talk = (w) => [{ role: 'user', content: `question ${w}`, at: 1 }, { role: 'assistant', content: `answer ${w}`, personaId: 'general', at: 2 }];
const row = (app, t) => app.locator('.conv-item').filter({ has: app.locator('.conv-name', { hasText: new RegExp(`^${t}`) }) }).first();
const open = async (app, t) => {
  await app.evaluate(() => document.body.classList.contains('drawer-open') || document.querySelector('#menu-btn').click());
  await row(app, t).locator('.conv-title').click();
};
const said = (c) => c.messages.map((m) => `${m.role[0]}:${m.content}`);
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

test.describe('a message still being translated', () => {
  const es = { on: true, mine: 'English', theirs: 'Spanish' };
  /** Requests that translate wait 2 s. */
  const slow = (app) =>
    app.route('**/chat/completions', async (r) => {
      if (/You translate messages/.test(r.request().postData() || '')) await new Promise((x) => setTimeout(x, 2000));
      await r.continue().catch(() => {});
    });
  test('the reply before is retried meanwhile: the message goes out after that one, not into it', async ({ app }) => {
    await seed(app, [{ id: 'a', title: 'Alpha', translate: es, messages: talk('alpha') }]);
    await ready(app);
    await open(app, 'Alpha');
    await slow(app);
    await app.fill('#input', 'my new words');
    await app.click('#send-btn');
    await app.waitForTimeout(300);
    await app.route('**/chat/completions', async (r) => {
      if (!/You translate messages/.test(r.request().postData() || '') && !/my new words/.test(r.request().postData() || '')) await new Promise((x) => setTimeout(x, 5000));
      await r.fallback();
    });
    await app.locator('.msg.assistant').last().locator('.msg-actions button[aria-label*="etry"], .msg-actions button[title*="etry"]').first().click();
    await app.waitForTimeout(4000);
    await expect(app.locator('#queue-bar')).toContainText('my new words');
    await expect(app.locator('#input')).toHaveValue('');
    await expect.poll(async () => (await saved(app))[0].messages.map((m) => m.role + (m.streaming ? '…' : '')).join(), { timeout: 20000 }).toBe('user,assistant,user,assistant');
    const c = (await saved(app))[0];
    expect(c.messages[2].content).toBe('[Spanish] my new words');
    expect(c.messages[2].at).toBeGreaterThan(c.messages[1].at + 4500);
  });
  test('an edit of an earlier message: the same', async ({ app }) => {
    await seed(app, [{ id: 'a', title: 'Alpha', translate: es, messages: talk('alpha'), schedules: [] }]);
    await ready(app);
    await open(app, 'Alpha');
    await slow(app);
    // an edit of the question, and while it is translated the reply is retried
    await app.locator('.msg.user').first().locator('button[aria-label*="dit"], button[title*="dit"]').first().click();
    await app.fill('#input', 'the question again');
    await app.click('#send-btn');
    await app.waitForTimeout(300);
    await app.locator('.msg.assistant').last().locator('.msg-actions button[aria-label*="etry"], .msg-actions button[title*="etry"]').first().click();
    await expect.poll(async () => (await saved(app))[0].messages.map((m) => m.role + (m.streaming ? '…' : '')).join(), { timeout: 20000 }).toBe('user,assistant');
    await expect.poll(async () => (await saved(app))[0].messages[0].content, { timeout: 20000 }).toBe('[Spanish] the question again');
    await idle(app);
    await app.waitForTimeout(500);
    const [c] = await saved(app);
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(c.messages[0].versions.length).toBe(2);
    expect(JSON.stringify(c)).not.toContain('"streaming":true');
  });
});

test.describe('a chat that is being shortened', () => {
  test.use({ appSettings: { prefs: { compactAt: 0.8 }, compactAtModel: { 'glm-5.3': 2000 } } });
  test('a message queued meanwhile waits for the reply to the one before it, also when saving takes a while', async ({ app }) => {
    const long = Array.from({ length: 16 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', personaId: 'general', content: `SLOWSUM ${i} ` + 'many words '.repeat(300), at: i + 1 }));
    await seed(app, [{ id: 'a', title: 'Alpha', messages: long }]);
    await app.addInitScript(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, ...k) {
        const r = put.call(this, v, ...k);
        if (this.name === 'conversations' && globalThis.__slow) {
          const end = Date.now() + 1500;
          const again = () => Date.now() < end && (this.get('a').onsuccess = again);
          again();
        }
        return r;
      };
    });
    await ready(app);
    await open(app, 'Alpha');
    await app.fill('#input', 'FIRST SLOWSUM one');
    await app.click('#send-btn');
    await expect(app.locator('.compact-note')).toBeVisible();
    await app.evaluate(() => (globalThis.__slow = true));
    await app.fill('#input', 'SECOND one');
    await app.click('#send-btn');
    await expect(app.locator('#queue-bar')).toContainText('SECOND one');
    const roles = async () => (await saved(app))[0].messages.slice(16).map((m) => m.role + (m.streaming ? '…' : '')).join();
    await expect.poll(roles, { timeout: 30000 }).toMatch(/^user,(user|assistant),.*assistant$/);
    expect(await roles()).toBe('user,assistant,user,assistant');
  });
});

test('a copy of a chat whose reply is being continued has that reply', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: [talk('alpha')[0], { ...talk('alpha')[1], content: 'the first half of the answer', cut: { reason: 'length' } }] }]);
  await ready(app);
  await open(app, 'Alpha');
  await app.route('**/chat/completions', async (r) => { await new Promise((x) => setTimeout(x, 6000)); await r.continue().catch(() => {}); });
  await app.locator('.msg.assistant').last().getByRole('button', { name: /Continue/ }).first().click();
  await app.waitForTimeout(500);
  await app.click('#chat-more-btn');
  await app.click('#cm-fork');
  await expect.poll(async () => (await saved(app)).length).toBe(2);
  const f = (await saved(app)).find((c) => / \(fork\)$/.test(c.title));
  expect(said(f)).toEqual(['u:question alpha', 'a:the first half of the answer']);
  expect(f.messages[1].cut).toEqual({ reason: 'length' });
});

test.describe('a chat that could not be read', () => {
  const broken = (app) =>
    app.addInitScript(() => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (k) {
        if (this.name === 'messages' && k === 'a' && localStorage.unreadable) throw new DOMException('Internal error reading the record', 'UnknownError');
        return get.call(this, k);
      };
      globalThis.__ocmKeepAlive = { start: async () => {}, stop: async () => {}, requestPermission: async () => ({ granted: true }), notify: async () => {}, clear: async () => {}, pendingActions: async () => ({ actions: localStorage.answered ? [{ kind: 'reply', id: 'a', text: 'from the notification' }] : [] }), addListener: async () => ({ remove() {} }) };
    });
  test('an answer typed into its notification is not lost', async ({ app }) => {
    await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
    await broken(app);
    await app.evaluate(() => (localStorage.unreadable = localStorage.answered = '1'));
    await ready(app);
    await app.waitForTimeout(3500);
    await app.evaluate(() => (delete localStorage.unreadable, delete localStorage.answered));
    await open(app, 'Alpha');
    await app.waitForTimeout(1500);
    const all = JSON.stringify((await saved(app))[0].messages) + (await app.inputValue('#input'));
    expect(all).toContain('from the notification');
  });
  test('its ⋮ says so, instead of nothing', async ({ app }) => {
    await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
    await broken(app);
    await app.evaluate(() => (localStorage.unreadable = '1'));
    await ready(app);
    await app.waitForTimeout(800);
    await app.click('#menu-btn');
    await row(app, 'Alpha').locator('.conv-more').click();
    await expect(app.locator('#toast')).toContainText('Could not read this chat');
  });
});

test.describe('stopped, and then', () => {
  for (const [how, name] of [['retried', /etry/], ['continued', /Continue/]])
    test(`${how}: a message queued meanwhile goes out after that reply`, async ({ app }) => {
      await app.fill('#input', 'STEPSTHENSLOW go');
      await app.click('#send-btn');
      await expect(app.locator('.msg.assistant').last()).toContainText(/paragraph 1/, { timeout: 15000 });
      await app.click('#send-btn'); // Stop
      await idle(app);
      await app.waitForTimeout(600);
      if (how === 'continued') await app.route('**/chat/completions', async (r) => { await new Promise((x) => setTimeout(x, 3000)); await r.continue().catch(() => {}); });
      await app.locator('.msg.assistant').last().getByRole('button', { name }).first().click();
      await app.waitForFunction(() => document.body.classList.contains('streaming'));
      await app.fill('#input', 'and then this');
      await app.click('#send-btn');
      await expect(app.locator('#queue-bar')).toContainText('and then this');
      await expect(app.locator('.msg.user')).toHaveCount(2, { timeout: 25000 });
    });
});

test('a task that comes due while a message is translated, and the app closed before its reply ended: the task still runs, once', async ({ app }) => {
  test.setTimeout(90_000);
  await seed(app, [{ id: 'a', title: 'Alpha', translate: { on: true, mine: 'English', theirs: 'Spanish' }, messages: talk('alpha'), schedules: [{ id: 'st_1', prompt: 'check the oven', next: Date.now() + 3000, created: 1 }] }]);
  await ready(app);
  await open(app, 'Alpha');
  let go;
  const held = new Promise((x) => (go = x));
  await app.route('**/chat/completions', async (r) => {
    if (/You translate messages/.test(r.request().postData() || '')) await held;
    else await new Promise((x) => setTimeout(x, 5000));
    await r.continue().catch(() => {});
  });
  await app.fill('#input', 'my new words');
  await app.click('#send-btn');
  await app.waitForTimeout(11000); // the first look at what is due comes 8 s after the start
  go();
  await expect.poll(async () => (await saved(app))[0].messages.length).toBeGreaterThan(2);
  await app.waitForTimeout(1500);
  await ready(app);
  await app.unrouteAll({ behavior: 'ignoreErrors' });
  await expect.poll(async () => said((await saved(app))[0]).filter((x) => /check the oven/.test(x)).length, { timeout: 25000 }).toBe(1);
  await app.waitForTimeout(3000);
  expect(said((await saved(app))[0]).filter((x) => x.startsWith('u:') && /check the oven/.test(x)).length).toBe(1);
  expect(said((await saved(app))[0]).filter((x) => /^u:.*my new words/.test(x)).length).toBe(1);
});

test('a planned try in a temporary chat is made', async ({ app }) => {
  await app.clock.install();
  await app.addInitScript(() => (globalThis.__ocmUsageUrl = `${globalThis.__MOCK}/usage`));
  await ready(app);
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await app.fill('#input', 'LIMITME hello');
  await app.click('#send-btn');
  await expect(app.locator('.msg-resume')).toContainText('Tries again at');
  await app.clock.fastForward(90_000);
  await expect(app.locator('.msg-resume')).toHaveCount(0, { timeout: 15000 });
  await expect(app.locator('.msg.assistant').last().locator('.msg-error')).toHaveCount(0, { timeout: 15000 });
});

test('the app closed while a reply is continued: it is there once, as cut off', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: [talk('alpha')[0], { ...talk('alpha')[1], content: 'the first half of the answer', cut: { reason: 'length' } }] }]);
  await ready(app);
  await open(app, 'Alpha');
  await app.route('**/chat/completions', async (r) => { await new Promise((x) => setTimeout(x, 9000)); await r.continue().catch(() => {}); });
  await app.locator('.msg.assistant').last().getByRole('button', { name: /Continue/ }).first().click();
  await app.waitForTimeout(3500);
  await ready(app);
  await app.waitForTimeout(1500);
  const [c] = await saved(app);
  expect(said(c)).toEqual(['u:question alpha', 'a:the first half of the answer']);
  expect(c.messages[1].streaming).toBeFalsy();
  expect(c.messages[1].was).toBeUndefined();
  expect(c.messages[1].cut).toBeTruthy();
});

test('the app closed just after a planned try began in a chat that is not on screen: the failed reply is still there, and is tried again', async ({ app }) => {
  test.setTimeout(120_000);
  await app.addInitScript(() => (globalThis.__ocmUsageUrl = `${globalThis.__MOCK}/usage`));
  await seed(app, [
    { id: 'a', title: 'Alpha', resumeAt: Date.now() + 1000, messages: [{ role: 'user', content: 'hello', at: 1 }, { role: 'assistant', content: '', error: 'usage limit', personaId: 'general', at: 2 }] },
    { id: 'b', title: 'Beta', messages: talk('beta') },
  ]);
  await ready(app);
  await open(app, 'Beta');
  let n = 0;
  await app.route('**/chat/completions', async (r) => {
    n++;
    await new Promise((x) => setTimeout(x, 6000));
    await r.continue().catch(() => {});
  });
  await expect.poll(() => n, { timeout: 40000 }).toBe(1);
  await app.waitForTimeout(1000);
  await ready(app);
  const alpha = async () => (await saved(app)).find((c) => c.id === 'a').messages;
  expect((await alpha()).map((m) => m.role)).toEqual(['user', 'assistant']);
  await app.unrouteAll({ behavior: 'ignoreErrors' });
  await expect.poll(async () => (await alpha()).at(-1).content, { timeout: 45000 }).toContain('Reply #');
  expect((await alpha()).map((m) => m.role)).toEqual(['user', 'assistant']);
});

test.describe('a message a mod still reads', () => {
  test.use({ appSettings: { snippets: [{ id: 'x1', cmd: 'head', title: 'Head', text: '# {{text}}' }] } });
  const busy = async (app) => {
    await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }]);
    await ready(app);
    await app.evaluate(() => {
      const p = globalThis.__ocmMods.confirmInstall({ manifest: { id: 'read', name: 'Read', version: '1.0.0', permissions: ['chat'] }, code: "mod.on('userMessage', async (t) => { await new Promise((r) => setTimeout(r, 1800)); return t; });", source: 'file' });
      document.querySelector('#mi-go').click();
      return p;
    });
    await open(app, 'Alpha');
    await app.route('**/chat/completions', async (r) => {
      if (!/my new words/.test(r.request().postData() || '')) await new Promise((x) => setTimeout(x, 4000));
      await r.continue().catch(() => {});
    });
  };
  const retry = (app) => app.locator('.msg.assistant').last().locator('.msg-actions button[aria-label*="etry"], .msg-actions button[title*="etry"]').first().click();
  test('you type the next one over it, and a Retry begins: it waits as you wrote it', async ({ app }) => {
    await busy(app);
    await app.fill('#input', 'my new words');
    await app.click('#send-btn');
    await app.waitForTimeout(200);
    await app.fill('#input', 'the next thing');
    await retry(app);
    await expect(app.locator('#queue-bar')).toContainText('my new words', { timeout: 10000 });
    await expect(app.locator('#input')).toHaveValue('the next thing');
    await expect.poll(async () => said((await saved(app))[0]).join(' '), { timeout: 30000 }).toMatch(/^u:question alpha a:.* u:my new words a:/s);
  });
  test('a command of yours goes out as what it was, once', async ({ app }) => {
    await busy(app);
    await app.fill('#input', '/head my new words');
    await app.click('#send-btn');
    await app.waitForTimeout(300);
    await retry(app);
    await expect(app.locator('#queue-bar')).toContainText('/head my new words', { timeout: 10000 });
    await expect.poll(async () => said((await saved(app))[0]).join(' '), { timeout: 30000 }).toMatch(/^u:question alpha a:.* u:# my new words a:/s);
  });
});

test('another chat is opened while the files are read: the picture is not put into that one', async ({ app }) => {
  await seed(app, [{ id: 'a', title: 'Alpha', messages: talk('alpha') }, { id: 'b', title: 'Beta', messages: talk('beta') }]);
  await app.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) {
      const r = get.call(this, k);
      if (this.name === 'workspaces' && k === 'a') {
        const end = Date.now() + 4000;
        const again = () => Date.now() < end && (get.call(this, 'zz').onsuccess = again);
        again();
      }
      return r;
    };
  });
  await ready(app);
  await open(app, 'Alpha');
  await app.click('#model-btn');
  await app.locator('#model-list .model-item', { hasText: 'Kimi K3' }).first().click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await app.setInputFiles('#file-input', [{ name: 'p.png', mimeType: 'image/png', buffer: png }]);
  await expect(app.locator('#attachments img')).toHaveCount(1);
  await app.fill('#input', 'look at it');
  await app.click('#send-btn');
  await app.waitForTimeout(300);
  await open(app, 'Beta');
  await expect(app.locator('#toast')).toContainText('Not sent', { timeout: 15000 });
  const keys = await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('workspaces').objectStore('workspaces').getAllKeys().onsuccess = (x) => res(x.target.result)))));
  expect(keys).not.toContain('b');
  await open(app, 'Alpha');
  await expect(app.locator('#input')).toHaveValue('look at it');
  await expect(app.locator('#attachments img')).toHaveCount(1);
});

test.describe('a chat that is shortened and cannot be saved', () => {
  test.use({ appSettings: { prefs: { compactAt: 0.8, compactStyle: 'structured' }, compactAtModel: { 'glm-5.3': 2000 } } });
  test('it is not busy for good: the reply comes', async ({ app }) => {
    const long = Array.from({ length: 16 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', personaId: 'general', content: `x ${i} ` + 'many words '.repeat(300), at: i + 1 }));
    await seed(app, [{ id: 'a', title: 'Alpha', messages: long }]);
    await app.addInitScript(() => {
      globalThis.__ocmSaveWait = 2500;
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, ...k) {
        const r = put.call(this, v, ...k);
        if (this.name === 'conversations' && v.summary) {
          const again = () => (this.get('zz').onsuccess = again);
          again();
        }
        return r;
      };
    });
    await ready(app);
    await open(app, 'Alpha');
    const had = await app.locator('.msg.assistant').count();
    await app.fill('#input', 'the first one');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant')).toHaveCount(had + 1, { timeout: 20000 });
    await idle(app);
  });
});

test('a planned try that cannot begin (nobody is left in the group): the failed reply stays', async ({ app }) => {
  test.setTimeout(90000);
  await seed(app, [
    { id: 'a', title: 'Alpha', resumeAt: Date.now() + 1000, isGroup: true, group: { name: 'G', members: ['gone1', 'gone2'], mode: 'all' }, messages: [{ role: 'user', content: 'hello', at: 1 }, { role: 'assistant', content: '', error: 'usage limit', personaId: 'gone1', at: 2 }] },
    { id: 'b', title: 'Beta', messages: talk('beta') },
  ]);
  await ready(app);
  await open(app, 'Beta');
  await app.waitForTimeout(34000); // the look for it is every half minute
  await open(app, 'Alpha');
  await expect(app.locator('.msg.assistant')).toHaveCount(1);
  await expect(app.locator('.msg.assistant')).toContainText('usage limit');
});
