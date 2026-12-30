import { test, expect } from './helpers.js';

// 💬 Live captions (decision 651). The native side (capture, engine, floating box) is a stand-in here.
const fake = () => {
  const fns = [];
  const st = { supported: true, overlay: false, phase: 'off', ended: '', blocked: false, heard: 0, sound: 0, wrote: 0, workMs: 0, behind: 0, skipped: 0, count: 0, began: 0, kept: false, tile: false };
  let lines = [];
  globalThis.__run = 1700000000000;
  globalThis.__ocmCaptions = {
    calls: [],
    box: [], // translation() and translated(), as the box gets them
    yes: true,
    asks: false, // the tile opened the app
    tile: null, // what it starts with
    remember: async (o) => void (globalThis.__ocmCaptions.tile = o),
    asked: async () => ({ asked: globalThis.__ocmCaptions.asks }),
    back: async () => void globalThis.__ocmCaptions.calls.push('back'),
    addTile: async () => globalThis.__ocmCaptions.adds,
    kept: async ({ began }) => void (st.kept = began === st.began),
    /** Started or ended outside the page: by the tile, or the box's ✕. */
    turn(phase, more = {}) {
      if (phase === 'on') lines = [];
      Object.assign(st, { phase, ...(phase === 'on' ? { count: 0, began: ++globalThis.__run, kept: false } : {}), ...more });
      for (const f of fns) f({ ...st });
    },
    translation: async (o) => void globalThis.__ocmCaptions.box.push(o),
    translated: async (o) => (globalThis.__ocmCaptions.box.push(o), { taken: true }),
    addListener: (ev, fn) => (fns.push(fn), Promise.resolve({ remove() {} })),
    status: async () => ({ ...st }),
    lines: async ({ from }) => ({ first: 0, count: lines.length, lines: lines.map((text, n) => ({ n, start: n, end: n + 1, language: /^[ -~]*$/.test(text) ? 'English' : 'Japanese', text, out: '', of: '' })).filter((l) => l.n >= from) }),
    allowOverlay: async () => ({ overlay: (st.overlay = globalThis.__ocmCaptions.yes) }),
    start: async (o) => {
      globalThis.__ocmCaptions.calls.push(o);
      lines = [];
      Object.assign(st, { phase: 'on', count: 0, began: ++globalThis.__run, kept: false });
      return { started: true };
    },
    stop: async () => void (st.phase = 'off'),
    say(l, more = {}) {
      lines = l;
      Object.assign(st, { count: l.length, ...more });
      for (const f of fns) f({ ...st });
    },
  };
};
const start = async (app) => {
  await app.addInitScript(fake);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#open-transcribe');
  await app.click('#open-captions');
  await expect(app.locator('#cap-sheet')).toHaveClass(/open/);
};

test('without a speech model it says which one to get', async ({ app }) => {
  await start(app);
  await expect(app.locator('#cap-main')).toBeHidden();
  await app.click('#cap-get-model');
  await expect(app.locator('#cap-get')).toContainText('Qwen3-ASR 0.6B');
});

test.describe('with speech models on the phone', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1 }, 'asr-qwen3-1.7b': { at: 1, bytes: 1 }, 'asr-qwen3-1.7b-litert': { at: 1, bytes: 1 } } } } });

  test('the box is allowed once, then the captions run and their lines are shown', async ({ app }) => {
    await start(app);
    await expect(app.locator('#cap-model option')).toHaveCount(2); // not the LiteRT one
    await expect(app.locator('#cap-model')).toHaveValue('asr-qwen3-0.6b');
    // refused: nothing starts
    await app.evaluate(() => (globalThis.__ocmCaptions.yes = false));
    await app.click('#cap-start');
    await app.getByRole('button', { name: 'Open the setting' }).click();
    await expect(app.locator('.toast', { hasText: 'there is no caption box' })).toBeVisible();
    expect(await app.evaluate(() => globalThis.__ocmCaptions.calls.length)).toBe(0);
    await app.evaluate(() => (globalThis.__ocmCaptions.yes = true));
    await app.selectOption('#cap-lang', 'Japanese');
    await app.click('#cap-start');
    await app.getByRole('button', { name: 'Open the setting' }).click();
    await expect(app.locator('#cap-stop')).toBeVisible();
    expect(await app.evaluate(() => globalThis.__ocmCaptions.calls)).toEqual([{ folder: 'asr-qwen3-0.6b', language: 'Japanese', drafts: true, mode: 0, keep: false }]);
    await expect(app.locator('#cap-model')).toBeDisabled();
    // a line grows, another follows; none is shown twice
    await app.evaluate(() => globalThis.__ocmCaptions.say(['we were on our way']));
    await expect(app.locator('#cap-out p')).toHaveText(['we were on our way']);
    await app.evaluate(() => globalThis.__ocmCaptions.say(['we were on our way to the station.', '<b>Then</b> it rained.'], { heard: 20, sound: 18, wrote: 12, workMs: 4000, behind: 2 }));
    await expect(app.locator('#cap-out p')).toHaveText(['we were on our way to the station.', '<b>Then</b> it rained.']);
    await expect(app.locator('#cap-figures')).toContainText('3.0× as fast');
    await app.evaluate(() => globalThis.__ocmCaptions.say(['a', 'b'], { blocked: true }));
    await expect(app.locator('#cap-state')).toContainText('does not get through');
    // closed and opened again while they run
    await app.locator('#cap-sheet [data-close]').click();
    await app.click('#open-captions');
    await expect(app.locator('#cap-stop')).toBeVisible();
    await app.click('#cap-stop');
    await expect(app.locator('#cap-start')).toBeVisible();
    await expect(app.locator('#cap-lang')).toHaveValue('Japanese');
  });
});

test.describe('translated (decision 652)', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1 } } } } });
  /** The model: puts the words between marks; "HOLD" waits until released, "BAD" is refused. */
  const model = async (app) => {
    const got = [];
    const m = { got, release: () => {} };
    await app.route('**/chat/completions', async (route) => {
      const b = route.request().postDataJSON();
      const last = b.messages.at(-1).content;
      if (!/subtitles of a video/.test(b.messages[0].content)) return route.fallback();
      got.push(b);
      if (/HOLD/.test(last)) await new Promise((r) => (m.release = r));
      if (/BAD/.test(last) && !m.better) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":{"message":"no such thing"}}' });
      const ev = (o) => `data: ${JSON.stringify(o)}\n\n`;
      await route.fulfill({ contentType: 'text/event-stream', body: ev({ choices: [{ delta: { content: `[${b.messages[0].content.match(/the (.+?) subtitles/)[1]}: ${last}]` } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' }).catch(() => {});
    });
    return m;
  };
  const say = (app, ...lines) => app.evaluate((l) => globalThis.__ocmCaptions.say(l), lines);
  const box = (app) => app.evaluate(() => globalThis.__ocmCaptions.box.filter((x) => x.out).map((x) => `${x.n} ${x.of} > ${x.out}`));
  const begin = async (app, to = 'English') => {
    await app.addInitScript(() => {
      globalThis.__held = [];
      globalThis.__ocmKeepAlive = { start: async (n) => (globalThis.__held.push(n.title), { running: true }), update: async () => {}, stop: async () => void globalThis.__held.push('stop'), status: async () => ({}), addListener: async () => ({ remove() {} }) };
    });
    const m = await model(app);
    await start(app);
    await expect(app.locator('#cap-tr-row')).toBeHidden();
    await app.selectOption('#cap-to', to);
    await expect(app.locator('#cap-tr-note')).toContainText('The written words (not the sound) go to');
    await app.click('#cap-start');
    await app.getByRole('button', { name: 'Open the setting' }).click();
    await expect(app.locator('#cap-stop')).toBeVisible();
    return m;
  };

  test('each line goes to the model and comes into the box, also with the page closed', async ({ app }) => {
    const m = await begin(app);
    expect(await app.evaluate(() => globalThis.__ocmCaptions.calls[0].mode)).toBe(1);
    await expect.poll(() => app.evaluate(() => globalThis.__held)).toEqual(['Translating the live captions']);
    await app.locator('#cap-sheet [data-close]').click();
    await say(app, '駅に');
    await expect.poll(() => box(app)).toEqual(['0 駅に > [English: 駅に]']);
    expect(m.got[0].messages[0].content).toContain('spoken in Japanese');
    // the line grew, and one in English already needs no model
    await say(app, '駅に着いた', 'Hello there.');
    await expect.poll(() => box(app)).toEqual(expect.arrayContaining(['0 駅に着いた > [English: 駅に着いた]', '1 Hello there. > Hello there.']));
    expect(m.got.length).toBe(2);
    await say(app, '駅に着いた', 'Hello there.', '雨だ');
    await expect.poll(() => box(app).then((b) => b.at(-1))).toBe('2 雨だ > [English: 雨だ]');
    expect(m.got[2].messages[0].content).toContain('駅に着いた\n→ [English: 駅に着いた]');
    await app.click('#open-captions');
    await expect(app.locator('#cap-out p')).toHaveText(['駅に着いた[English: 駅に着いた]', 'Hello there.', '雨だ[English: 雨だ]']);
    await app.click('#cap-both');
    expect(await app.evaluate(() => globalThis.__ocmCaptions.box.at(-1))).toEqual({ mode: 2, problem: '', keep: false });
    // another language while they run: the lines in sight are made anew
    await app.selectOption('#cap-to', 'Filipino');
    await expect(app.locator('#cap-out p').first()).toHaveText('駅に着いた[Filipino: 駅に着いた]');
    await app.click('#cap-stop');
    await expect.poll(() => app.evaluate(() => globalThis.__held.at(-1))).toBe('stop');
  });

  test('a slow model skips to what is said now; a refusal is shown in the box and tried again', async ({ app }) => {
    const m = await begin(app);
    await say(app, '一HOLD', '二HOLD');
    await expect.poll(() => m.got.length).toBe(2);
    const free = m.release;
    await say(app, '一HOLD', '二HOLD', '三', '四', '五', '六', '七');
    free();
    await expect.poll(async () => (await box(app)).filter((x) => /^[456] /.test(x)).length).toBe(3);
    expect((await box(app)).some((x) => /^[23] /.test(x))).toBe(false);
    await say(app, '一HOLD', '二HOLD', '三', '四', '五', '六', '七', '八BAD');
    await expect.poll(() => app.evaluate(() => globalThis.__ocmCaptions.box.findLast((x) => 'problem' in x)?.problem)).toContain('no such thing');
    await expect(app.locator('#cap-state')).toContainText('No translation:');
    m.better = true;
    await expect.poll(() => box(app).then((b) => b.at(-1)), { timeout: 15000 }).toBe('7 八BAD > [English: 八BAD]');
    await expect.poll(() => app.evaluate(() => globalThis.__ocmCaptions.box.findLast((x) => 'problem' in x)?.problem)).toBe('');
  });
});

test.describe('the tile and the kept text (decision 654)', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1 } } } } });
  const fakeCall = (app, f, ...a) => app.evaluate(([f, a]) => globalThis.__ocmCaptions[f](...a), [f, a]);
  const tile = (app) => app.evaluate(() => globalThis.__ocmCaptions.tile);

  test('the tile starts with what the page has chosen, and can be added from it', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    // known before the page was ever opened
    await expect.poll(() => tile(app)).toEqual({ folder: 'asr-qwen3-0.6b', language: '', drafts: true, mode: 0, keep: false });
    await app.evaluate(() => globalThis.__ocmDeepLink('chronicle://captions'));
    await expect(app.locator('#cap-sheet')).toHaveClass(/open/);
    await app.selectOption('#cap-lang', 'Korean');
    await app.selectOption('#cap-to', 'English');
    await app.click('#cap-both');
    await app.click('#cap-drafts');
    await app.click('#cap-save');
    await expect.poll(() => tile(app)).toEqual({ folder: 'asr-qwen3-0.6b', language: 'Korean', drafts: false, mode: 2, keep: true });
    // a link alone starts nothing
    expect(await app.evaluate(() => globalThis.__ocmCaptions.calls)).toEqual([]);
    await app.evaluate(() => (globalThis.__ocmCaptions.adds = { added: false, byHand: true }));
    await app.click('#cap-tile-add');
    await app.getByRole('button', { name: 'Got it' }).click();
    await app.evaluate(() => (globalThis.__ocmCaptions.adds = { added: true }));
    await app.click('#cap-tile-add');
    await expect(app.locator('#cap-tile')).toBeHidden();
  });

  test('opened by the tile, it starts them and goes back to the video', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(async () => {
      globalThis.__ocmCaptions.asks = true;
      await globalThis.__ocmCaptions.allowOverlay();
      globalThis.__ocmDeepLink('chronicle://captions');
    });
    await expect.poll(() => app.evaluate(() => globalThis.__ocmCaptions.calls.map((c) => c.folder || c))).toEqual(['asr-qwen3-0.6b', 'back']);
  });

  test('kept only when wanted: started by the tile, ended in the box, the page closed', async ({ app }) => {
    await app.addInitScript(fake);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    const run = async (...said) => {
      await fakeCall(app, 'turn', 'on');
      await fakeCall(app, 'say', said, { heard: 30 });
      await fakeCall(app, 'turn', 'off');
    };
    const open = async () => {
      await app.click('#menu-btn');
      await app.click('#open-settings');
      await app.click('#open-transcribe');
    };
    await run('nobody asked');
    await open();
    await expect(app.locator('#asr-hist-sec')).toBeHidden();
    await app.click('#open-captions');
    await fakeCall(app, 'turn', 'on');
    await app.click('#cap-save');
    await fakeCall(app, 'say', ['Hello there.', 'It rained.'], { heard: 30 });
    await expect(app.locator('#cap-out p')).toHaveCount(2);
    await app.locator('#cap-sheet [data-close]').click();
    await fakeCall(app, 'turn', 'off');
    await expect(app.locator('#asr-hist .menu-item')).toHaveCount(1);
    // the next run is its own
    await run('A second one.');
    await expect(app.locator('#asr-hist .menu-item')).toHaveCount(2);
    await expect(app.locator('#asr-hist .menu-item').first()).toContainText('A second one.');
    await app.locator('#asr-hist .menu-item').last().click();
    await expect(app.locator('#asr-out')).toHaveText('Hello there.\n\nIt rained.');
  });

  for (const [name, to, want] of [
    ['switched off', '', { to: 'German', text: ['[German: 一]', '[German: 二]', '[German: 三]', '[German: 四]'] }],
    ['changed', 'French', { to: 'French', text: ['[German: 一]', '[French: 二]', '[French: 三]', '[French: 四]'] }],
  ])
    for (const reopened of to ? [false] : [false, true])
      test(`a translation made is still in the kept text after the language was ${name}${reopened ? ' and the app opened anew' : ''}`, async ({ app }) => {
        await app.route('**/chat/completions', async (route) => {
          const m = route.request().postDataJSON().messages;
          const ev = (o) => `data: ${JSON.stringify(o)}\n\n`;
          await route.fulfill({ contentType: 'text/event-stream', body: ev({ choices: [{ delta: { content: `[${m[0].content.match(/the (.+?) subtitles/)[1]}: ${m.at(-1).content}]` } }] }) + ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + 'data: [DONE]\n\n' }).catch(() => {});
        });
        await start(app);
        await app.click('#cap-save');
        await app.selectOption('#cap-to', 'German');
        await fakeCall(app, 'turn', 'on');
        const all = ['一', '二', '三', '四'];
        for (let i = 1; i <= all.length; i++) {
          await fakeCall(app, 'say', all.slice(0, i), { heard: 30 });
          await expect(app.locator('#cap-out p b')).toHaveCount(i);
        }
        await app.selectOption('#cap-to', to);
        await expect(app.locator('#cap-out p b')).toHaveCount(to ? 3 : 0); // the page and the box show the new one alone
        if (reopened) {
          // the service goes on while the page is a new one; it still has the lines with what they were translated to
          await expect.poll(() => app.evaluate(() => new Promise((ok) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').get('settings'); r.onsuccess = () => (q.result.close(), ok(r.result?.prefs?.capToWas)); }; }))).toBe('German');
          await app.addInitScript((all) => {
            const c = globalThis.__ocmCaptions;
            const st = { supported: true, overlay: true, phase: 'on', heard: 30, count: all.length, began: 1700000000009, kept: false };
            c.status = async () => ({ ...st });
            c.lines = async ({ from }) => ({ first: 0, count: all.length, lines: all.map((text, n) => ({ n, start: n, end: n + 1, language: 'Japanese', text, of: text, out: `[German: ${text}]` })).filter((l) => l.n >= from) });
            const fns = [];
            c.addListener = async (ev, fn) => void fns.push(fn);
            c.turn = () => (Object.assign(st, { phase: 'off' }), fns.forEach((f) => f({ ...st })));
          }, all);
          await app.reload();
          await app.waitForSelector('body[data-ready="1"]');
        }
        await fakeCall(app, 'turn', 'off');
        const saved = () =>
          app.evaluate(() => new Promise((ok) => { const q = indexedDB.open('chronicle'); q.onsuccess = () => { const r = q.result.transaction('kv').objectStore('kv').getAll(IDBKeyRange.bound('asr:cap-', 'asr:cap-\uffff')); r.onsuccess = () => (q.result.close(), ok(r.result.find((x) => x.done) || null)); }; }));
        await expect.poll(async () => !!(await saved())).toBe(true);
        const t = (await saved()).translation;
        expect({ to: t?.to, text: t?.pieces.map((p) => p.text) }).toEqual(want);
      });
});
