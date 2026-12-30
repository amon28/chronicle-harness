import { chromium, devices } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, send, MOCK } from './helpers.js';
import { BUILTIN_PERSONAS } from '../../src/personas.js';

// Decision 750: Chat and Roleplay each remember the chat that is open there. A tap on the other side opened a new, empty
// chat every time, and what you had typed went along to it.
const START = Date.now() - 1e7;
const PEOPLE = [...BUILTIN_PERSONAS.map((p) => ({ ...p, builtin: true })), { id: 'p_sera', name: 'Seraphina', cardMode: true, prompt: '', card: { description: 'A guardian of the glade.', first_mes: '*She looks up.* "You are safe here."' } }];
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const chat = (id, side, n = 40, more = {}) => ({
  id,
  title: `Chat ${id}`,
  createdAt: START,
  updatedAt: START,
  personaId: side === 'rp' ? 'roleplay' : 'general',
  messages: Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${id} message ${i}. ` + (i % 2 ? 'Some words that wrap over a few lines on a phone screen. '.repeat(4 + (i % 5) * 6) : 'A question?'), at: START + i, ...(side === 'rp' && i % 2 ? { personaId: 'roleplay' } : {}) })),
  ...more,
});
const ready = (app) => app.waitForSelector('body[data-ready="1"]');
const restart = async (app) => {
  await app.reload();
  await ready(app);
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
const scrim = (app) => app.evaluate(() => document.body.classList.contains('drawer-open') && document.getElementById('scrim').click());
/** A tap on Chat or Roleplay, as with the finger: the side menu is opened and closed again. */
const side = async (app, m) => {
  await app.evaluate(() => document.body.classList.contains('drawer-open') || document.getElementById('menu-btn').click());
  await app.click(`.mode-tab[data-mode="${m}"]`);
  await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', m);
  await scrim(app);
};
const open = async (app, id) => {
  await app.evaluate(() => document.body.classList.contains('drawer-open') || document.getElementById('menu-btn').click());
  await app.click(`.conv-title:has-text("Chat ${id}")`);
  await shows(app, id);
};
const newChat = async (app) => {
  await app.click('#menu-btn');
  await app.click('#drawer-new');
};
/** This seeded chat is on the screen (its last message). */
const shows = (app, id) => expect(app.locator('#messages > .msg').last()).toContainText(`${id} message`);
const empty = (app) => expect(app.locator('#messages > .msg.user')).toHaveCount(0);
/** A chat opened on each side: A in Chat, B in Roleplay, which is the one shown. */
const both = async (app, a = {}, b = {}) => {
  await seed(app, chat('A', 'chat', 40, a), chat('B', 'rp', 40, b));
  await open(app, 'A');
  await side(app, 'rp');
  await open(app, 'B');
};
const place = (app) =>
  app.evaluate(() => {
    const m = document.getElementById('messages');
    const top = m.getBoundingClientRect().top;
    return Number([...m.querySelectorAll(':scope > .msg[data-mi]')].find((x) => x.getBoundingClientRect().bottom > top + 8)?.dataset.mi);
  });
const readAt = (app, i) =>
  app.evaluate(async (i) => {
    const m = document.getElementById('messages');
    const node = () => m.querySelector(`:scope > .msg[data-mi="${i}"]`);
    for (let k = 0; k < 200 && !node(); k++) {
      m.scrollTop = 0;
      await new Promise((r) => setTimeout(r, 50));
    }
    for (let k = 0; k < 6; k++) {
      node().scrollIntoView({ block: 'start' });
      await new Promise((r) => setTimeout(r, 100));
    }
  }, i);
const attach = async (app, name = 'notes.txt') => {
  await app.setInputFiles('#file-input', name.endsWith('.png') ? { name, mimeType: 'image/png', buffer: PNG } : { name, mimeType: 'text/plain', buffer: Buffer.from('hello from ' + name) });
  await expect(app.locator('#attachments')).toContainText(name);
};
const requests = async (request) => (await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages);
const chatsNow = (app) => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result.map((c) => ({ id: c.id, title: c.title, users: (c.messages || []).filter((m) => m.role === 'user').map((m) => m.content) }))))));
/** The messages of a chat are read slowly from the database. */
const slowDb = (ms) => {
  const begin = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (names, mode) {
    const t = begin.call(this, names, mode);
    if (mode !== 'readwrite' && String(names) === 'messages') Object.defineProperty(t, 'oncomplete', { set: (f) => t.addEventListener('complete', () => setTimeout(f, ms)) });
    return t;
  };
};

test('both ways: the chat, the reading place, the words and what is attached are there again', async ({ app }) => {
  await seed(app, chat('A', 'chat'), chat('B', 'rp'));
  await open(app, 'A');
  await readAt(app, 22);
  await app.fill('#input', 'words for A');
  await attach(app);
  await side(app, 'rp');
  await empty(app); // nothing was open here yet
  await expect(box(app)).toHaveValue('');
  await expect(app.locator('#attachments')).toBeEmpty();
  await open(app, 'B');
  await readAt(app, 15);
  await app.fill('#input', 'words for B');
  for (let i = 0; i < 2; i++) {
    await side(app, 'chat');
    await shows(app, 'A');
    await expect(box(app)).toHaveValue('words for A');
    await expect(app.locator('#attachments')).toContainText('notes.txt');
    await app.waitForTimeout(700);
    expect(await place(app)).toBe(22);
    await side(app, 'rp');
    await shows(app, 'B');
    await expect(box(app)).toHaveValue('words for B');
    await expect(app.locator('#attachments')).toBeEmpty();
    await app.waitForTimeout(700);
    expect(await place(app)).toBe(15);
  }
});

test.describe('a new chat with words in it', () => {
  test.use({ appSettings: { personas: PEOPLE, prefs: { tools: true, toolWeb: false, toolPython: false } } });
  test('it is there again as it was set up, one on each side, and sends as itself; + New starts a new one', async ({ app, request }) => {
    await app.fill('#input', 'a new chat of mine');
    await attach(app);
    await app.click('#mode-btn');
    await app.click('#perm-options [data-perm="ask"]');
    const chip = await app.locator('#mode-btn').textContent();
    await side(app, 'rp');
    await expect(box(app)).toHaveValue('');
    await app.click('.persona-pick:has-text("Seraphina")');
    await app.locator('#cv-chat').click();
    await expect(app.locator('#messages .msg.assistant')).toHaveCount(1); // the greeting
    await app.fill('#input', 'I greet her');
    await side(app, 'chat');
    await expect(box(app)).toHaveValue('a new chat of mine');
    await expect(app.locator('#attachments')).toContainText('notes.txt');
    await expect(app.locator('#mode-btn')).toHaveText(chip);
    await side(app, 'rp');
    await expect(box(app)).toHaveValue('I greet her');
    await expect(app.locator('#messages .msg.assistant')).toHaveCount(1);
    await send(app, 'I greet her');
    await expect(app.locator('.msg.user')).toHaveCount(1);
    await side(app, 'chat');
    await empty(app);
    await expect(box(app)).toHaveValue('a new chat of mine');
    await app.click('#send-btn');
    await expect(app.locator('.msg.user')).toContainText('notes.txt');
    await expect.poll(async () => (await chatsNow(app)).map((c) => c.users.join()).sort()).toEqual(['I greet her', 'a new chat of mine']);
    const last = (await requests(request)).at(-1);
    expect(JSON.stringify(last.messages)).not.toContain('I greet her');
    await side(app, 'rp');
    await expect(app.locator('.msg.user')).toContainText('I greet her');
    await newChat(app);
    await empty(app);
    await side(app, 'chat');
    await expect(app.locator('.msg.user')).toContainText('a new chat of mine');
    await side(app, 'rp'); // the new one is the open one here now
    await empty(app);
  });

  test('after a restart the start shows the one you were typing in, and the other side has its own', async ({ app }) => {
    await app.fill('#input', 'typed in Chat');
    await attach(app, 'one.txt');
    await side(app, 'rp');
    await app.click('.persona-pick:has-text("Seraphina")');
    await app.locator('#cv-chat').click();
    await app.fill('#input', 'typed in Roleplay');
    await attach(app, 'two.txt');
    await app.waitForTimeout(1200); // (stored as you type)
    for (let i = 0; i < 2; i++) {
      await restart(app);
      await expect(box(app)).toHaveValue('typed in Roleplay');
      await expect(app.locator('#persona-name')).toContainText('Seraphina');
      await expect(app.locator('#attachments')).toContainText('two.txt');
      await expect(app.locator('#attachments')).not.toContainText('one.txt');
      await expect(app.locator('#unsent-bars')).toHaveCount(0);
    }
    await side(app, 'chat');
    await expect(box(app)).toHaveValue('typed in Chat');
    await expect(app.locator('#attachments')).toContainText('one.txt');
    await send(app, 'typed in Chat');
    await expect(app.locator('.msg.user')).toContainText('one.txt');
    await app.waitForTimeout(900);
    await restart(app); // sent: neither the words nor the file come back
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#attachments')).toBeEmpty();
    await side(app, 'rp');
    await expect(box(app)).toHaveValue('typed in Roleplay');
    await side(app, 'chat');
    await expect(app.locator('.msg.user')).toContainText('typed in Chat');
    await expect(app.locator('#attachments')).toBeEmpty();
    expect((await chatsNow(app)).length).toBe(1);
  });
});

test('after a restart each side opens the chat it had, at its place and with its words and files', async ({ app }) => {
  await both(app);
  await readAt(app, 15);
  await app.fill('#input', 'words for B');
  await side(app, 'chat');
  await readAt(app, 22);
  await app.fill('#input', 'words for A');
  await attach(app);
  await app.waitForTimeout(1200);
  await restart(app);
  await empty(app); // the app starts with a new chat, as before
  await expect(box(app)).toHaveValue('');
  await side(app, 'rp');
  await shows(app, 'B');
  await expect(box(app)).toHaveValue('words for B');
  await app.waitForTimeout(700);
  expect(await place(app)).toBe(15);
  await side(app, 'chat'); // not the empty one it started with
  await shows(app, 'A');
  await expect(box(app)).toHaveValue('words for A');
  await expect(app.locator('#attachments')).toContainText('notes.txt');
  await app.waitForTimeout(700);
  expect(await place(app)).toBe(22);
});

test('a reply goes on while you are on the other side, and is there when you come back', async ({ app }) => {
  await both(app);
  await side(app, 'chat');
  await app.fill('#input', 'STEPSTHENSLOW please');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await side(app, 'rp');
  await shows(app, 'B');
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  await send(app, 'and here I say this');
  await expect(app.locator('.msg.user').last()).toContainText('and here I say this');
  await side(app, 'chat');
  await expect(app.locator('.msg.user').last()).toContainText('STEPSTHENSLOW please');
  await app.waitForFunction(() => /Answer paragraph 2\./.test(document.querySelector('#messages')?.innerText || ''), null, { timeout: 30000 });
  await side(app, 'rp');
  await expect.poll(async () => JSON.stringify(await app.evaluate(() => [...document.querySelectorAll('.mode-tab.has-dot')].map((x) => x.dataset.mode))), { timeout: 30000 }).toBe('["chat"]'); // it ended there
  await expect(app.locator('.msg.user').last()).toContainText('and here I say this');
  await side(app, 'chat');
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  await expect(app.locator('#messages')).toContainText('Answer paragraph');
  const by = Object.fromEntries((await chatsNow(app)).map((c) => [c.id, c.users.at(-1)]));
  expect(by).toEqual({ A: 'STEPSTHENSLOW please', B: 'and here I say this' });
});

test('a deleted chat is not opened again: a new one', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await both(app);
  await side(app, 'chat');
  await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
  await app.click('#cm-delete');
  await expect(app.locator('.conv-item')).toHaveCount(0);
  await side(app, 'rp');
  await shows(app, 'B');
  await side(app, 'chat');
  await empty(app);
  // …deleted while you were on the other side (found by the search, which goes over both), and after a restart too
  await app.click('#menu-btn');
  await app.fill('#conv-search', 'Chat B');
  await app.waitForTimeout(400);
  await app.fill('#conv-search', '');
  await app.evaluate(async () => {
    const r = await new Promise((res) => ((q) => (q.onsuccess = () => res(q.result)))(indexedDB.open('chronicle')));
    await new Promise((res) => {
      const t = r.transaction(['conversations', 'messages'], 'readwrite');
      t.objectStore('conversations').delete('B');
      t.objectStore('messages').delete('B');
      t.oncomplete = res;
    });
  });
  await restart(app);
  await side(app, 'rp');
  await empty(app);
  await expect(box(app)).toHaveValue('');
});

test('an archived chat opens when it was the open one; the one you archive while it is open does not', async ({ app }) => {
  await both(app, {}, { archived: false });
  await side(app, 'chat');
  await app.click('#menu-btn');
  await app.click('.conv-item.active .conv-more');
  await app.evaluate(() => document.querySelector('#cm-archive').click());
  await empty(app);
  await side(app, 'rp');
  await shows(app, 'B');
  await side(app, 'chat');
  await empty(app);
  await app.click('#menu-btn');
  await app.getByText(/Archived/).first().click();
  await app.click('.conv-title:has-text("Chat A")');
  await shows(app, 'A');
  await side(app, 'rp');
  await side(app, 'chat');
  await shows(app, 'A');
});

test('a temporary chat is gone when you leave its side, with its words, and is remembered nowhere', async ({ app }) => {
  await both(app);
  await side(app, 'chat');
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  await send(app, 'a secret of mine');
  await app.fill('#input', 'half a secret');
  await side(app, 'rp');
  await shows(app, 'B');
  await expect(box(app)).toHaveValue('');
  await expect(app.locator('#temp-bar')).toBeHidden();
  await side(app, 'chat');
  await shows(app, 'A'); // the one before it
  await expect(box(app)).toHaveValue('');
  const kept = await app.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').get('unsent').onsuccess = (e) => res(JSON.stringify(localStorage) + JSON.stringify(e.target.result)));
  }));
  expect(kept).not.toContain('secret');
});

test.describe('models', () => {
  const pick = async (app, name) => {
    await app.click('#model-btn');
    await app.fill('#model-search', name);
    await app.locator('#model-sheet .model-item', { hasText: name }).first().click();
    await expect(app.locator('#model-name')).toHaveText(name);
  };
  test('the model picked in each chat is still picked when you come back', async ({ app }) => {
    await both(app, { model: 'glm-5.3' }, { model: 'glm-5.3' });
    await pick(app, 'DeepSeek V4 Pro');
    await side(app, 'chat');
    await expect(app.locator('#model-name')).toHaveText('GLM-5.3');
    await pick(app, 'DeepSeek V4.1 Flash'); // for its next message: its last reply was written by another
    await side(app, 'rp');
    await expect(app.locator('#model-name')).toHaveText('DeepSeek V4 Pro');
    await side(app, 'chat');
    await expect(app.locator('#model-name')).toHaveText('DeepSeek V4.1 Flash');
    await app.waitForTimeout(300);
    await restart(app);
    await side(app, 'rp');
    await expect(app.locator('#model-name')).toHaveText('DeepSeek V4 Pro');
  });
});

test.describe('with a slow database', () => {
  test('what you type and send right after the tap is for the chat you came for, not for the one you left', async ({ app, request }) => {
    await both(app);
    await app.addInitScript(slowDb, 1500);
    await restart(app);
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="chat"]').click()); // both are still being read
    await app.fill('#input', 'typed at once');
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="rp"]').click());
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('.side-wait')).toBeVisible();
    await app.fill('#input', 'sent at once');
    await app.click('#send-btn');
    await expect(app.locator('#messages')).toContainText('B message');
    await expect(app.locator('.msg.user').last()).toContainText('sent at once', { timeout: 15000 });
    await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 15000 });
    await side(app, 'chat');
    await shows(app, 'A');
    await expect(box(app)).toHaveValue('typed at once');
    const by = Object.fromEntries((await chatsNow(app)).map((c) => [c.id, c.users.at(-1)]));
    expect(by.B).toBe('sent at once');
    expect(by.A).toContain('A message 38');
    expect(Object.keys(by)).toHaveLength(2);
    expect((await requests(request)).filter((r) => JSON.stringify(r.messages).includes('sent at once'))).toHaveLength(1);
  });

  test('a file picked while the chat is still being opened: it says to wait, as the file would go into the wrong folder', async ({ app }) => {
    await both(app);
    await app.addInitScript(slowDb, 2500);
    await restart(app);
    await app.evaluate(() => document.querySelector('.mode-tab[data-mode="chat"]').click());
    await expect(app.locator('.side-wait')).toBeVisible();
    await app.evaluate(() => document.getElementById('cmp-attach').click());
    await expect(app.locator('#toast')).toContainText('Your chat is being opened');
    await shows(app, 'A');
    const picker = app.waitForEvent('filechooser', { timeout: 5000 });
    await app.evaluate(() => document.getElementById('cmp-attach').click());
    await picker;
  });

  test('twenty quick switches with typing between: each side has its own words', async ({ app }) => {
    test.setTimeout(90000);
    await both(app);
    await app.addInitScript(slowDb, 700);
    await restart(app);
    const said = await app.evaluate(async () => {
      const input = document.getElementById('input');
      const said = { chat: '', rp: '' };
      for (let i = 1; i <= 20; i++) { // (the start is in Roleplay)
        const m = i % 2 ? 'chat' : 'rp';
        document.querySelector(`.mode-tab[data-mode="${m}"]`).click();
        await new Promise((r) => setTimeout(r, (i * 37) % 160));
        input.value += ` ${m}${i}`;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        said[m] += ` ${m}${i}`;
        await new Promise((r) => setTimeout(r, (i * 53) % 120));
      }
      return said;
    });
    const words = (t) => t.split(/\s+/).filter(Boolean);
    await shows(app, 'B');
    await expect.poll(async () => words(await box(app).inputValue())).toEqual(words(said.rp));
    await side(app, 'chat');
    await shows(app, 'A');
    await expect.poll(async () => words(await box(app).inputValue())).toEqual(words(said.chat));
    expect((await chatsNow(app)).map((c) => c.users.length)).toEqual([20, 20]);
  });
});

test.describe('a locked chat', () => {
  const lock = () => {
    globalThis.__asked = 0;
    globalThis.__ocmLock = {
      state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }),
      set: async (o) => o,
      ask: async () => (globalThis.__asked++, await new Promise((r) => setTimeout(r, 200)), globalThis.__pass ? { ok: true, why: '' } : { ok: false, why: 'cancelled' }),
      chat: async () => {},
      addListener: async () => ({ remove() {} }),
    };
  };
  test('asks each time; cancelled, a new chat is shown and the next time it asks again', async ({ app }) => {
    await app.addInitScript(lock);
    await seed(app, chat('A', 'chat', 4), chat('B', 'rp', 4, { locked: true, lockName: 'Mine' }));
    await open(app, 'A');
    await side(app, 'rp');
    await app.evaluate(() => (globalThis.__pass = true));
    await app.click('#menu-btn');
    await app.click('.conv-title:has-text("Mine")');
    await shows(app, 'B');
    await app.fill('#input', 'words for B');
    await side(app, 'chat');
    await shows(app, 'A');
    await app.evaluate(() => ((globalThis.__pass = false), (globalThis.__asked = 0)));
    await side(app, 'rp');
    expect(await app.evaluate(() => document.querySelector('#messages').innerText)).not.toContain('B message');
    await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBe(1);
    await expect(app.locator('.side-wait')).toHaveCount(0);
    await empty(app);
    await expect(box(app)).toHaveValue('');
    await app.fill('#input', 'typed in the new one'); // (it is a chat of its own now)
    await app.fill('#input', '');
    await side(app, 'chat');
    await shows(app, 'A');
    await app.evaluate(() => (globalThis.__pass = true));
    await side(app, 'rp');
    await shows(app, 'B');
    await expect(box(app)).toHaveValue('words for B');
    expect(await app.evaluate(() => globalThis.__asked)).toBe(2);
    await side(app, 'chat');
    await restart(app); // and after a restart
    await side(app, 'rp');
    await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBe(1);
    await empty(app);
  });
  test('unlocked after you switched on: it is shut again, and asks the next time', async ({ app }) => {
    await app.addInitScript(lock);
    await seed(app, chat('A', 'chat', 4), chat('B', 'rp', 4, { locked: true, lockName: 'Mine' }));
    await open(app, 'A');
    await side(app, 'rp');
    await app.evaluate(() => (globalThis.__pass = true));
    await app.click('#menu-btn');
    await app.click('.conv-title:has-text("Mine")');
    await shows(app, 'B');
    await side(app, 'chat');
    await shows(app, 'A');
    await app.evaluate(() => {
      globalThis.__asked = 0;
      document.querySelector('.mode-tab[data-mode="rp"]').click(); // asks…
      document.querySelector('.mode-tab[data-mode="chat"]').click(); // …and you went back before the answer
    });
    await app.waitForTimeout(600);
    await shows(app, 'A');
    expect(await app.evaluate(() => globalThis.__asked)).toBe(1);
    await side(app, 'rp');
    await expect.poll(() => app.evaluate(() => globalThis.__asked)).toBe(2);
    await shows(app, 'B');
  });
});

test.describe('what comes from outside', () => {
  test.use({ appSettings: { personas: PEOPLE } });
  const link = (app, u) => app.evaluate((u) => globalThis.__ocmDeepLink(u), u);
  test('a notification, a share, a shortcut and a new chat by link open what they should; the other side stays as it was', async ({ app }) => {
    await seed(app, chat('A', 'chat'), chat('B', 'rp'), chat('C', 'rp', 6));
    await open(app, 'A');
    await app.fill('#input', 'words for A');
    await link(app, 'chronicle://open?conv=C');
    await shows(app, 'C');
    await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', 'rp');
    await expect(box(app)).toHaveValue('');
    await side(app, 'chat');
    await shows(app, 'A');
    await expect(box(app)).toHaveValue('words for A');
    await side(app, 'rp');
    await shows(app, 'C');
    // shared from another app: a new chat on the Chat side
    await app.evaluate(() => globalThis.__ocmOnShare({ text: 'https://example.com/post', files: [] }));
    await app.click('#share-actions .menu-item:has-text("Just open it")');
    await expect(box(app)).toHaveValue('https://example.com/post');
    await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', 'chat');
    await side(app, 'rp');
    await shows(app, 'C');
    await side(app, 'chat');
    await expect(box(app)).toHaveValue('https://example.com/post');
    // a character's shortcut, from Chat: a new roleplay with it (it has none yet)
    await link(app, 'chronicle://new?persona=p_sera');
    await expect(app.locator('#persona-name')).toContainText('Seraphina');
    await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', 'rp');
    await expect(box(app)).toHaveValue('');
    await side(app, 'chat');
    await expect(box(app)).toHaveValue('https://example.com/post');
    await side(app, 'rp');
    await expect(app.locator('#persona-name')).toContainText('Seraphina');
  });

  test('words in a new chat that a link takes the place of wait for the next new chat', async ({ app }) => {
    await seed(app, chat('A', 'chat', 6), chat('B', 'rp', 6));
    await app.fill('#input', 'half a long message');
    await attach(app);
    await side(app, 'rp');
    await open(app, 'B');
    await link(app, 'chronicle://open?conv=A');
    await shows(app, 'A');
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#toast')).toContainText('kept for your next new chat');
    await newChat(app);
    await expect(box(app)).toHaveValue('half a long message');
    await expect(app.locator('#attachments')).toContainText('notes.txt');
  });
});

test('a tab tapped before the start has read what was open: that chat all the same, with its words', async ({ app }) => {
  await both(app);
  await app.fill('#input', 'words for B');
  await side(app, 'chat');
  await app.waitForTimeout(300);
  await app.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const r = get.call(this, key);
      if (key !== 'unsent') return r;
      const late = {};
      r.onsuccess = () => setTimeout(() => ((late.result = r.result), late.onsuccess?.()), 1500);
      return late;
    };
    const t = setInterval(() => {
      if (!document.querySelector('#messages .empty') || document.body.dataset.ready) return;
      clearInterval(t);
      globalThis.__early = true;
      document.querySelector('.mode-tab[data-mode="rp"]').click();
    }, 10);
  });
  await restart(app);
  expect(await app.evaluate(() => globalThis.__early)).toBe(true);
  await shows(app, 'B');
  await expect(box(app)).toHaveValue('words for B');
  await side(app, 'chat');
  await shows(app, 'A');
});

test('what is attached is too big to be stored: after a restart it is named, to be attached again', async ({ app }) => {
  await both(app);
  await side(app, 'chat');
  for (const n of ['one', 'two', 'three', 'four']) await app.setInputFiles('#file-input', { name: `${n}.txt`, mimeType: 'text/plain', buffer: Buffer.alloc(9e6, 'words and more ') });
  await expect(app.locator('#attachments .file-chip')).toHaveCount(4, { timeout: 20000 });
  await app.waitForTimeout(1500);
  await restart(app);
  await side(app, 'rp');
  await side(app, 'chat');
  await expect(app.locator('#toast')).toContainText('Attach again: one.txt, two.txt, three.txt, four.txt');
  await expect(app.locator('#attachments')).toBeEmpty();
  await app.waitForTimeout(1200);
  await restart(app); // named once
  await side(app, 'rp');
  await side(app, 'chat');
  await shows(app, 'A');
  await app.waitForTimeout(500);
  expect(await app.locator('#toast').textContent()).not.toContain('Attach again');
});

test('a message still being got ready when you switch stays in the box of its chat, and is not sent in the other', async ({ app, request }) => {
  await both(app);
  await side(app, 'chat');
  await attach(app); // (a file goes into the chat's workspace first: the message is not in the chat at once)
  await app.fill('#input', 'for A only');
  await app.evaluate(() => {
    document.getElementById('send-btn').click();
    document.querySelector('.mode-tab[data-mode="rp"]').click();
  });
  await shows(app, 'B');
  await app.waitForTimeout(1500);
  await expect(box(app)).toHaveValue('');
  await expect(app.locator('#attachments')).toBeEmpty();
  await expect(app.locator('#messages')).not.toContainText('for A only');
  await side(app, 'chat');
  const inBox = (await box(app).inputValue()) === 'for A only' && (await app.locator('#attachments').textContent()).includes('notes.txt');
  const sent = (await requests(request)).filter((r) => JSON.stringify(r.messages).includes('for A only')).length;
  expect(inBox ? 1 : 0, 'once: in the box, or sent').toBe(1 - sent);
  expect((await chatsNow(app)).find((c) => c.id === 'B').users).toHaveLength(20);
});

// ---------- found by the second look at decision 750 ----------
/** Reading a picked file takes this long. */
const slowFiles = (ms) => {
  const read = Blob.prototype.arrayBuffer;
  Blob.prototype.arrayBuffer = async function () {
    await new Promise((r) => setTimeout(r, ms));
    return read.call(this);
  };
};
const RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC', 'base64');

test.describe('what is attached, over a restart', () => {
  test.use({ appSettings: { model: 'kimi-k3' } });
  test('a picture that waits is not dropped because another one was sent meanwhile', async ({ app }) => {
    const pic = 'data:image/png;base64,' + PNG.toString('base64');
    const a = chat('A', 'chat', 4);
    Object.assign(a.messages[2], { images: [pic], content: 'Look at this' });
    await seed(app, a, chat('B', 'rp', 4));
    await open(app, 'A');
    await app.setInputFiles('#file-input', { name: 'waits.png', mimeType: 'image/png', buffer: RED });
    await expect(app.locator('#attachments img')).toHaveCount(1);
    await app.waitForTimeout(1000); // (stored)
    // the older message, with a picture of its own, is changed and sent again; the one that waits is back in the box
    await app.locator('.msg.user').last().locator('[aria-label^="Edit"]').click();
    await app.fill('#input', 'Look at this again');
    await app.click('#send-btn');
    await expect(app.locator('.msg.user').last()).toContainText('Look at this again');
    await app.waitForFunction(() => !document.body.classList.contains('streaming'));
    await expect(app.locator('#attachments img')).toHaveCount(1);
    await app.waitForTimeout(900);
    await restart(app);
    await side(app, 'rp');
    await side(app, 'chat');
    await expect(app.locator('.msg.user').last()).toContainText('Look at this again');
    await expect(app.locator('#attachments img')).toHaveCount(1);
  });

  test('of two files, only the one that was sent is taken for sent', async ({ app }) => {
    await seed(app, chat('A', 'chat', 4), chat('B', 'rp', 4));
    await open(app, 'A');
    await attach(app, 'one.txt');
    await attach(app, 'two.txt');
    await app.waitForTimeout(1000);
    // closed after the message was saved, before what it took along was forgotten here
    await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
      const t = e.target.result.transaction(['conversations', 'messages', 'kv'], 'readwrite');
      t.objectStore('messages').get('A').onsuccess = (q) => t.objectStore('messages').put([...q.target.result, { role: 'user', content: 'one of them', at: Date.now(), files: [{ name: 'one.txt', size: 18, text: 'hello from one.txt' }] }], 'A');
      t.oncomplete = res;
    })));
    await restart(app);
    await side(app, 'rp');
    await side(app, 'chat');
    await expect(app.locator('.msg.user').last()).toContainText('one of them');
    await expect(app.locator('#attachments')).toContainText('two.txt');
    await expect(app.locator('#attachments')).not.toContainText('one.txt');
  });
});

test('a chat deleted from the list takes what was attached in it along, at once', async ({ app }) => {
  app.on('dialog', (d) => d.accept());
  await both(app);
  await side(app, 'chat');
  await attach(app);
  const boxes = () => app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').getAllKeys().onsuccess = (k) => res(k.target.result.filter((x) => String(x).startsWith('box:')))))));
  await expect.poll(boxes).toEqual(['box:A']);
  await restart(app); // (nothing is done in the new chat it starts with)
  await app.click('#menu-btn');
  await app.click('.conv-item:has-text("Chat A") .conv-more');
  await app.click('#cm-delete');
  await expect(app.locator('.conv-item')).toHaveCount(0);
  await expect.poll(boxes).toEqual([]);
});

test('sent before the messages are drawn: it goes to this chat, once, and the view is at the end, not at the old place', async ({ app, request }) => {
  await both(app);
  await side(app, 'chat');
  await readAt(app, 22);
  await side(app, 'rp');
  await shows(app, 'B');
  await app.evaluate(() => {
    document.querySelector('.mode-tab[data-mode="chat"]').click();
    if (document.querySelector('#messages > .msg')) throw new Error('drawn already');
    const i = document.getElementById('input');
    i.value = 'very quick';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('send-btn').click();
  });
  await expect(app.locator('.msg.user').last()).toContainText('very quick');
  await app.waitForFunction(() => !document.body.classList.contains('streaming') && document.querySelector('.msg.assistant:last-child .msg-actions'));
  await expect(app.locator('.msg.user:has-text("very quick")')).toHaveCount(1);
  await expect.poll(() => app.evaluate(() => ((m) => m.scrollHeight - m.scrollTop - m.clientHeight)(document.getElementById('messages')))).toBeLessThan(60);
  expect((await requests(request)).filter((r) => JSON.stringify(r.messages).includes('very quick'))).toHaveLength(1);
});

test('closed right after a quick send: the first half of the message, stored while you typed, is no draft any more', async ({ app }) => {
  const a = chat('A', 'chat', 4);
  a.messages.push({ role: 'user', content: 'the first half and the rest', at: START + 9000 });
  await seed(app, a, chat('B', 'rp', 4));
  for (const [text, at, left] of [['the first half', START + 8500, ''], ['the first half', START + 9500, 'the first half']]) {
    await app.evaluate(([text, at]) => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
      const t = e.target.result.transaction('kv', 'readwrite');
      t.objectStore('kv').put({ at: Date.now() + 5000, ocm_draft: JSON.stringify({ text, conv: 'A', at, saved: 1 }), ocm_sides: '{"chat":{"id":"A"}}' }, 'unsent');
      t.oncomplete = res;
    })), [text, at]);
    await restart(app);
    await side(app, 'rp');
    await side(app, 'chat');
    await expect(app.locator('.msg.user').last()).toContainText('and the rest');
    await expect(box(app)).toHaveValue(left); // (typed after it: that is a draft)
  }
});

test('the start begins with words of yours in the box: what is attached in the chat that was open there is kept', async ({ app }) => {
  await seed(app, chat('A', 'chat', 6), chat('B', 'chat', 6));
  await app.fill('#input', 'for later');
  await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://open?conv=A')); // the words wait for the next new chat
  await shows(app, 'A');
  if (await box(app).inputValue()) await app.fill('#input', '');
  await attach(app);
  await app.waitForTimeout(1500); // stored
  // typed at once, before the chats are read
  await app.addInitScript(() => {
    if (window !== top) return;
    document.addEventListener('DOMContentLoaded', () => {
      const i = document.getElementById('input');
      i.value = 'quick words';
      i.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  await restart(app);
  await expect(box(app)).toHaveValue('quick words');
  await empty(app);
  await app.waitForTimeout(1500);
  await open(app, 'A');
  await expect(app.locator('#attachments')).toContainText('notes.txt');
});

/** The app goes to the back (or comes to the front again), as Android tells it. */
const hidden = (app, on) =>
  app.evaluate((on) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => on });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (on ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, on);

test('back in the app while it still runs: the chat you had open, at its place, with its words and file', async ({ app }) => {
  await both(app);
  for (const [m, id, at] of [['rp', 'B', 15], ['chat', 'A', 22]]) {
    await side(app, m);
    await shows(app, id);
    await readAt(app, at);
    await app.fill('#input', 'words for ' + id);
    await attach(app);
    await hidden(app, true);
    await app.waitForTimeout(3000);
    await hidden(app, false);
    await app.waitForTimeout(2500);
    await shows(app, id);
    await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', m);
    expect(await place(app)).toBe(at);
    await expect(box(app)).toHaveValue('words for ' + id);
    await expect(app.locator('#attachments')).toContainText('notes.txt');
  }
});

test('unsent in several chats of one side, then a new start: each chat has its own words and file again', async ({ app }) => {
  await seed(app, chat('A', 'chat', 6), chat('C', 'chat', 6), chat('D', 'chat', 6));
  for (const id of ['A', 'C', 'D']) {
    await open(app, id);
    await app.fill('#input', 'words for ' + id);
    await attach(app, `file-${id}.txt`);
  }
  await app.waitForTimeout(1200);
  for (let i = 0; i < 2; i++) {
    await restart(app);
    await empty(app);
    await expect(box(app)).toHaveValue('');
    await expect(app.locator('#attachments')).toBeEmpty();
    for (const id of ['A', 'C', 'D']) {
      await open(app, id);
      await expect(box(app)).toHaveValue('words for ' + id);
      await expect(app.locator('#attachments')).toHaveText(new RegExp(`file-${id}\\.txt`));
      await expect(app.locator('#attachments')).not.toContainText(`file-${id === 'A' ? 'C' : 'A'}.txt`);
    }
    await app.waitForTimeout(900);
  }
  // sent, or the chat deleted: nothing of it stays
  await open(app, 'A');
  await send(app, 'words for A');
  await open(app, 'C');
  await app.waitForTimeout(900);
  const stored = () => app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => (e.target.result.transaction('kv').objectStore('kv').getAllKeys().onsuccess = (r) => res(r.target.result.filter((k) => String(k).startsWith('box:')).sort())))));
  await expect.poll(stored).toEqual(['box:C', 'box:D']);
});

test('a damaged record of the open chats: the app starts, both sides work', async ({ app }) => {
  await both(app);
  await app.waitForTimeout(1000);
  await app.evaluate(() => new Promise((res) => (indexedDB.open('chronicle').onsuccess = (e) => {
    const t = e.target.result.transaction('kv', 'readwrite');
    const sides = { chat: { id: 'n1', conv: { id: 'n1', messages: 'broken' } }, rp: { id: 'B' } };
    t.objectStore('kv').put({ at: Date.now() + 5000, ocm_sides: JSON.stringify(sides) }, 'unsent');
    t.objectStore('kv').put({ at: 1, list: [null, 5, { kind: 'image' }, { kind: 'file', name: 'good.txt', size: 4, text: 'good' }] }, 'box:B');
    t.oncomplete = res;
  })));
  await restart(app);
  await side(app, 'chat');
  await empty(app);
  await side(app, 'rp');
  await shows(app, 'B');
  await expect(app.locator('#attachments .file-chip')).toHaveCount(1);
  await expect(app.locator('#attachments')).toContainText('good.txt');
});

test('a file still being read as you switch stays with the new chat it was picked in', async ({ app }) => {
  await app.addInitScript(slowFiles, 1200);
  await both(app);
  await side(app, 'chat');
  await restart(app); // (it starts with a new chat you did nothing in yet)
  await app.setInputFiles('#file-input', { name: 'late.txt', mimeType: 'text/plain', buffer: Buffer.from('late') });
  await side(app, 'rp');
  await shows(app, 'B');
  await app.waitForTimeout(1800);
  await expect(app.locator('#attachments')).not.toContainText('late.txt');
  await side(app, 'chat');
  await empty(app);
  await expect(app.locator('#attachments')).toContainText('late.txt');
});

test('something shared with a file, and you switch before it is read: what is typed in the other chat is not sent', async ({ app, request }) => {
  await app.addInitScript(slowFiles, 1200);
  await both(app);
  await app.fill('#input', 'not ready yet');
  await app.evaluate(() => globalThis.__ocmOnShare({ text: '', files: [{ name: 'report.txt', mime: 'text/plain', base64: btoa('a report') }] }));
  await app.click('#share-actions .menu-item:has-text("Summarize it")');
  await expect(app.locator('.mode-tab.active')).toHaveAttribute('data-mode', 'chat');
  await side(app, 'rp');
  await shows(app, 'B');
  await app.waitForTimeout(2000);
  await expect(box(app)).toHaveValue('not ready yet');
  expect(await requests(request)).toHaveLength(0);
  await side(app, 'chat');
  await expect(box(app)).toHaveValue(/Summarize this file/);
  await expect(app.locator('#attachments')).toContainText('report.txt');
});

test('words you dictate go to the chat you began in', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.SpeechRecognition = globalThis.webkitSpeechRecognition = class {
      start() {
        setTimeout(() => (this.onresult?.({ results: [[{ transcript: 'said in A' }]] }), this.onend?.()), 1500);
      }
      stop() {}
      abort() {}
    };
  });
  await both(app);
  await side(app, 'chat');
  await app.fill('#input', 'before');
  await app.evaluate(() => document.getElementById('mic-btn').click());
  await side(app, 'rp');
  await shows(app, 'B');
  await app.waitForTimeout(2000);
  await expect(box(app)).toHaveValue('');
  await side(app, 'chat');
  await expect(box(app)).toHaveValue('before said in A');
});

test('another chat tapped right after a switch, and it cannot be read: the chat you came to is drawn all the same', async ({ app }) => {
  await app.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === 'messages' && key === 'C') throw new Error('unreadable');
      return get.call(this, key);
    };
  });
  await seed(app, chat('A', 'chat', 8), chat('C', 'chat', 8), chat('B', 'rp', 8));
  await app.waitForTimeout(1500); // (their messages are a record of their own by then)
  await restart(app);
  await open(app, 'A');
  await side(app, 'rp');
  await open(app, 'B');
  await app.evaluate(() => {
    document.querySelector('.mode-tab[data-mode="chat"]').click();
    [...document.querySelectorAll('.conv-title')].find((x) => x.textContent.includes('Chat C')).click();
  });
  await expect(app.locator('#toast')).toContainText('Could not read this chat');
  await scrim(app);
  await shows(app, 'A');
});

// killed (SIGKILL) a moment after a switch: localStorage reaches the disk seconds late, so this is in the database at once
test.describe('killed by the phone right after a switch', () => {
  let dir;
  let ctx;
  const start = async () => {
    ctx = await chromium.launchPersistentContext(dir, { ...devices['Pixel 7'], baseURL: 'http://localhost:4173' });
    await ctx.addInitScript((seed) => {
      globalThis.__ocmNpmHttp = async () => ({ status: 404, body: '' });
      if (!localStorage.getItem('ocm.settingsInIdb') && !localStorage.getItem('ocm.settings')) localStorage.setItem('ocm.settings', JSON.stringify(seed));
    }, { apiKey: 'good', proxyUrl: MOCK, model: 'glm-5.3', prefs: { learn: false, autoTitle: false, tools: false, userName: 'Alex' } });
    const page = ctx.pages()[0] || (await ctx.newPage());
    await page.goto('/');
    await ready(page);
    return page;
  };
  test.beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sides750-'))));
  test.afterEach(async () => {
    await ctx?.close().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  test('the start always shows a new chat, never the last one: on both sides, from the back or killed at once; what was unsent is in its chat', async () => {
    let app = await start();
    await send(app, 'Alpha chat');
    await side(app, 'rp');
    await send(app, 'Beta chat');
    for (const [m, title, back] of [['rp', 'Beta', true], ['chat', 'Alpha', true], ['rp', 'Beta', false], ['chat', 'Alpha', false]]) {
      await side(app, m);
      await expect(app.locator('.msg.user')).toContainText(title);
      await app.fill('#input', `unsent for ${title}`);
      if (!(await app.locator('#attachments').textContent()).includes(title)) await attach(app, `${title}.txt`);
      if (back) await hidden(app, true);
      await app.waitForTimeout(back ? 300 : 1500);
      const gone = new Promise((r) => ctx.once('close', r));
      execFileSync('pkill', ['-9', '-f', `user-data-dir=${dir}`]);
      await gone;
      app = await start();
      await app.waitForTimeout(1500);
      await empty(app);
      await expect(box(app)).toHaveValue('');
      await expect(app.locator('#attachments')).toBeEmpty();
      await app.evaluate(() => document.getElementById('menu-btn').click());
      await app.click(`.mode-tab[data-mode="${m}"]`);
      await app.click(`.conv-title:has-text("${title}")`);
      await expect(app.locator('.msg.user')).toContainText(title);
      await expect(box(app)).toHaveValue(`unsent for ${title}`);
      await expect(app.locator('#attachments')).toContainText(`${title}.txt`);
      await scrim(app);
    }
  });
  test('both sides come back, the new chat with its words and its file too', async () => {
    let app = await start();
    await send(app, 'Alpha chat');
    await side(app, 'rp');
    await app.fill('#input', 'typed in a new roleplay');
    await attach(app);
    await app.waitForTimeout(1500);
    await side(app, 'chat');
    await app.waitForTimeout(300);
    const gone = new Promise((r) => ctx.once('close', r));
    execFileSync('pkill', ['-9', '-f', `user-data-dir=${dir}`]);
    await gone;
    app = await start();
    await side(app, 'rp');
    await expect(box(app)).toHaveValue('typed in a new roleplay');
    await expect(app.locator('#attachments')).toContainText('notes.txt');
    await side(app, 'chat');
    await expect(app.locator('.msg.user')).toContainText('Alpha chat');
    await expect(box(app)).toHaveValue('');
  });
});
