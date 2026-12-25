// Decision 650 (the audit, area 11): pictures, voice and speech on the phone.
import { test, expect, send } from './helpers.js';

const fakes = () => {
  const GB = 1024 ** 3;
  const subs = { store: {}, llm: {}, dream: {} };
  // a listener goes when removed, as Capacitor's does (decision 326 review: several would each say why the engine starts)
  const on = (bag) => async (name, fn) => {
    (bag[name] ||= []).push(fn);
    return { remove: async () => (bag[name] = bag[name].filter((f) => f !== fn)) };
  };
  const emit = (bag, name, e) => (bag[name] || []).forEach((fn) => fn(e));
  globalThis.__calls = { downloads: [], chats: [], gens: [] };
  // what a test puts on the phone before the app looks; kept over a reload when the test asks (__keepFiles)
  // (the top page only: a sandboxed frame has no sessionStorage)
  const keep = globalThis.__keepFiles && window === window.top;
  const kept = keep && JSON.parse(sessionStorage.getItem('__fakeFiles') || 'null');
  const files = kept || [...(globalThis.__files0 || [])];
  if (keep) addEventListener('pagehide', () => sessionStorage.setItem('__fakeFiles', JSON.stringify(files)));
  // decision 489: a LoRA added is looked up on Civitai – never the real one from a test (a test's own stand-in stays)
  globalThis.__ocmCivitaiGet ||= async () => ({ status: 404, body: '{"error":"Model not found"}' });
  globalThis.__ocmModelStore = {
    // a Snapdragon 8 Elite: the chip the app carries Qualcomm's NPU runtime for (decision 312)
    device: async () => ({ totalMem: (globalThis.__ramGb || 7.6) * GB, availMem: 3 * GB, abi: 'arm64-v8a', soc: globalThis.__soc || 'SM8750', freeBytes: 80 * GB, opencl: true }),
    addListener: on(subs.store),
    download: async (o) => {
      globalThis.__calls.downloads.push(o);
      setTimeout(() => emit(subs.store, 'progress', { id: o.id, done: o.size / 2, total: o.size }), 50);
      setTimeout(() => {
        // the phone keeps it: opening the sheet again finds it (a file into a folder: the folder, with all its bytes)
        const dir = o.folder && files.find((f) => f.name === o.folder);
        if (dir) dir.bytes += o.size;
        else files.push(o.folder ? { name: o.folder, bytes: o.size, folder: true } : { name: o.name, bytes: o.size, folder: !!o.unzip });
        emit(subs.store, 'finished', { id: o.id, ok: true, path: '/models/' + o.name });
      }, o.id.startsWith('qnn:') ? 20 : 300);
    },
    cancel: async () => {},
    remove: async (o) => files.splice(0, files.length, ...files.filter((f) => f.name !== o.name)),
    list: async () => ({ models: files.slice() }),
    // decision 321: temporary files left behind, and cleaning them
    temp: async (o) => {
      const items = globalThis.__temp || [];
      const bytes = items.reduce((n, it) => n + it.bytes, 0);
      if (!o?.clean) return { bytes, items };
      (globalThis.__calls.cleans ||= []).push(o);
      globalThis.__temp = [];
      return { bytes: 0, items: [], freed: bytes };
    },
  };
  globalThis.__ocmLocalLlm = {
    addListener: on(subs.llm),
    chat: async (o) => {
      globalThis.__calls.chats.push(o);
      // a phone that cannot hold a longer chat than this (decision 307): the file does not load
      if (globalThis.__maxTokensOk && o.maxTokens > globalThis.__maxTokensOk) return void setTimeout(() => emit(subs.llm, 'error', { id: o.id, message: 'Failed to create engine: out of memory', load: true }), 30);
      // a tool turn (decision 299): asked to list files, it calls list_files; given the result, it answers
      const words = /^<tool_response/.test(o.prompt || '') ? ['The folder ', 'is empty.'] : /LISTME/.test(o.prompt || '') ? ['Looking. ', '<tool_call>{"name": "list_files", ', '"arguments": {}}</tool_call>'] : ['Hello ', 'from ', 'the ', 'phone.'];
      setTimeout(() => {
        for (const w of words) emit(subs.llm, 'token', { id: o.id, text: w });
        emit(subs.llm, 'done', { id: o.id, text: words.join(''), backend: 'gpu' });
      }, 50);
    },
    cancel: async () => {},
    unload: async () => {},
  };
  globalThis.__dreamEmit = (name, e) => emit(subs.dream, name, e);
  globalThis.__ocmLocalDream = {
    addListener: on(subs.dream),
    // what is loaded (decision 326): the engine's key names the model, as local-dream's does
    status: async () => ({ running: !!globalThis.__dreamModel, model: globalThis.__dreamModel || '' }),
    stop: async () => {
      globalThis.__dreamModel = '';
      (globalThis.__calls.dreamStops ||= []).push(Date.now());
    },
    generate: async (o) => {
      globalThis.__calls.gens.push(o);
      // a start only when what runs does not fit (as LocalDreamPlugin decides): the model, and a size if asked to differ
      const key = `${o.kind === 'sd15' ? 'cpu' : o.kind}:${o.name || o.npuName}${globalThis.__keyBySize ? `:${o.width}` : ''}`;
      if (key !== globalThis.__dreamModel) emit(subs.dream, 'engineStart', { key });
      if (globalThis.__holdStart) await new Promise((res) => (globalThis.__releaseStart = res));
      globalThis.__dreamModel = key;
      if (globalThis.__slowGen) {
        // decision 314: a step with the picture so far, then held until the test lets it finish
        emit(subs.dream, 'progress', { id: o.id, step: 0, total: 3 });
        emit(subs.dream, 'progress', { id: o.id, step: 1, total: 3, entering: true, preview: '/9j/PREVIEW' });
        await new Promise((res) => (globalThis.__finishGen = res));
      }
      for (let s = 1; s <= 3; s++) emit(subs.dream, 'progress', { id: o.id, step: s, total: 3 });
      // a 1×1 PNG, or a picture the size asked (decision 310: one to start from and paint on)
      let png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      if (globalThis.__bigPng) {
        const c = document.createElement('canvas');
        c.width = o.width;
        c.height = o.height;
        const g = c.getContext('2d');
        g.fillStyle = '#3a6';
        g.fillRect(0, 0, c.width, c.height);
        png = c.toDataURL('image/png').split(',')[1];
      }
      // UltraFix (decision 317) answers with a JPEG, as the engine is asked to
      if (o.ultrafix) return { jpg: '/9j/FIXED', width: o.width, height: o.height, seed: o.seed ?? 42, ms: 1000, backend: 'npu' };
      // Anima Turbo's engine says where the time went (decision 346)
      const parts = o.kind === 'animaturbo' ? { parts: { msText: 613, msLoad: globalThis.__dreamLoaded ? 0 : 4112, msDraw: 14883, msDecode: 54 }, ...(o.loras ? { lora: '280 layers' } : {}) } : {};
      if (o.kind === 'animaturbo') globalThis.__dreamLoaded = true;
      return { png, width: o.width, height: o.height, seed: o.seed ?? 42, ms: 1000, backend: o.npuName || ['sdxl', 'zimage', 'klein', 'qwen21', 'krea2turbo', 'animaturbo'].includes(o.kind) ? 'npu' : 'cpu', ...parts };
    },
    upscale: async (o) => {
      (globalThis.__calls.ups ||= []).push(o);
      return { jpg: o.png, width: 2048, height: 2048, ms: 900 };
    },
    cancel: async (o) => {
      if (o?.convert) globalThis.__stopConvert?.();
    },
    cancelImport: async (o) => (globalThis.__calls.cancelImports ||= []).push(o),
    // decision 318: your own models – the picker hands over what the test queued (__picks), copied or unpacked into a folder
    importFile: async (o) => {
      (globalThis.__calls.imports ||= []).push(o);
      const p = (globalThis.__picks || []).shift();
      if (!p) return {};
      emit(subs.dream, 'importProgress', { folder: o.folder, done: p.bytes / 2, total: p.bytes });
      const dir = files.find((f) => f.name === o.folder);
      if (dir) dir.bytes += p.bytes;
      else files.push({ name: o.folder, bytes: p.bytes, folder: true });
      return { name: p.name, bytes: p.bytes, files: p.files || [o.as], ...(p.sizes ? { sizes: p.sizes } : {}), ...(p.loraSizes ? { loraSizes: p.loraSizes } : {}), ...(p.encSizes ? { encSizes: p.encSizes } : {}) };
    },
    // decision 369: LoRA files for Anima Turbo, kept on the phone; the picker hands over what the test queued (__loraPicks)
    listLoras: async () => ({ loras: (globalThis.__loras ||= []).slice() }),
    importLora: async () => {
      const p = (globalThis.__loraPicks || []).shift();
      if (!p) return {};
      emit(subs.dream, 'importProgress', { folder: 'anima-loras', done: p.bytes / 2, total: p.bytes });
      if (p.why) throw new Error(`Could not add it: ${p.why}`);
      const e = { file: p.file, bytes: p.bytes, layers: p.layers || 280, rank: p.rank || 8, format: 'kohya', ...(p.triggers ? { triggers: p.triggers } : {}), ...(p.tags ? { tags: p.tags } : {}) };
      (globalThis.__loras ||= []).push(e);
      return { ...e, name: p.file };
    },
    deleteLora: async (o) => (globalThis.__loras = (globalThis.__loras || []).filter((e) => e.file !== o.file)),
    // decision 482: a file's SHA-256, for its Civitai lookup (the test's __loraSha, by file)
    hashLora: async (o) => {
      (globalThis.__calls.hashes ||= []).push(o.file);
      const e = (globalThis.__loras || []).find((x) => x.file === o.file);
      return { sha256: (globalThis.__loraSha || {})[o.file] || 'f'.repeat(64), bytes: e?.bytes, mtime: e?.mtime };
    },
    dropImportFile: async (o) => (globalThis.__calls.drops ||= []).push(o),
    convert: async (o) => {
      (globalThis.__calls.converts ||= []).push(o);
      emit(subs.dream, 'convertProgress', { folder: o.folder, line: 'unet 40%' });
      // held until Cancel (decision 318 review), or failing once as a checkpoint that is not SD 1.5 would
      if (globalThis.__holdConvert) await new Promise((res, rej) => (globalThis.__stopConvert = () => rej(new Error('cancelled'))));
      if (globalThis.__failConvert) {
        globalThis.__failConvert = false;
        throw new Error('the conversion did not finish (exit 1) – it takes an SD 1.5 checkpoint');
      }
      const dir = files.find((f) => f.name === o.folder);
      if (dir) dir.bytes = 1.2 * GB;
      return { files: ['finished', 'unet.mnn', 'clip_v2.mnn', 'vae_decoder.mnn', 'vae_encoder.mnn', 'tokenizer.json', 'pos_emb.bin', 'token_emb.bin'], bytes: 1.2 * GB };
    },
    embeddings: async () => ({ embeddings: (globalThis.__embs ||= []).slice() }),
    addEmbedding: async () => {
      const e = { name: 'easynegative.safetensors', bytes: 24 * 1024 };
      (globalThis.__embs ||= []).push(e);
      return e;
    },
    removeEmbedding: async (o) => (globalThis.__embs = (globalThis.__embs || []).filter((e) => e.name !== o.name)),
    // decision 321: the engine's caches per model folder, and its logs
    caches: async () => ({ caches: (globalThis.__caches ||= []).slice() }),
    clearCache: async (o) => {
      (globalThis.__calls.clears ||= []).push(o);
      const gone = (globalThis.__caches ||= []).filter((c) => !o.name || c.name === o.name);
      globalThis.__caches = globalThis.__caches.filter((c) => !gone.includes(c));
      return { freed: gone.reduce((n, c) => n + c.bytes, 0) };
    },
    logs: async () => ({ engine: '── 10:00 starting anything-v5 ──\n[engine] model loaded in 2.1 s', app: '12-04 10:00:01.000 I/Capacitor( 123): LocalDream generate' }),
  };
  // decision 322: the Wi-Fi this phone is on, and another phone's engine (lending and using)
  subs.lan = {};
  globalThis.__net = globalThis.__net || { connected: true, transport: 'wifi', ipv4: ['192.168.1.30/24'], gateway: '192.168.1.1', dns: ['192.168.1.1'], ssid: 'Home' };
  globalThis.__ocmLanNet = async () => globalThis.__net;
  globalThis.__lanEmit = (name, e) => emit(subs.lan, name, e);
  globalThis.__ocmLanEngine = {
    addListener: on(subs.lan),
    offer: async (o) => void (globalThis.__calls.offered = o.models),
    serve: async (o) => ((globalThis.__calls.serves ||= []).push(o), { address: o.address, port: 47830, code: 'ABCDEFGHJK' }),
    unserve: async () => void (globalThis.__calls.unserved = (globalThis.__calls.unserved || 0) + 1),
    progress: async (o) => (globalThis.__calls.lanProgress ||= []).push(o),
    reply: async (o) => (globalThis.__calls.replies ||= []).push(o),
    info: async (o) => {
      globalThis.__calls.info = o;
      if (o.code !== 'ABCDEFGHJK') throw new Error('the pairing code is not right');
      return { app: 'Chronicle', v: 1, models: [{ id: 'sd-anythingv5', name: 'Anything V5' }, { id: 'not-in-our-list', name: 'Other' }] };
    },
    generate: async (o) => {
      (globalThis.__calls.remote ||= []).push(o);
      emit(subs.lan, 'remoteProgress', { id: o.id, step: 1, total: 2 });
      return { done: true, png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', width: 512, height: 512, seed: 99, ms: 7000, model: 'Anything V5', where: 'on the NPU' };
    },
    cancel: async (o) => (globalThis.__calls.lanCancels ||= []).push(o),
  };
};

const ready = async (app, ...scripts) => {
  for (const s of scripts) await app.addInitScript(s);
  await app.reload();
  await app.waitForSelector('body[data-ready="1"]');
};
const tap = (app, sel) => app.evaluate((s) => document.querySelector(s).click(), sel);
const closeSheets = (app) => app.evaluate(() => [...document.querySelectorAll('.sheet.open')].reverse().forEach((x) => x.querySelector('[data-close]')?.click()));
const imageModel = async (app) => {
  await tap(app, '#open-models-2');
  await app.click('#models-sheet .od-tab[data-tab="image"]');
  await app.locator('.od-row[data-id="sd-anythingv5"] .od-acts .ghost-btn').click();
  // downloaded: "on this phone" alone is also in the hint about its NPU build, which is there while it still comes in
  await expect(app.locator('.od-row[data-id="sd-anythingv5"]')).not.toContainText(/Pause|%/);
  await expect(app.locator('.od-row[data-id="sd-anythingv5"]')).toContainText('on this phone');
};
const studio = async (app) => {
  await tap(app, '#od-studio-open');
  await expect(app.locator('#od-imagine')).toBeVisible();
};

test('"Add to this chat" while a reply is written leaves the reply last and still growing', async ({ app }) => {
  await ready(app, fakes);
  await imageModel(app);
  await studio(app);
  await app.fill('#od-prompt', 'a red fox');
  await app.click('#od-generate');
  await expect(app.locator('#od-gen-status')).toContainText('seed 42');
  await closeSheets(app);
  await app.fill('#input', 'SLOWCODE');
  await app.click('#send-btn');
  await expect(app.locator('.msg.assistant').last()).toContainText('value3', { timeout: 10000 });
  await tap(app, '#open-studio');
  await app.locator('#od-gen-out .ghost-btn', { hasText: 'Add to this chat' }).click();
  await app.waitForFunction(() => !document.body.classList.contains('streaming'), null, { timeout: 30000 });
  await app.waitForTimeout(500);
  // the whole reply is on screen
  await expect(app.locator('#messages')).toContainText('CODEDONE and a few more words. The end.', { timeout: 5000 });
});

// ---- speech stand-in: live recogniser that waits to be told, counted ----
const speech = () => {
  const ls = {};
  const emit = (n, e) => (ls[n] || []).forEach((f) => f(e));
  globalThis.__starts = 0;
  globalThis.__spoken = [];
  globalThis.__say = (text) => emit('liveResult', { text });
  globalThis.__ocmSpeech = {
    addListener: (n, f) => ((ls[n] ||= []).push(f), Promise.resolve({ remove: () => (ls[n] = ls[n].filter((x) => x !== f)) })),
    speak: async ({ text, id }) => {
      globalThis.__spoken.push(text);
      setTimeout(() => emit('speechDone', { id, how: 'done' }), globalThis.__speakMs || 200);
    },
    stop: async () => {},
    micPermission: async () => ({ granted: true }),
    startLive: async () => void globalThis.__starts++,
    stopLive: async () => {},
    listen: async () => ({ text: '' }),
    voices: async ({ engine } = {}) => {
      if (engine === 'slow.engine') await new Promise((r) => setTimeout(r, 1500));
      const name = engine === 'slow.engine' ? 'SlowVoice' : 'PhoneVoice';
      return { voices: [{ name, lang: 'en-US' }, { name: `${name}-fr`, lang: 'fr-FR' }, { name: `${name}-es`, lang: 'es-ES' }], engines: [{ name: 'slow.engine', label: 'Slow engine' }], defaultEngine: '' };
    },
  };
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => !!globalThis.__hidden });
  let onLock = null;
  globalThis.__ocmLock = { state: async () => ({ possible: true, on: true, after: 0, locked: false }), set: async (o) => o, ask: async () => ({ ok: true }), chat: async () => {}, addListener: async (n, f) => ((onLock = f), { remove() {} }) };
  globalThis.__lockApp = (locked) => onLock?.({ locked });
};

test('voice mode in the background closes the microphone and does not open it again', async ({ app }) => {
  await ready(app, speech);
  await app.fill('#input', '/voice');
  await app.click('#send-btn');
  await expect.poll(() => app.evaluate(() => globalThis.__starts)).toBe(1);
  await app.evaluate(() => {
    globalThis.__hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await app.waitForTimeout(1500);
  expect(await app.evaluate(() => globalThis.__starts)).toBe(1);
});

test('the talk translator does not open the microphone behind the app lock', async ({ app }) => {
  await ready(app, speech, () => (globalThis.__speakMs = 1500));
  await app.evaluate(() => {
    for (const [s, on] of [['#interp-auto', true], ['#interp-online', true]]) {
      const b = document.querySelector(s);
      b.checked = on;
      b.dispatchEvent(new Event('change'));
    }
  });
  await tap(app, '#vs-interp');
  await app.evaluate(() => {
    for (const s of ['#interp-auto', '#interp-online']) {
      const b = document.querySelector(s);
      b.checked = true;
      b.dispatchEvent(new Event('change'));
    }
  });
  await app.locator('#interp-mine .interp-mic').click();
  await expect.poll(() => app.evaluate(() => globalThis.__starts)).toBe(1);
  await app.evaluate(() => globalThis.__say('where is the station'));
  await expect.poll(() => app.evaluate(() => globalThis.__spoken.length), { timeout: 10000 }).toBe(1);
  await app.evaluate(() => globalThis.__lockApp(true));
  await app.waitForTimeout(2500);
  expect(await app.evaluate(() => globalThis.__starts)).toBe(1);
});

test('Settings › Voice lists only the voices of the engine now picked', async ({ app }) => {
  await ready(app, speech);
  await app.click('#menu-btn');
  await app.click('#open-settings');
  await app.click('#settings-sheet [data-page="voice"].set-item');
  await expect(app.locator('#vs-voice option')).toHaveCount(4);
  await app.evaluate(() => {
    const s = document.querySelector('#vs-engine');
    for (const v of ['slow.engine', '']) {
      s.value = v;
      s.dispatchEvent(new Event('change'));
    }
  });
  await app.waitForTimeout(2500);
  expect(await app.locator('#vs-voice option').allTextContents()).toEqual(['The engine’s default voice', 'PhoneVoice · en-US', 'PhoneVoice-es · es-ES', 'PhoneVoice-fr · fr-FR']);
});

test.describe('pictures from a chat model', () => {
  test.use({ appSettings: { prefs: { tools: true } } });
  test('Generate in the Studio while a chat model draws says why nothing starts', async ({ app }) => {
    await ready(app, fakes);
    await imageModel(app);
    await closeSheets(app);
    await app.evaluate(() => (globalThis.__slowGen = true));
    await app.fill('#input', 'DOCALLS [["make_image",{"prompt":"a lighthouse"}]]');
    await app.click('#send-btn');
    await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length), { timeout: 15000 }).toBe(1);
    await tap(app, '#open-studio');
    await expect(app.locator('#od-imagine')).toBeVisible();
    await app.fill('#od-prompt', 'a red fox');
    await app.click('#od-generate');
    await expect(app.locator('#od-gen-status, #toast').filter({ hasText: /already|wait/i }).first()).toBeVisible({ timeout: 3000 });
  });
});

test('deleting a saved prompt during a search does not leave a filter with no search box', async ({ app }) => {
  const list = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}abcdef`, name: i === 0 ? 'zebra' : `fox ${i}`, at: 1000 + i, params: { prompt: i === 0 ? 'a zebra' : 'a fox' } }));
  await app.evaluate((list) => {
    const s = JSON.parse(localStorage.getItem('ocm.settings') || 'null');
    globalThis.__seed = [s, list];
  }, list);
  await ready(app, fakes);
  await imageModel(app);
  await studio(app);
  for (let i = 0; i < 8; i++) {
    await app.fill('#od-prompt', i === 0 ? 'a zebra' : `a fox ${i}`);
    await app.click('#od-tpl-open');
    await app.click('#od-tpl-save');
    await app.click('#text-ok');
    await expect(app.locator('#od-tpl-count')).toHaveText(`${i + 1} saved`);
    await app.click('#od-tpl-sheet [data-close]');
  }
  await app.click('#od-tpl-open');
  await app.fill('#od-tpl-q', 'zebra');
  await expect(app.locator('.tpl-row')).toHaveCount(1);
  await app.locator('.tpl-del').click();
  await app.locator('#choose-sheet button', { hasText: 'Delete' }).first().click();
  await expect(app.locator('#od-tpl-count')).toHaveText('7 saved');
  // the box is hidden under 8 prompts: then nothing may still be filtered
  if (await app.locator('#od-tpl-q').isHidden()) await expect(app.locator('.tpl-row')).toHaveCount(7);
});

test('deleting an image model while it draws is refused, as a speech model is while it transcribes', async ({ app }) => {
  await ready(app, fakes);
  await imageModel(app);
  await studio(app);
  await app.evaluate(() => (globalThis.__slowGen = true));
  await app.fill('#od-prompt', 'a red fox');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => globalThis.__calls.gens.length)).toBe(1);
  await app.click('#studio-models');
  app.on('dialog', (d) => d.accept());
  await app.locator('.od-row[data-id="sd-anythingv5"] button[aria-label="Delete"], .od-row[data-id="sd-anythingv5"] button[title="Delete"]').first().click();
  await app.waitForTimeout(800);
  expect(await app.evaluate(() => globalThis.__ocmModelStore.list().then((r) => r.models.map((f) => f.name)))).toContain('sd-anythingv5');
});

const workspaceIds = (app) => app.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('chronicle');
  r.onsuccess = () => {
    const db = r.result;
    const name = [...db.objectStoreNames].find((n) => /^workspaces?$/i.test(n));
    const q = db.transaction(name).objectStore(name).getAllKeys();
    q.onsuccess = () => res(q.result.map(String));
  };
}));

test('a picture still being made when its temporary chat is left leaves no file of that chat behind', async ({ app }) => {
  await ready(app, fakes);
  await imageModel(app);
  await closeSheets(app);
  await tap(app, '#drawer-temp');
  await send(app, 'hello');
  const temp = await app.evaluate(() => JSON.parse(localStorage.getItem('tempChats')));
  await tap(app, '#open-studio');
  await expect(app.locator('#od-imagine')).toBeVisible();
  await app.evaluate(() => (globalThis.__slowGen = true));
  await app.fill('#od-prompt', 'a private thing');
  await app.click('#od-generate');
  await expect.poll(() => app.evaluate(() => !!globalThis.__finishGen)).toBe(true);
  await closeSheets(app);
  await tap(app, '#drawer-new');
  await expect(app.locator('#temp-bar')).toBeHidden();
  await app.waitForTimeout(500);
  await app.evaluate(() => globalThis.__finishGen());
  await app.waitForTimeout(1500);
  expect(await workspaceIds(app)).not.toContain(temp[0]);
});

// ---- transcribing: the stand-in engine of transcribe.spec.js ----
const fakeAsr = () => {
  const ls = {};
  const emit = (ev, e) => (ls[ev] || []).forEach((f) => f(e));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  globalThis.__ocmAsr = {
    calls: [],
    cancelled: '',
    slow: false,
    addListener(ev, fn) {
      (ls[ev] ||= []).push(fn);
      return Promise.resolve({ remove: () => (ls[ev] = ls[ev].filter((f) => f !== fn)) });
    },
    pick: async () => ({ uri: 'content://media/rec1', name: 'interview.m4a', size: 3145728, mime: 'audio/mp4', seconds: 75 }),
    info: async (o) => ({ uri: o.source, name: 'from-info.ogg', size: 1048576, mime: 'audio/ogg', seconds: 40 }),
    cancel: async (o) => {
      globalThis.__ocmAsr.cancelled = o.id;
    },
    async transcribe(o) {
      const me = globalThis.__ocmAsr;
      me.calls.push(o);
      emit('asrProgress', { id: o.id, stage: 'decoding', done: 30, total: 75 });
      if (me.slowRead) {
        await wait(1500);
        emit('asrProgress', { id: o.id, stage: 'decoding', done: 60, total: 75 });
        await wait(1500);
      }
      emit('asrProgress', { id: o.id, stage: 'loading', done: 0, total: 75 });
      const said = [
        [0, 28.5, 'Good morning, everyone. Thanks for coming.'],
        [28.5, 55, ''],
        [55, 75, 'Let us start with the budget.'],
      ];
      for (const [i, [start, end, text]] of said.entries()) {
        await wait(me.slowMs || (me.slow ? 400 : 30));
        if (me.cancelled === o.id) return { pieces: i, seconds: 75, ms: 500, cancelled: true };
        emit('asrPiece', { id: o.id, start, end, language: text ? o.language || 'English' : '', text });
      }
      if (o.runtime === 'litert-npu' && me.npuGone) throw new Error('the NPU could not load the model (is this a Snapdragon 8 Elite?)');
      if (o.runtime === 'litert-npu' && me.encodeFails) throw new Error("the NPU could not run the model's encode graph – LiteRT: Failed to create QNN context: 1002 – Android log: E/adsprpc: skel not found");
      const engine = { litert: 'LiteRT-LM', 'litert-npu': 'LiteRT' }[o.runtime] || 'llama.cpp';
      const fails = o.runtime !== 'litert-npu' && (o.backend === 'gpu' || o.backend === 'gpu-hear' ? me.gpuFails : o.backend === 'npu' ? me.npuFails : false);
      const r = { pieces: 3, seconds: 75, ms: 900, cancelled: false, engine, backend: fails ? 'cpu' : o.backend || 'cpu' };
      if (fails) r.fallback = o.backend === 'gpu-hear' ? 'the GPU could not take the audio part' : o.backend === 'gpu' ? 'the GPU could not start it' : 'the NPU did not answer';
      if (fails && me.gpuDied) Object.assign(r, { fallback: me.gpuDied, gpuFailed: me.gpuDied + (me.trace || '') });
      if (o.runtime === 'litert-npu' && me.freed) r.freedNpu = true;
      if (me.readMs) r.readMs = me.readMs;
      if (me.split) Object.assign(r, me.split);
      return r;
    },
  };
};
test.describe('transcribing', () => {
  test.use({ appSettings: { ondevice: { installed: { 'asr-qwen3-0.6b': { at: 1, bytes: 1019142080 } } } } });

  test('a recording shared while another is transcribed is not dropped without a word', async ({ app }) => {
    await ready(app, fakeAsr);
    await app.evaluate(() => (globalThis.__ocmAsr.slowMs = 3000));
    await tap(app, '#open-transcribe');
    await app.click('#asr-pick');
    await app.click('#asr-start');
    await closeSheets(app);
    await app.evaluate(() => globalThis.__ocmOnShare({ files: [{ name: 'second.opus', mime: 'audio/ogg', uri: 'content://x/2' }] }));
    await expect(app.locator('#toast, #asr-file-name').filter({ hasText: /second\.opus|wait|busy|stop/i }).first()).toBeVisible({ timeout: 3000 });
  });

  test('the "Done" line of one recording does not stay under another', async ({ app }) => {
    await ready(app, fakeAsr);
    await tap(app, '#open-transcribe');
    await app.click('#asr-pick');
    await app.click('#asr-start');
    await expect(app.locator('#asr-status')).toContainText('Done:');
    await app.click('#asr-pick'); // another file, not yet transcribed
    await expect(app.locator('#asr-status')).not.toContainText('Done:', { timeout: 3000 });
  });
});
