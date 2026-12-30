import { test, expect } from './helpers.js';

// Decision 760: a form writes only what you changed in it. Settings wrote all of its fields at every change: a value its lists
// do not offer became blank, and what something else had changed meanwhile got its old value back.
const settingsNow = (app) => app.evaluate(() => new Promise((res) => {
  const q = indexedDB.open('chronicle');
  q.onsuccess = () => {
    const g = q.result.transaction('kv').objectStore('kv').get('settings');
    g.onsuccess = () => (q.result.close(), res(g.result));
  };
}));
const diff = (a, b, at = '') => {
  if (JSON.stringify(a) === JSON.stringify(b)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => diff(a[k], b[k], at ? `${at}.${k}` : k));
  return [`${at}: ${JSON.stringify(a)?.slice(0, 80)} → ${JSON.stringify(b)?.slice(0, 80)}`];
};
const since = (a, b) => diff(a, b).filter((d) => !/^(mods|autoBackup):/.test(d)); // (these the app adds by itself at its first save)
const tap = (app, q) => app.evaluate((s) => document.querySelector(s).click(), q);
const saved = (app) => app.waitForTimeout(900); // the form is saved 350 ms after a change
async function quiet(app) {
  for (let was = '', n = 0; n < 20; n++) {
    const now = JSON.stringify(await settingsNow(app));
    if (now === was) return JSON.parse(now);
    was = now;
    await app.waitForTimeout(500);
  }
}

test.describe('settings from a newer version, a backup or another page', () => {
  const ODD = ['thinking', 'textSize', 'theme', 'chatBg', 'rpBg', 'rpNoteRole', 'rpPics', 'webPics', 'rpPortraits', 'ccRpRepeat', 'autoTurns', 'livingEvery', 'storyModel', 'compactStyle', 'fallbackModel', 'leanTools', 'helperModel', 'agentMode', 'advisorModel', 'searchProvider', 'learnModel', 'iconPack'];
  const prefs = { ...Object.fromEntries(ODD.map((k) => [k, 'zz-new'])), newer: { a: 1 }, ttsRate: 1.75, storyEvery: 20, learnEvery: 5, proactiveCap: 7, codeCollapse: 33, shotHours: 48, compactAt: 0.77, ctxLimitRp: 77777, ctxLimitOther: 55555, bgDim: 73, rpNoteDepth: 7, episodeEvery: 17, pyTimeout: 77, maxSteps: 33, quietFrom: '23:15', rpMain: '  My own prompt. \n', trackerFields: ' mood\n', adOffSites: ' a.example ', adLists: { newer: true, cookies: false } };
  test.use({ appSettings: { newer: [1], exaKey: ' ex ', ghToken: 'gt', workspaceId: 'ws', osm: { newer: 'q' }, rpSamplers: { temperature: 0.7, newer_p: 3, stop: ['a', 'b'] }, compactAtModel: { 'glm-5.3': 0.77, other: 0.5 }, prefs } });
  test('every page opened, then one switch: only that one is changed', async ({ app }) => {
    const before = await quiet(app);
    await tap(app, '#open-settings');
    for (const page of await app.locator('.set-item[data-page]').evaluateAll((l) => l.map((b) => b.dataset.page))) {
      await tap(app, `.set-item[data-page="${page}"]`);
      await app.waitForTimeout(150);
      await tap(app, '#set-back');
    }
    await saved(app);
    expect(since(before, await settingsNow(app)), 'only looked at').toEqual([]);
    await tap(app, '#pref-stats');
    await saved(app);
    expect(since(before, await settingsNow(app)), 'one switch').toEqual(['prefs.showStats: undefined → false']);
    await tap(app, '#save-settings');
    await saved(app);
    expect(since(before, await settingsNow(app)), 'Done').toEqual(['prefs.showStats: undefined → false']);
  });
  test('each thing you do change is saved, and put back when you put it back', async ({ app }) => {
    await quiet(app);
    await tap(app, '#open-settings');
    await app.evaluate(() => {
      const set = (q, v) => {
        const f = document.querySelector(q);
        if (f.type === 'checkbox') f.checked = v;
        else f.value = v;
        for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true }));
      };
      set('#pref-tts-rate', '1.2');
      set('#pref-theme', 'light');
      set('#pref-rp-main', 'Another prompt.');
      set('#rps-temperature', '0.9');
      set('#api-key', 'new-key');
      set('#pref-ctx-rp', '32768');
      set('#osm-photon', 'https://photon.example/api');
    });
    await saved(app);
    let s = await settingsNow(app);
    expect(s.prefs).toMatchObject({ ttsRate: 1.2, theme: 'light', rpMain: 'Another prompt.', ctxLimitRp: 32768, searchProvider: 'zz-new' });
    expect(s.rpSamplers).toEqual({ temperature: 0.9, newer_p: 3, stop: ['a', 'b'] });
    expect([s.apiKey, s.osm.newer]).toEqual(['new-key', 'q']);
    expect(s.osm.photon).toContain('photon.example');
    await app.evaluate(() => {
      for (const [q, v] of [['#rps-temperature', ''], ['#pref-rp-main', ''], ['#osm-photon', '']]) {
        const f = document.querySelector(q);
        f.value = v;
        f.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await saved(app);
    s = await settingsNow(app);
    expect([s.rpSamplers, s.prefs.rpMain, s.osm]).toEqual([{ newer_p: 3, stop: ['a', 'b'] }, '', { newer: 'q' }]);
  });
});

test.describe('the speed of the voice', () => {
  test.use({ appSettings: { prefs: { ttsRate: 1.75 } } }); // ⋮ › Speed while it reads offers 1.75×, 0.75×, 2×; Settings › Voice does not
  test('picked while it read aloud, it stays when something else is changed in Settings', async ({ app }) => {
    await tap(app, '#open-settings');
    expect(await app.locator('#pref-tts-rate').inputValue()).toBe('1.75');
    await tap(app, '#pref-stats');
    await saved(app);
    expect((await settingsNow(app)).prefs.ttsRate).toBe(1.75);
  });
});

test.describe('the model is another one while Settings is open', () => {
  test.use({ appSettings: { model: 'gone-model', compactAtModel: { 'gone-model': 0.5, 'glm-5.3': 0.6, 'kimi-k3': 0.6, 'glm-5.3-flash': 0.6 } } });
  let go;
  test.beforeEach(async ({ page }) => { // (before the app starts)
    const held = new Promise((r) => (go = r));
    await page.route(/\/v1\/models/, async (r) => (await held, r.continue()));
  });
  test('each model keeps its own “summarise at”', async ({ app }) => {
    await tap(app, '#open-settings');
    const { model, compactAtModel: before } = await settingsNow(app);
    expect(model).toBe('gone-model');
    go();
    await expect.poll(async () => (await settingsNow(app)).model).not.toBe('gone-model');
    await tap(app, '#pref-stats');
    await saved(app);
    expect((await settingsNow(app)).compactAtModel).toEqual(before);
  });
});

test.describe('the ad blocker’s lists', () => {
  test.use({ appSettings: { prefs: { adLists: { easylist: true, easyprivacy: false, cookies: false, annoyances: false } } } });
  test('a change while they are still being shown does not switch the others on again', async ({ app }) => {
    await app.evaluate(() => {
      const get = IDBObjectStore.prototype.get; // a phone that is busy: each list takes a moment
      IDBObjectStore.prototype.get = function (k) {
        const r = get.call(this, k);
        if (!/^adlist:/.test(String(k))) return r;
        const slow = {};
        r.onsuccess = () => setTimeout(() => ((slow.result = r.result), slow.onsuccess?.()), 700);
        return slow;
      };
    });
    await tap(app, '#open-settings');
    await expect.poll(() => app.locator('.adlist-on').count()).toBeGreaterThan(0);
    await tap(app, '#pref-stats');
    await saved(app);
    expect((await settingsNow(app)).prefs.adLists).toEqual({ easylist: true, easyprivacy: false, cookies: false, annoyances: false });
    await expect(app.locator('.adlist-on')).toHaveCount(4, { timeout: 8000 });
    await app.evaluate(() => document.querySelector('.adlist-on[data-id="cookies"]').click());
    await saved(app);
    expect((await settingsNow(app)).prefs.adLists).toEqual({ easylist: true, easyprivacy: false, cookies: true, annoyances: false });
  });
});

test.describe('a roleplay preset', () => {
  test.use({ appSettings: { rpPresetId: 'p1', rpPresets: [{ id: 'p1', name: 'Slow burn', model: 'glm-5.3', effort: 'zz-new', rpMain: 'Slowly.', newer: 1, samplers: { temperature: 0.8, newer_p: 2 } }], prefs: { rpMain: 'Standard’s.', rpPhi: 'After.' } } });
  test('the default one is not touched by a change on another page', async ({ app }) => {
    const before = await quiet(app);
    await tap(app, '#open-settings');
    await tap(app, '#pref-stats');
    await saved(app);
    expect(since(before, await settingsNow(app))).toEqual(['prefs.showStats: undefined → false']);
    await app.evaluate(() => {
      const f = document.querySelector('#pref-phi');
      f.value = 'Its own.';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await saved(app);
    let s = await settingsNow(app);
    expect(s.rpPresets[0]).toEqual({ ...before.rpPresets[0], rpPhi: 'Its own.' });
    expect(s.prefs.rpPhi).toBe('After.');
    await app.evaluate(() => {
      const f = document.querySelector('#pref-phi');
      f.value = 'After.';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await saved(app);
    s = await settingsNow(app);
    expect(s.rpPresets[0]).toEqual(before.rpPresets[0]); // Standard's again: it follows it
  });
});

test.describe('a character’s editor', () => {
  const ANN = { id: 'c_ann', name: 'Ann', avatar: { emoji: '🎭', bg: '#64748b' }, rp: true, cardMode: true, prompt: '', newer: 5, card: { name: 'Ann', description: 'Ann keeps a lighthouse.', personality: 'Calm.', scenario: 'A storm.', mes_example: '', system_prompt: '', post_history_instructions: '', first_mes: 'Hi.', newer: 'x' }, look: { words: 'red hair' } };
  test.use({ appSettings: { personas: [ANN, { id: 'default', name: 'Assistant', prompt: 'You help.', avatar: { emoji: '🤖', bg: '#64748b' } }], prefs: { tools: true, toolCreate: true } } });
  const ann = async (app) => (await settingsNow(app)).personas.find((p) => p.id === 'c_ann');
  const edit = (app) => app.evaluate(() => (document.querySelector('#open-personas').click(), document.querySelector('#persona-tabs [data-ptab="rp"]').click(), [...document.querySelectorAll('#persona-list .persona-item')].find((x) => x.textContent.includes('Ann')).click()));
  test('what the assistant changed while it was open stays, and so does what you typed', async ({ app }) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify([['edit_persona', { persona: 'Ann', set: { scenario: 'A calm sea.' }, look: { appearance: 'grey hair', style: 'watercolour' } }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-options .menu-item').first()).toBeVisible();
    await edit(app);
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect.poll(async () => (await ann(app)).card.scenario).toBe('A calm sea.');
    await app.evaluate(() => {
      document.querySelector('#pe-greeting').value = 'Come in.';
      document.querySelector('#pe-save').click();
    });
    await expect.poll(async () => (await ann(app)).card.first_mes).toBe('Come in.');
    const p = await ann(app);
    expect(p.card.scenario).toBe('A calm sea.');
    expect(p.look).toMatchObject({ words: 'grey hair', style: 'watercolour' });
    expect(p.prompt).toContain('A calm sea.');
  });
  test('undo: the version before the assistant’s change and the one before yours are in its history', async ({ app }) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify([['edit_persona', { persona: 'Ann', set: { name: 'Anna', scenario: 'A calm sea.', alternate_greetings: ['Two.'] } }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-options .menu-item').first()).toBeVisible();
    await edit(app);
    await app.evaluate(() => {
      const f = document.querySelector('#pc-scenario');
      f.value = 'My harbour.';
      f.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#pc-personality').value = ''; // taken out on purpose
      document.querySelector('#ask-options .menu-item').click();
    });
    await expect.poll(async () => (await ann(app)).card.scenario).toBe('A calm sea.');
    await tap(app, '#pe-save');
    await expect.poll(async () => (await ann(app)).card.scenario).toBe('My harbour.');
    const p = await ann(app);
    expect([p.name, p.card.name, p.card.personality, p.card.alternate_greetings]).toEqual(['Anna', 'Anna', '', ['Two.']]);
    expect(p.history.map((h) => h.card.scenario)).toEqual(['A calm sea.', 'A storm.']);
  });
  test('the app closed over it: what you typed is back and is saved, beside what the assistant changed', async ({ app }) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify([['edit_persona', { persona: 'Ann', set: { scenario: 'A calm sea.' } }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-options .menu-item').first()).toBeVisible();
    await edit(app);
    await app.evaluate(() => {
      const f = document.querySelector('#pc-personality');
      f.value = 'Wild.';
      f.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('#ask-options .menu-item').click();
    });
    await expect.poll(async () => (await ann(app)).card.scenario).toBe('A calm sea.');
    await app.waitForTimeout(1200);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await edit(app);
    await expect(app.locator('#pc-personality')).toHaveValue('Wild.');
    await tap(app, '#pe-save');
    await expect.poll(async () => (await ann(app)).card.personality).toBe('Wild.');
    expect((await ann(app)).card.scenario).toBe('A calm sea.');
  });
  test('saved with nothing changed, it is the same', async ({ app }) => {
    const before = await ann(app);
    await edit(app);
    await tap(app, '#pe-save');
    await saved(app);
    expect(diff(before, await ann(app)).filter((d) => !/^(prompt|description|history|card\.depth_prompt: undefined → null)/.test(d))).toEqual([]);
  });
});

test.describe('a lorebook open in its editor', () => {
  const entry = (id, key, content) => ({ id, name: key, keys: [key], content, enabled: true, order: 100, position: 'before' });
  test.use({ appSettings: { lorebooks: [{ id: 'lb1', name: 'Harbour', entries: [entry('a', 'lamp', 'It is red.'), entry('b', 'boat', 'It leaks.'), entry('c', 'storm', 'In May.')] }], prefs: { tools: true, toolCreate: true } } });
  const book = async (app) => (await settingsNow(app)).lorebooks.find((b) => b.id === 'lb1')?.entries.map((e) => [e.keys[0], e.content]);
  const type = (app, n, text) => app.evaluate(([n, text]) => {
    const f = document.querySelectorAll('#lb-entries .lore-entry')[n].querySelector('textarea');
    f.value = text;
    f.dispatchEvent(new Event('input', { bubbles: true }));
  }, [n, text]);
  test.beforeEach(async ({ app }) => {
    await app.fill('#input', `DOCALLS ${JSON.stringify([['edit_lorebook', { lorebook: 'Harbour', update: [{ entry: 'lamp', content: 'It is green.', constant: true }], add: [{ keys: ['gull'], content: 'It steals.' }] }]])}`);
    await app.click('#send-btn');
    await expect(app.locator('#ask-options .menu-item').first()).toBeVisible();
    await app.evaluate(() => (document.querySelector('#open-lorebooks').click(), document.querySelector('#lb-list .persona-item').click()));
  });
  test('what you typed before and after the assistant changed it is saved, and so is what it wrote', async ({ app }) => {
    await type(app, 1, 'It floats.'); // while it asks
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect(app.locator('#lb-entries .lore-entry')).toHaveCount(4);
    await type(app, 2, 'In June.'); // …and after
    await tap(app, '#lb-save');
    await expect.poll(() => book(app)).toEqual([['lamp', 'It is green.'], ['boat', 'It floats.'], ['storm', 'In June.'], ['gull', 'It steals.']]);
  });
  test('…and is there once when the app was closed before Save', async ({ app }) => {
    await type(app, 1, 'It floats.');
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect(app.locator('#lb-entries .lore-entry')).toHaveCount(4);
    await type(app, 0, 'It is blue.'); // in the one the assistant just wrote
    await app.waitForTimeout(1200);
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => (document.querySelector('#open-lorebooks').click(), document.querySelector('#lb-list .persona-item').click()));
    await expect(app.locator('#toast')).toContainText('is back. It is not saved yet');
    await tap(app, '#lb-save');
    await expect.poll(() => book(app)).toEqual([['lamp', 'It is blue.'], ['boat', 'It floats.'], ['storm', 'In May.'], ['gull', 'It steals.']]);
  });
  test('deleted by the assistant while you write in it: Save puts it back', async ({ app }) => {
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect(app.locator('#lb-entries .lore-entry')).toHaveCount(4);
    await type(app, 1, 'It floats.');
    await app.evaluate(async () => { // (a second question, over the editor)
      document.querySelector('#input').value = `DOCALLS ${JSON.stringify([['edit_lorebook', { lorebook: 'Harbour', delete: true }]])}`;
      document.querySelector('#input').dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(app.locator('body')).not.toHaveClass(/streaming/, { timeout: 15000 });
    await app.evaluate(() => document.querySelector('#send-btn').click());
    await expect(app.locator('#ask-options .menu-item').first()).toContainText('Delete it', { timeout: 15000 });
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect.poll(() => book(app)).toBe(undefined);
    await tap(app, '#lb-save');
    await expect.poll(async () => (await book(app))?.[1]).toEqual(['boat', 'It floats.']);
  });
  test('the same entry: what you wrote stays, field by field; one you deleted stays away', async ({ app }) => {
    await type(app, 0, 'It is blue.');
    await app.evaluate(() => document.querySelectorAll('#lb-entries .lore-entry')[2].querySelector('[aria-label="Delete"]').click());
    await app.evaluate(() => document.querySelector('#ask-options .menu-item').click());
    await expect(app.locator('#lb-entries .lore-entry')).toHaveCount(3);
    await tap(app, '#lb-save');
    await expect.poll(() => book(app)).toEqual([['lamp', 'It is blue.'], ['boat', 'It leaks.'], ['gull', 'It steals.']]);
    expect((await settingsNow(app)).lorebooks[0].entries[0].constant).toBe(true);
  });
});

test.describe('Settings was not opened since the app started', () => {
  test.use({ appSettings: { exaKey: 'ex', ghToken: 'gt', prefs: { theme: 'dark', tools: true, rpMain: 'Mine.' } } });
  test('a file picked with one of its file fields from another page saves nothing of its form', async ({ app }) => {
    const before = await quiet(app);
    const n = await app.evaluate(() => {
      const fields = [...document.querySelectorAll('#settings-sheet input[type="file"]')];
      for (const f of [...fields, document.querySelector('#api-key')]) for (const t of ['input', 'change']) f.dispatchEvent(new Event(t, { bubbles: true }));
      return fields.length;
    });
    expect(n).toBeGreaterThan(3);
    await saved(app);
    expect(since(before, await settingsNow(app))).toEqual([]);
  });
});

test.describe('settings that cannot be read when the app starts', () => {
  test.use({ appSettings: { exaKey: 'ex', apiKey: 'my-key', prefs: { theme: 'light' } } });
  test('the app’s empty ones are not saved over them, and it starts again by itself', async ({ app, page }) => {
    await quiet(app);
    await page.addInitScript(() => {
      if (window !== top || sessionStorage.getItem('t760')) return;
      sessionStorage.setItem('t760', '1');
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (k) {
        if (k === 'settings' && performance.now() < 5000) throw new DOMException('Internal error', 'UnknownError');
        return get.call(this, k);
      };
    });
    await app.reload();
    await expect.poll(() => app.evaluate(() => sessionStorage.getItem('ocm_unread')).catch(() => null), { timeout: 20000 }).toBe('1');
    await app.waitForSelector('body[data-ready="1"]');
    await expect.poll(() => app.evaluate(() => document.documentElement.dataset.theme).catch(() => null), { timeout: 15000 }).toBe('light');
    expect(await settingsNow(app)).toMatchObject({ apiKey: 'my-key', exaKey: 'ex' });
  });
  test('they cannot be read for long: the app says it, keeps what you make, and yours come back', async ({ app, page }) => {
    await quiet(app);
    await page.addInitScript(() => {
      if (window !== top || localStorage.getItem('t760')) return;
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (k) {
        if (k === 'settings') throw new DOMException('Internal error', 'UnknownError');
        return get.call(this, k);
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click()));
    await app.fill('#input', 'half a sentence');
    await expect(app.locator('#toast')).toContainText('cannot be read right now', { timeout: 20000 });
    await app.evaluate(() => (document.querySelector('#open-lorebooks').click(), document.querySelector('#lb-new').click(), (document.querySelector('#lb-name').value = 'Made meanwhile'), document.querySelector('#lb-save').click()));
    await app.waitForTimeout(800);
    await app.evaluate(() => localStorage.setItem('t760', '1'));
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await expect(app.locator('#toast')).toContainText('are back', { timeout: 8000 });
    await expect(app.locator('#input')).toHaveValue('half a sentence');
    await expect.poll(() => settingsNow(app)).toMatchObject({ apiKey: 'my-key', exaKey: 'ex', prefs: { theme: 'light' }, lorebooks: [{ name: 'Made meanwhile' }] });
  });
  test('words typed before it starts again by itself are there', async ({ app, page }) => {
    await quiet(app);
    await page.addInitScript(() => {
      if (window !== top || sessionStorage.getItem('t760')) return;
      sessionStorage.setItem('t760', '1');
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (k) {
        if (k === 'settings' && performance.now() < 6000) throw new DOMException('Internal error', 'UnknownError');
        return get.call(this, k);
      };
    });
    await app.reload();
    await app.waitForSelector('body[data-ready="1"]');
    await app.evaluate(() => {
      document.querySelectorAll('.sheet.open').forEach((x) => x.querySelector('[data-close]')?.click());
      const f = document.querySelector('#input');
      f.value = 'half a sentence';
      f.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect.poll(() => app.evaluate(() => sessionStorage.getItem('ocm_unread')).catch(() => null), { timeout: 20000 }).toBe('1');
    await expect.poll(() => app.evaluate(() => document.documentElement.dataset.theme).catch(() => null), { timeout: 15000 }).toBe('light');
    await expect(app.locator('#input')).toHaveValue('half a sentence');
  });
});
