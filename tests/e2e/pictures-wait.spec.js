import fs from 'node:fs';
import { test, expect, send } from './helpers.js';
import { IMAGE_MODELS, fileName } from '../../src/ondevice.js';

// A chat's picture waits its turn: for the Image Studio's (a whole batch), for another chat's. It failed at once before.
// One Stop in the notification ends all of them, and the background protection stays while one waits.
const [anything, qtea] = ['sd-anythingv5', 'sd-qteamix'].map((id) => IMAGE_MODELS.find((m) => m.id === id));
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const THREE = '*She walks on.*\n\n![one](imagine: a red bicycle by a wall)\n\nThen on.\n\n![two](imagine: a blue bicycle on a bridge)\n\nAnd on.\n\n![three](imagine: a green bicycle in a park)';

const fakes = ({ files, png }) => {
  const subs = {};
  const addListener = async (name, fn) => ((subs[name] ||= []).push(fn), { remove: async () => (subs[name] = subs[name].filter((f) => f !== fn)) });
  const emit = (name, e) => (subs[name] || []).forEach((f) => f(e));
  globalThis.__ocmModelStore = {
    device: async () => ({ totalMem: 12 * 1024 ** 3, availMem: 6 * 1024 ** 3, abi: 'arm64-v8a', soc: 'other', freeBytes: 80 * 1024 ** 3, opencl: true }),
    addListener: async () => ({ remove() {} }),
    list: async () => ({ models: files }),
    temp: async () => ({ bytes: 0, items: [] }),
    cancel: async () => {},
  };
  // the engine: a picture is held until __finish(), or made in __auto ms; two at once is a fault; cancel ends the one in work
  const E = (globalThis.__E = { gens: [], cancels: 0, clash: 0, auto: 0 });
  let now = null;
  globalThis.__finish = () => now?.done();
  globalThis.__ocmLocalDream = {
    addListener,
    status: async () => ({ running: false, model: '' }),
    stop: async () => {},
    listLoras: async () => ({ loras: [] }),
    cancel: async () => {
      E.cancels++;
      now?.fail(new Error('cancelled'));
    },
    generate: async (o) => {
      if (now) E.clash++;
      E.gens.push({ prompt: o.prompt, name: o.name });
      emit('progress', { id: o.id, step: 1, total: 3 });
      try {
        await new Promise((done, fail) => {
          now = { done, fail };
          if (E.auto) setTimeout(done, E.auto);
        });
      } finally {
        now = null;
      }
      return { png, width: o.width, height: o.height, seed: E.gens.length, ms: 1000, backend: 'cpu' };
    },
  };
  // the background protection, as Android has it: held ([on, how many pictures were asked for by then]), and its Stop
  const K = (globalThis.__K = { log: [], on: false });
  let action = null;
  globalThis.__ocmKeepAlive = {
    start: async () => ((K.on = true), K.log.push(['start', E.gens.length]), { started: true }),
    update: async () => {},
    stop: async () => ((K.on = false), void K.log.push(['stop', E.gens.length])),
    status: async () => ({ running: true, startedAt: Date.now(), lastStop: '', lastStopAt: 0, notifications: true, batteryFree: true }),
    requestPermission: async () => ({ granted: true }),
    notify: async () => {},
    clear: async () => {},
    pendingActions: async () => ({ actions: [] }),
    addListener: async (name, fn) => (name === 'notifAction' && (action = fn), { remove() {} }),
  };
  globalThis.__stopTap = () => action({ kind: 'work', action: 'stop' });
};

const kept = (m) => [m.id, { at: 1, bytes: m.size }];
test.use({
  appSettings: {
    prefs: { rpPics: 'auto', tools: true, toolWeb: false, toolPython: false },
    ondevice: { installed: Object.fromEntries([anything, qtea].map(kept)), image: { model: anything.id } },
  },
});

// a second build of the app in place of the tested one (research/bench/pictures-wait: old against new)
const dist = process.env.PICS_DIST;
const note = (name, o) => process.env.PICS_OUT && fs.appendFileSync(process.env.PICS_OUT, `${name}: ${JSON.stringify(o)}\n`);

let reply = null; // what the chat's model answers now
test.beforeEach(async ({ app }) => {
  if (dist)
    await app.context().route((u) => u.port === '4173', (r) => {
      const p = decodeURIComponent(new URL(r.request().url()).pathname);
      const f = dist + (p === '/' ? '/index.html' : p);
      return fs.existsSync(f) ? r.fulfill({ path: f }) : r.continue();
    });
  reply = null;
  await app.route('**/chat/completions', async (r) => {
    if (!reply) return r.fallback();
    const ev = (d) => `data: ${JSON.stringify(d)}\n\n`;
    await r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' }, body: ev({ id: 'x', choices: [{ index: 0, delta: { role: 'assistant', content: reply } }] }) + ev({ id: 'x', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' });
  });
  await app.addInitScript(fakes, { files: [anything, qtea].map((m) => ({ name: fileName(m), bytes: m.size, folder: true })), png: PNG });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
});

const close = (app) => app.evaluate(() => document.querySelectorAll('.sheet.open [data-close]').forEach((x) => x.click()));
const gens = (app) => app.evaluate(() => globalThis.__E.gens.length);
/** The Image Studio makes `count` pictures; the first is in work when this returns. */
async function studio(app, count = 1) {
  const before = await gens(app);
  await app.evaluate(() => document.querySelector('#open-studio').click());
  await app.fill('#od-prompt', 'the studio');
  await app.evaluate((n) => (document.querySelector('#od-count').value = String(n)), count);
  await app.click('#od-generate');
  await expect.poll(() => gens(app)).toBeGreaterThan(before);
  await close(app);
}
const state = (app) =>
  app.evaluate(() => ({
    asked: globalThis.__E.gens.length,
    drawn: document.querySelectorAll('.msg.assistant .rp-pic-card img').length,
    failed: [...document.querySelectorAll('.rp-pic-error')].length,
    waiting: [...document.querySelectorAll('.rp-pic-status')].filter((x) => x.textContent === 'Waiting to draw…').length,
    buttons: document.querySelectorAll('.rp-pic-draw').length,
  }));
const saved = (app) =>
  app.evaluate(
    () =>
      new Promise((res) => {
        const r = globalThis.__ocmChatsReq();
        r.onsuccess = () => res(r.result.flatMap((c) => c.messages || []).flatMap((m) => Object.values(m.pics || {})));
      }),
  );

test('a reply with three pictures while the Studio makes ten: all are made, the Studio’s first, and the protection holds', async ({ app }) => {
  test.setTimeout(120000);
  reply = THREE;
  await studio(app, 10); // the first is held, so the reply's pictures wait before the batch goes on
  await send(app, 'go');
  await app.waitForTimeout(2500); // drawn by themselves 1.2 s after the reply
  const during = await state(app);
  const cdp = await app.context().newCDPSession(app);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 }); // a slow page: the moment between two pictures is longer
  const from = await app.evaluate(() => globalThis.__K.log.length);
  await app.evaluate(() => {
    globalThis.__E.auto = 60;
    globalThis.__finish();
  });
  await expect(app.locator('#od-generate')).toBeEnabled({ timeout: 60000 });
  const says = await app.evaluate(() => document.querySelector('#od-gen-status').textContent);
  await app.waitForTimeout(6000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const end = await state(app);
  const all = await app.evaluate(() => globalThis.__E);
  const holds = await app.evaluate((n) => globalThis.__K.log.slice(n), from);
  note('three reply pictures during a Studio batch of 10', { during, end, studio: says.slice(0, 40), order: all.gens.map((g) => (g.prompt === 'the studio' ? 'S' : 'c')).join(''), protectionStopped: holds.filter((x) => x[0] === 'stop').length });
  expect(during).toMatchObject({ asked: 1, failed: 0, waiting: 3 });
  expect(says).toContain('10 of 10 made');
  expect(end).toMatchObject({ asked: 13, drawn: 3, failed: 0, waiting: 0 });
  expect(all.gens.map((g) => (g.prompt === 'the studio' ? 'S' : 'c')).join('')).toBe('SSSSSSSSSSccc');
  expect(all.clash).toBe(0);
  // held until the last is made, then let go once: Android refuses a new start while another app is in front
  expect(holds).toEqual([['stop', 13]]);
});

test('one Stop in the notification ends the picture in work and all that wait, whoever asked; the next reply does not draw them', async ({ app }) => {
  reply = THREE;
  await send(app, 'go');
  await expect.poll(() => gens(app)).toBe(1);
  // Picture this (it passes no Stop of its own) waits too
  reply = 'a lantern in the fog';
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-picture');
  await expect(app.locator('body')).toContainText('Waiting for the picture before it…', { timeout: process.env.PICS_OUT ? 3000 : 8000 }).catch((e) => {
    if (!process.env.PICS_OUT) throw e;
  });
  let taps = 0;
  const left = async () => (await app.locator('.rp-pic-status').count()) > 0;
  do {
    await app.evaluate(() => globalThis.__stopTap());
    taps++;
    await app.waitForTimeout(1200);
  } while (taps < 6 && (await left()));
  const after = { taps, ...(await state(app)) };
  note('Stop with one in work, two and Picture this waiting', after);
  expect(after).toMatchObject({ taps: 1, asked: 1, drawn: 0, failed: 0, waiting: 0, buttons: 3 });
  expect(await app.evaluate(() => globalThis.__K.on)).toBe(false);
  await expect.poll(() => saved(app)).toEqual([{ stopped: true }, { stopped: true }, { stopped: true }]);
  // the same turn goes on (the empty composer's ▶▶): its reply has no picture, and the stopped ones stay stopped
  reply = 'And on she goes.';
  await app.click('#send-btn');
  await expect(app.locator('#messages')).toContainText('And on she goes.');
  await app.waitForTimeout(2500);
  expect(await gens(app)).toBe(1);
  // a tap draws it after all
  await app.locator('.rp-pic-draw').nth(1).click();
  await expect.poll(() => gens(app)).toBe(2);
  await app.evaluate(() => globalThis.__finish());
  await expect(app.locator('.rp-pic-card img')).toHaveCount(1);
  expect((await app.evaluate(() => globalThis.__E.gens[1])).prompt).toContain('blue bicycle');
});

test('make_image waits and says so; the chat’s own Stop ends only its wait', async ({ app }) => {
  await studio(app);
  await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse"}]]');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('Waiting for the picture before it…');
  await app.waitForTimeout(400); // a tap in the same moment as Send is not Stop (decision 709)
  await app.click('#send-btn'); // Stop, while it writes
  await expect(app.locator('body')).not.toHaveClass(/streaming/);
  await app.evaluate(() => globalThis.__finish());
  await expect(app.locator('#od-gen-status')).toContainText('Made 512');
  await app.waitForTimeout(800);
  expect(await app.evaluate(() => [globalThis.__E.gens.length, globalThis.__E.cancels])).toEqual([1, 0]);
  await expect.poll(() => app.evaluate(() => globalThis.__K.on)).toBe(false);
});

test('left behind: an ordinary chat gets its picture, a temporary or deleted one asks for none; the model chosen meanwhile draws it', async ({ app }) => {
  reply = '*She waves.*\n\n![one](imagine: a red kite)';
  await studio(app);
  await send(app, 'go');
  await expect(app.locator('.rp-pic-status')).toHaveText('Waiting to draw…');
  // a temporary chat with a picture waiting behind it, left
  await app.click('#menu-btn');
  await app.click('#drawer-temp');
  reply = '*She waves.*\n\n![one](imagine: a secret door)';
  await send(app, 'go');
  await expect(app.locator('.rp-pic-status')).toHaveText('Waiting to draw…');
  await app.click('#menu-btn');
  await app.click('#drawer-new');
  await expect(app.locator('#temp-bar')).toBeHidden();
  // and one that is deleted
  reply = '*She waves.*\n\n![one](imagine: a glass tower)';
  await send(app, 'delete me');
  await expect(app.locator('.rp-pic-status')).toHaveText('Waiting to draw…');
  await app.click('#menu-btn');
  app.once('dialog', (d) => d.accept());
  await app.locator('#conv-list .conv-item', { hasText: 'delete me' }).locator('.conv-more').click();
  await app.click('#cm-delete');
  await expect(app.locator('#conv-list .conv-item', { hasText: 'delete me' })).toHaveCount(0);
  await app.evaluate(() => {
    const s = document.querySelector('#od-img-model');
    s.value = 'sd-qteamix';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    globalThis.__E.auto = 50;
    globalThis.__finish();
  });
  await expect.poll(async () => (await saved(app)).filter((p) => p.url).length).toBe(1);
  await app.waitForTimeout(1500);
  const all = await app.evaluate(() => globalThis.__E.gens);
  expect(all).toHaveLength(2);
  expect(all[1].prompt).toContain('red kite');
  expect(all[1].name).toBe(fileName(qtea));
  await expect.poll(() => app.evaluate(() => globalThis.__K.on)).toBe(false);
});

test('a swipe while a picture is drawn: it goes to the version it was asked for (decision 709)', async ({ app }) => {
  reply = 'First.\n\n![one](imagine: a red bicycle by a wall)';
  await send(app, 'go');
  await expect.poll(() => gens(app)).toBe(1);
  await app.evaluate(() => globalThis.__finish());
  await expect(app.locator('.rp-pic-card img')).toHaveCount(1);
  reply = 'Second.\n\n![two](imagine: a blue bicycle on a bridge)';
  const last = app.locator('.msg.assistant').last();
  await last.locator('.act-more').click();
  await app.click('#mm-retry');
  await expect.poll(() => gens(app)).toBe(2);
  await last.locator('.pager-btn >> nth=0').click(); // ‹ while the second one is being drawn
  await expect(last).toContainText('First.');
  await app.evaluate(() => globalThis.__finish());
  await expect.poll(() => app.evaluate(() => globalThis.__K.on)).toBe(false);
  await expect(app.locator('.rp-pic-card img')).toHaveCount(1);
  await last.locator('.pager-btn >> nth=1').click();
  await expect(last).toContainText('Second.');
  await expect(app.locator('.rp-pic-card img')).toHaveCount(1);
  expect(await gens(app)).toBe(2);
});

test('a reply that is deleted while its pictures wait asks for none of them', async ({ app }) => {
  reply = THREE;
  await studio(app);
  await send(app, 'go');
  await expect(app.locator('.rp-pic-status')).toHaveCount(3);
  app.on('dialog', (d) => d.accept());
  await app.locator('.msg.assistant').last().locator('.act-more').click();
  await app.click('#mm-delete');
  await expect(app.locator('.rp-pic-card')).toHaveCount(0);
  await app.evaluate(() => ((globalThis.__E.auto = 50), globalThis.__finish()));
  await expect.poll(() => app.evaluate(() => globalThis.__K.on)).toBe(false);
  await app.waitForTimeout(1000);
  expect(await gens(app)).toBe(1);
});

test.describe('with a text model of the phone', () => {
  test.use({
    appSettings: {
      model: 'local:gemma-4-e2b',
      prefs: { rpPics: 'tap', tools: true, toolWeb: false, toolPython: false },
      ondevice: { installed: { ...Object.fromEntries([anything].map(kept)), 'gemma-4-e2b': { at: 1 } }, image: { model: anything.id } },
    },
  });
  test('its reply goes on after its own make_image, before the pictures that wait', async ({ app }) => {
    // asked for cards it writes them, told to draw it calls make_image, given the result it answers
    await app.addInitScript((three) => {
      const subs = {};
      globalThis.__asks = [];
      globalThis.__ocmLocalLlm = {
        addListener: async (name, fn) => ((subs[name] ||= []).push(fn), { remove() {} }),
        chat: async (o) => {
          const p = o.prompt || '';
          globalThis.__asks.push([p, globalThis.__E.gens.length]);
          const text = /^<tool_response/.test(p) ? 'The drawing is done.' : /DRAWIT/.test(p) ? '<tool_call>{"name": "make_image", "arguments": {"prompt": "a lighthouse"}}</tool_call>' : three;
          setTimeout(() => {
            for (const f of subs.token || []) f({ id: o.id, text });
            for (const f of subs.done || []) f({ id: o.id, text, backend: 'gpu' });
          }, 50);
        },
        cancel: async () => {},
        unload: async () => {},
      };
    }, THREE);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await send(app, 'go');
    await expect(app.locator('.rp-pic-draw')).toHaveCount(3);
    await app.fill('#input', 'DRAWIT');
    await app.click('#send-btn');
    await expect.poll(() => gens(app)).toBe(1);
    await app.locator('.rp-pic-draw').first().click();
    await app.evaluate(() => globalThis.__finish());
    // the card's picture has the engine by now: the reply waits for that one, and no longer
    await expect.poll(() => gens(app)).toBe(2);
    await app.waitForTimeout(500);
    await app.locator('.rp-pic-draw').first().click();
    await app.evaluate(() => globalThis.__finish());
    await expect(app.locator('.msg.assistant').last()).toContainText('The drawing is done.');
    expect((await app.evaluate(() => globalThis.__asks)).at(-1)[1]).toBe(2);
    await expect.poll(() => gens(app)).toBe(3);
    await app.evaluate(() => globalThis.__finish());
    await expect(app.locator('.rp-pic-card img')).toHaveCount(2);
    await expect.poll(() => app.evaluate(() => globalThis.__K.on)).toBe(false);
  });
});

test('decision 730: a locked chat deleted while its picture is drawn leaves none in the picture history', async ({ app }) => {
  await app.addInitScript(() => {
    globalThis.__ocmLock = { state: async () => ({ possible: true, on: false, after: 60000, secret: true, locked: false }), set: async (o) => o, ask: async () => ({ ok: true, why: '' }), chat: async () => {}, addListener: async () => ({ remove() {} }) };
  });
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  reply = '![one](imagine: the secret bicycle)';
  await send(app, 'go');
  await expect.poll(() => gens(app)).toBe(1); // held
  app.on('dialog', (d) => d.accept());
  await app.click('#chat-more-btn');
  await app.evaluate(() => document.querySelector('#cm-lock').click());
  await app.getByRole('button', { name: 'Lock it' }).click();
  await expect.poll(() => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(!!e.target.result[0]?.locked))))).toBe(true);
  const kept = () =>
    app.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('chronicle');
      q.onsuccess = () => (q.result.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('picm:', 'picm:\uffff')).onsuccess = (e) => res(e.target.result.map((x) => x.params?.prompt)));
    }));
  await app.click('#chat-more-btn');
  await app.evaluate(() => document.querySelector('#cm-delete').click());
  await expect.poll(() => app.evaluate(() => new Promise((res) => (globalThis.__ocmChatsReq().onsuccess = (e) => res(e.target.result.length))))).toBe(0);
  await app.evaluate(() => globalThis.__finish());
  await app.waitForTimeout(1500);
  expect(await kept()).toEqual([]);
});
