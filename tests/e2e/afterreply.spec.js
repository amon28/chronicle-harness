// Ideas after-reply-hold and hold-again: what a reply teaches is asked for after the reply. The background protection
// ended 1.2 s after it, so with the app put away Android could cut those requests, and the fact was never learned.
import { test, expect, send, closeSheets, MOCK } from './helpers.js';
import { fileURLToPath } from 'node:url';

const card = fileURLToPath(new URL('./fixtures/seraphina.png', import.meta.url));
const headers = { 'access-control-allow-origin': '*' };
const sse = (text) => ({
  status: 200,
  headers: { 'content-type': 'text/event-stream', ...headers },
  body: `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
});
const HELPERS = { memory: 'Keep your own long-term memory', story: 'You keep the "story memory"', title: 'You name chat conversations', translate: 'You translate messages of a chat' };
const ANSWERS = { memory: '{"add": ["My dog is called Rex."], "update": [], "remove": []}', story: '## Key events\n- They met.', title: 'Rex the dog', translate: 'Hola.' };

/** The stand-in Android: what it was asked for, and when. */
const fake = () => {
  if (window !== window.top) return; // the mods' frame
  globalThis.__ka = [];
  globalThis.__ocmAwakeEnd = 200;
  const st = (globalThis.__st = { running: false, refuse: false, startedAt: 0, lastStop: '', lastStopAt: 0, notifications: true, batteryFree: true });
  const log = (what, o) => globalThis.__ka.push({ what, o, at: Date.now() });
  let listener = null;
  globalThis.__ocmKeepAlive = {
    start: async (o) => {
      log('start', o);
      if (st.refuse) return { started: false, reason: 'refused: Android does not allow it while the app is in the background' };
      st.running = true;
      return { started: true };
    },
    update: async (o) => (log('update', o), { updated: true }),
    stop: async () => (log('stop'), (st.running = false)),
    awake: async (o) => (log(o.on ? 'awake' : 'asleep'), { held: o.on }),
    status: async () => ({ ...st }),
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => ((listener = fn), { remove() {} }),
  };
  globalThis.__tap = (a) => listener?.(a);
  Object.defineProperty(document, 'hidden', { get: () => !!globalThis.__away, configurable: true });
  Object.defineProperty(document, 'visibilityState', { get: () => (globalThis.__away ? 'hidden' : 'visible'), configurable: true });
};
const log = (app, what) => app.evaluate((w) => globalThis.__ka.filter((x) => !w || x.what === w), what);
const count = async (app, what) => (await log(app, what)).length;
const away = (app, on) =>
  app.evaluate((on) => {
    globalThis.__away = on;
    document.dispatchEvent(new Event('visibilitychange'));
  }, on);
const stopTap = (app) => app.evaluate(() => globalThis.__tap({ kind: 'work', action: 'stop', id: '', text: '' }));
const idle = (app) => app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });

/** Helpers answer after `ms` (null: never). → [{ kind, asked, done }] */
async function slowHelpers(app, ms) {
  const seen = [];
  await app.route(`${MOCK}/**`, async (route) => {
    let body = null;
    try {
      body = route.request().postDataJSON();
    } catch {}
    const text = JSON.stringify(body?.messages || '');
    const kind = Object.keys(HELPERS).find((k) => text.includes(JSON.stringify(HELPERS[k]).slice(1, -1)));
    if (!kind) return route.fallback();
    const it = { kind, asked: Date.now(), done: 0 };
    seen.push(it);
    if (ms[kind] === null) return; // hangs
    await new Promise((r) => setTimeout(r, ms[kind] || 0));
    it.done = Date.now();
    await route.fulfill(sse(ANSWERS[kind])).catch(() => {});
  });
  return seen;
}
async function open(app, { off = false, max = 0 } = {}) {
  await app.addInitScript(fake);
  if (max) await app.addInitScript((m) => (globalThis.__ocmAfterReplyMax = m), max);
  if (off) await app.evaluate(() => localStorage.setItem('speed:after-reply-hold', '0'));
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
}
async function roleplay(app) {
  await app.click('#menu-btn');
  await app.click('#open-personas');
  await app.setInputFiles('#card-file', card);
  await expect(app.locator('#persona-list .persona-title', { hasText: 'Seraphina' })).toBeVisible();
  await closeSheets(app);
  await app.click('.persona-pick:has-text("Seraphina")');
  await app.click('#cv-chat');
}
const memories = (app) => app.locator('.mem-note').count();
const lastDone = (seen) => Math.max(...seen.map((x) => x.done));

test.describe('what comes after a reply', () => {
  test.use({ appSettings: { prefs: { learn: true, useMemory: true, episodes: false, learnEvery: 1, storyMemory: true, storyEvery: 2 } } });

  test('a roleplay: the protection stays until the memory and the story answer are in, and ends right then', async ({ app }) => {
    await open(app);
    await roleplay(app);
    const seen = await slowHelpers(app, { memory: 4000, story: 5000 });
    await send(app, 'Please remember that my dog is called Rex');
    const ended = Date.now();
    await away(app, true);
    await expect.poll(() => seen.map((x) => x.kind).sort().join(), { timeout: 10000 }).toBe('memory,story');
    await expect.poll(async () => (await log(app)).at(-1).o?.title || '').toBe('Remembering what was said');
    await expect.poll(() => seen.every((x) => x.done), { timeout: 15000 }).toBe(true);
    await expect.poll(() => count(app, 'asleep'), { timeout: 5000 }).toBe(1);
    const all = await log(app);
    const stop = all.filter((x) => x.what === 'stop');
    expect(stop).toHaveLength(1);
    expect(stop[0].at).toBeGreaterThanOrEqual(lastDone(seen)); // not before the last answer…
    expect(stop[0].at - lastDone(seen)).toBeLessThan(3000); // …and not at the 15 s look
    expect(lastDone(seen) - ended).toBeGreaterThan(4000);
    expect(all.find((x) => x.what === 'asleep').at).toBeGreaterThanOrEqual(lastDone(seen));
    expect(all.filter((x) => x.what === 'start')).toHaveLength(1);
    await away(app, false);
    expect(await memories(app)).toBe(1);
  });

  test('switched off: it ends 1.2 s after the reply, as before', async ({ app }) => {
    await open(app, { off: true });
    await roleplay(app);
    const seen = await slowHelpers(app, { memory: 4000, story: 5000 });
    await send(app, 'Please remember that my dog is called Rex');
    await expect.poll(() => count(app, 'stop'), { timeout: 3500 }).toBe(1);
    expect(seen.some((x) => x.done)).toBe(false);
    await expect.poll(() => count(app, 'asleep'), { timeout: 2000 }).toBe(1);
    await expect.poll(() => seen.length === 2 && seen.every((x) => x.done), { timeout: 15000 }).toBe(true);
    expect((await log(app)).some((x) => x.o?.title === 'Remembering what was said')).toBe(false);
  });

  test('Stop on the notification ends it at once, and nothing starts it again', async ({ app }) => {
    await open(app);
    await roleplay(app);
    const seen = await slowHelpers(app, { memory: 3000, story: 4000 });
    await send(app, 'Please remember that my dog is called Rex');
    await expect.poll(() => seen.length, { timeout: 10000 }).toBe(2);
    expect(await count(app, 'stop')).toBe(0);
    await stopTap(app);
    await expect.poll(() => count(app, 'stop')).toBe(1);
    await away(app, true);
    await away(app, false);
    await expect.poll(() => seen.every((x) => x.done), { timeout: 15000 }).toBe(true);
    await app.waitForTimeout(500);
    expect(await count(app, 'start')).toBe(1);
    expect(await count(app, 'stop')).toBe(1);
    expect((await log(app)).filter((x) => x.what === 'awake' || x.what === 'asleep').at(-1).what).toBe('asleep');
    // the next message is protected as ever
    await send(app, 'And now we walk on');
    expect(await count(app, 'start')).toBe(2);
  });

  test('Stop while the reply is written: what follows it starts nothing', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { memory: 2500 });
    await app.fill('#input', 'STEPSTHENSLOW please remember that my dog is called Rex');
    await app.click('#send-btn');
    await expect(app.locator('.msg.assistant').last()).toContainText(/\w{4}/, { timeout: 20000 });
    await app.waitForTimeout(500);
    await stopTap(app);
    await idle(app);
    await app.waitForTimeout(5000);
    expect(await count(app, 'start')).toBe(1);
    expect(await count(app, 'stop')).toBe(1);
    expect(seen.every((x) => x.done)).toBe(true);
  });

  test('a helper that never answers is let go after the limit', async ({ app }) => {
    await open(app, { max: 3500 });
    await roleplay(app);
    const seen = await slowHelpers(app, { memory: null, story: 0 });
    await send(app, 'Please remember that my dog is called Rex');
    await expect.poll(() => seen.length, { timeout: 10000 }).toBe(2);
    await expect.poll(() => count(app, 'stop'), { timeout: 8000 }).toBe(1);
    const stop = (await log(app, 'stop'))[0].at;
    const hung = seen.find((x) => x.kind === 'memory');
    expect(stop - hung.asked).toBeGreaterThan(2800);
    expect(stop - hung.asked).toBeLessThan(6500);
    await expect.poll(() => count(app, 'asleep')).toBe(1);
  });

  test('two chats: it stays for the first one’s memory while the second writes and ends', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { memory: 5000 });
    await send(app, 'Please remember that my dog is called Rex');
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await send(app, 'hello there');
    await expect.poll(() => seen[0].done, { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => count(app, 'stop'), { timeout: 8000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen));
    expect(await count(app, 'start')).toBe(1);
  });

  test('the chat deleted meanwhile: it ends with the answer, and the chat stays gone', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { memory: 5000 });
    await send(app, 'Please remember that my dog is called Rex');
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    await app.click('#menu-btn');
    app.once('dialog', (d) => d.accept());
    await app.click('.conv-item.active .conv-more');
    await app.click('#cm-delete');
    await expect(app.locator('#conv-list .conv-item')).toHaveCount(0);
    expect(seen[0].done).toBe(0);
    await expect.poll(() => seen[0].done, { timeout: 10000 }).toBeGreaterThan(0);
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen));
    await app.waitForTimeout(500);
    const kept = await app.evaluate(() => new Promise((res) => {
      const g = globalThis.__ocmChatsReq();
      g.onsuccess = () => res(g.result.length);
    }));
    expect(kept).toBe(0);
  });
});

test.describe('nothing to remember', () => {
  test('it ends soon after the reply, and does not speak of remembering', async ({ app }) => {
    await open(app);
    await send(app, 'hello');
    const ended = Date.now();
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at - ended).toBeLessThan(3000);
    expect((await log(app)).some((x) => x.o?.title === 'Remembering what was said')).toBe(false);
  });
});

test.describe('a note of the app held until the reply is over', () => {
  test.use({ appSettings: { prefs: { tools: true, toolShell: true, agentMode: 'auto' } } });
  test('the reply to it goes on under the same protection: no new one is asked for from the background', async ({ app, request }) => {
    await app.addInitScript(() => {
      globalThis.__ocmShellSoftMs = 150;
      let manifest = '';
      globalThis.__ocmShell = {
        status: async () => ({ available: true, installed: true, abi: 'arm64-v8a' }),
        exec: async ({ cmd }) => {
          if (cmd.includes("cat > '/usr/local/bin/.toolkit'")) {
            manifest = [...cmd.matchAll(/^([0-9a-f]{64})  (job|doctor|toolkit-pull)$/gm)].map((m) => m[1] + '  ' + m[2]).join('\n');
            return { output: '', exit: 0 };
          }
          if (cmd.includes("sha256sum 'job'")) return { output: manifest, exit: manifest ? 0 : 1 };
          if (cmd.includes('make build')) return new Promise((res) => (globalThis.__finish = () => res({ output: 'BUILD OK\n', exit: 0 })));
          return { output: '', exit: 0 };
        },
        kill: async () => {},
        addListener: async () => ({ remove() {} }),
      };
    });
    await open(app);
    await app.fill('#input', 'DOCALLS [["shell",{"command":"make build"}]]');
    await app.click('#send-btn');
    await app.waitForFunction(() => !document.body.classList.contains('streaming') && typeof globalThis.__finish === 'function', null, { timeout: 20000 });
    await app.fill('#input', 'SLOWCODE please');
    await app.click('#send-btn');
    await app.waitForFunction(() => document.body.classList.contains('streaming'));
    await app.evaluate(() => globalThis.__finish()); // the build ends while it writes
    const asked = async () => JSON.stringify((await (await request.get(MOCK + '/__requests')).json()).filter((r) => r.messages).at(-1).messages);
    await expect.poll(asked, { timeout: 20000 }).toContain('BUILD OK');
    await idle(app);
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(1);
    expect(await count(app, 'start')).toBe(1);
  });
});

test.describe('a title, asked for after the first reply', () => {
  test.use({ appSettings: { prefs: { autoTitle: true } } });
  test('the protection stays until it is there', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { title: 4000 });
    await send(app, 'hello');
    await expect.poll(() => seen[0]?.done || 0, { timeout: 10000 }).toBeGreaterThan(0);
    await expect.poll(() => count(app, 'stop'), { timeout: 3000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen));
  });
});

test.describe('a scheduled run in the background', () => {
  test.use({ appSettings: { prefs: { autoTitle: true } } });
  test('its title is waited for too', async ({ app }) => {
    await open(app);
    await app.evaluate(async () => {
      const t = Date.now();
      const conv = { id: 'sch', title: 'Build watch', createdAt: t, updatedAt: t, personaId: 'general', messages: [{ role: 'user', content: 'watch the build', at: t }], schedules: [{ id: 'st_1', prompt: 'look at the build', next: t - 1000, created: t }] };
      await new Promise((res) => {
        const r = indexedDB.open('chronicle');
        r.onsuccess = () => {
          const tx = r.result.transaction('conversations', 'readwrite');
          tx.objectStore('conversations').put(conv);
          tx.oncomplete = res;
        };
      });
    });
    const seen = await slowHelpers(app, { title: 4000, memory: 4000 });
    await app.addInitScript(() => (globalThis.__away = true));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect.poll(() => seen.length, { timeout: 45000 }).toBeGreaterThan(0);
    await expect.poll(() => seen.every((x) => x.done), { timeout: 10000 }).toBe(true);
    await expect.poll(() => count(app, 'stop'), { timeout: 3000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen));
    expect(await count(app, 'start')).toBe(1);
  });
});

// a Claude Code chat: the real bridge with the fake agent, as in ccbg.spec.js
const shell = (port) => {
  globalThis.__ocmShell = {
    status: async () => ({ available: true, installed: true }),
    addListener: async () => ({ remove() {} }),
    kill: async () => {},
    exec: async ({ cmd }) => {
      const head = cmd.split('\n')[0];
      if (head === '# ocm-claude status') return { output: '@@NODE v22.11.0\n@@CLAUDE 2.1.325 (Claude Code)\n@@ACP yes\n@@AUTH yes claude.ai -\n@@END\n', exit: 0 };
      if (head === '# ocm-claude start') {
        const secret = /printf '%s\\n' '([A-Za-z0-9_-]+)' \|/.exec(cmd)[1];
        await fetch(`${globalThis.__MOCK}/__spawn-acp?port=${port}&secret=${encodeURIComponent(secret)}`);
        return { output: `@@PORT ${port}\n`, exit: 0 };
      }
      return { output: '', exit: 0 };
    },
  };
};
test.describe('a Claude Code chat', () => {
  test.use({ appSettings: { prefs: { learn: true, useMemory: true, episodes: false, learnEvery: 1 } } });
  test('left right after its reply: what it teaches is waited for', async ({ app }) => {
    await app.addInitScript(shell, 21890);
    await open(app);
    await send(app, 'hello');
    await expect.poll(() => count(app, 'stop'), { timeout: 8000 }).toBe(1);
    await app.click('#menu-btn');
    await app.click('#drawer-new');
    await app.click('#model-btn');
    await app.click('#model-list .cc-model >> nth=0', { timeout: 15000 });
    const seen = await slowHelpers(app, { memory: 5000 });
    await app.fill('#input', 'echo please remember that my dog is called Rex');
    await app.click('#send-btn');
    await expect.poll(() => seen.length, { timeout: 60000 }).toBe(1);
    await app.click('#menu-btn');
    await app.click('.conv-title:has-text("hello")'); // the Claude Code chat no longer holds the protection itself
    expect(seen[0].done).toBe(0);
    await expect.poll(() => seen[0].done, { timeout: 15000 }).toBeGreaterThan(0);
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(2);
    expect((await log(app, 'stop'))[1].at).toBeGreaterThanOrEqual(lastDone(seen));
  });
});

// from the review
test.describe('more that comes after a reply', () => {
  test.use({ appSettings: { prefs: { autoTitle: true } } });
  test('the translation of a reply is waited for', async ({ app }) => {
    await open(app);
    await roleplay(app);
    await app.click('#persona-name-btn');
    await app.click('#tr-box > summary');
    await app.selectOption('#tr-mine', 'English');
    await app.selectOption('#tr-theirs', 'Spanish');
    const seen = await slowHelpers(app, { translate: 4000 });
    await app.locator('#tr-on').check({ force: true }); // the greeting is translated at once
    await closeSheets(app);
    await expect.poll(() => seen.filter((x) => x.done).length, { timeout: 8000 }).toBe(1);
    await app.fill('#input', 'hello');
    await app.click('#send-btn');
    await expect.poll(() => seen.filter((x) => x.kind === 'translate' && x.done).length, { timeout: 25000 }).toBe(3); // the greeting, yours, then the reply
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen.filter((x) => x.kind === 'translate')));
  });
  test('the title after a /council is waited for', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { title: 4000 });
    await app.fill('#input', '/council Tea or coffee?');
    await app.click('#send-btn');
    await expect(app.locator('#council-sheet')).toHaveClass(/open/);
    if ((await app.locator('#council-models input:checked').count()) < 2) for (const i of [0, 1]) await app.locator('#council-models input').nth(i).check();
    await app.click('#council-go');
    await expect.poll(() => seen[0]?.done || 0, { timeout: 25000 }).toBeGreaterThan(0);
    await expect.poll(() => count(app, 'stop'), { timeout: 5000 }).toBe(1);
    expect((await log(app, 'stop'))[0].at).toBeGreaterThanOrEqual(lastDone(seen));
  });
});
test.describe('the first start was refused', () => {
  test.use({ appSettings: { prefs: { learn: true, useMemory: true, episodes: false, learnEvery: 1 } } });
  test('a reply from the notification, while the memory is still written, may start it', async ({ app }) => {
    await open(app);
    const seen = await slowHelpers(app, { memory: 8000 });
    await app.evaluate(() => (globalThis.__st.refuse = true));
    await send(app, 'Please remember that my dog is called Rex');
    await away(app, true);
    await expect.poll(() => seen.length, { timeout: 5000 }).toBe(1);
    await app.waitForTimeout(3000);
    await app.evaluate(() => (globalThis.__st.refuse = false)); // Android allows it for a tapped notification
    const id = await app.evaluate(() => new Promise((res) => {
      const g = globalThis.__ocmChatsReq();
      g.onsuccess = () => res(g.result[0].id);
    }));
    expect(seen[0].done).toBe(0);
    await app.evaluate((id) => globalThis.__tap({ kind: 'reply', id, text: 'thanks' }), id);
    await expect.poll(() => count(app, 'start'), { timeout: 5000 }).toBe(2);
    expect(await app.evaluate(() => globalThis.__st.running)).toBe(true);
  });
});

// Idea hold-again: a start Android refused while the app was away was never asked for again
test.describe('the protection is not there when you open the app', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  const writing = async (app) => {
    await app.fill('#input', 'STEPSTHENSLOW please');
    await app.click('#send-btn');
    await expect.poll(() => count(app, 'start'), { timeout: 10000 }).toBe(1);
  };
  const writes = (app) => app.evaluate(() => document.body.classList.contains('streaming'));

  test('a refused start is asked for again while the reply is written, once', async ({ app }) => {
    await open(app);
    await app.evaluate(() => (globalThis.__st.refuse = true));
    await writing(app);
    await away(app, true);
    await app.waitForTimeout(300);
    expect(await count(app, 'start')).toBe(1);
    await app.evaluate(() => (globalThis.__st.refuse = false));
    await away(app, false);
    await expect.poll(() => count(app, 'start'), { timeout: 3000 }).toBe(2);
    expect(await writes(app)).toBe(true);
    // it runs now: another look starts nothing
    await away(app, true);
    await away(app, false);
    await app.waitForTimeout(500);
    expect(await count(app, 'start')).toBe(2);
  });

  test('refused again: that is said again', async ({ app }) => {
    await open(app);
    await app.evaluate(() => (globalThis.__st.refuse = true));
    await writing(app);
    const toast = app.locator('#toast');
    await expect(toast).toContainText('Background protection is not running');
    await app.evaluate(() => (document.querySelector('#toast').textContent = ''));
    await away(app, true);
    await away(app, false);
    await expect.poll(() => count(app, 'start'), { timeout: 3000 }).toBe(2);
    await expect(toast).toContainText('Background protection is not running');
  });

  test('ended at Android’s time limit: it starts again too', async ({ app }) => {
    await open(app);
    await writing(app);
    await away(app, true);
    await app.evaluate(() => Object.assign(globalThis.__st, { running: false, lastStop: 'time limit', lastStopAt: Date.now() + 5 }));
    await app.waitForTimeout(50);
    await away(app, false);
    await expect.poll(() => count(app, 'start'), { timeout: 3000 }).toBe(2);
  });

  test('none while it runs, after Stop, with nothing to do, or switched off', async ({ app }) => {
    await open(app);
    const look = async () => {
      await away(app, true);
      await away(app, false);
      await app.waitForTimeout(400);
    };
    await look(); // nothing to do
    expect(await count(app, 'start')).toBe(0);
    await writing(app);
    await look(); // it runs
    expect(await count(app, 'start')).toBe(1);
    await stopTap(app);
    await look();
    await idle(app);
    await look();
    expect(await count(app, 'start')).toBe(1);
    await app.evaluate(() => localStorage.setItem('speed:after-reply-hold', '0'));
    await app.fill('#input', 'STEPSTHENSLOW please');
    await app.click('#send-btn');
    await expect.poll(() => count(app, 'start'), { timeout: 10000 }).toBe(2);
    await app.evaluate(() => (globalThis.__st.running = false));
    await look();
    expect(await count(app, 'start')).toBe(2);
  });
});
