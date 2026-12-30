import { test, expect, send } from './helpers.js';
import { IMAGE_MODELS, TEXT_MODELS } from '../../src/ondevice.js';

// Decision 759: the notice before the phone gets too full, the list of what can go, and the question before a big download. The free number is made up.
const GB = 1024 ** 3;
const fakes = (free) => {
  const GB = 1024 ** 3;
  const MB = 1024 ** 2;
  navigator.storage.estimate = async () => ({ usage: 1.2 * GB, quota: 9 * GB }); // (so much data is worth deleting: evictrule.js)
  const st = (globalThis.__stg = { free, removed: [], asked: [], measured: 0 });
  const gone = (area) => (x) => !st.removed.some(([a, n]) => a === area && n === x.name);
  const areas = {
    models: [{ name: 'gemma-4-e2b.litertlm', bytes: 2.4 * GB }, { name: 'mystery.gguf', bytes: 0.7 * GB }, { name: 'half.gguf.part', bytes: 0.5 * GB }],
    cache: [{ name: 'anima-cache', bytes: 0.6 * GB, folder: true }],
    claude: [{ name: '-chats-gone123', bytes: 0.9 * GB, folder: true }],
    chatFolders: [{ name: 'oldchat', side: 'work', bytes: 0.2 * GB, folder: true }],
    loras: [{ name: 'mine.safetensors', bytes: 150 * MB }],
    other: [{ name: 'databases', bytes: 1024 }],
  };
  globalThis.__ocmModelStore = {
    free: async () => {
      if (st.free === null) throw new Error('no answer');
      return { freeBytes: st.free < 0 ? -1 : st.free * GB, totalBytes: st.free < 0 ? -1 : 128 * GB };
    },
    device: async () => ({ totalMem: 12 * GB, availMem: 6 * GB, abi: 'arm64-v8a', soc: 'SM8750', freeBytes: st.free * GB, opencl: true }),
    list: async () => ({ models: [], partial: [] }),
    remove: async ({ name }) => (st.removed.push(['models', name]), (st.free += (areas.models.find((x) => x.name.startsWith(name))?.bytes || 0) / GB), {}),
    temp: async () => ({ bytes: 0, items: [] }),
    addListener: async () => ({ remove() {} }),
    download: async (o) => void st.asked.push(o.id),
    usage: async () => (st.measured++, { total: 30 * GB, free: st.free * GB, webview: 0.4 * GB, codeCache: 1, linux: { installed: true, system: 3 * GB, home: 0.2 * GB, claude: 1 * GB, other: 0 }, areas: Object.fromEntries(Object.entries(areas).map(([k, v]) => [k, v.filter(gone(k))])) }),
    removeUsage: async ({ area, names }) => (names.forEach((n) => (st.removed.push([area, n]), (st.free += (areas[area].find((x) => x.name === n)?.bytes || 0) / GB))), { freed: 1, kept: [] }),
  };
};
const note = (app) => app.locator('.room-note');
/** Android is asked again now, not in up to 10 seconds. */
const ask = async (app, free) => {
  await app.evaluate((n) => {
    if (n !== undefined) globalThis.__stg.free = n;
    document.dispatchEvent(new Event('visibilitychange'));
  }, free);
  await app.waitForTimeout(300);
};
const reload = async (app) => (await app.reload(), await app.waitForSelector('body[data-ready="1"]'), await ask(app));
/** The app with a chat in it, and so much free; the first seconds after the start are over. */
async function open(app, free) {
  await send(app, 'A message worth keeping');
  await app.addInitScript(fakes, free);
  await reload(app);
  await app.waitForTimeout(8300);
  await ask(app);
}

test('it comes before it is dangerous, says how much; Not now: quiet, also after a start, until it is clearly worse', async ({ app }) => {
  await open(app, 3.2);
  await expect(note(app)).toHaveCount(0);
  await ask(app, 2.6);
  await expect(note(app)).toBeVisible();
  await expect(note(app).locator('b')).toHaveText('Only 2.6 GB is free on this phone');
  await expect(note(app)).toContainText('With less than 2 GB, Android’s browser part can delete the app’s database: all your chats, characters and settings. Make about 410 MB of room.');
  await expect(note(app)).toHaveAttribute('role', 'status');
  await ask(app, 2.5); // it says the number of now
  await expect(note(app).locator('b')).toHaveText('Only 2.5 GB is free on this phone');
  await note(app).getByText('Not now').click();
  await expect(note(app)).toHaveCount(0);
  await ask(app, 2.3);
  await expect(note(app)).toHaveCount(0);
  await reload(app);
  await app.waitForTimeout(8300);
  await ask(app, 2.2);
  await expect(note(app)).toHaveCount(0);
  await ask(app, 1.9);
  await expect(note(app)).toContainText('Android’s browser part wants 2 GB, and can now delete');
  await ask(app, 4); // there is room again: it goes by itself
  await expect(note(app)).toHaveCount(0);
});

test('not at the start, not when Android does not say how much is free, not in an app without chats', async ({ app }) => {
  await app.addInitScript(fakes, 1.5);
  await reload(app);
  await app.waitForTimeout(8300);
  await ask(app);
  await expect(note(app)).toHaveCount(0); // no chat yet
  await send(app, 'A message worth keeping');
  await reload(app);
  await app.waitForTimeout(1500);
  await ask(app);
  await expect(note(app)).toHaveCount(0); // the app has just started
  await app.waitForTimeout(7000);
  for (const none of [-1, null]) {
    await ask(app, none);
    await expect(note(app)).toHaveCount(0);
  }
  await ask(app, 1.5);
  await expect(note(app)).toBeVisible();
  await ask(app, null); // …nor does it stay with a number nobody knows
  await expect(note(app)).toBeHidden();
});

test('never over a running reply, the keyboard, a sheet or the chat list; afterwards it comes', async ({ app }) => {
  await open(app, 9);
  await app.evaluate(() => {
    globalThis.__est = 0;
    const real = navigator.storage.estimate.bind(navigator.storage);
    navigator.storage.estimate = () => (globalThis.__est++, real());
  });
  await app.fill('#input', 'STEPSTHENSLOW tell me more');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await ask(app, 1.5);
  await ask(app, 1.4);
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await expect(note(app)).toHaveCount(0);
  expect(await app.evaluate(() => globalThis.__est)).toBe(0); // nothing is measured meanwhile
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  // the keyboard
  const size = app.viewportSize();
  await app.focus('#input');
  await app.setViewportSize({ width: size.width, height: 480 });
  await ask(app);
  await expect(note(app)).toHaveCount(0);
  await app.setViewportSize(size);
  await app.locator('#input').blur();
  // the chat list, a sheet
  await app.click('#menu-btn');
  await ask(app);
  await expect(note(app)).toHaveCount(0);
  await app.click('#open-settings');
  await ask(app);
  await expect(note(app)).toHaveCount(0);
  await app.click('#settings-sheet [data-close]');
  await ask(app);
  await expect(note(app)).toBeVisible();
  // it is there, and then a reply begins, or the keyboard opens
  await app.focus('#input');
  await app.setViewportSize({ width: size.width, height: 480 });
  await expect(note(app)).toBeHidden();
  await app.setViewportSize(size);
  await expect(note(app)).toBeVisible();
  await app.fill('#input', 'STEPSTHENSLOW again');
  await app.click('#send-btn');
  await expect(app.locator('body')).toHaveClass(/streaming/);
  await expect(note(app)).toBeHidden();
  await app.click('#send-btn'); // stop
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await ask(app);
  await expect(note(app)).toBeVisible();
});

test('Make room: the biggest first, what can be fetched again apart from what is yours; deleted right there, till it is enough', async ({ app }) => {
  // (a stand-in for the phone's Linux, so that it can be removed)
  await app.addInitScript(() => (globalThis.__ocmShell = { status: async () => ({ supported: true, installed: true }), exec: async () => ({ code: 1, stdout: '', stderr: '' }), kill: async () => {}, addListener: async () => ({ remove() {} }), uninstall: async () => void (globalThis.__stg.removed.push(['linux']), (globalThis.__stg.free += 3.3)) }));
  await open(app, 1.2);
  await note(app).getByText('Make room').click();
  await expect(note(app)).toHaveCount(0);
  const page = app.locator('.set-page[data-page="storage"]');
  await expect(app.locator('#stg-room')).toContainText('1.2 GB is free on this phone. Make about 1.8 GB of room: with less than 2 GB Android’s browser part can delete all your chats.');
  const [again, yours] = [page.locator('.storage-group').nth(0), page.locator('.storage-group').nth(1)];
  await expect(yours).toBeVisible();
  await expect(page.locator('.storage-group')).toHaveCount(2);
  await expect(again.locator('summary')).toHaveText('🔁 Can be downloaded or made again · 3.5 GB');
  const names = (g) => g.locator('.storage-row:visible .storage-name').evaluateAll((l) => l.map((x) => [...x.childNodes].filter((n) => n.nodeName !== 'SMALL').map((n) => n.textContent).join('')));
  expect(await names(again)).toEqual([expect.stringMatching(/^🧠 Gemma 4 E2B/), '🧹 anima-cache', '⬇ half.gguf – a download left part of the way']);
  // what the app does not know, or cannot say where it is from, counts as yours
  expect((await names(yours)).slice(0, 5)).toEqual(['🐧 Linux and all that is in it', '🐧 Claude Code · a deleted chat', '⬇ mystery.gguf', '📂 Files of a deleted chat (oldchat)', expect.stringMatching(/^🎨 mine/)]);
  expect((await names(yours)).some((x) => x.startsWith('💬 '))).toBe(true);
  await expect(yours.locator('summary')).toContainText('5.2 GB'); // Linux with its sessions once
  // nothing is ticked or deleted by itself
  await expect(page.locator('input:checked')).toHaveCount(0);
  await again.locator('.storage-row', { hasText: 'anima-cache' }).locator('input').check();
  await expect(app.locator('#stg-sel')).toHaveText('1 selected · 614.4 MB');
  await again.locator('.storage-row', { hasText: 'Gemma 4 E2B' }).locator('input').check();
  await expect(app.locator('#stg-sel')).toHaveText('2 selected · 3 GB · enough'.replace('3 GB', '3.0 GB'));
  expect(await app.evaluate(() => globalThis.__stg.removed)).toEqual([]);
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(app.locator('#stg-room')).toContainText('GB is free on this phone: that is enough.');
  expect(await app.evaluate(() => globalThis.__stg.removed.map(([a]) => a).sort())).toEqual(['cache', 'models']);
  expect(await names(again)).toEqual(['⬇ half.gguf – a download left part of the way']);
  // a session goes: off its list, and off Linux
  await yours.locator('.storage-row', { hasText: 'Claude Code · a deleted chat' }).locator('input').check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(yours.locator('summary')).toContainText('4.3 GB');
  await expect(yours.locator('.storage-row', { hasText: 'Linux and all' }).locator('.storage-size')).toHaveText('3.3 GB');
  // Linux goes, and only what is in it: by its button, not by a tap on the row
  const asked = [];
  const count = (d) => asked.push(d.message());
  app.on('dialog', count);
  await yours.getByText('Linux and all that is in it').click();
  await app.waitForTimeout(200);
  expect(asked).toEqual([]);
  app.off('dialog', count);
  app.once('dialog', (d) => d.accept());
  await yours.getByText('Remove…').click();
  await expect(yours.locator('summary')).toContainText('1.0 GB');
  await expect(yours).not.toContainText('Linux and all');
  await expect(yours.locator('.storage-row', { hasText: 'mystery.gguf' })).toBeVisible();
  // the usual page
  await app.click('#stg-view');
  await expect(page.locator('summary', { hasText: 'Chats (1)' })).toBeVisible();
  await expect(app.locator('#stg-room')).toBeHidden();
  // it is no longer said
  await app.click('#settings-sheet [data-close]');
  await ask(app);
  await expect(note(app)).toHaveCount(0);
});

test('Settings › Storage on its own: as ever with room, with too little a line that leads to the list; many chats: the smaller ones on request', async ({ app }) => {
  await app.evaluate(() => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const t = r.result.transaction('conversations', 'readwrite');
      for (let i = 0; i < 45; i++) t.objectStore('conversations').put({ id: `c${i}`, title: `Chat ${i}`, createdAt: 1, updatedAt: 2 + i, personaId: 'general', messages: [{ role: 'user', content: 'x'.repeat(1000 * (i + 1)) }] });
      t.oncomplete = () => (r.result.close(), res());
    };
  }));
  await app.addInitScript(fakes, 12);
  await reload(app);
  const page = app.locator('.set-page[data-page="storage"]');
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('.set-item[data-page="storage"]');
  await expect(page.locator('summary', { hasText: 'Chats (45)' })).toBeVisible();
  await expect(app.locator('#stg-room')).toBeHidden();
  await app.evaluate(() => (globalThis.__stg.free = 1));
  await app.click('#stg-refresh');
  await expect(app.locator('#stg-room')).toContainText('1 GB is free on this phone. Make about 2 GB of room');
  await expect(page.locator('summary', { hasText: 'Chats (45)' })).toBeVisible();
  await app.click('#stg-view');
  await expect(page.locator('.storage-group')).toHaveCount(2);
  const yours = page.locator('.storage-group').nth(1);
  await expect(yours.locator('.storage-row:visible')).toHaveCount(20);
  await expect(yours.locator('.storage-row:visible', { hasText: 'Chat 44' })).toHaveCount(1); // the biggest chat
  await yours.getByText(/^Show \d+ smaller ones$/).click();
  await expect(yours.locator('.storage-row:visible', { hasText: '💬' })).toHaveCount(45);
  // “Measure again” stays in the list; opened anew it is the usual page
  await app.click('#stg-refresh');
  await expect(page.locator('.storage-group')).toHaveCount(2);
  await app.click('#set-back');
  await app.click('.set-item[data-page="storage"]');
  await expect(page.locator('summary', { hasText: 'Chats (45)' })).toBeVisible();
});

test('before a big download: where it would end, and you decide; with room or an unknown phone no question', async ({ app }) => {
  await app.addInitScript(fakes, 5);
  await reload(app);
  const said = [];
  let yes = false;
  app.on('dialog', (d) => (said.push(d.message()), (yes ? d.accept() : d.dismiss()).catch(() => {})));
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
  const get = app.locator('#od-text-list .od-row[data-id="gemma-4-e2b"] .od-acts .ghost-btn').first();
  await get.click();
  await expect.poll(() => said.length).toBe(1);
  expect(said[0]).toMatch(/^Gemma 4 E2B: 2\.\d GB to download\. After it about 2\.\d GB would be free on this phone\. With less than 2 GB, Android’s browser part can delete the app’s database: all your chats, characters and settings\. Settings › Storage shows what can go first\.\n\nDownload it anyway\?$/);
  expect(await app.evaluate(() => globalThis.__stg.asked)).toEqual([]);
  yes = true;
  await get.click();
  await expect.poll(() => app.evaluate(() => globalThis.__stg.asked)).toEqual(['gemma-4-e2b']);
  // a second one: what the first still has to bring counts
  yes = false;
  await app.evaluate(() => (globalThis.__stg.free = 7.5));
  await app.locator('#od-text-list .od-row[data-id="gemma-4-e4b"] .od-acts .ghost-btn').first().click();
  await expect.poll(() => said.length).toBe(3);
  expect(said[2]).toMatch(/About|about \d+(\.\d)? [GM]B would be free/);
});
for (const free of [20, -1])
  test(`a big download with ${free < 0 ? 'a phone that does not say' : 'enough room'}: no question`, async ({ app }) => {
    await app.addInitScript(fakes, free);
    await reload(app);
    await app.click('#model-btn');
    await app.click('#model-filters .filter-chip.local');
    await app.click('#model-local-manage');
    await app.locator('#od-text-list .od-row[data-id="gemma-4-e2b"] .od-acts .ghost-btn').first().click();
    await expect.poll(() => app.evaluate(() => globalThis.__stg.asked)).toEqual(['gemma-4-e2b']);
  });

// ---- what the review of 759 found
/** The app's settings as the phone would have them, put into the database before it starts. */
const settle = (app, patch) =>
  app.evaluate((p) => new Promise((res) => {
    const r = indexedDB.open('chronicle');
    r.onsuccess = () => {
      const kv = r.result.transaction('kv', 'readwrite').objectStore('kv');
      kv.get('settings').onsuccess = (e) => {
        kv.put({ ...(e.target.result || {}), ...p }, 'settings');
        kv.transaction.oncomplete = () => (r.result.close(), res());
      };
    };
  }), patch);
/** More things on the phone than fakes() has: { models, loras }, [name, GB]. */
const more = ({ models = [], loras = [] }) => {
  const GB = 1024 ** 3;
  const S = globalThis.__ocmModelStore;
  const real = S.usage;
  const rows = (l) => l.filter(([n]) => !globalThis.__stg.removed.some((r) => r[1] === n)).map(([name, gb, folder]) => ({ name, bytes: Math.round(gb * GB), folder: !!folder }));
  S.usage = async () => {
    const u = await real();
    return { ...u, areas: { ...u.areas, models: rows(models), loras: rows(loras) } };
  };
  S.list = async () => ({ models: rows(models), partial: [] });
};
const twoLists = (app) => {
  const g = app.locator('.set-page[data-page="storage"] .storage-group');
  return [g.nth(0), g.nth(1)];
};

test('review: what you made or added yourself never stands under “can be downloaded again”; what goes with a model is said', async ({ app }) => {
  const GB = 1024 ** 3;
  const size = (gb) => Math.round(gb * GB);
  const civitai = { model: 'A style', version: 'v1', words: [], tags: [] };
  await send(app, 'A message worth keeping');
  const hf = { id: 'hf-aaaaaaaaaaaa', engine: 'llama', custom: true, file: 'hf-aaaaaaaaaaaa.gguf', name: 'Tiny-Q4', repo: 'someone/Tiny-GGUF', commit: 'e'.repeat(40), path: 'Tiny-Q4.gguf', size: size(0.9), sha256: 'a'.repeat(64), minRam: 1, ctx: 4096, desc: '', params: 'Q4' };
  await settle(app, {
    model: 'local:gemma-4-e2b',
    ondevice: {
      installed: { 'gemma-4-e2b': { at: 1 }, 'hf-aaaaaaaaaaaa': { at: 1 }, 'own-abc': { at: 1 }, 'dreamshaper-8': { at: 1 }, 'dreamshaper-8-npu': { at: 1 } },
      own: [{ id: 'own-abc', name: 'My own mix', family: 'sdxl', native: 'sdxl', from: 'convert', bytes: size(3) }],
      custom: [hf],
      loraWords: { 'worded.safetensors': ['my word'] },
      loraInfo: {
        'known.safetensors': { sha256: 'b'.repeat(64), bytes: size(0.15), civitai },
        'worded.safetensors': { sha256: 'c'.repeat(64), bytes: size(0.14), civitai },
        'other.safetensors': { sha256: 'd'.repeat(64), bytes: 12345, civitai }, // looked up when another file had this name
      },
    },
  });
  await app.addInitScript(fakes, 1.2);
  await app.addInitScript(more, {
    models: [['own-abc', 3, true], ['gemma-4-e2b.litertlm', TEXT_MODELS.find((m) => m.id === 'gemma-4-e2b').size / GB], ['hf-aaaaaaaaaaaa.gguf', 0.9], ['anima-encoder', 0.02, true]],
    loras: [['known.safetensors', 0.15], ['worded.safetensors', 0.14], ['other.safetensors', 0.13], ['notes.zip', 0.12], ['half.safetensors.part', 0.11]],
  });
  await reload(app);
  await app.waitForTimeout(8300);
  await ask(app);
  await note(app).getByText('Make room').click();
  const [again, yours] = twoLists(app);
  await expect(yours).toBeVisible();
  for (const x of ['My own mix', 'picture encoder', 'worded', 'other', 'notes.zip']) {
    await expect(yours.locator('.storage-row', { hasText: x }), x).toHaveCount(1);
    await expect(again.locator('.storage-row', { hasText: x }), x).toHaveCount(0);
  }
  for (const x of ['Gemma 4 E2B', 'Tiny-Q4', 'known', 'half.safetensors.part']) await expect(again.locator('.storage-row', { hasText: x }), x).toHaveCount(1);
  await expect(again.locator('.storage-row', { hasText: 'Tiny-Q4' })).toContainText('someone/Tiny-GGUF');
  await expect(again.locator('.storage-row', { hasText: 'known' })).toContainText('Civitai');
  await expect(yours.locator('.storage-row', { hasText: 'worded' })).toContainText('your own trigger words go with it');
  // the model the chats use: said in its row and in the question
  await expect(again.locator('.storage-row', { hasText: 'Gemma 4 E2B' })).toContainText('your chats use it now');
  await again.locator('.storage-row', { hasText: 'Gemma 4 E2B' }).locator('input').check();
  const said = [];
  app.once('dialog', (d) => (said.push(d.message()), d.dismiss()));
  await app.click('#stg-delete');
  expect(said[0]).toContain('Your chats use it now');
  // moved to the same phone, nothing is won
  await expect(yours).toContainText('SD card');
});

test('review: a model and its NPU build go together: said, and both rows go', async ({ app }) => {
  await send(app, 'A message worth keeping');
  const { id } = IMAGE_MODELS[0];
  await settle(app, { ondevice: { installed: { [id]: { at: 1 }, [`${id}-npu`]: { at: 1 } } } });
  await app.addInitScript(fakes, 1.2);
  await app.addInitScript(more, { models: [[id, 1.2, true], [`${id}-npu`, 0.8, true]] });
  await reload(app);
  await app.waitForTimeout(8300);
  await ask(app);
  await note(app).getByText('Make room').click();
  const [again, yours] = twoLists(app);
  await expect(yours).toBeVisible();
  const boxes = app.locator('.set-page[data-page="storage"] .storage-row:has-text("1.2 GB") input');
  await boxes.first().check();
  const said = [];
  app.once('dialog', (d) => (said.push(d.message()), d.accept()));
  await app.click('#stg-delete');
  await expect.poll(() => app.evaluate(() => globalThis.__stg.removed.map((r) => r[1]).sort())).toEqual([id, `${id}-npu`].sort());
  expect(said[0]).toContain('Its NPU build goes too');
  await expect(app.locator('.set-page[data-page="storage"] .storage-row', { hasText: '819.2 MB' })).toHaveCount(0);
  await expect(again).toContainText('anima-cache');
});

test('review: room that comes back late: the line says so and follows, so that nothing more is deleted for nothing', async ({ app }) => {
  await open(app, 2.5);
  await note(app).getByText('Make room').click();
  const [, yours] = twoLists(app);
  await expect(yours).toBeVisible();
  await expect(app.locator('#stg-room')).not.toContainText('come back');
  await yours.locator('.storage-row', { hasText: '💬' }).locator('input').check();
  app.once('dialog', (d) => d.accept());
  await app.click('#stg-delete');
  await expect(yours.locator('.storage-row', { hasText: '💬' })).toHaveCount(0);
  await expect(app.locator('#stg-room')).toContainText('Room from deleted chats and pictures can come back a little later.');
  await app.evaluate(() => (globalThis.__stg.free = 3.4)); // now Android has it
  await expect(app.locator('#stg-room')).toContainText('that is enough', { timeout: 15000 });
});

test('review: Android does not answer once: the notice comes back, it is not gone for a day', async ({ app }) => {
  await open(app, 2.6);
  await expect(note(app)).toBeVisible();
  await ask(app, null);
  await expect(note(app)).toBeHidden();
  await ask(app, 2.6);
  await expect(note(app)).toBeVisible();
  // …and while the microphone listens it waits
  await app.evaluate(() => document.querySelector('.mic-btn').classList.add('listening'));
  await ask(app);
  await expect(note(app)).toBeHidden();
});

test('review: with big letters on a phone held sideways both buttons can be reached', async ({ app }) => {
  await app.setViewportSize({ width: 740, height: 340 });
  await open(app, 2.6);
  await app.evaluate(() => (document.documentElement.style.fontSize = '32px'));
  for (const text of ['Not now', 'Make room']) {
    const b = await note(app).getByText(text).boundingBox();
    expect(b.y + b.height, text).toBeLessThanOrEqual(340);
  }
  await app.setViewportSize({ width: 360, height: 640 });
  const b = await note(app).getByText('Make room').boundingBox();
  expect(b.y + b.height).toBeLessThanOrEqual(640);
  expect(b.x + b.width).toBeLessThanOrEqual(360);
});

test('review: a double tap on Download asks once and downloads once', async ({ app }) => {
  await app.addInitScript(fakes, 5);
  await app.addInitScript(() => {
    const S = globalThis.__ocmModelStore;
    const real = S.free;
    S.free = async () => (await new Promise((r) => setTimeout(r, 200)), real());
  });
  await reload(app);
  const said = [];
  app.on('dialog', (d) => (said.push(d.message()), d.accept().catch(() => {})));
  await app.click('#model-btn');
  await app.click('#model-filters .filter-chip.local');
  await app.click('#model-local-manage');
  await app.locator('#od-text-list .od-row[data-id="gemma-4-e2b"] .od-acts .ghost-btn').first().evaluate((b) => (b.click(), b.click()));
  await expect.poll(() => app.evaluate(() => globalThis.__stg.asked)).toEqual(['gemma-4-e2b']);
  await app.waitForTimeout(600);
  expect(said).toHaveLength(1);
  expect(await app.evaluate(() => globalThis.__stg.asked)).toEqual(['gemma-4-e2b']);
});
