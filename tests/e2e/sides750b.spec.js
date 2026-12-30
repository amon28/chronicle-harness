import { test, expect } from './helpers.js';

// Decision 750, the third look: what is still on its way, or stored, when its chat is not on the screen (any more).
const START = Date.now() - 1e7;
const chat = (id, side, n = 6) => ({
  id,
  title: `Chat ${id}`,
  createdAt: START,
  updatedAt: START,
  personaId: side === 'rp' ? 'roleplay' : 'general',
  messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${id} message ${i}.`, at: START + i, ...(side === 'rp' && i % 2 ? { personaId: 'roleplay' } : {}) })),
});
const restart = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
async function seed(app, ...chats) {
  await app.evaluate(
    (list) =>
      new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const t = r.result.transaction('conversations', 'readwrite');
          list.forEach((c) => t.objectStore('conversations').put(c));
          t.oncomplete = res;
        };
      }),
    chats,
  );
  await restart(app);
}
const box = (app) => app.locator('#input');
const files = (app) => app.locator('#attachments');
const shows = (app, id) => expect(app.locator('#messages > .msg').last()).toContainText(`${id} message`);
const link = (app, id) => app.evaluate((id) => globalThis.__ocmDeepLink(`chronicle://open?conv=${id}`), id);
const scrim = (app) => app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
const side = async (app, m) => {
  await app.evaluate((m) => document.querySelector(`.mode-tab[data-mode="${m}"]`).click(), m);
  await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', m);
};
const open = async (app, id) => {
  await app.evaluate(() => document.body.classList.contains('drawer-open') || document.getElementById('menu-btn').click());
  await app.click(`.conv-title:has-text("Chat ${id}")`);
  await shows(app, id);
  await scrim(app);
};
const newChat = (app) => app.evaluate(() => document.getElementById('drawer-new').click());
const attach = async (app, name, size = 20) => {
  await app.setInputFiles('#file-input', { name, mimeType: 'text/plain', buffer: Buffer.alloc(size, 'words and more ') });
  await expect(files(app)).toContainText(name, { timeout: 20000 });
};
/** What is stored for each chat: the names, or 'only names'. */
const stored = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        indexedDB.open('chronicle').onsuccess = (e) => {
          const s = e.target.result.transaction('kv').objectStore('kv');
          const all = {};
          s.openCursor(IDBKeyRange.bound('box:', 'box:\uffff')).onsuccess = (c) => {
            const at = c.target.result;
            if (!at) return res(all);
            all[at.key.slice(4)] = at.value.list ? at.value.list.map((a) => a.name || a.kind).join() : 'only names';
            at.continue();
          };
        };
      }),
  );
/** Reading a picked file takes this long. */
const slowFiles = (ms) => {
  const read = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    await new Promise((r) => setTimeout(r, ms));
    return read.call(this);
  };
};

test('a file, or words you say, for a new chat whose place another chat took meanwhile: for the next new chat, not that one', async ({ app }) => {
  await app.addInitScript(slowFiles, 1500);
  await app.addInitScript(() => {
    globalThis.SpeechRecognition = globalThis.webkitSpeechRecognition = class {
      start() {
        setTimeout(() => (this.onresult?.({ results: [[{ transcript: 'said there' }]] }), this.onend?.()), 1500);
      }
      stop() {}
      abort() {}
    };
  });
  await seed(app, chat('A', 'chat'), chat('B', 'rp'));
  await app.setInputFiles('#file-input', { name: 'late.txt', mimeType: 'text/plain', buffer: Buffer.from('late') });
  await app.evaluate(() => document.getElementById('mic-btn').click());
  await side(app, 'rp');
  await link(app, 'A'); // a notification
  await shows(app, 'A');
  await expect(app.locator('#toast')).toContainText('kept for your next new chat');
  await app.waitForTimeout(1000);
  await expect(files(app)).toBeEmpty();
  await expect(box(app)).toHaveValue('');
  await newChat(app);
  await expect(files(app)).toContainText('late.txt');
  await expect(box(app)).toHaveValue('said there');
});

test('files put aside for your next new chat are there after a restart, with their words', async ({ app }) => {
  await seed(app, chat('A', 'chat'), chat('B', 'rp'));
  await app.fill('#input', 'half a message');
  await attach(app, 'aside.txt');
  await side(app, 'rp');
  await link(app, 'A');
  await expect(app.locator('#toast')).toContainText('kept for your next new chat');
  await expect.poll(() => stored(app)).toEqual({ new: 'aside.txt' });
  await restart(app);
  await expect(box(app)).toHaveValue('half a message');
  await expect(files(app)).toContainText('aside.txt');
  // it belongs to that new chat now: once, also over the next restart
  await side(app, 'rp');
  await expect(files(app)).toBeEmpty();
  await expect.poll(async () => Object.values(await stored(app))).toEqual(['aside.txt']);
  await restart(app);
  await side(app, 'chat');
  await expect(files(app).locator('.file-chip')).toHaveCount(1);
});

test('no room for more files: only the chat they are in goes short, a small file is stored all the same, and room that is free again is used', async ({ app }) => {
  test.setTimeout(150000);
  app.on('dialog', (d) => d.accept());
  await seed(app, chat('A', 'chat'), chat('B', 'chat'), chat('C', 'chat'), chat('D', 'chat'));
  for (const id of ['A', 'B', 'C']) {
    await open(app, id);
    for (const n of [1, 2, 3]) await attach(app, `${id}${n}.txt`, 9e6);
  }
  await open(app, 'D');
  await attach(app, 'small.txt');
  await expect.poll(() => stored(app), { timeout: 20000 }).toEqual({ A: 'A1.txt,A2.txt,A3.txt', B: 'B1.txt,B2.txt,B3.txt', C: 'only names', D: 'small.txt' });
  await app.evaluate(() => document.getElementById('menu-btn').click());
  await app.click('.conv-item:has-text("Chat A") .conv-more');
  await app.click('#cm-delete');
  await expect.poll(() => stored(app), { timeout: 20000 }).toEqual({ B: 'B1.txt,B2.txt,B3.txt', C: 'C1.txt,C2.txt,C3.txt', D: 'small.txt' });
});

test('the phone is full and the file is taken out meanwhile: it is not asked for again after a restart', async ({ app }) => {
  await app.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    const begin = IDBDatabase.prototype.transaction;
    const slow = new WeakSet();
    IDBDatabase.prototype.transaction = function (...a) {
      const t = begin.apply(this, a);
      for (const k of ['abort', 'error']) Object.defineProperty(t, 'on' + k, { set: (f) => t.addEventListener(k, () => setTimeout(f, slow.has(t) ? 1500 : 0)) });
      return t;
    };
    IDBObjectStore.prototype.put = function (v, k) {
      const r = put.call(this, v, k);
      if (String(k).startsWith('box:') && v.list) (slow.add(this.transaction), this.transaction.abort());
      return r;
    };
  });
  await seed(app, chat('A', 'chat'));
  await open(app, 'A');
  await attach(app, 'a.txt');
  await app.waitForTimeout(900);
  await app.click('#attachments .file-x');
  await app.waitForTimeout(2200);
  expect(await stored(app)).toEqual({});
  await attach(app, 'b.txt'); // still full: its name is kept
  await expect.poll(() => stored(app), { timeout: 5000 }).toEqual({ A: 'only names' });
});

test('a full phone (751): a file that was not stored is stored once there is room, and one that was taken out does not come back', async ({ app }) => {
  const free = (mb) => app.evaluate((mb) => {
    globalThis.__ocmModelStore = { free: async () => ({ freeBytes: mb * 1048576 }) };
    document.dispatchEvent(new Event('visibilitychange'));
  }, mb);
  await seed(app, chat('A', 'chat'), chat('B', 'chat'));
  await open(app, 'A');
  await attach(app, 'a1.txt');
  await attach(app, 'a2.txt');
  await expect.poll(() => stored(app)).toEqual({ A: 'a1.txt,a2.txt' });
  await free(30);
  await app.waitForTimeout(1200);
  await app.locator('#attachments .file-x').first().click();
  await app.waitForTimeout(1500);
  expect(await stored(app)).toEqual({ A: 'a1.txt,a2.txt' }); // (a2.txt is safe there; that a1.txt is out is noted beside it: keeps756b.spec.js)
  await open(app, 'B');
  await attach(app, 'b.txt');
  await expect.poll(() => stored(app), { timeout: 5000 }).toEqual({ A: 'a1.txt,a2.txt', B: 'only names' });
  await free(500);
  await expect.poll(() => stored(app), { timeout: 15000 }).toEqual({ A: 'a2.txt', B: 'b.txt' });
  await restart(app);
  await open(app, 'A');
  await expect(files(app)).toContainText('a2.txt');
  await expect(files(app)).not.toContainText('a1.txt');
});

test.describe('while the chat is still being opened', () => {
  test('the tools switch and a model you pick then are for that chat', async ({ app }) => {
    await seed(app, chat('A', 'chat'), chat('B', 'rp'));
    await open(app, 'A');
    await side(app, 'rp');
    await app.addInitScript(() => {
      const begin = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (names, mode) {
        const t = begin.call(this, names, mode);
        if (mode !== 'readwrite' && String(names) === 'messages') Object.defineProperty(t, 'oncomplete', { set: (f) => t.addEventListener('complete', () => setTimeout(f, 4000)) });
        return t;
      };
    });
    await restart(app);
    await side(app, 'chat');
    await expect(app.locator('.side-wait')).toBeVisible();
    await app.evaluate(() => {
      const s = document.getElementById('tools-switch');
      s.checked = true;
      s.onchange();
      document.getElementById('model-btn').click();
    });
    await app.locator('#model-sheet .model-item', { hasText: 'DeepSeek V4 Pro' }).first().click();
    await expect(app.locator('.side-wait')).toBeVisible();
    await shows(app, 'A');
    await expect(app.locator('#model-name')).toHaveText('DeepSeek V4 Pro');
    await expect.poll(() => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatReq('A').onsuccess = (e) => res(e.target.result.tools))))).toBe(true);
    await side(app, 'rp');
    await side(app, 'chat');
    await expect(app.locator('#model-name')).toHaveText('DeepSeek V4 Pro');
  });
});

test('a temporary chat you keep: what is attached in it is stored from then on', async ({ app }) => {
  await seed(app, chat('A', 'chat'));
  await app.evaluate(() => document.getElementById('drawer-temp').click());
  await app.fill('#input', 'hello');
  await app.click('#send-btn');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-child .msg-actions'));
  await attach(app, 'kept.txt');
  await app.waitForTimeout(900);
  expect(await stored(app)).toEqual({});
  await app.click('#temp-keep');
  await expect.poll(async () => Object.values(await stored(app))).toEqual(['kept.txt']);
});

test.describe('the phone’s picker and camera', () => {
  const phone = () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const wait = () => new Promise((r) => setTimeout(r, 1200));
    globalThis.__ocmShell = { status: async () => ({ available: true, installed: true }), addListener: async () => ({ remove() {} }), kill: async () => {}, exec: async () => ({ output: '', exit: 0 }) };
    globalThis.__ocmPhoneFolder = { addListener: async () => ({ remove() {} }), pickForChat: async () => (await wait(), { files: [{ name: 'trip.mp4', size: 15e7, mime: 'video/mp4', copied: true }, { name: 'cake.txt', size: 4, mime: 'text/plain', data: btoa('cake') }] }) };
    globalThis.__ocmPhone = { capture: async (o) => (await wait(), o.video ? { size: 34e6 } : { bytes: Uint8Array.from(atob(png), (c) => c.charCodeAt(0)) }) };
  };
  test.use({ appSettings: { model: 'kimi-k3' } });
  for (const [what, button, got] of [['files copied into the chat’s folder', '#cmp-attach', ['trip.mp4', 'cake.txt']], ['a video', '#cmp-video', ['video-']], ['a photo', '#cmp-photo', []]])
    test(`${what}: you switch before they are there, and they are in the chat they were made for`, async ({ app }) => {
      await app.addInitScript(phone);
      await seed(app, chat('A', 'chat'), chat('B', 'rp'));
      await open(app, 'A');
      const there = async () => {
        for (const n of got) await expect(files(app)).toContainText(n);
        if (!got.length) await expect(files(app).locator('img')).toHaveCount(1);
      };
      await app.evaluate((b) => document.querySelector(b).click(), button);
      await side(app, 'rp');
      await app.waitForTimeout(2000);
      await expect(files(app)).toBeEmpty();
      await side(app, 'chat');
      await shows(app, 'A');
      await there();
      // from a new chat nothing was done in yet
      await newChat(app);
      await app.evaluate((b) => document.querySelector(b).click(), button);
      await side(app, 'rp');
      await app.waitForTimeout(2000);
      await expect(files(app)).toBeEmpty();
      await side(app, 'chat');
      await there();
    });
});

test('hands-free: another chat opens while it listens, and your words are not sent there', async ({ app, request }) => {
  await app.addInitScript(() => {
    const ls = {};
    globalThis.__ocmSpeech = {
      addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
      speak: async () => {},
      stop: async () => {},
      micPermission: async () => ({ granted: true }),
      startLive: async () => void setTimeout(() => (ls.liveResult || []).forEach((f) => f({ text: 'only for A' })), 1500),
      stopLive: async () => {},
      listen: async () => ({ text: '' }),
      voices: async () => ({ voices: [], engines: [] }),
      keepScreen: async () => {},
    };
  });
  await seed(app, chat('A', 'chat'), chat('B', 'rp'));
  await open(app, 'A');
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect(app.locator('#voice-mode')).toBeVisible();
  await link(app, 'B');
  await shows(app, 'B');
  await expect(app.locator('#voice-mode')).toBeHidden();
  await app.waitForTimeout(500);
  await shows(app, 'B');
  await expect(box(app)).toHaveValue('');
  await side(app, 'chat');
  await shows(app, 'A');
  await expect(box(app)).toHaveValue('only for A');
  const sent = (await (await request.get(globalThis.__MOCK + '/__requests')).json()).filter((r) => r.messages);
  expect(sent).toHaveLength(0);
});

test.describe('a locked chat that is still being unlocked', () => {
  const lock = () => {
    globalThis.__asked = 0;
    globalThis.__pass = true;
    globalThis.__ocmLock = {
      state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }),
      set: async (o) => o,
      ask: async () => (globalThis.__asked++, await new Promise((r) => setTimeout(r, globalThis.__slow || 0)), globalThis.__pass ? { ok: true, why: '' } : { ok: false, why: 'cancelled' }),
      chat: async () => {},
      addListener: async () => ({ remove() {} }),
    };
  };
  const start = async (app) => {
    await app.addInitScript(lock);
    await seed(app, chat('A', 'chat'), { ...chat('L', 'rp'), locked: true, lockName: 'Chat L' });
    await open(app, 'A');
    await side(app, 'rp');
    await link(app, 'L');
    await shows(app, 'L');
    await side(app, 'chat');
    await shows(app, 'A');
    await app.evaluate(() => ((globalThis.__asked = 0), (globalThis.__slow = 500)));
  };
  test('to it, away and to it again: asked once, and it never comes up over the other side once you are there', async ({ app }) => {
    await start(app);
    await app.evaluate(() => ['rp', 'chat', 'rp'].forEach((m) => document.querySelector(`.mode-tab[data-mode="${m}"]`).click()));
    await app.waitForTimeout(600);
    await side(app, 'chat');
    await app.waitForTimeout(1200);
    await shows(app, 'A');
    expect(await app.evaluate(() => globalThis.__asked)).toBe(1);
    // from a notification, and you went to the other chat before the answer
    await side(app, 'rp');
    await shows(app, 'L');
    await side(app, 'chat');
    await shows(app, 'A');
    await link(app, 'L');
    await side(app, 'rp');
    await side(app, 'chat');
    await app.waitForTimeout(1200);
    await shows(app, 'A');
    await app.evaluate(() => ((globalThis.__asked = 0), (globalThis.__pass = false)));
    await side(app, 'rp'); // shut again
    await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBe(1);
  });
  test('its unlock is cancelled while the chat you came back to was being read: that one opens', async ({ app }) => {
    await start(app);
    await side(app, 'rp');
    await app.evaluate(() => (globalThis.__pass = false));
    await app.addInitScript(() => {
      globalThis.__pass = false;
      globalThis.__slow = 1500;
      const begin = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (names, mode) {
        const t = begin.call(this, names, mode);
        if (mode !== 'readwrite' && String(names) === 'messages') Object.defineProperty(t, 'oncomplete', { set: (f) => t.addEventListener('complete', () => setTimeout(f, 800)) });
        return t;
      };
    });
    await restart(app);
    await app.evaluate(() => {
      document.querySelector('.mode-tab[data-mode="chat"]').click();
      globalThis.__ocmDeepLink('chronicle://open?conv=L');
    });
    await app.waitForTimeout(2800);
    await shows(app, 'A');
    await expect(app.locator('.side-wait')).toHaveCount(0);
  });
});
