// A long roleplay's story memory reads the whole chat, and a roleplay with one
// character remembers in batches.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const headers = { 'access-control-allow-origin': '*' };
const sse = (text) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', ...headers },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
});
/** Story requests go through answer(user text, n) → text, or null for an error. → what was asked. */
const story = async (app, answer) => {
  const asked = [];
  await app.route(`${MOCK}/**`, async (route) => {
    let body = null;
    try {
      body = route.request().postDataJSON();
    } catch {}
    if (!String(body?.messages?.[0]?.content).startsWith('You keep the "story memory"')) return route.continue();
    asked.push(body.messages.at(-1).content);
    const text = await answer(asked.at(-1), asked.length);
    return route.fulfill(text == null ? { status: 500, headers, body: '{"error":{"message":"down"}}' } : sse(text));
  });
  return asked;
};
const chat = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const g = globalThis.__ocmChatsReq();
        g.onsuccess = () => res(g.result.find((c) => c.id === 'long') || g.result.find((c) => c.messages.some((m) => m.role === 'user')) || null);
      }),
  );
async function startRoleplay(app) {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
}
/** A roleplay of n numbered messages of `size` characters, open. */
async function longChat(app, n, size, extra = {}, each = null) {
  await startRoleplay(app);
  await send(app, 'I look around.');
  await expect.poll(async () => (await chat(app))?.messages.length || 0).toBeGreaterThan(1);
  await app.waitForTimeout(300);
  const old = await chat(app);
  const pid = old.messages.at(-1).personaId;
  const START = Date.now() - 1e6;
  const c = { id: 'long', title: 'The long one', createdAt: START, updatedAt: Date.now() + 1000, personaId: old.personaId, ...extra };
  c.messages = Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `No. ${i}: ${'word '.repeat(size / 5)}`.trim(), at: START + i, ...(i % 2 ? { personaId: pid } : {}) }));
  if (each) c.messages = c.messages.map(each);
  await app.evaluate(
    (conv) =>
      new Promise((resolve) => {
        const q = indexedDB.open('chronicle');
        q.onsuccess = () => {
          const t = q.result.transaction('conversations', 'readwrite');
          t.objectStore('conversations').put(conv);
          t.oncomplete = resolve;
        };
      }),
    c,
  );
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('.conv-title:has-text("The long one")');
  await expect(app.locator('.msg').last()).toContainText(`No. ${n - 1}:`);
}
const numbers = (asked) => asked.flatMap((t) => [...t.split('NEW MESSAGES:')[1].matchAll(/No\. (\d+):/g)].map((m) => +m[1]));
const upTo = (n) => Array.from({ length: n }, (_, i) => i);
const memoryIn = (t) => t.split('EXISTING STORY MEMORY:\n')[1].split('\n\nNEW MESSAGES:')[0];
const openStory = async (app) => {
  await app.click('#persona-name-btn');
  await app.click('#story-box > summary');
};
const rebuild = async (app) => {
  await openStory(app);
  app.once('dialog', (d) => d.accept());
  await app.click('#story-rebuild');
};

test.describe('the story memory of a long chat', () => {
  test.use({ appSettings: { prefs: { storyEvery: 32, learn: false } } });

  test('"Rebuild from whole chat" reads all of it, each part with the memory so far', async ({ app }) => {
    const seen = [];
    const asked = await story(app, async (_, n) => (seen.push(await app.locator('#story-info').textContent()), `- Memory ${n}.`));
    await longChat(app, 400, 750);
    asked.length = 0;
    await rebuild(app);
    await expect(app.locator('#story-info')).toContainText('Covers the first 400 messages');
    expect(numbers(asked)).toEqual(upTo(400));
    expect(asked.length).toBeGreaterThan(5);
    expect(memoryIn(asked[0])).toContain('empty');
    expect(memoryIn(asked[2])).toBe('- Memory 2.');
    expect(seen.some((t) => /part 2 of 7/.test(t))).toBe(true);
    expect((await chat(app)).story.text).toBe(`- Memory ${asked.length}.`);
  });

  test('a rebuild that fails half way keeps the old memory', async ({ app }) => {
    await story(app, (_, n) => (n < 3 ? `- Memory ${n}.` : null));
    await longChat(app, 200, 1000, { story: { text: '- What I had.', upto: 100, at: 1 } });
    await rebuild(app);
    await expect(app.locator('#toast')).toContainText('failed');
    await expect(app.locator('#story-text')).toHaveValue('- What I had.');
    expect((await chat(app)).story).toEqual({ text: '- What I had.', upto: 100, at: 1 });
  });

  test('an update by itself keeps the parts that were read, and the next reply goes on from there', async ({ app }) => {
    let broken = true;
    const asked = await story(app, (_, n) => (broken && n === 2 ? null : `- Memory ${n}.`));
    await longChat(app, 200, 750);
    await send(app, 'We walk on.');
    await expect.poll(() => asked.length).toBe(2);
    await expect.poll(async () => (await chat(app)).story?.text).toBe('- Memory 1.');
    const { upto } = (await chat(app)).story;
    expect(upto).toBe(numbers(asked.slice(0, 1)).at(-1) + 1);
    broken = false;
    await send(app, 'And on.');
    await expect.poll(async () => (await chat(app)).story?.upto, { timeout: 10000 }).toBeGreaterThan(200);
    expect(numbers([asked[0], ...asked.slice(2)])).toEqual(upTo(200)); // none left out, none twice
    expect(memoryIn(asked[2])).toBe('- Memory 1.');
    // the reply that is taken back takes its update with it
    await app.locator('.msg.assistant').last().locator('.act-more').click();
    app.once('dialog', (d) => d.accept());
    await app.click('#mm-delete');
    await expect.poll(async () => (await chat(app)).story?.text).toBe('- Memory 1.');
  });

  test('your own words, typed between two parts, are kept', async ({ app }) => {
    const asked = await story(app, async (_, n) => {
      if (n === 2) {
        await app.fill('#story-text', '- By hand.');
        await app.locator('#story-text').blur();
      }
      return `- Memory ${n}.`;
    });
    await longChat(app, 200, 1000);
    await openStory(app);
    await app.click('#story-update');
    await expect(app.locator('#toast')).toContainText('yours was kept');
    expect(asked).toHaveLength(2);
    expect((await chat(app)).story.text).toBe('- By hand.');
  });

  test('what you are typing in the box is not overwritten when it is done', async ({ app }) => {
    const asked = await story(app, async (_, n) => {
      if (n === 2) await app.locator('#story-text').pressSequentially('MINE ');
      return `- Memory ${n}.`;
    });
    await longChat(app, 200, 1000);
    await openStory(app);
    await app.click('#story-update');
    await expect.poll(async () => (await chat(app)).story?.upto, { timeout: 15000 }).toBe(200);
    expect(asked.length).toBeGreaterThan(3);
    await app.waitForTimeout(300);
    await expect(app.locator('#story-text')).toHaveValue(/MINE/);
  });
});

const LONG = `- What I had. ${'Much was said. '.repeat(170)}`;
const PHONE = 'k2-horizon-3.7b';
/** A phone with one GGUF; perToken: how many characters its engine counts to a token (it refuses what is too long). */
const phoneChat = async (app, { perToken = 0, ...chat }, n = 40, each = null) => {
  await app.addInitScript(
    ({ perToken }) => {
      const subs = {};
      const calls = (globalThis.__calls = []);
      globalThis.__ocmModelStore = { device: async () => ({ totalMem: 12e9, availMem: 8e9, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: 4e10 }), addListener: async () => ({ remove() {} }), list: async () => ({ models: [] }), cancel: async () => {}, remove: async () => {} };
      globalThis.__ocmLlama = {
        addListener: async (n, f) => ((subs[n] ||= []).push(f), { remove() {} }),
        chat: async (o) => {
          const size = o.messages.reduce((n, m) => n + m.content.length, 0);
          const tooLong = perToken && size / perToken + o.maxOutput > o.ctx;
          if (!tooLong) calls.push(o);
          const text = JSON.stringify(o.messages).includes('EXISTING STORY MEMORY') ? `- Memory ${calls.length}. ${'It happened. '.repeat(100)}` : 'Hello.';
          setTimeout(() => {
            if (tooLong) return subs.error?.forEach((f) => f({ id: o.id, message: 'too long', tooLong: true }));
            subs.token?.forEach((f) => f({ id: o.id, text }));
            subs.done?.forEach((f) => f({ id: o.id, text, backend: 'cpu (llama.cpp)', generated: 3, decodeTps: 10, prefillTps: 100, prompt: 20 }));
          }, 20);
        },
        cancel: async () => {},
        unload: async () => {},
      };
    },
    { perToken },
  );
  await longChat(app, n, 1100, { model: `local:${PHONE}`, story: { text: LONG, upto: 2, at: 1 }, ...chat }, each);
};
const phoneAsked = async (app) => (await app.evaluate(() => globalThis.__calls)).map((c) => c.messages.at(-1).content).filter((t) => t.includes('NEW MESSAGES:'));
const installed = { [PHONE]: { at: 1 } };

for (const [what, set, perToken] of [
  ['as it comes', {}, 0],
  ['its longest reply set to 2048', { maxOut: 2048 }, 0],
  ['its chat length set to 16K', { ctx: 16384 }, 0],
  ['a text with many tokens', {}, 2.2],
])
  test.describe(`on a phone model, ${what}`, () => {
    test.use({ appSettings: { ondevice: { installed, settings: { [PHONE]: set } }, prefs: { storyEvery: 16, learn: false } } });
    test('the memory there is and every message reach it', async ({ app }) => {
      await phoneChat(app, { perToken });
      await openStory(app);
      await app.click('#story-update');
      await expect(app.locator('#story-info')).toContainText('Covers the first 40 messages', { timeout: 30000 });
      const asked = await phoneAsked(app);
      for (const t of asked) expect(t).toContain('EXISTING STORY MEMORY:\n- ');
      expect(asked[0]).toContain('- What I had.');
      expect(numbers(asked)).toEqual(upTo(40).slice(2));
      if (set.ctx) expect(asked.length).toBeLessThan(4);
    });
  });

test.describe('on a phone model', () => {
  test.use({ appSettings: { ondevice: { installed }, prefs: { storyEvery: 2, learn: false } } });
  test('a very long message is read to its end, not begun again after every reply', async ({ app }) => {
    await phoneChat(app, {}, 6, (m, i) => (i === 3 ? { ...m, content: `No. 3: ${'long '.repeat(9000)}the end` } : m));
    await send(app, 'We walk on.');
    await expect.poll(async () => (await chat(app)).story.upto, { timeout: 30000 }).toBeGreaterThan(6);
    expect((await phoneAsked(app)).join('')).toContain('the end');
  });
  test('a memory longer than its room is kept, and it says so', async ({ app }) => {
    const text = `- What I had. ${'Much was said. '.repeat(600)}`;
    await phoneChat(app, { story: { text, upto: 2, at: 1 } });
    await openStory(app);
    await app.click('#story-update');
    await expect(app.locator('#toast')).toContainText('too long for this phone model');
    expect(await phoneAsked(app)).toHaveLength(0);
    expect((await chat(app)).story.text).toBe(text);
  });
});

test.describe('what a roleplay learns about you', () => {
  test.use({ appSettings: { prefs: { learn: true, useMemory: true, episodes: false, storyMemory: false } } });
  const learns = async (request) => (await (await request.get(`${MOCK}/__requests`)).json()).filter((r) => r.messages && JSON.stringify(r.messages[0]).includes('Keep your own long-term memory'));

  test('one request for three messages, at once for "remember", and a retry reads them again', async ({ app, request }) => {
    await startRoleplay(app);
    await send(app, 'I have been hiking in the Alps this summer');
    await send(app, 'My favourite trail goes past three lakes');
    await app.waitForTimeout(500);
    expect(await learns(request)).toHaveLength(0);
    await send(app, 'Next year I want to try the Dolomites');
    await expect.poll(async () => (await learns(request)).length).toBe(1);
    const all = ['hiking in the Alps', 'three lakes', 'the Dolomites'];
    for (const t of all) expect((await learns(request))[0].messages.at(-1).content).toContain(t);
    await expect.poll(async () => (await chat(app)).learnedUpto).toBe(7); // the greeting and three turns
    await app.locator('.msg.assistant').last().locator('.act-more').click();
    await app.click('#mm-retry');
    await expect.poll(async () => (await learns(request)).length).toBe(2);
    for (const t of all) expect((await learns(request))[1].messages.at(-1).content).toContain(t);
    await send(app, 'Please remember that I keep bees at home');
    await expect.poll(async () => (await learns(request)).length).toBe(3);
  });

  const said = async (request) => (await learns(request)).map((r) => r.messages.at(-1).content);
  const say = async (app, ...texts) => {
    for (const t of texts) await send(app, t);
    await app.waitForTimeout(300);
  };

  test('after a message was deleted, what you say next is still learned', async ({ app, request }) => {
    await startRoleplay(app);
    await say(app, 'I have been hiking in the Alps this summer', 'My favourite trail goes past three lakes', 'Next year I want to try the Dolomites');
    await expect.poll(async () => (await chat(app)).learnedUpto).toBe(7);
    await app.locator('.msg.assistant').nth(2).locator('.act-more').click();
    app.once('dialog', (d) => d.accept());
    await app.click('#mm-delete');
    await send(app, 'Please remember that I keep bees at home');
    await expect.poll(async () => (await said(request)).at(-1)).toContain('bees at home');
  });

  test('another character: what waits is learned by the one it was said to', async ({ app, request }) => {
    await startRoleplay(app);
    await say(app, 'I am a hunted murderer in this land', 'I have buried my brother by the river');
    expect(await learns(request)).toHaveLength(0);
    await app.click('#persona-name-btn');
    await app.click('#chat-persona-current button:has-text("Change")');
    await app.check('#chat-persona-all', { force: true });
    await app.locator('#chat-persona-list .persona-item', { hasText: 'Assistant' }).first().click();
    await closeSheets(app);
    await expect.poll(async () => (await said(request)).length).toBe(1);
    expect((await said(request))[0]).toContain('hunted murderer');
    expect((await learns(request))[0].messages[0].content).toContain('Seraphina');
    await say(app, 'Please remember that I like green tea');
    await expect.poll(async () => (await said(request)).length).toBe(2);
    expect((await said(request))[1]).toContain('green tea');
    expect((await said(request))[1]).not.toMatch(/murderer|brother/);
  });

  test('what you say while learning is off stays unlearned', async ({ app, request }) => {
    const learnOn = (on) => app.evaluate((on) => {
      const box = document.getElementById('mem-learn');
      box.checked = on;
      box.dispatchEvent(new Event('change'));
    }, on);
    await startRoleplay(app);
    await say(app, 'I have been hiking in the Alps this summer');
    await learnOn(false);
    await say(app, 'SECRET one is under the old bridge', 'SECRET two is behind the mill');
    await learnOn(true);
    await say(app, 'Please remember that I keep bees at home');
    await expect.poll(async () => (await said(request)).length).toBe(1);
    expect((await said(request))[0]).not.toContain('SECRET');
  });

  test('switched off: one after every reply', async ({ app, request }) => {
    await app.evaluate(() => localStorage.setItem('speed:rp-learn-batch', '0'));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await startRoleplay(app);
    await send(app, 'I have been hiking in the Alps this summer');
    await send(app, 'My favourite trail goes past three lakes');
    await expect.poll(async () => (await learns(request)).length).toBe(2);
  });
});
