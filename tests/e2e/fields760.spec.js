/* global __stored, __diff, __wait, __shows, __other, __set */
import { test, expect } from './helpers.js';

// Decision 760, reviewed: a form that saves only what you changed must save ALL that you change. Every field of every Settings
// page, by machine: changed as a person does it (exactly that one is saved), the app started again (it shows it), put back to
// what it was (saved again), started again.
const NOT = {
  // these save by a button of their own, belong to one export, or are searches and file pickers
  'set-search': 'a search', 'prompts-search': 'a search', 'speed-search': 'a search', 'rp-preset-sel': 'which preset the page shows', 'rp-preset-new': 'a menu',
  'gh-check-repo': 'Check', 'gh-pat': 'its button', 'gh-client-id': 'its button', 'gh-ssh-repos': 'its button', 'gh-ssh-for': 'its button',
  'acp-name': 'Add', 'acp-url': 'Add', 'acp-secret': 'Add', 'pcf-name': 'Add', 'pcf-url': 'Add', 'pcf-secret': 'Add',
  'pref-bypass-default': 'asks first: below', 'rp-preset-model': 'a preset only: below', 'rp-preset-effort': 'a preset only: below',
  'backup-keys': 'of one export', 'backup-pics': 'of one export', 'move-pics': 'of one export',
};
/** In the page: the settings as they are stored, and what differs between two of them. */
const quick = () => { // (the form waits 350 ms before it saves; 2 × 150 fields)
  const real = setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms === 350 ? 40 : ms, ...a);
};
const tools = () => {
  globalThis.__wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.__stored = () => new Promise((res) => {
    const q = indexedDB.open('chronicle');
    q.onsuccess = () => {
      const g = q.result.transaction('kv').objectStore('kv').get('settings');
      g.onsuccess = () => (q.result.close(), res(g.result));
    };
  });
  globalThis.__diff = (a, b, at = '') => {
    if (JSON.stringify(a) === JSON.stringify(b)) return [];
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => __diff(a[k], b[k], at ? `${at}.${k}` : k));
    return [[at, b]];
  };
  globalThis.__shows = (f) => (f.type === 'checkbox' ? f.checked : f.type === 'color' && !f.dataset.picked ? '' : f.value);
  /** Another value than it shows, or null when it offers none. */
  globalThis.__other = (f) => {
    if (f.type === 'checkbox') return !f.checked;
    if (f.tagName === 'SELECT') return [...f.options].map((o) => o.value).filter((v) => v !== f.value && !['image', '', 'custom'].includes(v)).at(-1) ?? null;
    if (f.type === 'number' || f.type === 'range') return String(Number(f.value || f.min || 0) + Number(f.step > 0 ? f.step : 1) > Number(f.max || Infinity) ? Number(f.value) - Number(f.step > 0 ? f.step : 1) : Number(f.value || f.min || 0) + Number(f.step > 0 ? f.step : 1));
    if (/^rps-(?!stop)/.test(f.id)) return /length|tokens|_k$/.test(f.id) ? '2' : /base/.test(f.id) ? '1.5' : '0.5';
    if (f.type === 'time') return '05:45';
    if (f.type === 'color') return '#123456';
    if (f.type === 'url') return 'https://zz.example/api';
    return 'zz-typed';
  };
  globalThis.__set = async (f, v) => {
    const was = await __stored();
    if (f.type === 'checkbox') f.click();
    else if (f.type === 'color' && v === '') document.querySelector('#rp-colors-reset').click(); // (sets both back)
    else {
      f.value = v;
      for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true }));
    }
    for (let n = 0, now; n < 100; n++) {
      await __wait(25);
      if (__diff(was, (now = await __stored())).length) return __diff(was, now);
    }
    return [];
  };
};
const fieldsOf = (app) => app.evaluate((not) => [...document.querySelectorAll('#settings-sheet .set-page')].flatMap((p) => [...p.querySelectorAll('input[id], select[id], textarea[id]')].filter((f) => f.type !== 'file' && !not.includes(f.id)).map((f) => f.id)), Object.keys(NOT));
const start = async (app) => {
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
  await app.waitForTimeout(1200); // what the app saves by itself at a start
  await app.evaluate(async () => {
    document.querySelector('#open-settings').click();
    for (const b of document.querySelectorAll('.set-item[data-page]')) { // (some pages are filled when they are opened)
      b.click();
      await __wait(30);
      document.querySelector('#set-back').click();
    }
    await __wait(500);
  });
};

test('every field', async ({ app, page }) => {
  test.setTimeout(400_000);
  await page.addInitScript(tools);
  await page.addInitScript(quick);
  await start(app);
  /** Not among the settings: kept by another part of the app (Claude Code's own file, the phone, the lock), or no choice here (Standard is the default until another preset is). */
  const ELSEWHERE = ['rp-preset-default', 'cc-cwd', 'cc-automem', 'osm-tiles', 'pcf-share', 'pcf-limit', 'vs-engine', 'vs-voice', 'vs-tune-best', 'vs-tune-fine', 'ab-pc', 'ab-pc-which', 'ab-pc-dir', 'ck-which', 'lock-on', 'lock-after', 'lock-secret'];
  const ids = (await fieldsOf(app)).filter((id) => !ELSEWHERE.includes(id));
  const run = (back) => app.evaluate(async ({ ids, back }) => {
    const out = {};
    for (const id of ids) {
      const f = document.getElementById(id), v = back ? back[id].was : __other(f), was = __shows(f);
      out[id] = v === null ? { none: true, was } : { was, v, d: await __set(f, v), after: __shows(f) };
    }
    return out;
  }, { ids, back });
  const own = (d) => d.filter(([k]) => !/^(mods|autoBackup)$/.test(k));
  const first = await run();
  const key = {};
  for (const id of ids) {
    const { d, v, after } = first[id];
    const mine = own(d).filter(([k, x]) => !(id === 'pref-bg' && k === 'prefs.rpBg' && x === 'none') && !(id === 'codex-compact' && k === 'prefs.codexMemories')); // (roleplay keeps the one it had; Codex' two are saved as a pair)
    expect(mine.length, `${id}: only this is saved: ${JSON.stringify(d)}`).toBe(1);
    key[id] = mine[0][0];
    expect(after, id).toBe(v);
  }
  const mine = ids.filter((id) => key[id] && !/^(cc-idle|vs-)/.test(id)); // (shown only with Claude Code, or the phone's own voices, set up)
  expect(mine.length).toBeGreaterThan(145);
  const show = () => app.evaluate((l) => Object.fromEntries(l.map((id) => [id, __shows(document.getElementById(id))])), mine);
  const all = await app.evaluate(() => __stored());
  await start(app);
  expect(await show(), 'after a start').toEqual(Object.fromEntries(mine.map((id) => [id, first[id].v])));
  expect(await app.evaluate((x) => __stored().then((now) => __diff(x, now)), all), 'the start changes none').toEqual([]);
  // and back
  const second = await run(first);
  for (const id of mine) if (id !== 'pref-rp-quote') expect(second[id].d.length, `${id}: put back, it is saved: ${JSON.stringify(second[id])}`).toBeGreaterThan(0); // (one button sets both colours back)
  await start(app);
  expect(await show(), 'put back, after a start').toEqual(Object.fromEntries(mine.map((id) => [id, first[id].was])));
});

const stored = (app) => app.evaluate(() => __stored());
/** Tapped, and nothing waited for. */
const tap = (app, q) => app.evaluate((s) => document.querySelector(s).click(), q);

test.describe('at once', () => {
  test.beforeEach(async ({ app, page }) => {
    await page.addInitScript(tools);
    await start(app);
  });
  test('a change and Back, and Settings opened again before it was saved', async ({ app }) => {
    await app.evaluate(() => {
      document.querySelector('#pref-stats').click();
      document.querySelector('#settings-sheet [data-close]').click();
      document.querySelector('#open-settings').click();
    });
    expect(await app.locator('#pref-stats').isChecked()).toBe(false);
    await expect.poll(async () => (await stored(app)).prefs.showStats).toBe(false);
  });
  test('a change, and the app left in the same moment', async ({ app }) => {
    const at = await app.evaluate(async () => {
      document.querySelector('#pref-stats').click();
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await __wait(150);
      return (await __stored()).prefs.showStats;
    });
    expect(at).toBe(false);
  });
  test('there and back, and two in a row', async ({ app }) => {
    const before = await stored(app);
    await app.evaluate(async () => {
      const f = document.querySelector('#pref-stats');
      f.click(), f.click();
      await __wait(700);
    });
    expect(await app.evaluate((b) => __stored().then((n) => __diff(b, n)), before)).toEqual(expect.not.arrayContaining([['prefs.showStats', false]]));
    await app.evaluate(async () => {
      document.querySelector('#pref-stats').click();
      await __wait(100);
      document.querySelector('#pref-times').click();
      await __wait(600);
      document.querySelector('#pref-stats').click();
      await __wait(700);
    });
    expect((await stored(app)).prefs).toMatchObject({ showStats: true, showTimes: false });
  });
  test('“Custom…” context', async ({ app, page }) => {
    page.on('dialog', (d) => d.accept('60000'));
    await app.evaluate(() => {
      const f = document.querySelector('#pref-ctx-rp');
      f.value = 'custom';
      for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true }));
    });
    await expect.poll(async () => (await stored(app)).prefs.ctxLimitRp).toBe(60000);
  });
  test('the default prompt put in by its button', async ({ app }) => {
    await tap(app, '#rp-main-default');
    await expect.poll(async () => (await stored(app)).prefs.rpMain || '').not.toBe('');
  });
  test('a half typed with a comma, and a number taken out', async ({ app }) => {
    await tap(app, '.set-item[data-page="rppreset"]');
    const f = app.locator('#rps-temperature');
    await f.evaluate((x) => x.closest('details') && (x.closest('details').open = true));
    await f.fill('');
    await f.pressSequentially('0,8');
    await expect.poll(async () => (await stored(app)).rpSamplers).toEqual({ temperature: 0.8 });
    await f.fill('');
    await expect.poll(async () => (await stored(app)).rpSamplers ?? null).toBe(null);
  });
  test('⚡ Bypass in new chats: only after yes', async ({ app }) => {
    await app.evaluate(() => document.querySelector('#pref-bypass-default').click());
    await app.waitForTimeout(600);
    expect((await stored(app)).prefs.bypassDefault ?? false).toBe(false);
    await app.locator('.sheet.open').last().getByRole('button', { name: /bypass|turn on|yes/i }).last().click();
    await expect.poll(async () => (await stored(app)).prefs.bypassDefault).toBe(true);
    await app.evaluate(() => document.querySelector('#pref-bypass-default').click());
    await expect.poll(async () => (await stored(app)).prefs.bypassDefault).toBe(false);
  });
});

test.describe('the page of a preset', () => {
  test.use({ appSettings: { rpPresetId: 'p1', rpPresets: [{ id: 'p1', name: 'Slow burn', model: '', effort: '', rpMain: 'Slowly.' }, { id: 'p2', name: 'Other', model: 'glm-5.3', effort: 'high' }], prefs: { rpMain: 'Standard’s.', rpPhi: 'After.', rpNoteDepth: 6 } } });
  test('every field goes into it and comes back, Standard and the other one stay', async ({ app, page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(tools);
    await page.addInitScript(quick);
    await start(app);
    await app.evaluate(() => (document.querySelector('#pref-stats').click(), __wait(900))); // (what the app adds by itself at the first save)
    const before = await stored(app);
    const ids = await app.evaluate(() => [...document.querySelectorAll('.set-page[data-page="rppreset"] input[id], .set-page[data-page="rppreset"] select[id], .set-page[data-page="rppreset"] textarea[id]')].map((f) => f.id).filter((id) => !/^rp-preset-(sel|new|file|default)$|name-links/.test(id)));
    const run = (back) => app.evaluate(async ({ ids, back }) => {
      const out = {};
      for (const id of ids) {
        const f = document.getElementById(id), was = __shows(f), v = back ? back[id].was : id === 'rp-preset-model' ? 'glm-5.3' : __other(f);
        out[id] = { was, v, d: (await __set(f, v)).map(([k]) => k) };
      }
      return out;
    }, { ids, back });
    const first = await run();
    for (const id of ids) expect(first[id].d, id).toEqual(['rpPresets']);
    await start(app);
    const now = await stored(app);
    expect(now.prefs).toEqual(before.prefs);
    expect(now.rpPresets[1]).toEqual(before.rpPresets[1]);
    expect(await app.evaluate((l) => l.map((id) => __shows(document.getElementById(id))), ids)).toEqual(ids.map((id) => first[id].v));
    await run(first);
    await start(app);
    const { effort, samplers, ...p } = (await stored(app)).rpPresets[0];
    expect([p, effort || '', samplers ?? null]).toEqual([{ id: 'p1', name: 'Slow burn', model: '', rpMain: 'Slowly.', rpPhi: 'After.', rpNote: '', rpNoteDepth: 6, rpNoteRole: 'system', rpPrefill: '', rpImpersonate: '', rpNames: false }, '', null]);
  });
});

test.describe('the assistant changes a setting', () => {
  test.use({ appSettings: { prefs: { tools: true, toolCreate: true } } });
  for (const open of [true, false])
    test(`with Settings ${open ? 'open' : 'closed'}, and you another one just before`, async ({ app, page }) => {
      await page.addInitScript(tools);
      await start(app);
      await app.evaluate(() => document.querySelector('#settings-sheet [data-close]').click());
      const calls = [['app_settings', { action: 'set', changes: [{ id: 'theme', value: 'light' }, { id: 'textsize', value: 'xl' }] }]];
      await app.fill('#input', `DOCALLS ${JSON.stringify(calls)}`);
      await app.click('#send-btn');
      await expect(app.locator('#ask-options .menu-item').first()).toBeVisible();
      await app.evaluate(async (open) => {
        document.querySelector('#open-settings').click();
        await __wait(300);
        document.querySelector('#pref-stats').click();
        if (!open) document.querySelector('#settings-sheet [data-close]').click();
        document.querySelector('#ask-options .menu-item').click();
      }, open);
      await expect.poll(async () => (await stored(app)).prefs.textSize).toBe('xl');
      await app.waitForTimeout(600);
      expect((await stored(app)).prefs).toMatchObject({ showStats: false, theme: 'light', textSize: 'xl' });
      if (open) expect(await app.evaluate(() => ['#pref-stats', '#pref-theme', '#pref-textsize'].map((q) => __shows(document.querySelector(q))))).toEqual([false, 'light', 'xl']);
    });
});
